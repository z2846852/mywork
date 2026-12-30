"""Source integration contract only; Android cold start and recorder hardware require separate device tests.

Use Java tokens (ignoring comments/formatting), inspect bounded method/branch
bodies, and check safety-relevant call ordering. The production
SleepRecoveryPolicy behavior is checked separately by host Java.
"""
from pathlib import Path
import re
import xml.etree.ElementTree as ET


# Lexical approximation for this source contract, not a Java AST or semantic
# verifier. Keep quoted strings opaque: a comment or diagnostic string cannot
# satisfy a required call, and a brace inside a string cannot end a body.
TOKEN = re.compile(
    r'//[^\n]*|/\*[\s\S]*?\*/|"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|'
    r'[\w$]+|==|!=|>=|<=|&&|\|\||->|::|[^\s]'
)


def tokens(source):
    return [t for t in TOKEN.findall(source) if not t.startswith(("//", "/*"))]


def locations(body, pattern):
    expected = tokens(pattern)
    return [i for i, t in enumerate(body) if t == expected[0]
            and body[i:i + len(expected)] == expected]


def has(body, pattern):
    return bool(locations(body, pattern))


def locate(body, pattern):
    positions = locations(body, pattern)
    assert positions, f"Missing integration contract: {pattern}"
    return positions[0]


def scope(body, pattern):
    """The matched declaration/condition must be followed by a braced body."""
    i = locate(body, pattern) + len(tokens(pattern))
    assert body[i] == "{", f"Expected body: {pattern}"
    depth = 1
    for j in range(i + 1, len(body)):
        if body[j] == "{":
            depth += 1
        elif body[j] == "}":
            depth -= 1
            if depth == 0:
                return body[i + 1:j]
    raise AssertionError(f"Unclosed body: {pattern}")


def verify(root):
    src = root / "app/src/main"
    ns = "{http://schemas.android.com/apk/res/android}"
    manifest = ET.parse(src / "AndroidManifest.xml").getroot()
    permissions = {p.get(ns + "name") for p in manifest.findall("uses-permission")}
    assert {"android.permission.ACCESS_NETWORK_STATE", "android.permission.RECEIVE_BOOT_COMPLETED"} <= permissions
    service = next(s for s in manifest.findall("application/service") if s.get(ns + "name") == ".PhoneUsageJob")
    assert service.get(ns + "permission") == "android.permission.BIND_JOB_SERVICE"
    java = src / "java/com/z2846852/bodytrace"
    job = tokens((java / "PhoneUsageJob.java").read_text(encoding="utf-8"))
    schedule = scope(job, "static boolean schedule(Context context)")
    for pattern in ("try {", "catch(RuntimeException failure)", "JobScheduler.RESULT_SUCCESS", "return false;"):
        assert has(schedule, pattern), pattern
    main = tokens((java / "MainActivity.java").read_text(encoding="utf-8"))
    startup = scope(main, "protected void onCreate(Bundle state)")
    assert len(locations(startup, "PhoneUsageJob.schedule(")) == 1
    assert locate(startup, "web.loadDataWithBaseURL") < locate(
        startup, "worker.execute(()->PhoneUsageJob.schedule(getApplicationContext()))")
    # The persisted lease is taken only within the null-intent restart branch.
    mic = next(s for s in manifest.findall("application/service") if s.get(ns + "name") == ".SleepRecorderService")
    assert mic.get(ns + "foregroundServiceType") == "microphone" and mic.get(ns + "exported") == "false"
    assert not any("sleep" in r.get(ns + "name", "").lower() for r in manifest.findall("application/receiver"))
    rec = tokens((java / "SleepRecorderService.java").read_text(encoding="utf-8"))
    start = scope(rec, "int onStartCommand(Intent intent,int flags,int startId)")
    null_intent = scope(start, "if(intent==null)")
    assert len(locations(rec, "SleepAutoRecovery.take(this)")) == 1
    assert has(null_intent, "SleepAutoRecovery.take(this)")
    for pattern in (
        "START_STICKY:START_NOT_STICKY",
        "SleepAutoRecovery.clear(this,currentId)",
        'SleepAutoRecovery.log(SleepRecorderService.this,healthy?"ok":"fault"',
        "serviceHeartbeats.postDelayed",
        "clientSilenced(record)",
        "serviceHeartbeats.post(captureWatchdog)",
    ):
        assert has(rec, pattern), pattern
    assert has(main, "sleepSetAutoRecovery(boolean enabled)")
    # A no-input read is not a service failure, and a failure notice cannot be
    # removed along with the service foreground notification.
    capture = scope(rec, "private void capture()")
    assert has(capture, "SleepRecoveryPolicy.readAction(audioSuppressed,count,liveHandle)")
    wait = scope(capture, "if(action==SleepRecoveryPolicy.ReadAction.WAIT)")
    for forbidden in ("record.release", "openMic(", "throw", "stopSelf", "writer.write"):
        assert not has(wait, forbidden), forbidden
    assert has(wait, "continue;"), "WAIT must not fall through to PCM consumption"
    dead = scope(capture, "if(action==SleepRecoveryPolicy.ReadAction.REPLACE_DEAD)")
    assert has(dead, "record.release();record=null;")
    for forbidden in ("reopenSilent", "heartbeat.retry"):
        assert not has(capture, forbidden), forbidden
    assert locate(capture, "stopForeground(STOP_FOREGROUND_REMOVE);") < locate(
        capture, "SleepRecoveryPolicy.reportInterrupted(wantedRecording,saved,cancelledBeforeOpen)")
    for pattern in ("notify(INTERRUPTION_ID,notice)", "INTERRUPTION_ID = 4219", "cancel(INTERRUPTION_ID)"):
        assert has(rec, pattern), pattern
    assert has(main, '.put("capture_state",SleepRecorderService.captureState())')


def check_token_contract():
    fixture = tokens('void capture() /* fake } */ { // record.release();\n'
                     'if (wait ) { print("throw"); continue /* comment */ ; }\n'
                     'if(dead){ record . release ( ); } }')
    wait = scope(scope(fixture, "void capture()"), "if(wait)")
    assert has(wait, "continue;") and not has(wait, "record.release()")
    assert not has(wait, "throw")
    assert has(scope(scope(fixture, "void capture()"), "if(dead)"), "record.release()")


if __name__ == "__main__":
    check_token_contract()
    verify(Path(__file__).resolve().parents[1])
    print("Android startup and recorder notification source contract passed; device execution not implied")
