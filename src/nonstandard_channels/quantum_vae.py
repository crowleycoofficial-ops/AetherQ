"""
Auto-Encodeur Variationnel (VAE) en PyTorch pour la détection d'anomalies de matrice de densité.
Entraîné sur le modèle de décohérence stochastique standard (Markovian Lindblad).
"""

from typing import Tuple
import numpy as np
import torch
import torch.nn as nn


class QuantumDensityMatrixVAE(nn.Module):
    """
    Réseau VAE compressant la matrice de densité aplatie (Re + Im)
    vers un espace latent continu z ~ N(mu, sigma^2).
    """

    def __init__(self, input_dim: int = 32, latent_dim: int = 4) -> None:
        super().__init__()
        self.encoder = nn.Sequential(
            nn.Linear(input_dim, 64),
            nn.LeakyReLU(0.2),
            nn.BatchNorm1d(64),
            nn.Linear(64, 32),
            nn.LeakyReLU(0.2),
        )
        self.fc_mu = nn.Linear(32, latent_dim)
        self.fc_logvar = nn.Linear(32, latent_dim)

        self.decoder = nn.Sequential(
            nn.Linear(latent_dim, 32),
            nn.LeakyReLU(0.2),
            nn.BatchNorm1d(32),
            nn.Linear(32, 64),
            nn.LeakyReLU(0.2),
            nn.Linear(64, input_dim),
        )

    def encode(self, x: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor]:
        h = self.encoder(x)
        return self.fc_mu(h), self.fc_logvar(h)

    def reparameterize(self, mu: torch.Tensor, logvar: torch.Tensor) -> torch.Tensor:
        std = torch.exp(0.5 * logvar)
        eps = torch.randn_like(std)
        return mu + eps * std

    def decode(self, z: torch.Tensor) -> torch.Tensor:
        return self.decoder(z)

    def forward(
        self, x: torch.Tensor
    ) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        mu, logvar = self.encode(x)
        z = self.reparameterize(mu, logvar)
        reconstruction = self.decode(z)
        return reconstruction, mu, logvar

    def compute_anomaly_score(self, density_matrix_flat: np.ndarray) -> float:
        """Calcule l'erreur de reconstruction MSE comme indice d'anomalie structurelle."""
        self.eval()
        with torch.no_grad():
            tensor_in = torch.tensor(density_matrix_flat, dtype=torch.float32).unsqueeze(0)
            recon, _, _ = self(tensor_in)
            mse = float(nn.functional.mse_loss(recon, tensor_in).item())
            return mse
