import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDensityMatrix, computeExactPurity } from './matrixMath';

test('Vérification exacte sur la matrice R citée par le relecteur (Tr(R^2) = 0.3504)', () => {
  const R = [
    [0.38, 0.16, 0, 0],
    [0.16, 0.24, 0.11, 0],
    [0, 0.11, 0.21, 0],
    [0, 0, 0, 0.17],
  ];
  const zeroImag = Array.from({ length: 4 }, () => Array(4).fill(0));

  const diag = analyzeDensityMatrix(R, zeroImag);

  assert.equal(diag.isHermitian, true);
  assert.equal(diag.isPhysicalState, true);
  assert.ok(Math.abs(diag.trace - 1.0) < 1e-4, `Trace attendue 1.0, obtenue ${diag.trace}`);
  assert.ok(Math.abs(diag.purity - 0.3504) < 1e-4, `Tr(R^2) attendu 0.3504, obtenu ${diag.purity}`);

  // Spectre exact ordonné décroissant : [0.49832, 0.26115, 0.17, 0.07053]
  const expectedEigs = [0.49832325, 0.26115156, 0.17, 0.07052519];
  for (let i = 0; i < 4; i++) {
    assert.ok(
      Math.abs(diag.eigenvalues[i] - expectedEigs[i]) < 2e-4,
      `lambda_${i} attendu ${expectedEigs[i]}, obtenu ${diag.eigenvalues[i]}`
    );
  }
});

test('Cohérence avec imag[0][2] = 0.09 (Tr(rho^2) = 0.3666)', () => {
  const real = [
    [0.38, 0.16, 0, 0],
    [0.16, 0.24, 0.11, 0],
    [0, 0.11, 0.21, 0],
    [0, 0, 0, 0.17],
  ];
  const imag = [
    [0, 0, 0.09, 0],
    [0, 0, 0, 0],
    [-0.09, 0, 0, 0],
    [0, 0, 0, 0],
  ];

  const diag = analyzeDensityMatrix(real, imag);
  assert.ok(Math.abs(diag.purity - 0.3666) < 2e-4, `Tr(rho^2) attendu 0.3666, obtenu ${diag.purity}`);
  const sumEigSq = diag.eigenvalues.reduce((acc, l) => acc + l * l, 0);
  assert.ok(
    Math.abs(diag.purity - sumEigSq) < 3e-4,
    `Tr(rho^2)=${diag.purity} doit égaler sum(lambda_i^2)=${sumEigSq}`
  );
});

test('État de Bell pur |Phi+> : pureté = 1, entropie = 0, concurrence = 1', () => {
  const bellReal = [
    [0.5, 0, 0, 0.5],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0.5, 0, 0, 0.5],
  ];
  const zeroImag = Array.from({ length: 4 }, () => Array(4).fill(0));
  const diag = analyzeDensityMatrix(bellReal, zeroImag);

  assert.equal(diag.isPhysicalState, true);
  assert.ok(Math.abs(diag.purity - 1.0) < 1e-3);
  assert.ok(diag.vonNeumannEntropy < 1e-3);
  assert.ok(Math.abs(diag.concurrence - 1.0) < 1e-3, `Concurrence attendue 1, obtenue ${diag.concurrence}`);
});

test('État maximalement mélangé I/4 : pureté = 0.25, entropie = ln(4), concurrence = 0', () => {
  const mixedReal = [
    [0.25, 0, 0, 0],
    [0, 0.25, 0, 0],
    [0, 0, 0.25, 0],
    [0, 0, 0, 0.25],
  ];
  const zeroImag = Array.from({ length: 4 }, () => Array(4).fill(0));
  const diag = analyzeDensityMatrix(mixedReal, zeroImag);

  assert.equal(diag.isPhysicalState, true);
  assert.ok(Math.abs(diag.purity - 0.25) < 1e-4);
  assert.ok(Math.abs(diag.vonNeumannEntropy - Math.log(4)) < 1e-3);
  assert.equal(diag.concurrence, 0);
  assert.equal(computeExactPurity(mixedReal, zeroImag), 0.25);
});
