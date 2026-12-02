import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Compass,
  Play,
  CheckCircle2,
  ShieldAlert,
  Download,
  RotateCcw,
  Sparkles,
  FlaskConical,
  Database,
  ArrowRight,
  Lock,
  Cpu,
  HardDrive,
  Brain,
  Loader2,
  ShieldCheck,
  SlidersHorizontal,
  GitCompare,
  Activity,
  ZapOff,
} from 'lucide-react';
import {
  ACTIVE_AGENT_SCHEMA_VERSION,
  ActiveExperimentAgent,
  AgentHistoryEntry,
  ExperimentProposal,
  ExternalComparisonResult,
  SIMULATOR_ACTION_CATALOG,
  extractAgentObservationFromSimulation,
} from '../active_experiment_design/activeExperimentAgent';
import type {
  ComputeJobRecord,
  EpisodicMemoryEntry,
  EvaluateObservationResponse,
  ExecuteProposalResponse,
  ExperimentAResult,
  ExperimentBResult,
  ExperimentCResult,
  ImmutableLedgerEntry,
  LearnedRule,
  LedgerIntegrityStatus,
  OrchestrationReport,
  ServerRuntimeStatePayload,
  TrainBatchResponse,
  WorkerPoolMetrics,
  WorkerTimeoutSelfTestResult,
} from '../server_runtime/types';
import type { NormalizedDataset, SignalRegime, SimulationResult } from '../types';
import { analyzeNormalizedDataset } from '../utils/quantumMath';

interface ActiveExperimentPanelProps {
  simulation: SimulationResult;
  activeDataset: NormalizedDataset | null;
  isBlindMasked?: boolean;
  maskedTitle?: string;
  onApplySimulatorParameters: (regime: Exclude<SignalRegime, 'external_custom'>, noiseLevel: number) => void;
  onOpenLibrary: () => void;
}

const DEFAULT_WORKER_METRICS: WorkerPoolMetrics = {
  maxConcurrency: 2,
  defaultTimeoutMs: 30000,
  activeWorkers: 0,
  queuedJobs: 0,
  completedJobs: 0,
  failedJobs: 0,
  avgDurationMs: 0,
};

const DEFAULT_LEDGER_INTEGRITY: LedgerIntegrityStatus = {
  valid: true,
  totalEntries: 0,
  headHash: 'GENESIS',
  brokenAtSeq: null,
  reason: 'En attente de synchronisation SQLite...',
};

async function readJsonResponse<T>(resp: Response): Promise<T> {
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `Erreur serveur HTTP ${resp.status}`);
  }
  return data;
}

export const ActiveExperimentPanel: React.FC<ActiveExperimentPanelProps> = ({
  simulation,
  activeDataset,
  isBlindMasked = false,
  maskedTitle,
  onApplySimulatorParameters,
  onOpenLibrary,
}) => {
  const [agent, setAgent] = useState<ActiveExperimentAgent>(
    () => new ActiveExperimentAgent(SIMULATOR_ACTION_CATALOG, ['M0', 'M1', 'M2'], { seed: 7 })
  );
  const [agentVersion, setAgentVersion] = useState<number>(0);
  const [pendingProposal, setPendingProposal] = useState<ExperimentProposal | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [externalComparison, setExternalComparison] = useState<ExternalComparisonResult | null>(null);
  const [allowExploration, setAllowExploration] = useState<boolean>(true);

  // État synchronisé avec le runtime serveur SQLite WAL + workers Python + Gemini
  const [isHydrating, setIsHydrating] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [storagePath, setStoragePath] = useState<string>('data/runtime/aetherq_runtime.sqlite');
  const [workerMetrics, setWorkerMetrics] = useState<WorkerPoolMetrics>(DEFAULT_WORKER_METRICS);
  const [episodes, setEpisodes] = useState<EpisodicMemoryEntry[]>([]);
  const [learnedRules, setLearnedRules] = useState<LearnedRule[]>([]);
  const [workerJobs, setWorkerJobs] = useState<ComputeJobRecord[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<ImmutableLedgerEntry[]>([]);
  const [ledgerIntegrity, setLedgerIntegrity] = useState<LedgerIntegrityStatus>(
    DEFAULT_LEDGER_INTEGRITY
  );
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(false);
  const [geminiModel, setGeminiModel] = useState<string>('gemini-4-hydrogen');
  const [memoryTab, setMemoryTab] = useState<'rules' | 'ledger' | 'episodes' | 'jobs'>('rules');

  // Résultats Expériences A / B / C & Test Timeout Worker
  const [expAResult, setExpAResult] = useState<ExperimentAResult | null>(null);
  const [expBResult, setExpBResult] = useState<ExperimentBResult | null>(null);
  const [expCResult, setExpCResult] = useState<ExperimentCResult | null>(null);
  const [timeoutSelfTest, setTimeoutSelfTest] = useState<WorkerTimeoutSelfTestResult | null>(null);

  // Orchestration @google/genai côté serveur
  const [orchestrationGoal, setOrchestrationGoal] = useState<string>(
    'Réduire l’entropie H(M0, M1, M2) sur le simulateur validé et vérifier la stabilité des signatures.'
  );
  const [orchestrationMaxSteps, setOrchestrationMaxSteps] = useState<number>(2);
  const [orchestrationReport, setOrchestrationReport] = useState<OrchestrationReport | null>(null);
  const [orchestrationError, setOrchestrationError] = useState<string | null>(null);

  const applyServerState = useCallback((payload: ServerRuntimeStatePayload) => {
    setAgent(ActiveExperimentAgent.fromSnapshot(payload.agentSnapshot));
    setPendingProposal(payload.pendingProposal);
    setStoragePath(payload.storagePath);
    setWorkerMetrics(payload.workerMetrics);
    setEpisodes(payload.episodes);
    setLearnedRules(payload.rules);
    setWorkerJobs(payload.jobs);
    setLedgerEntries(payload.ledgerEntries ?? []);
    setLedgerIntegrity(payload.ledgerIntegrity ?? DEFAULT_LEDGER_INTEGRITY);
    setGeminiConfigured(payload.geminiConfigured);
    setGeminiModel(payload.geminiModel);
    if (payload.lastExperimentA) setExpAResult(payload.lastExperimentA);
    if (payload.lastExperimentB) setExpBResult(payload.lastExperimentB);
    if (payload.lastExperimentC) setExpCResult(payload.lastExperimentC);
    setAgentVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadInitialState = async () => {
      try {
        setIsHydrating(true);
        const resp = await fetch('/api/runtime/state');
        const payload = await readJsonResponse<ServerRuntimeStatePayload>(resp);
        if (!cancelled) {
          applyServerState(payload);
        }
      } catch (err) {
        if (!cancelled) {
          setLastError(
            err instanceof Error
              ? err.message
              : 'Impossible de joindre le runtime serveur AETHER-Q.'
          );
        }
      } finally {
        if (!cancelled) {
          setIsHydrating(false);
        }
      }
    };
    void loadInitialState();
    return () => {
      cancelled = true;
    };
  }, [applyServerState]);

  const currentObs = useMemo(
    () => extractAgentObservationFromSimulation(simulation),
    [simulation]
  );

  const currentStateToken = useMemo(
    () =>
      agent.encodeState(
        currentObs.posterior,
        currentObs.dataQuality,
        currentObs.memoryIndex
      ),
    [agent, agentVersion, currentObs]
  );

  const currentQRow = useMemo(() => {
    const row = agent.qValues[currentStateToken];
    return row ? [...row] : Array(agent.actions.length).fill(0);
  }, [agent, agentVersion, currentStateToken]);

  const history: AgentHistoryEntry[] = useMemo(
    () => [...agent.history].reverse(),
    [agent, agentVersion]
  );

  const allGatesPassed =
    currentObs.gates.G0_PROVENANCE &&
    currentObs.gates.G1_SCHEMA &&
    currentObs.gates.G2_NUMERICAL &&
    currentObs.gates.G3_ANALYSIS;

  const activeSeriesContext = useMemo(() => {
    const targetSim =
      activeDataset
        ? analyzeNormalizedDataset(activeDataset, isBlindMasked ? maskedTitle : undefined)
        : simulation;
    const title = isBlindMasked
      ? maskedTitle || 'Flux Aveugle Masqué'
      : activeDataset?.manifest.title || simulation.regimeLabel || 'Flux Actif AETHER-Q';
    const provenance = isBlindMasked ? 'masqué (mode aveugle)' : targetSim.provenance;
    const sha256 = isBlindMasked
      ? undefined
      : activeDataset?.manifest.file_sha256;
    return {
      series: targetSim.rawTimeSeries,
      title,
      provenance,
      sha256,
      sim: targetSim,
    };
  }, [activeDataset, isBlindMasked, maskedTitle, simulation]);

  const handlePropose = async () => {
    setLastError(null);
    setBusyAction('propose');
    try {
      const resp = await fetch('/api/runtime/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          observation: currentObs,
          allowExploration,
        }),
      });
      const data = await readJsonResponse<{
        proposal: ExperimentProposal;
        state: ServerRuntimeStatePayload;
      }>(resp);
      applyServerState(data.state);
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Erreur lors de la proposition.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveAndRunOnSimulator = async () => {
    if (!pendingProposal) return;
    setLastError(null);
    setBusyAction('execute');
    try {
      const resp = await fetch('/api/runtime/execute-proposal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          proposal: pendingProposal,
          observationBefore: currentObs,
        }),
      });
      const outcome = await readJsonResponse<ExecuteProposalResponse>(resp);
      applyServerState(outcome.state);
      onApplySimulatorParameters(outcome.appliedRegime, outcome.appliedNoiseLevel);
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Échec d’exécution sur simulateur.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTrainEpisodeBatch = async () => {
    setLastError(null);
    setBusyAction('train');
    try {
      const resp = await fetch('/api/runtime/train', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodes: 8,
          observation: currentObs,
        }),
      });
      const data = await readJsonResponse<TrainBatchResponse>(resp);
      applyServerState(data.state);
      onApplySimulatorParameters(data.lastRegime, data.lastNoiseLevel);
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Échec de l’entraînement simulateur.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCompareExternal = async () => {
    setLastError(null);
    setBusyAction('evaluate');
    try {
      const targetObs = extractAgentObservationFromSimulation(activeSeriesContext.sim);
      const resp = await fetch('/api/runtime/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          observation: targetObs,
          title: activeSeriesContext.title,
          provenance: activeSeriesContext.provenance,
        }),
      });
      const data = await readJsonResponse<EvaluateObservationResponse>(resp);
      applyServerState(data.state);
      setExternalComparison(data.comparison);
    } catch (err) {
      setLastError(
        err instanceof Error ? err.message : 'Impossible d’évaluer sur données externes.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunExperimentA = async () => {
    setLastError(null);
    setBusyAction('exp_a');
    try {
      const resp = await fetch('/api/runtime/experiment/a', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          series: activeSeriesContext.series,
          title: activeSeriesContext.title,
          provenance: activeSeriesContext.provenance,
          sha256: activeSeriesContext.sha256,
        }),
      });
      const data = await readJsonResponse<{
        result: ExperimentAResult;
        state: ServerRuntimeStatePayload;
      }>(resp);
      setExpAResult(data.result);
      applyServerState(data.state);
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Échec Expérience A.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunExperimentB = async () => {
    setLastError(null);
    setBusyAction('exp_b');
    try {
      const resp = await fetch('/api/runtime/experiment/b', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          includeSyntheticControls: true, // Explicit reference-control mode, not independent experimental datasets.
          datasets: [
            {
              title: activeSeriesContext.title,
              provenance: activeSeriesContext.provenance,
              sha256: activeSeriesContext.sha256,
              series: activeSeriesContext.series,
            },
          ],
        }),
      });
      const data = await readJsonResponse<{
        result: ExperimentBResult;
        state: ServerRuntimeStatePayload;
      }>(resp);
      setExpBResult(data.result);
      applyServerState(data.state);
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Échec Expérience B.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunExperimentC = async () => {
    setLastError(null);
    setBusyAction('exp_c');
    try {
      const resp = await fetch('/api/runtime/experiment/c', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          series: activeSeriesContext.series,
          title: activeSeriesContext.title,
          provenance: activeSeriesContext.provenance,
          sha256: activeSeriesContext.sha256,
        }),
      });
      const data = await readJsonResponse<{
        result: ExperimentCResult;
        state: ServerRuntimeStatePayload;
      }>(resp);
      setExpCResult(data.result);
      applyServerState(data.state);
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Échec Expérience C.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestWorkerTimeout = async () => {
    setLastError(null);
    setBusyAction('timeout_test');
    try {
      const resp = await fetch('/api/runtime/test-worker-timeout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeoutMs: 220 }),
      });
      const data = await readJsonResponse<{
        result: WorkerTimeoutSelfTestResult;
        state: ServerRuntimeStatePayload;
      }>(resp);
      setTimeoutSelfTest(data.result);
      applyServerState(data.state);
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Échec du test SIGKILL.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyLedger = async () => {
    setLastError(null);
    setBusyAction('verify_ledger');
    try {
      const resp = await fetch('/api/runtime/ledger/verify');
      const status = await readJsonResponse<LedgerIntegrityStatus>(resp);
      setLedgerIntegrity(status);
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Échec de vérification SHA-256.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunGeminiOrchestration = async () => {
    setOrchestrationError(null);
    setLastError(null);
    setBusyAction('orchestrate');
    try {
      const resp = await fetch('/api/runtime/orchestrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          goal: orchestrationGoal,
          maxSteps: orchestrationMaxSteps,
          observation: currentObs,
        }),
      });
      const report = await readJsonResponse<OrchestrationReport>(resp);
      setOrchestrationReport(report);
      applyServerState(report.state);
    } catch (err) {
      setOrchestrationError(
        err instanceof Error ? err.message : 'Erreur d’orchestration @google/genai.'
      );
      try {
        const stateResp = await fetch('/api/runtime/state');
        if (stateResp.ok) {
          const latestState = (await stateResp.json()) as ServerRuntimeStatePayload;
          applyServerState(latestState);
        }
      } catch {
        // Ignore refresh error if server unreachable
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportSnapshot = () => {
    const snapshot = agent.exportSnapshot();
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'active_experiment_agent.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleResetAgent = async () => {
    setLastError(null);
    setOrchestrationError(null);
    setBusyAction('reset');
    try {
      const resp = await fetch('/api/runtime/reset', { method: 'POST', headers:{'Content-Type':'application/json'}, body:'{}' });
      const payload = await readJsonResponse<ServerRuntimeStatePayload>(resp);
      applyServerState(payload);
      setExternalComparison(null);
      setOrchestrationReport(null);
      setExpAResult(null);
      setExpBResult(null);
      setExpCResult(null);
    } catch (err) {
      setLastError(err instanceof Error ? err.message : 'Impossible de réinitialiser le runtime.');
    } finally {
      setBusyAction(null);
    }
  };

  const isBusy = busyAction !== null;
  const validatedRulesCount = learnedRules.filter((r) => r.validation.status === 'validated').length;
  const rejectedRulesCount = learnedRules.length - validatedRulesCount;

  return (
    <div className="space-y-6">
      {/* En-tête & Garde-fou épistémique strict */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <Compass className="w-5 h-5 text-cyan-400" />
              <h2 className="text-base font-bold text-slate-100 font-mono">
                Laboratoire Actif &amp; Runtime Serveur ({ACTIVE_AGENT_SCHEMA_VERSION})
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              Couple <span className="font-mono text-cyan-300">ActiveExperimentAgent</span> à une
              persistance transactionnelle <span className="font-mono text-emerald-300">SQLite WAL</span> avec
              registre immuable SHA-256, validation statistique des règles, workers sous-processus Python
              (<span className="font-mono text-amber-300">SIGKILL</span> sur timeout) et{' '}
              <span className="font-mono text-cyan-300">@google/genai</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <span className="px-2.5 py-1 rounded-lg bg-amber-950/60 border border-amber-700/70 text-amber-200 flex items-center space-x-1.5">
              <Lock className="w-3.5 h-3.5" />
              <span>Approbation Humaine Requise (dispatch_performed=false)</span>
            </span>
            <button
              type="button"
              onClick={handleExportSnapshot}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 transition"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              <span>Exporter JSON</span>
            </button>
            <button
              type="button"
              onClick={() => void handleResetAgent()}
              disabled={isBusy}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-slate-300 border border-slate-700 transition"
              title="Réinitialiser les tables mutables (le registre scientifique reste immuable)"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Réinitialiser</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-2 text-[11px] font-mono">
          {[
            { k: 'Persistance', v: 'SQLite WAL + triggers BEFORE UPDATE/DELETE ABORT' },
            { k: 'Validation Règles', v: 'Seuil statistique n ≥ 3, t ≥ 1.5, cohérence ≥ 66%' },
            { k: 'Workers Python', v: 'Sous-processus isolés + terminaison SIGKILL réelle' },
            { k: 'Expériences A/B/C', v: 'Signatures, inter-datasets & sensibilité (fenêtre, m, τ)' },
            { k: 'Orchestration', v: 'SDK @google/genai serveur + hypothèses M0/M1/M2' },
          ].map((item) => (
            <div
              key={item.k}
              className="p-2.5 rounded-lg bg-slate-900/70 border border-slate-800 space-y-0.5"
            >
              <span className="text-cyan-400 font-bold uppercase block">{item.k}</span>
              <span className="text-slate-300 leading-snug block">{item.v}</span>
            </div>
          ))}
        </div>

        <div className="p-3 rounded-lg bg-slate-900/80 border border-slate-800 text-xs text-slate-300 flex items-start space-x-2">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <p>
            <strong className="text-amber-300">Précaution épistémique &amp; sécurité :</strong> reproduire une
            signature mathématique (<span className="font-mono">λ_max &gt; 0</span>,{' '}
            <span className="font-mono">Z &gt; 2</span>, baisse d’entropie{' '}
            <span className="font-mono">ΔH</span>) ne démontre jamais qu’elle provient d’un mécanisme quantique
            particulier ni d’une non-localité spatiale. Les hypothèses concurrentes{' '}
            <span className="font-mono">M0/M1/M2</span> et les contrôles négatifs restent systématiquement
            conservés.
          </p>
        </div>
      </div>

      {/* État courant & Commandes Human-in-the-Loop */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <h3 className="text-sm font-semibold text-slate-200 font-mono">
              1. État Courant (Pipeline AETHER-Q)
            </h3>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                allGatesPassed
                  ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300'
                  : 'bg-rose-950/70 border-rose-700 text-rose-300'
              }`}
            >
              {allGatesPassed ? 'G0–G3 VALIDÉES' : 'PORTES BLOQUÉES'}
            </span>
          </div>

          <div className="space-y-2 text-xs font-mono tabular-nums">
            {(['M0', 'M1', 'M2'] as const).map((m) => (
              <div key={m} className="space-y-1">
                <div className="flex justify-between text-slate-300">
                  <span>P({m})</span>
                  <span className="text-cyan-300 font-bold">
                    {(currentObs.posterior[m] * 100).toFixed(1)}%
                  </span>
                </div>
                <div className="h-1.5 w-full rounded bg-slate-900 overflow-hidden">
                  <div
                    className={`h-full ${
                      m === 'M2'
                        ? 'bg-rose-500'
                        : m === 'M1'
                        ? 'bg-amber-400'
                        : 'bg-emerald-400'
                    }`}
                    style={{ width: `${Math.round(currentObs.posterior[m] * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums pt-1">
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-[10px] text-slate-400 block">Entropie norm. H</span>
              <span className="text-sm font-bold text-cyan-300">
                {currentObs.normalizedEntropy.toFixed(4)}
              </span>
            </div>
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-[10px] text-slate-400 block">Qualité / Mémoire</span>
              <span className="text-sm font-bold text-slate-200">
                {currentObs.dataQuality.toFixed(2)} / {currentObs.memoryIndex.toFixed(2)}
              </span>
            </div>
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-[10px] text-slate-400 block">Pas persistés (SQLite)</span>
              <span className="text-sm font-bold text-purple-300" data-testid="agent-steps-count">
                {isHydrating ? '...' : agent.steps}
              </span>
            </div>
            <div className="p-2.5 rounded bg-slate-900 border border-slate-800">
              <span className="text-[10px] text-slate-400 block">Exploration ε</span>
              <span className="text-sm font-bold text-amber-300">{agent.epsilon.toFixed(3)}</span>
            </div>
          </div>

          <div className="text-[10px] font-mono text-slate-400 bg-slate-900/50 p-2 rounded border border-slate-800 break-all">
            state_token: {currentStateToken}
          </div>
        </div>

        {/* Panneau Proposition & Approbation Humaine */}
        <div className="lg:col-span-2 bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <h3 className="text-sm font-semibold text-slate-200 font-mono">
              2. Boucle Contrôlée : Proposition → Approbation Humaine → Worker Serveur
            </h3>
            <label className="flex items-center space-x-2 text-xs font-mono text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={allowExploration}
                onChange={(e) => setAllowExploration(e.target.checked)}
                className="accent-cyan-500"
              />
              <span>Exploration ε-greedy</span>
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handlePropose()}
              disabled={isBusy}
              className="flex items-center space-x-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 text-xs font-mono font-bold transition"
            >
              {busyAction === 'propose' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>Proposer une Configuration</span>
            </button>

            <button
              type="button"
              onClick={() => void handleApproveAndRunOnSimulator()}
              disabled={!pendingProposal || isBusy}
              className="flex items-center space-x-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-mono font-bold transition"
            >
              {busyAction === 'execute' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>Approuver &amp; Exécuter sur Simulateur</span>
            </button>

            <button
              type="button"
              onClick={() => void handleTrainEpisodeBatch()}
              disabled={isBusy}
              className="flex items-center space-x-2 px-3.5 py-2 rounded-lg bg-purple-950/70 hover:bg-purple-900/70 disabled:opacity-60 text-purple-200 border border-purple-700 text-xs font-mono transition"
            >
              {busyAction === 'train' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>Entraîner sur Simulateur (8 pas)</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCompareExternal()}
              disabled={isBusy}
              className="flex items-center space-x-2 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-cyan-300 border border-slate-700 text-xs font-mono transition"
            >
              {busyAction === 'evaluate' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Database className="w-3.5 h-3.5" />
              )}
              <span>Évaluer sur Données Actives</span>
            </button>
          </div>

          {lastError && (
            <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-700 text-xs font-mono text-rose-200">
              {lastError}
            </div>
          )}

          {pendingProposal ? (
            <div
              data-testid="active-proposal-card"
              className="p-4 rounded-xl bg-cyan-950/20 border border-cyan-700/70 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="font-bold text-cyan-300">
                  Proposition en attente : {pendingProposal.action_id} (
                  {pendingProposal.exploratory ? 'exploratoire' : 'gloutonne'})
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-950/70 border border-amber-700 text-amber-200 text-[10px]">
                  requires_human_approval=true | dispatch_performed=false
                </span>
              </div>
              <pre className="text-[11px] font-mono text-slate-300 bg-slate-950/80 p-3 rounded-lg border border-slate-800 overflow-x-auto">
                {JSON.stringify(pendingProposal, null, 2)}
              </pre>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-slate-900/40 border border-dashed border-slate-800 text-xs font-mono text-slate-400">
              Aucune proposition en attente. Cliquez sur « Proposer une Configuration » pour obtenir une
              recommandation persistée côté serveur sans effet matériel.
            </div>
          )}

          {externalComparison && (
            <div
              data-testid="external-comparison-card"
              className="p-4 rounded-xl bg-purple-950/30 border border-purple-700/70 space-y-2 text-xs font-mono"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-purple-200 flex items-center space-x-1.5">
                  <FlaskConical className="w-4 h-4 text-purple-400" />
                  <span>Évaluation Comparée : {externalComparison.externalTitle}</span>
                </span>
                <button
                  type="button"
                  onClick={onOpenLibrary}
                  className="text-[11px] text-cyan-300 hover:underline flex items-center space-x-1"
                >
                  <span>Charger un autre jeu de la Bibliothèque</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
              <p className="text-slate-300">{externalComparison.summary}</p>
              <div className="flex flex-wrap gap-3 text-[11px] text-slate-400 tabular-nums">
                <span>
                  Provenance : <strong className="text-slate-200">{externalComparison.externalProvenance}</strong>
                </span>
                <span>
                  Entropie H : <strong className="text-cyan-300">{externalComparison.externalEntropy.toFixed(4)}</strong>
                </span>
                <span>
                  KL(P || U) : <strong className="text-purple-300">{externalComparison.klDivergenceBits.toFixed(4)} bits</strong>
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Section 3 : Banc d'Expériences Scientifiques A, B, C (Workers Python + Ledger Immuable) */}
      <div
        data-testid="experiments-lab-section"
        className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-slate-200 font-mono flex items-center space-x-2">
              <FlaskConical className="w-4 h-4 text-cyan-400" />
              <span>3. Banc d’Expériences Scientifiques (Workers Python Isolés &amp; Traçabilité SHA-256)</span>
            </h3>
            <p className="text-xs text-slate-400">
              Cible active : <span className="font-mono text-cyan-300">{activeSeriesContext.title}</span> (
              {activeSeriesContext.series.length} pts • provenance={activeSeriesContext.provenance}). Chaque
              expérience produit une entrée append-only dans <span className="font-mono">experiment_ledger</span>.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="run-exp-a-btn"
              onClick={() => void handleRunExperimentA()}
              disabled={isBusy}
              className="flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 text-xs font-mono font-bold transition"
            >
              {busyAction === 'exp_a' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Activity className="w-3.5 h-3.5" />
              )}
              <span>Exp. A : Signatures</span>
            </button>
            <button
              type="button"
              data-testid="run-exp-b-btn"
              onClick={() => void handleRunExperimentB()}
              disabled={isBusy}
              className="flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-cyan-300 border border-slate-700 text-xs font-mono transition"
            >
              {busyAction === 'exp_b' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <GitCompare className="w-3.5 h-3.5" />
              )}
              <span>Exp. B : Inter-Datasets</span>
            </button>
            <button
              type="button"
              data-testid="run-exp-c-btn"
              onClick={() => void handleRunExperimentC()}
              disabled={isBusy}
              className="flex items-center space-x-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-purple-300 border border-slate-700 text-xs font-mono transition"
            >
              {busyAction === 'exp_c' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <SlidersHorizontal className="w-3.5 h-3.5" />
              )}
              <span>Exp. C : Paramètres</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Expérience A */}
          <div
            data-testid="exp-a-card"
            className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-2 text-xs font-mono"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
              <span className="font-bold text-cyan-300">Expérience A : Signatures Déterministes</span>
              {expAResult && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] border ${
                    expAResult.signatureDetected
                      ? 'bg-rose-950/70 border-rose-700 text-rose-200'
                      : 'bg-emerald-950/70 border-emerald-700 text-emerald-200'
                  }`}
                >
                  {expAResult.signatureDetected ? 'H0 REJETÉE SOUS HYPOTHÈSES' : 'H0 NON REJETÉE'}
                </span>
              )}
            </div>
            {expAResult ? (
              <div className="space-y-1.5 tabular-nums text-[11px] text-slate-300">
                <div>
                  Classe heuristique : <strong className="text-slate-100">{expAResult.fullAnalysis.winningModel}</strong>
                </div>
                <div className="grid grid-cols-2 gap-1 text-slate-400">
                  <span>λ_max ({expAResult.fullAnalysis.lambdaUnit || 'unité non documentée'}) = <strong className="text-cyan-300">{expAResult.fullAnalysis.lambdaMax}</strong></span>
                  <span>Z_surr = <strong className="text-cyan-300">{expAResult.fullAnalysis.surrogateZScore}</strong></span>
                  <span>D2 = <strong className="text-slate-200">{expAResult.fullAnalysis.d2}</strong></span>
                  <span>Concordance des moitiés = <strong className="text-slate-200">{expAResult.stationarityConsistent ? 'OK' : 'Variable'}</strong></span>
                </div>
                {expAResult.fullAnalysis.surrogateRankP !== undefined && <div>p de rang = {expAResult.fullAnalysis.surrogateRankP} ({expAResult.fullAnalysis.surrogateCount} surrogates). Portée conditionnelle.</div>}
                {expAResult.inputEvidence && <div className="break-all text-[10px]">Série soumise : {expAResult.inputEvidence.sampleCount} points · SHA-256 {expAResult.inputEvidence.seriesSha256} · provenance déclarée, non vérifiée.</div>}
                <div className="p-2 rounded bg-slate-950 border border-slate-800 text-[10px]">
                  Contrôle négatif M0 : {expAResult.negativeControlM0.winningModel} (Z=
                  {expAResult.negativeControlM0.surrogateZScore}, faux-positif=
                  <strong className={expAResult.negativeControlM0.falsePositiveTriggered ? 'text-rose-400' : 'text-emerald-400'}>
                    {String(expAResult.negativeControlM0.falsePositiveTriggered)}
                  </strong>
                  )
                </div>
                <p className="text-[10px] text-amber-200/90 leading-snug">{expAResult.epistemicCaution}</p>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                Compare M0/M1/M2 face aux surrogates à phases FFT randomisées, teste la stationnarité par
                moitiés et exécute un contrôle négatif M0.
              </p>
            )}
          </div>

          {/* Expérience B */}
          <div
            data-testid="exp-b-card"
            className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-2 text-xs font-mono"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
              <span className="font-bold text-cyan-300">Expérience B : Série + contrôles synthétiques</span>
              {expBResult && (
                <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-950 border border-slate-700 text-slate-300">
                  {expBResult.datasetsCompared} jeux
                </span>
              )}
            </div>
            {expBResult ? (
              <div className="space-y-1.5 tabular-nums text-[11px] text-slate-300">
                <div className="text-slate-400">
                  Dispersion : σ(D2)=<strong className="text-cyan-300">{expBResult.invariantSpread.d2Std}</strong> ·
                  σ(λ)=<strong className="text-cyan-300">{expBResult.invariantSpread.lambdaStd}</strong>
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {expBResult.profiles.map((p, i) => (
                    <div key={`${p.title}-${i}`} className="p-1.5 rounded bg-slate-950 border border-slate-800 text-[10px] flex justify-between gap-2">
                      <span className="truncate text-slate-200">{p.title} · {p.provenance} (déclarée)</span>
                      <span className="text-cyan-300 shrink-0">
                        {p.winningModel.split('_')[0]} | D2={p.d2} | Z={p.surrogateZScore}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="text-[10px] text-amber-200/90 leading-snug">{expBResult.epistemicCaution}</p>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                Compare la série active aux contrôles M0/M1 (ou plusieurs acquisitions) pour mesurer la
                dispersion de (λ_max, D2, mémoire) sans confondre provenance et causalité.
              </p>
            )}
          </div>

          {/* Expérience C */}
          <div
            data-testid="exp-c-card"
            className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-2 text-xs font-mono"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
              <span className="font-bold text-purple-300">Expérience C : Balayage Paramètres</span>
              {expCResult && (
                <span className="px-1.5 py-0.5 rounded text-[10px] bg-purple-950/70 border border-purple-700 text-purple-200">
                  stabilité {(expCResult.modelStabilityRatio * 100).toFixed(0)}%
                </span>
              )}
            </div>
            {expCResult ? (
              <div className="space-y-1.5 tabular-nums text-[11px] text-slate-300">
                <div>
                  Dominant : <strong className="text-purple-200">{expCResult.dominantModel}</strong> (
                  {expCResult.configurationsTested}/{expCResult.configurationsPlanned ?? expCResult.configurationsTested} configs)
                </div>
                <div className="text-slate-400">
                  Sensibilité : σ(λ)=<strong className="text-slate-200">{expCResult.lambdaSensitivityStd}</strong> ·
                  σ(D2)=<strong className="text-slate-200">{expCResult.d2SensitivityStd}</strong>
                </div>
                <div className="max-h-24 overflow-y-auto text-[10px] bg-slate-950 rounded border border-slate-800 p-1.5 space-y-0.5">
                  {expCResult.gridResults.slice(0, 6).map((row, idx) => (
                    <div key={idx} className="flex justify-between text-slate-400">
                      <span>w={row.windowSize}, m={row.embeddingDimM}, {row.tauMethod}</span>
                      <span className="text-cyan-300">{row.winningModel.split('_')[0]} (Z={row.surrogateZScore})</span>
                    </div>
                  ))}
                </div>
                <p className="text-[10px] text-amber-200/90 leading-snug">{expCResult.epistemicCaution}</p>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                Explore plusieurs fenêtres temporelles, dimensions m ∈ {'{2,3,4}'} et délais τ (AMI / fixes)
                pour quantifier la robustesse des diagnostics.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Catalogue d'actions & Table Q locale */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between border-b border-slate-800 pb-2">
          <h3 className="text-sm font-semibold text-slate-200 font-mono">
            4. Catalogue d’Actions Calibrées &amp; Valeurs Q(s, a) pour l’État Courant
          </h3>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {Object.keys(agent.qValues).length} état(s) visité(s)
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {agent.actions.map((action, idx) => {
            const qVal = currentQRow[idx] ?? 0;
            const isSelected = pendingProposal?.action_id === action.action_id;
            return (
              <div
                key={action.action_id}
                className={`p-3.5 rounded-xl border text-xs transition ${
                  isSelected
                    ? 'bg-cyan-950/30 border-cyan-500/70'
                    : 'bg-slate-900/50 border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-mono font-bold text-slate-100">{action.label}</span>
                  <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-700 font-mono tabular-nums text-cyan-300">
                    Q = {qVal.toFixed(4)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mb-2">{action.description}</p>
                <div className="flex flex-wrap gap-2 text-[10px] font-mono text-slate-300 tabular-nums">
                  <span>id={action.action_id}</span>
                  <span>·</span>
                  <span>fenêtre={action.parameters.windowLabel}</span>
                  <span>·</span>
                  <span>σ={(action.parameters.noiseLevel * 100).toFixed(0)}%</span>
                  <span>·</span>
                  <span>coût={action.cost.toFixed(2)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Historique Q-Learning */}
      <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-200 font-mono border-b border-slate-800 pb-2">
          5. Journal des Mises à Jour Q-Learning ({history.length} étape{history.length > 1 ? 's' : ''})
        </h3>
        {history.length === 0 ? (
          <p className="text-xs font-mono text-slate-500">
            Aucune étape enregistrée pour l’instant. Approuvez une proposition ou lancez un entraînement sur le simulateur validé.
          </p>
        ) : (
          <div className="overflow-x-auto max-h-56 overflow-y-auto">
            <table className="w-full text-left font-mono text-[11px] border-collapse tabular-nums">
              <thead>
                <tr className="text-slate-400 border-b border-slate-800">
                  <th className="py-2 pr-3">Pas</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">ΔH (Gain Info)</th>
                  <th className="py-2 pr-3">Validation Hold-Out</th>
                  <th className="py-2 pr-3">Récompense</th>
                  <th className="py-2 pr-3">Q(s,a)</th>
                  <th className="py-2">ε</th>
                </tr>
              </thead>
              <tbody>
                {history.slice(0, 20).map((row) => (
                  <tr key={row.step} className="border-b border-slate-900 text-slate-300">
                    <td className="py-1.5 pr-3 text-slate-400">#{row.step}</td>
                    <td className="py-1.5 pr-3 text-cyan-300">{row.action_id}</td>
                    <td
                      className={`py-1.5 pr-3 ${
                        row.information_gain >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {row.information_gain >= 0 ? '+' : ''}
                      {row.information_gain.toFixed(4)}
                    </td>
                    <td className="py-1.5 pr-3">{row.validation_gain.toFixed(4)}</td>
                    <td className="py-1.5 pr-3 font-bold text-purple-300">
                      {row.reward.toFixed(4)}
                    </td>
                    <td className="py-1.5 pr-3">
                      {row.q_old.toFixed(3)} → <strong>{row.q_new.toFixed(3)}</strong>
                    </td>
                    <td className="py-1.5 text-slate-400">{row.epsilon.toFixed(3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Section 6 : Runtime Serveur — SQLite WAL, Workers Python (SIGKILL), Validation Statistique & Gemini */}
      <div
        data-testid="server-runtime-section"
        className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center space-x-2">
            <Cpu className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-slate-200 font-mono">
              6. Runtime Serveur : SQLite WAL Immuable, Workers Python &amp; Orchestration @google/genai
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-400">
            <span className="flex items-center space-x-1.5 text-emerald-300">
              <HardDrive className="w-3.5 h-3.5" />
              <span data-testid="server-persistence-path">{storagePath}</span>
            </span>
            <span
              data-testid="ledger-integrity-badge"
              className={`px-2 py-0.5 rounded border text-[10px] ${
                ledgerIntegrity.valid
                  ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300'
                  : 'bg-rose-950/70 border-rose-700 text-rose-300'
              }`}
            >
              SHA-256 : {ledgerIntegrity.valid ? 'INTÈGRE' : 'CORROMPU'} ({ledgerIntegrity.totalEntries})
            </span>
          </div>
        </div>

        {/* Télémétrie File de Calcul Dédiée + Test SIGKILL */}
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-[10px] text-slate-400 uppercase block">Workers actifs / Max</span>
              <span className="text-base font-bold text-cyan-300" data-testid="worker-active-count">
                {workerMetrics.activeWorkers} / {workerMetrics.maxConcurrency}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-[10px] text-slate-400 uppercase block">Jobs en attente</span>
              <span className="text-base font-bold text-slate-200">{workerMetrics.queuedJobs}</span>
            </div>
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-[10px] text-slate-400 uppercase block">Jobs exécutés / Échecs</span>
              <span className="text-base font-bold text-emerald-300" data-testid="worker-completed-jobs">
                {workerMetrics.completedJobs} / {workerMetrics.failedJobs}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
              <span className="text-[10px] text-slate-400 uppercase block">Latence moyenne worker</span>
              <span className="text-base font-bold text-purple-300">
                {workerMetrics.avgDurationMs.toFixed(1)} ms
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-900/50 border border-slate-800 text-xs font-mono">
            <div className="text-slate-300">
              Vigilance workers CPU-bloquants : vérifier que le timeout tue réellement le sous-processus Python
              (<span className="text-amber-300">SIGKILL</span>) et libère immédiatement la file.
            </div>
            <button
              type="button"
              data-testid="test-worker-timeout-btn"
              onClick={() => void handleTestWorkerTimeout()}
              disabled={isBusy}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-amber-950/70 hover:bg-amber-900/70 disabled:opacity-60 text-amber-200 border border-amber-700 text-xs font-mono transition"
            >
              {busyAction === 'timeout_test' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ZapOff className="w-3.5 h-3.5" />
              )}
              <span>Tester Libération Timeout Worker</span>
            </button>
          </div>

          {timeoutSelfTest && (
            <div
              data-testid="worker-timeout-test-result"
              className="p-3 rounded-lg bg-emerald-950/30 border border-emerald-700/60 text-xs font-mono text-emerald-200 space-y-1"
            >
              <div className="font-bold">
                Test SIGKILL &amp; Libération Slot : {timeoutSelfTest.timedOutKilled && timeoutSelfTest.recoverySucceeded ? 'SUCCÈS' : 'ÉCHEC'}
              </div>
              <div className="text-[11px] text-slate-300">{timeoutSelfTest.summary}</div>
              <div className="text-[10px] text-slate-400">
                Erreur timeout : {timeoutSelfTest.killedWorkerError}
              </div>
            </div>
          )}
        </div>

        {/* Panneau Orchestrateur @google/genai */}
        <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-2 text-xs font-mono">
              <Brain className="w-4 h-4 text-cyan-400" />
              <span className="font-semibold text-slate-100">
                Orchestrateur Serveur @google/genai ({geminiModel})
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              {geminiConfigured ? 'Connecteur serveur prêt' : 'Exécution conditionnée par clé serveur'}
            </span>
          </div>

          <div className="flex flex-col md:flex-row gap-2">
            <input
              type="text"
              value={orchestrationGoal}
              onChange={(e) => setOrchestrationGoal(e.target.value)}
              aria-label="Objectif scientifique pour l'orchestrateur Gemini"
              className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-500"
              placeholder="Décrivez l'objectif d'exploration sur simulateur..."
            />
            <select
              value={orchestrationMaxSteps}
              onChange={(e) => setOrchestrationMaxSteps(Number(e.target.value))}
              aria-label="Nombre maximal d'étapes d'orchestration"
              className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-cyan-500"
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n} étape{n > 1 ? 's' : ''} max
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void handleRunGeminiOrchestration()}
              disabled={isBusy || !orchestrationGoal.trim()}
              className="flex items-center justify-center space-x-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-mono font-bold transition whitespace-nowrap"
            >
              {busyAction === 'orchestrate' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Brain className="w-3.5 h-3.5" />
              )}
              <span>Orchestrer via Gemini</span>
            </button>
          </div>

          {orchestrationError && (
            <div
              data-testid="orchestration-error-banner"
              className="p-3 rounded-lg bg-rose-950/50 border border-rose-700 text-xs font-mono text-rose-200"
            >
              {orchestrationError}
            </div>
          )}

          {orchestrationReport && (
            <div
              data-testid="orchestration-report-card"
              className="p-3 rounded-lg bg-slate-950 border border-cyan-800/60 space-y-2 text-xs font-mono"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-cyan-300 font-bold">
                <span>
                  Rapport {orchestrationReport.model} ({orchestrationReport.stepsExecuted} étape(s))
                </span>
                <span className="text-[11px] text-amber-300">
                  dispatch_performed={String(orchestrationReport.dispatchPerformed)}
                </span>
              </div>
              <p className="text-slate-300">{orchestrationReport.finalSummary}</p>
              <div className="space-y-1">
                {orchestrationReport.traces.map((t) => (
                  <div
                    key={t.step}
                    className="text-[11px] text-slate-400 border-t border-slate-900 pt-1"
                  >
                    <strong className="text-slate-200">#{t.step} [{t.toolName}] :</strong> {t.summary}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Mémoire Persistante Structurée, Règles Validées/Rejetées & Registre Immuable */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-900 rounded-lg border border-slate-800 w-fit">
              {[
                {
                  id: 'rules',
                  label: `Règles (${validatedRulesCount} validées / ${rejectedRulesCount} rejetées)`,
                },
                {
                  id: 'ledger',
                  label: `Registre Immuable SHA-256 (${ledgerEntries.length})`,
                },
                { id: 'episodes', label: `Épisodes (${episodes.length})` },
                { id: 'jobs', label: `Journal Workers (${workerJobs.length})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`memory-tab-${tab.id}`}
                  onClick={() => setMemoryTab(tab.id as 'rules' | 'ledger' | 'episodes' | 'jobs')}
                  className={`px-3 py-1.5 rounded-md text-xs font-mono transition ${
                    memoryTab === tab.id
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {memoryTab === 'ledger' && (
              <button
                type="button"
                data-testid="verify-ledger-btn"
                onClick={() => void handleVerifyLedger()}
                disabled={isBusy}
                className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-emerald-300 border border-slate-700 text-xs font-mono transition"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Vérifier Chaîne SHA-256</span>
              </button>
            )}
          </div>

          {memoryTab === 'rules' && (
            <div data-testid="learned-rules-list" className="space-y-2">
              {learnedRules.length === 0 ? (
                <p className="text-xs font-mono text-slate-500">
                  Aucune règle consolidée pour le moment. Exécutez une sonde ou un entraînement simulateur.
                </p>
              ) : (
                learnedRules.map((rule) => {
                  const isValidated = rule.validation?.status === 'validated';
                  return (
                    <div
                      key={rule.id}
                      className={`p-3 rounded-lg border flex flex-wrap items-start justify-between gap-2 text-xs font-mono ${
                        isValidated
                          ? 'bg-emerald-950/20 border-emerald-800/70'
                          : 'bg-slate-900/60 border-slate-800'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-cyan-300 font-semibold">{rule.pattern}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] border ${
                              isValidated
                                ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300'
                                : 'bg-amber-950/70 border-amber-700 text-amber-200'
                            }`}
                          >
                            {isValidated ? 'VALIDÉE (PROMUE)' : 'REJETÉE (NON PROMUE)'}
                          </span>
                        </div>
                        <div className="text-slate-300">{rule.recommendation}</div>
                        {rule.validation && (
                          <div className="text-[10px] text-slate-400 tabular-nums">
                            n={rule.validation.trials} · t={rule.validation.tStatistic.toFixed(2)} ·
                            cohérence={(rule.validation.consistencyRate * 100).toFixed(0)}% · R_moy=
                            {rule.validation.meanReward.toFixed(3)}
                          </div>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 tabular-nums text-right">
                        <div>confiance={(rule.confidence * 100).toFixed(1)}%</div>
                        <div>utilisations={rule.usageCount} · {rule.source}</div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {memoryTab === 'ledger' && (
            <div data-testid="immutable-ledger-list" className="space-y-2">
              <div className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-mono text-slate-300 flex flex-wrap items-center justify-between gap-2">
                <span>{ledgerIntegrity.reason}</span>
                <span className="text-slate-400 truncate max-w-xs">
                  head={ledgerIntegrity.headHash.slice(0, 18)}...
                </span>
              </div>
              {ledgerEntries.length === 0 ? (
                <p className="text-xs font-mono text-slate-500">
                  Aucune entrée dans le registre immuable. Lancez l’Expérience A, B ou C ci-dessus.
                </p>
              ) : (
                <div className="overflow-x-auto max-h-56 overflow-y-auto">
                  <table className="w-full text-left font-mono text-[11px] border-collapse tabular-nums">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800">
                        <th className="py-1.5 pr-3">Seq</th>
                        <th className="py-1.5 pr-3">Expérience</th>
                        <th className="py-1.5 pr-3">Algo</th>
                        <th className="py-1.5 pr-3">Jeu &amp; SHA-256</th>
                        <th className="py-1.5">Hash Chaîné</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerEntries.map((entry) => (
                        <tr key={entry.entryId} className="border-b border-slate-900 text-slate-300">
                          <td className="py-1.5 pr-3 text-emerald-300">#{entry.seq}</td>
                          <td className="py-1.5 pr-3 text-cyan-300">{entry.experimentKind}</td>
                          <td className="py-1.5 pr-3 text-slate-400">{entry.algorithmVersion}</td>
                          <td className="py-1.5 pr-3">
                            {entry.datasetTitle} ({entry.datasetSha256.slice(0, 10)}…)
                          </td>
                          <td className="py-1.5 text-purple-300">
                            {entry.prevHash.slice(0, 8)} → {entry.entryHash.slice(0, 12)}…
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {memoryTab === 'episodes' && (
            <div data-testid="episodic-memory-list" className="overflow-x-auto max-h-56 overflow-y-auto">
              {episodes.length === 0 ? (
                <p className="text-xs font-mono text-slate-500">
                  Aucun épisode persisté sur SQLite.
                </p>
              ) : (
                <table className="w-full text-left font-mono text-[11px] border-collapse tabular-nums">
                  <thead>
                    <tr className="text-slate-400 border-b border-slate-800">
                      <th className="py-1.5 pr-3">Source</th>
                      <th className="py-1.5 pr-3">Action</th>
                      <th className="py-1.5 pr-3">ΔH</th>
                      <th className="py-1.5 pr-3">Hold-Out</th>
                      <th className="py-1.5">Résumé</th>
                    </tr>
                  </thead>
                  <tbody>
                    {episodes.slice(0, 15).map((ep) => (
                      <tr key={ep.id} className="border-b border-slate-900 text-slate-300">
                        <td className="py-1.5 pr-3 text-slate-400">{ep.source}</td>
                        <td className="py-1.5 pr-3 text-cyan-300">{ep.actionId}</td>
                        <td className="py-1.5 pr-3">{ep.informationGain.toFixed(4)}</td>
                        <td className="py-1.5 pr-3">{ep.validationGain.toFixed(4)}</td>
                        <td className="py-1.5 text-slate-300">{ep.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {memoryTab === 'jobs' && (
            <div data-testid="worker-jobs-list" className="overflow-x-auto max-h-56 overflow-y-auto">
              {workerJobs.length === 0 ? (
                <p className="text-xs font-mono text-slate-500">
                  Aucun job worker enregistré pour le moment.
                </p>
              ) : (
                <table className="w-full text-left font-mono text-[11px] border-collapse tabular-nums">
                  <thead>
                    <tr className="text-slate-400 border-b border-slate-800">
                      <th className="py-1.5 pr-3">Tâche</th>
                      <th className="py-1.5 pr-3">Moteur / PID</th>
                      <th className="py-1.5 pr-3">Statut</th>
                      <th className="py-1.5 pr-3">Durée</th>
                      <th className="py-1.5">Détail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workerJobs.slice(0, 15).map((job) => (
                      <tr key={job.jobId} className="border-b border-slate-900 text-slate-300">
                        <td className="py-1.5 pr-3 text-cyan-300">{job.taskType}</td>
                        <td className="py-1.5 pr-3 text-slate-400">
                          {job.workerEngine ?? 'node_queue'}
                          {job.pid ? ` (#${job.pid})` : ''}
                        </td>
                        <td
                          className={`py-1.5 pr-3 ${
                            job.status === 'completed' ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {job.status}
                        </td>
                        <td className="py-1.5 pr-3">{job.durationMs} ms</td>
                        <td className="py-1.5 text-slate-300">{job.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
