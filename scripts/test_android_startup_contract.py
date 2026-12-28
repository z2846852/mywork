#!/usr/bin/env python3
"""Source contract only; real Android cold start and upgrade remain separate device tests."""
from pathlib import Path
import xml.etree.ElementTree as ET

root = Path(__file__).resolve().parents[1]
src = root / "app/src/main"
ns = "{http://schemas.android.com/apk/res/android}"
manifest = ET.parse(src / "AndroidManifest.xml").getroot()
permissions = {p.get(ns + "name") for p in manifest.findall("uses-permission")}
assert {"android.permission.ACCESS_NETWORK_STATE", "android.permission.RECEIVE_BOOT_COMPLETED"} <= permissions
service = next(s for s in manifest.findall("application/service") if s.get(ns + "name") == ".PhoneUsageJob")
assert service.get(ns + "permission") == "android.permission.BIND_JOB_SERVICE"
java = src / "java/com/z2846852/bodytrace"
job = (java / "PhoneUsageJob.java").read_text()
schedule = job.split("static boolean schedule(Context context)", 1)[1].split("@Override", 1)[0]
assert "try {" in schedule and "catch(RuntimeException failure)" in schedule
assert "JobScheduler.RESULT_SUCCESS" in schedule and "return false;" in schedule
main = (java / "MainActivity.java").read_text()
startup = main.split("protected void onCreate(Bundle state)", 1)[1].split("private void applyImmersiveMode", 1)[0]
assert startup.count("PhoneUsageJob.schedule(") == 1
assert startup.index("web.loadDataWithBaseURL") < startup.index("worker.execute(()->PhoneUsageJob.schedule(getApplicationContext()))")
# Only an Android-delivered sticky restart may take a persisted recording lease.
mic = next(s for s in manifest.findall("application/service") if s.get(ns + "name") == ".SleepRecorderService")
assert mic.get(ns + "foregroundServiceType") == "microphone" and mic.get(ns + "exported") == "false"
assert not any("sleep" in r.get(ns + "name", "").lower() for r in manifest.findall("application/receiver"))
rec = (java / "SleepRecorderService.java").read_text(encoding="utf-8")
assert "if(intent==null)" in rec and "SleepAutoRecovery.take(this)" in rec
assert "START_STICKY:START_NOT_STICKY" in rec
assert "SleepAutoRecovery.clear(this,currentId)" in rec
assert 'SleepAutoRecovery.log(SleepRecorderService.this,healthy?"ok":"fault"' in rec
assert "serviceHeartbeats.postDelayed" in rec and "clientSilenced(record)" in rec
assert "sleepSetAutoRecovery(boolean enabled)" in main
# Notification is not synonymous with PCM progress; failure notice survives
# removal of the foreground-service notification and never starts the mic.
assert 'serviceHeartbeats.post(captureWatchdog)' in rec
capture = rec.split("private void capture()", 1)[1].split("}finally{", 1)[0]
assert 'SleepRecoveryPolicy.readAction(audioSuppressed,count,liveHandle)' in capture
wait = capture.split("if(action==SleepRecoveryPolicy.ReadAction.WAIT){",1)[1].split("if(waitingForInput&&id!=null)",1)[0]
assert all(forbidden not in wait for forbidden in ("record.release", "openMic(", "throw ", "stopSelf", "writer.write"))
assert 'record.release();record=null;' in capture.split('if(action==SleepRecoveryPolicy.ReadAction.REPLACE_DEAD){',1)[1].split('if(action==SleepRecoveryPolicy.ReadAction.FAIL)',1)[0]
assert 'reopenSilent' not in capture and 'heartbeat.retry' not in capture
assert rec.index('stopForeground(STOP_FOREGROUND_REMOVE);') < rec.index('SleepRecoveryPolicy.reportInterrupted(wantedRecording,saved,cancelledBeforeOpen)')
assert 'notify(INTERRUPTION_ID,notice)' in rec and 'INTERRUPTION_ID = 4219' in rec
assert 'cancel(INTERRUPTION_ID)' in rec
assert '.put("capture_state",SleepRecorderService.captureState())' in main
print("Android startup and recorder notification source contract passed; device execution not implied")
