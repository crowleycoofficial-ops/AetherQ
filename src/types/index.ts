/**
 * Définitions TypeScript pour AETHER-Q
 * Console d'analyse comparative : dynamique non linéaire, topologie persistante et systèmes quantiques ouverts.
 */

export type QPUProviderType = 'synthetic_offline' | 'external_dataset' | 'ibm_quantum' | 'aws_braket';

export type SignalRegime =
  | 'pure_thermal_noise'       // M0 : Bruit blanc gaussien markovien (sans mémoire)
  | 'non_markovian_colored'    // M1 : Processus stochastique linéaire avec mémoire temporelle (AR(2)/1/f)
  | 'hidden_chaotic_attractor' // M2 : Attracteur de Rössler déterministe masqué sous bruit
  | 'pulse_drift_resonance'    // Quasi-périodique : Tore T^2 (dérive RF à deux fréquences incommensurables)
  | 'external_custom';         // Série temporelle ou IQ importée par l'utilisateur (test en aveugle)

export type DataProvenance = 'synthetic_simulation' | 'external_upload';

export interface TakensParameters {
  timeDelayTau: number;        // Premier minimum de l'information mutuelle moyenne (AMI)
  embeddingDimensionM: number; // Dimension minimale par FNN / saturation D2
  recommendedMinM: number;     // Critère générique de Takens : ceil(2 * D2) + 1
  theilerWindow: number;       // Fenêtre d'exclusion temporelle de Theiler
  takensConditionSatisfied: boolean;
}

export interface DimensionSaturationPoint {
  m: number;
  d2: number;
  fnnFraction: number;
}

export interface SurrogateTestResult {
  observedLambdaMax: number;
  surrogateMeanLambda: number;
  surrogateStdLambda: number;
  zScore: number;              // (lambda_obs - mean_surr) / std_surr
  pValueApprox: number;
  rejectsLinearStochasticH0: boolean; // Vrai si Z > 2.0 (non-linéarité irréductible aux surrogates FFT)
}

export interface ChaosMetrics {
  largestLyapunovExponent: number; // lambda_max estimé numériquement (Rosenstein)
  correlationDimensionD2: number;  // D2 à la dimension m sélectionnée
  dimensionSaturation: DimensionSaturationPoint[];
  kolmogorovSinaiEntropy: number;
  surrogateTest: SurrogateTestResult;
  isExponentialInstability: boolean;
  snrDb: number;
}

export interface TDAMetrics {
  h0FeaturesCount: number;
  h1FeaturesCount: number;
  maxH1Persistence: number;        // Persistance maximale du cycle 1D (Vietoris-Rips sur Z_2)
  surrogateMaxH1Persistence: number;
  wassersteinDistanceToNoise: number;
  betti1Max: number;
  hasSignificantCyclicStructure: boolean; // H1 != non-localité spatiale !
}

export interface DensityMatrixState {
  dimension: number;
  real: number[][];
  imag: number[][];
  eigenvalues: number[];       // Spectre réel de la matrice hermitienne rho
  minEigenvalue: number;       // Doit être >= 0 pour positivité semi-définie
  trace: number;               // Tr(rho) == 1
  isPhysicalState: boolean;    // Hermitienne, Tr=1, rho >= 0
  purity: number;              // Calcul exact : Tr(rho^2) = sum(lambda_i^2)
  vonNeumannEntropy: number;   // Calcul exact : -sum(lambda_i ln lambda_i)
  concurrence: number;         // Calcul exact de Wootters (intrication != violation de Bell)
}

export interface IQSample {
  i: number;
  q: number;
  timestamp: number;
  stateAssigned: 0 | 1;
  residualDistance: number;
}

export interface KoopmanMetrics {
  maxEigenvalueMagnitude: number;
  eigenvalues: { real: number; imag: number; magnitude: number }[];
  temporalMemoryIndex: number; // Indice de rebond ACF (mémoire temporelle != non-localité spatiale)
  isNonMarkovianMemory: boolean;
  lag1Autocorrelation: number;
  spectralEntropy: number;
}

export type WinningModelId = 'M0_MARKOVIAN' | 'M1_NON_MARKOVIAN_LINEAR' | 'M2_DETERMINISTIC_NONLINEAR';

export interface ModelComparisonResult {
  winningModel: WinningModelId;
  modelScores: {
    id: WinningModelId;
    label: string;
    description: string;
    likelihoodScore: number; // 0 à 100
    criteriaMet: string[];
  }[];
  epistemicSummary: string;
}

import type { DatasetManifest, QualityGateReport } from './dataset';
export * from './dataset';

export interface SimulationResult {
  provenance: DataProvenance;
  regimeLabel: string;
  rawTimeSeries: number[];
  timestamps: number[];
  embeddedTrajectory: [number, number, number][];
  iqCloud: IQSample[];
  densityMatrix: DensityMatrixState;
  takensParams: TakensParameters;
  chaosMetrics: ChaosMetrics;
  tdaMetrics: TDAMetrics;
  koopmanMetrics: KoopmanMetrics;
  modelComparison: ModelComparisonResult;
  fftSpectrum: { freq: number; power: number }[];
  persistencePointsH0: { birth: number; death: number }[];
  persistencePointsH1: { birth: number; death: number }[];
  datasetManifest?: DatasetManifest;
  qualityGates?: QualityGateReport;
  hasExplicitIQ?: boolean;
}

export interface PythonCodeFile {
  id: string;
  filename: string;
  path: string;
  module: 'ingestion' | 'chaos' | 'nonstandard' | 'transmitter' | 'translation' | 'simulation' | 'active_design' | 'scripts' | 'tests' | 'docs';
  description: string;
  code: string;
}
