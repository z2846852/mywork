#!/usr/bin/env python3
"""Acceptance reports must never infer one suite/TC result from another."""
from pathlib import Path
import tempfile
import re
import unittest

from requirements_report import SUITES, registry, render, requirement_result


class ReportEvidenceTest(unittest.TestCase):
    def test_every_reported_suite_has_distinct_ci_evidence(self):
        # Target this workflow's simple job/output syntax: a source-only
        # wiring check, not a claim that any of the suites has been executed.
        workflow = (Path(__file__).resolve().parents[1] / ".github/workflows/nightly-tests.yml").read_text(encoding="utf-8")
        mapped = re.findall(r"--step ([^=\s]+)=\$\{\{\s*needs\.([\w-]+)\.outputs\.(\w+)\s*\}\}", workflow)
        self.assertEqual(set(name for name, _, _ in mapped), set(SUITES))
        self.assertEqual(len(mapped), len(SUITES), "No duplicate suite names")
        evidence = set()
        for name, job, output in mapped:
            body_match = re.search(r"^  "+re.escape(job)+r":\s*\n(.*?)(?=^  [\w-]+:|\Z)", workflow, flags=re.M|re.S)
            self.assertIsNotNone(body_match, name)
            job_body = body_match.group(1)
            step_match = re.findall(r"^      "+re.escape(output)+r":\s*\$\{\{\s*steps\.(\w+)\.outcome\s*\}\}", job_body, flags=re.M)
            self.assertEqual(len(step_match), 1, name)
            step = step_match[0]
            self.assertNotIn((job,step), evidence, f"{name} falsely reuses an outcome")
            evidence.add((job,step))
            self.assertEqual(len(re.findall(r"^        id:\s*"+re.escape(step)+r"\s*$", job_body, flags=re.M)), 1, name)

    def test_live_repository_registry(self):
        # Check the actual AR/TC matrix, not just a synthetic balanced fixture.
        # This catches wrong suite names or coverage links before uploading CI reports.
        entries, tests = registry()
        self.assertTrue(entries)
        self.assertTrue(tests)

    def test_independent_mixed_suite_outcomes(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "docs").mkdir()
            for name in ("test_sleep_recording.js", "test_sleep_startup.js", "test_sleep_flip.sh"):
                fixture = root / SUITES[name]
                fixture.parent.mkdir(parents=True, exist_ok=True)
                fixture.write_text("fixture", encoding="utf-8")
            (root / "docs/REQUIREMENTS.md").write_text(
                "## test子系统\n"
                "| MW-AR-001 | startup and chart | both work | "
                "[test_sleep_startup.js](../scripts/test_sleep_startup.js), "
                "[test_sleep_recording.js](../scripts/test_sleep_recording.js), 真机 |\n"
                "| MW-AR-002 | flip | works | [test_sleep_flip.sh](../scripts/test_sleep_flip.sh) |\n",
                encoding="utf-8")
            (root / "docs/TEST_CASES.md").write_text(
                "| MW-TC-001 | MW-AR-001 | synthetic | startup | test_sleep_startup.js |\n"
                "| MW-TC-002 | MW-AR-001 | synthetic | chart | test_sleep_recording.js |\n"
                "| MW-TC-003 | MW-AR-001 | manual | device | 真机 |\n"
                "| MW-TC-004 | MW-AR-002 | synthetic | flip | test_sleep_flip.sh |\n",
                encoding="utf-8")
            entries, _ = registry(root)
            steps = {"test_sleep_recording.js": "failure", "test_sleep_startup.js": "success",
                     "test_sleep_flip.sh": "skipped"}
            self.assertEqual(requirement_result(entries[0], steps), "failure")
            self.assertEqual(requirement_result(entries[1], steps), "skipped")
            output = root / "report.md"
            render("a" * 40, steps, output, root=root)
            tc = (root / "test-case-report.md").read_text(encoding="utf-8")
            self.assertIn("test_sleep_startup.js: 通过", tc)
            self.assertIn("test_sleep_recording.js: 失败", tc)
            self.assertIn("test_sleep_flip.sh: 跳过", tc)
            self.assertIn("真机待验", tc)
            self.assertIn("test_ui.js | 未执行", output.read_text(encoding="utf-8"))
            all_host = dict(steps, **{"test_sleep_recording.js": "success"})
            self.assertEqual(requirement_result(entries[0], all_host), "manual")
            cancelled = dict(steps, **{"test_sleep_recording.js": "cancelled"})
            self.assertEqual(requirement_result(entries[0], cancelled), "cancelled")
            self.assertEqual(requirement_result(entries[0], {}), "missing")
            with self.assertRaises(ValueError):
                render("a" * 40, {"unknown-suite": "success"}, output, root=root)
            with self.assertRaises(ValueError):
                render("a" * 40, {"test_sleep_recording.js": "pretend"}, output, root=root)


if __name__ == "__main__":
    unittest.main()
