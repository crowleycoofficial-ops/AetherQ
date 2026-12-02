/**
 * Contrats TypeScript pour le runtime serveur AETHER-Q :
 * - Mémoire persistante SQLite WAL + historique scientifique immuable chaîné SHA-256
 * - Validation statistique stricte des règles apprises (t-statistique, cohérence, n >= 3)
 * - File de calcul dédiée avec workers sous-processus Python isolés (SIGKILL sur timeout)
 * - Orchestration @google/genai côté serveur
 */

import type {
  ActiveAgentSnapshot,
  AgentUpdateReport,
  ExperimentProposal,
  ExternalComparisonResult,
  ExtractedAgentObservation,
} from '../active_experiment_design/activeExperimentAgent';
import type { SignalRegime } from '../types';

export const RUNTIME_MEMORY_SCHEMA_VERSION = 'aetherq.runtime_memory.v2' as const;

export type ExperimentKind =
  | 'EXP_A_DETERMINISTIC_SIGNATURES'
  | 'EXP_B_INTER_DATASET'
  | 'EXP_C_PARAMETER_SWEEP';

export interface EpisodicMemoryEntry {
  id: string;
  timestampIso: string;
  source: 'human_approval' | 'batch_training' | 'gemini_orchestrator' | 'external_evaluation';
  goal: string;
  actionId: string;
  regime: SignalRegime;
  noiseLevel: number;
  informationGain: number;
  validationGain: number;
  rewardScore: number;
  entropyBefore: number;
  entropyAfter: number;
  success: boolean;
  summary: string;
}

export interface StatisticalRuleValidation {
  trials: number;
  meanReward: number;
  meanInfoGain: number;
  stdReward: number;
  tStatistic: number;
  consistencyRate: number;
  status: 'validated' | 'rejected';
  reason: string;
}

export interface LearnedRule {
  id: string;
  pattern: string;
  recommendation: string;
  confidence: number; // [0, 1]
  usageCount: number;
  source: 'simulator_consolidation' | 'gemini_consolidation';
  updatedAtIso: string;
  validation: StatisticalRuleValidation;
}

export interface ImmutableLedgerEntry {
  seq: number;
  entryId: string;
  timestampIso: string;
  experimentKind: ExperimentKind;
  algorithmVersion: string;
  datasetSha256: string;
  datasetTitle: string;
  provenanceClass: string;
  paramsJson: string;
  resultsJson: string;
  prevHash: string;
  entryHash: string;
}

export interface LedgerIntegrityStatus {
  valid: boolean;
  totalEntries: number;
  headHash: string;
  brokenAtSeq: number | null;
  reason: string;
}

export interface InputEvidence {
  seriesSha256: string;
  sampleCount: number;
  hashEncoding: string;
  analysisWindows: number[][];
  declaredProvenance: string;
  sourceFileSha256Declared: string | null;
  provenanceVerified: false;
}

export interface ExperimentSeriesMetrics {
  surrogateRankP?: number;
  surrogateCount?: number;
  lambdaUnit?: 'per_sample';
  modelSelectionScope?: string;
  sampleCount: number;
  tau: number;
  embeddingDimM: number;
  lambdaMax: number;
  d2: number;
  acf1: number;
  memoryIndex: number;
  surrogateMeanLambda: number;
  surrogateStdLambda: number;
  surrogateZScore: number;
  rejectsLinearH0: boolean;
  winningModel: 'M0_MARKOVIAN' | 'M1_NON_MARKOVIAN_LINEAR' | 'M2_DETERMINISTIC_NONLINEAR';
  competingScores: {
    M0_MARKOVIAN: number;
    M1_NON_MARKOVIAN_LINEAR: number;
    M2_DETERMINISTIC_NONLINEAR: number;
  };
}

export interface ExperimentAResult {
  experiment: 'EXP_A_DETERMINISTIC_SIGNATURES';
  algorithmVersion: string;
  title: string;
  signatureDetected: boolean;
  inputEvidence?: InputEvidence;
  stationarityConsistent: boolean;
  fullAnalysis: ExperimentSeriesMetrics;
  splitValidation: {
    firstHalfModel: string;
    firstHalfZ: number;
    secondHalfModel: string;
    secondHalfZ: number;
  };
  negativeControlM0: {
    winningModel: string;
    surrogateZScore: number;
    falsePositiveTriggered: boolean;
  };
  epistemicCaution: string;
  ledgerEntry?: ImmutableLedgerEntry;
}

export interface ExperimentBProfile {
  inputEvidence?: InputEvidence;
  title: string;
  provenance: string;
  sha256: string;
  winningModel: string;
  lambdaMax: number;
  d2: number;
  memoryIndex: number;
  surrogateZScore: number;
}

export interface ExperimentBResult {
  experiment: 'EXP_B_INTER_DATASET';
  algorithmVersion: string;
  datasetsCompared: number;
  comparisonScope?: 'explicit_synthetic_controls' | 'declared_inputs_only';
  heuristicSimilarity?: boolean;
  profiles: ExperimentBProfile[];
  invariantSpread: {
    lambdaStd: number;
    d2Std: number;
    memoryIndexStd: number;
    distinctWinningModels: string[];
  };
  sharedInvariantDetected: boolean;
  epistemicCaution: string;
  ledgerEntry?: ImmutableLedgerEntry;
}

export interface ExperimentCSweepRow {
  windowSize: number;
  embeddingDimM: number;
  tauMethod: string;
  tauUsed: number;
  lambdaMax: number;
  d2: number;
  surrogateZScore: number;
  winningModel: string;
}

export interface ExperimentCResult {
  experiment: 'EXP_C_PARAMETER_SWEEP';
  algorithmVersion: string;
  title: string;
  configurationsTested: number;
  configurationsPlanned?: number;
  inputEvidence?: InputEvidence;
  dominantModel: string;
  modelStabilityRatio: number;
  lambdaSensitivityStd: number;
  d2SensitivityStd: number;
  gridResults: ExperimentCSweepRow[];
  epistemicCaution: string;
  ledgerEntry?: ImmutableLedgerEntry;
}

export interface WorkerTimeoutSelfTestResult {
  timedOutKilled: boolean;
  killedWorkerError: string;
  recoverySucceeded: boolean;
  recoveryPid: number;
  recoveryDurationMs: number;
  activeWorkersAfterRecovery: number;
  summary: string;
}

export interface ComputeJobRecord {
  jobId: string;
  taskType:
    | 'propose_config'
    | 'execute_simulator_proposal'
    | 'train_simulator_batch'
    | 'evaluate_dataset'
    | 'gemini_orchestration_step'
    | 'experiment_a_signatures'
    | 'experiment_b_inter_datasets'
    | 'experiment_c_parameter_sweep'
    | 'worker_timeout_self_test'
    | 'worker_health_ping';
  status: 'completed' | 'failed';
  startedAtIso: string;
  durationMs: number;
  summary: string;
  errorMessage?: string;
  workerEngine?: 'node_queue' | 'python_subprocess';
  pid?: number;
}

export interface WorkerPoolMetrics {
  maxConcurrency: number;
  defaultTimeoutMs: number;
  activeWorkers: number;
  queuedJobs: number;
  completedJobs: number;
  failedJobs: number;
  avgDurationMs: number;
}

export interface RuntimeMemorySnapshot {
  schemaVersion: typeof RUNTIME_MEMORY_SCHEMA_VERSION;
  updatedAtIso: string;
  agentSnapshot: ActiveAgentSnapshot;
  episodes: EpisodicMemoryEntry[];
  rules: LearnedRule[];
  jobs: ComputeJobRecord[];
  ledgerEntries: ImmutableLedgerEntry[];
}

export interface PlannerDecision {
  reasoning: string;
  actionType: 'CALL_TOOL' | 'FINISH';
  toolName:
    | 'propose_experiment_config'
    | 'run_simulator_holdout_step'
    | 'evaluate_current_observation'
    | 'experiment_a_signatures'
    | 'experiment_b_inter_datasets'
    | 'experiment_c_parameter_sweep'
    | 'none';
  actionIdOverride?: string;
  expectedOutcome: string;
}

export interface LearningConsolidation {
  lessonPattern: string;
  recommendation: string;
  confidenceDelta: number;
}

export interface OrchestrationStepTrace {
  step: number;
  reasoning: string;
  actionType: 'CALL_TOOL' | 'FINISH';
  toolName: string;
  proposal?: ExperimentProposal;
  updateReport?: AgentUpdateReport;
  lesson?: LearnedRule;
  summary: string;
}

export interface OrchestrationReport {
  goal: string;
  model: string;
  stepsExecuted: number;
  completed: boolean;
  finalSummary: string;
  requiresHumanHardwareApproval: true;
  dispatchPerformed: false;
  traces: OrchestrationStepTrace[];
  state: ServerRuntimeStatePayload;
}

export interface ServerRuntimeStatePayload {
  schemaVersion: typeof RUNTIME_MEMORY_SCHEMA_VERSION;
  storageEngine: 'sqlite_wal';
  storagePath: string;
  updatedAtIso: string;
  geminiConfigured: boolean;
  geminiModel: string;
  agentSnapshot: ActiveAgentSnapshot;
  pendingProposal: ExperimentProposal | null;
  episodes: EpisodicMemoryEntry[];
  rules: LearnedRule[];
  jobs: ComputeJobRecord[];
  ledgerEntries: ImmutableLedgerEntry[];
  ledgerIntegrity: LedgerIntegrityStatus;
  workerMetrics: WorkerPoolMetrics;
  lastExperimentA: ExperimentAResult | null;
  lastExperimentB: ExperimentBResult | null;
  lastExperimentC: ExperimentCResult | null;
}

export interface ExecuteProposalResponse {
  state: ServerRuntimeStatePayload;
  updateReport: AgentUpdateReport;
  validationGain: number;
  observationAfter: ExtractedAgentObservation;
  appliedRegime: Exclude<SignalRegime, 'external_custom'>;
  appliedNoiseLevel: number;
}

export interface TrainBatchResponse {
  state: ServerRuntimeStatePayload;
  episodesRun: number;
  lastRegime: Exclude<SignalRegime, 'external_custom'>;
  lastNoiseLevel: number;
  lastUpdate: AgentUpdateReport | null;
}

export interface EvaluateObservationResponse {
  state: ServerRuntimeStatePayload;
  comparison: ExternalComparisonResult;
}
