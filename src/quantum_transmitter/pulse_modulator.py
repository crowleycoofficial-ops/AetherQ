"""
Module d'émission active et de modulation d'impulsion micro-onde (OpenPulse).
Permet d'injecter des signaux de contre-réaction dans le substrat QPU.
"""
from dataclasses import dataclass
from typing import Any, Dict
import numpy as np
import numpy.typing as npt


@dataclass
class PulseScheduleConfig:
    carrier_frequency_ghz: float = 5.124
    pulse_duration_ns: float = 160.0
    sigma_ns: float = 40.0
    amplitude_scaling: float = 0.85
    drag_coefficient: float = 0.54  # Correction DRAG pour fuites hors sous-espace computationnel


class QuantumPulseTransmitter:
    """
    Génère des enveloppes d'impulsions micro-ondes façonnées (Gaussian Derivative)
    pour exciter sélectivement le substrat quantique en régime non linéaire.
    """

    def __init__(self, config: PulseScheduleConfig) -> None:
        self.cfg = config

    def generate_gaussian_derivative_pulse(self) -> npt.NDArray[np.complex128]:
        """Génère une impulsion modulée en quadrature (IQ) avec correction DRAG."""
        num_samples = int(self.cfg.pulse_duration_ns)
        t = np.linspace(-self.cfg.pulse_duration_ns / 2, self.cfg.pulse_duration_ns / 2, num_samples)
        
        # Enveloppe gaussienne de base
        gaussian = np.exp(-(t ** 2) / (2 * (self.cfg.sigma_ns ** 2)))
        
        # Dérivée de la gaussienne (composante Q pour supprimer les transitions indésirables vers |2>)
        d_gaussian = - (t / (self.cfg.sigma_ns ** 2)) * gaussian
        
        # Signal complexe I + jQ
        i_channel = self.cfg.amplitude_scaling * gaussian
        q_channel = self.cfg.amplitude_scaling * self.cfg.drag_coefficient * d_gaussian
        
        pulse_complex = i_channel + 1j * q_channel
        return pulse_complex

    def modulate_from_attractor_feedback(self, lambda_max: float, persistence_h1: float) -> Dict[str, Any]:
        """
        Ajuste dynamiquement les paramètres d'émission en fonction
        des métriques de chaos et de topologie détectées par le récepteur.
        """
        # Rétroaction non linéaire : adaptation de la phase en fonction du couplage chaotique
        phase_shift = np.arctan(lambda_max * persistence_h1)
        modulated_pulse = self.generate_gaussian_derivative_pulse() * np.exp(1j * phase_shift)
        
        return {
            "status": "READY_FOR_DISPATCH",
            "applied_phase_shift_rad": float(phase_shift),
            "pulse_samples_count": len(modulated_pulse),
            "peak_power_mw": float(np.max(np.abs(modulated_pulse)) * 15.0),
            "carrier_frequency_ghz": self.cfg.carrier_frequency_ghz,
        }
