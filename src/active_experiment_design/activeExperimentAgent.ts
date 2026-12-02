/**
 * AETHER-Q — Extension Facultative : Active Experiment Design (TypeScript)
 * Port fidèle de aetherq.active_experiment_agent.v1 pour l'interface web.
 *
 * Principes stricts :
 * - L'agent PROPOSE une configuration issue d'un catalogue calibré/validé.
 * - Il ne déclenche aucune acquisition matérielle (requires_human_approval=true, dispatch_performed=false).
 * - Les portes qualité G0..G3 doivent toutes être validées avant proposition et mise à jour.
 * - Une réduction d'entropie du posterior M0/M1/M2 n'est jamais une preuve physique
 *   de déterminisme, de non-localité ou d'intrication.
 */

import type { GateStatus, SignalRegime, SimulationResult } from '../types';
import { generateSyntheticQPURawData } from '../utils/quantumMath';

export const ACTIVE_AGENT_SCHEMA_VERSION = 'aetherq.active_experiment_agent.v1' as const;

export type AgentQualityGates = {
  G0_PROVENANCE: boolean;
  G1_SCHEMA: boolean;
  G2_NUMERICAL: boolean;
  G3_ANALYSIS: boolean;
};

export interface ExperimentActionParameters {
  regime: Exclude<SignalRegime, 'external_custom'>;
  noiseLevel: number;
  sampleCount: number;
  windowLabel: string;
  targetObservable: string;
  [key: string]: string | number | boolean;
}

export interface ExperimentAction {
  action_id: string;
  label: string;
  description: string;
  parameters: ExperimentActionParameters;
  cost: number; // Coût relatif normalisé dans [0, 1]
}

export interface ExperimentProposal {
  schema: typeof ACTIVE_AGENT_SCHEMA_VERSION;
  action_id: string;
  action_index: number;
  parameters: ExperimentActionParameters;
  relative_cost: number;
  exploratory: boolean;
  state_token: string;
  posterior_before: Record<string, number>;
  model_names: string[];
  requires_human_approval: true;
  dispatch_performed: false;
}

export interface AgentUpdateReport {
  reward: number;
  information_gain: number;
  validation_gain: number;
  calibration_worsening: number;
  normalised_entropy_before: number;
  normalised_entropy_after: number;
  q_old: number;
  q_new: number;
  epsilon: number;
}

export interface AgentHistoryEntry extends AgentUpdateReport {
  step: number;
  action_id: string;
  state: string;
  next_state: string;
}

export interface ActiveAgentHyperparameters {
  learning_rate: number;
  discount: number;
  epsilon: number;
  epsilon_min: number;
  epsilon_decay: number;
  information_weight: number;
  validation_weight: number;
  calibration_penalty: number;
  cost_penalty: number;
  posterior_bins: number;
  seed: number;
}

export interface ActiveAgentSnapshot {
  schema: typeof ACTIVE_AGENT_SCHEMA_VERSION;
  model_names: string[];
  actions: ExperimentAction[];
  hyperparameters: ActiveAgentHyperparameters;
  steps: number;
  q_values: Record<string, number[]>;
  history: AgentHistoryEntry[];
}

export interface ExtractedAgentObservation {
  posterior: Record<'M0' | 'M1' | 'M2', number>;
  normalizedEntropy: number;
  dataQuality: number;
  memoryIndex: number;
  calibrationError: number;
  gates: AgentQualityGates;
  winningModelLabel: string;
}

export interface SimulatorStepOutcome {
  proposal: ExperimentProposal;
  simulation: SimulationResult;
  holdoutSimulation: SimulationResult;
  observationAfter: ExtractedAgentObservation;
  validationGain: number;
  updateReport: AgentUpdateReport;
}

export interface ExternalComparisonResult {
  externalTitle: string;
  externalProvenance: string;
  externalPosterior: Record<'M0' | 'M1' | 'M2', number>;
  externalEntropy: number;
  recommendedAction: ExperimentProposal;
  klDivergenceBits: number;
  summary: string;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normalisePosterior(
  posterior: Record<string, number>,
  modelNames: readonly string[]
): number[] {
  const missing = modelNames.filter((name) => !(name in posterior));
  if (missing.length > 0) {
    throw new Error(`Posterior incomplet : modèles absents [${missing.join(', ')}]`);
  }
  const values = modelNames.map((name) => Number(posterior[name]));
  if (values.some((v) => !Number.isFinite(v) || v < 0)) {
    throw new Error('Les probabilités doivent être finies et positives ou nulles.');
  }
  const total = values.reduce((acc, v) => acc + v, 0);
  if (total <= 0) {
    throw new Error('La somme du posterior doit être strictement positive.');
  }
  return values.map((v) => v / total);
}

export function shannonEntropyBits(probabilities: readonly number[]): number {
  let h = 0;
  for (const p of probabilities) {
    if (p > 0) {
      h -= p * Math.log2(p);
    }
  }
  return h;
}

function bucket(x: number, levels: number): number {
  return Math.round(clamp(x, 0, 1) * levels);
}

export function validateAction(action: ExperimentAction): void {
  if (!action.action_id.trim()) {
    throw new Error('action_id ne peut pas être vide.');
  }
  if (!Number.isFinite(action.cost) || action.cost < 0 || action.cost > 1) {
    throw new Error('cost doit être fini et compris entre 0 et 1.');
  }
  JSON.stringify(action.parameters);
}

export const SIMULATOR_ACTION_CATALOG: ExperimentAction[] = [
  {
    action_id: 'sim_low_noise_short',
    label: 'Sonde Rapide Bas Bruit (M0/M2)',
    description:
      'Fenêtre courte (540 pts) avec bruit faible σ=10% sur simulateur validé pour lever l’ambiguïté bruit blanc vs signal.',
    parameters: {
      regime: 'pure_thermal_noise',
      noiseLevel: 0.1,
      sampleCount: 540,
      windowLabel: 'court (540 éch.)',
      targetObservable: 'ACF(1) & Surrogates FFT',
    },
    cost: 0.1,
  },
  {
    action_id: 'sim_memory_probe_medium',
    label: 'Sonde Mémoire Non-Markovienne AR(2)',
    description:
      'Fenêtre moyenne (720 pts, σ=15%) ciblant les modes amortis de Koopman et l’autocorrélation à retard moyen.',
    parameters: {
      regime: 'non_markovian_colored',
      noiseLevel: 0.15,
      sampleCount: 720,
      windowLabel: 'moyen (720 éch.)',
      targetObservable: 'EDMD Koopman |K|max & ACF',
    },
    cost: 0.2,
  },
  {
    action_id: 'sim_nonlinear_probe_long',
    label: 'Sonde Non-Linéaire Longue (Rössler RK4)',
    description:
      'Acquisition longue (960 pts, σ=15%) maximisant la résolution du plongement de Takens et des paires H1 TDA.',
    parameters: {
      regime: 'hidden_chaotic_attractor',
      noiseLevel: 0.15,
      sampleCount: 960,
      windowLabel: 'long (960 éch.)',
      targetObservable: 'Lyapunov Rosenstein + Z-score FFT',
    },
    cost: 0.32,
  },
  {
    action_id: 'sim_quasiperiodic_torus_probe',
    label: 'Sonde Quasi-Périodique Tore T²',
    description:
      'Capture haute résolution (900 pts, σ=10%) dédiée à la détection de cycles persistants H1 en homologie Vietoris-Rips.',
    parameters: {
      regime: 'pulse_drift_resonance',
      noiseLevel: 0.1,
      sampleCount: 900,
      windowLabel: 'long (900 éch.)',
      targetObservable: 'Homologie Persistante H1 & Spectre FFT',
    },
    cost: 0.28,
  },
];

export class ActiveExperimentAgent {
  readonly actions: ExperimentAction[];
  readonly modelNames: readonly string[];
  alpha: number;
  gamma: number;
  epsilon: number;
  epsilonMin: number;
  epsilonDecay: number;
  informationWeight: number;
  validationWeight: number;
  calibrationPenalty: number;
  costPenalty: number;
  posteriorBins: number;
  seed: number;
  private rng: () => number;
  qValues: Record<string, number[]>;
  steps: number;
  history: AgentHistoryEntry[];

  constructor(
    actions: readonly ExperimentAction[],
    modelNames: readonly string[] = ['M0', 'M1', 'M2'],
    options: Partial<ActiveAgentHyperparameters> = {}
  ) {
    if (!actions.length) {
      throw new Error('Le catalogue d’actions est vide.');
    }
    if (modelNames.length < 2 || new Set(modelNames).size !== modelNames.length) {
      throw new Error('Fournir au moins deux noms de modèles uniques.');
    }

    const seen = new Set<string>();
    this.actions = actions.map((item) => {
      validateAction(item);
      if (seen.has(item.action_id)) {
        throw new Error(`action_id dupliqué : ${item.action_id}`);
      }
      seen.add(item.action_id);
      return {
        ...item,
        parameters: { ...item.parameters },
      };
    });

    this.modelNames = [...modelNames];
    this.alpha = clamp(options.learning_rate ?? 0.15, 0, 1);
    this.gamma = clamp(options.discount ?? 0.9, 0, 1);
    this.epsilon = clamp(options.epsilon ?? 0.15, 0, 1);
    this.epsilonMin = clamp(options.epsilon_min ?? 0.02, 0, 1);
    this.epsilonDecay = clamp(options.epsilon_decay ?? 0.995, 0, 1);
    this.informationWeight = options.information_weight ?? 0.45;
    this.validationWeight = options.validation_weight ?? 0.45;
    this.calibrationPenalty = options.calibration_penalty ?? 0.08;
    this.costPenalty = options.cost_penalty ?? 0.02;
    this.posteriorBins = Math.max(2, Math.floor(options.posterior_bins ?? 10));
    this.seed = Math.floor(options.seed ?? 7);
    this.rng = createMulberry32(this.seed);
    this.qValues = {};
    this.steps = 0;
    this.history = [];
  }

  static checkGates(gates: AgentQualityGates): void {
    const required: (keyof AgentQualityGates)[] = [
      'G0_PROVENANCE',
      'G1_SCHEMA',
      'G2_NUMERICAL',
      'G3_ANALYSIS',
    ];
    const failed = required.filter((k) => gates[k] !== true);
    if (failed.length > 0) {
      throw new Error(
        `AETHER-Q bloque la proposition ; portes qualité non validées : ${failed.join(', ')}`
      );
    }
  }

  encodeState(
    posterior: Record<string, number>,
    dataQuality: number,
    memoryIndex: number
  ): string {
    const p = normalisePosterior(posterior, this.modelNames);
    const beliefBins = p.map((x) => bucket(x, this.posteriorBins));
    const qualityBin = bucket(dataQuality, 4);
    const memoryBin = bucket(memoryIndex, 4);
    // Clés triées exactement comme json.dumps(..., sort_keys=True, separators=(",", ":"))
    return JSON.stringify({
      belief_bins: beliefBins,
      memory_bin: memoryBin,
      quality_bin: qualityBin,
    });
  }

  getQRow(state: string): number[] {
    if (!this.qValues[state]) {
      this.qValues[state] = Array(this.actions.length).fill(0);
    }
    return this.qValues[state];
  }

  selectAction(
    posterior: Record<string, number>,
    opts: {
      dataQuality: number;
      memoryIndex: number;
      gates: AgentQualityGates;
      allowExploration?: boolean;
    }
  ): ExperimentProposal {
    ActiveExperimentAgent.checkGates(opts.gates);
    const quality = clamp(opts.dataQuality, 0, 1);
    const memory = clamp(opts.memoryIndex, 0, 1);
    const p = normalisePosterior(posterior, this.modelNames);
    const posteriorMap: Record<string, number> = {};
    this.modelNames.forEach((name, idx) => {
      posteriorMap[name] = p[idx];
    });

    const state = this.encodeState(posteriorMap, quality, memory);
    const qRow = this.getQRow(state);
    const allowExploration = opts.allowExploration ?? true;
    const exploratory = allowExploration && this.rng() < this.epsilon;

    let actionIndex: number;
    if (exploratory) {
      actionIndex = Math.floor(this.rng() * this.actions.length);
    } else {
      const top = Math.max(...qRow);
      const candidates = qRow
        .map((v, i) => (v === top ? i : -1))
        .filter((i) => i >= 0);
      actionIndex = candidates[Math.floor(this.rng() * candidates.length)];
    }

    const action = this.actions[actionIndex];
    return {
      schema: ACTIVE_AGENT_SCHEMA_VERSION,
      action_id: action.action_id,
      action_index: actionIndex,
      parameters: { ...action.parameters },
      relative_cost: action.cost,
      exploratory,
      state_token: state,
      posterior_before: posteriorMap,
      model_names: [...this.modelNames],
      requires_human_approval: true,
      dispatch_performed: false,
    };
  }

  bestAction(
    posterior: Record<string, number>,
    opts: {
      dataQuality: number;
      memoryIndex: number;
      gates: AgentQualityGates;
    }
  ): ExperimentProposal {
    return this.selectAction(posterior, { ...opts, allowExploration: false });
  }

  update(
    proposal: ExperimentProposal,
    posteriorAfter: Record<string, number>,
    opts: {
      dataQualityAfter: number;
      memoryIndexAfter: number;
      gatesAfter: AgentQualityGates;
      calibrationErrorBefore?: number | null;
      calibrationErrorAfter?: number | null;
      validationGain?: number;
      validObservation?: boolean;
      terminal?: boolean;
    }
  ): AgentUpdateReport {
    ActiveExperimentAgent.checkGates(opts.gatesAfter);
    if (opts.validObservation === false) {
      throw new Error('Observation invalide : mise à jour Q refusée.');
    }
    if (proposal.schema !== ACTIVE_AGENT_SCHEMA_VERSION) {
      throw new Error('Version de proposition incompatible.');
    }
    if (
      proposal.model_names.length !== this.modelNames.length ||
      proposal.model_names.some((n, i) => n !== this.modelNames[i])
    ) {
      throw new Error('Liste de modèles incompatible.');
    }

    const idx = proposal.action_index;
    if (!Number.isInteger(idx) || idx < 0 || idx >= this.actions.length) {
      throw new Error('action_index hors limites.');
    }
    const action = this.actions[idx];
    if (proposal.action_id !== action.action_id) {
      throw new Error('Action différente du catalogue courant.');
    }

    const pBefore = normalisePosterior(proposal.posterior_before, this.modelNames);
    const pAfter = normalisePosterior(posteriorAfter, this.modelNames);
    const maxH = Math.log2(this.modelNames.length);
    const hBefore = shannonEntropyBits(pBefore) / maxH;
    const hAfter = shannonEntropyBits(pAfter) / maxH;
    const informationGain = hBefore - hAfter;

    const quality = clamp(opts.dataQualityAfter, 0, 1);
    const validationGain = clamp(opts.validationGain ?? 0, -1, 1);

    let calibrationWorsening = 0;
    if (
      opts.calibrationErrorBefore !== null &&
      opts.calibrationErrorBefore !== undefined &&
      opts.calibrationErrorAfter !== null &&
      opts.calibrationErrorAfter !== undefined
    ) {
      const c0 = clamp(opts.calibrationErrorBefore, 0, 1);
      const c1 = clamp(opts.calibrationErrorAfter, 0, 1);
      calibrationWorsening = Math.max(0, c1 - c0);
    }

    const rawReward =
      this.informationWeight * informationGain +
      this.validationWeight * quality * validationGain -
      this.calibrationPenalty * calibrationWorsening -
      this.costPenalty * action.cost;
    const reward = clamp(rawReward, -1, 1);

    const nextState = this.encodeState(
      posteriorAfter,
      clamp(opts.dataQualityAfter, 0, 1),
      clamp(opts.memoryIndexAfter, 0, 1)
    );
    const row = this.getQRow(proposal.state_token);
    const oldQ = row[idx];
    const nextMax = opts.terminal ? 0 : Math.max(...this.getQRow(nextState));
    const target = reward + this.gamma * nextMax;
    row[idx] = oldQ + this.alpha * (target - oldQ);

    this.steps += 1;
    this.epsilon = Math.max(this.epsilonMin, this.epsilon * this.epsilonDecay);

    const result: AgentUpdateReport = {
      reward: Number(reward.toFixed(6)),
      information_gain: Number(informationGain.toFixed(6)),
      validation_gain: Number(validationGain.toFixed(6)),
      calibration_worsening: Number(calibrationWorsening.toFixed(6)),
      normalised_entropy_before: Number(hBefore.toFixed(6)),
      normalised_entropy_after: Number(hAfter.toFixed(6)),
      q_old: Number(oldQ.toFixed(6)),
      q_new: Number(row[idx].toFixed(6)),
      epsilon: Number(this.epsilon.toFixed(6)),
    };

    this.history.push({
      step: this.steps,
      action_id: action.action_id,
      state: proposal.state_token,
      next_state: nextState,
      ...result,
    });

    return result;
  }

  exportSnapshot(): ActiveAgentSnapshot {
    return {
      schema: ACTIVE_AGENT_SCHEMA_VERSION,
      model_names: [...this.modelNames],
      actions: this.actions.map((a) => ({
        ...a,
        parameters: { ...a.parameters },
      })),
      hyperparameters: {
        learning_rate: this.alpha,
        discount: this.gamma,
        epsilon: this.epsilon,
        epsilon_min: this.epsilonMin,
        epsilon_decay: this.epsilonDecay,
        information_weight: this.informationWeight,
        validation_weight: this.validationWeight,
        calibration_penalty: this.calibrationPenalty,
        cost_penalty: this.costPenalty,
        posterior_bins: this.posteriorBins,
        seed: this.seed,
      },
      steps: this.steps,
      q_values: Object.fromEntries(
        Object.entries(this.qValues).map(([k, v]) => [k, [...v]])
      ),
      history: this.history.map((h) => ({ ...h })),
    };
  }

  static fromSnapshot(snapshot: ActiveAgentSnapshot): ActiveExperimentAgent {
    if (snapshot.schema !== ACTIVE_AGENT_SCHEMA_VERSION) {
      throw new Error('Schéma d’agent incompatible.');
    }
    const agent = new ActiveExperimentAgent(
      snapshot.actions,
      snapshot.model_names,
      snapshot.hyperparameters
    );
    agent.steps = Number(snapshot.steps ?? 0);
    agent.qValues = Object.fromEntries(
      Object.entries(snapshot.q_values ?? {}).map(([k, vals]) => [
        k,
        vals.map((x) => Number(x)),
      ])
    );
    agent.history = (snapshot.history ?? []).map((h) => ({ ...h }));
    return agent;
  }
}

/**
 * Convertit un SimulationResult produit par AETHER-Q en vecteur d'observation
 * normalisé (posterior M0/M1/M2, qualité, mémoire temporelle, portes G0..G3).
 */
export function extractAgentObservationFromSimulation(
  sim: SimulationResult
): ExtractedAgentObservation {
  const scoreById = new Map<string, number>();
  for (const item of sim.modelComparison.modelScores) {
    const key =
      item.id === 'M0_MARKOVIAN'
        ? 'M0'
        : item.id === 'M1_NON_MARKOVIAN_LINEAR'
        ? 'M1'
        : 'M2';
    scoreById.set(key, Math.max(0.01, item.likelihoodScore));
  }

  const rawM0 = scoreById.get('M0') ?? 0.01;
  const rawM1 = scoreById.get('M1') ?? 0.01;
  const rawM2 = scoreById.get('M2') ?? 0.01;
  const sum = rawM0 + rawM1 + rawM2;
  const posterior: Record<'M0' | 'M1' | 'M2', number> = {
    M0: Number((rawM0 / sum).toFixed(4)),
    M1: Number((rawM1 / sum).toFixed(4)),
    M2: Number((rawM2 / sum).toFixed(4)),
  };

  const probs = normalisePosterior(posterior, ['M0', 'M1', 'M2']);
  const normalizedEntropy = Number(
    (shannonEntropyBits(probs) / Math.log2(3)).toFixed(4)
  );

  // Qualité des données bornée dans [0, 1] à partir de la taille d'échantillon et du SNR
  const lengthFactor = clamp(sim.rawTimeSeries.length / 720, 0.25, 1);
  const snrNorm = clamp((sim.chaosMetrics.snrDb + 15) / 30, 0.1, 1);
  const dataQuality = Number((0.6 * lengthFactor + 0.4 * snrNorm).toFixed(4));

  const memoryIndex = Number(
    clamp(sim.koopmanMetrics.temporalMemoryIndex, 0, 1).toFixed(4)
  );

  // Erreur de calibration approximée par la distance entre D2 et l'embedding m=3 / FNN
  const fnnAt3 =
    sim.chaosMetrics.dimensionSaturation.find((p) => p.m === 3)?.fnnFraction ?? 0.1;
  const calibrationError = Number(
    clamp(
      (sim.takensParams.takensConditionSatisfied ? 0.05 : 0.22) +
        fnnAt3 * 0.5 +
        (sim.densityMatrix.isPhysicalState ? 0 : 0.35),
      0,
      1
    ).toFixed(4)
  );

  // Vérification des portes qualité (pour les jeux simulés internes, G0..G3 sont valides
  // si l'analyse a produit une matrice physique et >= 40 échantillons)
  const statusMap = new Map<string, GateStatus>();
  if (sim.qualityGates) {
    for (const g of sim.qualityGates.gates) {
      statusMap.set(g.gate, g.status);
    }
  }
  const hasMinSamples = sim.rawTimeSeries.length >= 40;
  const gates: AgentQualityGates = {
    G0_PROVENANCE: sim.qualityGates
      ? statusMap.get('G0_PROVENANCE') !== 'FAIL'
      : true,
    G1_SCHEMA: sim.qualityGates
      ? statusMap.get('G1_SCHEMA') !== 'FAIL'
      : hasMinSamples,
    G2_NUMERICAL: sim.qualityGates
      ? statusMap.get('G2_NUMERICAL') !== 'FAIL'
      : hasMinSamples && sim.densityMatrix.isPhysicalState,
    G3_ANALYSIS: sim.qualityGates
      ? statusMap.get('G3_ANALYSIS') !== 'FAIL'
      : hasMinSamples && sim.densityMatrix.isPhysicalState,
  };

  return {
    posterior,
    normalizedEntropy,
    dataQuality,
    memoryIndex,
    calibrationError,
    gates,
    winningModelLabel: sim.modelComparison.winningModel,
  };
}

/**
 * Calcule un gain de validation indépendant en comparant la cohérence
 * prédictive entre la réalisation principale et une réalisation hold-out indépendante.
 * Aucun matériel n'est piloté ; seul le simulateur validé hors ligne est exécuté.
 */
export function runValidatedSimulatorProposal(
  agent: ActiveExperimentAgent,
  proposal: ExperimentProposal,
  obsBefore: ExtractedAgentObservation,
  seed: number
): SimulatorStepOutcome {
  const { regime, noiseLevel, sampleCount } = proposal.parameters;
  const sim = generateSyntheticQPURawData(regime, sampleCount, noiseLevel, seed);
  // Réalisation hold-out totalement indépendante (graine décalée)
  const holdoutSim = generateSyntheticQPURawData(
    regime,
    sampleCount,
    noiseLevel,
    seed + 9973
  );

  const obsAfter = extractAgentObservationFromSimulation(sim);
  const holdoutObs = extractAgentObservationFromSimulation(holdoutSim);

  // Score prédictif sur données tenues à l'écart : accord sur les croyances + baisse d'incertitude
  const pMain = normalisePosterior(obsAfter.posterior, ['M0', 'M1', 'M2']);
  const pHold = normalisePosterior(holdoutObs.posterior, ['M0', 'M1', 'M2']);
  const l1Dist =
    Math.abs(pMain[0] - pHold[0]) +
    Math.abs(pMain[1] - pHold[1]) +
    Math.abs(pMain[2] - pHold[2]);
  const agreementScore = clamp(1 - l1Dist, -1, 1);
  const entropyDrop = obsBefore.normalizedEntropy - holdoutObs.normalizedEntropy;
  const validationGain = Number(
    clamp(0.55 * agreementScore + 0.45 * entropyDrop - 0.35, -1, 1).toFixed(4)
  );

  const updateReport = agent.update(proposal, obsAfter.posterior, {
    dataQualityAfter: obsAfter.dataQuality,
    memoryIndexAfter: obsAfter.memoryIndex,
    gatesAfter: obsAfter.gates,
    calibrationErrorBefore: obsBefore.calibrationError,
    calibrationErrorAfter: obsAfter.calibrationError,
    validationGain,
    validObservation: true,
  });

  return {
    proposal,
    simulation: sim,
    holdoutSimulation: holdoutSim,
    observationAfter: obsAfter,
    validationGain,
    updateReport,
  };
}

/**
 * Évalue la politique apprise par rapport aux observables d'un jeu de données externe réel.
 */
export function evaluateAgentAgainstExternalSimulation(
  agent: ActiveExperimentAgent,
  externalSim: SimulationResult,
  externalTitle: string
): ExternalComparisonResult {
  const extObs = extractAgentObservationFromSimulation(externalSim);
  const recommended = agent.bestAction(extObs.posterior, {
    dataQuality: extObs.dataQuality,
    memoryIndex: extObs.memoryIndex,
    gates: extObs.gates,
  });

  const pExt = normalisePosterior(extObs.posterior, ['M0', 'M1', 'M2']);
  const uniform = [1 / 3, 1 / 3, 1 / 3];
  let kl = 0;
  for (let i = 0; i < 3; i++) {
    if (pExt[i] > 1e-9) {
      kl += pExt[i] * Math.log2(pExt[i] / uniform[i]);
    }
  }

  return {
    externalTitle,
    externalProvenance: externalSim.provenance,
    externalPosterior: extObs.posterior,
    externalEntropy: extObs.normalizedEntropy,
    recommendedAction: recommended,
    klDivergenceBits: Number(kl.toFixed(4)),
    summary: `Sur "${externalTitle}", la sonde recommandée sans exploration est "${recommended.action_id}" (entropie courante H=${extObs.normalizedEntropy.toFixed(3)}, divergence vs uniforme=${kl.toFixed(3)} bits).`,
  };
}
