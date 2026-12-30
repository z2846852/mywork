"""Read-only validation of the existing storage contract, not medical interpretation."""
import argparse
import datetime as dt
import hashlib
import json
import re
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

ROOT = Path(__file__).resolve().parents[1]
SESSION = re.compile(r"[A-Za-z0-9_-]{6,80}")
HASH = re.compile(r"[a-f0-9]{64}\.json")

def day_ok(value):
    try:
        return isinstance(value, str) and dt.date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False

def read_object(path):
    def pairs(items):
        obj = {}
        for key, value in items:
            if key in obj:
                raise ValueError("duplicate JSON key")
            obj[key] = value
        return obj
    def reject_constant(_):
        raise ValueError("nonfinite JSON value")
    obj = json.loads(path.read_bytes(), object_pairs_hook=pairs, parse_constant=reject_constant)
    if not isinstance(obj, dict):
        raise ValueError("expected JSON object")
    return obj

def validate(root):
    root = Path(root)
    errors = []
    counts = {"daily": 0, "sleep": 0}
    def check_daily(path):
        obj = read_object(path)
        if type(obj.get("schema_version")) is not int or obj["schema_version"] != 2:
            raise ValueError("expected daily schema version 2")
        if not day_ok(obj.get("date")) or obj["date"] != path.stem:
            raise ValueError("daily date mismatch")
        seen = set()
        for kind in ("workouts", "measurements", "nutrition", "workout_edits"):
            rows = obj.get(kind, [])
            if not isinstance(rows, list):
                raise ValueError(f"{kind} must be array")
            for row in rows:
                if not isinstance(row, dict):
                    raise ValueError(f"{kind} item must be object")
                uid = row.get("id")
                # Historic Android IDs may not be UUIDs; do not rewrite them.
                if not isinstance(uid, str) or not uid.strip() or uid in seen:
                    raise ValueError(f"{kind} missing or duplicate ID")
                seen.add(uid)
    def check_sleep(path, parts):
        if len(parts) not in (3, 4) or not day_ok(parts[0]) or not SESSION.fullmatch(parts[1]):
            raise ValueError("invalid snapshot path")
        if len(parts) == 3 and parts[-1] == "snore-review-v1.json":
            # Named, editable review sidecar; unlike analysis snapshots its name is not a digest.
            if path.stat().st_size > 256 * 1024:
                raise ValueError("review file too large")
            obj = read_object(path)
            events = obj.get("events")
            if (type(obj.get("schema_version")) is not int or obj["schema_version"] != 1
                    or obj.get("session_id") != parts[1] or type(obj.get("started_ms")) is not int
                    or obj["started_ms"] <= 0 or not isinstance(events, list) or len(events) > 512):
                raise ValueError("invalid review metadata")
            try:
                instant = (dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc)
                           + dt.timedelta(milliseconds=obj["started_ms"]))
                # Same IANA rules as the Android reader; historical DST differs from fixed UTC+8.
                try:
                    local_day = instant.astimezone(ZoneInfo("Asia/Shanghai")).date()
                except ZoneInfoNotFoundError:
                    # Some Windows Pythons lack tzdata. Shanghai has observed UTC+8 since 1992.
                    if instant.year < 1992:
                        # Missing historical DST rules are an environment error, not a valid day.
                        raise ValueError("historical review date not verified: Asia/Shanghai tzdata unavailable") from None
                    local_day = (instant + dt.timedelta(hours=8)).date()
            except OverflowError:
                raise ValueError("invalid review start") from None
            if local_day.isoformat() != parts[0]:
                raise ValueError("review date mismatch")
            known = {"snore_end_before_turn", "snore_end_near_turn", "snore_end_without_observed_turn",
                     "snore_end_uncertain", "movement_context"}
            for event in events:
                if not isinstance(event, dict) or not isinstance(event.get("kind"), str):
                    raise ValueError("invalid review event")
                if event["kind"] in known and (type(event.get("at_ms")) is not int
                        or not isinstance(event.get("note", ""), str) or len(event.get("note", "").encode("utf-16-le", errors="surrogatepass")) > 512
                        or (event.get("turn_at_ms") is not None and type(event["turn_at_ms"]) is not int)):
                    raise ValueError("invalid review event fields")
            return
        part = parts[2] if len(parts) == 4 else ""
        if (len(parts) == 4 and part not in ("analysis", "events")) or not HASH.fullmatch(parts[-1]):
            raise ValueError("invalid snapshot path")
        obj = read_object(path)
        if part and obj.get("archive_part") != part:
            raise ValueError("archive part mismatch")
        if obj.get("date") != parts[0] or obj.get("session_id") != parts[1]:
            raise ValueError("snapshot metadata mismatch")
        if hashlib.sha256(path.read_bytes()).hexdigest() != path.stem:
            raise ValueError("snapshot content hash mismatch")
    for kind in counts:
        folder = root / "data" / kind
        if not folder.is_dir():
            errors.append(f"{kind}: missing data directory")
            continue
        for path in sorted(folder.rglob("*.json")):
            parts = path.relative_to(folder).parts
            if kind == "sleep" and parts[0] == "materials":
                continue  # separate material protocol
            counts[kind] += 1
            try:
                if kind == "daily":
                    if len(parts) != 1:
                        raise ValueError("invalid daily path")
                    check_daily(path)
                else:
                    check_sleep(path, parts)
            except (ValueError, OSError, UnicodeError) as exc:
                # Do not log paths, record contents, or IDs in CI.
                reason = str(exc) if type(exc) is ValueError else "unreadable or invalid JSON"
                errors.append(f"{kind} file #{counts[kind]}: {reason}")
    return counts, errors

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args()
    counts, errors = validate(args.root)
    print("Validated files:", counts)
    for error in errors:
        print(error)
    raise SystemExit(bool(errors))
