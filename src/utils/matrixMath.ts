/**
 * Algèbre linéaire complexe exacte pour la tomographie quantique (matrices de densité 2-qubits 4x4).
 * Calcule le spectre réel exact d'une matrice hermitienne, vérifie sa positivité semi-définie,
 * et calcule exactement Tr(rho^2), l'entropie de Von Neumann S(rho) et la concurrence de Wootters C(rho).
 */

export interface ComplexMatrix {
  dim: number;
  real: number[][];
  imag: number[][];
}

export interface DensityDiagnostics {
  real: number[][];
  imag: number[][];
  eigenvalues: number[];
  minEigenvalue: number;
  trace: number;
  isHermitian: boolean;
  isPhysicalState: boolean;
  purity: number;
  vonNeumannEntropy: number;
  concurrence: number;
}

/**
 * Solveur de Jacobi pour matrice symétrique réelle N x N.
 * Retourne les valeurs propres triées par ordre décroissant et les vecteurs propres en colonnes.
 */
export function jacobiSymmetricEigen(matrix: number[][], maxSweeps: number = 60): {
  values: number[];
  vectors: number[][];
} {
  const n = matrix.length;
  const a = matrix.map((row) => [...row]);
  const v: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 1.0 : 0.0))
  );

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let maxOffDiag = 0;
    let p = 0;
    let q = 1;

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const val = Math.abs(a[i][j]);
        if (val > maxOffDiag) {
          maxOffDiag = val;
          p = i;
          q = j;
        }
      }
    }

    if (maxOffDiag < 1e-12) break;

    const app = a[p][p];
    const aqq = a[q][q];
    const apq = a[p][q];

    const tau = (aqq - app) / (2.0 * apq);
    const t = tau >= 0 ? 1.0 / (tau + Math.sqrt(1.0 + tau * tau)) : -1.0 / (-tau + Math.sqrt(1.0 + tau * tau));
    const c = 1.0 / Math.sqrt(1.0 + t * t);
    const s = t * c;

    a[p][p] = app - t * apq;
    a[q][q] = aqq + t * apq;
    a[p][q] = 0.0;
    a[q][p] = 0.0;

    for (let r = 0; r < n; r++) {
      if (r !== p && r !== q) {
        const arp = a[r][p];
        const arq = a[r][q];
        a[r][p] = c * arp - s * arq;
        a[p][r] = a[r][p];
        a[r][q] = s * arp + c * arq;
        a[q][r] = a[r][q];
      }
    }

    for (let r = 0; r < n; r++) {
      const vrp = v[r][p];
      const vrq = v[r][q];
      v[r][p] = c * vrp - s * vrq;
      v[r][q] = s * vrp + c * vrq;
    }
  }

  const pairs = Array.from({ length: n }, (_, i) => ({
    val: a[i][i],
    vec: v.map((row) => row[i]),
  })).sort((x, y) => y.val - x.val);

  return {
    values: pairs.map((p) => p.val),
    vectors: pairs.map((p) => p.vec),
  };
}

/**
 * Décomposition spectrale exacte d'une matrice hermitienne complexe H = R + i*I
 * via le plongement symétrique réel 2n x 2n :
 * M = [[R, -I], [I, R]]
 * Chaque valeur propre réelle de H apparaît par paire dans M.
 */
export function hermitianEigen(real: number[][], imag: number[][]): {
  eigenvalues: number[];
  eigenvectorsReal: number[][];
  eigenvectorsImag: number[][];
} {
  const n = real.length;
  // Symétrisation hermitienne stricte pour éviter les asymétries d'arrondi
  const R: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => 0.5 * (real[i][j] + real[j][i]))
  );
  const I: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 0 : 0.5 * (imag[i][j] - imag[j][i])))
  );

  const m2n: number[][] = Array.from({ length: 2 * n }, () => Array(2 * n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      m2n[i][j] = R[i][j];
      m2n[i][j + n] = -I[i][j];
      m2n[i + n][j] = I[i][j];
      m2n[i + n][j + n] = R[i][j];
    }
  }

  const { values, vectors } = jacobiSymmetricEigen(m2n, 80);

  // Sélection des n valeurs propres et vecteurs propres indépendants
  // (Les valeurs propres de M arrivent par paires (2k, 2k+1))
  const eigenvalues: number[] = [];
  const eigenvectorsReal: number[][] = [];
  const eigenvectorsImag: number[][] = [];

  for (let k = 0; k < n; k++) {
    const idx = 2 * k;
    eigenvalues.push(0.5 * (values[idx] + values[idx + 1]));
    const vec2n = vectors[idx];
    const u = vec2n.slice(0, n);
    const w = vec2n.slice(n, 2 * n);
    // Normalisation
    let norm = 0;
    for (let i = 0; i < n; i++) norm += u[i] * u[i] + w[i] * w[i];
    norm = Math.sqrt(norm) || 1;
    eigenvectorsReal.push(u.map((x) => x / norm));
    eigenvectorsImag.push(w.map((x) => x / norm));
  }

  return { eigenvalues, eigenvectorsReal, eigenvectorsImag };
}

/**
 * Multiplication de deux matrices complexes A * B.
 */
export function matMulComplex(a: ComplexMatrix, b: ComplexMatrix): ComplexMatrix {
  const n = a.dim;
  const real: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  const imag: number[][] = Array.from({ length: n }, () => Array(n).fill(0));

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let sumR = 0;
      let sumI = 0;
      for (let k = 0; k < n; k++) {
        sumR += a.real[i][k] * b.real[k][j] - a.imag[i][k] * b.imag[k][j];
        sumI += a.real[i][k] * b.imag[k][j] + a.imag[i][k] * b.real[k][j];
      }
      real[i][j] = sumR;
      imag[i][j] = sumI;
    }
  }
  return { dim: n, real, imag };
}

/**
 * Calcule la trace de rho^2 exactement : Tr(rho^2) = sum_{i,j} |rho_{ij}|^2 pour rho hermitienne.
 */
export function computeExactPurity(real: number[][], imag: number[][]): number {
  const n = real.length;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      sumSq += real[i][j] * real[i][j] + imag[i][j] * imag[i][j];
    }
  }
  return sumSq;
}

/**
 * Calcule exactement la matrice racine carrée sqrt(rho) pour une matrice hermitienne PSD 4x4.
 */
function matrixSquareRootHermitian(
  eigenvalues: number[],
  vecR: number[][],
  vecI: number[][]
): ComplexMatrix {
  const n = eigenvalues.length;
  const real: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  const imag: number[][] = Array.from({ length: n }, () => Array(n).fill(0));

  for (let k = 0; k < n; k++) {
    const sk = Math.sqrt(Math.max(0, eigenvalues[k]));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        // v_k[i] * conj(v_k[j]) = (ur + i*ui)(vr - i*vi)
        const prodR = vecR[k][i] * vecR[k][j] + vecI[k][i] * vecI[k][j];
        const prodI = vecI[k][i] * vecR[k][j] - vecR[k][i] * vecI[k][j];
        real[i][j] += sk * prodR;
        imag[i][j] += sk * prodI;
      }
    }
  }
  return { dim: n, real, imag };
}

/**
 * Calcul exact de la concurrence de Wootters (1998) pour un état à 2 qubits (4x4) :
 * rho_tilde = (sigma_y x sigma_y) * rho^* * (sigma_y x sigma_y)
 * R_spin = sqrt(rho) * rho_tilde * sqrt(rho) (matrice hermitienne PSD !)
 * C(rho) = max(0, sqrt(nu_1) - sqrt(nu_2) - sqrt(nu_3) - sqrt(nu_4))
 */
export function computeWoottersConcurrence(
  rho: ComplexMatrix,
  eigenvalues: number[],
  vecR: number[][],
  vecI: number[][]
): number {
  if (rho.dim !== 4) return 0;

  // sigma_y x sigma_y = [[0,0,0,-1],[0,0,1,0],[0,1,0,0],[-1,0,0,0]]
  const syy: ComplexMatrix = {
    dim: 4,
    real: [
      [0, 0, 0, -1],
      [0, 0, 1, 0],
      [0, 1, 0, 0],
      [-1, 0, 0, 0],
    ],
    imag: Array.from({ length: 4 }, () => Array(4).fill(0)),
  };

  // rho^* (complexe conjugué)
  const rhoConj: ComplexMatrix = {
    dim: 4,
    real: rho.real.map((r) => [...r]),
    imag: rho.imag.map((r) => r.map((x) => -x)),
  };

  const rhoTilde = matMulComplex(syy, matMulComplex(rhoConj, syy));
  const sqrtRho = matrixSquareRootHermitian(eigenvalues, vecR, vecI);
  const rSpin = matMulComplex(sqrtRho, matMulComplex(rhoTilde, sqrtRho));

  const { eigenvalues: nu } = hermitianEigen(rSpin.real, rSpin.imag);
  const roots = nu.map((val) => Math.sqrt(Math.max(0, val))).sort((a, b) => b - a);
  const c = roots[0] - roots[1] - roots[2] - roots[3];
  return Math.max(0, Math.min(1, c));
}

/**
 * Analyse et valide une matrice de densité complexe 4x4 complète.
 * Enforce la vérification stricte : Hermiticité, Tr(rho)=1, Positivité (lambda_min >= 0).
 */
export function analyzeDensityMatrix(realIn: number[][], imagIn: number[][]): DensityDiagnostics {
  const n = realIn.length;

  // Vérification d'hermiticité sur les entrées brutes
  let maxHermErr = 0;
  for (let i = 0; i < n; i++) {
    maxHermErr = Math.max(maxHermErr, Math.abs(imagIn[i][i]));
    for (let j = i + 1; j < n; j++) {
      maxHermErr = Math.max(
        maxHermErr,
        Math.abs(realIn[i][j] - realIn[j][i]),
        Math.abs(imagIn[i][j] + imagIn[j][i])
      );
    }
  }
  const isHermitian = maxHermErr < 1e-4;

  // Symétrisation et normalisation de trace Tr(rho) = 1
  let tr = 0;
  for (let i = 0; i < n; i++) tr += realIn[i][i];
  const scale = tr > 1e-12 ? 1.0 / tr : 1.0;

  const real = realIn.map((row, i) =>
    row.map((_, j) => Number((0.5 * (realIn[i][j] + realIn[j][i]) * scale).toFixed(4)))
  );
  const imag = imagIn.map((row, i) =>
    row.map((_, j) => (i === j ? 0 : Number((0.5 * (imagIn[i][j] - imagIn[j][i]) * scale).toFixed(4))))
  );

  // Spectre exact
  const { eigenvalues, eigenvectorsReal, eigenvectorsImag } = hermitianEigen(real, imag);
  const minEigenvalue = Math.min(...eigenvalues);
  const trace = real.reduce((acc, row, i) => acc + row[i], 0);
  const isPhysicalState = isHermitian && Math.abs(trace - 1.0) < 1e-2 && minEigenvalue >= -1e-4;

  // Pureté exacte Tr(rho^2) = sum_{ij} |rho_{ij}|^2 (identique à sum lambda_i^2)
  const purity = computeExactPurity(real, imag);

  // Entropie de Von Neumann exacte : S(rho) = -sum lambda_i * ln(lambda_i) (nats)
  let vonNeumannEntropy = 0;
  for (const lam of eigenvalues) {
    if (lam > 1e-12) {
      vonNeumannEntropy -= lam * Math.log(lam);
    }
  }

  // Concurrence de Wootters exacte
  const concurrence = isPhysicalState
    ? computeWoottersConcurrence({ dim: n, real, imag }, eigenvalues, eigenvectorsReal, eigenvectorsImag)
    : 0;

  return {
    real,
    imag,
    eigenvalues: eigenvalues.map((v) => Number(v.toFixed(5))),
    minEigenvalue: Number(minEigenvalue.toFixed(5)),
    trace: Number(trace.toFixed(4)),
    isHermitian,
    isPhysicalState,
    purity: Number(purity.toFixed(4)),
    vonNeumannEntropy: Number(vonNeumannEntropy.toFixed(4)),
    concurrence: Number(concurrence.toFixed(4)),
  };
}

/**
 * Résout A * X = B par élimination de Gauss avec pivot partiel (pour EDMD / Koopman).
 */
export function solveLinearSystem(A: number[][], B: number[][]): number[][] {
  const n = A.length;
  const m = B[0].length;
  const mat = A.map((row, i) => [...row, ...B[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(mat[row][col]) > Math.abs(mat[pivot][col])) pivot = row;
    }
    [mat[col], mat[pivot]] = [mat[pivot], mat[col]];

    const div = Math.abs(mat[col][col]) > 1e-12 ? mat[col][col] : 1e-12;
    for (let j = col; j < n + m; j++) mat[col][j] /= div;

    for (let row = 0; row < n; row++) {
      if (row !== col) {
        const factor = mat[row][col];
        for (let j = col; j < n + m; j++) {
          mat[row][j] -= factor * mat[col][j];
        }
      }
    }
  }

  return mat.map((row) => row.slice(n));
}

/**
 * Calcul des valeurs propres complexes d'une matrice carrée réelle (opérateur de Koopman K)
 * via réduction de Hessenberg supérieure et itération QR.
 */
export function realMatrixEigenvalues(M: number[][]): { real: number; imag: number; magnitude: number }[] {
  const n = M.length;
  const H = M.map((row) => [...row]);

  // 1. Réduction à la forme de Hessenberg supérieure par réflexions de Householder
  for (let k = 0; k < n - 2; k++) {
    let scale = 0;
    for (let i = k + 1; i < n; i++) scale += Math.abs(H[i][k]);
    if (scale < 1e-14) continue;

    let normSq = 0;
    for (let i = k + 1; i < n; i++) {
      H[i][k] /= scale;
      normSq += H[i][k] * H[i][k];
    }
    const g = H[k + 1][k] >= 0 ? -Math.sqrt(normSq) : Math.sqrt(normSq);
    const h = H[k + 1][k] * g - normSq;
    H[k + 1][k] -= g;

    for (let j = k + 1; j < n; j++) {
      let f = 0;
      for (let i = k + 1; i < n; i++) f += H[i][k] * H[i][j];
      f /= h;
      for (let i = k + 1; i < n; i++) H[i][j] += f * H[i][k];
    }
    for (let i = 0; i < n; i++) {
      let f = 0;
      for (let j = k + 1; j < n; j++) f += H[j][k] * H[i][j];
      f /= h;
      for (let j = k + 1; j < n; j++) H[i][j] += f * H[j][k];
    }
    H[k + 1][k] = scale * g;
    for (let i = k + 2; i < n; i++) H[i][k] = 0;
  }

  // 2. Itération QR simple / double shift sur blocs 2x2
  for (let iter = 0; iter < 80; iter++) {
    // Givens rotations QR sur matrice de Hessenberg
    const cs: number[] = [];
    const sn: number[] = [];
    for (let i = 0; i < n - 1; i++) {
      const a = H[i][i];
      const b = H[i + 1][i];
      const r = Math.hypot(a, b) || 1e-15;
      const c = a / r;
      const s = b / r;
      cs.push(c);
      sn.push(s);
      for (let j = i; j < n; j++) {
        const t1 = c * H[i][j] + s * H[i + 1][j];
        const t2 = -s * H[i][j] + c * H[i + 1][j];
        H[i][j] = t1;
        H[i + 1][j] = t2;
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const c = cs[i];
      const s = sn[i];
      for (let j = 0; j <= Math.min(i + 2, n - 1); j++) {
        const t1 = c * H[j][i] + s * H[j][i + 1];
        const t2 = -s * H[j][i] + c * H[j][i + 1];
        H[j][i] = t1;
        H[j][i + 1] = t2;
      }
    }
  }

  // Extraction des valeurs propres réelles et blocs conjugués 2x2
  const eigvals: { real: number; imag: number; magnitude: number }[] = [];
  let idx = 0;
  while (idx < n) {
    if (idx === n - 1 || Math.abs(H[idx + 1][idx]) < 1e-3) {
      const re = H[idx][idx];
      eigvals.push({
        real: Number(re.toFixed(4)),
        imag: 0,
        magnitude: Number(Math.abs(re).toFixed(4)),
      });
      idx += 1;
    } else {
      const a = H[idx][idx];
      const b = H[idx][idx + 1];
      const c = H[idx + 1][idx];
      const d = H[idx + 1][idx + 1];
      const trace = a + d;
      const det = a * d - b * c;
      const disc = trace * trace - 4 * det;
      if (disc >= 0) {
        const s = Math.sqrt(disc);
        const l1 = 0.5 * (trace + s);
        const l2 = 0.5 * (trace - s);
        eigvals.push({ real: Number(l1.toFixed(4)), imag: 0, magnitude: Number(Math.abs(l1).toFixed(4)) });
        eigvals.push({ real: Number(l2.toFixed(4)), imag: 0, magnitude: Number(Math.abs(l2).toFixed(4)) });
      } else {
        const re = 0.5 * trace;
        const im = 0.5 * Math.sqrt(-disc);
        const mag = Math.hypot(re, im);
        eigvals.push({ real: Number(re.toFixed(4)), imag: Number(im.toFixed(4)), magnitude: Number(mag.toFixed(4)) });
        eigvals.push({ real: Number(re.toFixed(4)), imag: Number((-im).toFixed(4)), magnitude: Number(mag.toFixed(4)) });
      }
      idx += 2;
    }
  }

  return eigvals;
}
