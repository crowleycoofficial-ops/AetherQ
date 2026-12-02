"""
Module de reconstruction de l'espace des phases (Théorème de Takens, 1981).
Détermine le délai optimal par information mutuelle et la dimension minimale par FNN.
"""

from typing import Optional
import numpy as np
import numpy.typing as npt
from scipy.spatial.distance import cdist


class TakensPhaseSpaceReconstructor:
    """
    Implémente le déploiement de l'espace des phases multidimensionnel :
    v(t) = [x(t), x(t + tau), x(t + 2*tau), ..., x(t + (m-1)*tau)]
    """

    def __init__(
        self, time_delay_tau: Optional[int] = None, embedding_dim_m: Optional[int] = None
    ) -> None:
        self.tau = time_delay_tau
        self.m = embedding_dim_m

    def compute_average_mutual_information(
        self, series: npt.NDArray[np.float64], max_delay: int = 40, bins: int = 32
    ) -> int:
        """
        Calcule le premier minimum local de l'information mutuelle (Fraser & Swinney).
        Identifie le délai tau qui garantit l'indépendance statistique des coordonnées.
        """
        ami_values = []
        for d in range(1, max_delay):
            x1 = series[:-d]
            x2 = series[d:]
            hist_2d, _, _ = np.histogram2d(x1, x2, bins=bins, density=True)
            hist_2d += 1e-12  # Évite log(0)
            p_x1 = np.sum(hist_2d, axis=1)
            p_x2 = np.sum(hist_2d, axis=0)

            p_outer = np.outer(p_x1, p_x2)
            ami = np.sum(hist_2d * np.log2(hist_2d / p_outer))
            ami_values.append(ami)

        # Détection du premier minimum local
        for i in range(1, len(ami_values) - 1):
            if ami_values[i] < ami_values[i - 1] and ami_values[i] < ami_values[i + 1]:
                self.tau = i + 1
                return self.tau

        self.tau = int(np.argmin(ami_values) + 1)
        return self.tau

    def compute_false_nearest_neighbors(
        self,
        series: npt.NDArray[np.float64],
        tau: int,
        max_dim: int = 8,
        r_threshold: float = 15.0,
    ) -> int:
        """
        Méthode des Faux Voisins les Plus Proches (Kennel et al., 1992).
        Trouve la dimension minimale m où les trajectoires cessent de s'auto-intersecter.
        """
        n = len(series)
        for m in range(1, max_dim + 1):
            limit = n - m * tau
            if limit <= 0:
                break
            y_m = np.column_stack([series[i : i + limit] for i in range(0, m * tau, tau)])
            distances = cdist(y_m, y_m)
            np.fill_diagonal(distances, np.inf)
            nearest_indices = np.argmin(distances, axis=1)
            d_m = np.min(distances, axis=1)

            limit_next = n - (m + 1) * tau
            if limit_next <= 0:
                break
            comp_idx = np.arange(limit_next)
            neighbor_comp = nearest_indices[comp_idx]

            diff_next = np.abs(series[comp_idx + m * tau] - series[neighbor_comp + m * tau])
            ratio = diff_next / (d_m[comp_idx] + 1e-9)
            fnn_fraction = float(np.mean(ratio > r_threshold))

            if fnn_fraction < 0.05:  # Moins de 5% de faux voisins
                self.m = m
                return m

        self.m = 3
        return self.m

    def embed(
        self,
        series: npt.NDArray[np.float64],
        tau: Optional[int] = None,
        m: Optional[int] = None,
    ) -> npt.NDArray[np.float64]:
        """Génère la matrice trajectoire dépliée (N - (m-1)*tau, m)."""
        tau_val = tau or self.tau or 4
        m_val = m or self.m or 3
        n = len(series)
        rows = n - (m_val - 1) * tau_val
        if rows <= 0:
            raise ValueError("Série temporelle trop courte pour les paramètres de plongement.")

        trajectory = np.empty((rows, m_val), dtype=np.float64)
        for col in range(m_val):
            trajectory[:, col] = series[col * tau_val : col * tau_val + rows]
        return trajectory
