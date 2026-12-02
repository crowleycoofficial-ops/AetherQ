"""
Module de base pour l'ingestion multi-QPU asynchrone.
Définit les contrats d'interface, la tolérance aux pannes et le typage strict.
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Callable, Coroutine, Dict, Optional, Tuple
import asyncio
import logging
import numpy as np
import numpy.typing as npt

logger = logging.getLogger("aether_q.ingestion")


@dataclass(frozen=True)
class QPUCalibrationMetrics:
    """Métriques physiques de calibration du processeur quantique."""
    backend_name: str
    timestamp: datetime
    qubit_count: int
    t1_relaxation_us: Dict[int, float]
    t2_dephasing_us: Dict[int, float]
    readout_error_rates: Dict[int, float]
    single_qubit_gate_errors: Dict[int, float]
    two_qubit_gate_errors: Dict[Tuple[int, int], float]
    ambient_temperature_mk: float = 14.5


@dataclass
class QPUJobPayload:
    """Résultat d'exécution brut récupéré auprès d'un backend QPU."""
    job_id: str
    backend_name: str
    created_at: datetime
    execution_time_ms: float
    raw_shots: int
    # Forme : (shots, qubits, 2) avec [..., 0]=I (In-Phase) et [..., 1]=Q (Quadrature)
    raw_iq_readout: Optional[npt.NDArray[np.float64]] = None
    density_matrix: Optional[npt.NDArray[np.complex128]] = None
    measurement_counts: Dict[str, int] = field(default_factory=dict)
    metadata: Dict[str, Any] = field(default_factory=dict)


class BaseQPUProvider(ABC):
    """
    Interface abstraite pour tous les adaptateurs d'ingestion de processeurs quantiques.
    Gère les retries asynchrones exponentiels et le formatage unifié.
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        timeout_seconds: int = 45,
        max_retries: int = 3,
    ) -> None:
        self.api_key = api_key
        self.timeout_seconds = timeout_seconds
        self.max_retries = max_retries
        self._is_authenticated: bool = False

    @abstractmethod
    async def authenticate(self) -> bool:
        """Établit et valide la session chiffrée avec le fournisseur QPU cloud."""
        pass

    @abstractmethod
    async def fetch_calibration_metrics(self, backend_id: str) -> QPUCalibrationMetrics:
        """Récupère les séries temporelles T1, T2 et erreurs de porte en temps réel."""
        pass

    @abstractmethod
    async def submit_probing_circuit(
        self, backend_id: str, shots: int = 4096, open_pulse: bool = True
    ) -> str:
        """Soumet une séquence de mesure quantique non projective."""
        pass

    @abstractmethod
    async def retrieve_raw_job_data(self, job_id: str) -> QPUJobPayload:
        """Extrait les readouts micro-ondes individuels (IQ) et la matrice de densité."""
        pass

    async def execute_with_retry(
        self, coroutine_func: Callable[..., Coroutine[Any, Any, Any]], *args: Any, **kwargs: Any
    ) -> Any:
        """Exécute une fonction asynchrone avec repli exponentiel (Exponential Backoff)."""
        backoff_delay = 1.0
        for attempt in range(1, self.max_retries + 1):
            try:
                return await asyncio.wait_for(
                    coroutine_func(*args, **kwargs), timeout=self.timeout_seconds
                )
            except (asyncio.TimeoutError, ConnectionError) as exc:
                logger.warning(
                    f"Tentative {attempt}/{self.max_retries} échouée pour {coroutine_func.__name__}: {exc}"
                )
                if attempt == self.max_retries:
                    raise RuntimeError(
                        f"Échec définitif d'ingestion QPU après {self.max_retries} tentatives."
                    ) from exc
                await asyncio.sleep(backoff_delay)
                backoff_delay *= 2.0
