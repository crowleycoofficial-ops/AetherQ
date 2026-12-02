/**
 * Persistance transactionnelle SQLite (node:sqlite) en mode WAL + Historique Scientifique Immuable.
 * - PRAGMA journal_mode = WAL, synchronous = FULL, busy_timeout = 5000
 * - Transactions BEGIN IMMEDIATE sérialisées contre les écritures concurrentes et coupures brutales
 * - Table experiment_ledger append-only protégée par triggers BEFORE UPDATE/DELETE ABORT
 * - Chaînage cryptographique SHA-256 (prev_hash -> entry_hash) vérifiable de bout en bout
 */

import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as fsSync from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ActiveAgentSnapshot,
  ActiveExperimentAgent,
  SIMULATOR_ACTION_CATALOG,
} from '../active_experiment_design/activeExperimentAgent';
import type { SignalRegime } from '../types';
import {
  ComputeJobRecord,
  EpisodicMemoryEntry,
  ExperimentKind,
  ImmutableLedgerEntry,
  LearnedRule,
  LedgerIntegrityStatus,
  RUNTIME_MEMORY_SCHEMA_VERSION,
  RuntimeMemorySnapshot,
  StatisticalRuleValidation,
} from './types';

function createInitialAgentSnapshot(seed = 7): ActiveAgentSnapshot {
  const freshAgent = new ActiveExperimentAgent(SIMULATOR_ACTION_CATALOG, ['M0', 'M1', 'M2'], {
    seed,
  });
  return freshAgent.exportSnapshot();
}

export function computeLedgerEntryHash(fields: {
  prevHash: string;
  entryId: string;
  timestampIso: string;
  experimentKind: string;
  algorithmVersion: string;
  datasetSha256: string;
  datasetTitle: string;
  provenanceClass: string;
  paramsJson: string;
  resultsJson: string;
}): string {
  const canonical = [
    fields.prevHash,
    fields.entryId,
    fields.timestampIso,
    fields.experimentKind,
    fields.algorithmVersion,
    fields.datasetSha256,
    fields.datasetTitle,
    fields.provenanceClass,
    fields.paramsJson,
    fields.resultsJson,
  ].join('|');
  return createHash('sha256').update(canonical, 'utf-8').digest('hex');
}

export class SqliteRuntimeMemoryStore {
  readonly filePath: string;
  private db: DatabaseSync | null = null;
  private writeChain: Promise<unknown> = Promise.resolve();
  private episodeCounter = 0;
  private jobCounter = 0;

  constructor(storagePath: string) {
    this.filePath = path.resolve(storagePath);
  }

  private ensureDb(): DatabaseSync {
    if (this.db) {
      return this.db;
    }
    const dir = path.dirname(this.filePath);
    if (!fsSync.existsSync(dir)) {
      fsSync.mkdirSync(dir, { recursive: true });
    }
    const db = new DatabaseSync(this.filePath);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS runtime_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        schema_version TEXT NOT NULL,
        updated_at_iso TEXT NOT NULL,
        agent_snapshot_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS experiment_ledger (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id TEXT NOT NULL UNIQUE,
        timestamp_iso TEXT NOT NULL,
        experiment_kind TEXT NOT NULL,
        algorithm_version TEXT NOT NULL,
        dataset_sha256 TEXT NOT NULL,
        dataset_title TEXT NOT NULL,
        provenance_class TEXT NOT NULL,
        params_json TEXT NOT NULL,
        results_json TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL
      );

      CREATE TRIGGER IF NOT EXISTS trg_ledger_no_update
      BEFORE UPDATE ON experiment_ledger
      BEGIN
        SELECT RAISE(ABORT, 'Immutable experiment ledger: UPDATE forbidden');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_ledger_no_delete
      BEFORE DELETE ON experiment_ledger
      BEGIN
        SELECT RAISE(ABORT, 'Immutable experiment ledger: DELETE forbidden');
      END;

      CREATE TABLE IF NOT EXISTS episodes (
        id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        timestamp_iso TEXT NOT NULL,
        source TEXT NOT NULL,
        goal TEXT NOT NULL,
        action_id TEXT NOT NULL,
        regime TEXT NOT NULL,
        noise_level REAL NOT NULL,
        information_gain REAL NOT NULL,
        validation_gain REAL NOT NULL,
        reward_score REAL NOT NULL,
        entropy_before REAL NOT NULL,
        entropy_after REAL NOT NULL,
        success INTEGER NOT NULL,
        summary TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rules (
        id TEXT PRIMARY KEY,
        pattern TEXT NOT NULL UNIQUE,
        recommendation TEXT NOT NULL,
        confidence REAL NOT NULL,
        usage_count INTEGER NOT NULL,
        source TEXT NOT NULL,
        updated_at_iso TEXT NOT NULL,
        validation_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS compute_jobs (
        job_id TEXT PRIMARY KEY,
        seq INTEGER NOT NULL,
        task_type TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at_iso TEXT NOT NULL,
        duration_ms REAL NOT NULL,
        summary TEXT NOT NULL,
        error_message TEXT,
        worker_engine TEXT,
        pid INTEGER
      );
    `);

    const metaRow = db.prepare('SELECT id FROM runtime_meta WHERE id = 1').get();
    if (!metaRow) {
      const now = new Date().toISOString();
      const initialSnap = createInitialAgentSnapshot(7);
      db.prepare(
        `INSERT INTO runtime_meta (id, schema_version, updated_at_iso, agent_snapshot_json)
         VALUES (1, ?, ?, ?)`
      ).run(RUNTIME_MEMORY_SCHEMA_VERSION, now, JSON.stringify(initialSnap));
    }

    const epMax = db.prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM episodes').get() as {
      maxSeq: number;
    };
    this.episodeCounter = Number(epMax?.maxSeq ?? 0);

    const jobMax = db.prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM compute_jobs').get() as {
      maxSeq: number;
    };
    this.jobCounter = Number(jobMax?.maxSeq ?? 0);

    this.db = db;
    return db;
  }

  /** Sérialise les transactions SQLite BEGIN IMMEDIATE pour éviter SQLITE_BUSY et préserver l'atomicité. */
  private runSerializedWrite<T>(fn: (db: DatabaseSync) => T): Promise<T> {
    const task = this.writeChain.then(async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const db = this.ensureDb();
      db.exec('BEGIN IMMEDIATE;');
      try {
        const result = fn(db);
        db.exec('COMMIT;');
        return result;
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // Ignore rollback failure if connection not in tx
        }
        throw err;
      }
    });
    this.writeChain = task.catch(() => undefined);
    return task;
  }

  /** Exécute une requête SQL brute pour vérifier les contraintes/triggers ou simuler une coupure en test. */
  runRawSqlInTransactionForTest(fn: (db: DatabaseSync) => void): void {
    const db = this.ensureDb();
    db.exec('BEGIN IMMEDIATE;');
    try {
      fn(db);
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  async load(): Promise<RuntimeMemorySnapshot> {
    const db = this.ensureDb();
    const meta = db
      .prepare('SELECT schema_version, updated_at_iso, agent_snapshot_json FROM runtime_meta WHERE id = 1')
      .get() as {
      schema_version: string;
      updated_at_iso: string;
      agent_snapshot_json: string;
    };

    let agentSnapshot: ActiveAgentSnapshot;
    try {
      agentSnapshot = JSON.parse(meta.agent_snapshot_json) as ActiveAgentSnapshot;
      ActiveExperimentAgent.fromSnapshot(agentSnapshot);
    } catch {
      agentSnapshot = createInitialAgentSnapshot(7);
    }

    const episodes = (
      db
        .prepare(
          `SELECT id, timestamp_iso, source, goal, action_id, regime, noise_level,
                  information_gain, validation_gain, reward_score, entropy_before,
                  entropy_after, success, summary
           FROM episodes ORDER BY seq ASC`
        )
        .all() as Array<Record<string, unknown>>
    ).map((row) => ({
      id: String(row.id),
      timestampIso: String(row.timestamp_iso),
      source: row.source as EpisodicMemoryEntry['source'],
      goal: String(row.goal),
      actionId: String(row.action_id),
      regime: row.regime as SignalRegime,
      noiseLevel: Number(row.noise_level),
      informationGain: Number(row.information_gain),
      validationGain: Number(row.validation_gain),
      rewardScore: Number(row.reward_score),
      entropyBefore: Number(row.entropy_before),
      entropyAfter: Number(row.entropy_after),
      success: Boolean(row.success),
      summary: String(row.summary),
    }));

    const rules = (
      db
        .prepare(
          `SELECT id, pattern, recommendation, confidence, usage_count, source, updated_at_iso, validation_json
           FROM rules`
        )
        .all() as Array<Record<string, unknown>>
    ).map((row) => ({
      id: String(row.id),
      pattern: String(row.pattern),
      recommendation: String(row.recommendation),
      confidence: Number(row.confidence),
      usageCount: Number(row.usage_count),
      source: row.source as LearnedRule['source'],
      updatedAtIso: String(row.updated_at_iso),
      validation: JSON.parse(String(row.validation_json)) as StatisticalRuleValidation,
    }));

    const jobs = (
      db
        .prepare(
          `SELECT job_id, task_type, status, started_at_iso, duration_ms, summary,
                  error_message, worker_engine, pid
           FROM compute_jobs ORDER BY seq ASC`
        )
        .all() as Array<Record<string, unknown>>
    ).map((row) => ({
      jobId: String(row.job_id),
      taskType: row.task_type as ComputeJobRecord['taskType'],
      status: row.status as ComputeJobRecord['status'],
      startedAtIso: String(row.started_at_iso),
      durationMs: Number(row.duration_ms),
      summary: String(row.summary),
      errorMessage: row.error_message ? String(row.error_message) : undefined,
      workerEngine: row.worker_engine
        ? (String(row.worker_engine) as ComputeJobRecord['workerEngine'])
        : undefined,
      pid: row.pid !== null && row.pid !== undefined ? Number(row.pid) : undefined,
    }));

    const ledgerEntries = this.readLedgerEntriesSync();

    return {
      schemaVersion: RUNTIME_MEMORY_SCHEMA_VERSION,
      updatedAtIso: meta.updated_at_iso,
      agentSnapshot,
      episodes,
      rules,
      jobs,
      ledgerEntries,
    };
  }

  private readLedgerEntriesSync(): ImmutableLedgerEntry[] {
    const db = this.ensureDb();
    return (
      db
        .prepare(
          `SELECT seq, entry_id, timestamp_iso, experiment_kind, algorithm_version,
                  dataset_sha256, dataset_title, provenance_class, params_json,
                  results_json, prev_hash, entry_hash
           FROM experiment_ledger ORDER BY seq ASC`
        )
        .all() as Array<Record<string, unknown>>
    ).map((row) => ({
      seq: Number(row.seq),
      entryId: String(row.entry_id),
      timestampIso: String(row.timestamp_iso),
      experimentKind: row.experiment_kind as ExperimentKind,
      algorithmVersion: String(row.algorithm_version),
      datasetSha256: String(row.dataset_sha256),
      datasetTitle: String(row.dataset_title),
      provenanceClass: String(row.provenance_class),
      paramsJson: String(row.params_json),
      resultsJson: String(row.results_json),
      prevHash: String(row.prev_hash),
      entryHash: String(row.entry_hash),
    }));
  }

  async saveAgentSnapshot(agentSnapshot: ActiveAgentSnapshot): Promise<void> {
    await this.runSerializedWrite((db) => {
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE runtime_meta SET schema_version = ?, updated_at_iso = ?, agent_snapshot_json = ? WHERE id = 1`
      ).run(RUNTIME_MEMORY_SCHEMA_VERSION, now, JSON.stringify(agentSnapshot));
    });
  }

  async appendEpisode(entry: EpisodicMemoryEntry): Promise<void> {
    await this.runSerializedWrite((db) => {
      this.episodeCounter += 1;
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO episodes (
           id, seq, timestamp_iso, source, goal, action_id, regime, noise_level,
           information_gain, validation_gain, reward_score, entropy_before,
           entropy_after, success, summary
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        entry.id,
        this.episodeCounter,
        entry.timestampIso,
        entry.source,
        entry.goal,
        entry.actionId,
        entry.regime,
        entry.noiseLevel,
        entry.informationGain,
        entry.validationGain,
        entry.rewardScore,
        entry.entropyBefore,
        entry.entropyAfter,
        entry.success ? 1 : 0,
        entry.summary
      );
      db.prepare('UPDATE runtime_meta SET updated_at_iso = ? WHERE id = 1').run(now);
    });
  }

  async getEpisodesByActionAndRegime(
    actionId: string,
    regime: string
  ): Promise<EpisodicMemoryEntry[]> {
    const db = this.ensureDb();
    const rows = db
      .prepare(
        `SELECT id, timestamp_iso, source, goal, action_id, regime, noise_level,
                information_gain, validation_gain, reward_score, entropy_before,
                entropy_after, success, summary
         FROM episodes
         WHERE action_id = ? AND regime = ? AND source != 'external_evaluation'
         ORDER BY seq ASC`
      )
      .all(actionId, regime) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      timestampIso: String(row.timestamp_iso),
      source: row.source as EpisodicMemoryEntry['source'],
      goal: String(row.goal),
      actionId: String(row.action_id),
      regime: row.regime as SignalRegime,
      noiseLevel: Number(row.noise_level),
      informationGain: Number(row.information_gain),
      validationGain: Number(row.validation_gain),
      rewardScore: Number(row.reward_score),
      entropyBefore: Number(row.entropy_before),
      entropyAfter: Number(row.entropy_after),
      success: Boolean(row.success),
      summary: String(row.summary),
    }));
  }

  async upsertRule(
    input: Omit<LearnedRule, 'id' | 'updatedAtIso'> & { id?: string }
  ): Promise<LearnedRule> {
    return this.runSerializedWrite((db) => {
      const now = new Date().toISOString();
      const pattern = input.pattern.trim();
      const existing = db
        .prepare('SELECT id, usage_count FROM rules WHERE lower(pattern) = lower(?)')
        .get(pattern) as { id: string; usage_count: number } | undefined;

      const confidence = Number(Math.max(0, Math.min(1, input.confidence)).toFixed(4));
      const validationJson = JSON.stringify(input.validation);

      if (existing) {
        const nextCount = existing.usage_count + 1;
        db.prepare(
          `UPDATE rules
           SET recommendation = ?, confidence = ?, usage_count = ?, source = ?,
               updated_at_iso = ?, validation_json = ?
           WHERE id = ?`
        ).run(
          input.recommendation.trim(),
          confidence,
          nextCount,
          input.source,
          now,
          validationJson,
          existing.id
        );
        db.prepare('UPDATE runtime_meta SET updated_at_iso = ? WHERE id = 1').run(now);
        return {
          id: existing.id,
          pattern,
          recommendation: input.recommendation.trim(),
          confidence,
          usageCount: nextCount,
          source: input.source,
          updatedAtIso: now,
          validation: input.validation,
        };
      }

      const id = input.id ?? `rule_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const usageCount = Math.max(1, input.usageCount);
      db.prepare(
        `INSERT INTO rules (
           id, pattern, recommendation, confidence, usage_count, source, updated_at_iso, validation_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        pattern,
        input.recommendation.trim(),
        confidence,
        usageCount,
        input.source,
        now,
        validationJson
      );
      db.prepare('UPDATE runtime_meta SET updated_at_iso = ? WHERE id = 1').run(now);

      return {
        id,
        pattern,
        recommendation: input.recommendation.trim(),
        confidence,
        usageCount,
        source: input.source,
        updatedAtIso: now,
        validation: input.validation,
      };
    });
  }

  async appendJob(job: ComputeJobRecord): Promise<void> {
    await this.runSerializedWrite((db) => {
      this.jobCounter += 1;
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO compute_jobs (
           job_id, seq, task_type, status, started_at_iso, duration_ms,
           summary, error_message, worker_engine, pid
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        job.jobId,
        this.jobCounter,
        job.taskType,
        job.status,
        job.startedAtIso,
        job.durationMs,
        job.summary,
        job.errorMessage ?? null,
        job.workerEngine ?? 'node_queue',
        job.pid ?? null
      );
      db.prepare('UPDATE runtime_meta SET updated_at_iso = ? WHERE id = 1').run(now);
    });
  }

  async appendLedgerEntry(input: {
    experimentKind: ExperimentKind;
    algorithmVersion: string;
    datasetSha256: string;
    datasetTitle: string;
    provenanceClass: string;
    params: unknown;
    results: unknown;
  }): Promise<ImmutableLedgerEntry> {
    return this.runSerializedWrite((db) => {
      const prevRow = db
        .prepare('SELECT entry_hash FROM experiment_ledger ORDER BY seq DESC LIMIT 1')
        .get() as { entry_hash: string } | undefined;

      const prevHash = prevRow?.entry_hash ?? 'GENESIS';
      const entryId = `led_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timestampIso = new Date().toISOString();
      const paramsJson = JSON.stringify(input.params);
      const resultsJson = JSON.stringify(input.results);

      const entryHash = computeLedgerEntryHash({
        prevHash,
        entryId,
        timestampIso,
        experimentKind: input.experimentKind,
        algorithmVersion: input.algorithmVersion,
        datasetSha256: input.datasetSha256,
        datasetTitle: input.datasetTitle,
        provenanceClass: input.provenanceClass,
        paramsJson,
        resultsJson,
      });

      const info = db
        .prepare(
          `INSERT INTO experiment_ledger (
             entry_id, timestamp_iso, experiment_kind, algorithm_version,
             dataset_sha256, dataset_title, provenance_class, params_json,
             results_json, prev_hash, entry_hash
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          entryId,
          timestampIso,
          input.experimentKind,
          input.algorithmVersion,
          input.datasetSha256,
          input.datasetTitle,
          input.provenanceClass,
          paramsJson,
          resultsJson,
          prevHash,
          entryHash
        );

      db.prepare('UPDATE runtime_meta SET updated_at_iso = ? WHERE id = 1').run(timestampIso);

      return {
        seq: Number(info.lastInsertRowid),
        entryId,
        timestampIso,
        experimentKind: input.experimentKind,
        algorithmVersion: input.algorithmVersion,
        datasetSha256: input.datasetSha256,
        datasetTitle: input.datasetTitle,
        provenanceClass: input.provenanceClass,
        paramsJson,
        resultsJson,
        prevHash,
        entryHash,
      };
    });
  }

  async verifyLedgerIntegrity(): Promise<LedgerIntegrityStatus> {
    const entries = this.readLedgerEntriesSync();
    if (entries.length === 0) {
      return {
        valid: true,
        totalEntries: 0,
        headHash: 'GENESIS',
        brokenAtSeq: null,
        reason: 'Registre immuable vide (état initial GENESIS valide).',
      };
    }

    let expectedPrev = 'GENESIS';
    for (const entry of entries) {
      if (entry.prevHash !== expectedPrev) {
        return {
          valid: false,
          totalEntries: entries.length,
          headHash: entries[entries.length - 1].entryHash,
          brokenAtSeq: entry.seq,
          reason: `Rupture du chaînage prev_hash à seq=${entry.seq}.`,
        };
      }
      const recomputed = computeLedgerEntryHash({
        prevHash: entry.prevHash,
        entryId: entry.entryId,
        timestampIso: entry.timestampIso,
        experimentKind: entry.experimentKind,
        algorithmVersion: entry.algorithmVersion,
        datasetSha256: entry.datasetSha256,
        datasetTitle: entry.datasetTitle,
        provenanceClass: entry.provenanceClass,
        paramsJson: entry.paramsJson,
        resultsJson: entry.resultsJson,
      });
      if (recomputed !== entry.entryHash) {
        return {
          valid: false,
          totalEntries: entries.length,
          headHash: entries[entries.length - 1].entryHash,
          brokenAtSeq: entry.seq,
          reason: `Empreinte SHA-256 invalide à seq=${entry.seq}.`,
        };
      }
      expectedPrev = entry.entryHash;
    }

    return {
      valid: true,
      totalEntries: entries.length,
      headHash: entries[entries.length - 1].entryHash,
      brokenAtSeq: null,
      reason: `Chaîne SHA-256 intègre sur ${entries.length} entrée(s) append-only.`,
    };
  }

  async queryRelevantContext(
    goal: string,
    maxEpisodes = 6,
    maxRules = 6
  ): Promise<{ recentEpisodes: EpisodicMemoryEntry[]; topRules: LearnedRule[] }> {
    const snapshot = await this.load();
    const tokens = new Set(
      goal
        .toLowerCase()
        .split(/\W+/)
        .filter((t) => t.length > 2)
    );

    const scoreOverlap = (text: string): number => {
      let hits = 0;
      const lower = text.toLowerCase();
      tokens.forEach((tok) => {
        if (lower.includes(tok)) hits += 1;
      });
      return hits;
    };

    const recentEpisodes = [...snapshot.episodes]
      .sort(
        (a, b) =>
          scoreOverlap(b.goal + ' ' + b.summary + ' ' + b.actionId) -
          scoreOverlap(a.goal + ' ' + a.summary + ' ' + a.actionId)
      )
      .slice(0, maxEpisodes);

    // Ne promouvoir vers le planificateur que les règles validées (ou en priorité stricte)
    const validatedRules = snapshot.rules.filter((r) => r.validation.status === 'validated');
    const topRules = [...validatedRules]
      .sort(
        (a, b) =>
          scoreOverlap(b.pattern + ' ' + b.recommendation) +
          b.confidence -
          (scoreOverlap(a.pattern + ' ' + a.recommendation) + a.confidence)
      )
      .slice(0, maxRules);

    return { recentEpisodes, topRules };
  }

  /** Réinitialise uniquement les tables mutables (agent, épisodes, règles, jobs) ; le ledger reste immuable. */
  async reset(seed = 7): Promise<RuntimeMemorySnapshot> {
    await this.runSerializedWrite((db) => {
      const now = new Date().toISOString();
      const freshAgent = createInitialAgentSnapshot(seed);
      db.prepare(
        `UPDATE runtime_meta SET schema_version = ?, updated_at_iso = ?, agent_snapshot_json = ? WHERE id = 1`
      ).run(RUNTIME_MEMORY_SCHEMA_VERSION, now, JSON.stringify(freshAgent));
      db.exec('DELETE FROM episodes; DELETE FROM rules; DELETE FROM compute_jobs;');
      this.episodeCounter = 0;
      this.jobCounter = 0;
    });
    return this.load();
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}
