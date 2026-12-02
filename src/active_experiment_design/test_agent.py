"""
Tests unitaires pour le module Python active_experiment_design.
Exécution : python3 -m unittest src/active_experiment_design/test_agent.py
"""

import tempfile
import unittest
from pathlib import Path

from src.active_experiment_design.agent import (
    SCHEMA_VERSION,
    ActiveExperimentAgent,
    ExperimentAction,
)

GATES_OK = {
    "G0_PROVENANCE": True,
    "G1_SCHEMA": True,
    "G2_NUMERICAL": True,
    "G3_ANALYSIS": True,
}


class TestActiveExperimentAgent(unittest.TestCase):
    def setUp(self) -> None:
        self.actions = [
            ExperimentAction("sim_A", {"profile": "low_noise"}, 0.10),
            ExperimentAction("sim_B", {"profile": "memory_probe"}, 0.20),
            ExperimentAction("sim_C", {"profile": "nonlinear_probe"}, 0.30),
        ]

    def test_blocks_when_quality_gates_fail(self) -> None:
        agent = ActiveExperimentAgent(self.actions, seed=7)
        bad_gates = {**GATES_OK, "G3_ANALYSIS": False}
        with self.assertRaises(RuntimeError):
            agent.select_action(
                {"M0": 0.4, "M1": 0.3, "M2": 0.3},
                data_quality=0.9,
                memory_index=0.5,
                gates=bad_gates,
            )

    def test_proposal_never_dispatches_hardware(self) -> None:
        agent = ActiveExperimentAgent(self.actions, seed=7)
        proposal = agent.select_action(
            {"M0": 0.45, "M1": 0.35, "M2": 0.20},
            data_quality=0.90,
            memory_index=0.40,
            gates=GATES_OK,
        )
        self.assertEqual(proposal["schema"], SCHEMA_VERSION)
        self.assertTrue(proposal["requires_human_approval"])
        self.assertFalse(proposal["dispatch_performed"])

    def test_update_computes_information_gain_and_penalties(self) -> None:
        agent = ActiveExperimentAgent(self.actions, seed=7, epsilon=0.0)
        proposal = agent.select_action(
            {"M0": 0.34, "M1": 0.33, "M2": 0.33},
            data_quality=0.80,
            memory_index=0.50,
            gates=GATES_OK,
        )
        report = agent.update(
            proposal,
            {"M0": 0.05, "M1": 0.05, "M2": 0.90},
            data_quality_after=0.95,
            memory_index_after=0.70,
            gates_after=GATES_OK,
            calibration_error_before=0.10,
            calibration_error_after=0.20,
            validation_gain=0.20,
        )
        self.assertGreater(report["information_gain"], 0.4)
        self.assertAlmostEqual(report["calibration_worsening"], 0.10, places=6)
        self.assertGreater(report["q_new"], 0.0)
        self.assertEqual(agent.steps, 1)

    def test_rejects_invalid_observation(self) -> None:
        agent = ActiveExperimentAgent(self.actions, seed=7)
        proposal = agent.select_action(
            {"M0": 0.5, "M1": 0.3, "M2": 0.2},
            data_quality=0.9,
            memory_index=0.4,
            gates=GATES_OK,
        )
        with self.assertRaises(ValueError):
            agent.update(
                proposal,
                {"M0": 0.1, "M1": 0.1, "M2": 0.8},
                data_quality_after=0.9,
                memory_index_after=0.4,
                gates_after=GATES_OK,
                valid_observation=False,
            )

    def test_save_and_load_roundtrip(self) -> None:
        agent = ActiveExperimentAgent(self.actions, seed=11)
        proposal = agent.select_action(
            {"M0": 0.4, "M1": 0.4, "M2": 0.2},
            data_quality=0.85,
            memory_index=0.60,
            gates=GATES_OK,
        )
        agent.update(
            proposal,
            {"M0": 0.1, "M1": 0.7, "M2": 0.2},
            data_quality_after=0.90,
            memory_index_after=0.65,
            gates_after=GATES_OK,
        )
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "agent.json"
            agent.save(target)
            loaded = ActiveExperimentAgent.load(target)
            self.assertEqual(loaded.steps, 1)
            self.assertEqual(loaded.q_values, agent.q_values)
            self.assertEqual(len(loaded.history), 1)


if __name__ == "__main__":
    unittest.main()
