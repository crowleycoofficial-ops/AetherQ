import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  extractAgentObservationFromSimulation,
  SIMULATOR_ACTION_CATALOG,
} from '../active_experiment_design/activeExperimentAgent';
import { generateSyntheticQPURawData } from '../utils/quantumMath';
import { DedicatedComputeQueue } from './computeQueue';
import { evaluateRuleStatistically } from './ruleValidator';
import { SqliteRuntimeMemoryStore } from './sqliteMemoryStore';
import { AetherQServerRuntime } from './aetherqRuntime';
import {
  AgentPlannerClient,
  MissingGeminiKeyError,
} from './geminiOrchestrator';
import type {
  EpisodicMemoryEntry,
  LearnedRule,
  LearningConsolidation,
  PlannerDecision,
} from './types';

async function withTempSqlitePath(fn: (filePath: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aetherq-sqlite-'));
  const filePath = path.join(dir, 'runtime_state.sqlite');
  try {
    await fn(filePath);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('SR-01: SqliteRuntimeMemoryStore WAL persiste les entités et protège le ledger par triggers immuables + SHA-256', async () => {
  await withTempSqlitePath(async (filePath) => {
    const store1 = new SqliteRuntimeMemoryStore(filePath);
    const snap1 = await store1.load();
    assert.equal(snap1.schemaVersion, 'aetherq.runtime_memory.v2');
    assert.equal(snap1.agentSnapshot.steps, 0);

    const entry1 = await store1.appendLedgerEntry({
      experimentKind: 'EXP_A_DETERMINISTIC_SIGNATURES',
      algorithmVersion: 'aetherq.sci_worker.v2.0.0',
      datasetSha256: 'abc123',
      datasetTitle: 'Série Test 1',
      provenanceClass: 'synthetic_simulation',
      params: { m: 3, tau: 'ami' },
      results: { winningModel: 'M2_DETERMINISTIC_NONLINEAR', zScore: 4.1 },
    });
    const entry2 = await store1.appendLedgerEntry({
      experimentKind: 'EXP_C_PARAMETER_SWEEP',
      algorithmVersion: 'aetherq.sci_worker.v2.0.0',
      datasetSha256: 'def456',
      datasetTitle: 'Série Test 2',
      provenanceClass: 'synthetic_simulation',
      params: { dims: [2, 3, 4] },
      results: { modelStabilityRatio: 0.89 },
    });
    assert.equal(entry1.prevHash, 'GENESIS');
    assert.equal(entry2.prevHash, entry1.entryHash);

    // Triggers SQLite BEFORE UPDATE / BEFORE DELETE doivent interdire toute altération du ledger
    assert.throws(() => {
      store1.runRawSqlInTransactionForTest((db) => {
        db.exec(`UPDATE experiment_ledger SET dataset_title = 'falsifié' WHERE seq = 1;`);
      });
    }, /Immutable experiment ledger: UPDATE forbidden/);

    assert.throws(() => {
      store1.runRawSqlInTransactionForTest((db) => {
        db.exec(`DELETE FROM experiment_ledger WHERE seq = 1;`);
      });
    }, /Immutable experiment ledger: DELETE forbidden/);

    const integrity = await store1.verifyLedgerIntegrity();
    assert.equal(integrity.valid, true);
    assert.equal(integrity.totalEntries, 2);
    assert.equal(integrity.headHash, entry2.entryHash);
    store1.close();

    // Réouverture indépendante depuis disque
    const store2 = new SqliteRuntimeMemoryStore(filePath);
    const snap2 = await store2.load();
    assert.equal(snap2.ledgerEntries.length, 2);
    assert.equal((await store2.verifyLedgerIntegrity()).valid, true);
    store2.close();
  });
});

test('SR-02: SQLite gère les écritures concurrentes et conserve les commits après ROLLBACK brutal', async () => {
  await withTempSqlitePath(async (filePath) => {
    const store1 = new SqliteRuntimeMemoryStore(filePath);
    await store1.load();

    // Écritures parallèles concurrentes (BEGIN IMMEDIATE sérialisé sans SQLITE_BUSY)
    await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        store1.appendEpisode({
          id: `ep_conc_${idx}`,
          timestampIso: new Date().toISOString(),
          source: 'batch_training',
          goal: `Concurrence #${idx}`,
          actionId: SIMULATOR_ACTION_CATALOG[0].action_id,
          regime: 'hidden_chaotic_attractor',
          noiseLevel: 0.15,
          informationGain: 0.08,
          validationGain: 0.12,
          rewardScore: 0.14,
          entropyBefore: 0.9,
          entropyAfter: 0.82,
          success: true,
          summary: `Episode concurrent ${idx}`,
        })
      )
    );

    await store1.appendLedgerEntry({
      experimentKind: 'EXP_B_INTER_DATASET',
      algorithmVersion: 'aetherq.sci_worker.v2.0.0',
      datasetSha256: 'committed_hash',
      datasetTitle: 'Avant incident',
      provenanceClass: 'synthetic_control',
      params: { test: true },
      results: { ok: true },
    });

    // Simule une panne/erreur au milieu d'une transaction SQLite -> ROLLBACK garanti
    assert.throws(() => {
      store1.runRawSqlInTransactionForTest((db) => {
        db.prepare(
          `INSERT INTO episodes (id, seq, timestamp_iso, source, goal, action_id, regime, noise_level, information_gain, validation_gain, reward_score, entropy_before, entropy_after, success, summary)
           VALUES ('ep_uncommitted', 999, '2026-01-01T00:00:00Z', 'batch_training', 'crash', 'a', 'markov_thermal', 0.1, 0, 0, 0, 1, 1, 0, 'abort')`
        ).run();
        throw new Error('SIMULATED_POWER_LOSS');
      });
    }, /SIMULATED_POWER_LOSS/);

    store1.close();

    // Réouverture après rollback : les 8 épisodes + ledger sont intacts, l'écriture avortée est absente
    const store2 = new SqliteRuntimeMemoryStore(filePath);
    const snap2 = await store2.load();
    assert.equal(snap2.episodes.length, 8);
    assert.equal(snap2.episodes.some((e) => e.id === 'ep_uncommitted'), false);
    assert.equal(snap2.ledgerEntries.length, 1);
    assert.equal((await store2.verifyLedgerIntegrity()).valid, true);
    store2.close();
  });
});

test('SR-03: Validation statistique rejette les règles isolées (n<3 ou non significatives) et promeut si t>=1.5', () => {
  const makeEp = (id: string, rewardScore: number, informationGain: number, success = true): EpisodicMemoryEntry => ({
    id,
    timestampIso: new Date().toISOString(),
    source: 'batch_training',
    goal: 'test',
    actionId: 'sim_nonlinear_probe_long',
    regime: 'hidden_chaotic_attractor',
    noiseLevel: 0.15,
    informationGain,
    validationGain: 0.2,
    rewardScore,
    entropyBefore: 0.85,
    entropyAfter: 0.72,
    success,
    summary: 'test',
  });

  // 1 seul essai -> rejeté
  const single = evaluateRuleStatistically([makeEp('1', 0.25, 0.12)]);
  assert.equal(single.validation.status, 'rejected');
  assert.match(single.validation.reason, /n=1 < 3/);

  // 4 essais incohérents / moyenne négative -> rejeté
  const noisy = evaluateRuleStatistically([
    makeEp('a', -0.15, 0.0, false),
    makeEp('b', 0.12, 0.04, true),
    makeEp('c', -0.08, 0.0, false),
    makeEp('d', 0.03, 0.01, true),
  ]);
  assert.equal(noisy.validation.status, 'rejected');

  // 4 essais positifs et cohérents -> validé
  const strong = evaluateRuleStatistically([
    makeEp('1', 0.18, 0.09, true),
    makeEp('2', 0.22, 0.11, true),
    makeEp('3', 0.16, 0.08, true),
    makeEp('4', 0.21, 0.10, true),
  ]);
  assert.equal(strong.validation.status, 'validated');
  assert.ok(strong.validation.tStatistic >= 1.5);
  assert.ok(strong.validation.consistencyRate >= 0.66);
});

test('SR-04: DedicatedComputeQueue tue réellement un worker Python CPU-bloquant par SIGKILL et libère le slot', async () => {
  const queue = new DedicatedComputeQueue(1, 5000);

  // Lance une boucle CPU bloquante de 10s avec un timeout strict de 180ms sur pool maxConcurrency=1
  await assert.rejects(
    () =>
      queue.runPythonWorker(
        'worker_timeout_self_test',
        'blocking_spin_test',
        { durationSeconds: 10 },
        undefined,
        180
      ),
    /Timeout worker dépassé.*tué par SIGKILL/
  );

  // Le slot doit être immédiatement libre (activeWorkers === 0)
  assert.equal(queue.getMetrics().activeWorkers, 0);
  assert.equal(queue.getMetrics().failedJobs, 1);

  // Un nouveau job Python légitime doit s'exécuter immédiatement sur le slot libéré
  const ping = await queue.runPythonWorker<{ ok: boolean; pid: number }>(
    'worker_health_ping',
    'health_ping',
    {},
    undefined,
    2500
  );
  assert.equal(ping.result.ok, true);
  assert.ok(ping.result.pid > 0);
  assert.equal(queue.getMetrics().activeWorkers, 0);
  assert.equal(queue.getMetrics().completedJobs, 1);
});

test('SR-05: AetherQServerRuntime exécute Expériences A/B/C sur worker Python, persiste sur SQLite et survit au reset du ledger', async () => {
  await withTempSqlitePath(async (filePath) => {
    const sim = generateSyntheticQPURawData('hidden_chaotic_attractor', 720, 0.15, 0);
    const obs = extractAgentObservationFromSimulation(sim);

    const runtime1 = new AetherQServerRuntime({ storagePath: filePath });
    await runtime1.propose({ observation: obs, allowExploration: false });
    await runtime1.executeProposal({ observationBefore: obs, seed: 109 });
    await runtime1.trainBatch({ episodes: 4, observation: obs });

    const expA = await runtime1.runExperimentA({
      series: sim.rawTimeSeries.slice(0, 240),
      title: 'Rössler Synthétique',
      provenance: 'synthetic_simulation',
    });
    assert.equal(expA.result.experiment, 'EXP_A_DETERMINISTIC_SIGNATURES');
    assert.equal(expA.result.negativeControlM0.falsePositiveTriggered, false);
    assert.ok(expA.result.ledgerEntry && expA.result.ledgerEntry.seq >= 1);

    const expB = await runtime1.runExperimentB({
      includeSyntheticControls: true,
      datasets: [
        {
          title: 'Rössler Actif',
          provenance: 'synthetic_simulation',
          series: sim.rawTimeSeries.slice(0, 220),
        },
      ],
    });
    assert.equal(expB.result.experiment, 'EXP_B_INTER_DATASET');
    assert.ok(expB.result.datasetsCompared >= 2);

    const expC = await runtime1.runExperimentC({
      series: sim.rawTimeSeries.slice(0, 260),
      title: 'Sweep Stabilité',
    });
    assert.equal(expC.result.experiment, 'EXP_C_PARAMETER_SWEEP');
    assert.ok(expC.result.configurationsTested >= 6);

    const timeoutSelfTest = await runtime1.testWorkerTimeoutLiberation(180);
    assert.equal(timeoutSelfTest.result.timedOutKilled, true);
    assert.equal(timeoutSelfTest.result.recoverySucceeded, true);
    assert.equal(timeoutSelfTest.result.activeWorkersAfterRecovery, 0);

    runtime1.store.close();

    // Redémarrage indépendant : vérifie réhydratation SQLite + intégrité chaîne SHA-256 + préservation ledger au reset
    const runtime2 = new AetherQServerRuntime({ storagePath: filePath });
    const state2 = await runtime2.getStatePayload();
    assert.equal(state2.storageEngine, 'sqlite_wal');
    assert.equal(state2.agentSnapshot.steps, 5);
    assert.equal(state2.ledgerIntegrity.valid, true);
    assert.equal(state2.ledgerIntegrity.totalEntries, 3);

    const afterReset = await runtime2.reset();
    assert.equal(afterReset.agentSnapshot.steps, 0);
    // Le registre immuable reste intact même après reset des tables mutables !
    assert.equal(afterReset.ledgerIntegrity.totalEntries, 3);
    assert.equal(afterReset.ledgerIntegrity.valid, true);
    runtime2.store.close();
  });
});

test('SR-06: Orchestrateur Gemini appelle Expérience A / simulateur, bloque si clé absente et valide statistiquement les règles', async () => {
  await withTempSqlitePath(async (filePath) => {
    const unconfiguredPlanner: AgentPlannerClient = {
      modelName: 'gemini-4-hydrogen',
      isConfigured: () => false,
      async planNextAction() {
        throw new Error('Ne doit pas être appelé');
      },
      async consolidateLearning() {
        throw new Error('Ne doit pas être appelé');
      },
    };

    const runtimeNoKey = new AetherQServerRuntime({
      storagePath: filePath,
      planner: unconfiguredPlanner,
    });
    await assert.rejects(
      () => runtimeNoKey.orchestrateGoal({ goal: 'Test sans clé', maxSteps: 2 }),
      (err) => err instanceof MissingGeminiKeyError
    );
    runtimeNoKey.store.close();

    let calls = 0;
    const fakePlanner: AgentPlannerClient = {
      modelName: 'gemini-4-hydrogen',
      isConfigured: () => true,
      async planNextAction(): Promise<PlannerDecision> {
        calls += 1;
        if (calls === 1) {
          return {
            reasoning: 'Lancer Expérience A pour vérifier les surrogates FFT et le contrôle M0.',
            actionType: 'CALL_TOOL',
            toolName: 'experiment_a_signatures',
            expectedOutcome: 'Comparaison M0/M1/M2 enregistrée au ledger.',
          };
        }
        if (calls === 2) {
          return {
            reasoning: 'Exécuter une sonde longue sur Rössler RK4.',
            actionType: 'CALL_TOOL',
            toolName: 'run_simulator_holdout_step',
            actionIdOverride: 'sim_nonlinear_probe_long',
            expectedOutcome: 'Baisse de H et validation hold-out.',
          };
        }
        return {
          reasoning: 'Objectif atteint.',
          actionType: 'FINISH',
          toolName: 'none',
          expectedOutcome: 'Terminé.',
        };
      },
      async consolidateLearning(input: {
        goal: string;
        decision: PlannerDecision;
        episode: EpisodicMemoryEntry;
      }): Promise<LearningConsolidation> {
        return {
          lessonPattern: `gemini:${input.episode.actionId}`,
          recommendation: `Conserver ${input.episode.actionId}.`,
          confidenceDelta: 0.15,
        };
      },
    };

    const runtimeWithPlanner = new AetherQServerRuntime({
      storagePath: filePath,
      planner: fakePlanner,
    });
    const report = await runtimeWithPlanner.orchestrateGoal({
      goal: 'Vérifier signatures puis consolider règle',
      maxSteps: 3,
    });

    assert.equal(report.completed, true);
    assert.equal(report.stepsExecuted, 3);
    assert.equal(report.dispatchPerformed, false);
    assert.equal(report.state.ledgerIntegrity.totalEntries, 1);
    const geminiRule = report.state.rules.find(
      (r: LearnedRule) => r.source === 'gemini_consolidation'
    );
    assert.ok(geminiRule);
    // Avec n=1 seul épisode sur ce pattern, la validation statistique doit la garder 'rejected' (non promue)
    assert.equal(geminiRule.validation.status, 'rejected');
    runtimeWithPlanner.store.close();
  });
});
