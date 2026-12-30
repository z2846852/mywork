"""BodyTrace archive compatibility tests. Only generated fixtures in temporary directories."""
import hashlib
import json
import subprocess
import sys
from datetime import datetime, timezone
from unittest.mock import patch
from zoneinfo import ZoneInfoNotFoundError
import tempfile
import unittest
from pathlib import Path
from validate_archive import validate

class DataValidation(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.daily = self.root / "data/daily"
        self.sleep = self.root / "data/sleep"
        self.daily.mkdir(parents=True)
        self.sleep.mkdir(parents=True)

    def put_daily(self, rows, day="2026-12-03"):
        path = self.daily / "2026-12-03.json"
        path.write_text(json.dumps({"schema_version":2, "date":day,"workouts":rows,"measurements":[],"nutrition":[]}), encoding="utf-8")
        return path

    def put_sleep(self):
        data = b'{"date":"2026-12-03","session_id":"fixture-1"}\n'
        path = self.sleep / "2026-12-03" / "fixture-1" / (hashlib.sha256(data).hexdigest()+".json")
        path.parent.mkdir(parents=True)
        path.write_bytes(data)
        return path

    def test_valid_and_read_only(self):
        daily = self.put_daily([{"id":"legacy-id","unknown":1}])
        sleep = self.put_sleep()
        before = (daily.read_bytes(), sleep.read_bytes())
        self.assertEqual(validate(self.root), ({"daily":1,"sleep":1}, []))
        self.assertEqual(before, (daily.read_bytes(), sleep.read_bytes()))

    def test_duplicate_and_date_mismatch(self):
        self.put_daily([{"id":"a"},{"id":"a"}])
        self.assertEqual(validate(self.root)[1], ["daily file #1: workouts missing or duplicate ID"])
        self.put_daily([{"id":"a"}], "2026-12-04")
        self.assertEqual(validate(self.root)[1], ["daily file #1: daily date mismatch"])

    def test_json_failures_have_independent_valid_controls(self):
        path = self.put_daily([])
        # A permissive JSON parser accepts each non-standard input below as the valid
        # control; no unrelated schema/date error can make the test pass.
        cases = [
            ('"flag": 0, "flag": 0', '"flag": 0', "duplicate JSON key"),
            ('"nested": {"flag": 0, "flag": 0}', '"nested": {"flag": 0}', "duplicate JSON key"),
            ('"n": NaN', '"n": 1', "nonfinite JSON value"),
            ('"n": Infinity', '"n": 1', "nonfinite JSON value"),
            ('"n": -Infinity', '"n": -1', "nonfinite JSON value"),
        ]
        for invalid, control, reason in cases:
            with self.subTest(invalid=invalid):
                def write(field):
                    path.write_text('{"schema_version": 2, "date": "2026-12-03", ' + field + '}',
                                    encoding="utf-8")
                write(control)
                self.assertEqual(validate(self.root), ({"daily": 1, "sleep": 0}, []))
                write(invalid)
                self.assertEqual(validate(self.root)[1], ["daily file #1: " + reason])

    def test_invalid_json_cli_rejects_without_disclosing_data(self):
        path = self.put_daily([])
        script = Path(__file__).resolve().with_name("validate_archive.py")
        def run():
            return subprocess.run([sys.executable, str(script), "--root", str(self.root)],
                                  capture_output=True, text=True, check=False)
        self.assertEqual(run().returncode, 0)
        contents = b'{"private-fixture-value":'
        path.write_bytes(contents)
        result = run()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("unreadable or invalid JSON", result.stdout)
        for secret in (str(path), path.name, "private-fixture-value"):
            self.assertNotIn(secret, result.stdout + result.stderr)
        self.assertEqual(path.read_bytes(), contents)

    def test_snapshot_tampering(self):
        p = self.put_sleep()
        p.write_bytes(p.read_bytes()+b" ")
        self.assertTrue(validate(self.root)[1])

    def test_partition_contract(self):
        session = self.sleep / "2026-12-03/fixture-1"
        def put(folder, part):
            body = {"schema_version": 1, "session_id": "fixture-1", "date": "2026-12-03", "archive_part": part}
            data = (json.dumps(body) + "\n").encode()
            name = hashlib.sha256(data).hexdigest() + ".json"
            p = session / folder / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
            return p
        a = put("analysis", "analysis")
        put("events", "events")
        self.assertEqual(validate(self.root), ({"daily": 0, "sleep": 2}, []))
        a.write_bytes(a.read_bytes()+b" ")
        self.assertIn("hash mismatch", validate(self.root)[1][0])
        a.unlink()
        put("analysis", "events")
        self.assertIn("part mismatch", validate(self.root)[1][0])
        put("arbitrary", "arbitrary")
        self.assertEqual(len(validate(self.root)[1]), 2)

    def test_named_review_sidecar_not_a_snapshot(self):
        session = self.sleep / "2026-12-03/fixture-1"
        session.mkdir(parents=True)
        path = session / "snore-review-v1.json"
        body = {"schema_version": 1, "session_id": "fixture-1", "events": [{"kind": "movement_context", "at_ms": 123}],
                "started_ms": int(datetime(2026, 12, 2, 17, tzinfo=timezone.utc).timestamp() * 1000)}
        path.write_text(json.dumps(body), encoding="utf-8")
        self.assertEqual(validate(self.root)[1], [])
        body["events"][0].pop("at_ms")
        path.write_text(json.dumps(body), encoding="utf-8")
        self.assertIn("invalid review event fields", validate(self.root)[1][0])
        body["events"] = []
        body["started_ms"] += 86400000
        path.write_text(json.dumps(body), encoding="utf-8")
        self.assertIn("review date mismatch", validate(self.root)[1][0])
        path.rename(session / "anything.json")
        self.assertIn("invalid snapshot path", validate(self.root)[1][0])

    def put_review(self, day, instant):
        session = self.sleep / day / "fixture-1"
        session.mkdir(parents=True, exist_ok=True)
        path = session / "snore-review-v1.json"
        body = {"schema_version": 1, "session_id": "fixture-1", "events": [],
                "started_ms": int(instant.timestamp() * 1000)}
        path.write_text(json.dumps(body), encoding="utf-8")
        return path

    def test_historical_sidecar_matches_only_the_local_dst_day(self):
        # A fixed +08:00 offset would pick July 1, not July 2, for this instant.
        instant = datetime(1990, 7, 1, 15, 30, tzinfo=timezone.utc)
        right = self.put_review("1990-07-02", instant)
        self.assertEqual(validate(self.root), ({"daily": 0, "sleep": 1}, []))
        right.unlink()
        self.put_review("1990-07-01", instant)
        self.assertEqual(validate(self.root)[1], ["sleep file #1: review date mismatch"])

    def test_missing_zone_cannot_approve_historical_day(self):
        instant = datetime(1990, 7, 1, 15, 30, tzinfo=timezone.utc)
        with patch("validate_archive.ZoneInfo", side_effect=ZoneInfoNotFoundError):
            for day in ("1990-07-01", "1990-07-02"):
                with self.subTest(day=day):
                    path = self.put_review(day, instant)
                    self.assertEqual(validate(self.root)[1], [
                        "sleep file #1: historical review date not verified: Asia/Shanghai tzdata unavailable"])
                    path.unlink()

    def test_missing_zone_still_checks_modern_midnight(self):
        instant = datetime(2026, 12, 2, 16, 0, tzinfo=timezone.utc)
        with patch("validate_archive.ZoneInfo", side_effect=ZoneInfoNotFoundError):
            right = self.put_review("2026-12-03", instant)
            self.assertEqual(validate(self.root)[1], [])
            right.unlink()
            self.put_review("2026-12-02", instant)
            self.assertEqual(validate(self.root)[1], ["sleep file #1: review date mismatch"])

    def test_root_snapshot_accepts_legacy_null_partition_field(self):
        body = b'{"date":"2026-12-03","session_id":"fixture-1","archive_part":null}\n'
        path = self.sleep / "2026-12-03" / "fixture-1" / (hashlib.sha256(body).hexdigest() + ".json")
        path.parent.mkdir(parents=True)
        path.write_bytes(body)
        self.assertEqual(validate(self.root)[1], [])

    def test_workout_edits_share_daily_id_constraint(self):
        path = self.put_daily([{"id":"example-set"}])
        body = json.loads(path.read_text(encoding="utf-8"))
        body["workout_edits"] = [{"id":"example-edit", "target_id":"example-set"}]
        path.write_text(json.dumps(body), encoding="utf-8")
        self.assertEqual(validate(self.root)[1], [])
        body["workout_edits"].append({"id":"example-edit"})
        path.write_text(json.dumps(body), encoding="utf-8")
        self.assertIn("duplicate ID", validate(self.root)[1][0])

    def test_materials_are_separate(self):
        p = self.sleep / "materials/vibration"
        p.mkdir(parents=True)
        (p/"fixture.json").write_text("{}",encoding="utf-8")
        self.assertEqual(validate(self.root)[1], [])

if __name__ == "__main__":
    unittest.main()
