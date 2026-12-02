import json
import math
import hashlib
import struct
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
        timeout=30,
    )
    return json.loads(proc.stdout)


class TestScientificWorker(unittest.TestCase):
    def test_health_ping(self) -> None:
        res = invoke_worker("health_ping", {})
        self.assertTrue(res["ok"])
        self.assertEqual(res["algorithmVersion"], "aetherq.sci_worker.v2.1.0")

    def test_experiment_a_signatures_and_negative_control(self) -> None:
        res = invoke_worker("experiment_a_signatures", {"title": "Synthetic test", "series": [math.sin(i/9) for i in range(240)], "provenance":"simulation"})
        self.assertEqual(res["experiment"], "EXP_A_DETERMINISTIC_SIGNATURES")
        self.assertIn("negativeControlM0", res)
        self.assertIn("epistemicCaution", res)
        self.assertIn("surrogateRankP",res["fullAnalysis"])
        self.assertEqual(res["fullAnalysis"]["surrogateCount"],19)
        self.assertFalse(res["inputEvidence"]["provenanceVerified"])
        self.assertEqual(res["inputEvidence"]["analysisWindows"],[[0,240],[0,120],[120,240]])

    def test_experiment_b_inter_datasets(self) -> None:
        res = invoke_worker("experiment_b_inter_datasets", {"datasets": [{"title":"Synthetic test", "series":[math.sin(i/9) for i in range(220)],"provenance":"simulation"}], "includeSyntheticControls": True})
        self.assertEqual(res["experiment"], "EXP_B_INTER_DATASET")
        self.assertGreaterEqual(res["datasetsCompared"], 2)
        self.assertIn("invariantSpread", res)
        self.assertEqual(res["comparisonScope"],"explicit_synthetic_controls")
        self.assertFalse(res["sharedInvariantDetected"])
        self.assertEqual(len(res["profiles"]),3)

    def test_experiment_c_parameter_sweep(self) -> None:
        res = invoke_worker("experiment_c_parameter_sweep", {"title": "Sweep Test", "series":[math.sin(i/9) for i in range(180)], "provenance":"simulation"})
        self.assertEqual(res["experiment"], "EXP_C_PARAMETER_SWEEP")
        self.assertGreaterEqual(res["configurationsTested"], 9)
        self.assertGreaterEqual(res["modelStabilityRatio"], 0.0)
        self.assertLessEqual(res["modelStabilityRatio"], 1.0)
        self.assertEqual(len(res["gridResults"]),res["configurationsTested"])

    def test_invalid_inputs_never_substituted(self):
        for command,payload in [("experiment_a_signatures",{"series":[1.0]*119}),("experiment_c_parameter_sweep",{"series":[float("nan")]*80}),("experiment_b_inter_datasets",{"datasets":[]}),("experiment_b_inter_datasets",{"datasets":[{"series":[0.0]*100}]})]:
            with self.assertRaises(subprocess.CalledProcessError): invoke_worker(command,payload)

    def test_full_hash_and_source_digest_separate(self):
        from scientific_worker import series_sha256
        x=[0.0]*300; y=x.copy(); y[-1]=0.00000001
        self.assertNotEqual(series_sha256(x),series_sha256(y))
        self.assertEqual(series_sha256([1.0,-0.0]),hashlib.sha256(b"aetherq.series.f64be.v1\0"+struct.pack(">dd",1.0,0.0)).hexdigest())


if __name__ == "__main__":
    unittest.main()
