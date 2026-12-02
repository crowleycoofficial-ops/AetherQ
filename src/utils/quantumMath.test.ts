import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSyntheticQPURawData, analyzeTimeSeriesBlind } from './quantumMath';

test('M0 : Bruit blanc markovien identifié correctement comme M0_MARKOVIAN', () => {
  const res = generateSyntheticQPURawData('pure_thermal_noise', 700, 0.35, 1);

  assert.equal(res.provenance, 'synthetic_simulation');
  assert.equal(res.modelComparison.winningModel, 'M0_MARKOVIAN');
  assert.equal(res.chaosMetrics.surrogateTest.rejectsLinearStochasticH0, false);
  assert.equal(res.densityMatrix.isPhysicalState, true);

  // Vérifier que pureté == sum(lambda_i^2)
  const eigSq = res.densityMatrix.eigenvalues.reduce((acc, l) => acc + l * l, 0);
  assert.ok(Math.abs(res.densityMatrix.purity - eigSq) < 1e-3);
});

test('M1 : Bruit coloré non-markovien linéaire AR(2) NE déclenche PAS faussement M2', () => {
  const res = generateSyntheticQPURawData('non_markovian_colored', 700, 0.15, 2);

  assert.equal(res.koopmanMetrics.isNonMarkovianMemory, true);
  assert.ok(Math.abs(res.koopmanMetrics.lag1Autocorrelation) > 0.35);
  assert.equal(
    res.chaosMetrics.surrogateTest.rejectsLinearStochasticH0,
    false,
    `Z=${res.chaosMetrics.surrogateTest.zScore} ne devrait pas rejeter H0 linéaire pour AR(2)`
  );
  assert.equal(res.modelComparison.winningModel, 'M1_NON_MARKOVIAN_LINEAR');
});

test('M2 : Attracteur de Rössler RK4 (15% bruit UI) rejette H0 linéaire et sélectionne M2', () => {
  const res = generateSyntheticQPURawData('hidden_chaotic_attractor', 720, 0.15, 0);

  assert.ok(
    res.chaosMetrics.largestLyapunovExponent > 0.015,
    `lambda_max attendu > 0.015, obtenu ${res.chaosMetrics.largestLyapunovExponent}`
  );
  assert.ok(
    res.chaosMetrics.surrogateTest.zScore > 2.0,
    `Z-score attendu > 2.0, obtenu ${res.chaosMetrics.surrogateTest.zScore}`
  );
  assert.equal(res.chaosMetrics.surrogateTest.rejectsLinearStochasticH0, true);
  assert.equal(res.modelComparison.winningModel, 'M2_DETERMINISTIC_NONLINEAR');
  assert.equal(res.chaosMetrics.dimensionSaturation.length, 5); // m = 2..6
});

test('Analyse aveugle sur série externe sinusoïdale propre : provenance external_upload et matrice physique valide', () => {
  const extSeries = Array.from({ length: 450 }, (_, i) => Math.sin(i * 0.18) + 0.5 * Math.cos(i * 0.29));
  const res = analyzeTimeSeriesBlind(extSeries, 'external_upload', 'Test Externe Sinus');

  assert.equal(res.provenance, 'external_upload');
  assert.equal(res.rawTimeSeries.length, 450);
  assert.equal(res.densityMatrix.isPhysicalState, true);
  assert.ok(res.koopmanMetrics.maxEigenvalueMagnitude > 0.9);
});
