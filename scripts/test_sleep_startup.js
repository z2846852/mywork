"use strict";
const fs=require("node:fs");
const vm=require("node:vm");
const assert=require("node:assert/strict");
const read=p=>fs.readFileSync(p,"utf8");

const html=read("app/src/main/assets/index.html");
const sleep=read("app/src/main/assets/sleep.js");
const history=read("app/src/main/java/com/z2846852/bodytrace/PhoneSleepHistory.java");
const infer=read("app/src/main/java/com/z2846852/bodytrace/PhoneSleepInference.java");
const main=read("app/src/main/java/com/z2846852/bodytrace/MainActivity.java");
const app=read("app/src/main/java/com/z2846852/bodytrace/BodyTraceApp.java");
const manifest=read("app/src/main/AndroidManifest.xml");
const script=html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, "Main HTML must include its startup script");
new vm.Script(script,{filename:"index inline script"});
new vm.Script(sleep,{filename:"sleep.js"});

assert.ok(sleep.includes('auto_sleep:"睡眠（自动）"'),"Normal records should not appear as suspected");
assert.ok(sleep.includes('confirmed_sleep:"睡眠（已确认）"'),"Manual confirmation must remain distinct");
assert.ok(sleep.includes('unknown:"未知"'),"Unknown must remain available");
assert.ok(!html.includes('id="phoneSleepPrompt"'),"No per-day confirmation dialog");
assert.ok(!sleep.includes("activePhonePrompt"),"No daily popup logic left in JS");
assert.ok(history.includes('PhoneSleepInference.automaticStatus(from,to)'),
 "Old unreviewed records must be reclassified without re-querying expired events");
assert.ok(history.includes('if(!report.optBoolean("reviewed",false))'),
 "User-reviewed labels must not be overwritten by migration");
assert.ok(history.includes('if(record.optBoolean("reviewed",false))'),
 "User-reviewed intervals must not be overwritten by rescan");
assert.ok(history.includes('.put("prompt_id","")'),
 "Scanning must not initiate popups");
assert.ok(infer.includes('hour>=21 || hour<9'),
 "Late 05:00 sleep must count without accepting daytime spans");
assert.ok(app.includes("Thread.setDefaultUncaughtExceptionHandler"),
 "Local native exception capture is required");
assert.ok(main.includes("super.onCreate(null)"),
 "Cold-start cannot restore previous installed code WebView state");
assert.ok(main.includes("onRenderProcessGone"),
 "WebView renderer exit must be handled");
assert.ok(manifest.includes('android:name=".BodyTraceApp"'),
 "Local crash recorder must be activated at process creation");
assert.ok(manifest.includes('android:launchMode="singleTask"'),
 "Launcher and package installer should not fork multiple tasks");
assert.ok(html.includes('id="startupDiagnostic"')&&
 html.includes('case "startup_diagnostic"'),"Crash details should be locally viewable");
const recorder=read("app/src/main/java/com/z2846852/bodytrace/SleepRecorderService.java");
const tones=read("app/src/main/java/com/z2846852/bodytrace/SnoreFeedbackController.java");
assert.ok(html.includes('id="sleepMicCanvas"')&&html.includes('id="sleepSpeakerCanvas"'),
 "Feedback UI must have independent input and output waveforms");
assert.ok(html.includes('id="sleepMicStart"')&&html.includes('id="sleepFeedbackEnabled"'),
 "Mic testing and automatic output feedback need independent controls");
assert.ok(sleep.includes('sleep_feedback_mic')&&sleep.includes('sleep_feedback_output'),
 "Live input and output streams must be separately handled");
assert.ok(recorder.includes('ACTION_MONITOR_ON')&&recorder.includes('ACTION_MONITOR_OFF'),
 "Mic-only test lifecycle must exist");
assert.ok(/if\(writer==null&&recordRequested\)\{\s*stage="encoder_open";\s*writer=beginRecording\(\);\s*onRecordingOpened\(\);/.test(recorder),
 "Mic-only capture must be upgradable to M4A without a second mic");
assert.ok(/if\(writer!=null\)\{\s*stage="encoder_write";\s*writer\.write\(pcm,count\);\s*lastRecordedPcmElapsed=SystemClock\.elapsedRealtime\(\);\s*writtenSamples\+=count;\s*\}/.test(recorder),
 "Mic-only mode must not create encoded audio");
assert.ok(recorder.includes('envelope.add(pcm[i])')&&recorder.includes('SleepAudioAnalyzer.EnvelopeAccumulator'),
 "Mic waveform must come from actual PCM audio");
assert.ok(tones.includes('interface CueListener')&&
 main.includes('SleepRecorderService.speakerWave('),
 "Speaker waveform must come from synthesized cue samples in native code");
assert.ok(main.includes('sleepMicMonitorStart')&&main.includes('sleepMicMonitorStop'),
 "WebView needs native mic-only controls");
assert.ok(tones.indexOf('track.write(samples,0,samples.length)')<tones.indexOf('track.getState()!=AudioTrack.STATE_INITIALIZED'),"Static track becomes initialized only after writing");
assert.ok(sleep.includes('sleep_feedback_score')&&sleep.includes('BodyTraceLiveEnvelope'),"Live model score and shared envelope renderer must be wired");
assert.ok(main.includes('window.bodyTraceReceiveFeedback'),"Native live events have dedicated dispatch");
const visual=read("app/src/main/assets/sleep_visualization.js");
new vm.Script(visual,{filename:"sleep_visualization.js"});
assert.ok(visual.includes('window.BodyTraceLiveEnvelope')&&visual.includes('drawLoudnessColumns(ctx,{left,bottom,plotWidth,yAt,start:windowStart')&&visual.includes('drawLoudnessColumns(ctx,{left,bottom,plotWidth,yAt,start:0'),"Offline and live must share rendering");
const dreams=read("app/src/main/java/com/z2846852/bodytrace/DreamCueSynth.java");
const dreamIds=[...html.matchAll(/<option value="(dream_[a-z]+)">/g)].map(m=>m[1]);
assert.equal(dreamIds.length,8,"Eight distinct original dream motifs");
for(const id of dreamIds)assert.ok(dreams.includes('case "'+id+'"'),"Native synth supports "+id);
assert.ok(tones.includes("DreamCueSynth.synthesize")&&recorder.includes("sleep-auto-cue")&&recorder.includes("SnoreFeedbackController.suppressMicrophone()"),"Long cues use native synth and do not block inference");
for(const id of ["sleepLiveSpan","sleepLiveMark","sleepLiveExport","sleepLiveSensitivity","sleepLivePresets","sleepLiveDim","sleepLiveAnalyzed","sleepLiveEvents"]){
 assert.ok(html.includes('id="'+id+'"')&&sleep.includes('$("'+id+'")'),"Live console control wired: "+id);
}
assert.ok(main.includes("SleepRecorderService.markSnore(MainActivity.this)")&&main.includes("SleepRecorderService.liveLogExport()")&&recorder.includes('addLiveLog("cue",score'),"Marks/export/automatic feedback log are native");
assert.ok(visual.includes("seconds=60")&&sleep.includes("micHistory.slice(-liveSpan)"),"Selectable live chart spans share renderer");
const sessions=read("app/src/main/java/com/z2846852/bodytrace/SleepSessions.java");
assert.ok(sessions.includes("appendFeedback")&&sessions.includes("getFD().sync()")&&sessions.includes("readFeedback"),"Feedback persisted per session");
assert.ok(recorder.includes('trialRecordingEvent(this,diagnosticSession,"cue",score,selected,block.second,duration)')&&recorder.includes('recordingEvent(this,"feedback_on"'),"Actual output start and toggle events journaled");
assert.ok(tones.includes('if(s.soundEnabled) try {')&&tones.includes('if(s.vibrate)try{')&&tones.includes('Sound channel failed')&&tones.includes('Vibration channel failed'),"Output channels have independent error handling");
assert.ok(tones.includes('soundFramesComplete(s.playedFrames,samples.length)')&&tones.includes('requestedOutputComplete(s.soundEnabled,s.vibrate,s.soundCompleted,s.vibrationDispatched)'),"Partial output cannot become a successful mixed response");
assert.ok(recorder.includes('settings.actualVibrationMs>0)recordingVibrationCount++')&&recorder.includes('settings.actualSoundMs>0)recordingSoundCount++'),"Live counts track started channels rather than requested settings");
assert.ok(main.includes('answer.put("feedback_events"')&&visual.includes('result.feedback_events')&&sleep.includes('renderRecordedFeedback'),"Persistent feedback reaches analysis timeline and list");
console.log("SleepFeedbackTest passed: decoupled mic/recording and input/output graph contracts");
for(const id of ["sleepMetricsTab","sleepAnalysisArea","sleepFeedbackVibratePreview","sleepFeedbackMixedPreview","sleepVibrationTrack"]){
 assert.ok(html.includes('id="'+id+'"')&&sleep.includes('$("'+id+'")'),"Sleep layout control wired: "+id);
}
assert.ok(sleep.includes('preview("vibration")')&&sleep.includes('preview("sound")')&&sleep.includes('preview("mixed")'),"Independent preview entrypoints");
assert.ok(sleep.includes('soundEnabled:a,vibrate:v')&&sleep.includes('mode!=="sound"')&&sleep.includes('mode==="sound"||mode==="mixed"'),"Preview channels independent of automatic switches");
// Safety contract: only local microphone M4A, and commit evidence before removal.
const cleanup=main.slice(main.indexOf("private void cleanOldSleepAudio()"),main.indexOf("private String syncSleepExperiment("));
assert.ok(cleanup.indexOf("saveCleanupAnalysis")<cleanup.indexOf("experimentSnapshot"));
assert.ok(cleanup.indexOf("verifyCleanupJournal")<cleanup.indexOf("experimentSnapshot"));
assert.ok(cleanup.indexOf("ensureVerifiedSleepSnapshot(token,part)")<cleanup.indexOf("ensureVerifiedSleepSnapshot(token,snapshot)"));
assert.ok(cleanup.indexOf("ensureVerifiedSleepSnapshot(token,snapshot)")<cleanup.indexOf("removeVerifiedOldAudio"));
const safe=sessions.slice(sessions.indexOf("private static File cleanupAudio"),sessions.indexOf("static boolean hasCleanupAnalysis"));
assert.match(safe,/local-microphone/);
assert.match(safe,/isExternal/);
assert.match(safe,/end>=cutoff/);
assert.match(safe,/source.getCanonicalFile/);
const git=read("app/src/main/java/com/z2846852/bodytrace/GitHubApi.java");
const verify=git.slice(git.indexOf("String ensureVerifiedSleepSnapshot("),git.indexOf("String uploadPhoneUsage("));
assert.match(verify,/if\(missing.status!=404\)throw missing/);
assert.match(verify,/Arrays.equals\(expected,Base64.decode/);
console.log("SleepStartupTest passed: old records, no popup, local crash diagnostics");

// Custom material management must cover both types, keep privacy checks, and prune stale selectors.
const githubApi=read("app/src/main/java/com/z2846852/bodytrace/GitHubApi.java");
const cueLibrary=read("app/src/main/java/com/z2846852/bodytrace/CueLibrary.java");
const vibrationLibrary=read("app/src/main/java/com/z2846852/bodytrace/VibrationLibrary.java");
assert.ok(sleep.includes('["upload","上传 GitHub"]')&&sleep.includes('["delete","删除"]'));
assert.ok(sleep.includes('sleepMaterialAction(kind,c.id,action)')&&sleep.includes('sleep_feedback_material_action'));
assert.ok(sleep.includes('o.value.startsWith("clip_")&&!existingIds.has(o.value)')&&sleep.includes('o.value.startsWith("vib_")&&!existingIds.has(o.value)'));
assert.ok(main.includes('CueLibrary.remove(MainActivity.this,id)')&&main.includes('VibrationLibrary.remove(MainActivity.this,id)'));
assert.ok(main.includes('settings.sound="soft"')&&main.includes('settings.vibrate=false')&&main.includes('pool.removeIf(id::equals)'));
assert.ok(githubApi.includes('data/sleep/materials/')&&githubApi.includes('素材仅允许上传到已验证的私有数据仓库')&&githubApi.includes('云端同名素材内容不同，未覆盖'));
assert.ok(cueLibrary.includes('pcm.delete()')&&cueLibrary.includes('original.delete()')&&vibrationLibrary.includes('static synchronized void remove'));

for(const id of ["sleepNightDecisionSummary","sleepNightDecisionHours","sleepNightDecisionReasons"]){
 assert.ok(html.includes('id="'+id+'"')&&sleep.includes('$("'+id+'")'),"Nightly report UI wired: "+id);
}
assert.ok(sleep.includes("renderNightDecisionReport(chosen)")&&sleep.includes("旧录音尚无独立策略报告"),"Nightly report keeps unknown legacy data distinct");
assert.ok(sessions.includes('meta.put("feedback_report_v1",feedbackReport')&&sessions.includes('"qualified_windows_v1"'),"Night report derived from actual stored evidence");
const exp=read("app/src/main/java/com/z2846852/bodytrace/FeedbackExperiment.java");
assert.ok(exp.includes('!trialId.equals(pending.optString("id"))')&&recorder.includes("experiment.executed(selected.trialId,success)"),"Stale completion cannot finish another trial");

assert.ok(recorder.includes("trace.addEnvelope")&&recorder.includes("block.trace.score")&&recorder.includes("n%30==0"),"Record-relative numeric trace is checkpointed independently of feedback");
assert.ok(recorder.includes('LiveSleepTrace.applyTo(session,cached)')&&sessions.includes('readLiveCheckpoint(context,id)'),"Persist and recover live traces without discarding partial scores");
assert.ok(recorder.includes("while(running||!captureDone||!inferenceQueue.isEmpty())"),"Stop drains captured inference windows without feedback");

assert.ok(main.includes(".setAction(SleepRecorderService.ACTION_STOP)")&&
 recorder.includes(".setAction(ACTION_STOP_NOTIFICATION)")&&
 recorder.includes("requestStop(SleepRecordingDfx.NONE,true)"),
 "UI, notification and service destruction must not share a stop origin");
assert.ok(recorder.includes("persistStopIntent(this,active,origin)")&&
 recorder.indexOf("persistStopIntent(this,active,origin)")<recorder.indexOf("running=false;",recorder.indexOf("persistStopIntent(this,active,origin)")),
 "Persist the explicit stop before stopping the capture");
assert.ok(recorder.includes("finishContainer(started,muxer::stop,this::releaseResources)"),
 "Muxer stop is a required part of successful finalization, not a best-effort cleanup");
