"""
Module AETHER-Q v3 : Analyseur Koopman & Modélisation Non-Markovienne par CDE.
Implémente la linéarisation spectrale des dynamiques non linéaires et le suivi de mémoire de bain.
"""
from typing import Dict, Tuple, Optional
import numpy as np
import numpy.typing as npt
import torch
import torch.nn as nn


class KoopmanSpectralAnalyzer(nn.Module):
    """
    Réseau de Koopman profond pour l'identification des modes spectraux globaux
    du substrat quantique, s'affranchissant des limites du plongement de Takens.
    """

    def __init__(self, state_dim: int = 3, observable_dim: int = 16) -> None:
        super().__init__()
        self.state_dim = state_dim
        self.observable_dim = observable_dim

        # Encodeur lifting non linéaire vers l'espace des observables de Koopman (g)
        self.encoder = nn.Sequential(
            nn.Linear(state_dim, 32),
            nn.SiLU(),
            nn.Linear(32, observable_dim)
        )

        # Matrice de transition linéaire K dans l'espace observable (g_{t+1} = K * g_t)
        self.K_operator = nn.Parameter(torch.randn(observable_dim, observable_dim) * 0.01)

        # Décodeur pour retour dans l'espace physique
        self.decoder = nn.Sequential(
            nn.Linear(observable_dim, 32),
            nn.SiLU(),
            nn.Linear(32, state_dim)
        )

    def forward(self, x: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        g = self.encoder(x)
        # Propagation linéaire dans l'espace de Koopman
        g_next_pred = torch.matmul(g, self.K_operator)
        x_next_pred = self.decoder(g_next_pred)
        return x_next_pred, g

    def compute_spectral_decomposition(self) -> npt.NDArray[np.complex128]:
        """Calcule les valeurs propres de l'opérateur K (spectre de Koopman)."""
        with torch.no_grad():
            k_matrix = self.K_operator.detach().cpu().numpy()
            eigenvalues, _ = np.linalg.eig(k_matrix)
        return eigenvalues


class NonMarkovianMemoryTracker:
    """
    Évalue l'indice de non-markovianité (mesure de la mémoire du bain)
    via l'analyse de la divergence des flux d'information bidirectionnels.
    """

    def __init__(self, history_window: int = 50) -> None:
        self.history_window = history_window

    def evaluate_blip_backaction(self, iq_stream: npt.NDArray[np.float64]) -> Dict[str, float]:
        """
        Calcule le taux de retour d'information (information backflow) caractéristique
        des canaux non-markoviens par la violation de la décroissance monotone de la trace.
        """
        if len(iq_stream) < self.history_window * 2:
            return {"memory_index": 0.0, "is_non_markovian": False, "peak_backflow_magnitude": 0.0}

        # Calcul de l'autocorrélation glissante pour détecter les rebonds d'information
        series_data = iq_stream[:, 0] if iq_stream.ndim > 1 else iq_stream
        acf = np.correlate(series_data, series_data, mode='full')
        acf = acf[len(acf)//2:]
        
        # Détection des oscillations positives de l'autocorrélation (signature de mémoire)
        gradients = np.diff(acf[:self.history_window])
        backflow_count = np.sum(gradients > 0)
        
        memory_index = float(backflow_count / self.history_window)
        is_non_markovian = bool(memory_index > 0.35)  # Seuil empirique de non-localité

        return {
            "memory_index": memory_index,
            "is_non_markovian": is_non_markovian,
            "peak_backflow_magnitude": float(np.max(acf[:self.history_window]))
        }
