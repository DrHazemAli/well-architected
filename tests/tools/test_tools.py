"""Tests for the deterministic tools. Run: python3 -m unittest discover -s tests -v"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def run(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, *args], capture_output=True, text=True, cwd=ROOT)


class SloCalculator(unittest.TestCase):
    def test_budget_minutes(self):
        out = run("tools/slo_calculator.py", "budget", "99.9", "--days", "30").stdout
        self.assertIn("allowed full downtime: 43.2 min", out)

    def test_alert_burn_rates(self):
        out = run("tools/slo_calculator.py", "alerts", "99.9").stdout
        self.assertIn("14.4x", out)
        self.assertIn("6.0x", out)

    def test_remaining(self):
        out = run("tools/slo_calculator.py", "remaining", "99.9", "--total", "1000000", "--bad", "500").stdout
        self.assertIn("budget used: 50.0%", out)


class WafScorecard(unittest.TestCase):
    def test_sample_scores(self):
        res = run("skills/cloud/microsoft/azure/tools/waf_scorecard.py", "skills/cloud/microsoft/azure/tools/waf-checklist.sample.yaml")
        self.assertEqual(res.returncode, 0)
        self.assertIn("Performance Efficiency     75.0", res.stdout)

    def test_min_gate(self):
        res = run("skills/cloud/microsoft/azure/tools/waf_scorecard.py", "skills/cloud/microsoft/azure/tools/waf-checklist.sample.yaml", "--min", "60")
        self.assertEqual(res.returncode, 1)


class EvalGate(unittest.TestCase):
    def gate(self, results, thresholds: str) -> int:
        with tempfile.TemporaryDirectory() as d:
            r, t = Path(d, "r.json"), Path(d, "t.yaml")
            r.write_text(json.dumps(results))
            t.write_text(thresholds)
            return run("skills/cloud/microsoft/microsoft-foundry/tools/eval_gate.py", str(r), str(t)).returncode

    def test_pass_and_fail(self):
        rules = "groundedness: {min: 4.0}\nviolence_defect_rate: {max: 0.0}\n"
        self.assertEqual(self.gate({"metrics": {"groundedness": 4.2, "violence_defect_rate": 0}}, rules), 0)
        self.assertEqual(self.gate({"groundedness": 3.9, "violence_defect_rate": 0}, rules), 1)

    def test_rows_are_averaged_and_optional_metrics_skipped(self):
        rules = "groundedness: {min: 4.0}\nlatency_ms: {max: 100, required: false}\n"
        self.assertEqual(self.gate([{"groundedness": 5}, {"groundedness": 3}], rules), 0)

    def test_missing_required_metric_fails(self):
        self.assertEqual(self.gate({"a": 1}, "b: {min: 1}\n"), 1)


class AdrNew(unittest.TestCase):
    def test_numbering(self):
        with tempfile.TemporaryDirectory() as d:
            tool = "skills/enterprise-architecture/tools/adr_new.py"
            first = run(tool, "Use queues for orders", "--dir", d, "--date", "2026-01-02").stdout.strip()
            second = run(tool, "Second decision", "--dir", d, "--date", "2026-01-02").stdout.strip()
            self.assertTrue(first.endswith("0001-use-queues-for-orders.md"))
            self.assertTrue(second.endswith("0002-second-decision.md"))
            self.assertIn("# 0001. Use queues for orders", Path(first).read_text())


class SeedBenchmark(unittest.TestCase):
    def test_every_seeded_defect_is_detected_with_locator_and_clean_baseline(self):
        res = run("tools/repo/seed_benchmark.py", "--json")
        self.assertEqual(res.returncode, 0, res.stderr)
        payload = json.loads(res.stdout)
        self.assertEqual(payload["defects"], 18)
        self.assertEqual(payload["detected"], 18)
        self.assertEqual(payload["located"], 18)
        self.assertEqual(payload["clean_passes"], 18)
        self.assertEqual(payload["false_positives"], 0)


class SmokeRunner(unittest.TestCase):
    def test_runs_a_command_and_checks_output(self):
        with tempfile.TemporaryDirectory() as d:
            manifest = Path(d, "smoke.json")
            manifest.write_text(json.dumps({
                "schema_version": 1,
                "smoke": [{
                    "id": "prints-ok",
                    "command": [sys.executable, "-c", "print('smoke-ok')"],
                    "expect_stdout": ["smoke-ok"],
                }],
            }))
            res = run("tools/repo/run_smoke.py", "--manifest", str(manifest), "--json")
            self.assertEqual(res.returncode, 0, res.stderr)
            payload = json.loads(res.stdout)
            self.assertTrue(payload["ok"])
            self.assertEqual(payload["passed"], 1)

    def test_invalid_manifest_exits_two(self):
        with tempfile.TemporaryDirectory() as d:
            manifest = Path(d, "smoke.json")
            manifest.write_text('{"schema_version": 1, "smoke": []}')
            res = run("tools/repo/run_smoke.py", "--manifest", str(manifest))
            self.assertEqual(res.returncode, 2)


if __name__ == "__main__":
    unittest.main()
