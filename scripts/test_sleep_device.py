#!/usr/bin/env python3
"""On-device My Body recording soak; no server access and no changes to phone settings."""
import argparse
import json
import math
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

PACKAGE = "com.z2846852.bodytrace"
ID_RE = re.compile(r"[0-9]+-[0-9a-f]{8}")
MIN_CAPTURE_RATIO = .95


class Failure(RuntimeError):
    pass


def positive_finite(value, *, allow_zero=False):
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and math.isfinite(value) and (value >= 0 if allow_zero else value > 0))


def check_active(meta, previous, current, stagnant, label):
    if meta.get("status") != "recording":
        raise Failure(f"{label}: ended before manual stop ({meta.get('status', 'unknown')})")
    if not all(positive_finite(value, allow_zero=True) for value in (previous, current, stagnant)):
        raise Failure(f"{label}: invalid file progress evidence")
    if current < previous:
        raise Failure(f"{label}: audio file shrank")
    if current == previous and stagnant >= 90:
        raise Failure(f"{label}: audio file has not grown for at least 90 seconds")


def check_final(meta, audio_sec, required_sec, require_manual=True):
    if meta.get("status") != "completed" or meta.get("duration_is_lower_bound", False):
        raise Failure(f"not finalized normally ({meta.get('status', 'unknown')})")
    if not positive_finite(required_sec):
        raise Failure("invalid observed locked recording duration")
    if not positive_finite(audio_sec):
        raise Failure("invalid actual audio duration")
    if audio_sec < required_sec * MIN_CAPTURE_RATIO:
        raise Failure(f"actual audio {audio_sec:.1f}s; need at least {required_sec * MIN_CAPTURE_RATIO:.1f}s")
    if require_manual:
        dfx = meta.get("recording_end_v1") or {}
        if (not isinstance(dfx, dict) or dfx.get("stop_origin") not in ("app_button", "notification_button")
                or dfx.get("reason") != "user_stop" or dfx.get("audio_finalized") is not True):
            raise Failure("a manual stop was not recorded as the reason for normal finalization")


def check_interrupted(meta):
    dfx = meta.get("recording_end_v1") or {}
    if not isinstance(dfx, dict):
        raise Failure("invalid interruption provenance")
    if dfx.get("stop_origin") in ("app_button", "notification_button"):
        raise Failure("unexpected manual-stop marker after forced process termination")
    if (meta.get("status") != "interrupted" or meta.get("duration_is_lower_bound") is not True
            or not positive_finite(meta.get("duration_ms"))):
        raise Failure("Killed session was not recovered as interrupted with a checkpoint")


class Probe:
    def __init__(self, adb, serial):
        self.adb = [adb, "-s", serial]

    def call(self, *args, **kwargs):
        try:
            return subprocess.run(self.adb + list(args), check=True, timeout=20,
                                  stderr=subprocess.PIPE, **kwargs)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            raise Failure(f"ADB could not read the test device ({args[0]}); check connection/debug build") from error

    def app(self, *args, **kwargs):
        return self.call("exec-out", "run-as", PACKAGE, *args, **kwargs)

    def read(self, *args):
        return self.app(*args, stdout=subprocess.PIPE).stdout.decode("utf-8").strip()

    def meta(self, session):
        return json.loads(self.read("cat", f"files/sleep_sessions/{session}.json"))

    def size(self, session):
        return int(self.read("stat", "-c", "%s", f"files/sleep_audio/{session}.m4a"))

    def process(self):
        return self.call("shell", "pidof", PACKAGE, stdout=subprocess.PIPE).stdout.strip()

    def screen_off(self):
        power = self.call("shell", "dumpsys", "power", stdout=subprocess.PIPE).stdout.decode("utf-8")
        return bool(re.search(r"mWakefulness=(?:Asleep|Dozing)\b|Display Power: state=OFF\b", power))

    def duration(self, session):
        # Test clip only. Read into a private local temporary directory; never print or upload it.
        with tempfile.TemporaryDirectory(prefix="mywork-test-") as folder:
            clip = Path(folder) / "test.m4a"
            with clip.open("wb") as out:
                try:
                    subprocess.run(self.adb + ["exec-out", "run-as", PACKAGE, "cat",
                                               f"files/sleep_audio/{session}.m4a"], check=True,
                                   stdout=out, stderr=subprocess.PIPE, timeout=900)
                except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
                    raise Failure("Could not read finalized test clip") from error
            try:
                data = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "a:0",
                                                "-show_entries", "stream=duration", "-of", "json",
                                                str(clip)], stderr=subprocess.PIPE, timeout=30)
                return float(json.loads(data)["streams"][0]["duration"])
            except (subprocess.SubprocessError, IndexError, KeyError, ValueError) as error:
                raise Failure("M4A has no readable finalized audio stream") from error


def poll_final(probe, session, expect_interrupted=False):
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        # AtomicFile may expose a short rename window. Retry reads only here.
        try:
            meta = probe.meta(session)
            if meta.get("status") != "recording":
                if expect_interrupted:
                    check_interrupted(meta)
                return meta
        except json.JSONDecodeError:
            pass
        time.sleep(2)
    raise Failure("No terminal recording state after waiting 45 seconds")


def run(probe, args):
    initial = probe.read("ls", "files")
    known = set(probe.read("ls", "files/sleep_sessions").splitlines()) if "sleep_sessions" in initial.splitlines() else set()
    input("在专用测试机打开 My Body → 睡眠，现在点开始录音；看见录音中后回车：")
    new = set(probe.read("ls", "files/sleep_sessions").splitlines()) - known
    ids = [x[:-5] for x in new if x.endswith(".json") and ID_RE.fullmatch(x[:-5])]
    if len(ids) != 1:
        raise Failure("expected exactly one newly created recording")
    session = ids[0]
    if probe.meta(session).get("status") != "recording":
        raise Failure("new recording has already terminated")
    if args.interruption:
        print("等待 75 秒生成持久检查点。", flush=True)
        time.sleep(75)
        if probe.meta(session).get("status") != "recording" or probe.size(session) <= 1024:
            raise Failure("capture did not reach the fault-injection step")
        old_pid = probe.process()
        input("仅在这台测试机：系统设置强行停止 My Body，再打开睡眠页（不要点新录音），然后回车：")
        if probe.process() == old_pid:
            raise Failure("process did not change; interruption was not exercised")
        final = poll_final(probe, session, expect_interrupted=True)
        print(f"PASS: killed process restored an interrupted checkpoint of {final['duration_ms']/1000:.1f}s; no claim that M4A is playable")
        return
    print("现在锁屏（15 秒内）；期间不要开屏、点停止或重开 App。", flush=True)
    time.sleep(15)
    started = time.monotonic()
    size = probe.size(session)
    last_grow = started
    pid = probe.process()
    minimum = args.minutes * 60
    while True:
        now = time.monotonic()
        age = now - started
        if not probe.screen_off():
            raise Failure(f"{age:.0f}s: device screen was not off during the soak")
        if probe.process() != pid:
            raise Failure(f"{age:.0f}s: My Body process changed before manual stop")
        current = probe.size(session)
        check_active(probe.meta(session), size, current, now - last_grow, f"{age:.0f}s")
        if current > size:
            size, last_grow = current, now
        print(f"{age:.0f}s: recording; {size} bytes", flush=True)
        if age >= minimum:
            if now - last_grow > 45:
                raise Failure("final locked sample did not show recent audio writes")
            break
        time.sleep(min(30, minimum - age))
    input("现在解锁，确认仍是停止方块，手动停止后回车：")
    meta = poll_final(probe, session)
    audio_sec = probe.duration(session)
    check_final(meta, audio_sec, age, require_manual=not args.legacy_baseline)
    if args.legacy_baseline:
        print(f"BASELINE ONLY: {age:.0f}s observed locked; audio track {audio_sec:.1f}s; no stop provenance verified")
    else:
        print(f"PASS: {age:.0f}s screen-off, native file grew, manual stop completed, actual M4A duration {audio_sec:.1f}s")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True, help="专用测试机的 ADB 序列号")
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--minutes", type=int, default=100, help="锁屏录制时长，至少 100 分钟；整夜用 480")
    parser.add_argument("--legacy-baseline", action="store_true", help="仅测旧版录制长度，不算手动停止验收")
    parser.add_argument("--interruption", action="store_true", help="单独验证进程被强停后的恢复，不算长录制通过")
    args = parser.parse_args()
    if args.minutes < 100 and not args.interruption:
        parser.error("录制回归至少 100 分钟")
    if not args.interruption and not shutil.which("ffprobe"):
        parser.error("ffprobe is required to verify actual audio duration")
    try:
        run(Probe(args.adb, args.serial), args)
    except (Failure, ValueError, EOFError, OSError) as error:
        parser.exit(1, f"FAIL: {error}\n")


if __name__ == "__main__":
    main()
