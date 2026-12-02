"""
AETHER-Q — Active Experiment Design Agent
Python 3.11+, bibliothèque standard uniquement.

Q-learning tabulaire pour proposer la prochaine configuration expérimentale
à partir de l'état courant des croyances M0/M1/M2 et de la qualité des données.

Important :
- L'agent propose une configuration ; il ne déclenche aucun matériel.
- Les actions sont fournies par l'application après calibration matérielle.
- Les posteriors et métriques sont produits par le pipeline AETHER-Q.
- Le posterior seul ne constitue jamais une preuve physique : une réduction
  d'entropie du posterior n'est pas une preuve de déterminisme, de
  non-localité, d'intrication ou d'un mécanisme physique particulier.
"""

from __future__ import annotations

import json
import math
import random
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Mapping, Sequence

SCHEMA_VERSION = "aetherq.active_experiment_agent.v1"


def _clamp(x: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(x)))


def _normalise(
    posterior: Mapping[str, float],
    model_names: Sequence[str],
) -> tuple[float, ...]:
    missing = [name for name in model_names if name not in posterior]
    if missing:
        raise ValueError(f"Posterior incomplet : modèles absents {missing}")
    values = tuple(float(posterior[name]) for name in model_names)
    if any(not math.isfinite(x) or x < 0 for x in values):
        raise ValueError("Les probabilités doivent être finies et positives ou nulles.")
    total = sum(values)
    if total <= 0:
        raise ValueError("La somme du posterior doit être strictement positive.")
    return tuple(x / total for x in values)


def _entropy(p: Sequence[float]) -> float:
    """Entropie de Shannon en bits, calculée sur une distribution normalisée."""
    return -sum(x * math.log2(x) for x in p if x > 0)


def _bucket(x: float, levels: int) -> int:
    return int(round(_clamp(x, 0.0, 1.0) * levels))


@dataclass(frozen=True)
class ExperimentAction:
    """
    Configuration candidate préparée et validée en amont.

    `parameters` peut contenir, par exemple, une durée, une fréquence,
    une amplitude ou un profil de simulateur. Les plages physiques ne sont
    volontairement pas inventées ici : elles doivent venir de la calibration
    et des contraintes du dispositif ou du simulateur validé.
    """

    action_id: str
    parameters: dict[str, Any]
    cost: float = 0.0  # coût relatif fourni par AETHER-Q, compris entre 0 et 1

    def validate(self) -> None:
        if not self.action_id.strip():
            raise ValueError("action_id ne peut pas être vide.")
        if not isinstance(self.parameters, dict):
            raise TypeError("parameters doit être un dictionnaire JSON.")
        if not math.isfinite(float(self.cost)) or not 0.0 <= float(self.cost) <= 1.0:
            raise ValueError("cost doit être fini et compris entre 0 et 1.")
        json.dumps(self.parameters, allow_nan=False)


class ActiveExperimentAgent:
    """
    Agent tabulaire Q-learning pour choisir une prochaine configuration expérimentale.

    État :
      - posterior discrétisé sur les modèles (ex. M0, M1, M2)
      - qualité des données (0..1)
      - indice de mémoire fourni par AETHER-Q (0..1)

    Récompense :
      - gain d'information = H(posterior_avant) - H(posterior_après)
      - gain prédictif indépendant sur données tenues à l'écart, dans [-1, 1]
      - pénalité si l'erreur de calibration augmente
      - pénalité de coût relatif expérimental

    `validation_gain` doit provenir d'un score prédictif calculé sur des
    observations tenues à l'écart, et non d'une métrique réutilisant les
    mêmes données ayant servi à ajuster le modèle.
    """

    def __init__(
        self,
        actions: Sequence[ExperimentAction | Mapping[str, Any]],
        model_names: Sequence[str] = ("M0", "M1", "M2"),
        *,
        learning_rate: float = 0.15,
        discount: float = 0.90,
        epsilon: float = 0.15,
        epsilon_min: float = 0.02,
        epsilon_decay: float = 0.995,
        information_weight: float = 0.45,
        validation_weight: float = 0.45,
        calibration_penalty: float = 0.08,
        cost_penalty: float = 0.02,
        posterior_bins: int = 10,
        seed: int = 7,
    ) -> None:
        if not actions:
            raise ValueError("Le catalogue d'actions est vide.")
        if len(model_names) < 2 or len(set(model_names)) != len(model_names):
            raise ValueError("Fournir au moins deux noms de modèles uniques.")

        self.actions: list[ExperimentAction] = []
        for item in actions:
            action = (
                item
                if isinstance(item, ExperimentAction)
                else ExperimentAction(
                    action_id=str(item["action_id"]),
                    parameters=dict(item.get("parameters", {})),
                    cost=float(item.get("cost", 0.0)),
                )
            )
            action.validate()
            self.actions.append(action)

        ids = [a.action_id for a in self.actions]
        if len(ids) != len(set(ids)):
            raise ValueError("Les action_id doivent être uniques.")

        self.model_names = tuple(model_names)
        self.alpha = _clamp(learning_rate, 0.0, 1.0)
        self.gamma = _clamp(discount, 0.0, 1.0)
        self.epsilon = _clamp(epsilon, 0.0, 1.0)
        self.epsilon_min = _clamp(epsilon_min, 0.0, 1.0)
        self.epsilon_decay = _clamp(epsilon_decay, 0.0, 1.0)
        self.information_weight = float(information_weight)
        self.validation_weight = float(validation_weight)
        self.calibration_penalty = float(calibration_penalty)
        self.cost_penalty = float(cost_penalty)
        self.posterior_bins = max(2, int(posterior_bins))
        self.seed = int(seed)
        self.rng = random.Random(self.seed)
        self.q_values: dict[str, list[float]] = {}
        self.steps = 0
        self.history: list[dict[str, Any]] = []

    @staticmethod
    def _check_gates(gates: Mapping[str, bool]) -> None:
        required = ("G0_PROVENANCE", "G1_SCHEMA", "G2_NUMERICAL", "G3_ANALYSIS")
        failed = [key for key in required if gates.get(key) is not True]
        if failed:
            raise RuntimeError(
                "AETHER-Q bloque la proposition ; portes qualité non validées : "
                + ", ".join(failed)
            )

    def _state(
        self,
        posterior: Mapping[str, float],
        data_quality: float,
        memory_index: float,
    ) -> str:
        p = _normalise(posterior, self.model_names)
        state = {
            "belief_bins": tuple(_bucket(x, self.posterior_bins) for x in p),
            "quality_bin": _bucket(data_quality, 4),
            "memory_bin": _bucket(memory_index, 4),
        }
        return json.dumps(state, sort_keys=True, separators=(",", ":"))

    def _row(self, state: str) -> list[float]:
        if state not in self.q_values:
            self.q_values[state] = [0.0] * len(self.actions)
        return self.q_values[state]

    def select_action(
        self,
        posterior: Mapping[str, float],
        *,
        data_quality: float,
        memory_index: float,
        gates: Mapping[str, bool],
        allow_exploration: bool = True,
    ) -> dict[str, Any]:
        """Propose une action JSON-compatible ; ne lance aucune acquisition matérielle."""
        self._check_gates(gates)
        quality = _clamp(data_quality, 0.0, 1.0)
        memory = _clamp(memory_index, 0.0, 1.0)
        p = _normalise(posterior, self.model_names)
        state = self._state(dict(zip(self.model_names, p)), quality, memory)
        q = self._row(state)

        exploratory = bool(allow_exploration and self.rng.random() < self.epsilon)
        if exploratory:
            idx = self.rng.randrange(len(self.actions))
        else:
            top = max(q)
            idx = self.rng.choice([i for i, v in enumerate(q) if v == top])

        action = self.actions[idx]
        return {
            "schema": SCHEMA_VERSION,
            "action_id": action.action_id,
            "action_index": idx,
            "parameters": action.parameters,
            "relative_cost": action.cost,
            "exploratory": exploratory,
            "state_token": state,
            "posterior_before": dict(zip(self.model_names, p)),
            "model_names": list(self.model_names),
            "requires_human_approval": True,
            "dispatch_performed": False,
        }

    def update(
        self,
        proposal: Mapping[str, Any],
        posterior_after: Mapping[str, float],
        *,
        data_quality_after: float,
        memory_index_after: float,
        gates_after: Mapping[str, bool],
        calibration_error_before: float | None = None,
        calibration_error_after: float | None = None,
        validation_gain: float = 0.0,
        valid_observation: bool = True,
        terminal: bool = False,
    ) -> dict[str, float]:
        """Met à jour Q(s, a) après une observation analysée et validée par AETHER-Q."""
        self._check_gates(gates_after)
        if not valid_observation:
            raise ValueError("Observation invalide : mise à jour Q refusée.")
        if proposal.get("schema") != SCHEMA_VERSION:
            raise ValueError("Version de proposition incompatible.")
        if proposal.get("model_names") != list(self.model_names):
            raise ValueError("Liste de modèles incompatible.")

        idx = int(proposal["action_index"])
        if not 0 <= idx < len(self.actions):
            raise IndexError("action_index hors limites.")
        action = self.actions[idx]
        if proposal.get("action_id") != action.action_id:
            raise ValueError("Action différente du catalogue courant.")

        p_before = _normalise(proposal["posterior_before"], self.model_names)
        p_after = _normalise(posterior_after, self.model_names)
        max_h = math.log2(len(self.model_names))
        h_before = _entropy(p_before) / max_h
        h_after = _entropy(p_after) / max_h
        information_gain = h_before - h_after

        quality = _clamp(data_quality_after, 0.0, 1.0)
        validation_gain = _clamp(validation_gain, -1.0, 1.0)

        calibration_worsening = 0.0
        if calibration_error_before is not None and calibration_error_after is not None:
            c0 = _clamp(calibration_error_before, 0.0, 1.0)
            c1 = _clamp(calibration_error_after, 0.0, 1.0)
            calibration_worsening = max(0.0, c1 - c0)

        reward = (
            self.information_weight * information_gain
            + self.validation_weight * quality * validation_gain
            - self.calibration_penalty * calibration_worsening
            - self.cost_penalty * action.cost
        )
        reward = _clamp(reward, -1.0, 1.0)

        next_state = self._state(
            posterior_after,
            _clamp(data_quality_after, 0.0, 1.0),
            _clamp(memory_index_after, 0.0, 1.0),
        )
        row = self._row(str(proposal["state_token"]))
        old_q = row[idx]
        next_max = 0.0 if terminal else max(self._row(next_state))
        target = reward + self.gamma * next_max
        row[idx] = old_q + self.alpha * (target - old_q)

        self.steps += 1
        self.epsilon = max(self.epsilon_min, self.epsilon * self.epsilon_decay)

        result = {
            "reward": reward,
            "information_gain": information_gain,
            "validation_gain": validation_gain,
            "calibration_worsening": calibration_worsening,
            "normalised_entropy_before": h_before,
            "normalised_entropy_after": h_after,
            "q_old": old_q,
            "q_new": row[idx],
            "epsilon": self.epsilon,
        }
        self.history.append(
            {
                "step": self.steps,
                "action_id": action.action_id,
                "state": proposal["state_token"],
                "next_state": next_state,
                **result,
            }
        )
        return result

    def best_action(
        self,
        posterior: Mapping[str, float],
        *,
        data_quality: float,
        memory_index: float,
        gates: Mapping[str, bool],
    ) -> dict[str, Any]:
        """Exploitation seule : propose la meilleure action actuellement apprise."""
        return self.select_action(
            posterior,
            data_quality=data_quality,
            memory_index=memory_index,
            gates=gates,
            allow_exploration=False,
        )

    def save(self, path: str | Path) -> Path:
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "schema": SCHEMA_VERSION,
            "model_names": list(self.model_names),
            "actions": [asdict(a) for a in self.actions],
            "hyperparameters": {
                "learning_rate": self.alpha,
                "discount": self.gamma,
                "epsilon": self.epsilon,
                "epsilon_min": self.epsilon_min,
                "epsilon_decay": self.epsilon_decay,
                "information_weight": self.information_weight,
                "validation_weight": self.validation_weight,
                "calibration_penalty": self.calibration_penalty,
                "cost_penalty": self.cost_penalty,
                "posterior_bins": self.posterior_bins,
                "seed": self.seed,
            },
            "steps": self.steps,
            "q_values": self.q_values,
            "history": self.history,
        }
        path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False),
            encoding="utf-8",
        )
        return path

    @classmethod
    def load(cls, path: str | Path) -> "ActiveExperimentAgent":
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        if payload.get("schema") != SCHEMA_VERSION:
            raise ValueError("Schéma d'agent incompatible.")
        agent = cls(
            actions=payload["actions"],
            model_names=payload["model_names"],
            **payload["hyperparameters"],
        )
        agent.steps = int(payload.get("steps", 0))
        agent.q_values = {
            str(k): [float(x) for x in values]
            for k, values in payload.get("q_values", {}).items()
        }
        agent.history = list(payload.get("history", []))
        return agent


if __name__ == "__main__":
    # Démonstration hors ligne : profils de simulateur uniquement.
    actions = [
        ExperimentAction("sim_A", {"profile": "low_noise", "window": "short"}, 0.10),
        ExperimentAction("sim_B", {"profile": "memory_probe", "window": "medium"}, 0.20),
        ExperimentAction("sim_C", {"profile": "nonlinear_probe", "window": "long"}, 0.30),
    ]
    gates = {
        "G0_PROVENANCE": True,
        "G1_SCHEMA": True,
        "G2_NUMERICAL": True,
        "G3_ANALYSIS": True,
    }
    agent = ActiveExperimentAgent(actions, seed=7)

    proposal = agent.select_action(
        {"M0": 0.45, "M1": 0.35, "M2": 0.20},
        data_quality=0.90,
        memory_index=0.40,
        gates=gates,
    )
    print("PROPOSITION (aucun matériel piloté) :")
    print(json.dumps(proposal, ensure_ascii=False, indent=2))

    update = agent.update(
        proposal,
        {"M0": 0.25, "M1": 0.30, "M2": 0.45},
        data_quality_after=0.92,
        memory_index_after=0.48,
        gates_after=gates,
        calibration_error_before=0.20,
        calibration_error_after=0.18,
        validation_gain=0.05,
    )
    print("\nMISE À JOUR Q :")
    print(json.dumps(update, ensure_ascii=False, indent=2))
