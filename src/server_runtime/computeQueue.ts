/**
 * File de calcul dédiée pour les workers de production AETHER-Q.
 * - Concurrence bornée avec file FIFO
 * - Supporte deux moteurs :
 *   1) Tasks Node async avec AbortSignal (`run`)
 *   2) Workers sous-processus Python spécialisés (`runPythonWorker`) avec terminaison OS réelle par SIGKILL
 *      garantissant la libération immédiate du slot en cas de calcul CPU bloquant.
 */

import { spawn } from 'node:child_process';
import * as path from 'node:path';
import type { ComputeJobRecord, WorkerPoolMetrics } from './types';

export type PythonWorkerCommand =
  | 'health_ping'
  | 'blocking_spin_test'
  | 'experiment_a_signatures'
  | 'experiment_b_inter_datasets'
  | 'experiment_c_parameter_sweep';

export class DedicatedComputeQueue {
  private activeWorkers = 0;
  private completedJobs = 0;
  private failedJobs = 0;
  private totalDurationMs = 0;
  private readonly queue: Array<() => void> = [];
  private readonly workerScriptPath: string;

  constructor(
    private readonly maxConcurrency = 2,
    private readonly defaultTimeoutMs = 30_000,
    private readonly onJobCompleted?: (record: ComputeJobRecord) => Promise<void> | void,
    workerScriptPath?: string
  ) {
    if (maxConcurrency < 1) {
      throw new Error('maxConcurrency doit être >= 1.');
    }
    if (defaultTimeoutMs < 50) {
      throw new Error('defaultTimeoutMs doit être >= 50 ms.');
    }
    this.workerScriptPath =
      workerScriptPath ??
      path.resolve(process.cwd(), 'src/server_runtime/python_worker/scientific_worker.py');
  }

  getMetrics(): WorkerPoolMetrics {
    const finished = this.completedJobs + this.failedJobs;
    return {
      maxConcurrency: this.maxConcurrency,
      defaultTimeoutMs: this.defaultTimeoutMs,
      activeWorkers: this.activeWorkers,
      queuedJobs: this.queue.length,
      completedJobs: this.completedJobs,
      failedJobs: this.failedJobs,
      avgDurationMs: finished > 0 ? Number((this.totalDurationMs / finished).toFixed(2)) : 0,
    };
  }

  async run<T>(
    taskType: ComputeJobRecord['taskType'],
    task: (signal: AbortSignal) => Promise<T> | T,
    describeOutput?: (result: T) => string,
    timeoutMs = this.defaultTimeoutMs
  ): Promise<{ result: T; jobRecord: ComputeJobRecord }> {
    await this.acquireSlot();
    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const startedAtIso = new Date().toISOString();
    const startedPerf = Date.now();
    const controller = new AbortController();
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          const err = new Error(`Timeout worker dépassé (${timeoutMs} ms) pour ${taskType}.`);
          controller.abort(err);
          reject(err);
        }, timeoutMs);
      });

      const executionPromise = Promise.resolve().then(() => task(controller.signal));
      const result = await Promise.race([executionPromise, timeoutPromise]);
      const durationMs = Math.max(1, Date.now() - startedPerf);

      this.completedJobs += 1;
      this.totalDurationMs += durationMs;

      const jobRecord: ComputeJobRecord = {
        jobId,
        taskType,
        status: 'completed',
        startedAtIso,
        durationMs,
        summary: describeOutput ? describeOutput(result) : `${taskType} terminé en ${durationMs} ms`,
        workerEngine: 'node_queue',
      };

      if (this.onJobCompleted) {
        await this.onJobCompleted(jobRecord);
      }

      return { result, jobRecord };
    } catch (err) {
      const durationMs = Math.max(1, Date.now() - startedPerf);
      this.failedJobs += 1;
      this.totalDurationMs += durationMs;
      const message = err instanceof Error ? err.message : String(err);

      const jobRecord: ComputeJobRecord = {
        jobId,
        taskType,
        status: 'failed',
        startedAtIso,
        durationMs,
        summary: `Échec ${taskType} après ${durationMs} ms`,
        errorMessage: message,
        workerEngine: 'node_queue',
      };

      if (this.onJobCompleted) {
        await this.onJobCompleted(jobRecord);
      }

      throw err;
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
      this.releaseSlot();
    }
  }

  /**
   * Exécute un calcul scientifique dans un sous-processus Python isolé.
   * En cas de dépassement de timeoutMs, le processus OS est tué par SIGKILL et le slot
   * n'est libéré qu'après terminaison effective du sous-processus.
   */
  async runPythonWorker<TOut>(
    taskType: ComputeJobRecord['taskType'],
    command: PythonWorkerCommand,
    payload: Record<string, unknown>,
    describeOutput?: (result: TOut) => string,
    timeoutMs = this.defaultTimeoutMs
  ): Promise<{ result: TOut; jobRecord: ComputeJobRecord; pid?: number }> {
    await this.acquireSlot();
    const jobId = `pyjob_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const startedAtIso = new Date().toISOString();
    const startedPerf = Date.now();
    let childPid: number | undefined;

    try {
      const result = await new Promise<TOut>((resolve, reject) => {
        const child = spawn('python3', [this.workerScriptPath], {
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        childPid = child.pid;

        let stdout = '';
        let stderr = '';
        let timedOut = false;
        let settled = false;

        const timer = setTimeout(() => {
          timedOut = true;
          try {
            child.kill('SIGKILL');
          } catch {
            // Ignore si déjà terminé
          }
        }, timeoutMs);

        child.stdout.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf-8');
        });
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf-8');
        });

        child.on('error', (err) => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            reject(err);
          }
        });

        child.on('close', (code, sig) => {
          clearTimeout(timer);
          if (settled) return;
          settled = true;

          if (timedOut) {
            reject(
              new Error(
                `Timeout worker dépassé (${timeoutMs} ms) pour ${taskType} (PID=${
                  childPid ?? 'n/a'
                } tué par ${sig ?? 'SIGKILL'}).`
              )
            );
            return;
          }

          if (code !== 0) {
            reject(
              new Error(
                `Worker Python terminé avec code=${code ?? 'null'} (${sig ?? 'none'}): ${
                  stderr.trim() || stdout.trim()
                }`
              )
            );
            return;
          }

          try {
            const parsed = JSON.parse(stdout.trim()) as TOut;
            resolve(parsed);
          } catch (parseErr) {
            reject(
              new Error(
                `Sortie JSON invalide du worker Python : ${
                  parseErr instanceof Error ? parseErr.message : String(parseErr)
                }`
              )
            );
          }
        });

        child.stdin.write(JSON.stringify({ command, payload }));
        child.stdin.end();
      });

      const durationMs = Math.max(1, Date.now() - startedPerf);
      this.completedJobs += 1;
      this.totalDurationMs += durationMs;

      const jobRecord: ComputeJobRecord = {
        jobId,
        taskType,
        status: 'completed',
        startedAtIso,
        durationMs,
        summary: describeOutput
          ? describeOutput(result)
          : `${taskType} (Python PID=${childPid ?? 'n/a'}) terminé en ${durationMs} ms`,
        workerEngine: 'python_subprocess',
        pid: childPid,
      };

      if (this.onJobCompleted) {
        await this.onJobCompleted(jobRecord);
      }

      return { result, jobRecord, pid: childPid };
    } catch (err) {
      const durationMs = Math.max(1, Date.now() - startedPerf);
      this.failedJobs += 1;
      this.totalDurationMs += durationMs;
      const message = err instanceof Error ? err.message : String(err);

      const jobRecord: ComputeJobRecord = {
        jobId,
        taskType,
        status: 'failed',
        startedAtIso,
        durationMs,
        summary: `Échec worker Python ${taskType} après ${durationMs} ms`,
        errorMessage: message,
        workerEngine: 'python_subprocess',
        pid: childPid,
      };

      if (this.onJobCompleted) {
        await this.onJobCompleted(jobRecord);
      }

      throw err;
    } finally {
      this.releaseSlot();
    }
  }

  private acquireSlot(): Promise<void> {
    if (this.activeWorkers < this.maxConcurrency) {
      this.activeWorkers += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.activeWorkers += 1;
        resolve();
      });
    });
  }

  private releaseSlot(): void {
    this.activeWorkers = Math.max(0, this.activeWorkers - 1);
    const next = this.queue.shift();
    if (next) {
      next();
    }
  }
}
