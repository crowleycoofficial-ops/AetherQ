"""
Simulateur physique de banc d'essai hors ligne.
Injecte un attracteur déterministe sous un bruit de décohérence Lindbladien calibré.
"""

from dataclasses import dataclass
from typing import Dict
import numpy as np
import numpy.typing as npt


@dataclass
class SyntheticExperimentConfig:
    sample_rate_hz: float = 2000.0
    duration_seconds: float = 1.5
    snr_db: float = -10.0  # Signal sous-jacent 10 dB sous le bruit thermique
    t1_us: float = 85.0
    t2_us: float = 60.0
    injection_type: str = "rossler_chaotic"


class SyntheticQPUSimulator:
    """Générateur de données d'émulation pour banc de validation hors ligne."""

    def __init__(self, config: SyntheticExperimentConfig) -> None:
        self.cfg = config

    def generate_rossler_trajectory(self, n_steps: int, dt: float) -> npt.NDArray[np.float64]:
        """Intégration Runge-Kutta 4 pour l'attracteur chaotique de Rössler."""
        a, b, c = 0.2, 0.2, 5.7
        traj = np.zeros((n_steps, 3), dtype=np.float64)
        state = np.array([0.1, 0.1, 0.1], dtype=np.float64)

        def derivatives(s: np.ndarray) -> np.ndarray:
            x, y, z = s
            return np.array([-y - z, x + a * y, b + z * (x - c)])

        for i in range(n_steps):
            traj[i] = state
            k1 = derivatives(state)
            k2 = derivatives(state + 0.5 * dt * k1)
            k3 = derivatives(state + 0.5 * dt * k2)
            k4 = derivatives(state + dt * k3)
            state += (dt / 6.0) * (k1 + 2.0 * k2 + 2.0 * k3 + k4)

        return traj

    def run_simulation(self) -> Dict[str, npt.NDArray]:
        """Génère la série temporelle complète avec bruit thermique et atténuation T2."""
        n_steps = int(self.cfg.sample_rate_hz * self.cfg.duration_seconds)
        dt = 1.0 / self.cfg.sample_rate_hz
        t_axis = np.linspace(0, self.cfg.duration_seconds, n_steps)

        # Bruit blanc thermique gaussien
        gaussian_thermal_noise = np.random.normal(0, 1.0, n_steps)
        t2_decay = np.exp(-t_axis / (self.cfg.t2_us * 1e-6 + 1e-9))

        # Injection du signal caché
        if self.cfg.injection_type == "rossler_chaotic":
            raw_traj = self.generate_rossler_trajectory(n_steps, dt * 10.0)
            chaotic_carrier = raw_traj[:, 0] / np.std(raw_traj[:, 0])
            carrier_amplitude = 10.0 ** (self.cfg.snr_db / 20.0)
            hidden_signal = carrier_amplitude * chaotic_carrier
        else:
            hidden_signal = np.zeros(n_steps)

        measured_signal = (hidden_signal + gaussian_thermal_noise) * t2_decay

        return {
            "time_axis": t_axis,
            "measured_signal": measured_signal,
            "ground_truth_carrier": hidden_signal,
        }
