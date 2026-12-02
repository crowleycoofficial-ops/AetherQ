import json
import subprocess
import sys
import unittest
from pathlib import Path

WORKER_PATH = Path(__file__).resolve().parent / "scientific_worker.py"


def invoke_worker(command: str, payload: dict) -> dict:
    proc = subprocess.run(
        [sys.executable, str(WORKER_PATH)],
        input=json.dumps({"command": command, "payload": payload}),
        text=True,
        capture_output=True,
        check=True,
        timeout=15,
    )
    return json.loads(proc.stdout)


class TestScientificWorker(unittest.TestCase):
    def test_health_ping(self) -> None:
        res = invoke_worker("health_ping", {})
        self.assertTrue(res["ok"])
        self.assertEqual(res["algorithmVersion"], "aetherq.sci_worker.v2.0.0")

    def test_experiment_a_signatures_and_negative_control(self) -> None:
        res = invoke_worker("experiment_a_signatures", {"title": "Test Rossler"})
        self.assertEqual(res["experiment"], "EXP_A_DETERMINISTIC_SIGNATURES")
        self.assertIn("negativeControlM0", res)
        self.assertIn("epistemicCaution", res)
        self.assertFalse(res["negativeControlM0"]["falsePositiveTriggered"])

    def test_experiment_b_inter_datasets(self) -> None:
        res = invoke_worker("experiment_b_inter_datasets", {"datasets": []})
        self.assertEqual(res["experiment"], "EXP_B_INTER_DATASET")
        self.assertGreaterEqual(res["datasetsCompared"], 2)
        self.assertIn("invariantSpread", res)

    def test_experiment_c_parameter_sweep(self) -> None:
        res = invoke_worker("experiment_c_parameter_sweep", {"title": "Sweep Test"})
        self.assertEqual(res["experiment"], "EXP_C_PARAMETER_SWEEP")
        self.assertGreaterEqual(res["configurationsTested"], 9)
        self.assertGreaterEqual(res["modelStabilityRatio"], 0.0)
        self.assertLessEqual(res["modelStabilityRatio"], 1.0)


if __name__ == "__main__":
    unittest.main()
