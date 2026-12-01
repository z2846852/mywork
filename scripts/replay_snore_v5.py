#!/usr/bin/env python3
"""Replay a recorded V5 qualified trace using the production Java duration gate.

Input is a completed night's private experiment snapshot JSON. Never uploads
audio or data. This is an opportunity replay, NOT a reconstruction of actual
cue decisions: cooldown, settings changes, output and gain state can differ.
Legacy snapshots without qualified evidence cannot be replayed as V5.
"""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path, nargs="?")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test == (args.snapshot is not None):
        parser.error("supply exactly one snapshot or --self-test")
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(["javac", "-d", tmp,
                        str(ROOT/"app/src/main/java/com/z2846852/bodytrace/FeedbackPolicy.java"),
                        str(ROOT/"scripts/SnoreV5Replay.java")], check=True)
        def replay(trace):
            if not isinstance(trace, str) or not 0 < len(trace) <= 43200 or set(trace)-set("HQhq?"):
                raise ValueError("missing or invalid qualified_windows_v1")
            result = subprocess.run(["java", "-cp", tmp, "com.z2846852.bodytrace.SnoreV5Replay"],
                                    input=trace, text=True, capture_output=True, check=True)
            return [json.loads(line) for line in result.stdout.splitlines()]
        if args.self_test:
            cases = [
                ("H"*14, []),
                ("H"*15, [14]),
                ("HQ"*19+"H", [38]),
                ("H"*7+"?"+"H"*8, []),
                ("h"*60+"H"*15, [74]),
                ("H"*15+"?"*60+"H"*15, [14,89]),
                ("H"+"Q"*9+"H"+"Q"*9+"H"+"Q"*9+"H"+"Q"*29, []),
            ]
            for trace, expected in cases:
                got = [r["second"] for r in replay(trace) if r["kind"]=="gate_opportunity"]
                if got != expected:
                    raise AssertionError((trace, expected, got))
            print("V5 qualified trace replay checks passed")
        else:
            data = json.loads(args.snapshot.read_text(encoding="utf-8"))
            diagnostic = data.get("trigger_diagnostics_v1") or {}
            if diagnostic.get("qualified_rule_version") != 5:
                raise ValueError("V5 qualified evidence unavailable; cannot substitute raw scores")
            for row in replay(diagnostic.get("qualified_windows_v1")):
                print(json.dumps(row, ensure_ascii=False))

if __name__ == "__main__":
    main()
