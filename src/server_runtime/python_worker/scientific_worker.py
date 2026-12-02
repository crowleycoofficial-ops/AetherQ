#!/usr/bin/env python3
"""
AETHER-Q — Worker Scientifique Python Spécialisé (v2)
Exécuté comme sous-processus isolé par DedicatedComputeQueue (stdin JSON -> stdout JSON).
100% Python 3.11+ stdlib (aucune dépendance externe requise).

Expériences implémentées :
- experiment_a_signatures : Recherche de signatures déterministes (M0 vs M1 vs M2 + surrogates FFT + H1)
- experiment_b_inter_datasets : Comparaison d'invariants inter-datasets multi-acquisitions
- experiment_c_parameter_sweep : Balayage sensibilité/stabilité (fenêtres, dimension m, délai tau)
- blocking_spin_test : Calcul volontairement bloquant pour tester l'interruption SIGKILL par timeout
- health_ping : Vérification rapide de disponibilité du slot worker
"""

from __future__ import annotations

import cmath
import hashlib
import json
import math
import os
import random
import signal
import sys
import struct
import time
from typing import Any, Dict, List, Sequence, Tuple

ALGORITHM_VERSION = "aetherq.sci_worker.v2.2.0"
MAX_SAMPLES = 100000

def checked_series(series, minimum=40):
    if not isinstance(series, list) or not minimum <= len(series) <= MAX_SAMPLES:
        raise ValueError(f"Série explicite de {minimum} à {MAX_SAMPLES} échantillons requise.")
    if any(type(x) not in (int, float) or not math.isfinite(x) or abs(x)>1e100 for x in series):
        raise ValueError("Échantillon non numérique, non fini ou hors plage.")
    return [float(x) for x in series]

def series_sha256(series):
    h=hashlib.sha256(b"aetherq.series.f64be.v1\0")
    for x in series:
        h.update(struct.pack(">d", 0.0 if x == 0 else x))
    return h.hexdigest()

def input_record(series, payload, windows):
    return {"seriesSha256":series_sha256(series), "sampleCount":len(series), "hashEncoding":"aetherq.series.f64be.v1", "analysisWindows":windows, "declaredProvenance":str(payload.get("provenance") or "unknown"), "sourceFileSha256Declared":payload.get("sourceFileSha256"), "provenanceVerified":False}

# Réponse propre à SIGTERM avant éventuel SIGKILL du superviseur Node
signal.signal(signal.SIGTERM, lambda _sig, _frame: sys.exit(143))


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _mean_std(values: Sequence[float]) -> Tuple[float, float]:
    n = len(values)
    if n == 0:
        return 0.0, 0.0
    mu = sum(values) / n
    if n == 1:
        return mu, 0.0
    var = sum((x - mu) ** 2 for x in values) / (n - 1)
    return mu, math.sqrt(max(0.0, var))


def _lag1_acf(series: Sequence[float]) -> float:
    n = len(series)
    if n < 3:
        return 0.0
    mu, std = _mean_std(series)
    if std < 1e-12:
        return 0.0
    cov = sum((series[i] - mu) * (series[i + 1] - mu) for i in range(n - 1)) / (n - 1)
    return _clamp(cov / (std * std), -1.0, 1.0)


def _estimate_ami_tau(series: Sequence[float], max_delay: int = 24, bins: int = 12) -> int:
    n = len(series)
    if n < 30:
        return 2
    lo = min(series)
    hi = max(series)
    span = max(1e-9, hi - lo)
    q = [min(bins - 1, max(0, int(((x - lo) / span) * bins))) for x in series]

    amis: List[float] = []
    limit = min(max_delay, max(4, n // 6))
    for tau in range(1, limit + 1):
        m_len = n - tau
        joint = [[0] * bins for _ in range(bins)]
        px = [0] * bins
        py = [0] * bins
        for i in range(m_len):
            a = q[i]
            b = q[i + tau]
            joint[a][b] += 1
            px[a] += 1
            py[b] += 1
        mi = 0.0
        for a in range(bins):
            if px[a] == 0:
                continue
            for b in range(bins):
                c = joint[a][b]
                if c == 0 or py[b] == 0:
                    continue
                p_ab = c / m_len
                p_a = px[a] / m_len
                p_b = py[b] / m_len
                mi += p_ab * math.log2(p_ab / (p_a * p_b))
        amis.append(mi)

    for i in range(1, len(amis) - 1):
        if amis[i] < amis[i - 1] and amis[i] < amis[i + 1]:
            return i + 1
    if not amis:
        return 2
    best_idx = min(range(len(amis)), key=lambda idx: amis[idx])
    return best_idx + 1


def _takens_embed(series: Sequence[float], tau: int, m: int) -> List[List[float]]:
    n = len(series)
    rows = n - (m - 1) * tau
    if rows < 12:
        raise ValueError(f"Série trop courte ({n}) pour tau={tau}, m={m}.")
    return [[float(series[i + k * tau]) for k in range(m)] for i in range(rows)]


def _euclid_sq(a: Sequence[float], b: Sequence[float]) -> float:
    return sum((x - y) ** 2 for x, y in zip(a, b))


def _estimate_rosenstein_lambda(
    traj: Sequence[Sequence[float]],
    theiler_window: int = 8,
    max_horizon: int = 12,
    dt: float = 1.0,
) -> float:
    n_pts = len(traj)
    if n_pts < max_horizon + theiler_window + 6:
        return 0.0

    # Sous-échantillonnage déterministe si trajectoire très longue pour O(N^2) borné
    stride = max(1, n_pts // 180)
    idx_list = list(range(0, n_pts - max_horizon, stride))
    if len(idx_list) < 10:
        return 0.0

    neighbors: List[Tuple[int, int]] = []
    for i in idx_list:
        best_j = -1
        best_d2 = float("inf")
        for j in range(0, n_pts - max_horizon, stride):
            if abs(i - j) <= theiler_window:
                continue
            d2 = _euclid_sq(traj[i], traj[j])
            if 1e-18 < d2 < best_d2:
                best_d2 = d2
                best_j = j
        if best_j >= 0:
            neighbors.append((i, best_j))

    if len(neighbors) < 5:
        return 0.0

    curve: List[float] = []
    for step in range(1, min(max_horizon, 10) + 1):
        logs: List[float] = []
        for i, j in neighbors:
            d = math.sqrt(_euclid_sq(traj[i + step], traj[j + step]))
            if d > 1e-12:
                logs.append(math.log(d))
        if logs:
            curve.append(sum(logs) / len(logs))

    if len(curve) < 3:
        return 0.0

    # Régression linéaire pente <ln d(t)> vs t
    xs = [k * dt for k in range(1, len(curve) + 1)]
    mx = sum(xs) / len(xs)
    my = sum(curve) / len(curve)
    num = sum((x - mx) * (y - my) for x, y in zip(xs, curve))
    den = sum((x - mx) ** 2 for x in xs)
    if den < 1e-12:
        return 0.0
    return num / den


def _estimate_correlation_d2(traj: Sequence[Sequence[float]]) -> float:
    n_pts = len(traj)
    if n_pts < 20:
        return 1.0
    stride = max(1, n_pts // 120)
    sample = [traj[i] for i in range(0, n_pts, stride)]
    dists: List[float] = []
    for i in range(len(sample)):
        for j in range(i + 1, len(sample)):
            d = math.sqrt(_euclid_sq(sample[i], sample[j]))
            if d > 1e-12:
                dists.append(d)
    if len(dists) < 20:
        return 1.0
    dists.sort()
    r_lo = dists[max(1, int(0.12 * len(dists)))]
    r_hi = dists[min(len(dists) - 1, int(0.45 * len(dists)))]
    if r_hi <= r_lo * 1.1:
        return 1.0

    radii = [r_lo * ((r_hi / r_lo) ** (k / 5.0)) for k in range(6)]
    log_r: List[float] = []
    log_c: List[float] = []
    total_pairs = len(dists)
    for r in radii:
        count = sum(1 for d in dists if d <= r)
        if count > 0:
            log_r.append(math.log(r))
            log_c.append(math.log(count / total_pairs))
    if len(log_r) < 2:
        return 1.0
    mx = sum(log_r) / len(log_r)
    my = sum(log_c) / len(log_c)
    num = sum((x - mx) * (y - my) for x, y in zip(log_r, log_c))
    den = sum((x - mx) ** 2 for x in log_r)
    if den < 1e-12:
        return 1.0
    return _clamp(num / den, 0.2, float(len(traj[0])) + 0.5)


def _fft_surrogate(series: Sequence[float], rng: random.Random) -> List[float]:
    """Génère un surrogate par randomisation de phases FFT (préserve le spectre de puissance linéaire)."""
    n = min(len(series), 256)
    sub = list(series[:n])
    mu = sum(sub) / n
    centered = [x - mu for x in sub]

    # DFT directe sur <= 256 points (rapide et 100% stdlib)
    spec: List[complex] = []
    two_pi_over_n = 2.0 * math.pi / n
    for k in range(n):
        acc = 0j
        for t_idx, val in enumerate(centered):
            angle = -two_pi_over_n * k * t_idx
            acc += val * complex(math.cos(angle), math.sin(angle))
        spec.append(acc)

    # Randomisation symétrique conjuguée des phases (k = 1 .. n//2 - 1)
    randomized = [0j] * n
    randomized[0] = spec[0]
    half = n // 2
    for k in range(1, (n + 1) // 2):
        phase = rng.uniform(0.0, 2.0 * math.pi)
        mag = abs(spec[k])
        val = mag * complex(math.cos(phase), math.sin(phase))
        randomized[k] = val
        randomized[n - k] = val.conjugate()
    if n % 2 == 0:
        randomized[half] = spec[half]

    out: List[float] = []
    for t_idx in range(n):
        acc = 0j
        for k, coeff in enumerate(randomized):
            angle = two_pi_over_n * k * t_idx
            acc += coeff * complex(math.cos(angle), math.sin(angle))
        out.append(mu + (acc.real / n))
    return out


def _analyze_series_core(
    series: Sequence[float],
    m: int = 3,
    tau_mode: str = "ami",
    fixed_tau: int = 4,
    num_surrogates: int = 6,
    seed: int = 42,
) -> Dict[str, Any]:
    clean = checked_series(list(series))
    if len(clean) < 40:
        raise ValueError("Série insuffisante (< 40 échantillons finis).")

    tau = _estimate_ami_tau(clean) if tau_mode == "ami" else max(1, int(fixed_tau))
    max_safe_tau = max(1, (len(clean) - 16) // max(1, m - 1))
    tau = min(tau, max_safe_tau)

    traj = _takens_embed(clean, tau=tau, m=m)
    lambda_obs = _estimate_rosenstein_lambda(traj, theiler_window=max(4, tau))
    d2 = _estimate_correlation_d2(traj)
    acf1 = _lag1_acf(clean)

    # Estimation simple d'indice de mémoire temporelle (rebonds d'autocorrélation multi-retards)
    mu, std = _mean_std(clean)
    var = max(1e-12, std * std)
    acfs: List[float] = []
    max_lag = min(20, len(clean) // 4)
    for lag in range(1, max_lag + 1):
        c = sum((clean[i] - mu) * (clean[i + lag] - mu) for i in range(len(clean) - lag)) / (
            len(clean) - lag
        )
        acfs.append(abs(c / var))
    rebounds = sum(1 for k in range(1, len(acfs)) if acfs[k] > acfs[k - 1] + 0.015)
    memory_index = _clamp((abs(acf1) * 0.65) + (rebounds / max(1, len(acfs))) * 0.6, 0.0, 1.0)

    # Surrogates FFT linéaires
    rng = random.Random(seed)
    surr_lambdas: List[float] = []
    for _ in range(max(3, num_surrogates)):
        surr_series = _fft_surrogate(clean, rng)
        surr_tau = _estimate_ami_tau(surr_series) if tau_mode == "ami" else max(1,int(fixed_tau))
        surr_tau = min(surr_tau, max(1, (len(surr_series) - 16) // max(1, m - 1)))
        surr_traj = _takens_embed(surr_series, tau=surr_tau, m=m)
        surr_lambdas.append(_estimate_rosenstein_lambda(surr_traj, theiler_window=max(4, surr_tau)))

    surr_mean, surr_std = _mean_std(surr_lambdas)
    z_score = (lambda_obs - surr_mean) / max(1e-4, surr_std)
    # Exploratory score, not a calibrated significance claim. Rank p is one-sided.
    rank_p = (1 + sum(x >= lambda_obs for x in surr_lambdas)) / (1 + len(surr_lambdas))
    screening_flag = z_score > 2.0 and lambda_obs > 0.001
    rejects_h0 = len(surr_lambdas) >= 19 and rank_p <= 0.05 and screening_flag

    # Arbitrage concurrent M0 / M1 / M2
    score_m0 = max(5.0, 75.0 * (1.0 - abs(acf1)) * (1.0 - min(1.0, abs(z_score) / 3.0)))
    score_m1 = max(5.0, 80.0 * memory_index * (0.45 if rejects_h0 else 1.0))
    score_m2 = max(
        5.0,
        (45.0 if rejects_h0 else 12.0)
        + _clamp(z_score * 8.0, 0.0, 35.0)
        + _clamp(lambda_obs * 120.0, 0.0, 20.0),
    )

    if score_m2 >= score_m1 and score_m2 >= score_m0 and rejects_h0:
        winning = "M2_DETERMINISTIC_NONLINEAR"
    elif score_m1 >= score_m0:
        winning = "M1_NON_MARKOVIAN_LINEAR"
    else:
        winning = "M0_MARKOVIAN"

    return {
        "sampleCount": len(clean),
        "tau": tau,
        "embeddingDimM": m,
        "lambdaMax": round(lambda_obs, 5),
        "d2": round(d2, 4),
        "acf1": round(acf1, 4),
        "memoryIndex": round(memory_index, 4),
        "surrogateMeanLambda": round(surr_mean, 5),
        "surrogateStdLambda": round(surr_std, 5),
        "surrogateZScore": round(z_score, 3),
        "rejectsLinearH0": bool(rejects_h0),
        "surrogateRankP": rank_p,
        "surrogateCount": len(surr_lambdas),
        "exploratoryScreeningFlag": screening_flag,
        "lambdaUnit": "per_sample",
        "modelSelectionScope": "heuristic_screening_not_physical_identification",
        "winningModel": winning,
        "competingScores": {
            "M0_MARKOVIAN": round(score_m0, 2),
            "M1_NON_MARKOVIAN_LINEAR": round(score_m1, 2),
            "M2_DETERMINISTIC_NONLINEAR": round(score_m2, 2),
        },
    }


def _generate_control_series(kind: str, n: int = 240, seed: int = 101) -> List[float]:
    rng = random.Random(seed)
    if kind == "markov_noise":
        return [rng.gauss(0.0, 1.0) for _ in range(n)]
    if kind == "ar2_colored":
        x1, x2 = 0.0, 0.0
        out: List[float] = []
        for _ in range(n):
            xt = 0.72 * x1 - 0.18 * x2 + rng.gauss(0.0, 0.35)
            out.append(xt)
            x2, x1 = x1, xt
        return out
    # Rössler RK4 déterministe + faible bruit
    rx, ry, rz = 0.5, 0.1, 0.1
    dt = 0.06
    for _ in range(250):
        dx = -ry - rz
        dy = rx + 0.2 * ry
        dz = 0.2 + rz * (rx - 5.7)
        rx += dt * dx
        ry += dt * dy
        rz += dt * dz
    out = []
    for _ in range(n):
        dx = -ry - rz
        dy = rx + 0.2 * ry
        dz = 0.2 + rz * (rx - 5.7)
        rx += dt * dx
        ry += dt * dy
        rz += dt * dz
        out.append((rx / 8.0) + rng.gauss(0.0, 0.08))
    return out


def run_experiment_a(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Expérience A : Recherche de signatures déterministes face aux surrogates et contrôles M0/M1."""
    series = checked_series(payload.get("series"), 120)
    title = str(payload.get("title") or "Série IQ / Observable Active")

    # Analyse complète + vérification par moitiés (contrôle de stationnarité)
    window=series[:240]
    full = _analyze_series_core(window, m=3, tau_mode="ami", num_surrogates=19, seed=42)
    half_len=len(window)//2
    first_half = _analyze_series_core(window[:half_len], m=3, tau_mode="ami", num_surrogates=5, seed=43)
    second_half = _analyze_series_core(window[half_len:], m=3, tau_mode="ami", num_surrogates=5, seed=44)

    # Contrôle négatif synthétique M0 (bruit blanc) pour calibrer le taux de faux positifs
    control_m0 = _analyze_series_core(
        _generate_control_series("markov_noise", n=200, seed=99),
        m=3,
        tau_mode="ami",
        num_surrogates=19,
        seed=45,
    )

    consistent_halves = first_half["winningModel"] == second_half["winningModel"]
    signature_detected = bool(full["rejectsLinearH0"] and not control_m0["rejectsLinearH0"])

    return {
        "experiment": "EXP_A_DETERMINISTIC_SIGNATURES",
        "algorithmVersion": ALGORITHM_VERSION,
        "title": title,
        "signatureDetected": signature_detected,
        "inputEvidence":input_record(series,payload,[[0,len(window)],[0,half_len],[half_len,len(window)]]),
        "stationarityConsistent": consistent_halves,
        "fullAnalysis": full,
        "splitValidation": {
            "firstHalfModel": first_half["winningModel"],
            "firstHalfZ": first_half["surrogateZScore"],
            "secondHalfModel": second_half["winningModel"],
            "secondHalfZ": second_half["surrogateZScore"],
        },
        "negativeControlM0": {
            "winningModel": control_m0["winningModel"],
            "surrogateZScore": control_m0["surrogateZScore"],
            "falsePositiveTriggered": control_m0["rejectsLinearH0"],
        },
        "epistemicCaution": (
            "Test de rang unilatéral sur 19 surrogates FFT, conditionnel à leur échangeabilité ; "
            "les scores M0/M1/M2 et la stationnarité par moitiés restent heuristiques. "
            "Aucune identification de mécanisme quantique ni validation de provenance."
        ),
    }


def run_experiment_b(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Expérience B : Comparaison inter-datasets pour rechercher des invariants communs."""
    raw_datasets = payload.get("datasets")
    if not isinstance(raw_datasets,list) or not 1<=len(raw_datasets)<=4:
        raise ValueError("1 à 4 séries explicites requises.")
    datasets=[]
    for ds in raw_datasets:
        if not isinstance(ds,dict):raise ValueError("Dataset invalide.")
        datasets.append({**ds,"series":checked_series(ds.get("series"))})
    controls=payload.get("includeSyntheticControls") is True
    if controls:
        if len(datasets)>2:raise ValueError("Deux séries maximum en mode contrôles.")
        for title,kind,seed in [("Contrôle synthétique M1","ar2_colored",301),("Contrôle synthétique M0","markov_noise",302)]:
            datasets.append({"title":title,"provenance":"synthetic_control","series":_generate_control_series(kind,n=220,seed=seed)})
    elif len(datasets)<2:
        raise ValueError("Deux séries ou mode contrôles synthétiques explicite requis.")

    profiles: List[Dict[str, Any]] = []
    for idx, ds in enumerate(datasets[:4]):
        res = _analyze_series_core(
            ds["series"][:220], m=3, tau_mode="ami", num_surrogates=5, seed=100 + idx
        )
        profiles.append(
            {
                "title": str(ds.get("title") or f"Dataset #{idx + 1}"),
                "provenance": str(ds.get("provenance") or "unknown"),
                "sha256": series_sha256(ds["series"]),
                "inputEvidence":input_record(ds["series"],ds,[[0,min(220,len(ds["series"]))]]),
                "winningModel": res["winningModel"],
                "lambdaMax": res["lambdaMax"],
                "d2": res["d2"],
                "memoryIndex": res["memoryIndex"],
                "surrogateZScore": res["surrogateZScore"],
            }
        )

    lambdas = [p["lambdaMax"] for p in profiles]
    d2s = [p["d2"] for p in profiles]
    mems = [p["memoryIndex"] for p in profiles]
    _, std_lambda = _mean_std(lambdas)
    _, std_d2 = _mean_std(d2s)
    _, std_mem = _mean_std(mems)

    models_seen = sorted({p["winningModel"] for p in profiles})
    shared_invariant = std_d2 < 0.35 and len(models_seen) == 1

    return {
        "experiment": "EXP_B_INTER_DATASET",
        "algorithmVersion": ALGORITHM_VERSION,
        "datasetsCompared": len(profiles),
        "profiles": profiles,
        "invariantSpread": {
            "lambdaStd": round(std_lambda, 5),
            "d2Std": round(std_d2, 4),
            "memoryIndexStd": round(std_mem, 4),
            "distinctWinningModels": models_seen,
        },
        "sharedInvariantDetected": shared_invariant and not controls,
        "comparisonScope":"explicit_synthetic_controls" if controls else "declared_inputs_only",
        "heuristicSimilarity":shared_invariant,
        "epistemicCaution": (
            "La proximité d'invariants géométriques (D2, λ_max) entre deux acquisitions de provenance différente "
            "n'établit pas une origine physique commune sans appariement des conditions instrumentales."
        ),
    }


def run_experiment_c(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Expérience C : Balayage paramétrique (fenêtres, dimension m, délai tau) et stabilité."""
    series = checked_series(payload.get("series"), 80)
    title = str(payload.get("title") or "Observable Active")

    n_avail = len(series)
    windows = [w for w in (120, 180, min(240, n_avail)) if w <= n_avail]
    if not windows:
        windows = [n_avail]
    # Déduplique en gardant l'ordre
    windows = list(dict.fromkeys(windows))

    dims = [2, 3, 4]
    tau_configs = [("ami", 0), ("fixed_3", 3), ("fixed_6", 6)]

    grid: List[Dict[str, Any]] = []
    for w in windows:
        sub = series[:w]
        for m in dims:
            for label, fixed_tau in tau_configs:
                tau_mode = "ami" if label == "ami" else "fixed"
                try:
                    res = _analyze_series_core(
                        sub,
                        m=m,
                        tau_mode=tau_mode,
                        fixed_tau=fixed_tau,
                        num_surrogates=4,
                        seed=200 + w + m,
                    )
                    grid.append(
                        {
                            "windowSize": w,
                            "embeddingDimM": m,
                            "tauMethod": label,
                            "tauUsed": res["tau"],
                            "lambdaMax": res["lambdaMax"],
                            "d2": res["d2"],
                            "surrogateZScore": res["surrogateZScore"],
                            "winningModel": res["winningModel"],
                        }
                    )
                except ValueError:
                    continue

    model_counts: Dict[str, int] = {}
    for row in grid:
        wm = row["winningModel"]
        model_counts[wm] = model_counts.get(wm, 0) + 1
    if not grid:raise ValueError("Aucune configuration analysable.")
    dominant_model = max(model_counts.items(), key=lambda kv: kv[1])[0]
    stability_ratio = (model_counts.get(dominant_model, 0) / len(grid)) if grid else 0.0
    _, lambda_std = _mean_std([r["lambdaMax"] for r in grid])
    _, d2_std = _mean_std([r["d2"] for r in grid])

    return {
        "experiment": "EXP_C_PARAMETER_SWEEP",
        "algorithmVersion": ALGORITHM_VERSION,
        "title": title,
        "configurationsTested": len(grid),
        "dominantModel": dominant_model,
        "modelStabilityRatio": round(stability_ratio, 4),
        "lambdaSensitivityStd": round(lambda_std, 5),
        "d2SensitivityStd": round(d2_std, 4),
        "gridResults": grid,
        "inputEvidence":input_record(series,payload,[[0,w] for w in windows]),
        "configurationsPlanned":len(windows)*len(dims)*len(tau_configs),
        "epistemicCaution": (
            "La sensibilité des invariants à (fenêtre, m, tau) vérifie si un verdict résiste aux choix "
            "de reconstruction ; un verdict instable doit être considéré comme non concluant."
        ),
    }


def main() -> None:
    raw = sys.stdin.read().strip()
    req = json.loads(raw) if raw else {}
    command = req.get("command", "health_ping")
    payload = req.get("payload") or {}

    if command == "health_ping":
        out = {
            "ok": True,
            "pid": os.getpid(),
            "pythonVersion": sys.version.split()[0],
            "algorithmVersion": ALGORITHM_VERSION,
        }
    elif command == "blocking_spin_test":
        # Boucle CPU bloquante volontaire pour tester la libération réelle par SIGKILL
        duration_s = float(payload.get("durationSeconds", 15.0))
        deadline = time.monotonic() + duration_s
        acc = 1
        while time.monotonic() < deadline:
            acc = (acc * 1664525 + 1013904223) & 0xFFFFFFFF
        out = {"ok": True, "pid": os.getpid(), "completedSpin": acc}
    elif command == "experiment_a_signatures":
        out = run_experiment_a(payload)
    elif command == "experiment_b_inter_datasets":
        out = run_experiment_b(payload)
    elif command == "experiment_c_parameter_sweep":
        out = run_experiment_c(payload)
    else:
        raise ValueError(f"Commande worker Python inconnue : {command}")

    sys.stdout.write(json.dumps(out,allow_nan=False))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
