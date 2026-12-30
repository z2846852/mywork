import json
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class LegacyReplayGate(unittest.TestCase):
    """Exercise legacy score-stream CLI, not textual JSON serialization."""

    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        subprocess.run(["javac", "-encoding", "UTF-8", "-d", cls.temp.name,
                        str(ROOT / "app/src/main/java/com/z2846852/bodytrace/AiSnoreCounter.java"),
                        str(ROOT / "scripts/SnoreReplayGate.java")], check=True, timeout=60)
        cls.cmd = ["java", "-cp", cls.temp.name, "com.z2846852.bodytrace.SnoreReplayGate", "0.5", "4", "20", "5"]

    def verify(self, rows, event, valid, positive, invalid):
        data = "".join(f"{i} {ok} {score}\n" for i, ok, score in rows)
        result = subprocess.run(self.cmd, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                text=True, encoding="utf-8", check=True, timeout=30)
        records = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
        self.assertEqual(len(records), 1 + bool(event), "No extra stimulus predictions")
        if event:
            prediction = records[0]
            self.assertEqual((prediction["kind"],prediction["second"],prediction["path"]),
                             ("would_trigger",*event))
        self.assertEqual(records[-1], {"kind":"summary","valid_seconds":valid,
            "positive_seconds":positive,"invalid_seconds":invalid,"would_trigger":int(bool(event))})

    def test_four_peaks(self):
        self.verify([(i,1,0.9 if i%2==0 else 0.01) for i in range(7)], (6,"peaks"), 7,4,0)

    def test_four_continuous(self):
        self.verify([(i,1,0.9) for i in range(4)], (3,"sustained"),4,4,0)

    def test_three_not_enough(self):
        self.verify([(i,1,0.9) for i in range(3)], None,3,3,0)

    def test_invalid_audio_breaks_run(self):
        self.verify([(i,int(i!=3),0.9) for i in range(8)], (7,"sustained"),7,7,1)

    def test_duplicate_timestamp_invalid(self):
        result=subprocess.run(self.cmd, input="0 1 0.9\n0 1 0.9\n", text=True,
                              encoding="utf-8", capture_output=True, timeout=30)
        self.assertNotEqual(result.returncode,0)


if __name__=="__main__":
    unittest.main()
