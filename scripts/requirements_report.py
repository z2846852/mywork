#!/usr/bin/env python3
"""Generate My Kit v1 acceptance report from actual GitHub Actions step outcomes."""
import argparse
import json
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SUITES = {
    "SleepReportTest.java": "scripts/java_tests/com/z2846852/bodytrace/SleepReportTest.java",
    "PhoneSleepInferenceTest.java": "scripts/java_tests/com/z2846852/bodytrace/PhoneSleepInferenceTest.java",
    "test_rest_timer.js": "scripts/test_rest_timer.js",
    "test_workout_date_heat.js": "scripts/test_workout_date_heat.js",
    "test_trend_dates.js": "scripts/test_trend_dates.js",
    "VoiceLabDspTest.java": "scripts/java_tests/com/z2846852/bodytrace/VoiceLabDspTest.java",
    "GitHubApiSyncTest.java": "scripts/java_tests/com/z2846852/bodytrace/GitHubApiSyncTest.java",
    "test_apk_delta.py": "scripts/test_apk_delta.py",
    "test_apk_update_contract.js": "scripts/test_apk_update_contract.js",
    "PhoneUsageTotalsTest.java": "scripts/java_tests/com/z2846852/bodytrace/PhoneUsageTotalsTest.java",
    "LiveSleepTraceTest.java": "scripts/java_tests/com/z2846852/bodytrace/LiveSleepTraceTest.java",
    "test_sleep_recording.js": "scripts/test_sleep_recording.js",
    "test_sleep_flip.sh": "scripts/test_sleep_flip.sh",
    "test_sleep_startup.js": "scripts/test_sleep_startup.js",
    "test_ui.js": "scripts/test_ui.js",
    "test_browser_smoke.cjs": "scripts/test_browser_smoke.cjs",
    "test_android_startup_contract.py": "scripts/test_android_startup_contract.py",
    # Additional independently executed host suites; not all have an AR mapping.
    "SleepRecoveryPolicyTest.java": "scripts/java_tests/com/z2846852/bodytrace/SleepRecoveryPolicyTest.java",
    "test_sleep_device_verdict.py": "scripts/test_sleep_device_verdict.py",
    "SleepRecordingDfxTest.java": "scripts/java_tests/com/z2846852/bodytrace/SleepRecordingDfxTest.java",
    "SleepCleanupJournalTest.java": "scripts/java_tests/com/z2846852/bodytrace/SleepCleanupJournalTest.java",
    "ApkDeltaPatchTest.java": "scripts/java_tests/com/z2846852/bodytrace/ApkDeltaPatchTest.java",
    "test_pronunciation_lexicon.py": "scripts/test_pronunciation_lexicon.py",
    "PhoneticLexiconTest.java": "scripts/java_tests/com/z2846852/bodytrace/PhoneticLexiconTest.java",
    "test_ui_bundle.py": "scripts/test_ui_bundle.py",
    "test_makehuman_assets.js": "scripts/test_makehuman_assets.js",
    "FeedbackPolicyTest.java": "scripts/FeedbackPolicyTest.java",
    "AiSnoreCounterTest.java": "scripts/AiSnoreCounterTest.java",
    "test_snore_replay_gate.py": "scripts/test_snore_replay_gate.py",
    "CuePcmTest.java": "scripts/CuePcmTest.java",
    "SnoreMetricsTest.java": "scripts/SnoreMetricsTest.java",
    "SnoreV5StateTest.java": "scripts/SnoreV5StateTest.java",
    "replay_snore_v5.py": "scripts/replay_snore_v5.py",
    "SleepRecordingTimeTest.java": "scripts/java_tests/com/z2846852/bodytrace/SleepRecordingTimeTest.java",
    "inspect_yamnet.py": "scripts/inspect_yamnet.py",
    "YamnetScoresTest.java": "scripts/java_tests/com/z2846852/bodytrace/YamnetScoresTest.java",
    "ExerciseCatalogTest.java": "scripts/java_tests/com/z2846852/bodytrace/ExerciseCatalogTest.java",
    "DurableJsonFilesTest.java": "scripts/java_tests/com/z2846852/bodytrace/DurableJsonFilesTest.java",
    "test_requirements_report.py": "scripts/test_requirements_report.py",
    "SleepRecoveryTest.java": "scripts/java_tests/com/z2846852/bodytrace/SleepRecoveryTest.java",
    "replay_snore_pcm_v5.py": "scripts/replay_snore_pcm_v5.py",
}
LABELS = {"success": "通过", "failure": "失败", "skipped": "跳过",
          "cancelled": "取消", "missing": "未执行", "pending": "待自动化",
          "manual": "真机待验"}
LINK = re.compile(r"\[([^\]]+)\]\(\.\./([^\)]+)\)")
RID = re.compile(r"MW-AR-\d{3,}")
TID = re.compile(r"MW-TC-\d{3,}")

def cells(line):
    return [c.strip() for c in line.strip("|").split("|")]

def registry(root=ROOT):
    entries, seen, group = [], set(), ""
    for line in (root / "docs/REQUIREMENTS.md").read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            group = line[3:]
        if not line.startswith("| MW-AR-"):
            continue
        row = cells(line)
        if len(row) != 4:
            raise ValueError("Malformed AR row: " + line)
        rid, name, accept, coverage = row
        if not RID.fullmatch(rid) or rid in seen or not all((group, name, accept)):
            raise ValueError("Invalid AR: " + rid)
        seen.add(rid)
        suites = []
        if coverage not in ("待自动化", "真机", "已搁置"):
            for item in coverage.split(", "):
                if item == "真机":
                    if item in suites:
                        raise ValueError("Duplicate manual coverage: " + rid)
                    suites.append(item)
                    continue
                link = LINK.fullmatch(item)
                if not link:
                    raise ValueError("Invalid coverage: " + rid)
                n, p = link.groups()
                if SUITES.get(n) != p or n in suites or not (root / p).is_file():
                    raise ValueError("Unknown test source: " + n)
                suites.append(n)
        entries.append((group, rid, name, accept, coverage, suites))
    if not entries:
        raise ValueError("Empty AR registry")
    by_id = {e[1]: e for e in entries}
    tests, tids, covered = [], set(), set()
    for line in (root / "docs/TEST_CASES.md").read_text(encoding="utf-8").splitlines():
        if not line.startswith("| MW-TC-"):
            continue
        row = cells(line)
        if len(row) != 5:
            raise ValueError("Malformed TC row: " + line)
        tid, rid, origin, name, suite = row
        requirement_ids = [value.strip() for value in rid.split(",")]
        if (not TID.fullmatch(tid) or tid in tids or not origin or not name or
            len(set(requirement_ids)) != len(requirement_ids) or
            any(key not in by_id for key in requirement_ids)):
            raise ValueError("Invalid TC: " + tid)
        allowed = {key: set(by_id[key][5] or [by_id[key][4]]) for key in requirement_ids}
        evidence = set(suite.split(" + "))
        if (len(evidence) != len(suite.split(" + ")) or evidence - set.union(*allowed.values()) or
            any(not evidence & per_requirement for per_requirement in allowed.values())):
            raise ValueError("TC/AR evidence mismatch: " + tid)
        tids.add(tid)
        for key, per_requirement in allowed.items():
            covered.update((key, s) for s in evidence & per_requirement)
        tests.append(row)
    for entry in entries:
        if any((entry[1], s) not in covered for s in (entry[5] or [entry[4]])):
            raise ValueError("AR missing TC mapping: " + entry[1])
    return entries, tests

def outcome(values, name):
    return values.get(name, "missing")

def requirement_result(entry, values):
    if not entry[5]:
        return {"真机":"manual", "待自动化":"pending", "已搁置":"pending"}[entry[4]]
    statuses = [outcome(values, s) for s in entry[5] if s != "真机"]
    # Distinguish a failing run from missing/aborted evidence; none is success.
    # When a requirement has several suites, preserve the most serious result.
    for incomplete in ("failure", "cancelled", "missing", "skipped"):
        if incomplete in statuses:
            return incomplete
    return "manual" if "真机" in entry[5] else "success"

def render(sha, values, output, root=ROOT, summary=None):
    if not re.fullmatch(r"[a-f0-9]{40}", sha):
        raise ValueError("Invalid source SHA")
    if set(values) - set(SUITES) or any(v not in ("success","failure","skipped","cancelled","missing") for v in values.values()):
        raise ValueError("Invalid suite outcome")
    entries, tests = registry(root)
    lines = ["# My Body 需求验收报告", "", "测试源提交：" + sha, "",
             "仅依据实际 CI 步骤结果；套件关联通过不代表单个 TC 独立通过或真机验收。", "",
             "## 按模块查找需求验收", ""]
    current = None
    for entry in entries:
        group, rid, name, accept, coverage, suites = entry
        if group != current:
            current = group
            lines += ["", "### " + group, "", "| ID | 需求 | 验收条件 | 关联套件 | 结果 |",
                      "|---|---|---|---|---|"]
        result = LABELS[requirement_result(entry, values)]
        lines.append("| " + " | ".join([rid, name, accept, ", ".join(suites) or coverage, result]) + " |")
    lines += ["", "## 实际测试套件", "", "| 套件 | Host CI |", "|---|---|"]
    for name in SUITES:
        lines.append(f"| {name} | {LABELS[outcome(values, name)]} |")
    report = "\n".join(lines) + "\n"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(report, encoding="utf-8")
    if summary:
        with summary.open("a", encoding="utf-8") as f:
            f.write(report)
    # Separate TC association report for future My Soul per-case views; no independent-pass claims.
    tc = ["# TC 关联证据（套件级）", "", "测试源提交：" + sha, "",
          "| TC ID | AR ID | 用例 | 证据套件 | 关联结果 |", "|---|---|---|---|---|"]
    for tid, rid, origin, name, suite in tests:
        states = [f"{s}: {LABELS[outcome(values, s)]}" if s in SUITES else ("真机待验" if s == "真机" else "待自动化") for s in suite.split(" + ")]
        tc.append(f"| {tid} | {rid} | {name} | {suite} | {'；'.join(states)} |")
    (output.parent / "test-case-report.md").write_text("\n".join(tc) + "\n", encoding="utf-8")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["validate", "render"])
    parser.add_argument("--sha")
    parser.add_argument("--output", type=Path, default=Path("acceptance-report.md"))
    parser.add_argument("--step", action="append", default=[])
    args = parser.parse_args()
    if args.command == "validate":
        entries, tests = registry()
        print(f"Validated {len(entries)} AR and {len(tests)} TC")
        return
    values = {}
    for value in args.step:
        name, result = value.split("=", 1)
        if name in values:
            raise ValueError("Duplicate suite: " + name)
        values[name] = result or "missing"
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    render(args.sha or "", values, args.output, summary=Path(summary) if summary else None)

if __name__ == "__main__":
    main()
