/**
 * Runtime serveur central d'AETHER-Q :
 * Couple ActiveExperimentAgent à :
 * 1) Une mémoire persistante SQLite WAL + registre scientifique immuable SHA-256 (SqliteRuntimeMemoryStore)
 * 2) Une file de calcul dédiée bornée avec workers Python isolés et libération SIGKILL (DedicatedComputeQueue)
 * 3) Une validation statistique des règles (evaluateRuleStatistically : n>=3, t>=1.5, cohérence>=66%)
 * 4) Une orchestration @google/genai côté serveur (AgentPlannerClient)
 * 5) Les trois expériences scientifiques A, B et C
 */

import { createHash } from 'node:crypto';
import {
  ACTIVE_AGENT_SCHEMA_VERSION,
  ActiveExperimentAgent,
  ExperimentProposal,
  ExternalComparisonResult,
  ExtractedAgentObservation,
  SIMULATOR_ACTION_CATALOG,
  extractAgentObservationFromSimulation,
  normalisePosterior,
  runValidatedSimulatorProposal,
} from '../active_experiment_design/activeExperimentAgent';
import { generateSyntheticQPURawData } from '../utils/quantumMath';
import { DedicatedComputeQueue } from './computeQueue';
import {
  AETHERQ_GEMINI_MODEL,
  AgentPlannerClient,
  GeminiSdkPlannerClient,
  MissingGeminiKeyError,
} from './geminiOrchestrator';
import { evaluateRuleStatistically } from './ruleValidator';
import { SqliteRuntimeMemoryStore } from './sqliteMemoryStore';
import type {
  EpisodicMemoryEntry,
  EvaluateObservationResponse,
  ExecuteProposalResponse,
  ExperimentAResult,
  ExperimentBResult,
  ExperimentCResult,
  LearnedRule,
  LedgerIntegrityStatus,
  OrchestrationReport,
  OrchestrationStepTrace,
  ServerRuntimeStatePayload,
  TrainBatchResponse,
  WorkerTimeoutSelfTestResult,
} from './types';

function computeDefaultObservation(): ExtractedAgentObservation {
  const sim = generateSyntheticQPURawData('hidden_chaotic_attractor', 720, 0.15, 0);
  return extractAgentObservationFromSimulation(sim);
}

function computeDefaultSeries(): number[] {
  const sim = generateSyntheticQPURawData('hidden_chaotic_attractor', 260, 0.15, 0);
  return sim.rawTimeSeries.slice(0, 260);
}

export function checkedSeries(series: unknown, min: number): number[] {
  if (!Array.isArray(series) || series.length < min || series.length > 100000 ||
      series.some(x => typeof x !== 'number' || !Number.isFinite(x) || Math.abs(x) > 1e100))
    throw new Error('Série explicite invalide ou insuffisante.');
  return series.map(x => x === 0 ? 0 : x);
}
export function hashSeriesSha256(series: readonly number[]): string {
  const values=checkedSeries(series,1);
  const bytes=Buffer.alloc(values.length*8);
  values.forEach((v,i)=>bytes.writeDoubleBE(v,i*8));
  return createHash('sha256').update('aetherq.series.f64be.v1\0').update(bytes).digest('hex');
}
function sourceDigest(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/i.test(value)) throw new Error('SHA-256 source invalide.');
  return value.toLowerCase();
}

export class AetherQServerRuntime {
  readonly store: SqliteRuntimeMemoryStore;
  readonly computeQueue: DedicatedComputeQueue;
  readonly planner: AgentPlannerClient;
  private pendingProposal: ExperimentProposal | null = null;
  private seedCounter = 101;
  private initializationPromise: Promise<void> | null = null;
  private lastExperimentA: ExperimentAResult | null = null;
  private lastExperimentB: ExperimentBResult | null = null;
  private lastExperimentC: ExperimentCResult | null = null;

  constructor(options?: {
    storagePath?: string;
    maxConcurrency?: number;
    defaultTimeoutMs?: number;
    planner?: AgentPlannerClient;
  }) {
    this.store = new SqliteRuntimeMemoryStore(
      options?.storagePath ?? './data/runtime/aetherq_runtime.sqlite'
    );
    this.computeQueue = new DedicatedComputeQueue(
      options?.maxConcurrency ?? 2,
      options?.defaultTimeoutMs ?? 30_000,
      async (jobRecord) => {
        await this.store.appendJob(jobRecord);
      }
    );
    this.planner = options?.planner ?? new GeminiSdkPlannerClient();
  }

  private async ensureReady(): Promise<void> {
    if (!this.initializationPromise) {
      this.initializationPromise = this.store.load().then(() => undefined);
    }
    await this.initializationPromise;
  }

  private async loadAgent(): Promise<ActiveExperimentAgent> {
    await this.ensureReady();
    const snapshot = await this.store.load();
    return ActiveExperimentAgent.fromSnapshot(snapshot.agentSnapshot);
  }

  async getStatePayload(): Promise<ServerRuntimeStatePayload> {
    await this.ensureReady();
    const snapshot = await this.store.load();
    const ledgerIntegrity = await this.store.verifyLedgerIntegrity();
    return {
      schemaVersion: snapshot.schemaVersion,
      storageEngine: 'sqlite_wal',
      storagePath: this.store.filePath,
      updatedAtIso: snapshot.updatedAtIso,
      geminiConfigured: this.planner.isConfigured(),
      geminiModel: this.planner.modelName || AETHERQ_GEMINI_MODEL,
      agentSnapshot: snapshot.agentSnapshot,
      pendingProposal: this.pendingProposal,
      episodes: [...snapshot.episodes].reverse().slice(0, 30),
      rules: [...snapshot.rules].sort((a, b) => b.confidence - a.confidence).slice(0, 20),
      jobs: [...snapshot.jobs].reverse().slice(0, 25),
      ledgerEntries: [...snapshot.ledgerEntries].reverse().slice(0, 25),
      ledgerIntegrity,
      workerMetrics: this.computeQueue.getMetrics(),
      lastExperimentA: this.lastExperimentA,
      lastExperimentB: this.lastExperimentB,
      lastExperimentC: this.lastExperimentC,
    };
  }

  async verifyLedger(): Promise<LedgerIntegrityStatus> {
    await this.ensureReady();
    return this.store.verifyLedgerIntegrity();
  }

  async propose(params: {
    observation?: ExtractedAgentObservation;
    allowExploration?: boolean;
  }): Promise<{ proposal: ExperimentProposal; state: ServerRuntimeStatePayload }> {
    const obs = params.observation ?? computeDefaultObservation();
    const { result: proposal } = await this.computeQueue.run(
      'propose_config',
      async () => {
        const agent = await this.loadAgent();
        const nextProposal = agent.selectAction(obs.posterior, {
          dataQuality: obs.dataQuality,
          memoryIndex: obs.memoryIndex,
          gates: obs.gates,
          allowExploration: params.allowExploration ?? true,
        });
        this.pendingProposal = nextProposal;
        await this.store.saveAgentSnapshot(agent.exportSnapshot());
        return nextProposal;
      },
      (prop) =>
        `Proposition ${prop.action_id} (${prop.exploratory ? 'exploratoire' : 'gloutonne'}, dispatch=false)`
    );

    return {
      proposal,
      state: await this.getStatePayload(),
    };
  }

  async executeProposal(params: {
    proposal?: ExperimentProposal;
    observationBefore?: ExtractedAgentObservation;
    seed?: number;
  }): Promise<ExecuteProposalResponse> {
    const targetProposal = params.proposal ?? this.pendingProposal;
    if (!targetProposal) {
      throw new Error('Aucune proposition en attente à exécuter sur le simulateur.');
    }
    const obsBefore = params.observationBefore ?? computeDefaultObservation();
    const nextSeed = params.seed ?? (this.seedCounter += 13);

    const { result: outcome } = await this.computeQueue.run(
      'execute_simulator_proposal',
      async () => {
        const agent = await this.loadAgent();
        const stepOutcome = runValidatedSimulatorProposal(
          agent,
          targetProposal,
          obsBefore,
          nextSeed
        );

        await this.store.saveAgentSnapshot(agent.exportSnapshot());
        await this.store.appendEpisode({
          id: `ep_${Date.now()}_${agent.steps}`,
          timestampIso: new Date().toISOString(),
          source: 'human_approval',
          goal: 'Exécution approuvée sur simulateur validé + hold-out',
          actionId: targetProposal.action_id,
          regime: targetProposal.parameters.regime,
          noiseLevel: targetProposal.parameters.noiseLevel,
          informationGain: stepOutcome.updateReport.information_gain,
          validationGain: stepOutcome.validationGain,
          rewardScore: stepOutcome.updateReport.reward,
          entropyBefore: stepOutcome.updateReport.normalised_entropy_before,
          entropyAfter: stepOutcome.updateReport.normalised_entropy_after,
          success: stepOutcome.updateReport.reward > -0.2,
          summary: `Pas #${agent.steps} (${targetProposal.action_id}) : ΔH=${stepOutcome.updateReport.information_gain.toFixed(4)}, hold-out=${stepOutcome.validationGain.toFixed(4)}, R=${stepOutcome.updateReport.reward.toFixed(4)}.`,
        });

        await this.consolidateSimulatorRule(
          targetProposal.action_id,
          targetProposal.parameters.regime,
          stepOutcome.updateReport.information_gain,
          stepOutcome.validationGain,
          stepOutcome.updateReport.reward
        );

        this.pendingProposal = null;
        return stepOutcome;
      },
      (stepOutcome) =>
        `Simulateur + hold-out (${stepOutcome.proposal.action_id}) : R=${stepOutcome.updateReport.reward.toFixed(4)}`
    );

    return {
      state: await this.getStatePayload(),
      updateReport: outcome.updateReport,
      validationGain: outcome.validationGain,
      observationAfter: outcome.observationAfter,
      appliedRegime: outcome.proposal.parameters.regime,
      appliedNoiseLevel: outcome.proposal.parameters.noiseLevel,
    };
  }

  async trainBatch(params: {
    episodes?: number;
    observation?: ExtractedAgentObservation;
  }): Promise<TrainBatchResponse> {
    const episodeCount = Math.max(1, Math.min(24, Math.floor(params.episodes ?? 8)));
    let obs = params.observation ?? computeDefaultObservation();

    const { result: batchSummary } = await this.computeQueue.run(
      'train_simulator_batch',
      async (signal) => {
        const agent = await this.loadAgent();
        let localSeed = this.seedCounter;
        let lastOutcome: ReturnType<typeof runValidatedSimulatorProposal> | null = null;

        for (let i = 0; i < episodeCount; i += 1) {
          if (signal.aborted) {
            throw new Error('Batch simulateur interrompu par timeout worker.');
          }
          localSeed += 17;
          const prop = agent.selectAction(obs.posterior, {
            dataQuality: obs.dataQuality,
            memoryIndex: obs.memoryIndex,
            gates: obs.gates,
            allowExploration: true,
          });
          lastOutcome = runValidatedSimulatorProposal(agent, prop, obs, localSeed);
          obs = lastOutcome.observationAfter;

          await this.store.appendEpisode({
            id: `ep_${Date.now()}_${agent.steps}`,
            timestampIso: new Date().toISOString(),
            source: 'batch_training',
            goal: `Entraînement simulateur par lot (${episodeCount} pas)`,
            actionId: prop.action_id,
            regime: prop.parameters.regime,
            noiseLevel: prop.parameters.noiseLevel,
            informationGain: lastOutcome.updateReport.information_gain,
            validationGain: lastOutcome.validationGain,
            rewardScore: lastOutcome.updateReport.reward,
            entropyBefore: lastOutcome.updateReport.normalised_entropy_before,
            entropyAfter: lastOutcome.updateReport.normalised_entropy_after,
            success: lastOutcome.updateReport.reward > -0.2,
            summary: `Lot #${agent.steps} (${prop.action_id}) : ΔH=${lastOutcome.updateReport.information_gain.toFixed(4)}, R=${lastOutcome.updateReport.reward.toFixed(4)}.`,
          });

          await this.consolidateSimulatorRule(
            prop.action_id,
            prop.parameters.regime,
            lastOutcome.updateReport.information_gain,
            lastOutcome.validationGain,
            lastOutcome.updateReport.reward
          );
        }

        this.seedCounter = localSeed;
        this.pendingProposal = null;
        await this.store.saveAgentSnapshot(agent.exportSnapshot());
        return lastOutcome;
      },
      (lastOutcome) =>
        `Entraînement ${episodeCount} pas terminé (dernier=${lastOutcome?.proposal.action_id ?? 'aucun'})`
    );

    return {
      state: await this.getStatePayload(),
      episodesRun: episodeCount,
      lastRegime: batchSummary?.proposal.parameters.regime ?? 'hidden_chaotic_attractor',
      lastNoiseLevel: batchSummary?.proposal.parameters.noiseLevel ?? 0.15,
      lastUpdate: batchSummary?.updateReport ?? null,
    };
  }

  async evaluateObservation(params: {
    observation?: ExtractedAgentObservation;
    title?: string;
    provenance?: string;
  }): Promise<EvaluateObservationResponse> {
    const extObs = params.observation ?? computeDefaultObservation();
    const title = params.title?.trim() || 'Flux Actif AETHER-Q';
    const provenance = params.provenance?.trim() || 'synthetic_simulation';

    const { result: comparison } = await this.computeQueue.run(
      'evaluate_dataset',
      async () => {
        const agent = await this.loadAgent();
        const recommended = agent.bestAction(extObs.posterior, {
          dataQuality: extObs.dataQuality,
          memoryIndex: extObs.memoryIndex,
          gates: extObs.gates,
        });

        const pExt = normalisePosterior(extObs.posterior, ['M0', 'M1', 'M2']);
        const uniform = [1 / 3, 1 / 3, 1 / 3];
        let kl = 0;
        for (let i = 0; i < 3; i += 1) {
          if (pExt[i] > 1e-9) {
            kl += pExt[i] * Math.log2(pExt[i] / uniform[i]);
          }
        }

        const comp: ExternalComparisonResult = {
          externalTitle: title,
          externalProvenance: provenance,
          externalPosterior: extObs.posterior,
          externalEntropy: extObs.normalizedEntropy,
          recommendedAction: recommended,
          klDivergenceBits: Number(kl.toFixed(4)),
          summary: `Sur "${title}", la sonde recommandée sans exploration est "${recommended.action_id}" (entropie courante H=${extObs.normalizedEntropy.toFixed(
            3
          )}, divergence vs uniforme=${kl.toFixed(3)} bits).`,
        };

        await this.store.appendEpisode({
          id: `ep_eval_${Date.now()}`,
          timestampIso: new Date().toISOString(),
          source: 'external_evaluation',
          goal: `Évaluation politique sur "${title}"`,
          actionId: recommended.action_id,
          regime: recommended.parameters.regime,
          noiseLevel: recommended.parameters.noiseLevel,
          informationGain: 0,
          validationGain: 0,
          rewardScore: 0,
          entropyBefore: extObs.normalizedEntropy,
          entropyAfter: extObs.normalizedEntropy,
          success: true,
          summary: comp.summary,
        });

        return comp;
      },
      (comp) => `Évaluation "${comp.externalTitle}" → ${comp.recommendedAction.action_id}`
    );

    return {
      state: await this.getStatePayload(),
      comparison,
    };
  }

  /** Expérience A : Recherche de signatures déterministes face aux surrogates FFT et contrôle M0. */
  async runExperimentA(params?: {
    series?: number[];
    title?: string;
    sha256?: string;
    provenance?: string;
  }): Promise<{ result: ExperimentAResult; state: ServerRuntimeStatePayload }> {
    await this.ensureReady();
    const series = checkedSeries(params?.series, 120);
    const title = params?.title?.trim() || 'Série IQ / Observable Active';
    const provenance = params?.provenance?.trim() || 'unknown';
    const sourceFileSha256=sourceDigest(params?.sha256);
    const datasetSha256=hashSeriesSha256(series);

    const { result: raw } = await this.computeQueue.runPythonWorker<ExperimentAResult>(
      'experiment_a_signatures',
      'experiment_a_signatures',
      { series, title, provenance, sourceFileSha256 },
      (res) =>
        `Exp. A (${res.title}) : ${res.fullAnalysis.winningModel}, Z=${res.fullAnalysis.surrogateZScore}, contrôle M0 faux-positif=${res.negativeControlM0.falsePositiveTriggered}`
    );

    const ledgerEntry = await this.store.appendLedgerEntry({
      experimentKind: 'EXP_A_DETERMINISTIC_SIGNATURES',
      algorithmVersion: raw.algorithmVersion,
      datasetSha256,
      datasetTitle: title,
      provenanceClass: provenance,
      params: { sampleCount: series.length, m: 3, tauMode: 'ami', surrogates: 19, sourceFileSha256Declared: sourceFileSha256, provenanceVerified: false },
      results: raw,
    });

    const fullResult: ExperimentAResult = { ...raw, ledgerEntry };
    this.lastExperimentA = fullResult;
    return { result: fullResult, state: await this.getStatePayload() };
  }

  /** Expérience B : Comparaison inter-datasets multi-acquisitions pour invariants communs. */
  async runExperimentB(params?: {
    includeSyntheticControls?: boolean;
    datasets?: Array<{
      title: string;
      provenance: string;
      sha256?: string;
      series: number[];
    }>;
  }): Promise<{ result: ExperimentBResult; state: ServerRuntimeStatePayload }> {
    await this.ensureReady();
    const includeSyntheticControls=params?.includeSyntheticControls===true;
    if (!Array.isArray(params?.datasets) || params.datasets.length < (includeSyntheticControls?1:2) || params.datasets.length > (includeSyntheticControls?2:4))
      throw new Error('Séries explicites requises, contrôles synthétiques uniquement sur demande.');
    const inputSets=params.datasets.map(d=>{
      const series=checkedSeries(d.series,40);
      return {title:d.title,provenance:d.provenance || 'unknown',sha256:hashSeriesSha256(series),sourceFileSha256:sourceDigest(d.sha256),series};
    });

    const { result: raw } = await this.computeQueue.runPythonWorker<ExperimentBResult>(
      'experiment_b_inter_datasets',
      'experiment_b_inter_datasets',
      { datasets: inputSets, includeSyntheticControls },
      (res) =>
        `Exp. B (${res.datasetsCompared} jeux) : σ(D2)=${res.invariantSpread.d2Std}, σ(λ)=${res.invariantSpread.lambdaStd}`
    );

    const combinedSha = createHash('sha256')
      .update(raw.profiles.map((d) => d.sha256).join('|'), 'utf-8')
      .digest('hex');

    const ledgerEntry = await this.store.appendLedgerEntry({
      experimentKind: 'EXP_B_INTER_DATASET',
      algorithmVersion: raw.algorithmVersion,
      datasetSha256: combinedSha,
      datasetTitle: inputSets.map((d) => d.title).join(' vs '),
      provenanceClass: raw.profiles.map((d) => d.provenance).join('+'),
      params: { datasetsCount: raw.datasetsCompared, includeSyntheticControls, provenanceVerified: false },
      results: raw,
    });

    const fullResult: ExperimentBResult = { ...raw, ledgerEntry };
    this.lastExperimentB = fullResult;
    return { result: fullResult, state: await this.getStatePayload() };
  }

  /** Expérience C : Balayage de paramètres (fenêtres, dimension m, délai tau) et stabilité. */
  async runExperimentC(params?: {
    series?: number[];
    title?: string;
    sha256?: string;
    provenance?: string;
  }): Promise<{ result: ExperimentCResult; state: ServerRuntimeStatePayload }> {
    await this.ensureReady();
    const series = checkedSeries(params?.series, 80);
    const title = params?.title?.trim() || 'Observable Active';
    const provenance = params?.provenance?.trim() || 'unknown';
    const sourceFileSha256=sourceDigest(params?.sha256);
    const datasetSha256=hashSeriesSha256(series);

    const { result: raw } = await this.computeQueue.runPythonWorker<ExperimentCResult>(
      'experiment_c_parameter_sweep',
      'experiment_c_parameter_sweep',
      { series, title, provenance, sourceFileSha256 },
      (res) =>
        `Exp. C (${res.configurationsTested} configs) : dominant=${res.dominantModel}, stabilité=${(
          res.modelStabilityRatio * 100
        ).toFixed(0)}%`
    );

    const ledgerEntry = await this.store.appendLedgerEntry({
      experimentKind: 'EXP_C_PARAMETER_SWEEP',
      algorithmVersion: raw.algorithmVersion,
      datasetSha256,
      datasetTitle: title,
      provenanceClass: provenance,
      params: { dims: [2, 3, 4], tauMethods: ['ami', 'fixed_3', 'fixed_6'], sampleCount: series.length, sourceFileSha256Declared: sourceFileSha256, provenanceVerified: false },
      results: raw,
    });

    const fullResult: ExperimentCResult = { ...raw, ledgerEntry };
    this.lastExperimentC = fullResult;
    return { result: fullResult, state: await this.getStatePayload() };
  }

  /** Test réel de vigilance : bloque un worker Python en boucle CPU, le tue par SIGKILL, puis vérifie la reprise. */
  async testWorkerTimeoutLiberation(
    timeoutMs = 220
  ): Promise<{ result: WorkerTimeoutSelfTestResult; state: ServerRuntimeStatePayload }> {
    await this.ensureReady();
    let killedWorkerError = '';
    let timedOutKilled = false;

    try {
      await this.computeQueue.runPythonWorker(
        'worker_timeout_self_test',
        'blocking_spin_test',
        { durationSeconds: 12 },
        undefined,
        timeoutMs
      );
    } catch (err) {
      timedOutKilled = true;
      killedWorkerError = err instanceof Error ? err.message : String(err);
    }

    const pingStart = Date.now();
    const ping = await this.computeQueue.runPythonWorker<{
      ok: boolean;
      pid: number;
      pythonVersion: string;
    }>(
      'worker_health_ping',
      'health_ping',
      {},
      (res) => `Ping reprise OK sur worker libéré (PID=${res.pid}, Python ${res.pythonVersion})`,
      3000
    );
    const recoveryDurationMs = Math.max(1, Date.now() - pingStart);
    const metricsAfter = this.computeQueue.getMetrics();

    const result: WorkerTimeoutSelfTestResult = {
      timedOutKilled,
      killedWorkerError,
      recoverySucceeded: Boolean(ping.result.ok),
      recoveryPid: ping.result.pid,
      recoveryDurationMs,
      activeWorkersAfterRecovery: metricsAfter.activeWorkers,
      summary: timedOutKilled
        ? `Sous-processus bloquant tué par SIGKILL ; nouveau job exécuté en ${recoveryDurationMs} ms sur slot libéré (PID=${ping.result.pid}, actifs=${metricsAfter.activeWorkers}).`
        : 'Le worker bloquant n’a pas expiré comme attendu.',
    };

    return { result, state: await this.getStatePayload() };
  }

  async orchestrateGoal(params: {
    goal: string;
    maxSteps?: number;
    observation?: ExtractedAgentObservation;
  }): Promise<OrchestrationReport> {
    if (!this.planner.isConfigured()) {
      throw new MissingGeminiKeyError();
    }

    const goal =
      params.goal.trim() ||
      "Optimiser la sélection d'acquisitions sur simulateur validé pour réduire H(M0,M1,M2).";
    const maxSteps = Math.max(1, Math.min(4, Math.floor(params.maxSteps ?? 2)));
    let obs = params.observation ?? computeDefaultObservation();

    const traces: OrchestrationStepTrace[] = [];
    let completed = false;
    let finalSummary = 'Boucle bornée terminée.';

    for (let step = 1; step <= maxSteps; step += 1) {
      const { result: stepTrace } = await this.computeQueue.run(
        'gemini_orchestration_step',
        async () => {
          const agent = await this.loadAgent();
          const stateToken = agent.encodeState(obs.posterior, obs.dataQuality, obs.memoryIndex);
          const qRow = agent.getQRow(stateToken);
          const { recentEpisodes, topRules } = await this.store.queryRelevantContext(goal);

          const decision = await this.planner.planNextAction({
            goal,
            step,
            maxSteps,
            observation: obs,
            actions: agent.actions,
            qRowForCurrentState: qRow,
            learnedRules: topRules,
            recentEpisodes,
            traces,
          });

          if (decision.actionType === 'FINISH' || decision.toolName === 'none') {
            return {
              step,
              reasoning: decision.reasoning,
              actionType: 'FINISH' as const,
              toolName: 'none',
              summary: decision.reasoning,
              finished: true,
            };
          }

          if (decision.toolName === 'experiment_a_signatures') {
            const expA = await this.runExperimentA({ title: 'Série synthétique orchestrée A', series: computeDefaultSeries(), provenance: 'synthetic_simulation' });
            return {
              step,
              reasoning: decision.reasoning,
              actionType: 'CALL_TOOL' as const,
              toolName: decision.toolName,
              summary: `Expérience A (${expA.result.fullAnalysis.winningModel}, Z=${expA.result.fullAnalysis.surrogateZScore}, ledger #${expA.result.ledgerEntry?.seq ?? '?'})`,
              finished: false,
            };
          }

          if (decision.toolName === 'experiment_b_inter_datasets') {
            const expB = await this.runExperimentB({datasets:[{title:'Série synthétique orchestrée B',series:computeDefaultSeries(),provenance:'synthetic_simulation'}],includeSyntheticControls:true});
            return {
              step,
              reasoning: decision.reasoning,
              actionType: 'CALL_TOOL' as const,
              toolName: decision.toolName,
              summary: `Expérience B (${expB.result.datasetsCompared} jeux, σ(D2)=${expB.result.invariantSpread.d2Std}, ledger #${expB.result.ledgerEntry?.seq ?? '?'})`,
              finished: false,
            };
          }

          if (decision.toolName === 'experiment_c_parameter_sweep') {
            const expC = await this.runExperimentC({ title: 'Série synthétique orchestrée C', series: computeDefaultSeries(), provenance: 'synthetic_simulation' });
            return {
              step,
              reasoning: decision.reasoning,
              actionType: 'CALL_TOOL' as const,
              toolName: decision.toolName,
              summary: `Expérience C (${expC.result.configurationsTested} configs, stabilité=${(
                expC.result.modelStabilityRatio * 100
              ).toFixed(0)}%, ledger #${expC.result.ledgerEntry?.seq ?? '?'})`,
              finished: false,
            };
          }

          const proposal = this.selectProposalWithOptionalOverride(
            agent,
            obs,
            decision.actionIdOverride
          );

          if (decision.toolName === 'propose_experiment_config') {
            this.pendingProposal = proposal;
            await this.store.saveAgentSnapshot(agent.exportSnapshot());
            return {
              step,
              reasoning: decision.reasoning,
              actionType: 'CALL_TOOL' as const,
              toolName: decision.toolName,
              proposal,
              summary: `Proposition générée (${proposal.action_id}) en attente d'approbation humaine.`,
              finished: true,
            };
          }

          if (decision.toolName === 'evaluate_current_observation') {
            const best = agent.bestAction(obs.posterior, {
              dataQuality: obs.dataQuality,
              memoryIndex: obs.memoryIndex,
              gates: obs.gates,
            });
            return {
              step,
              reasoning: decision.reasoning,
              actionType: 'CALL_TOOL' as const,
              toolName: decision.toolName,
              proposal: best,
              summary: `Observation évaluée : meilleure sonde=${best.action_id}, H=${obs.normalizedEntropy.toFixed(
                3
              )}.`,
              finished: false,
            };
          }

          // Outil par défaut : exécution contrôlée sur le simulateur validé + hold-out
          this.seedCounter += 19;
          const outcome = runValidatedSimulatorProposal(agent, proposal, obs, this.seedCounter);
          obs = outcome.observationAfter;
          await this.store.saveAgentSnapshot(agent.exportSnapshot());

          const episode: EpisodicMemoryEntry = {
            id: `ep_gem_${Date.now()}_${step}`,
            timestampIso: new Date().toISOString(),
            source: 'gemini_orchestrator',
            goal,
            actionId: proposal.action_id,
            regime: proposal.parameters.regime,
            noiseLevel: proposal.parameters.noiseLevel,
            informationGain: outcome.updateReport.information_gain,
            validationGain: outcome.validationGain,
            rewardScore: outcome.updateReport.reward,
            entropyBefore: outcome.updateReport.normalised_entropy_before,
            entropyAfter: outcome.updateReport.normalised_entropy_after,
            success: outcome.updateReport.reward > -0.2,
            summary: `Gemini pas #${step} (${proposal.action_id}) : ΔH=${outcome.updateReport.information_gain.toFixed(
              4
            )}, hold-out=${outcome.validationGain.toFixed(4)}, R=${outcome.updateReport.reward.toFixed(4)}.`,
          };
          await this.store.appendEpisode(episode);

          const consolidation = await this.planner.consolidateLearning({
            goal,
            decision,
            episode,
          });
          const matchingEpisodes = await this.store.getEpisodesByActionAndRegime(
            episode.actionId,
            episode.regime
          );
          const { validation, calibratedConfidence } = evaluateRuleStatistically(
            matchingEpisodes,
            (episode.success ? 0.65 : 0.45) + consolidation.confidenceDelta
          );

          const savedRule = await this.store.upsertRule({
            pattern: consolidation.lessonPattern,
            recommendation: consolidation.recommendation,
            confidence: calibratedConfidence,
            usageCount: 1,
            source: 'gemini_consolidation',
            validation,
          });

          return {
            step,
            reasoning: decision.reasoning,
            actionType: 'CALL_TOOL' as const,
            toolName: decision.toolName,
            proposal,
            updateReport: outcome.updateReport,
            lesson: savedRule,
            summary: `${episode.summary} [${savedRule.validation.status.toUpperCase()}]`,
            finished: false,
          };
        },
        (trace) => `Orchestration pas ${trace.step} (${trace.toolName})`
      );

      traces.push({
        step: stepTrace.step,
        reasoning: stepTrace.reasoning,
        actionType: stepTrace.actionType,
        toolName: stepTrace.toolName,
        proposal: stepTrace.proposal,
        updateReport: stepTrace.updateReport,
        lesson: stepTrace.lesson,
        summary: stepTrace.summary,
      });

      if (stepTrace.finished) {
        completed = true;
        finalSummary = stepTrace.summary;
        break;
      }
    }

    if (!completed && traces.length > 0) {
      completed = true;
      finalSummary = traces[traces.length - 1].summary;
    }

    return {
      goal,
      model: this.planner.modelName,
      stepsExecuted: traces.length,
      completed,
      finalSummary,
      requiresHumanHardwareApproval: true,
      dispatchPerformed: false,
      traces,
      state: await this.getStatePayload(),
    };
  }

  async reset(): Promise<ServerRuntimeStatePayload> {
    this.pendingProposal = null;
    this.seedCounter = 101;
    this.lastExperimentA = null;
    this.lastExperimentB = null;
    this.lastExperimentC = null;
    await this.store.reset(7);
    return this.getStatePayload();
  }

  private selectProposalWithOptionalOverride(
    agent: ActiveExperimentAgent,
    obs: ExtractedAgentObservation,
    actionIdOverride?: string
  ): ExperimentProposal {
    ActiveExperimentAgent.checkGates(obs.gates);
    const defaultProp = agent.selectAction(obs.posterior, {
      dataQuality: obs.dataQuality,
      memoryIndex: obs.memoryIndex,
      gates: obs.gates,
      allowExploration: true,
    });
    if (!actionIdOverride) {
      return defaultProp;
    }
    const idx = SIMULATOR_ACTION_CATALOG.findIndex((a) => a.action_id === actionIdOverride);
    if (idx < 0 || !agent.actions[idx]) {
      return defaultProp;
    }
    const action = agent.actions[idx];
    return {
      ...defaultProp,
      schema: ACTIVE_AGENT_SCHEMA_VERSION,
      action_id: action.action_id,
      action_index: idx,
      parameters: { ...action.parameters },
      relative_cost: action.cost,
      exploratory: false,
      requires_human_approval: true,
      dispatch_performed: false,
    };
  }

  private async consolidateSimulatorRule(
    actionId: string,
    regime: string,
    infoGain: number,
    validationGain: number,
    reward: number
  ): Promise<LearnedRule> {
    const pattern = `${regime} -> ${actionId}`;
    const matchingEpisodes = await this.store.getEpisodesByActionAndRegime(actionId, regime);
    const { validation, calibratedConfidence } = evaluateRuleStatistically(
      matchingEpisodes,
      Math.max(0.15, Math.min(0.95, 0.5 + reward * 0.75))
    );

    const recommendation =
      validation.status === 'validated'
        ? `Règle validée (n=${validation.trials}, t=${validation.tStatistic.toFixed(
            2
          )}, cohérence=${(validation.consistencyRate * 100).toFixed(0)}%, R_moy=${validation.meanReward.toFixed(
            3
          )}) : ΔH=${infoGain >= 0 ? '+' : ''}${infoGain.toFixed(3)}, hold-out=${validationGain.toFixed(3)}.`
        : `En observation / non promue (${validation.reason}) — dernier ΔH=${infoGain.toFixed(
            3
          )}, R=${reward.toFixed(3)}.`;

    return this.store.upsertRule({
      pattern,
      recommendation,
      confidence: calibratedConfidence,
      usageCount: 1,
      source: 'simulator_consolidation',
      validation,
    });
  }
}
