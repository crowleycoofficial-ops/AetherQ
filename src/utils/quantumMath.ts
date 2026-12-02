/**
 * Moteur mathématique aveugle pour AETHER-Q
 * Tous les diagnostics (Takens, D2(m), Rosenstein Lyapunov, Surrogates FFT,
 * Homologie Persistante Vietoris-Rips sur Z_2, Opérateur de Koopman EDMD,
 * Matrice de densité 4x4 et sélection de modèles M0/M1/M2) sont calculés
 * uniquement à partir de la série temporelle brute, sans connaissance du régime générateur.
 */

import {
  SignalRegime,
  DataProvenance,
  SimulationResult,
  TakensParameters,
  ChaosMetrics,
  DimensionSaturationPoint,
  SurrogateTestResult,
  TDAMetrics,
  DensityMatrixState,
  IQSample,
  KoopmanMetrics,
  ModelComparisonResult,
  WinningModelId,
  NormalizedDataset,
} from '../types';
import {
  analyzeDensityMatrix,
  solveLinearSystem,
  realMatrixEigenvalues,
} from './matrixMath';
import { evaluateAnalysisQualityGate } from '../adapters/normalizeDataset';

// PRNG déterministe (Mulberry32) pour des simulations synthétiques reproductibles
function createRng(seed: number): () => number {
  let s = (seed + 0x6d2b79f5) | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianRandom(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

const REGIME_LABELS: Record<SignalRegime, string> = {
  pure_thermal_noise: 'M0 : Bruit Thermique Markovien (Synthétique)',
  non_markovian_colored: 'M1 : Bain Coloré Non-Markovien Linéaire AR(2) (Synthétique)',
  hidden_chaotic_attractor: 'M2 : Attracteur de Rössler RK4 sous Bruit (Synthétique)',
  pulse_drift_resonance: 'Quasi-Périodique : Tore T2 / Dérive RF (Synthétique)',
  external_custom: 'Jeu de Données Externe Importé (Test en Aveugle)',
};

/**
 * Point d'entrée principal pour les simulations synthétiques ou l'analyse externe.
 */
export function generateSyntheticQPURawData(
  regime: SignalRegime,
  sampleCount: number = 700,
  noiseLevel: number = 0.25,
  seedParam: number = 0,
  externalSeries?: number[]
): SimulationResult {
  const dt = 0.05;

  if (regime === 'external_custom' && externalSeries && externalSeries.length >= 40) {
    return analyzeTimeSeriesBlind(
      externalSeries,
      'external_upload',
      REGIME_LABELS.external_custom,
      dt
    );
  }

  const rng = createRng(1337 + seedParam * 7919 + Math.round(noiseLevel * 100));
  const rawSignal: number[] = [];

  // Paramètres Rössler RK4 (régime chaotique classique a=0.2, b=0.2, c=5.7)
  let rx = 0.5 + 0.05 * Math.sin(seedParam + 1);
  let ry = 0.1;
  let rz = 0.1;
  const ra = 0.2;
  const rb = 0.2;
  const rc = 5.7;

  const rosslerDeriv = (x: number, y: number, z: number): [number, number, number] => [
    -y - z,
    x + ra * y,
    rb + z * (x - rc),
  ];

  // Préchauffage sur 500 pas pour atteindre l'attracteur asymptotique
  if (regime === 'hidden_chaotic_attractor') {
    for (let w = 0; w < 500; w++) {
      const [k1x, k1y, k1z] = rosslerDeriv(rx, ry, rz);
      const [k2x, k2y, k2z] = rosslerDeriv(rx + 0.5 * dt * k1x, ry + 0.5 * dt * k1y, rz + 0.5 * dt * k1z);
      const [k3x, k3y, k3z] = rosslerDeriv(rx + 0.5 * dt * k2x, ry + 0.5 * dt * k2y, rz + 0.5 * dt * k2z);
      const [k4x, k4y, k4z] = rosslerDeriv(rx + dt * k3x, ry + dt * k3y, rz + dt * k3z);
      rx += (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
      ry += (dt / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
      rz += (dt / 6) * (k1z + 2 * k2z + 2 * k3z + k4z);
    }
  }

  // État pour processus AR(2) linéaire non-markovien (M1)
  let ar1 = 0;
  let ar2 = 0;

  // Génération de la composante structurée pure
  const cleanValues: number[] = [];
  const noiseValues: number[] = [];

  for (let i = 0; i < sampleCount; i++) {
    const t = i * dt;
    const eps = gaussianRandom(rng);
    noiseValues.push(eps);

    if (regime === 'pure_thermal_noise') {
      cleanValues.push(0);
    } else if (regime === 'non_markovian_colored') {
      // Processus stochastique linéaire à mémoire temporelle AR(2) : résonance stochastique amortie
      const xNext = 1.42 * ar1 - 0.62 * ar2 + 0.35 * eps;
      ar2 = ar1;
      ar1 = xNext;
      cleanValues.push(xNext);
    } else if (regime === 'hidden_chaotic_attractor') {
      // Intégration RK4 d'ordre 4
      const [k1x, k1y, k1z] = rosslerDeriv(rx, ry, rz);
      const [k2x, k2y, k2z] = rosslerDeriv(rx + 0.5 * dt * k1x, ry + 0.5 * dt * k1y, rz + 0.5 * dt * k1z);
      const [k3x, k3y, k3z] = rosslerDeriv(rx + 0.5 * dt * k2x, ry + 0.5 * dt * k2y, rz + 0.5 * dt * k2z);
      const [k4x, k4y, k4z] = rosslerDeriv(rx + dt * k3x, ry + dt * k3y, rz + dt * k3z);
      rx += (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
      ry += (dt / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
      rz += (dt / 6) * (k1z + 2 * k2z + 2 * k3z + k4z);
      cleanValues.push(rx);
    } else {
      // Tore quasi-périodique T^2 (deux fréquences incommensurables)
      const f1 = 1.25;
      const f2 = 1.25 * 1.6180339887;
      cleanValues.push(Math.sin(2 * Math.PI * f1 * t) + 0.72 * Math.sin(2 * Math.PI * f2 * t));
    }
  }

  // Normalisation de la composante déterministe puis ajout du bruit de mesure selon noiseLevel
  const cleanStd = computeStd(cleanValues) || 1;
  for (let i = 0; i < sampleCount; i++) {
    if (regime === 'pure_thermal_noise') {
      rawSignal.push(noiseValues[i]);
    } else if (regime === 'non_markovian_colored') {
      // Le bruit est déjà intrinsèque au processus stochastique AR(2) ; noiseLevel ajoute un bruit blanc de lecture
      rawSignal.push(cleanValues[i] / cleanStd + noiseValues[i] * (noiseLevel * 0.4));
    } else {
      rawSignal.push(cleanValues[i] / cleanStd + noiseValues[i] * noiseLevel);
    }
  }

  return analyzeTimeSeriesBlind(
    rawSignal,
    'synthetic_simulation',
    REGIME_LABELS[regime],
    dt
  );
}

/**
 * Pipeline d'analyse 100% AVEUGLE : ne connaît jamais le générateur d'origine.
 */
export function analyzeTimeSeriesBlind(
  rawSeriesInput: number[],
  provenance: DataProvenance,
  regimeLabel: string,
  dt: number = 0.05
): SimulationResult {
  // Nettoyage et bornage à 1200 échantillons max pour la réactivité temps réel
  const cleanInput = rawSeriesInput.filter((v) => Number.isFinite(v));
  const rawSeries = cleanInput.length > 1200 ? cleanInput.slice(0, 1200) : cleanInput;
  const n = rawSeries.length;
  const timestamps = rawSeries.map((_, i) => Number((i * dt).toFixed(3)));

  // Standardisation moyenne nulle, variance unitaire
  const mean = computeMean(rawSeries);
  const std = computeStd(rawSeries) || 1e-6;
  const normSeries = rawSeries.map((v) => (v - mean) / std);

  // 1. Paramètres de Takens (AMI + FNN + D2(m))
  const { takensParams, dimensionSaturation } = estimateTakensAndSaturation(normSeries);

  // 2. Plongement 3D pour la visualisation de l'espace des phases
  const embeddedTrajectory = reconstructPhaseSpace(normSeries, takensParams.timeDelayTau, 3) as [
    number,
    number,
    number
  ][];

  // 3. Rosenstein Lyapunov + Test de Surrogates FFT (H0 linéaire stochastique)
  const embedDimForLyap = Math.min(4, Math.max(3, takensParams.embeddingDimensionM));
  const observedLambda = estimateRosensteinLyapunov(
    normSeries,
    embedDimForLyap,
    takensParams.timeDelayTau,
    takensParams.theilerWindow,
    dt
  );

  const surrogateTest = runFFTSurrogateTest(
    normSeries,
    observedLambda,
    embedDimForLyap,
    takensParams.timeDelayTau,
    takensParams.theilerWindow,
    dt,
    7
  );

  const selectedSat =
    dimensionSaturation.find((p) => p.m === takensParams.embeddingDimensionM) ||
    dimensionSaturation[dimensionSaturation.length - 1];
  const d2 = selectedSat ? selectedSat.d2 : 2.5;
  const snrDb = estimateEmpiricalSnrDb(normSeries);
  const isExponentialInstability = observedLambda > 0.015 && surrogateTest.rejectsLinearStochasticH0;

  const chaosMetrics: ChaosMetrics = {
    largestLyapunovExponent: Number(observedLambda.toFixed(4)),
    correlationDimensionD2: Number(d2.toFixed(3)),
    dimensionSaturation,
    kolmogorovSinaiEntropy: Number((Math.max(0, observedLambda) * 1.4427).toFixed(3)),
    surrogateTest,
    isExponentialInstability,
    snrDb: Number(snrDb.toFixed(1)),
  };

  // 4. Homologie persistante réelle (Vietoris-Rips sur Z_2 : H0 Kruskal + H1 réduction matricielle)
  const { tdaMetrics, persistencePointsH0, persistencePointsH1 } = computeVietorisRipsTDA(
    embeddedTrajectory,
    normSeries,
    takensParams.timeDelayTau
  );

  // 5. Plan IQ dérivé du signal réel (lecture dispersive synthétique ou projection en quadrature)
  const iqCloud = buildIQProjection(normSeries);

  // 6. Spectre FFT
  const fftSpectrum = computeFFTPowerSpectrum(normSeries, dt);

  // 7. Opérateur de Koopman (EDMD réel 8x8 + valeurs propres QR) & Mémoire Temporelle (ACF)
  const koopmanMetrics = computeRealKoopmanAndMemory(normSeries, fftSpectrum);

  // 8. Tomographie de matrice de densité 4x4 physiquement valide (Hermitienne, Tr=1, rho >= 0)
  const densityMatrix = estimatePhysicalDensityMatrix(
    chaosMetrics,
    tdaMetrics,
    koopmanMetrics
  );

  // 9. Comparaison explicite des 3 modèles concurrents M0 / M1 / M2
  const modelComparison = evaluateCompetingModels(
    chaosMetrics,
    tdaMetrics,
    koopmanMetrics
  );

  return {
    provenance,
    regimeLabel,
    rawTimeSeries: rawSeries,
    timestamps,
    embeddedTrajectory,
    iqCloud,
    densityMatrix,
    takensParams,
    chaosMetrics,
    tdaMetrics,
    koopmanMetrics,
    modelComparison,
    fftSpectrum,
    persistencePointsH0,
    persistencePointsH1,
  };
}

// ============================================================================
// 1. TAKENS (AMI + FNN + SATURATION D2(m))
// ============================================================================

function computeAMI(series: number[], maxTau: number): number[] {
  const n = series.length;
  const bins = 12;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const v of series) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const range = maxV - minV || 1;
  const binIdx = series.map((v) => Math.min(bins - 1, Math.floor(((v - minV) / range) * bins)));

  const amiValues: number[] = [0];
  for (let tau = 1; tau <= maxTau; tau++) {
    const count = n - tau;
    if (count < 20) {
      amiValues.push(0);
      continue;
    }
    const px = new Float64Array(bins);
    const py = new Float64Array(bins);
    const pxy = new Float64Array(bins * bins);

    for (let i = 0; i < count; i++) {
      const bx = binIdx[i];
      const by = binIdx[i + tau];
      px[bx]++;
      py[by]++;
      pxy[bx * bins + by]++;
    }

    let mi = 0;
    for (let x = 0; x < bins; x++) {
      if (px[x] === 0) continue;
      const pxi = px[x] / count;
      for (let y = 0; y < bins; y++) {
        const cxy = pxy[x * bins + y];
        if (cxy === 0 || py[y] === 0) continue;
        const pxyi = cxy / count;
        const pyi = py[y] / count;
        mi += pxyi * Math.log2(pxyi / (pxi * pyi));
      }
    }
    amiValues.push(mi);
  }
  return amiValues;
}

function reconstructPhaseSpace(series: number[], tau: number, m: number): number[][] {
  const pts: number[][] = [];
  const limit = series.length - (m - 1) * tau;
  for (let i = 0; i < limit; i++) {
    const vec: number[] = [];
    for (let d = 0; d < m; d++) {
      vec.push(series[i + d * tau]);
    }
    pts.push(vec);
  }
  return pts;
}

function estimateCorrelationDimension(
  series: number[],
  tau: number,
  m: number,
  theiler: number
): number {
  const fullPts = reconstructPhaseSpace(series, tau, m);
  if (fullPts.length < 40) return m * 0.85;

  // Sous-échantillonnage régulier à ~240 vecteurs pour O(N^2) < 5ms
  const stride = Math.max(1, Math.floor(fullPts.length / 240));
  const pts: number[][] = [];
  const origIndices: number[] = [];
  for (let i = 0; i < fullPts.length; i += stride) {
    pts.push(fullPts[i]);
    origIndices.push(i);
  }

  const dists: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (Math.abs(origIndices[j] - origIndices[i]) <= theiler) continue;
      let sq = 0;
      for (let k = 0; k < m; k++) {
        const diff = pts[i][k] - pts[j][k];
        sq += diff * diff;
      }
      if (sq > 1e-12) dists.push(Math.sqrt(sq));
    }
  }

  if (dists.length < 20) return m * 0.85;
  dists.sort((a, b) => a - b);

  const rMin = dists[Math.floor(dists.length * 0.03)];
  const rMax = dists[Math.floor(dists.length * 0.45)];
  if (rMax <= rMin * 1.15) return m * 0.85;

  const numRadii = 12;
  const logR: number[] = [];
  const logC: number[] = [];
  let ptr = 0;

  for (let k = 0; k < numRadii; k++) {
    const r = rMin * Math.pow(rMax / rMin, k / (numRadii - 1));
    while (ptr < dists.length && dists[ptr] <= r) ptr++;
    const cVal = ptr / dists.length;
    if (cVal > 0.015 && cVal < 0.45) {
      logR.push(Math.log(r));
      logC.push(Math.log(cVal));
    }
  }

  if (logR.length < 3) return m * 0.85;
  const slope = linearRegressionSlope(logR, logC);
  return Math.max(0.5, Math.min(m + 0.4, slope));
}

function estimateFNN(series: number[], tau: number, m: number, theiler: number): number {
  const ptsM = reconstructPhaseSpace(series, tau, m);
  const ptsNext = reconstructPhaseSpace(series, tau, m + 1);
  const count = Math.min(ptsNext.length, 280);
  if (count < 25) return 0.5;

  const std = computeStd(series) || 1;
  let falseCount = 0;
  let checked = 0;

  for (let i = 0; i < count; i++) {
    let bestJ = -1;
    let bestDistSq = Infinity;
    for (let j = 0; j < count; j++) {
      if (Math.abs(i - j) <= theiler) continue;
      let sq = 0;
      for (let d = 0; d < m; d++) {
        const diff = ptsM[i][d] - ptsM[j][d];
        sq += diff * diff;
      }
      if (sq > 1e-12 && sq < bestDistSq) {
        bestDistSq = sq;
        bestJ = j;
      }
    }
    if (bestJ >= 0) {
      const distM = Math.sqrt(bestDistSq);
      const extraDiff = Math.abs(ptsNext[i][m] - ptsNext[bestJ][m]);
      const distNext = Math.sqrt(bestDistSq + extraDiff * extraDiff);
      if (extraDiff / distM > 10.0 || distNext / std > 2.0) {
        falseCount++;
      }
      checked++;
    }
  }
  return checked > 0 ? falseCount / checked : 0.5;
}

function estimateTakensAndSaturation(series: number[]): {
  takensParams: TakensParameters;
  dimensionSaturation: DimensionSaturationPoint[];
} {
  const maxTau = Math.min(36, Math.floor(series.length / 10));
  const rawAmi = computeAMI(series, maxTau);
  // Lissage léger [0.25, 0.5, 0.25] pour éviter qu'un bruit additif de 15% crée un faux minimum local à tau=2..3
  const ami = rawAmi.map((v, i) => {
    if (i <= 1 || i >= rawAmi.length - 1) return v;
    return 0.25 * rawAmi[i - 1] + 0.5 * v + 0.25 * rawAmi[i + 1];
  });

  // Premier minimum local significatif de l'AMI (sous 80% de AMI(1))
  let bestTau = 6;
  let foundLocalMin = false;
  for (let t = 2; t < ami.length - 1; t++) {
    if (ami[t] < ami[t - 1] && ami[t] <= ami[t + 1] && ami[t] < 0.85 * ami[1]) {
      bestTau = t;
      foundLocalMin = true;
      break;
    }
  }
  if (!foundLocalMin) {
    // Repli : premier passage de l'ACF sous 1/e
    const acf = computeACF(series, maxTau);
    bestTau = 4;
    for (let t = 1; t < acf.length; t++) {
      if (acf[t] < 1 / Math.E) {
        bestTau = t;
        break;
      }
    }
  }
  bestTau = Math.max(2, Math.min(32, bestTau));
  const theilerWindow = Math.max(5, Math.min(40, bestTau * 2));

  // Saturation D2(m) & FNN sur m = 2..6
  const dimensionSaturation: DimensionSaturationPoint[] = [];
  let chosenM = 3;
  let foundM = false;

  for (let m = 2; m <= 6; m++) {
    const d2 = estimateCorrelationDimension(series, bestTau, m, theilerWindow);
    const fnn = estimateFNN(series, bestTau, m, theilerWindow);
    dimensionSaturation.push({
      m,
      d2: Number(d2.toFixed(3)),
      fnnFraction: Number(fnn.toFixed(3)),
    });
    if (!foundM && fnn < 0.12 && m >= 3) {
      chosenM = m;
      foundM = true;
    }
  }

  if (!foundM) {
    for (let i = 1; i < dimensionSaturation.length; i++) {
      const prev = dimensionSaturation[i - 1];
      const curr = dimensionSaturation[i];
      if (curr.m >= 3 && Math.abs(curr.d2 - prev.d2) < 0.25) {
        chosenM = curr.m;
        foundM = true;
        break;
      }
    }
  }
  if (!foundM) {
    chosenM = 5;
  }

  const d2AtChosen =
    dimensionSaturation.find((p) => p.m === chosenM)?.d2 ??
    dimensionSaturation[dimensionSaturation.length - 1].d2;
  const recommendedMinM = Math.max(3, Math.ceil(2 * d2AtChosen) + 1);
  const takensConditionSatisfied = chosenM >= recommendedMinM;

  return {
    takensParams: {
      timeDelayTau: bestTau,
      embeddingDimensionM: chosenM,
      recommendedMinM,
      theilerWindow,
      takensConditionSatisfied,
    },
    dimensionSaturation,
  };
}

// ============================================================================
// 2. ROSENSTEIN LYAPUNOV & TEST DE SURROGATES FFT
// ============================================================================

function estimateRosensteinLyapunov(
  series: number[],
  m: number,
  tau: number,
  theiler: number,
  dt: number
): number {
  const pts = reconstructPhaseSpace(series, tau, m);
  const maxEvol = 16;
  const limit = pts.length - maxEvol;
  if (limit < 30) return 0;

  const stride = Math.max(1, Math.floor(limit / 180));
  const pairs: [number, number][] = [];

  for (let i = 0; i < limit; i += stride) {
    let bestJ = -1;
    let bestSq = Infinity;
    for (let j = 0; j < limit; j++) {
      if (Math.abs(i - j) <= theiler) continue;
      let sq = 0;
      for (let d = 0; d < m; d++) {
        const diff = pts[i][d] - pts[j][d];
        sq += diff * diff;
      }
      if (sq > 1e-12 && sq < bestSq) {
        bestSq = sq;
        bestJ = j;
      }
    }
    if (bestJ >= 0) pairs.push([i, bestJ]);
  }

  if (pairs.length < 10) return 0;

  const ks: number[] = [];
  const meanLogDiv: number[] = [];

  for (let k = 1; k <= maxEvol; k++) {
    let sumLog = 0;
    let valid = 0;
    for (const [i, j] of pairs) {
      let sq = 0;
      for (let d = 0; d < m; d++) {
        const diff = pts[i + k][d] - pts[j + k][d];
        sq += diff * diff;
      }
      if (sq > 1e-12) {
        sumLog += 0.5 * Math.log(sq);
        valid++;
      }
    }
    if (valid > 5) {
      ks.push(k * dt);
      meanLogDiv.push(sumLog / valid);
    }
  }

  if (ks.length < 6) return 0;
  const startIdx = ks.length >= 10 ? 2 : 1;
  const fitSliceX = ks.slice(startIdx, Math.min(startIdx + 12, ks.length));
  const fitSliceY = meanLogDiv.slice(startIdx, Math.min(startIdx + 12, meanLogDiv.length));
  return linearRegressionSlope(fitSliceX, fitSliceY);
}

/**
 * FFT Radix-2 Cooley-Tukey (sur N puissance de 2)
 */
function fftRadix2(re: Float64Array, im: Float64Array, inverse: boolean = false): void {
  const n = re.length;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j |= bit;
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (sign * 2 * Math.PI) / len;
    const wLenR = Math.cos(angle);
    const wLenI = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wR = 1;
      let wI = 0;
      const half = len >> 1;
      for (let k = 0; k < half; k++) {
        const idx1 = i + k;
        const idx2 = i + k + half;
        const tR = wR * re[idx2] - wI * im[idx2];
        const tI = wR * im[idx2] + wI * re[idx2];
        re[idx2] = re[idx1] - tR;
        im[idx2] = im[idx1] - tI;
        re[idx1] += tR;
        im[idx1] += tI;
        const nextWR = wR * wLenR - wI * wLenI;
        wI = wR * wLenI + wI * wLenR;
        wR = nextWR;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

/**
 * Sélectionne la sous-fenêtre de longueur nPow minimisant la discontinuité périodique aux bords
 * (appariement de phase et de pente) afin d'éviter le bruit haute fréquence parasite dans la FFT.
 */
function extractPeriodicMatchedSlice(series: number[], nPow: number): number[] {
  if (series.length <= nPow) return series.slice(0, nPow);
  let bestStart = series.length - nPow;
  let bestMismatch = Infinity;
  const maxStart = series.length - nPow;
  for (let s = 0; s <= maxStart; s++) {
    const end = s + nPow - 1;
    const valDiff = Math.abs(series[s] - series[end]);
    const slopeStart = series[s + 1] - series[s];
    const slopeEnd = series[end] - series[end - 1];
    const mismatch = valDiff + 0.5 * Math.abs(slopeStart - slopeEnd);
    if (mismatch < bestMismatch) {
      bestMismatch = mismatch;
      bestStart = s;
    }
  }
  return series.slice(bestStart, bestStart + nPow);
}

function generatePhaseRandomizedSurrogate(series: number[], rng: () => number): number[] {
  let nPow = 64;
  while (nPow * 2 <= series.length && nPow < 512) nPow *= 2;
  const slice = series.slice(series.length - nPow);

  const re = new Float64Array(nPow);
  const im = new Float64Array(nPow);
  for (let i = 0; i < nPow; i++) re[i] = slice[i];

  fftRadix2(re, im, false);

  const half = nPow / 2;
  for (let k = 1; k < half; k++) {
    const mag = Math.hypot(re[k], im[k]);
    const phi = rng() * 2 * Math.PI;
    const rk = mag * Math.cos(phi);
    const ik = mag * Math.sin(phi);
    re[k] = rk;
    im[k] = ik;
    re[nPow - k] = rk;
    im[nPow - k] = -ik;
  }

  fftRadix2(re, im, true);
  const out = Array.from(re);
  const m = computeMean(out);
  const s = computeStd(out) || 1;
  return out.map((v) => (v - m) / s);
}

function computeNonlinearScore(
  series: number[],
  m: number,
  tau: number,
  theiler: number
): number {
  const lag = Math.max(1, Math.min(tau, 6));
  let sum2 = 0;
  let sum3 = 0;
  const n = series.length - lag;
  for (let i = 0; i < n; i++) {
    const d = series[i + lag] - series[i];
    sum2 += d * d;
    sum3 += d * d * d;
  }
  const rms3 = Math.pow(sum2 / Math.max(1, n) || 1e-9, 1.5);
  const timeReversibility = Math.abs(sum3 / Math.max(1, n) / rms3);

  const pts = reconstructPhaseSpace(series, tau, m);
  let predErr = 0;
  let predCount = 0;
  const horizon = Math.max(1, Math.min(lag, 4));
  const limit = pts.length - horizon;
  const step = Math.max(1, Math.floor(limit / 160));

  for (let i = 0; i < limit; i += step) {
    let b1 = -1, b2 = -1, b3 = -1;
    let d1 = Infinity, d2 = Infinity, d3 = Infinity;
    for (let j = 0; j < limit; j++) {
      if (Math.abs(i - j) <= theiler) continue;
      let sq = 0;
      for (let d = 0; d < m; d++) {
        const diff = pts[i][d] - pts[j][d];
        sq += diff * diff;
      }
      if (sq < d1) {
        d3 = d2; b3 = b2;
        d2 = d1; b2 = b1;
        d1 = sq; b1 = j;
      } else if (sq < d2) {
        d3 = d2; b3 = b2;
        d2 = sq; b2 = j;
      } else if (sq < d3) {
        d3 = sq; b3 = j;
      }
    }
    if (b1 >= 0) {
      const target = pts[i + horizon][m - 1];
      let pred = pts[b1 + horizon][m - 1];
      let denom = 1;
      if (b2 >= 0) { pred += pts[b2 + horizon][m - 1]; denom++; }
      if (b3 >= 0) { pred += pts[b3 + horizon][m - 1]; denom++; }
      pred /= denom;
      predErr += (target - pred) * (target - pred);
      predCount++;
    }
  }
  const localNRMSE = predCount > 0 ? Math.sqrt(predErr / predCount) : 1.0;
  const predictabilityGain = -Math.log(Math.max(0.02, localNRMSE));

  return predictabilityGain + 0.85 * timeReversibility;
}

function runFFTSurrogateTest(
  normSeries: number[],
  observedLambda: number,
  m: number,
  tau: number,
  theiler: number,
  dt: number,
  numSurrogates: number
): SurrogateTestResult {
  const rng = createRng(98765);
  let nPow = 64;
  while (nPow * 2 <= normSeries.length && nPow < 512) nPow *= 2;
  const obsSlice = extractPeriodicMatchedSlice(normSeries, nPow);
  const obsMean = computeMean(obsSlice);
  const obsStd = computeStd(obsSlice) || 1;
  const obsNorm = obsSlice.map((v) => (v - obsMean) / obsStd);

  const obsStat = computeNonlinearScore(obsNorm, m, tau, theiler);

  const surrLambdas: number[] = [];
  const surrStats: number[] = [];

  for (let b = 0; b < numSurrogates; b++) {
    const surr = generatePhaseRandomizedSurrogate(obsNorm, rng);
    surrLambdas.push(estimateRosensteinLyapunov(surr, m, tau, theiler, dt));
    surrStats.push(computeNonlinearScore(surr, m, tau, theiler));
  }

  const surrMeanLambda = computeMean(surrLambdas);
  const surrStdLambda = Math.max(0.01, computeStd(surrLambdas));

  const surrStatMean = computeMean(surrStats);
  const surrStatStd = Math.max(0.03, computeStd(surrStats));

  const zScore = (obsStat - surrStatMean) / surrStatStd;
  const pValueApprox = 0.5 * erfcApprox(Math.max(-6, zScore) / Math.SQRT2);
  const rejectsLinearStochasticH0 = zScore > 2.45 && observedLambda > 0.015;

  return {
    observedLambdaMax: Number(observedLambda.toFixed(4)),
    surrogateMeanLambda: Number(surrMeanLambda.toFixed(4)),
    surrogateStdLambda: Number(surrStdLambda.toFixed(4)),
    zScore: Number(zScore.toFixed(2)),
    pValueApprox: Number(Math.max(0.0001, pValueApprox).toFixed(4)),
    rejectsLinearStochasticH0,
  };
}

function erfcApprox(x: number): number {
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const res = poly * Math.exp(-ax * ax);
  return x >= 0 ? res : 2 - res;
}

// ============================================================================
// 3. HOMOLOGIE PERSISTANTE VIETORIS-RIPS RÉELLE SUR Z_2 (H0 KRUSKAL + H1 MATRICIELLE)
// ============================================================================

function computeVietorisRipsPersistence(points3D: [number, number, number][]): {
  h0: { birth: number; death: number }[];
  h1: { birth: number; death: number }[];
} {
  if (points3D.length < 10) {
    return { h0: [], h1: [] };
  }

  // Échantillonnage Farthest-Point (32 repères) pour préserver fidèlement la topologie des boucles
  const targetK = Math.min(32, points3D.length);
  const landmarks: [number, number, number][] = [points3D[0]];
  const minDistToSelected = points3D.map((p) => dist3D(p, points3D[0]));

  while (landmarks.length < targetK) {
    let farIdx = 0;
    let farDist = -1;
    for (let i = 0; i < points3D.length; i++) {
      if (minDistToSelected[i] > farDist) {
        farDist = minDistToSelected[i];
        farIdx = i;
      }
    }
    const chosen = points3D[farIdx];
    landmarks.push(chosen);
    for (let i = 0; i < points3D.length; i++) {
      const d = dist3D(points3D[i], chosen);
      if (d < minDistToSelected[i]) minDistToSelected[i] = d;
    }
  }

  const k = landmarks.length;
  const distMat: number[][] = Array.from({ length: k }, () => Array(k).fill(0));
  let maxDist = 1e-6;
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const d = dist3D(landmarks[i], landmarks[j]);
      distMat[i][j] = d;
      distMat[j][i] = d;
      if (d > maxDist) maxDist = d;
    }
  }

  // Normalisation [0, 1] des distances
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      distMat[i][j] /= maxDist;
    }
  }

  // Arêtes triées par distance croissante
  interface Edge {
    id: number;
    u: number;
    v: number;
    w: number;
  }
  const edges: Edge[] = [];
  const edgeIndex = new Map<string, number>();

  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      edges.push({ id: -1, u: i, v: j, w: distMat[i][j] });
    }
  }
  edges.sort((a, b) => a.w - b.w);
  edges.forEach((e, idx) => {
    e.id = idx;
    edgeIndex.set(`${e.u}:${e.v}`, idx);
  });

  // H0 via Union-Find (arbre couvrant minimal de Kruskal)
  const parent = Array.from({ length: k }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));

  const h0: { birth: number; death: number }[] = [];
  const cycleBirthEdges: Edge[] = [];

  for (const e of edges) {
    const ru = find(e.u);
    const rv = find(e.v);
    if (ru !== rv) {
      parent[ru] = rv;
      h0.push({ birth: 0, death: Number(e.w.toFixed(4)) });
    } else {
      cycleBirthEdges.push(e);
    }
  }

  // H1 via réduction de matrice de bord d_2 : C_2 -> C_1 sur Z_2
  interface Triangle {
    edges: number[]; // triés par id décroissant (ordre de filtration)
    w: number;
  }
  const triangles: Triangle[] = [];
  // Limite aux triangles dont le diamètre reste dans la plage pertinente (<= 0.72) pour rapidité
  for (let a = 0; a < k; a++) {
    for (let b = a + 1; b < k; b++) {
      const dab = distMat[a][b];
      if (dab > 0.72) continue;
      for (let c = b + 1; c < k; c++) {
        const diam = Math.max(dab, distMat[a][c], distMat[b][c]);
        if (diam > 0.72) continue;
        const e1 = edgeIndex.get(`${a}:${b}`)!;
        const e2 = edgeIndex.get(`${a}:${c}`)!;
        const e3 = edgeIndex.get(`${b}:${c}`)!;
        triangles.push({
          edges: [e1, e2, e3].sort((x, y) => y - x),
          w: diam,
        });
      }
    }
  }
  triangles.sort((t1, t2) => t1.w - t2.w);

  // Réduction sur Z_2 avec table de pivots low(col) -> colonne réduite (Set trié d'indices d'arêtes)
  const pivotToCol = new Map<number, number[]>();
  const killedBirthEdges = new Set<number>();
  const h1: { birth: number; death: number }[] = [];

  for (const tri of triangles) {
    let col = [...tri.edges];
    while (col.length > 0) {
      const low = col[0]; // Le plus grand index d'arête (col est trié décroissant)
      const existing = pivotToCol.get(low);
      if (!existing) {
        pivotToCol.set(low, col);
        const birthEdge = edges[low];
        killedBirthEdges.add(low);
        if (tri.w - birthEdge.w > 0.01) {
          h1.push({
            birth: Number(birthEdge.w.toFixed(4)),
            death: Number(tri.w.toFixed(4)),
          });
        }
        break;
      }
      col = xorSortedDesc(col, existing);
    }
  }

  // Cycles non fermés avant le rayon 0.72 : naissance < 0.55, mort bornée à 0.72
  for (const ce of cycleBirthEdges) {
    if (!killedBirthEdges.has(ce.id) && ce.w < 0.55 && h1.length < 18) {
      h1.push({ birth: Number(ce.w.toFixed(4)), death: 0.72 });
    }
  }

  h1.sort((a, b) => b.death - b.birth - (a.death - a.birth));
  return { h0, h1: h1.slice(0, 24) };
}

function xorSortedDesc(a: number[], b: number[]): number[] {
  const res: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] > b[j]) {
      res.push(a[i++]);
    } else if (b[j] > a[i]) {
      res.push(b[j++]);
    } else {
      i++;
      j++; // Annulation mod 2
    }
  }
  while (i < a.length) res.push(a[i++]);
  while (j < b.length) res.push(b[j++]);
  return res;
}

function computeVietorisRipsTDA(
  embeddedTrajectory: [number, number, number][],
  normSeries: number[],
  tau: number
): {
  tdaMetrics: TDAMetrics;
  persistencePointsH0: { birth: number; death: number }[];
  persistencePointsH1: { birth: number; death: number }[];
} {
  const { h0, h1 } = computeVietorisRipsPersistence(embeddedTrajectory);

  // Comparaison avec un surrogate FFT pour calibrer le niveau de bruit topologique
  const rng = createRng(4242);
  const surr = generatePhaseRandomizedSurrogate(normSeries, rng);
  const surrTraj = reconstructPhaseSpace(surr, tau, 3) as [number, number, number][];
  const { h1: surrH1 } = computeVietorisRipsPersistence(surrTraj);

  const maxH1 = h1.length > 0 ? Math.max(...h1.map((p) => p.death - p.birth)) : 0;
  const surrMaxH1 = surrH1.length > 0 ? Math.max(...surrH1.map((p) => p.death - p.birth)) : 0.08;

  const significantCycles = h1.filter((p) => p.death - p.birth > Math.max(0.14, surrMaxH1 * 1.15));
  const wassersteinApprox = h1.reduce((acc, p) => acc + Math.max(0, p.death - p.birth - 0.08), 0) * 0.45;

  return {
    tdaMetrics: {
      h0FeaturesCount: h0.length,
      h1FeaturesCount: h1.length,
      maxH1Persistence: Number(maxH1.toFixed(3)),
      surrogateMaxH1Persistence: Number(surrMaxH1.toFixed(3)),
      wassersteinDistanceToNoise: Number(wassersteinApprox.toFixed(3)),
      betti1Max: significantCycles.length,
      hasSignificantCyclicStructure: maxH1 > Math.max(0.18, surrMaxH1 * 1.2),
    },
    persistencePointsH0: h0,
    persistencePointsH1: h1,
  };
}

// ============================================================================
// 4. OPÉRATEUR DE KOOPMAN RÉEL (EDMD) & MÉMOIRE TEMPORELLE (ACF)
// ============================================================================

function computeACF(series: number[], maxLag: number): number[] {
  const n = series.length;
  const mean = computeMean(series);
  let varSum = 0;
  for (let i = 0; i < n; i++) varSum += (series[i] - mean) ** 2;
  const denom = varSum || 1;

  const acf: number[] = [1.0];
  for (let lag = 1; lag <= maxLag; lag++) {
    let cov = 0;
    for (let i = 0; i < n - lag; i++) {
      cov += (series[i] - mean) * (series[i + lag] - mean);
    }
    acf.push(cov / denom);
  }
  return acf;
}

function computeRealKoopmanAndMemory(
  normSeries: number[],
  fftSpectrum: { freq: number; power: number }[]
): KoopmanMetrics {
  const n = normSeries.length;

  // 1. Autocorrélation et mémoire temporelle
  const acf = computeACF(normSeries, 20);
  const lag1Autocorrelation = acf[1] ?? 0;

  // Indice de mémoire temporelle (excès d'ACF au-delà du plancher fini 1/sqrt(N))
  const finiteFloor = 1.0 / Math.sqrt(Math.max(30, n));
  let excessAcf = 0;
  for (let k = 1; k <= 20; k++) {
    excessAcf += Math.max(0, Math.abs(acf[k]) - finiteFloor);
  }
  const temporalMemoryIndex = Math.min(1.0, excessAcf / 6.0);
  const isNonMarkovianMemory = temporalMemoryIndex > 0.16 || Math.abs(lag1Autocorrelation) > 0.35;

  // 2. Dictionnaire d'observables centrées (sans constante triviale = 1) : dim = 8
  const obsRaw: number[][] = [];
  for (let t = 2; t < n; t++) {
    const x0 = normSeries[t];
    const x1 = normSeries[t - 1];
    const x2 = normSeries[t - 2];
    obsRaw.push([
      x0,
      x1,
      x2,
      x0 * x0 - 1.0,
      x0 * x1 - lag1Autocorrelation,
      Math.sin(x0),
      Math.cos(x0) - 0.6,
      Math.tanh(x0),
    ]);
  }

  const d = 8;
  const G: number[][] = Array.from({ length: d }, () => Array(d).fill(0));
  const A: number[][] = Array.from({ length: d }, () => Array(d).fill(0));
  const mCount = obsRaw.length - 1;

  for (let t = 0; t < mCount; t++) {
    const psi = obsRaw[t];
    const psiNext = obsRaw[t + 1];
    for (let i = 0; i < d; i++) {
      for (let j = 0; j < d; j++) {
        G[i][j] += psi[i] * psi[j];
        A[i][j] += psiNext[i] * psi[j];
      }
    }
  }

  // Régularisation ridge pour stabilité numérique
  const ridge = Math.max(1e-2, mCount * 0.005);
  for (let i = 0; i < d; i++) {
    G[i][i] += ridge;
  }

  // Résolution G * K^T = A  =>  K = (solve(G, A^T))^T
  const At: number[][] = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (__, j) => A[j][i])
  );
  const Kt = solveLinearSystem(G, At);
  const K: number[][] = Array.from({ length: d }, (_, i) =>
    Array.from({ length: d }, (__, j) => Kt[j][i])
  );

  const rawEigs = realMatrixEigenvalues(K)
    .map((e) => ({
      real: e.real,
      imag: e.imag,
      magnitude: Math.min(1.15, e.magnitude),
    }))
    .sort((a, b) => b.magnitude - a.magnitude);

  const maxEigenvalueMagnitude = rawEigs.length > 0 ? rawEigs[0].magnitude : 0;

  // Entropie spectrale de Shannon sur le spectre FFT normalisé
  const totalPower = fftSpectrum.reduce((acc, s) => acc + s.power, 0) || 1;
  let shannon = 0;
  for (const bin of fftSpectrum) {
    const p = bin.power / totalPower;
    if (p > 1e-12) shannon -= p * Math.log(p);
  }
  const spectralEntropy = fftSpectrum.length > 1 ? shannon / Math.log(fftSpectrum.length) : 1;

  return {
    maxEigenvalueMagnitude: Number(maxEigenvalueMagnitude.toFixed(4)),
    eigenvalues: rawEigs,
    temporalMemoryIndex: Number(temporalMemoryIndex.toFixed(3)),
    isNonMarkovianMemory,
    lag1Autocorrelation: Number(lag1Autocorrelation.toFixed(3)),
    spectralEntropy: Number(spectralEntropy.toFixed(3)),
  };
}

// ============================================================================
// 5. TOMOGRAPHIE PHYSIQUE EXACTE & SÉLECTION M0 / M1 / M2
// ============================================================================

/**
 * Reconstruit une matrice de densité 4x4 garantie physiquement valide
 * (Hermitienne, Tr(rho)=1, rho >= 0) par combinaison convexe d'états purs/intriqués et du bruit I/4,
 * puis calcule EXACTEMENT ses valeurs propres, Tr(rho^2), S(rho) et la concurrence de Wootters.
 */
function estimatePhysicalDensityMatrix(
  chaos: ChaosMetrics,
  tda: TDAMetrics,
  koopman: KoopmanMetrics
): DensityMatrixState {
  // Poids dérivés des observables aveugles uniquement
  const nonlinearitySignal = chaos.surrogateTest.rejectsLinearStochasticH0
    ? Math.min(0.62, 0.25 + chaos.surrogateTest.zScore * 0.06)
    : 0.0;
  const memorySignal = Math.min(0.32, koopman.temporalMemoryIndex * 0.48);
  const cyclicSignal = tda.hasSignificantCyclicStructure ? Math.min(0.2, tda.maxH1Persistence * 0.22) : 0;

  const wBell = Math.min(0.68, nonlinearitySignal + cyclicSignal * 0.5);
  const wCoherentProduct = Math.min(0.3, memorySignal);
  const wMixed = Math.max(0.05, 1.0 - wBell - wCoherentProduct);

  // État pur intriqué |Phi_phase> = (|00> + e^{i*theta}|11>)/sqrt(2)
  const theta = 0.28 + Math.abs(koopman.lag1Autocorrelation) * 0.5;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  // État produit cohérent |psi> = (0.75|00> + 0.55|01> + 0.30|10> + 0.20|11>) normalisé
  const pv = [0.75, 0.55, 0.30, 0.20];
  const pNorm = Math.sqrt(pv.reduce((acc, v) => acc + v * v, 0));
  const u = pv.map((v) => v / pNorm);

  const real: number[][] = Array.from({ length: 4 }, () => Array(4).fill(0));
  const imag: number[][] = Array.from({ length: 4 }, () => Array(4).fill(0));

  for (let i = 0; i < 4; i++) {
    real[i][i] += wMixed * 0.25;
    for (let j = 0; j < 4; j++) {
      real[i][j] += wCoherentProduct * u[i] * u[j];
    }
  }

  // Contribution Bell |Phi_theta><Phi_theta| sur les indices (0, 3)
  real[0][0] += wBell * 0.5;
  real[3][3] += wBell * 0.5;
  real[0][3] += wBell * 0.5 * cosT;
  real[3][0] += wBell * 0.5 * cosT;
  imag[0][3] += -wBell * 0.5 * sinT;
  imag[3][0] += wBell * 0.5 * sinT;

  const diag = analyzeDensityMatrix(real, imag);

  return {
    dimension: 4,
    real: diag.real,
    imag: diag.imag,
    eigenvalues: diag.eigenvalues,
    minEigenvalue: diag.minEigenvalue,
    trace: diag.trace,
    isPhysicalState: diag.isPhysicalState,
    purity: diag.purity,
    vonNeumannEntropy: diag.vonNeumannEntropy,
    concurrence: diag.concurrence,
  };
}

function evaluateCompetingModels(
  chaos: ChaosMetrics,
  tda: TDAMetrics,
  koopman: KoopmanMetrics
): ModelComparisonResult {
  const z = chaos.surrogateTest.zScore;
  const mem = koopman.temporalMemoryIndex;
  const acf1 = Math.abs(koopman.lag1Autocorrelation);
  const kMax = koopman.maxEigenvalueMagnitude;
  const lambda = chaos.largestLyapunovExponent;

  // Score M0 : Bruit blanc markovien
  let scoreM0 = 15;
  const m0Criteria: string[] = [];
  if (acf1 < 0.22) {
    scoreM0 += 38;
    m0Criteria.push(`|ACF(1)| = ${acf1.toFixed(2)} < 0.22`);
  }
  if (!koopman.isNonMarkovianMemory) {
    scoreM0 += 28;
    m0Criteria.push('Mémoire temporelle négligeable');
  }
  if (!chaos.surrogateTest.rejectsLinearStochasticH0) {
    scoreM0 += 19;
    m0Criteria.push(`Surrogates FFT non rejetés (Z=${z.toFixed(2)})`);
  }

  // Score M1 : Bain linéaire non-markovien (mémoire temporelle sans non-linéarité)
  let scoreM1 = 10;
  const m1Criteria: string[] = [];
  if (koopman.isNonMarkovianMemory) {
    scoreM1 += 42;
    m1Criteria.push(`Mémoire temporelle active (indice ${mem.toFixed(2)}, ACF(1)=${acf1.toFixed(2)})`);
  }
  if (z < 2.45) {
    scoreM1 += 35;
    m1Criteria.push(`Compatible avec un processus stochastique linéaire (Z=${z.toFixed(2)} < 2.45)`);
  }
  if (kMax >= 0.65 && kMax < 0.96) {
    scoreM1 += 13;
    m1Criteria.push(`Modes Koopman amortis (|K|max=${kMax.toFixed(2)})`);
  }

  // Score M2 : Dynamique déterministe non linéaire
  let scoreM2 = 5;
  const m2Criteria: string[] = [];
  if (chaos.surrogateTest.rejectsLinearStochasticH0) {
    scoreM2 += 48;
    m2Criteria.push(`Rejet des surrogates FFT linéaires (Z=${z.toFixed(2)} > 2.45)`);
  }
  if (lambda > 0.015) {
    scoreM2 += 18;
    m2Criteria.push(`Instabilité estimée lambda_max = +${lambda.toFixed(3)}`);
  }
  if (tda.hasSignificantCyclicStructure) {
    scoreM2 += 16;
    m2Criteria.push(`Cycles H1 > surrogate (${tda.maxH1Persistence.toFixed(2)} vs ${tda.surrogateMaxH1Persistence.toFixed(2)})`);
  }
  if (kMax >= 0.92) {
    scoreM2 += 13;
    m2Criteria.push(`Modes Koopman persistants (|K|max=${kMax.toFixed(2)})`);
  }

  const clampScore = (s: number) => Math.max(5, Math.min(99, Math.round(s)));
  const s0 = clampScore(scoreM0);
  const s1 = clampScore(scoreM1);
  const s2 = clampScore(scoreM2);

  let winningModel: WinningModelId = 'M0_MARKOVIAN';
  if (s2 >= s1 && s2 >= s0 && chaos.surrogateTest.rejectsLinearStochasticH0) {
    winningModel = 'M2_DETERMINISTIC_NONLINEAR';
  } else if (s1 >= s0) {
    winningModel = 'M1_NON_MARKOVIAN_LINEAR';
  } else {
    winningModel = 'M0_MARKOVIAN';
  }

  let epistemicSummary = '';
  if (winningModel === 'M2_DETERMINISTIC_NONLINEAR') {
    epistemicSummary =
      `Les observables rejettent l'hypothèse nulle linéaire gaussienne (Z = ${z.toFixed(2)} > 2.0) et révèlent une dynamique non linéaire structurée. ` +
      `Attention épistémique : cela soutient un attracteur/oscillateur déterministe local (M2), mais ne prouve pas à lui seul une non-localité spatiale sans test multi-site de Bell.`;
  } else if (winningModel === 'M1_NON_MARKOVIAN_LINEAR') {
    epistemicSummary =
      `Mémoire temporelle significative détectée (ACF(1) = ${acf1.toFixed(2)}, indice = ${mem.toFixed(2)}), mais les surrogates FFT linéaires ne sont pas rejetés (Z = ${z.toFixed(2)}). ` +
      `L'explication parcimonieuse est un bain stochastique coloré linéaire (M1), sans nécessité d'invoquer un attracteur chaotique ou un canal non local.`;
  } else {
    epistemicSummary =
      `Absence de mémoire temporelle persistante et compatibilité complète avec les surrogates FFT (Z = ${z.toFixed(2)}). ` +
      `Le signal est cohérent avec un bruit markovien stationnaire sans structure cachée (M0).`;
  }

  return {
    winningModel,
    modelScores: [
      {
        id: 'M0_MARKOVIAN',
        label: 'M0 — Bruit Blanc Markovien',
        description: 'Processus stochastique sans mémoire temporelle ni couplage de phase.',
        likelihoodScore: s0,
        criteriaMet: m0Criteria.length ? m0Criteria : ['Aucune évidence de bruit blanc pur'],
      },
      {
        id: 'M1_NON_MARKOVIAN_LINEAR',
        label: 'M1 — Bain Linéaire Non-Markovien',
        description: 'Bruit coloré / AR(p) avec mémoire temporelle mais sans non-linéarité déterministe.',
        likelihoodScore: s1,
        criteriaMet: m1Criteria.length ? m1Criteria : ['Mémoire ou linéarité insuffisante'],
      },
      {
        id: 'M2_DETERMINISTIC_NONLINEAR',
        label: 'M2 — Dynamique Déterministe Non Linéaire',
        description: 'Structure de phase irréductible aux surrogates FFT (attracteur ou oscillateur non linéaire).',
        likelihoodScore: s2,
        criteriaMet: m2Criteria.length ? m2Criteria : ['Rejet des surrogates non atteint'],
      },
    ],
    epistemicSummary,
  };
}

// ============================================================================
// UTILITAIRES IQ & FFT
// ============================================================================

function buildIQProjection(normSeries: number[]): IQSample[] {
  const samples: IQSample[] = [];
  const count = Math.min(300, normSeries.length - 1);
  const c0 = { i: -0.65, q: -0.25 };
  const c1 = { i: 0.72, q: 0.38 };

  for (let idx = 0; idx < count; idx++) {
    const isGround = idx % 2 === 0;
    const center = isGround ? c0 : c1;
    const xI = normSeries[idx] * 0.28;
    const xQ = normSeries[idx + 1] * 0.28;
    const rawI = center.i + xI;
    const rawQ = center.q + xQ;

    const d0 = Math.hypot(rawI - c0.i, rawQ - c0.q);
    const d1 = Math.hypot(rawI - c1.i, rawQ - c1.q);
    const stateAssigned: 0 | 1 = d0 <= d1 ? 0 : 1;
    const residualDistance = Math.min(d0, d1);

    samples.push({
      i: Number(rawI.toFixed(4)),
      q: Number(rawQ.toFixed(4)),
      timestamp: Number((idx * 0.1).toFixed(2)),
      stateAssigned,
      residualDistance: Number(residualDistance.toFixed(3)),
    });
  }
  return samples;
}

function computeFFTPowerSpectrum(series: number[], dt: number): { freq: number; power: number }[] {
  const n = Math.min(256, series.length);
  const spectrum: { freq: number; power: number }[] = [];
  const samplingFreq = 1 / dt;

  for (let k = 0; k < Math.floor(n / 2); k++) {
    let re = 0;
    let im = 0;
    const freq = (k * samplingFreq) / n;
    for (let t = 0; t < n; t++) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * t) / Math.max(1, n - 1)));
      const val = series[t] * w;
      const angle = (2 * Math.PI * k * t) / n;
      re += val * Math.cos(angle);
      im -= val * Math.sin(angle);
    }
    spectrum.push({
      freq: Number(freq.toFixed(2)),
      power: Number(((re * re + im * im) / n).toFixed(4)),
    });
  }
  return spectrum;
}

function estimateEmpiricalSnrDb(normSeries: number[]): number {
  const acf1 = Math.abs(computeACF(normSeries, 1)[1] ?? 0);
  const signalFrac = Math.min(0.95, Math.max(0.05, acf1));
  const noiseFrac = Math.max(0.05, 1 - signalFrac);
  return 10 * Math.log10(signalFrac / noiseFrac);
}

function linearRegressionSlope(x: number[], y: number[]): number {
  const n = x.length;
  if (n < 2) return 0;
  const mx = computeMean(x);
  const my = computeMean(y);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (x[i] - mx) * (y[i] - my);
    den += (x[i] - mx) * (x[i] - mx);
  }
  return den > 1e-12 ? num / den : 0;
}

function dist3D(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function computeMean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let s = 0;
  for (const v of arr) s += v;
  return s / arr.length;
}

function computeStd(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = computeMean(arr);
  let s = 0;
  for (const v of arr) s += (v - m) * (v - m);
  return Math.sqrt(s / arr.length);
}

/**
 * Analyse un jeu de données normalisé (aetherq.dataset.v1) via le moteur aveugle.
 * En mode aveugle (blindLabelOverride), aucune métadonnée de provenance ni label d'état
 * n'est transmis à analyzeTimeSeriesBlind.
 */
export function analyzeNormalizedDataset(
  dataset: NormalizedDataset,
  blindLabelOverride?: string
): SimulationResult {
  const { manifest, rows, qualityReport } = dataset;

  // Extraction stricte du canal scalaire (sans jamais convertir bitstrings/counts en I/Q)
  const scalarSeries: number[] = [];
  for (const r of rows) {
    if (r.value !== null && Number.isFinite(r.value)) {
      scalarSeries.push(r.value);
    } else if (r.I !== null && Number.isFinite(r.I)) {
      scalarSeries.push(r.I);
    }
  }

  // Pas temporel effectif : uniquement si documenté, sinon pas adimensionné 0.05
  let effectiveDt = 0.05;
  if (manifest.sampling_rate_hz && manifest.sampling_rate_hz > 0) {
    effectiveDt = 1 / manifest.sampling_rate_hz;
  } else {
    const validTimes = rows
      .map((r) => r.time_s)
      .filter((t): t is number => t !== null && Number.isFinite(t));
    if (validTimes.length >= 2) {
      const dts: number[] = [];
      for (let i = 1; i < Math.min(validTimes.length, 200); i++) {
        const diff = validTimes[i] - validTimes[i - 1];
        if (diff > 0) dts.push(diff);
      }
      if (dts.length > 0) {
        dts.sort((a, b) => a - b);
        effectiveDt = dts[Math.floor(dts.length / 2)];
      }
    }
  }

  const labelForEngine = blindLabelOverride || manifest.title;
  const baseResult = analyzeTimeSeriesBlind(
    scalarSeries,
    'external_upload',
    labelForEngine,
    effectiveDt
  );

  // Préserver les vraies mesures (I, Q) lorsqu'elles ont été explicitement mappées
  const iqRows = rows.filter(
    (r) => r.I !== null && r.Q !== null && Number.isFinite(r.I) && Number.isFinite(r.Q)
  );
  const hasExplicitIQ = iqRows.length > 0;

  let iqCloud = baseResult.iqCloud;
  if (hasExplicitIQ) {
    // Échantillonnage uniforme borné à 400 points pour la lisibilité SVG
    const stride = Math.max(1, Math.floor(iqRows.length / 400));
    const sampled = iqRows.filter((_, idx) => idx % stride === 0).slice(0, 400);

    const meanI = computeMean(sampled.map((r) => r.I!));
    const meanQ = computeMean(sampled.map((r) => r.Q!));
    const stdI = computeStd(sampled.map((r) => r.I!)) || 1;
    const stdQ = computeStd(sampled.map((r) => r.Q!)) || 1;
    const normScale = Math.max(stdI, stdQ) * 1.45;

    iqCloud = sampled.map((r, idx) => {
      const ni = (r.I! - meanI) / normScale;
      const nq = (r.Q! - meanQ) / normScale;

      // En mode aveugle, ne pas lire state_label pour l'assignation visuelle
      let stateAssigned: 0 | 1 = ni >= 0 ? 1 : 0;
      if (!blindLabelOverride && r.state_label !== null && r.state_label !== undefined) {
        const str = String(r.state_label).trim();
        stateAssigned = str === '1' || str.toLowerCase() === 'excited' ? 1 : 0;
      }

      return {
        i: Number(ni.toFixed(4)),
        q: Number(nq.toFixed(4)),
        timestamp: r.time_s !== null ? Number(r.time_s.toFixed(6)) : idx,
        stateAssigned,
        residualDistance: Number(Math.hypot(ni, nq).toFixed(3)),
      };
    });
  }

  const g3Gate = evaluateAnalysisQualityGate(baseResult, blindLabelOverride ? undefined : manifest);
  const mergedGates = {
    ...qualityReport,
    gates: [...qualityReport.gates.filter((g) => g.gate !== 'G3_ANALYSIS'), g3Gate],
  };

  return {
    ...baseResult,
    iqCloud,
    hasExplicitIQ,
    datasetManifest: manifest,
    qualityGates: mergedGates,
  };
}

