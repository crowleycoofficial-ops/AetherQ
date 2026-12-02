"""
Module de calcul des exposants de Lyapunov par l'algorithme de Rosenstein.
lambda_max > 0 prouve la divergence exponentielle et le chaos déterministe.
"""

from typing import Tuple
import numpy as np
import numpy.typing as npt
from scipy.spatial.distance import cdist


class LyapunovDynamicsAnalyzer:
    """
    Analyseur de divergence des trajectoires dans l'espace des phases
    avec fenêtre temporelle d'exclusion de Theiler.
    """

    def __init__(self, sampling_rate_hz: float = 2000.0, theiler_window: int = 20) -> None:
        self.sampling_rate = sampling_rate_hz
        self.theiler_window = theiler_window

    def estimate_largest_exponent(
        self, phase_space_trajectory: npt.NDArray[np.float64], max_time_steps: int = 40
    ) -> Tuple[float, npt.NDArray[np.float64], bool]:
        """
        Régression linéaire sur la courbe de divergence moyenne :
        <ln d(t)> = lambda_max * t + C
        """
        n_points, _ = phase_space_trajectory.shape
        if n_points < max_time_steps + self.theiler_window + 10:
            raise ValueError("Trajectoire d'espace des phases trop courte pour l'analyse.")

        dist_matrix = cdist(phase_space_trajectory, phase_space_trajectory)

        # Application de la fenêtre de Theiler (|i - j| <= theiler_window)
        for i in range(n_points):
            low = max(0, i - self.theiler_window)
            high = min(n_points, i + self.theiler_window + 1)
            dist_matrix[i, low:high] = np.inf

        nearest_neighbors = np.argmin(dist_matrix, axis=1)

        divergence_curve = np.zeros(max_time_steps)
        valid_counts = np.zeros(max_time_steps)

        for i in range(n_points - max_time_steps):
            j = nearest_neighbors[i]
            if np.isinf(dist_matrix[i, j]) or j >= n_points - max_time_steps:
                continue

            for t in range(max_time_steps):
                d_t = np.linalg.norm(
                    phase_space_trajectory[i + t] - phase_space_trajectory[j + t]
                )
                if d_t > 1e-12:
                    divergence_curve[t] += np.log(d_t)
                    valid_counts[t] += 1

        mask = valid_counts > 0
        divergence_curve[mask] /= valid_counts[mask]

        fit_range = slice(2, min(20, max_time_steps))
        time_axis = np.arange(max_time_steps)[fit_range] / self.sampling_rate
        y_values = divergence_curve[fit_range]

        if len(time_axis) > 2:
            coeffs = np.polyfit(time_axis, y_values, deg=1)
            lambda_max = float(coeffs[0])
        else:
            lambda_max = 0.0

        is_deterministic_chaos = lambda_max > 0.02
        return lambda_max, divergence_curve, is_deterministic_chaos
