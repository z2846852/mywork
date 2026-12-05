// Zero-dependency tests for BodyTrace's inline WebView interactions.
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "app/src/main/assets/index.html"), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, "Embedded JavaScript should exist");
new vm.Script(script, {filename: "index.html script"}); // parse all embedded JS

const helpers = script.slice(script.indexOf("function loadRecommendation("),
  script.indexOf("function refreshExerciseRecommendation("));
assert.ok(helpers.startsWith("function loadRecommendation"));
const load = vm.runInNewContext(helpers + "\nloadRecommendation",{isFailedAttempt:r=>r.attempt_status==="failed"||String(r.reps).trim()==="0"});
const legacy = vm.runInNewContext(helpers + "\nhistoricalRecommendation",{isFailedAttempt:r=>r.attempt_status==="failed"||String(r.reps).trim()==="0"});
const repeatMax=vm.runInNewContext(helpers + "\nmaximumRepeatableLoad",{
 isFailedAttempt:r=>r.attempt_status==="failed"||String(r.reps).trim()==="0"
});
const maxRows=[
 {exercise_id:"row",session_date:"2026-11-20",load_kg:"45",reps:"8"},
 {exercise_id:"row",session_date:"2026-11-23",load_kg:"30",reps:"15"},
 {exercise_id:"row",session_date:"2026-11-24",load_kg:"70",reps:"1"},
 {exercise_id:"row",session_date:"2026-11-25",load_kg:"65",reps:"5"},
 {exercise_id:"row",session_date:"2026-11-25",load_kg:"90",reps:"7",attempt_status:"failed"},
 {exercise_id:"adductor",session_date:"2026-11-25",load_kg:"80",reps:"10"}
];
assert.deepEqual(JSON.parse(JSON.stringify(repeatMax(maxRows,"row"))),{
 amount:45,reps:8,isAssist:false,date:"2026-11-20"
},"R must ignore a 70x1 single and all completed sets with 5 or fewer reps");
maxRows.push({exercise_id:"row",session_date:"2026-11-26",load_kg:"45",reps:"9"});
assert.equal(repeatMax(maxRows,"row").reps,9,"R should use the latest set if max weights tie");
maxRows.push({exercise_id:"row",session_date:"2026-11-26",load_kg:"50",reps:"6"});
assert.equal(repeatMax(maxRows,"row").amount,50,"Exactly six completed reps qualify");
assert.equal(repeatMax(maxRows,"horizontal_bench"),null,
 "R must not borrow history from another exercise");
assert.equal(repeatMax([{exercise_id:"row",session_date:"2026-11-20",
 load_kg:"70",reps:"1"}],"row"),null,"No eligible history disables R");
assert.ok(html.includes('id="recordRestoreMax"')&&
 html.indexOf('id="recordRestoreMax"')<html.indexOf('id="recordKg"'),
 "R button must be compactly placed beside the weight label");
assert.ok(html.includes('id="e1rmTool"')&&!html.includes('id="e1rmTool" aria-label="估算最大力量与重量次数试算" hidden')&&
 html.indexOf('id="saveRecordOnly"')<html.indexOf('id="e1rmTool"')&&
 html.indexOf('id="e1rmTool"')<html.indexOf('id="recordAdvancedTools"'),
 "e1RM must be permanently visible above More Settings");

const demo = JSON.parse(fs.readFileSync(path.join(root, "data/demo/2026-11-17.json"), "utf8"));
const rows = demo.workouts.map(x => ({
  exercise_id: x.exercise_id,
  session_date: demo.date,
  load_kg: x.load_kg === undefined ? "" : String(x.load_kg),
  assistance_kg: x.assistance_kg === undefined ? "" : String(x.assistance_kg),
}));
function check(ex,expected) {
  assert.deepEqual(JSON.parse(JSON.stringify(load(rows,ex))),expected);
}
check("lateral_raise",{amount:27,reps:10,count:1,isAssist:false});
check("adductor",{amount:25,reps:10,count:1,isAssist:false});
check("row",{amount:27.5,reps:10,count:1,isAssist:false});
check("assisted_pullup",{amount:73,reps:10,count:1,isAssist:true});
assert.deepEqual(JSON.parse(JSON.stringify(legacy(rows,"lateral_raise"))),
 {amount:18,count:4,isAssist:false});
check("horizontal_bench",null);
const recent = Array.from({length:12},(_,i)=>({
  exercise_id:"row",session_date:"2026-10-"+String(i+1).padStart(2,"0"),
  load_kg:String(i+1),assistance_kg:""
}));
assert.deepEqual(JSON.parse(JSON.stringify(load(recent,"row"))),{amount:12,reps:10,count:1,isAssist:false});
assert.deepEqual(JSON.parse(JSON.stringify(legacy(recent,"row"))),{amount:7,count:10,isAssist:false});
const userChanges=rows.concat([
 {exercise_id:"lateral_raise",session_date:"2026-11-18",load_kg:"23",reps:"12"},
 {exercise_id:"lateral_raise",session_date:"2026-11-18",load_kg:"32",reps:"7",created_at:"2026-11-18T12:56:14+08:00"}
]);
assert.deepEqual(JSON.parse(JSON.stringify(load(userChanges,"lateral_raise"))),
 {amount:32,reps:7,count:1,isAssist:false});
assert.ok(html.includes('id="recordReps" type="number" min="0" max="200" step="1" inputmode="numeric" value="10" readonly'));
assert.ok(html.includes('id="recordSets" type="number" min="1" max="10"'));
assert.ok(html.includes('id="wheelCanvas"')&&html.includes('id="wheelOverlay"'));
assert.ok(html.includes('id="bodyEntryPanel"')&&html.includes('id="bodySaveMeasurement"'));
assert.ok(html.includes('id="workoutEditDate"')&&
  script.includes('session_date:correctedDate')&&
  script.includes('activeWorkoutEdit.source_date||activeWorkoutEdit.session_date'),
  "Historical workout date edits must keep their original source-day anchor");
const dateLogic=script.slice(script.indexOf("function refreshToday(){"),
 script.indexOf('window.addEventListener("focus",refreshToday);'));
assert.ok(dateLogic.startsWith("function refreshToday()"));
const dateFields=Object.fromEntries(["recordDate","intakeDate","foodDate","bodyEntryDate"]
 .map(id=>[id,{value:"2026-11-24"}]));
const recordStatus={hidden:false};
const historicalClasses=new Set();
dateFields.recordDate.classList={toggle:(name,flag)=>flag?historicalClasses.add(name):historicalClasses.delete(name)};
const flagLogic=script.slice(script.indexOf("function updateRecordDateFlag(){"),script.indexOf("\nupdateRecordDateFlag();"));
assert.ok(flagLogic.startsWith("function updateRecordDateFlag()"));
const dateScope={
 today:"2026-11-24",todayShanghai:()=>"2026-11-25",
 dateInputsAutoReset:Object.keys(dateFields),dateManuallyChosen:new Set(["foodDate"]),
 $:id=>id==="recordDateStatus"?recordStatus:dateFields[id],
 state:{calendarBrowsing:false,selected:"2026-11-24"},
 renderHeat(){},renderDay(){},
 window:{BodyTraceRenderFeatures(){}}
};
vm.runInNewContext(flagLogic+"\n"+dateLogic+"\nrefreshToday();",dateScope);
assert.equal(dateFields.recordDate.value,"2026-11-25");
assert.equal(dateFields.bodyEntryDate.value,"2026-11-25");
assert.equal(dateFields.foodDate.value,"2026-11-24",
 "Manual historical date must survive midnight");
assert.equal(dateScope.state.selected,"2026-11-25");
assert.equal(recordStatus.hidden,true,"Rollover clears historical-date warning");
assert.equal(historicalClasses.has("record-date-historical"),false);
dateFields.recordDate.value="2026-11-24";
vm.runInNewContext(flagLogic+"\nupdateRecordDateFlag();",dateScope);
assert.equal(recordStatus.hidden,false,"Manual historical date has visible warning");
assert.equal(historicalClasses.has("record-date-historical"),true);
assert.ok(html.includes('id="bodyWeightUnit"'));
assert.ok(html.includes('id="heatScroll"'));
// Selection follows indexData only in latest mode; executable sync/browsing cases below.
assert.ok(script.includes("if(dates.length&&!state.calendarBrowsing)state.selected=dates[dates.length-1]"));
const scrollHelper = script.slice(script.indexOf("function focusCalendarLatest()"),
  script.indexOf("function weight(r)"));
const scroll={scrollWidth:1200,clientWidth:300,scrollLeft:0};
vm.runInNewContext(scrollHelper+"\nfocusCalendarLatest();",{
  $:id=>id==="heatScroll"?scroll:null,requestAnimationFrame:callback=>callback()
});
assert.equal(scroll.scrollLeft,900);
// Basic body schematic + all action charts. No image rendering or forced 2D morphs.
const features=fs.readFileSync(path.join(root,"app/src/main/assets/features.js"),"utf8");
const native=fs.readFileSync(path.join(root,
  "app/src/main/java/com/z2846852/bodytrace/MainActivity.java"),"utf8");
const workoutEdits=fs.readFileSync(path.join(root,
  "app/src/main/java/com/z2846852/bodytrace/WorkoutEdits.java"),"utf8");
const dateProjector=fs.readFileSync(path.join(root,
  "app/src/main/java/com/z2846852/bodytrace/ViewProjector.java"),"utf8");
const githubApi=fs.readFileSync(path.join(root,
  "app/src/main/java/com/z2846852/bodytrace/GitHubApi.java"),"utf8");
assert.ok(native.includes('event.put("session_date",sessionDate)')&&
  workoutEdits.includes('revised.put("session_date",sessionDate)')&&
  dateProjector.includes('item.put("session_date", effectiveDate)')&&
  dateProjector.includes('counts.put(effectiveDate,')&&
  githubApi.includes('"action", "session_date", "load_key"'),
  "Workout date corrections must survive offline projection and GitHub upload");
const bodyCss=fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8");
assert.ok(html.indexOf('id="bodyTrendsPanel"')<html.indexOf('class="panel panel-avatar"'),
 "Body trend cards should precede the large body schematic");
assert.ok(html.indexOf('id="bodyEntryPanel"')>html.indexOf('class="panel panel-avatar"'),
 "Body editor should be below the body overview");
assert.match(bodyCss,/#page-body \.body-trend-grid\{display:grid;grid-template-columns:repeat\(2,/);
assert.equal((html.match(/id="bodyTrends"/g)||[]).length,1);
assert.equal((html.match(/id="bodyMetrics"/g)||[]).length,1);
assert.ok(script.includes("window.BodyTraceEditBodyMetric=function(key)"));
assert.ok(features.includes('weightJump.onclick=()=>window.BodyTraceEditBodyMetric?.("weight_kg")'));
assert.ok(features.includes("window.BodyTraceOpenBodyMetric=function(key)"));

const workflow=fs.readFileSync(path.join(root,".github/workflows/android.yml"),"utf8");
new vm.Script(features,{filename:"features.js"});
const wheel=fs.readFileSync(path.join(root,"app/src/main/assets/wheel.js"),"utf8");
new vm.Script(wheel,{filename:"wheel.js"});
assert.ok(wheel.includes("pointermove")&&wheel.includes("wheelCanvas"));
assert.ok(html.includes('id="bodyMuscleView"')&&html.includes('id="avatarStatLeft"')&&html.includes('id="avatarStatRight"'));
assert.ok(html.includes('id="avatarMeasureDate"')&&html.includes('id="bodyEntryPanel"'));
assert.ok(!html.includes('id="avatarPicture"')&&!html.includes('id="avatarWarpCanvas"'));
assert.ok(!html.includes('id="avatarImport"')&&!html.includes('id="bodyWarpEnabled"'));
assert.ok(!html.includes('id="analyticsExercise"')&&html.includes('id="strengthList"'));
assert.ok(features.includes("orderedExerciseGroups(state.rows)"));
assert.ok(features.includes("for(const [recentRank,group] of groups.entries())"));
assert.ok(features.includes("musclePaths")&&features.includes("drawMuscleMap()"));
assert.ok(native.includes('readUiAsset("wheel.js")')&&!native.includes('readAsset("avatar_morph.js")'));
const manifest=fs.readFileSync(path.join(root,"app/src/main/AndroidManifest.xml"),"utf8");

const apkUpdate=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/ApkUpdateManager.java"),"utf8");
const apkProvider=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/ApkInstallProvider.java"),"utf8");
const apkPatch=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/ApkDeltaPatch.java"),"utf8");
const apkBuilder=fs.readFileSync(path.join(root,"scripts/apk_delta.py"),"utf8");
assert.ok(manifest.includes('android.permission.REQUEST_INSTALL_PACKAGES'));
assert.ok(manifest.includes('android:name=".ApkInstallProvider"')&&
 manifest.includes('android:exported="false"')&&
 manifest.includes('android:grantUriPermissions="true"'));
assert.ok(apkUpdate.includes('getApplicationInfo().sourceDir'));
assert.ok(apkUpdate.includes('from_version_code')&&
 apkUpdate.includes('from_sha256')&&apkUpdate.includes('patch_sha256'));
assert.ok(apkUpdate.includes('ApkDeltaPatch.apply(installed,patchFile,staged)'));
assert.ok(apkUpdate.includes('if(!patched)')&&apkUpdate.includes('download(expectedUrl(tag,FULL)'));
assert.ok(apkUpdate.includes('validateApk(staged,targetVersion,fullDigest)'));
assert.ok(apkUpdate.includes('canRequestPackageInstalls()')&&
 apkUpdate.includes('Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES')&&
 apkUpdate.includes('Intent.ACTION_INSTALL_PACKAGE'));
assert.ok(apkPatch.includes('original.seek(offset)')&&
 apkPatch.includes('new InflaterInputStream(')&&
 apkPatch.includes('written!=newSize'));
assert.ok(apkProvider.includes('"/verified.apk".equals(uri.getPath())'));
assert.ok(apkProvider.includes('"r".equals(mode)')&&
 !apkProvider.includes('MODE_WRITE_ONLY'));
assert.ok(html.includes('id="checkApkVersion"')&&
 html.includes('id="checkApkUpdate"')&&
 html.includes('id="checkApkUpdate">检查并更新</button>')&&
 html.includes('id="apkInstalledVersion"')&&
 html.includes('id="apkLatestVersion"')&&
 html.includes('case "apk_update":'));
assert.ok(html.includes('class="apk-update-help"')&&
 html.includes('aria-label="版本历史及界面更新说明"')&&
 html.includes('class="apk-update-help-popup" id="uiUpdatePanel"'),
 "UI-only updates must live inside the APK panel help disclosure");
const uiHelpStart=html.indexOf('class="apk-update-help"');
const uiHelpEnd=html.indexOf('class="apk-version-row"',uiHelpStart);
assert.ok(uiHelpStart>0&&uiHelpEnd>uiHelpStart);
for(const action of ["checkUiUpdates","restartUiAfterUpdate","rollbackUiUpdate"])
 assert.ok(html.slice(uiHelpStart,uiHelpEnd).includes('id="'+action+'"'),
  "Advanced UI-only action must remain functional inside !: "+action);
assert.ok(!html.includes('<div class="panel" id="uiUpdatePanel">'),
 "UI-only updates must not occupy a standalone Settings panel");
assert.equal((html.match(/id="uiUpdatePanel"/g)||[]).length,1);

assert.ok(!html.includes('id="installPendingApk"'),
 "Only one APK update action should be displayed");
assert.ok(html.includes('function checkApkVersionManual()') &&
 html.includes('$("checkApkVersion").onclick=checkApkVersionManual')&&
 !html.includes('checkVersionOnSettingsEntry()')&&
 !html.includes('lastApkVersionCheck'),
 "GitHub version checks must be manually triggered, never on Settings navigation");
assert.ok(html.includes('id="checkApkVersionHelp"')&&
 html.includes('$("checkApkVersionHelp").onclick=checkApkVersionManual'),
 "The ! disclosure must expose an actual version check action");
assert.ok(html.includes('id="releaseHistoryList"')&&
 html.includes('id="loadReleaseHistory"')&&
 html.includes('case "release_history":')&&
 html.includes('BodyTraceNative.fetchReleaseHistory(releasePage+1)'),
 "Changelog must be on-demand in the ! disclosure");
const releaseHistoryJava=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/ReleaseHistory.java"),"utf8");
assert.ok(releaseHistoryJava.includes('releases?per_page=')&&
 releaseHistoryJava.includes('compare/')&&
 releaseHistoryJava.includes('MAX_RESPONSE=3*1024*1024'));
assert.ok(native.includes('fetchReleaseHistory(int page)')&&
 native.includes('fetchReleaseChanges(String previous,String current)')&&
 native.includes('put("state","local_version")'));
assert.ok(workflow.includes('release-commit-lines.txt')&&
 workflow.includes('--notes-file release-notes.md'),
 "Every new Release should describe real Git commits");
assert.ok(html.includes('if(!navigationTouched)'),
 "Native preference restore should not override a manual navigation");
const directUpdater=html.slice(html.indexOf('$("checkApkUpdate").onclick=()=>{'),
 html.indexOf('$("checkUiUpdates").onclick=()=>{'));
assert.ok(directUpdater.includes('BodyTraceNative.checkApkUpdate()')&&
 !directUpdater.includes('apkUpdateKnown')&&
 !directUpdater.includes('checkApkVersionManual()'),
 "Right-hand action must check and prepare directly without a left-hand prerequisite");
assert.ok(!html.includes('id="checkApkUpdate" disabled'),
 "One-click updater should be enabled at rest");
assert.ok(apkUpdate.includes('X-RateLimit-Remaining')&&
 apkUpdate.includes('Retry-After'),"APK updater must distinguish GitHub rate limiting");
assert.ok(fs.readFileSync(path.join(root,"app/src/main/java/com/z2846852/bodytrace/UiBundleManager.java"),"utf8")
 .includes('X-RateLimit-Remaining'),"UI updater must distinguish GitHub rate limiting");
assert.ok(fs.readFileSync(path.join(root,"app/src/main/java/com/z2846852/bodytrace/GitHubApi.java"),"utf8")
 .includes('GitHub API 请求额度耗尽'),"Private sync should distinguish quota exhaustion");
const releaseCache=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/GitHubReleaseCache.java"),"utf8");
assert.ok(releaseCache.includes('getSharedPreferences(PREFS,Context.MODE_PRIVATE)'));
assert.ok(releaseCache.includes('X-RateLimit-Reset')&&
 releaseCache.includes('Retry-After')&&releaseCache.includes('blocked_until'));
assert.ok(releaseCache.includes('new Snapshot(local,true,blocked)'));
assert.ok(releaseCache.includes('get(boolean forceRefresh)')&&
 releaseCache.includes('if(!forceRefresh&&local!=null'),
 "Manual version checks must bypass the 10-minute local cache");
assert.ok(apkUpdate.includes('new GitHubReleaseCache(context).get(true)'),
 "Explicit APK checks should use fresh metadata");
assert.ok(fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/UiBundleManager.java"),"utf8")
 .includes('new GitHubReleaseCache(context).get()'));
assert.ok(html.includes('BodyTraceNative.checkApkVersion()')&&
 html.includes('BodyTraceNative.checkApkUpdate()')&&
 html.includes('BodyTraceNative.installPendingApk()'));
assert.ok(html.includes('apkReady=true')&&html.includes('继续安装'),
 "The same update button must reopen a previously downloaded APK installer");
assert.ok(native.includes('checkApkVersion()')&&
 native.includes('checkApkUpdate()')&&
 native.includes('installPendingApk()')&&
 native.includes('apkUpdates.launchInstaller'));
assert.ok(native.includes('apkUpdates.checkVersionsOnly()')&&
 apkUpdate.includes('JSONObject checkVersionsOnly()'));
assert.ok(apkUpdate.includes('private JSONObject checkedRelease;')&&
 apkUpdate.includes('new GitHubReleaseCache.Snapshot(checkedRelease,false,0)')&&
 apkUpdate.includes('checkedRelease=release;'),
 "Do not fetch GitHub Release twice after a confirmed newer version");
assert.ok(html.includes('apkKnownNewer=evt.state==="update_available"')&&
 html.includes('apkKnownNewer?"更新":"检查并更新"'),
 "Right button shows direct Update when a newer release is already known");
assert.ok(native.includes('sendSyncHistory("history")')&&
 native.includes('last_success_ms')&&
 native.includes('last_attempt_ms')&&
 native.includes('syncWithHistory(token)')&&
 native.includes('if(success)edit.putLong("last_success_ms",System.currentTimeMillis())'),
 "Last successful GitHub data sync must persist across App restarts");
assert.ok(html.includes('id="lastSyncSettings"')&&
 html.includes('id="lastSyncHome"')&&
 html.includes('timeZone:"Asia/Shanghai"')&&
 html.includes('renderSyncHistory(evt);'),
 "Local UI must display accurate Beijing-time sync metadata");
assert.ok(native.includes('syncOnceOnFirstOpenToday()')&&
 native.includes('"last_attempt_date"')&&
 native.includes('LocalDate.now(BEIJING).toString()')&&
 native.includes('p.edit().putString("last_attempt_date",today).commit()'),
 "Sync should be attempted only on the first startup of each Beijing date");
assert.equal((native.match(/drainPending\(token\)/g)||[]).length,1,
 "Saving local workouts, measurements, meals and Raw must not upload immediately");
assert.equal((native.match(/syncExerciseCatalog\(token\)/g)||[]).length,1,
 "Exercise catalog changes must remain local until scheduled/manual sync");
const localOnlySaveBridge=native.slice(native.indexOf('saveCatalog(String catalogJson)'),
 native.indexOf('@JavascriptInterface public void sleepImport('));
assert.ok(!localOnlySaveBridge.includes('github.')&&
 !localOnlySaveBridge.includes('vault.read("token")'),
 "Local save bridges should do no GitHub I/O");
const gitLogSource=fs.readFileSync(path.join(root,
 "app/src/main/assets/git_log.js"),"utf8");
assert.ok(gitLogSource.includes('refreshButton.addEventListener("click",refresh)')&&
 !gitLogSource.includes('addEventListener("click",refresh);\n const settingsTab')&&
 !gitLogSource.includes('settingsTab.addEventListener("click",refresh)')&&
 !gitLogSource.includes('event.type==="status"&&event.connected'),
 "Viewing settings should never auto-fetch commit diffs");
const versionOnlyMethod=apkUpdate.slice(
 apkUpdate.indexOf('JSONObject checkVersionsOnly()'),
 apkUpdate.indexOf('synchronized JSONObject checkAndPrepare('));
assert.ok(versionOnlyMethod.includes('new GitHubReleaseCache(context).get(true)')&&
 !versionOnlyMethod.includes('download(')&&
 !versionOnlyMethod.includes('ApkDeltaPatch.apply(')&&
 !versionOnlyMethod.includes('Files.deleteIfExists('),
 "Version inspection must only fetch release metadata; never download APK/patch");
assert.ok(apkUpdate.includes('未确认最新版前不会下载旧缓存 APK'),
 "Updater must not install an unverified cached-release version");
assert.ok(html.includes('evt.state==="update_available"')&&
 html.includes('evt.state==="version_error"'));
assert.ok(apkBuilder.includes('MAX_PATCH_RATIO=0.85')&&
 apkBuilder.includes('MAX_LITERAL=1<<20'));
assert.ok(workflow.includes('scripts/test_apk_delta.py')&&
 workflow.includes('release-updates/BodyTrace-updates.json')&&
 workflow.includes('--max-versions 10'));


const sleepJS=fs.readFileSync(path.join(root,"app/src/main/assets/sleep.js"),"utf8");
new vm.Script(sleepJS,{filename:"sleep.js"});

const pitchSource=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/PitchDetector.java"),"utf8");
const phonemeSource=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/PhonemeProbe.java"),"utf8");
const vowelSource=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/VowelSpectrum.java"),"utf8");
const labNative=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/VoiceLabController.java"),"utf8");
const voiceLabJS=fs.readFileSync(path.join(root,
 "app/src/main/assets/voice_lab.js"),"utf8");
new vm.Script(voiceLabJS,{filename:"voice_lab.js"});
const voicePage=html.indexOf('id="page-voice"');
const sleepPage=html.indexOf('id="page-sleep"');
const settingsPage=html.indexOf('id="page-settings"');
assert.ok(sleepPage>=0&&voicePage>sleepPage&&settingsPage>voicePage,
 "Sound Lab must be a separate top-level tab, not nested in Sleep");
assert.ok(html.includes('data-page="voice"'),"Voice bottom tab missing");
assert.ok(!html.slice(sleepPage,voicePage).includes('id="voicePitchStart"'),
 "No microphone lab controls should remain inside the Sleep page");
for(const id of ["voicePitchView","voicePhonemeView","voicePitchTab",
 "voicePhonemeTab","voicePitchStart","voicePitchStop","voicePitchNote",
 "voicePitchHz","voicePitchCents","voicePitchChart","voicePitchGrid",
 "voicePitchTraces","voicePhonemeHold","voicePhonemeReport",
 "voicePhonemeSequence","voicePhonemeEnglish","voicePhonemePinyin"]){
 assert.ok(html.includes('id="'+id+'"'),"Sound lab control missing: "+id);
}
assert.ok(html.includes('role="tablist"')&&html.includes('role="tabpanel"'),
 "Pitch and phoneme features must be separate, accessible panels");
assert.ok(!html.includes('id="voiceLabCanvas"'),
 "Remove the blank white WebView Canvas; use a vector SVG instead");
assert.ok(native.includes('voiceLabStart(String requestedMode)')&&
 native.includes('voiceLabStop()')&&
 native.includes('voiceLabFinishPhoneme()')&&
 native.includes('VOICE_LAB_MIC_PERMISSION_REQUEST')&&
 native.includes('new VoiceLabController(this,this::reply,phoneModels)'));
assert.ok(labNative.includes('new AudioRecord(')&&
 labNative.includes('AudioRecord.READ_BLOCKING')&&
 labNative.includes('PitchDetector.analyze(window,RATE)')&&
 labNative.includes('PhonemeProbe.analyze(window,RATE,pitch)'));
assert.ok(labNative.includes('"pitch_sample"')&&
 labNative.includes('"phoneme_result"')&&
 labNative.includes('finishPhoneme()')&&
 labNative.includes('session.phraseLength')&&
 labNative.includes('LIMIT_SAMPLES=RATE*5'));
assert.ok(labNative.includes('boolean voiced=result.hz>0&&result.clarity>=0.78'),
 "Silence must not emit new pitch points or reset the last pitch");
assert.ok(!labNative.includes('SpeechRecognizer')&&
 !labNative.includes('RecognizerIntent')&&
 !labNative.includes('String transcript'));
assert.ok(labNative.includes('is_trained_phoneme_model')&&
 labNative.includes('false'));
assert.ok(pitchSource.includes('YIN_THRESHOLD')&&
 pitchSource.includes('Math.log(hz/440.0)'));
assert.ok(vowelSource.includes('"/i/"')&&vowelSource.includes('"/æ/"'));
assert.ok(phonemeSource.includes('"vowel_formants"')&&
 phonemeSource.includes('"fricative_spectral"'));
assert.ok(voiceLabJS.includes('if(!(hz>0)||!Number.isFinite(midi)||!pitchOn)return'),
 "Pitch must freeze when no voiced sample is detected");
assert.ok(voiceLabJS.includes('hold.addEventListener("pointerdown",down)')&&
 voiceLabJS.includes('hold.addEventListener("pointerup",up)')&&
 voiceLabJS.includes('bridge()?.voiceLabFinishPhoneme?.()'),
 "Phoneme recording must analyse on hold release");
assert.ok(voiceLabJS.includes('window.BodyTraceVoiceLab='));
assert.ok(!sleepJS.includes('liveRender(evt)'),
 "Sleep module must no longer contain voice lab UI code");
const uiBundler=fs.readFileSync(path.join(root,"scripts/build_ui_bundle.py"),"utf8");
const uiManager=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/UiBundleManager.java"),"utf8");
assert.ok(uiBundler.includes('"voice_lab.js"')&&
 uiManager.includes('"voice_lab.js"')&&
 native.includes('readUiAsset("voice_lab.js")'),
 "Bundled UI must include the separated Voice module");
assert.ok(workflow.includes('VoiceLabDspTest.java'));

const dictionary=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/PhoneticLexicon.java"),"utf8");
const dictionaryBuild=fs.readFileSync(path.join(root,
 "scripts/build_pronunciation_lexicon.py"),"utf8");
assert.ok(native.includes('voiceLabSetLanguage(String language)'));
assert.ok(labNative.includes('PhoneticLexicon.load(in)')&&
 labNative.includes('source.find(Arrays.asList(phones),7)')&&
 labNative.includes('result.put("word_matches",matches)'));
assert.ok(labNative.includes('.put("ipa",phone)')&&
 !labNative.includes('PhoneReferenceExamples.english(phone)'),
 "Neural phone observations must not be annotated with unrelated single-phone English words");
assert.ok(dictionary.includes('static String[] fromZipa')&&
 dictionary.includes('static double editDistance')&&
 dictionary.includes('class Match'));
assert.ok(dictionaryBuild.includes('open-dict-data/ipa-dict')&&
 dictionaryBuild.includes('skywind3000/ECDICT')&&
 dictionaryBuild.includes('en_US.txt')&&
 dictionaryBuild.includes('ecdict.csv'));
assert.ok(workflow.includes('test_pronunciation_lexicon.py')&&
 workflow.includes('build_pronunciation_lexicon.py')&&
 workflow.includes('PhoneticLexiconTest.java'));
const androidGradle=fs.readFileSync(path.join(root,"app/build.gradle"),"utf8");
assert.ok(androidGradle.includes("ensureOfflineLexicon")&&
 androidGradle.includes("scripts/build_pronunciation_lexicon.py")&&
 androidGradle.includes("dependsOn('ensureOfflineLexicon')")&&
 workflow.includes('Verify signed APK embeds the bilingual pronunciation dictionary')&&
 workflow.includes("assets/en_pronunciation_zh.tsv.gzdata")&&
 labNative.includes("APK 缺少英汉发音词典文件"),
 "Fail build if the generated bilingual pronunciation dictionary is missing");
for(const id of ["voiceWordMatches","voiceDictionaryNotice","voicePhonemeEnglishBox"]){
 assert.ok(html.includes('id="'+id+'"'),"Whole-word bilingual dictionary UI missing "+id);
}
assert.ok(voiceLabJS.includes('evt.word_matches')&&
 voiceLabJS.includes('match.zh')&&
 voiceLabJS.includes('bridge()?.voiceLabSetLanguage?.(lang)'));
assert.ok(!voiceLabJS.includes('candidate.english_words'),
 "Do not concatenate per-phone example words");

const modelPacks=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/PhoneModelPacks.java"),"utf8");
const neuralBridge=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/PhonemeNeuralEngine.kt"),"utf8");
const packScript=fs.readFileSync(path.join(root,
 "scripts/build_voice_model_packs.py"),"utf8");
const modelsWorkflow=fs.readFileSync(path.join(root,
 ".github/workflows/voice-models.yml"),"utf8");
for(const id of ["voiceModelsPanel","voiceModelsChoice","voiceModelsInstall",
 "voiceModelsDelete","voiceModelsRefresh","voicePhoneDisplay",
 "voiceModelsStatus","voicePhonemeUsedEngine","voicePhonemeEnglishBox",
 "voicePhonemePinyinBox"]){
 assert.ok(html.includes('id="'+id+'"'),"Model UI missing: "+id);
}
assert.ok(native.includes('voiceModelsInstall(String modelId)')&&
 native.includes('voiceModelsSelect(String modelId)')&&
 native.includes('voiceModelsDelete(String modelId)')&&
 native.includes('new PhoneModelPacks(this)'));
assert.ok(modelPacks.includes('releases/tags/voice-models-v1')&&
 modelPacks.includes('filesDir')===false&&
 modelPacks.includes('getFilesDir()')&&
 modelPacks.includes('sha256(zip)')&&
 modelPacks.includes('sha256(file)')&&
 modelPacks.includes('model.int8.onnx')&&
 modelPacks.includes('remove(modelDir(id))'));
assert.ok(labNative.includes('new PhonemeNeuralEngine().decode(')&&
 labNative.includes('"neural_ctc"')&&
 labNative.includes('"neural_error"'),
 "Neural runtime must be wired into full utterance analysis with explicit errors");
assert.ok(neuralBridge.includes('OfflineZipformerCtcModelConfig')&&
 neuralBridge.includes('OfflineRecognizer(')&&
 neuralBridge.includes('recognizer.decode(stream)')&&
 neuralBridge.includes('tokens'));
assert.ok(voiceLabJS.includes('voiceModelsInstall(id)')&&
 voiceLabJS.includes('voiceModelsDelete(id)')&&
 voiceLabJS.includes('evt.type==="voice_models"'));
assert.ok(modelPacks.includes('void installAll(Reporter listener)')&&
 modelPacks.includes('verifiedStamps')&&
 modelPacks.includes('dictionary_ready')&&
 modelPacks.includes('dictionary_entries')&&
 native.includes('phoneModels.installAll(MainActivity.this::reply)')&&
 voiceLabJS.includes('const id="all"')&&
 html.includes('下载缺失资源（全部模型）'),
 "Offline setup must check resources and offer a single install-all action");
assert.ok(packScript.includes('"anyspeech/zipa-small-crctc-300k"')&&
 packScript.includes('"anyspeech/zipa-small-crctc-500k"')&&
 packScript.includes('"anyspeech/zipa-small-crctc-ns-700k"'));
assert.ok(modelsWorkflow.includes('gh release create "$tag"')&&
 modelsWorkflow.includes('voice-models-v1')&&
 modelsWorkflow.includes('--latest=false'));
assert.ok(workflow.includes('fetch_sherpa_aar.sh'));


const sleepRecorder=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/SleepRecorderService.java"),"utf8");
const sleepAnalyzer=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/SleepAudioAnalyzer.java"),"utf8");
const sleepAnalysisService=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/SleepAnalysisService.java"),"utf8");
const sleepStore=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/SleepSessions.java"),"utf8");
const yamnet=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/SleepYamnetClassifier.java"),"utf8");
const appGradle=fs.readFileSync(path.join(root,"app/build.gradle"),"utf8");
const fetchModel=fs.readFileSync(path.join(root,"scripts/fetch_yamnet.sh"),"utf8");
assert.ok(yamnet.includes("SNORING=38, SNORT=41"));
assert.ok(yamnet.includes("Interpreter")&&yamnet.includes("float[][] output"));
assert.ok(yamnet.includes("STRIDE=16000")&&yamnet.includes("WINDOW=15600"));
assert.ok(yamnet.includes("interpreter.resizeInput(0,expected,true)"));
assert.ok(yamnet.includes("interpreter.allocateTensors()"));
assert.ok(yamnet.includes("current.length==1?new int[]{WINDOW}:new int[]{1,WINDOW}"));
assert.ok(!yamnet.includes("!(in.length==2&&in[0]==1&&in[1]==WINDOW)"));
const modelSpecTest=fs.readFileSync(path.join(root,"scripts/inspect_yamnet.py"),"utf8");
assert.ok(modelSpecTest.includes('data[4:8] == b"TFL3"'));
assert.ok(modelSpecTest.includes('out["shape"] == [1, 521]'));
assert.ok(sleepAnalyzer.includes("classifier.addSample(value)"));
assert.ok(sleepAnalyzer.includes("ai_snore_scores"));
assert.ok(sleepAnalyzer.includes('envelope.put("ai_speech_scores",classifier.speechResult(levels.size()))'));
assert.ok(yamnet.includes("SPEECH=0")&&yamnet.includes("speechScores.add("));
assert.ok(sleepAnalysisService.includes("EXTRA_REFRESH_SPEECH")&&
 sleepAnalysisService.includes("refreshSpeech&&"));
assert.ok(sleepStore.includes('envelope.put("ai_speech_scores",speechScores)'));
assert.ok(native.includes('answer.put("ai_speech_scores",speechScores)'));
assert.ok(native.includes('sleepAnalyzeSpeech(String sessionId'));
assert.ok(html.includes('<option value="speech">疑似梦话</option>')&&
 html.includes('id="sleepSpeechUpgrade"'));
assert.ok(sleepJS.includes('detectSnoreEvents(scores,scoreThreshold,minimum,gap)'));
assert.ok(sleepJS.includes('speechAvailable()')&&
 sleepJS.includes('bridge().sleepAnalyzeSpeech(selectedId'));
assert.ok(fs.readFileSync(path.join(root,"app/src/main/assets/sleep_visualization.js"),"utf8")
 .includes('result.ai_speech_scores'));
assert.ok(sleepAnalysisService.includes("aiScores==null"));
assert.ok(sleepStore.includes('envelope.put("ai_snore_scores",aiScores)'));
assert.ok(native.includes('answer.put("ai_snore_scores",aiScores)'));
assert.ok(appGradle.includes("tensorflow-lite:2.14.0"));
assert.ok(fetchModel.includes("10c95ea3eb9a7bb4cb8bddf6feb023250381008177ac162ce169694d05c317de"));
assert.ok(workflow.includes("Fetch and SHA256-verify offline YAMNet model"));
assert.ok(html.includes('id="sleepDetectionMode"'));
assert.ok(html.includes('id="sleepSnoreThreshold"'));
assert.ok(html.includes('id="sleepAiHighRecall"')&&html.includes('id="sleepAiStandard"'));
assert.ok(sleepJS.includes('setAiPreset(AI_HIGH_RECALL_SCORE,1)'),
 "High recall must refilter cached AI scores without decoding the original audio");
for(const field of ["page-sleep","sleepStart","sleepStop","sleepStatus",
 "sleepHistory","sleepAnalyze","sleepThreshold","sleepMinSeconds",
 "sleepGapSeconds","sleepAnalysis","sleepStopPlayback"]){
 assert.ok(html.includes('id="'+field+'"'),"Missing sleep field "+field);
}
assert.ok(html.includes('data-page="sleep"'),"Sleep tab should be selectable");
assert.ok(html.includes('id="sleepAudioToolbar"') &&
 html.includes('id="phoneSleepPanel"') &&
 html.includes('id="phoneSleepHistory"') &&
 html.includes('id="phoneSleepGrant"'),
 "Phone reports and one-line audio toolbar must exist");
const phoneToolbarStart=html.indexOf('id="sleepAudioToolbar"');
const phoneToolbarEnd=html.indexOf('id="sleepSelected"',phoneToolbarStart);
assert.ok(phoneToolbarStart>0&&phoneToolbarEnd>phoneToolbarStart);
for(const id of ["sleepSessionSelect","sleepStart","sleepStop","sleepImport","sleepCollectionDetails"])
 assert.ok(html.slice(phoneToolbarStart,phoneToolbarEnd).includes('id="'+id+'"'),
  "Audio browser action must appear on the same top row: "+id);
assert.equal((html.match(/id="sleepStart"/g)||[]).length,1,
 "No duplicate recording actions at bottom");
assert.ok(html.indexOf('id="phoneSleepPanel"')>
 html.indexOf('id="sleepVisualization"') &&
 html.indexOf('id="phoneSleepPanel"')<
 html.indexOf('id="vivoSleepPanel"'));
const usageHistory=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/PhoneSleepHistory.java"),"utf8");
const sleepInference=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/PhoneSleepInference.java"),"utf8");
assert.ok(manifest.includes('android.permission.PACKAGE_USAGE_STATS'));
assert.ok(native.includes('requestPhoneUsageAccess()') &&
 native.includes('phoneSleepReports()') &&
 native.includes('sendPhoneSleepReports()') &&
 native.includes('ACTION_USAGE_ACCESS_SETTINGS'));
assert.ok(usageHistory.includes('manager.queryEvents(0L,now+1L)'),
 "Must query all Android-retained events, not a rolling seven-day range");
assert.ok(!usageHistory.includes('now-7*86400000'));
assert.ok(usageHistory.includes('mergeStored(readStore())') &&
 usageHistory.includes('if(!records.containsKey(night.day))') &&
 usageHistory.includes('saveStore(records)'),
 "Persist old reports and only generate missing days");
assert.ok(usageHistory.includes('MAX_SCANNED')&&usageHistory.includes('truncated'),
 "A very large device event history must be bounded and disclosed");
assert.ok(sleepInference.includes('不等于真实睡眠') &&
 sleepInference.includes('SHUTDOWN')&&sleepInference.includes('MIN_GAP'));
assert.ok(sleepJS.includes('if(evt.type==="phone_sleep"){renderPhoneSleep(evt);return;}') &&
 sleepJS.includes('bridge().requestPhoneUsageAccess()') &&
 sleepJS.includes('bridge().phoneSleepReports()'));
assert.ok(workflow.includes('PhoneSleepInferenceTest.java'));


const vivoProbe=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/VivoSleepProbe.java"),"utf8");
assert.ok(manifest.includes('com.vivo.health.widget.permission'));
assert.ok(manifest.includes('com.vivo.health.provider')&&
 manifest.includes('<queries>'));
assert.ok(vivoProbe.includes('content://com.vivo.health.provider/sleep'));
assert.ok(vivoProbe.includes('PERMISSION_GRANTED') &&
 vivoProbe.includes('resolveContentProvider(AUTHORITY,0)') &&
 vivoProbe.includes('getContentResolver().query(URI,null,null,null,null)'));
assert.ok(vivoProbe.includes('ENTER_TIME')&&vivoProbe.includes('EXIT_TIME')&&
 vivoProbe.includes('TOTAL_DURATION')&&vivoProbe.includes('DEEP_SLEEP_DURATION'));
assert.ok(vivoProbe.includes('NO_DATA')&&vivoProbe.includes('NOT_GRANTED')&&
 vivoProbe.includes('UNSUPPORTED')&&vivoProbe.includes('PASS'));
assert.ok(!vivoProbe.includes('getSharedPreferences(') &&
 !vivoProbe.includes('http://')&&!vivoProbe.includes('https://'),
 "Private health read must not transmit or persist records by default");
assert.ok(native.includes('vivoSleepProbe()')&&
 native.includes('new VivoSleepProbe(MainActivity.this).read()'));
assert.ok(html.includes('id="vivoSleepPanel"')&&
 html.includes('id="vivoSleepRead"')&&
 html.includes('id="vivoSleepValues"')&&
 html.includes('id="vivoSleepResult"'));
assert.ok(sleepJS.includes('bridge().vivoSleepProbe()')&&
 sleepJS.includes('if(evt.type==="vivo_sleep"){renderVivoSleep(evt);return;}'));
assert.ok(sleepJS.includes('textContent=value')&&
 sleepJS.includes('timeZone:"Asia/Shanghai"'),
 "Read-only watch data must be rendered as text and use real local clock time");

for(const perm of ["RECORD_AUDIO","FOREGROUND_SERVICE_MICROPHONE",
 "FOREGROUND_SERVICE","WAKE_LOCK","POST_NOTIFICATIONS"]){
 assert.ok(manifest.includes('android.permission.'+perm),"Missing permission "+perm);
}
assert.ok(manifest.includes('android:foregroundServiceType="microphone"'));
assert.ok(manifest.includes('android:exported="false"'));
assert.ok(native.includes('readUiAsset("sleep.js")'));
for(const name of ["sleepStart()","sleepStop()","sleepStatus()","sleepAnalyze(",
 "sleepPlay(","sleepStopPlayback()","sleepDelete("]){
 assert.ok(native.includes(name),"Missing sleep native bridge "+name);
}
assert.ok(sleepRecorder.includes('startForeground(NOTIFICATION_ID,n,ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)'));
assert.ok(sleepRecorder.includes('MediaRecorder.AudioEncoder.AAC'));
assert.ok(sleepRecorder.includes('PowerManager.PARTIAL_WAKE_LOCK'));
assert.ok(sleepRecorder.includes('START_NOT_STICKY'),"Microphone must be user initiated, not auto-restored");
assert.ok(sleepAnalyzer.includes('MediaExtractor')&&sleepAnalyzer.includes('MediaCodec'));
assert.ok(sleepAnalyzer.includes('Math.sqrt((double)squareSum/count)/32768.0'));
assert.ok(sleepAnalyzer.includes('short[] pcmBlock=new short[8192]'));
assert.ok(sleepAnalyzer.includes('ShortBuffer')&&sleepAnalyzer.includes('samples.get(pcmBlock,0,n)'),
 "Bulk PCM processing should avoid per-sample ByteBuffer.getShort()");
assert.ok(sleepAnalyzer.includes('now-lastReport>=1500'),"Progress heartbeat should report liveness");
assert.ok(sleepAnalysisService.includes('startForeground('));
assert.ok(sleepAnalysisService.includes('FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING'));
assert.ok(sleepAnalysisService.includes('SleepSessions.write(this,session)'));
assert.ok(sleepAnalysisService.includes('sendBroadcast(intent)'));
assert.ok(sleepAnalysisService.includes('publishProgress(id,pct)'));
assert.ok(sleepAnalysisService.includes('NotificationManager'));
assert.ok(manifest.includes('android:name=".SleepAnalysisService"'));
assert.ok(manifest.includes('android.permission.FOREGROUND_SERVICE_MEDIA_PROCESSING'));
assert.ok(manifest.includes('android.permission.FOREGROUND_SERVICE_DATA_SYNC'));
assert.ok(native.includes('registerReceiver(sleepAnalysisReceiver'));
assert.ok(native.includes('SleepAnalysisService.ACTION_START'));
assert.ok(native.includes('analysis_running'));
for(const field of ['sleepAnalysisProgress','sleepAnalysisTrack','sleepAnalysisPercent',
  'sleepAnalysisStage']) assert.ok(html.includes('id="'+field+'"'));
assert.ok(sleepJS.includes('updateAnalysisProgress('));
assert.ok(sleepJS.includes('analysis_running'));
assert.ok(sleepAnalyzer.includes('if(highCount>=minimum)'));
assert.ok(sleepAnalyzer.includes('shortLevels.add(maxShort)'));
assert.ok(sleepAnalyzer.includes('shortWindowSamples'));
assert.ok(sleepStore.includes('short_levels_dbfs'));
assert.ok(sleepAnalysisService.includes('shortLevels==null'));
assert.ok(native.includes('answer.put("short_levels_dbfs",shortLevels)'));
assert.ok(html.includes('id="sleepMinSeconds" type="number" inputmode="numeric" min="1" max="120" step="1" value="2"'));
assert.ok(html.includes('id="sleepGapSeconds" type="number" inputmode="numeric" min="0" max="5" step="1" value="3"'));
assert.ok(sleepAnalyzer.includes('int maxGap'));
assert.ok(sleepStore.includes('AtomicFile'),"Sessions must save atomically");
assert.ok(sleepStore.includes('sleep_audio')&&sleepStore.includes('sleep_sessions'));
assert.ok(!sleepStore.includes('mcp__GitHub__')&&!sleepJS.includes('GitHub'),
 "Personal audio must not be uploaded to workout GitHub sync");
assert.ok(sleepJS.includes('detectCandidates('));
assert.ok(sleepJS.includes('estimateNoiseFloor('));
assert.ok(sleepJS.includes('DEFAULT_ABOVE_BACKGROUND=2.0'));
assert.ok(sleepJS.includes('setThreshold('));
assert.ok(sleepJS.includes('thresholdBySession'));
assert.ok(sleepJS.includes('sleepSessionSelect'));
assert.ok(sleepJS.includes('applyLiveFilters('));
assert.ok(!sleepJS.includes('$(field).addEventListener("change",()=>{if(analysis&&selectedId)analyze()'),
 "Filter changes must be instantaneous and MUST NOT schedule native decoding");
assert.ok(sleepJS.includes('window.bodyTraceReceive=function(evt)'));

assert.ok(!manifest.includes('android.intent.action.SEND'),"No stale image-share registration in schematic-only App");
assert.ok(native.includes("saveBatch(String batchJson)")&&native.includes("saveMeasurement(String measurementJson)"));
assert.ok(features.includes("bodyEdited")&&features.includes("saveMeasurement("));
// Semantic palette must be stable in ALL four views: chest coral, shoulder amber,
 // back blue, leg violet. APP controls/status keep their original green.
const colorTokens={胸:"#F28B82",肩:"#F2C66D",背:"#67B7F7",腿:"#B9A9DD"};
for(const [region,color] of Object.entries(colorTokens)){
 assert.ok(html.includes(region+':"'+color+'"'),"Missing shared region color: "+region);
 assert.ok(html.includes(color),"HTML theme must expose palette for all views");
}
assert.ok(html.includes('const regionThemeColors=Object.freeze('));
assert.ok(html.includes('id="recordRegionBadge"'));
assert.ok(html.includes('const byDay=summarizeHeatDays(filtered())'));
const calendarCore=fs.readFileSync(path.join(root,"app/src/main/assets/contribution-calendar.js"),"utf8");
assert.ok(calendarCore.includes('span.className="cell-quadrant"'));
assert.ok(!html.includes('grid-template-rows:repeat(7,13px)'));
const heatStart=script.indexOf("function summarizeHeatDays(");
const heatEnd=script.indexOf("// Date geometry,",heatStart);
assert.ok(heatStart>=0&&heatEnd>heatStart);
const heatFn=vm.runInNewContext(script.slice(heatStart,heatEnd)+"\nsummarizeHeatDays",{
 isFailedAttempt:r=>r.attempt_status==="failed"||String(r.reps).trim()==="0",
 primaryRegionForRow:r=>r.exercise_region||
  ({chest_press:"胸",lateral_raise:"肩",row:"背",
   leg_extension:"腿",adductor:"腿",custom_ar:"手臂"})[r.exercise_id]||"其他",
});
const quad=heatFn([
 {session_date:"2026-11-19",exercise_id:"chest_press"},
 {session_date:"2026-11-19",exercise_id:"lateral_raise"},
 {session_date:"2026-11-19",exercise_id:"row"},
 {session_date:"2026-11-19",exercise_id:"leg_extension"},
 {session_date:"2026-11-19",exercise_id:"adductor"},
 {session_date:"2026-11-19",exercise_id:"custom_ar"},
 {session_date:"2026-11-20",exercise_id:"custom_ar"},
 {session_date:"2026-11-18",exercise_id:"leg_extension",exercise_region:"背"},
 {session_date:"bad-date",exercise_id:"row"}
]);
assert.equal(quad.get("2026-11-19").total,6);
assert.deepEqual(JSON.parse(JSON.stringify(quad.get("2026-11-19").regions)),
 {胸:1,肩:1,背:1,腿:2});
assert.equal(quad.get("2026-11-19").other,1);
assert.equal(quad.get("2026-11-20").other,1);
assert.equal(quad.get("2026-11-18").regions["背"],1,
 "Explicit per-record region metadata must be preserved");
assert.ok(!quad.has("bad-date"));
const regionStart=script.indexOf("function primaryRegionForRow(");
const regionEnd=script.indexOf("const exerciseLabels=",regionStart);
const primaryRegion=vm.runInNewContext(
 script.slice(regionStart,regionEnd)+"\nprimaryRegionForRow",{
  majorRegions:["胸","肩","背","腿"],
  exerciseRegionById:{
   custom_shoulderpullpending:"背",custom_bothwaysquat:"腿",
   leg_extension:"腿",custom_arm:"手臂"
  }
});
assert.equal(primaryRegion({exercise_id:"custom_shoulderpullpending",exercise_region:"其他"}),"背",
 "Catalog correction must override stale Other in old lat pulldown record");
assert.equal(primaryRegion({exercise_id:"custom_bothwaysquat",exercise_region:"其他"}),"腿",
 "Both Way Squat must be leg even when legacy row says Other");
assert.equal(primaryRegion({exercise_id:"leg_extension",exercise_region:"背"}),"背",
 "Real explicit classifications must retain priority");
assert.equal(primaryRegion({exercise_id:"custom_arm"}),"");
assert.equal(primaryRegion({exercise_id:"custom_bicep",exercise:"肱二头肌",exercise_region:"其他"}),"肩");
assert.ok(features.includes('const region=categoryForRow(group.records.at(-1).row)||""'));
const targetStart=features.indexOf("const muscleTargets={");
const targetEnd=features.indexOf("const muscleLabels=",targetStart);
const targets=vm.runInNewContext(features.slice(targetStart,targetEnd)+"\nmuscleTargets");
for(const [ex,zone] of [
 ["custom_shoulderpullpending","背阔肌"],["custom_bodyweightpullup","背阔肌"],
 ["custom_hacksquat","股四头肌"],["custom_bothwaysquat","股四头肌"],
 ["custom_pectoralmachine","胸大肌"]]){
 assert.equal(targets[ex],zone,"Known custom exercise missing from anatomy classification: "+ex);
}
assert.ok(features.includes('const regions = ["胸","肩","背","腿"];'),
 "Macroscopic summary should expose only the four main categories");

const paletteStart=features.indexOf("function muscleMacroRegion(");
const paletteEnd=features.indexOf("function drawMuscleMap(",paletteStart);
const musclePalette=vm.runInNewContext(features.slice(paletteStart,paletteEnd)+
 "\n({muscleMacroRegion,muscleShade})",{regionThemeColors:colorTokens});
for(const [muscle,region] of [["胸大肌","胸"],["三角肌中束","肩"],
 ["背阔肌","背"],["髋内收肌群","腿"],["髋外展肌群","腿"],["股四头肌","腿"]]){
 assert.equal(musclePalette.muscleMacroRegion(muscle),region);
 assert.equal(musclePalette.muscleShade(muscle,1),colorTokens[region]);
}
assert.equal(musclePalette.muscleShade("股四头肌",0),"#28413a");
assert.ok(features.includes('const dashboardColors=regionThemeColors;'));
assert.ok(features.includes('fill:failure?"#F07780":plotColor')&&features.includes('stroke:plotColor'));
assert.ok(features.includes('fill.style.background=regionThemeColors[key]'));
const cssBefore=fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8");
for(const [selector,variable] of [["region-chest","--region-chest"],
 ["region-shoulder","--region-shoulder"],["region-back","--region-back"],["region-leg","--region-leg"]]){
 assert.ok(cssBefore.includes(".region-overview-card."+selector+"{--accent:var("+variable+")"));
}
// Saved workout data can be inspected on touch devices, not only SVG hover.
assert.ok(features.includes('hit.addEventListener("click",selectPoint)'));
assert.ok(features.includes('hit.addEventListener("keydown",event=>'));
assert.ok(features.includes('detail.textContent="已选："+hint+extra;'));
assert.ok(features.includes('const detail=document.createElement("div")'));
assert.ok(features.includes('hit=el("circle",{cx,cy,r:17,fill:"transparent"'));
assert.ok(features.includes('svg.append(point,hit)'));
assert.ok(features.includes('chart.append(svg,detail,recent)'));
assert.ok(cssBefore.includes(".strength-point-detail{"));
assert.ok(cssBefore.includes(".strength-point-hit{touch-action:manipulation;"));
// 0 reps is a failed attempt, not 0 kg, not a training set, never Epley 1RM.
const failureHelper=vm.runInNewContext(
 script.slice(script.indexOf("function isFailedAttempt("),
  script.indexOf("const regionThemeColors="))+"\nisFailedAttempt");
assert.equal(failureHelper({reps:"0",attempt_status:"failed"}),true);
assert.equal(failureHelper({reps:"8",attempt_status:"completed_with_pain"}),false);
assert.equal(failureHelper({reps:""}),false);
const future=load([{exercise_id:"shoulder_press",session_date:"2026-11-19",
 load_kg:"10",reps:"0",attempt_status:"failed"},
 {exercise_id:"shoulder_press",session_date:"2026-11-19",
 load_kg:"5",reps:"8",note:"手腕疼痛"}],"shoulder_press");
assert.equal(future.amount,5,"Failed load is not a recommendation");
assert.equal(future.reps,8);
assert.ok(html.includes('id="recordLoadBasis"'));
assert.ok(html.includes('id="recordNote"'));
assert.ok(html.includes("if(counts.failures)cell.dataset.failed="));
assert.ok(html.includes('if(isFailedAttempt(r)){day.failures='));
assert.ok(html.includes('load_basis:entry.load_basis||""'));
assert.ok(features.includes('cy=yVal(failure?v.load:numeric)'));
assert.ok(features.includes('fill:failure?"#F07780":plotColor'));
assert.ok(features.includes('const domain=tracked.concat(attempts)'));
assert.ok(features.includes('v.date_basis==="report_date"'));
assert.ok(features.includes('v.load_basis==="bodyweight"'));
assert.ok(html.includes('id="recordLoadBasis"'));
assert.ok(html.includes('<option value="bodyweight">'));
assert.ok(html.includes('<option value="unspecified">'));
assert.ok(!features.includes('cy=failure?194:yVal(numeric)'));
assert.ok(features.includes('红点按尝试重量定位'));
assert.ok(features.includes('if(isFailedAttempt(row))continue;'));
assert.ok(features.includes('if(label&&!isFailedAttempt(row)'));
const milestoneStart=features.indexOf("function findFailureMilestone(");
const milestoneEnd=features.indexOf("function renderStrengthPlot(",milestoneStart);
const findMilestone=vm.runInNewContext(
 features.slice(milestoneStart,milestoneEnd)+"\nfindFailureMilestone",
 {isFailedAttempt:failureHelper});
const failure={session_date:"2026-11-19",load:10,load_basis:"per_side",reps:0,attempt_status:"failed"};
const sequence=[
 failure,
 {session_date:"2026-11-23",load:10,load_basis:"machine",reps:4},
 {session_date:"2026-11-29",load:10,load_basis:"per_side",reps:1},
 {session_date:"2026-12-02",load:10,load_basis:"per_side",reps:3}
];
const milestone=findMilestone(sequence,failure);
assert.equal(milestone.date,"2026-11-29");
assert.equal(milestone.days,10);
assert.equal(findMilestone([failure],failure),null);
assert.equal(findMilestone(sequence,sequence[2]),null);
assert.ok(native.includes('result.put("attempt_status", "failed")'));
assert.ok(native.includes('result.put("load_basis", loadBasis)'));
assert.ok(native.includes('result.put("note", note)'));
const projector=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/ViewProjector.java"),"utf8");
assert.ok(projector.includes('item.put("attempt_status"'));
assert.ok(projector.includes('item.put("load_basis"'));
assert.ok(projector.includes('item.put("note"'));
const gh=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/GitHubApi.java"),"utf8");
assert.ok(gh.includes('"load_basis", "date_basis", "note", "source", "created_at"'));
// Direct top-level tabs; no nested Overview mode switching.
const navSection=html.slice(html.indexOf('<nav class="tabs"'),html.indexOf('</nav>')+6);
const tabNames=Array.from(navSection.matchAll(/data-page="([^"]+)"/g),m=>m[1]);
assert.deepEqual(tabNames,["home","analytics","record","body","sleep","voice","settings"]);
assert.ok(!html.includes('id="page-nutrition"')&&!html.includes('data-page="nutrition"'));
for(const id of ["overviewModeSwitch","overviewSummary","overviewTrends"])
 assert.ok(!html.includes('id="'+id+'"'),"Legacy nested overview: "+id);
const overviewSection=html.slice(html.indexOf('id="page-home"'),html.indexOf('id="page-analytics"'));
const trendsSection=html.slice(html.indexOf('id="page-analytics"'),html.indexOf('id="page-record"'));
for(const id of ["statDays","heatScroll","selectedDate","dayDetails","syncHome"])
 assert.ok(overviewSection.includes('id="'+id+'"'),"Home missing: "+id);
for(const id of ["trainingOverview","regionTrendGrid","strengthList","regionSummary"])
 assert.ok(trendsSection.includes('id="'+id+'"'),"Trends missing: "+id);
assert.ok(!overviewSection.includes('id="strengthList"'));
assert.ok(html.includes('BodyTraceNative.setUiNavigation(name)'));
assert.ok(html.includes('navigate(allowedMainPages.has(evt.last_main_page)?evt.last_main_page:"home",false)'));
assert.ok(native.includes('@JavascriptInterface public void setUiNavigation(String mainPage)'));
assert.ok(native.includes('.remove("overview_view").commit()'));
assert.ok(native.includes('lastPage="analytics"'));
// Tab scrolling uses document scroll offsets, not DOM Storage. Each tab
// restores its own location; transient floating buttons avoid fixed nav/save.
assert.ok(html.includes('id="pageScrollTop"')&&html.includes('id="pageScrollBottom"'));
assert.ok(html.includes('id="pageScrollShortcuts"'));
assert.ok(html.includes('id="strengthDetailExpander"'));
assert.ok(html.includes('setStrengthDetailExpanded?.(expanded)'));
assert.ok(html.includes('evt.strength_detail_expanded===true'));
assert.ok(html.includes('pageScrollDirty.has(name)'));
assert.ok(html.includes('rememberPageScroll(currentMainPage)'));
assert.ok(html.includes('document.addEventListener("visibilitychange"'));
assert.ok(native.includes('event.put("strength_detail_expanded"'));
assert.ok(native.includes('event.put("page_scroll_positions",scroll)'));
assert.ok(native.includes('@JavascriptInterface public void setStrengthDetailExpanded(boolean expanded)'));
assert.ok(native.includes('@JavascriptInterface public void setUiScrollPosition(String mainPage,int top)'));
assert.ok(native.includes('.putBoolean("strength_detail_expanded",expanded).commit()'));
assert.ok(!html.includes('window.scrollTo(0,0);'));
assert.ok(features.includes('if(evt.type==="local_saved"&&evt.event?.exercise_id)'));
assert.ok(features.includes('const exerciseId=evt.event.exercise_id;'));
assert.ok(features.includes('$("strengthDetailExpander").open=true;'));
assert.ok(features.includes('target.getBoundingClientRect().top+window.scrollY-14'));
assert.ok(features.includes('rememberPageScroll("analytics");'));
assert.ok(fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8")
 .includes('.page-scroll-shortcuts{position:fixed;'));
const navCode=script.slice(script.indexOf('let currentMainPage='),
 script.indexOf('function renderStatus(){'));
assert.ok(navCode.includes('function navigate(')&&navCode.includes('function rememberPageScroll('));
const fakeNodes={
 pageScrollShortcuts:{hidden:true},
 pageScrollTop:{hidden:true},
 pageScrollBottom:{hidden:true},
 strengthDetailExpander:{open:false,handlers:{},
  addEventListener(type,fn){this.handlers[type]=fn}}
};
const pageIds=["home","analytics","record","body","sleep","voice","settings"];
const fakePages=pageIds.map(name=>({id:"page-"+name,
 classList:{toggle(){}}}));
const fakeTabs=pageIds.map(page=>({dataset:{page},classList:{toggle(){}}}));
const pendingFrames=[],nativePrefs=[];
const fakeDocument={
 body:{dataset:{}},documentElement:{scrollHeight:3000,scrollTop:0},
 scrollingElement:{scrollHeight:3000},hidden:false,
 addEventListener(){},
 querySelectorAll(selector){return selector===".page"?fakePages:fakeTabs}
};
const fakeWindow={
 scrollY:0,innerHeight:800,
 BodyTraceNative:{
  setUiScrollPosition:(page,top)=>nativePrefs.push({page,top}),
  setUiNavigation:()=>{},
  setStrengthDetailExpanded:open=>nativePrefs.push({expanded:open})
 },
 addEventListener(){},
 scrollTo(a,b){this.scrollY=typeof a==="object"?a.top:b}
};
const fakeNav=vm.runInNewContext(navCode+"\n({navigate,pageScrollPositions,renderPageScrollShortcuts})",{
 document:fakeDocument,window:fakeWindow,BodyTraceNative:fakeWindow.BodyTraceNative,
 $:id=>fakeNodes[id],requestAnimationFrame:fn=>pendingFrames.push(fn)
});
function flushScrollFrames(){
 for(let i=0;i<16&&pendingFrames.length;i++){
  const jobs=pendingFrames.splice(0);
  jobs.forEach(job=>job());
 }
 assert.equal(pendingFrames.length,0,"Scroll update must not schedule infinite animation frames");
}
// Restoring the already-active home tab on app startup must work.
fakeNav.pageScrollPositions.set("home",135);
fakeNav.navigate("home",false);flushScrollFrames();
assert.equal(fakeWindow.scrollY,135);
fakeNav.navigate("analytics");flushScrollFrames();
fakeWindow.scrollY=345;
fakeNav.navigate("record");flushScrollFrames();
assert.equal(fakeNav.pageScrollPositions.get("analytics"),345);
fakeWindow.scrollY=625;
fakeNav.navigate("analytics");flushScrollFrames();
assert.equal(fakeWindow.scrollY,345,"Returning to trends restores its old offset");
assert.equal(fakeNav.pageScrollPositions.get("record"),625);
fakeNav.navigate("record");flushScrollFrames();
assert.equal(fakeWindow.scrollY,625,"Returning to records restores its independent offset");
assert.ok(nativePrefs.some(x=>x.page==="analytics"&&x.top===345));
assert.ok(nativePrefs.some(x=>x.page==="record"&&x.top===625));
fakeWindow.scrollY=0;fakeNav.renderPageScrollShortcuts();
assert.equal(fakeNodes.pageScrollTop.hidden,true);
assert.equal(fakeNodes.pageScrollBottom.hidden,false);
fakeWindow.scrollY=1100;fakeNav.renderPageScrollShortcuts();
assert.equal(fakeNodes.pageScrollTop.hidden,false);
assert.equal(fakeNodes.pageScrollBottom.hidden,false);
fakeWindow.scrollY=2200;fakeNav.renderPageScrollShortcuts();
assert.equal(fakeNodes.pageScrollBottom.hidden,true);
fakeNodes.strengthDetailExpander.open=true;
fakeNodes.strengthDetailExpander.handlers.toggle();
assert.ok(nativePrefs.some(x=>x.expanded===true));
fakeNodes.strengthDetailExpander.open=false;
fakeNodes.strengthDetailExpander.handlers.toggle();
assert.ok(nativePrefs.some(x=>x.expanded===false));
const receiverStart=features.indexOf("const originalReceive = window.bodyTraceReceive;");
const receiverEnd=features.indexOf("\nrenderAllFeatures();\nupdateFoodPreview();",receiverStart);
assert.ok(receiverStart>=0&&receiverEnd>receiverStart);
const receiverCode=features.slice(receiverStart,receiverEnd);
const savedExerciseTarget={
 dataset:{exerciseId:"row"},highlighted:false,
 getBoundingClientRect:()=>({top:360}),
 classList:{add(className){savedExerciseTarget.highlighted=className==="strength-exercise-jump-target"},
  remove(){}}
};
const savedDetail={open:false},saveFrames=[],jumpMemory=[];
const saveWindow={
 scrollY:60,bodyTraceReceive:()=>{},
 scrollTo(x,y){this.scrollY=y}
};
const savedReceiver=vm.runInNewContext(
 'let currentMainPage="record";const navigate=name=>{currentMainPage=name};\n'+
 receiverCode+'\n({trigger:window.bodyTraceReceive,page:()=>currentMainPage})',{
 window:saveWindow,
 $:id=>id==="strengthList"?
  {querySelectorAll:()=>[savedExerciseTarget]}:savedDetail,
 requestAnimationFrame:fn=>saveFrames.push(fn),
 setTimeout:()=>{},renderAllFeatures:()=>{},
 rememberPageScroll:page=>jumpMemory.push(page),
 refreshPageScrollShortcuts:()=>{},toast:()=>{}
});
savedReceiver.trigger({type:"local_saved",event:{exercise_id:"row"}});
for(let i=0;i<5&&saveFrames.length;i++){
 const jobs=saveFrames.splice(0);jobs.forEach(job=>job());
}
assert.equal(savedReceiver.page(),"analytics");
assert.equal(savedDetail.open,true,"Save must open individual exercise charts");
assert.equal(saveWindow.scrollY,406,"Scroll to saved exercise's individual chart");
assert.deepEqual(jumpMemory,["analytics"]);
assert.equal(savedExerciseTarget.highlighted,true);

const ergonomicCss=fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8");
assert.ok(ergonomicCss.includes('.tabs button{flex:1 1 0;min-width:0;max-width:none;min-height:48px'));
const bodySection=html.slice(html.indexOf('id="page-body"'),html.indexOf('id="page-voice"'));
for(const id of ["bodyNutritionSection","intakeDate","saveIntakeCheck","intakeCalendar","intakeCalendarScroll"])
 assert.ok(bodySection.includes('id="'+id+'"'),"Intake missing: "+id);
const legacyStart=bodySection.indexOf('<div id="nutritionLegacy" hidden aria-hidden="true">');
assert.ok(legacyStart>=0,"Hidden calorie tools missing");
for(const id of ["nutritionBars","foodList","saveNutrition","foodName"])
 assert.ok(bodySection.slice(legacyStart).includes('id="'+id+'"'),"Legacy food field missing: "+id);
assert.ok(html.includes('#nutritionLegacy[hidden]{display:none!important}'));
assert.ok(features.includes('document.querySelector(\'.tabs button[data-page="body"]\')'));
assert.ok(features.includes('renderIntakeCheckin();navigate("body");'));
assert.ok(bodySection.indexOf('id="bodyNutritionSection"')<bodySection.indexOf('class="panel panel-avatar"'));
assert.ok(bodySection.includes('class="intake-quick-controls"'));
assert.ok(bodySection.indexOf('id="intakeCalendar"')<bodySection.indexOf('id="intakeDate"'));
assert.ok(bodySection.indexOf('id="intakeDate"')<bodySection.indexOf('id="saveIntakeCheck"'));
assert.equal((bodySection.match(/class="panel nutrition-checkin-panel"/g)||[]).length,1);
assert.ok(ergonomicCss.includes('#page-body .intake-quick-controls{display:grid;'));
// Four daily subjective intake flags are independent from food calories and
// from muscle-region training activity. The latest save wins for each date.
for(const id of ["intakeDate","intakeCreatine","intakeProtein","intakeCarbs",
 "intakeSugarOil","saveIntakeCheck","intakeCalendar","intakeCalendarScroll"]){
 assert.ok(html.includes('id="'+id+'"'),"Missing nutrition check-in element "+id);
}
const nutritionCss=fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8");
for(const [key,color] of [["--intake-creatine","#B9A9DD"],
 ["--intake-protein","#EAF0F5"],["--intake-carbs","#62D5A2"],
 ["--intake-sugar-oil","#F28B82"]]){
 assert.ok(nutritionCss.includes(key+":"+color),
  "Nutrition flags must use requested color "+key);
}
const intakeStart=features.indexOf("function isIntakeCheckin(");
const intakeEnd=features.indexOf("function renderIntakeCalendar(",intakeStart);
assert.ok(intakeStart>=0&&intakeEnd>intakeStart);
const intakeHelpers=vm.runInNewContext(
 features.slice(intakeStart,intakeEnd)+"\n({isIntakeCheckin,latestIntakeByDate})");
const snapshots=[
 {id:"meal",date:"2026-11-19",food:"米饭",grams:200,kcal_per_100g:120},
 {id:"v1",entry_kind:"daily_checkin",date:"2026-11-19",
  created_at:"2026-11-19T12:00:00+08:00",
  intake_creatine:true,intake_protein_powder:true,intake_carbs:true,intake_sugar_oil:false},
 {id:"v2",entry_kind:"daily_checkin",date:"2026-11-19",
  created_at:"2026-11-19T12:05:00+08:00",
  intake_creatine:false,intake_protein_powder:true,intake_carbs:false,intake_sugar_oil:true},
 {id:"old",entry_kind:"daily_checkin",date:"2026-11-18",
  created_at:"2026-11-18T11:00:00+08:00",
  intake_creatine:true,intake_protein_powder:false,intake_carbs:false,intake_sugar_oil:false}
];
const latest=intakeHelpers.latestIntakeByDate(snapshots);
assert.equal(latest.size,2);
assert.equal(latest.get("2026-11-19").id,"v2",
 "Latest snapshot must override earlier checkboxes, including unchecking");
assert.equal(latest.get("2026-11-19").intake_creatine,false);
assert.equal(latest.get("2026-11-18").intake_creatine,true);
assert.equal(intakeHelpers.isIntakeCheckin(snapshots[0]),false);
assert.ok(features.includes('intakeDraftDirty&&!force&&intakeLoadedDate===date'),
 "Remote sync must not discard unsubmitted checkbox edits");
assert.ok(features.includes('entry_kind:"daily_checkin"'));
assert.ok(features.includes('BodyTraceNative.saveNutrition(JSON.stringify(event))'));
const nativeNutrition=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/MainActivity.java"),"utf8");
assert.ok(nativeNutrition.includes('if ("daily_checkin".equals(input.optString("entry_kind")))'));
assert.ok(nativeNutrition.includes('input.get(key) instanceof Boolean'));
const apiNutrition=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/GitHubApi.java"),"utf8");
assert.ok(apiNutrition.includes('"entry_kind", "intake_creatine", "intake_protein_powder"'));
assert.ok(apiNutrition.includes('"intake_carbs", "intake_sugar_oil"'));
const projectionNutrition=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/ViewProjector.java"),"utf8");
assert.ok(projectionNutrition.includes('if ("daily_checkin".equals(item.optString("entry_kind"))) continue;'));
// Workout correction is append-only, offline-safe and applied before charts.
const editing=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/WorkoutEdits.java"),"utf8");
const apiEdits=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/GitHubApi.java"),"utf8");
const projectorEdits=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/ViewProjector.java"),"utf8");
for(const word of ["workout_edits","workout_edit","target_id","editWorkout("]){
 assert.ok(native.includes(word),"Native workout edits missing "+word);
}
assert.ok(native.includes('if (!key.equals("workouts") && !key.equals("measurements")'));
assert.ok(native.includes('new String[]{"workouts", "measurements", "nutrition", "workout_edits"}'));
assert.ok(native.includes('plain.putPending(pending);')&&native.includes('plain.putDays(days);'));
assert.ok(apiEdits.includes('isWorkoutEdit ? "workout_edits" : "workouts"'));
assert.ok(apiEdits.includes('"target_id", "action", "load_key", "load_kg"'));
assert.ok(projectorEdits.includes('WorkoutEdits.apply(day.optJSONArray("workouts")'));
assert.ok(editing.includes('rows.remove(target);'));
assert.ok(editing.includes('UUID.nameUUIDFromBytes('));
assert.ok(editing.includes('rows.put(target,revised);'));
assert.ok(editing.includes('new JSONObject(source.toString())'));
assert.ok(editing.includes('if(reps==0)revised.put("attempt_status","failed")'));
assert.ok(html.includes('const recentDates=[...byDate.keys()].sort((a,b)=>b.localeCompare(a)).slice(0,10)'));
assert.ok(html.includes('r.exercise_id===exerciseId'));
assert.ok(html.includes('className="exercise-history"'));
assert.ok(html.includes('className="exercise-history-date"'));
assert.ok(html.includes('let activeWorkoutEdit=null'));
for(const id of ["workoutEditOverlay","workoutEditKg","workoutEditReps",
 "workoutEditCopies","workoutEditNote","workoutEditSave","workoutEditDelete",
 "workoutEditClose"]){
 assert.ok(html.includes('id="'+id+'"'),"Missing workout editor field: "+id);
}
assert.ok(html.includes('BodyTraceNative.editWorkout(JSON.stringify(payload))'));
assert.ok(html.includes('case "workout_edit_local_saved":{'));
assert.ok(features.includes('className="secondary mini strength-edit-action"'));
assert.ok(features.includes('editAction.onclick=()=>window.BodyTraceWorkoutEditor?.open(v)'));
const editStyle=fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8");
assert.ok(editStyle.includes('.workout-edit-overlay[hidden]{display:none!important}'));
assert.ok(editStyle.includes('.exercise-history-date-head{display:flex'));
// Sleep audio import uses SAF URI grants + streaming copy (not full-file RAM)
// and samples RMS/peak levels for whole-night waveforms.
const sleepVisualization=fs.readFileSync(path.join(root,
 "app/src/main/assets/sleep_visualization.js"),"utf8");
new vm.Script(sleepVisualization,{filename:"sleep_visualization.js"});

{
 const paths=[],dots=[],bars=[],nodes=new Map();
 const noop=()=>{};
 let pathPoints=[];
 const ctx={
  beginPath(){pathPoints=[];},moveTo(x,y){pathPoints.push(["M",x,y]);},
  lineTo(x,y){pathPoints.push(["L",x,y]);},
  stroke(){paths.push({color:this.strokeStyle,points:pathPoints});},
  arc(x,y){dots.push({color:this.fillStyle,x,y});},
  measureText(){return {width:35};},
  setTransform:noop,fillRect(x,y,w,h){bars.push({color:this.fillStyle,x,y,w,h});},
  strokeRect:noop,fillText:noop,setLineDash:noop,
  save:noop,restore:noop,rect:noop,clip:noop,fill:noop
 };
 const node=()=>({style:{},classList:{toggle:noop},getContext:()=>ctx,
  getBoundingClientRect:()=>({width:320}),append:noop,replaceChildren:noop,
  setAttribute:noop,addEventListener:noop});
 const doc={createElement:node,querySelectorAll:()=>[],getElementById(id){
  if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);
 }};
 doc.getElementById("sleepShowFeedbackMarkers").checked=true;
 const frames=[],window={addEventListener:noop};
 vm.runInNewContext(sleepVisualization,{window,document:doc,requestAnimationFrame:fn=>frames.push(fn)});
 const total=7200,values=Array(total).fill(-44);
 values[3591]=-46;values[3595]=-32;values[3596]=-34;values[3601]=null;values[3607]=-39;
 const scores=Array(total).fill(.02);scores[3596]=.81;
 const limits=Array(total).fill(-39);
 window.bodyTraceReceive({type:"sleep_analysis",id:"synthetic",background_dbfs:-44,
  threshold_dbfs:-37,detection_mode:"ai",ai_score_threshold:.60,
  levels_dbfs:values,short_levels_dbfs:values,ai_snore_scores:scores,events:[],
  feedback_events:[{kind:"cue",offset_ms:3596000,vibration:true}]});
 doc.getElementById("sleepShowReplayMarkers").checked=true;
 window.BodyTraceSleepVisual.setReplayPreview("synthetic",
  {ai:.60,rise:5,limits,markers:[{second:3596}]});
 const render=()=>{paths.length=0;dots.length=0;while(frames.length)frames.shift()();};
 const points=color=>paths.find(p=>p.color===color).points;

 render();
 const overview=points("#e8b66f");
 assert.ok(overview.some(p=>p[0]==="M"&&p[1]>160),"Do not bridge missing data inside a zoom bucket");
 assert.ok(overview.length<400,"Whole-night drawing must still downsample");
 const lowY=Math.max(...overview.map(p=>p[2])),highY=Math.min(...overview.map(p=>p[2]));
 const overviewAiY=Math.min(...points("#72b9ff").map(p=>p[2]));
 const [previewBar,soundBar,vibrationBar]=["#42d9ad","#f9c768","#c6a0ff"].map(c=>bars.find(p=>p.color===c));
 assert.equal(previewBar.x+previewBar.w/2,soundBar.x+soundBar.w,"Simulated and actual bars must align");
 assert.equal(soundBar.x+soundBar.w,vibrationBar.x,"The two real channels share one trigger position");
 assert.equal(previewBar.h,soundBar.h,"Both rows share the same loudness scale");
 assert.ok(Math.abs(previewBar.h-8.4)<.0001,"Height uses the pre-trigger second: 12 dB above background");
 assert.ok(previewBar.y+previewBar.h<soundBar.y,"Simulation occupies a separate row above actual");
 window.BodyTraceSleepVisual.focusFeedback(3596);render();
 const detail=points("#e8b66f");
 assert.equal(window.BodyTraceSleepVisual.state().span,60);
 assert.equal(detail.length,59,"One-minute zoom draws every valid second");
 assert.equal(highY,Math.min(...detail.map(p=>p[2])),"Zoom-out must retain the loudest sample");
 assert.equal(lowY,Math.max(...detail.map(p=>p[2])),"Zoom-out must retain the quietest sample");
 assert.equal(overviewAiY,Math.min(...points("#72b9ff").map(p=>p[2])),"Zoom-out must retain AI peaks");
}

assert.ok(sleepVisualization.includes("evt.short_levels_dbfs||evt.levels_dbfs"),
 "Locked Y axis must use short RMS instead of instantaneous peak outliers");
assert.ok(!sleepVisualization.includes("ctx.fillRect(x,top,markWidth,plotHeight)"),
 "Full-height event overlays hide the waveform and must not return");
assert.ok(sleepVisualization.includes("const baselineY=yAt(backgroundDb)"),
 "Event ribbon must stay close to the yellow RMS contour");
assert.ok(native.includes('readUiAsset("sleep_visualization.js")'));
assert.ok(native.includes("Intent.ACTION_OPEN_DOCUMENT"));
assert.ok(native.includes('choose.setType("audio/*")'));
assert.ok(native.includes('PICK_SLEEP_AUDIO_REQUEST=7204'));
assert.ok(native.includes('takePersistableUriPermission('),
 "Import needs permanent read-only document grants");
assert.ok(native.includes('extractor.setDataSource(this,uri,null)'),
 "Import should inspect source metadata without copying");
assert.ok(!native.includes('new FileOutputStream(dest)'),
 "Imported M4A must never be copied into app private files");
assert.ok(native.includes('getContentResolver().query(uri'));
assert.ok(native.includes('knownSize>SLEEP_IMPORT_MAX_BYTES'));
assert.ok(native.includes('reportedStart.trim()'));
assert.ok(native.includes('.put("audio_extension",ext)'));
assert.ok(native.includes('MediaExtractor extractor=new MediaExtractor()'));
assert.ok(native.includes('"sleep_imported"'));
assert.ok(native.includes('msg.put("copied",false)'));
assert.ok(native.includes('"sleep_removed"'));
assert.ok(native.includes('SleepSessions.configurePlayer('));
assert.ok(sleepStore.includes('configureExtractor('));
assert.ok(sleepStore.includes('configurePlayer('));
assert.ok(sleepStore.includes('source_uri'));
assert.ok(sleepStore.includes('external_file'));
assert.ok(sleepAnalysisService.includes('SleepAudioAnalyzer.decodeEnvelope('));
assert.ok(sleepAnalyzer.includes('decodeEnvelope(Context context,JSONObject session,IntConsumer progress)'));
assert.ok(sleepJS.includes('pendingAutoAnalyzeId'));
assert.ok(sleepJS.includes('const autoAnalysisAttemptedIds=new Set()'));
assert.ok(sleepJS.includes('if(target.levels_cached)readCachedIfAvailable(id)'));
assert.ok(sleepJS.includes('else if(!autoAnalysisAttemptedIds.has(id))'));
assert.ok(sleepJS.includes('evt.type==="sleep_recording_finished"'));
assert.ok(sleepJS.includes('evt.type==="sleep_exported"'));
assert.ok(native.includes('sleepExport(String sessionId)'));
assert.ok(native.includes('Intent.ACTION_CREATE_DOCUMENT'));
assert.ok(sleepRecorder.includes('put("audio_bytes",bytes)') &&
 sleepRecorder.includes('put("duration_ms",elapsed)'));
assert.ok(sleepRecorder.includes('sleep_recording_finished') &&
 sleepRecorder.includes('SleepAnalysisService.ACTION_EVENT'));
assert.ok(!sleepVisualization.includes('const barHeight=Math.round(clamp(maxScore,0,1)*24)'),
 "Remove the unrelated bottom-of-graph AI score bars");
assert.ok(html.includes('id="sleepSelectedFile"') &&
 html.includes('id="sleepAnalyzeHint"') &&
 html.includes('id="sleepRecordingResult"'));
assert.ok(html.includes('id="sleepTimeMode"')&&html.includes('id="sleepEditStart"')&&
 html.includes('id="sleepSaveStart"'));
assert.ok(html.includes('id="sleepEditStart" step="1"') &&
 html.includes('id="sleepImportStarted" step="1"'),
 "Recording time editors must preserve seconds in YYYYMMDD_HHMMSS filenames");
assert.ok(native.includes('sleepSetStartTime(String sessionId,String localStart)'));
assert.ok(native.includes('MediaMetadataRetriever.METADATA_KEY_DATE'));
assert.ok(native.includes('parseEmbeddedMediaDate('));
assert.ok(native.includes('SleepRecordingTime.infer('),
 "Resolve filename timestamp before trusting metadata DATE");
assert.ok(native.includes('filename_time_checked'),
 "Existing imported recordings need one-time filename correction");
assert.ok(native.includes('updateImportedTimeGuess(session)'),
 "Use cached results for the migrated recording without decoding");
assert.ok(native.includes('"user_supplied".equals(meta.optString("date_basis"))'),
 "Manual recording start must not be overwritten by inference");
const timeInference=fs.readFileSync(path.join(root,
 "app/src/main/java/com/z2846852/bodytrace/SleepRecordingTime.java"),"utf8");
assert.ok(timeInference.includes('FILENAME_END_MATCH="filename_media_end_match"'));
assert.ok(timeInference.includes('filenameStart+durationMillis'));
assert.ok(timeInference.includes('ZoneOffset.ofHours(8)'));
assert.ok(sleepJS.includes('"filename_media_end_match"'));
assert.ok(sleepJS.includes('"filename_inferred"'));
assert.ok(sleepStore.includes('!s.optBoolean("filename_time_checked",false)'),
 "Old imported recordings must be corrected even during in-progress AI analysis");
assert.ok(sleepStore.includes('SleepRecordingTime.infer('),
 "Metadata-only migration should not reopen 300 MB imported M4A");
assert.ok(sleepStore.includes('write(context,s)'),
 "Time correction must persist for next time the recording is selected");
assert.ok(sleepAnalysisService.includes('SleepSessions.loadMetadata(this,id)') &&
 sleepAnalysisService.includes('preciseDuration=latest.optLong("duration_ms",0)'),
 "AI finalization must re-read and retain newly corrected start times and durations");
assert.ok(sleepAnalysisService.includes('"filename_time_checked","media_date_checked"'),
 "AI cache persistence must not overwrite a concurrent filename-time migration");
assert.ok(native.includes('dateBasis="media_date_unverified"'));
assert.ok(sleepVisualization.includes('timeAxisMode=hasRecordingStart()?'));
assert.ok(sleepVisualization.includes('setTimeMode,'));
assert.ok(sleepVisualization.includes('formatTime:(seconds,id)=>'));
assert.ok(!sleepVisualization.includes('Small normalized model-score strip'));
assert.ok(html.indexOf('id="sleepAnalyze"')<html.indexOf('id="sleepVisualization"'));

assert.ok(sleepJS.includes('pendingRemoveId'));
assert.ok(sleepJS.includes('if(!analysisStarting&&!loadingCachedId)') ||
  sleepJS.includes('!analysisStarting&&!loadingCachedId'),
 "Do not unlock Analyze button while loading cached envelope");
assert.ok(sleepJS.includes('移出列表（保留原文件）'));
assert.ok(html.includes('id="sleepHelp"')&&
 html.includes('首次选择后在手机本地自动运行 AI')&&
 html.includes('文件名和媒体日期'),
 "Fixed instructions must be accessible behind the compact help control");
assert.ok(html.includes('<details id="sleepEditStartRow"') &&
 html.includes('<details class="sleep-import-time"'),
 "Infrequent time editors must collapse until needed");
assert.ok(html.includes('class="sleep-view-modes"')&&
 html.includes('id="sleepDetectionMode"')&&html.includes('id="sleepTimeMode"'),
 "Detector mode and clock mode must share a compact toolbar");
assert.ok(!html.includes('跨午夜会自动显示凌晨时间') &&
 !html.includes('默认累计2秒、允许3秒间隔'),
 "Static explanatory paragraphs must not occupy the workbench");
assert.ok(html.includes('id="sleepAiPresetHint" hidden') &&
 html.includes('id="sleepAnalyzeHint" class="sub" hidden'));
assert.ok(sleepJS.includes('$("sleepDetectorNote").hidden=!(missing||') &&
 sleepVisualization.includes('$("sleepTimeModeHint").hidden=!warning'),
 "Only dynamic warnings should stay visible during normal use");
assert.ok(sleepStore.includes('static File importedAudio('));
assert.ok(sleepStore.includes('"audio_extension"'));
assert.ok(sleepStore.includes('"original_name","duration_ms"'));
assert.ok(sleepAnalyzer.includes('decodeEnvelope(File input,IntConsumer progress)'));
assert.ok(sleepAnalyzer.includes('levels.add(dbfs(squares,count))'));
assert.ok(sleepAnalyzer.includes('peaks.add(peakDbfs(peak))'));
assert.ok(native.includes('answer.put("levels_dbfs",levels)'));
assert.ok(native.includes('answer.put("peak_levels_dbfs",peaks)'));
assert.ok(sleepAnalysisService.includes('session.put("peak_levels_dbfs",peaks)'),
 "Foreground analyzer must persist peak envelope locally");
assert.ok(html.includes('id="sleepImport"'));
assert.ok(html.includes('id="sleepImportStarted"'));
assert.ok(html.includes('id="sleepWaveCanvas"'));
assert.ok(html.includes('id="sleepHourlyActivity"'));
assert.ok(html.includes('id="sleepSoundStats"'));
assert.ok(sleepJS.includes('bridge().sleepImport('));
assert.ok(sleepJS.includes('events.slice(0,eventLimit)'));
assert.ok(sleepJS.includes('eventLimit+=80'));
assert.ok(sleepVisualization.includes('getContext("2d")'));
assert.ok(sleepVisualization.includes('requestAnimationFrame('));
assert.ok(sleepVisualization.includes('for(let px=0;px<plotWidth;px++)'));
assert.ok(sleepVisualization.includes('Math.max(240,Math.round(bounds.width||320))'));
assert.ok(sleepVisualization.includes('window.BodyTraceSleepVisual={'));
assert.ok(sleepVisualization.includes('pointerdown')&&sleepVisualization.includes('pointermove'));
assert.ok(fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8")
    .includes('#sleepWaveCanvas{width:100%;height:260px;display:block;touch-action:pan-y'));
assert.ok(sleepVisualization.includes('touchmove')&&sleepVisualization.includes('gesture.mode=Math.abs(dx)>Math.abs(dy)*1.25?"horizontal":"page"'));
assert.ok(sleepVisualization.includes('COLORS.threshold')&&sleepVisualization.includes('"#ff536d"'));
assert.ok(sleepVisualization.includes('axisById=new Map()'));
assert.ok(sleepVisualization.includes('gesture.mode==="vertical-pan"'));
assert.ok(sleepVisualization.includes('gesture.mode==="vertical-zoom"'));
assert.ok(sleepVisualization.includes('backgroundDb'));
assert.ok(sleepVisualization.includes('sleepPlaySequence('));
assert.ok(native.includes('sleepPlaySequence(String sessionId,'));
assert.ok(native.includes('playNextRange(')&&native.includes('setOnSeekCompleteListener'));
for(const id of ['sleepSkipQuiet','sleepPlaybackStatus','sleepPreviousEvent','sleepNextEvent',
 'sleepNoiseWarning','sleepNoiseHint','sleepSessionSelect','sleepThresholdDown',
 'sleepThresholdUp','sleepThresholdReset','sleepThresholdRelative','sleepBaselineLabel',
 'sleepQuickSummary','sleepLibraryCount','sleepEventCount'])assert.ok(html.includes('id="'+id+'"'),id);
assert.ok(html.includes('step="0.1"'));
assert.ok(html.indexOf('id="sleepAiStandard"')<html.indexOf('id="sleepFilterAdvanced"') &&
 html.indexOf('id="sleepFilterAdvanced"')<html.indexOf('id="sleepMinSeconds"') &&
 html.indexOf('id="sleepMinSeconds"')<html.indexOf('id="sleepWaveCanvas"'),
 "Manual duration/gap options belong in advanced filter above waveform");
assert.ok(html.indexOf('id="sleepWaveCanvas"')<html.indexOf('id="sleepPreviousEvent"') &&
 html.indexOf('id="sleepPreviousEvent"')<html.indexOf('id="sleepPlaySelection"') &&
 html.indexOf('id="sleepPlaySelection"')<html.indexOf('id="sleepNextEvent"') &&
 html.indexOf('id="sleepNextEvent"')<html.indexOf('id="sleepSkipQuiet"') &&
 html.indexOf('id="sleepSkipQuiet"')<html.indexOf('id="sleepThreshold"'),
 "Playback controls must follow waveform, before optional level threshold");
assert.ok(html.includes('id="sleepFilterAdvanced"') &&
 html.includes('id="sleepAiScoreControls" class="sleep-ai-score-controls" hidden'));
assert.ok(sleepJS.includes('$("sleepAiScoreControls").hidden=!active;'));
assert.ok(sleepJS.includes('" 段候选"'));
assert.ok(sleepJS.includes('classList.toggle("active",pressed)'));
assert.ok(fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8")
 .includes('#page-sleep .sleep-ai-presets button.active'));
assert.ok(html.includes('class="sleep-collection sleep-library-menu"'),
 "Audio collection is now a compact top-toolbar disclosure");
assert.ok(html.includes('<details class="sleep-events-details"'));
assert.ok(html.includes('<details class="sleep-extras"'));
assert.ok(fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8")
 .includes('#page-sleep #sleepWaveCanvas{height:208px}'));

assert.ok(!html.includes('data-page="raw"'),"Remove Raw from bottom tabs");
assert.ok(html.includes('id="rawSettingsAccordion"'));
assert.ok(html.indexOf('id="page-settings"')<html.indexOf('id="page-raw"'));
assert.ok(html.indexOf('id="page-raw"')<html.indexOf('</section>',html.indexOf('id="page-settings"')));
// Global default-on history visibility is persisted to Android SharedPreferences
// (not only in JS memory) and applies to ALL selected days/movements.
assert.ok(html.includes('id="toggleHistory"'));
assert.ok(html.includes('let showWorkoutHistory=true;'));
assert.ok(html.includes('if(showWorkoutHistory&&recentDates.length)'));
assert.ok(html.includes('case "ui_preferences":'));
assert.ok(html.includes('window.BodyTraceNative.setWorkoutHistoryVisible(showWorkoutHistory)'));
assert.ok(native.includes('getSharedPreferences("bodytrace_ui_prefs",MODE_PRIVATE)'));
assert.ok(native.includes('.getBoolean("show_workout_history",true)'));
assert.ok(native.includes('.edit().putBoolean("show_workout_history",visible).commit()'));
assert.ok(native.includes('sendUiPreferences();'));
assert.ok(native.includes('@JavascriptInterface public void setWorkoutHistoryVisible(boolean visible)'));
// Compact chrome, always reachable save, and distinct muscle categories.
const featureStyles=fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8");
assert.ok(html.includes('class="quick-head"')&&!html.includes('<h1>体迹'),
 "App chrome should be a single small line, not a tall page title");
assert.ok(html.includes('class="record-save-dock"')&&
 featureStyles.includes(".record-save-dock{position:fixed;"),
 "Save must be bottom-docked above the fixed navigation");
assert.ok(featureStyles.includes("env(safe-area-inset-bottom"),
 "Fixed action must account for device safe-area inset");
assert.ok(html.includes('id="trainingOverview"')&&html.includes('id="regionTrendGrid"'));
assert.ok(html.includes('id="trendStartDate"')&&html.includes('id="trendEndDate"'));
assert.ok(html.includes('id="trendAssistWeight"')&&html.includes('id="strengthDetailExpander"'));
assert.ok(html.includes('data-period="365"')&&html.includes('data-period="custom"'));
assert.ok(features.includes('function trendData(rows,from,end,bodyWeight=70)'));
assert.ok(features.includes('const assisted=row.exercise_id==="assisted_pullup"'));
assert.ok(features.includes('Math.max(0,bodyWeight-load)'));
assert.ok(features.includes('estimate=effective*(1+reps/30)'));
assert.ok(features.includes('group.days.set(day'));
assert.ok(features.includes('const x=day=>span===0?775:73+'));
assert.ok(features.includes('function trendRelativeIndex(value,reference,assisted,exerciseId="",goalEstimate=null)'));
assert.ok(!features.includes('const trendDisplayRegions='));
assert.ok(!features.includes('const trendRegionLanes='));
assert.ok(features.includes('const curveValues=all.map(group=>'));
assert.ok(features.includes('svg.setAttribute("data-axis-mode","all")'));
assert.ok(features.includes('const samples=curveValues.flatMap('));
assert.ok(features.includes('const trendMarkerStyles='));
assert.ok(features.includes('const trendDashStyles='));
assert.ok(features.includes('trendFocusKey=trendFocusKey===key&&!pt?null:key'));
assert.ok(!features.includes('clear.textContent="显示全部曲线"'));
assert.ok(features.includes('setFocus(null,null); // Empty plot = show all curves again.'));
assert.ok(featureStyles.includes('min-width:0!important;height:auto'));
assert.ok(html.includes('点击曲线高亮，点击空白恢复全部'));
assert.ok(features.includes('const trendColorShades='));
assert.ok(featureStyles.includes('.combined-trend-legend{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))'));
assert.ok(featureStyles.includes('text-overflow:ellipsis;text-align:center'));
assert.ok(!features.includes('combined-trend-legend-region'));
assert.ok(features.includes('const columns=trendLegendColumns(all);'));
assert.ok(features.includes('const maxRows=Math.max(...columns.map(items=>items.length))'));
assert.ok(features.includes('button.append(name,key)'));
assert.ok(features.includes('name.textContent=fullName;'));
assert.ok(features.includes('key.append(sample,svgMarker(group.marker,36,8,group.color,4.2));'));
assert.ok(features.includes('button.onclick=()=>setFocus(group.key,null);'));
assert.ok(features.includes('root.append(legend,details);'));
assert.ok(features.includes('help.className="combined-trend-help"'));
assert.ok(features.includes('if(syncUpper)focusTrendFromStrengthCard(ex,v.load_basis);'));
assert.ok(!html.includes('aria-label="胸肩背腿四个训练趋势图"'));
assert.ok(html.includes('id="muscleLegend"'));
const chartStart=features.indexOf("const dashboardRegions=");
const chartEnd=features.indexOf("const trendColorShades=",chartStart);
assert.ok(chartStart>=0&&chartEnd>chartStart);
const chartFuncs=vm.runInNewContext(features.slice(chartStart,chartEnd)+
 "\ncomputeRegionDashboard",{
  regionThemeColors:{胸:"#F28B82",肩:"#F2C66D",背:"#67B7F7",腿:"#B9A9DD"},
  isFailedAttempt:r=>r.attempt_status==="failed"||String(r.reps).trim()==="0",
  today:"2026-11-18",
  plus:(s,n)=>new Date(Date.parse(s+"T12:00:00Z")+n*86400000).toISOString().slice(0,10),
  parse:s=>new Date(s+"T12:00:00Z"),
  categoryForRow:r=>({
   adductor:"腿",abductor:"腿",chest_press:"胸",
   lateral_raise:"肩",row:"背"
  })[r.exercise_id],
  exerciseLabels:{adductor:"髋内收",abductor:"髋外展",chest_press:"胸推",
   lateral_raise:"侧平举",row:"划船"}
});
const chartStats=chartFuncs([
 {exercise_id:"adductor",session_date:"2026-11-18"},
 {exercise_id:"abductor",session_date:"2026-11-17"},
 {exercise_id:"chest_press",session_date:"2026-11-17"},
 {exercise_id:"lateral_raise",session_date:"2026-10-28"},
 {exercise_id:"row",session_date:"2026-10-18"},
 {exercise_id:"row",session_date:"2026-09-01"}
],"2026-11-18");
assert.deepEqual(Array.from(chartStats.cards,c=>c.region),["胸","肩","背","腿"]);
assert.deepEqual(Array.from(chartStats.cards,c=>c.total28),[1,1,0,2]);
assert.deepEqual(Array.from(chartStats.cards,c=>c.previous28),[0,0,1,0]);
assert.equal(chartStats.total28,4);
assert.equal(chartStats.activeDays,3);
assert.equal(chartStats.cards[3].last7,2);
assert.equal(chartStats.cards[2].last7,0);
assert.ok(features.includes('renderRegionDashboard();renderStrength();'),
 "The overview must refresh whenever training records refresh");

const trendPalettes=vm.runInNewContext(
 features.slice(features.indexOf('const trendColorShades='),
  features.indexOf('function renderRegionDashboard(){'))+
 '\ntrendColorShades',{});
assert.equal(new Set(Object.values(trendPalettes).flat()).size,
 Object.values(trendPalettes).flat().length);
const estimateJs=features.slice(features.indexOf('const trendColorShades='),
 features.indexOf('function renderRegionDashboard(){'));
const orderedColumns=vm.runInNewContext(estimateJs+'\ntrendLegendColumns',{
 dashboardRegions:["胸","肩","背","腿"]
});
const mockSeries=[
 {region:"背",name:"老划船",key:"back-old",points:[{date:"2026-11-01"}]},
 {region:"胸",name:"旧胸推",key:"chest-old",points:[{date:"2026-11-02"}]},
 {region:"腿",name:"深蹲",key:"leg-a",points:[{date:"2026-11-18"}]},
 {region:"胸",name:"新胸推",key:"chest-new",points:[{date:"2026-11-19"}]},
 {region:"背",name:"新划船",key:"back-new",points:[{date:"2026-11-20"}]},
 {region:"胸",name:"中间胸推",key:"chest-mid",points:[{date:"2026-11-15"}]}
];
assert.deepEqual(JSON.parse(JSON.stringify(orderedColumns(mockSeries).map(
 column=>column.map(group=>group.key)))),
 [["chest-new","chest-mid","chest-old"],[],["back-new","back-old"],["leg-a"]],
 "Columns stay fixed while each region is sorted by latest training");
const estimate=vm.runInNewContext(estimateJs+'\ntrendData',{
 dashboardRegions:["胸","肩","背","腿"],
 categoryForRow:r=>({hip_thrust:"腿",adductor:"腿",abductor:"腿",assisted_pullup:"背",
  chest_press:"胸"})[r.exercise_id]||"其他",
 targetForExercise:id=>({adductor:"髋内收肌群",abductor:"髋外展肌群"})[id]||null,
 exerciseLabels:{hip_thrust:"臀推",adductor:"内收",abductor:"外展",assisted_pullup:"辅助引体"},
 isFailedAttempt:r=>r.attempt_status==="failed"||String(r.reps)==="0",
 validNum:x=>x!==""&&x!==null&&x!==undefined&&Number.isFinite(Number(x)),
 regionThemeColors:{胸:"#F28B82",肩:"#F2C66D",背:"#67B7F7",腿:"#B9A9DD"}
});
const estimated=estimate([
 {exercise_id:"adductor",session_date:"2026-11-17",reps:10,load_kg:30},
 {exercise_id:"adductor",session_date:"2026-11-17",reps:5,load_kg:42},
 {exercise_id:"abductor",session_date:"2026-11-16",reps:10,load_kg:18},
 {exercise_id:"hip_thrust",session_date:"2026-11-18",reps:8,load_kg:70},
 {exercise_id:"assisted_pullup",session_date:"2026-11-18",reps:10,assistance_kg:70},
 {exercise_id:"assisted_pullup",session_date:"2026-11-20",reps:10,assistance_kg:60},
 {exercise_id:"assisted_pullup",session_date:"2026-11-21",reps:0,assistance_kg:50},
 {exercise_id:"hip_thrust",session_date:"2026-11-19",reps:20,load_kg:90}
],"2026-11-16","2026-11-22",70);
assert.equal(estimated.series.length,4);
assert.equal(estimated.series.find(s=>s.id==="adductor").points.length,1);
assert.equal(estimated.series.find(s=>s.id==="adductor").points[0].value,49);
assert.equal(estimated.series.find(s=>s.id==="assisted_pullup").points[0].value,0);
assert.ok(Math.abs(estimated.series.find(s=>s.id==="assisted_pullup").points[1].value-13.333)<.01);
assert.equal(estimated.ignored.failed,1);
assert.equal(estimated.ignored.highReps,1);
assert.equal(new Set(estimated.series.filter(s=>s.region==="腿").map(s=>s.color)).size,3);
const legStyles=estimated.series.filter(s=>s.region==="腿");
assert.equal(new Set(legStyles.map(s=>s.marker)).size,3);
assert.equal(new Set(legStyles.map(s=>s.dash)).size,3);
const visualModel=vm.runInNewContext(estimateJs+'\ntrendRelativeIndex',{Math});
assert.equal(visualModel(40,40,false),100);
assert.ok(visualModel(50,40,false)>100);
assert.ok(visualModel(30,40,false)<100);
assert.ok(visualModel(10,0,true)>100);
assert.ok(visualModel(42,40,false)-100>0,
 "Small improvements must be retained without tanh flattening");

const targetsStart=features.indexOf("const muscleTargets=");
const targetsEnd=features.indexOf("const musclePaths=",targetsStart);
assert.ok(targetsStart>=0&&targetsEnd>targetsStart);
const targetFor=vm.runInNewContext(features.slice(targetsStart,targetsEnd)+
 "\ntargetForExercise");
assert.equal(targetFor("adductor"),"髋内收肌群");
assert.equal(targetFor("abductor"),"髋外展肌群");
assert.equal(targetFor("leg_extension"),"股四头肌");
assert.equal(targetFor("prone_leg_curl"),"腘绳肌群");
assert.equal(targetFor("custom_unknown"),null,"Never infer muscle target of an unknown action");
const pathsStart=features.indexOf("const musclePaths=");
const pathsEnd=features.indexOf("function muscleMacroRegion(",pathsStart);
const anatomy=vm.runInNewContext(features.slice(pathsStart,pathsEnd)+"\nmusclePaths");
assert.ok(anatomy.front.some(([label])=>label==="髋内收肌群"));
assert.ok(anatomy.back.some(([label])=>label==="髋外展肌群"));
assert.ok(anatomy.front.some(([label])=>label==="股四头肌"));
assert.ok(anatomy.back.some(([label])=>label==="腘绳肌群"));

const github=fs.readFileSync(path.join(root,"app/src/main/java/com/z2846852/bodytrace/GitHubApi.java"),"utf8");
assert.ok(github.includes('isMeasurement ? "measurements"'));
const projection=fs.readFileSync(path.join(root,"app/src/main/java/com/z2846852/bodytrace/ViewProjector.java"),"utf8");
assert.ok(projection.includes('item.put("created_at"'));
assert.ok(html.includes('exerciseRegionById')&&html.includes('orderRecordOptionsByRecent(valid)'));
const catalogJS=fs.readFileSync(path.join(root,"app/src/main/assets/exercise_catalog.js"),"utf8");
new vm.Script(catalogJS,{filename:"exercise_catalog.js"});
// Action creation/removal were previously buried in the manager: ensure both
// now have explicit adjacent buttons directly under the exercise selector.
assert.ok(html.includes('id="quickAddExercise"'));
assert.ok(html.includes('id="manageExercises">管理 / 编辑动作'));
assert.ok(catalogJS.includes('$("quickAddExercise").onclick=()=>openManager(true)'));
assert.ok(catalogJS.includes('$("manageExercises").onclick=()=>openManager(false)'));
assert.ok(catalogJS.includes('if(typeof window.BodyTraceRenderFeatures==="function")window.BodyTraceRenderFeatures();'));
assert.ok(catalogJS.includes('indexData();'));

assert.ok(catalogJS.includes('option.textContent="【"+overviewGroup(entry.region)+"】"+entry.label'));
assert.ok(catalogJS.includes('compareUsage')&&catalogJS.includes('config.sort_mode==="region"'));
assert.ok(catalogJS.includes('const overviewGroup=region=>["胸","肩","背","腿"]'));
assert.ok(catalogJS.includes('indexData();')&&
 catalogJS.includes('window.BodyTraceRenderFeatures()')&&
 features.includes('window.BodyTraceRenderFeatures=renderAllFeatures;'),
 "Catalog sync must redraw through the exported feature callback");
assert.ok(!html.includes('<option value="手臂">')&&!html.includes('<option value="核心">')&&!html.includes('<option value="其他">'),
 "Record group selector must present four primary categories");
assert.ok(projection.includes('final String[] areas = {"胸","肩","背","腿","其他"};'));

assert.ok(catalogJS.includes('saveCatalog(JSON.stringify(config))'));
assert.ok(html.includes('id="recordSortMode"')&&html.includes('id="exerciseManager"'));
assert.ok(html.includes('id="recordGroup"')&&html.includes('id="resetTrainingDefault"'));
assert.ok(catalogJS.includes('sorted.filter(a=>overviewGroup(a.region)===group)'));
assert.ok(html.includes('id="gitLogList"')&&html.includes('id="refreshGitLog"'));
const gitLogJS=fs.readFileSync(path.join(root,"app/src/main/assets/git_log.js"),"utf8");
new vm.Script(gitLogJS,{filename:"git_log.js"});

// Git log renders every file's lines directly and uses textContent, not HTML injection.
const themeCSS=fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8");
assert.ok(themeCSS.includes(".git-diff-added{background:")&&
 themeCSS.includes(".git-diff-removed{background:"));
assert.ok(!gitLogJS.includes('createElement("details")')&&
 !gitLogJS.includes('item("summary"'));
const settingsHTML=html.slice(html.indexOf('id="page-settings"'),
 html.indexOf('</section>',html.indexOf('id="page-settings"')));
assert.ok(settingsHTML.indexOf('id="gitHistoryPanel"')<
 settingsHTML.indexOf('SECURE CONNECTION'),
 "Git log should come before GitHub authorization");
assert.ok(settingsHTML.indexOf('可视化 JSON')<
 settingsHTML.indexOf('SECURE CONNECTION'),
 "GitHub authorization belongs at the bottom of the page");
assert.ok(settingsHTML.indexOf('class="settings-sync-strip"')>=0 &&
 settingsHTML.indexOf('id="syncSettings"')<settingsHTML.indexOf('id="gitHistoryPanel"'),
 "The one-tap sync action must be ABOVE Git log as the first control on Settings");
assert.equal((html.match(/id="syncSettings"/g)||[]).length,1,
 "Settings must expose exactly one GitHub sync button");
assert.ok(settingsHTML.indexOf('id="disconnect"')>settingsHTML.indexOf('SECURE CONNECTION'),
 "Disconnect stays in the credential section at the bottom");
const syncStyle=fs.readFileSync(path.join(root,"app/src/main/assets/features.css"),"utf8");
assert.ok(syncStyle.includes('.settings-sync-strip{display:flex;'));
assert.ok(html.includes('<span class="ico">≡</span>日志</button>'));
function logElement(tag){
 return {tagName:tag,children:[],className:"",textContent:"",style:{},
  handlers:{},disabled:false,
  classList:{contains:()=>true},
  append(...children){this.children.push(...children)},
  replaceChildren(){this.children=[]},
  addEventListener(name,handler){this.handlers[name]=handler}
 };
}
const logNodes={
 gitLogList:logElement("div"),gitLogStatus:logElement("p"),
 refreshGitLog:logElement("button"),"page-settings":logElement("section")
};
const logTab=logElement("button");
let refreshCount=0;
const nativeLog={readGitLog:()=>refreshCount++};
const logContext={
 state:{connected:true},
 window:{BodyTraceNative:nativeLog,bodyTraceReceive(){}},
 BodyTraceNative:nativeLog,
 document:{
  getElementById:id=>logNodes[id],
  createElement:logElement,
  querySelector:selector=>selector.includes('data-page="settings"')?logTab:null
 }
};
vm.runInNewContext(gitLogJS,logContext);
assert.equal(logTab.handlers.click,undefined,
 "Opening settings must not issue a GitHub history request");
assert.equal(refreshCount,0);
logNodes.refreshGitLog.handlers.click();
assert.equal(refreshCount,1,"Only tapping Refresh reads the Git log");
logContext.window.bodyTraceReceive({type:"git_log",commits:[{
 sha:"1234567890123456789012345678901234567890",
 message:"record: add lateral raise",date:"2026-11-18T12:00:00+08:00",
 additions:2,deletions:1,files:[
  {filename:"data/daily/2026-11-18.json",status:"modified",additions:2,deletions:1,size_bytes:0,size_at:"after",
   patch:"@@ -1,2 +1,3 @@\n- old value\n+ new value\n+ <script>alert('x')</script>\n unchanged\n\\ No newline at end of file"},
  {filename:"data/raw_inbox/test.json",status:"added",additions:1,deletions:0,size_bytes:2097152,size_at:"after",patch:"",patch_truncated:false},
  {filename:"data/archive.json",status:"modified",additions:1,deletions:0,
   patch:"@@ -4 +4 @@\n+ sample",patch_truncated:true}
 ]
}]});
function descend(root){
 return [root,...root.children.flatMap(descend)];
}
const allLogNodes=descend(logNodes.gitLogList);
assert.equal(allLogNodes.filter(el=>el.tagName==="details").length,0,
 "Commit and file diffs must never be collapsed");
assert.equal(allLogNodes.filter(el=>el.className.includes("git-commit-file")).length,3);
assert.ok(allLogNodes.some(el=>el.className==="git-file-size"&&el.textContent.includes("0 B")));
assert.ok(allLogNodes.some(el=>el.className.includes("git-file-large")&&el.textContent.includes("2.00 MiB")));
assert.ok(allLogNodes.some(el=>el.className==="git-file-size"&&el.textContent.includes("大小未知")));
assert.ok(allLogNodes.some(el=>el.className.includes("git-diff-added")&&
 el.textContent==="+ new value"));
assert.ok(allLogNodes.some(el=>el.className.includes("git-diff-removed")&&
 el.textContent==="- old value"));
assert.ok(allLogNodes.some(el=>el.className.includes("git-diff-hunk")&&
 el.textContent.startsWith("@@")));
assert.ok(allLogNodes.some(el=>el.className.includes("git-diff-meta")&&
 el.textContent.startsWith("\\ No newline")));
assert.ok(allLogNodes.some(el=>el.className.includes("git-diff-added")&&
 el.textContent.includes("<script>")),"Untrusted diff must be assigned as plain text");
assert.ok(allLogNodes.some(el=>el.className==="git-diff-unavailable"&&
 el.textContent.includes("GitHub 未提供")));
assert.ok(allLogNodes.some(el=>el.className==="git-diff-unavailable"&&
 el.textContent.includes("截断")));
assert.equal(logTab.handlers.click,undefined);
assert.equal(refreshCount,1,"Reopening settings must not fetch again");
logNodes.refreshGitLog.handlers.click();
assert.equal(refreshCount,2,"Each explicit Refresh fetches fresh history");
assert.ok(github.includes('readRecentCommits(String token)'));
assert.ok(native.includes('void readGitLog()')&&native.includes('readUiAsset("git_log.js")'));
assert.ok(github.includes('currentSha.equals(expectedSha)'));
assert.ok(html.includes('id="manageExercises"')&&html.includes('id="addCustomExercise"'));
for(const id of ["leg_extension","leg_press","leg_press_45","barbell_bench","dumbbell_bench","front_raise","rear_delt_fly","face_pull"]){
 assert.ok(html.includes(id+":"),"Built-in action missing: "+id);
 assert.ok(native.includes('case "'+id+'"'),"Native action must accept: "+id);
}
assert.ok(native.includes('void saveCatalog(String catalogJson)'));
assert.ok(native.includes('syncExerciseCatalog(String token)'));
assert.ok(native.includes('custom_[a-z0-9]{8,32}'));
const store=fs.readFileSync(path.join(root,"app/src/main/java/com/z2846852/bodytrace/JsonStore.java"),"utf8");
assert.ok(store.includes('exercise_catalog.json'));
assert.ok(github.includes('readExerciseCatalog(String token)')&&github.includes('writeExerciseCatalog(String token'));
assert.ok(native.includes('readUiAsset("exercise_catalog.js")'));
assert.ok(workflow.includes("app:assembleRelease")&&workflow.includes("Load fixed public signing identity"));

const start=features.indexOf("function orderedExerciseGroups(rows){");
const end=features.indexOf("function renderStrength(){",start);
assert.ok(start>=0&&end>start,"recent-first sorting function missing");
const sorting=vm.runInNewContext(features.slice(start,end)+"\norderedExerciseGroups");
const sample=[
 {exercise_id:"row",session_date:"2026-11-17",created_at:"2026-11-17T11:00:00+08:00"},
 {exercise_id:"chest_press",session_date:"2026-11-15"},
 {exercise_id:"adductor",session_date:"2026-11-17",created_at:"2026-11-17T12:00:00+08:00"},
 {exercise_id:"lateral_raise",session_date:"2026-04-15"},
 {exercise_id:"row",session_date:"2026-11-01"}
];
assert.deepEqual(Array.from(sorting(sample),g=>g.id),[
 "adductor","row","chest_press","lateral_raise"
]);
assert.deepEqual(Array.from(sorting([]),g=>g.id),[]);
const mixedSources=[
 {id:"native-1",exercise_id:"chest_press",session_date:"2026-11-19",
  created_at:"2026-11-19T14:36:00+08:00",load_kg:"40",reps:"8"},
 {id:"manual-smith-1",exercise_id:"smith_bench",session_date:"2026-11-19",
  load_kg:"25",reps:"10"},
 {id:"manual-smith-2",exercise_id:"smith_bench",session_date:"2026-11-19",
  load_kg:"30",reps:"5",load_basis:"unspecified"},
 {id:"old-native",exercise_id:"row",session_date:"2026-11-18",
  created_at:"2026-11-18T22:00:00+08:00",load_kg:"45",reps:"10"}
];
const updated=sorting(mixedSources);
assert.deepEqual(Array.from(updated,g=>g.id),["smith_bench","chest_press","row"],
 "Rows appended on the same date must outrank older native timestamps");
assert.equal(updated[0].latestRow.id,"manual-smith-2",
 "Newest saved same-day set must be identified without created_at");
const compact=vm.runInNewContext(
 features.slice(features.indexOf("function compactStrengthSet("),
  features.indexOf("function renderStrength(){"))+"\ncompactStrengthSet",
 {validNum:x=>x!==""&&x!=null&&Number.isFinite(Number(x)),
  isFailedAttempt:r=>r.attempt_status==="failed"||String(r.reps).trim()==="0"});
assert.equal(compact(updated[0].latestRow,"smith_bench"),"30 kg × 5 次");
assert.ok(features.includes('const byDayPoints=new Map()'));
assert.ok(features.includes('const cx=pointX(v)'));
assert.ok(features.includes('pointSelectors[pointSelectors.length-1].select()'));
assert.ok(features.includes('strength-recent-sets'));
assert.ok(!features.includes('（重量标注待核实）'),
 "Unspecified recording basis must not overwhelm user-facing chart labels");

// Calendar browsing should not be reset to the latest date by an unrelated sync.
const indexStart=script.indexOf("function indexData(){");
const indexEnd=script.indexOf("// Date geometry,",indexStart);
assert.ok(indexStart>=0&&indexEnd>indexStart);
const indexNodes={statSets:{},statDays:{},statMovements:{},filter:element("select")};
const calendarState={
 rows:[
  {exercise:"Row",exercise_id:"row",session_date:"2026-11-01"},
  {exercise:"Leg Extension",exercise_id:"leg_extension",session_date:"2026-11-18"}
 ],
 selected:"2026-11-01",calendarBrowsing:true,filter:""
};
const renderFocus=[];
const calendarIndex=vm.runInNewContext(script.slice(indexStart,indexEnd)+"\nindexData",{
 state:calendarState,
 isFailedAttempt:r=>r.attempt_status==="failed"||String(r.reps).trim()==="0",
 $:id=>indexNodes[id],
 document:{createElement:element},
 exerciseRegionById:{row:"背",leg_extension:"腿"},
 orderRecordOptionsByRecent(){},refreshExerciseRecommendation(){},
 renderHeat:focus=>renderFocus.push(focus),renderDay(){}
});
calendarIndex();
assert.equal(calendarState.selected,"2026-11-01","Browsing old dates must survive syncing");
assert.equal(renderFocus.at(-1),false,"Do not scroll away from an old date");
calendarState.calendarBrowsing=false;
calendarIndex();
assert.equal(calendarState.selected,"2026-11-18","Latest mode should track fresh workouts");

// UI behavior regression: actual catalog controller under a minimal DOM.
assert.ok(html.includes('<option value="">全部动作</option>'));
assert.ok(html.includes('if(trainingFormDirty&&!force)return;'));
assert.ok(html.includes('if(dates.length&&!state.calendarBrowsing)'));
assert.ok(html.includes('state.calendarBrowsing=true;state.selected=day'));
assert.ok(html.includes('!exercise_id||'),"Cannot save when the selected action disappeared");
function element(tag="div"){
 return {
  tagName:tag,value:"",textContent:"",children:[],dataset:{},style:{},listeners:{},
  classList:{add(){},remove(){}},
  append(...items){this.children.push(...items)},
  replaceChildren(){this.children=[];this.value=""},
  addEventListener(kind,fn){this.listeners[kind]=fn},
  focus(){this.focused=true},scrollIntoView(){this.scrolled=true}
 };
}
const nodeIds=["recordGroup","recordExercise","recordSortMode","exerciseManageList",
 "suggestedLoad","manageExercises","quickAddExercise","closeExerciseManager","exerciseManager",
 "addCustomExercise","customActionName","customActionRegion","recordKg","recordReps",
 "recordSets","recordDate","weightLabel"];
const nodes=Object.fromEntries(nodeIds.map(id=>[id,element(
 ["recordGroup","recordExercise","recordSortMode"].includes(id)?"select":"div")]));
const catalogContext={
 state:{rows:[]},
 indexData(){},renderAllFeatures(){},
 document:{getElementById:id=>nodes[id],createElement:element},
 exerciseLabels:{chest_press:"Chest Press",lateral_raise:"Lateral Raise",
   row:"Seated Row",leg_extension:"Leg Extension"},
 exerciseRegionById:{chest_press:"胸",lateral_raise:"肩",row:"背",leg_extension:"腿"},
 recordExerciseTouched:false,weightEditedByUser:false,repsEditedByUser:false,
 trainingFormDirty:false,
 window:{BodyTraceNative:{saveCatalog(){}},bodyTraceReceive(){}},
 clearTrainingEdits(){this.trainingFormDirty=false;this.weightEditedByUser=false;this.repsEditedByUser=false},
 refreshExerciseRecommendation(force){if(force){nodes.recordKg.value="auto";nodes.recordReps.value="auto"}},
 toast(){}
};
// JS sees these as free functions, not methods, so bind explicitly.
catalogContext.clearTrainingEdits=()=>{
 catalogContext.trainingFormDirty=false;
 catalogContext.weightEditedByUser=false;
 catalogContext.repsEditedByUser=false;
};
catalogContext.BodyTraceNative=catalogContext.window.BodyTraceNative;
vm.runInNewContext(catalogJS,catalogContext);
const selectIds=()=>Array.from(nodes.recordExercise.children,item=>item.value);
assert.equal(nodes.recordGroup.value,"","Default muscle filter must be All");
catalogContext.state.rows=[
 {exercise_id:"row",session_date:"2026-11-01"},
 {exercise_id:"lateral_raise",session_date:"2026-11-17"},
 {exercise_id:"leg_extension",session_date:"2026-11-18"}
];
catalogContext.window.BodyTraceExerciseCatalog.refresh(catalogContext.state.rows);
assert.deepEqual(selectIds().slice(0,3),["leg_extension","lateral_raise","row"],
 "All movements should be sorted newest-first");
assert.equal(nodes.recordExercise.value,"leg_extension");
// While typing, a remote workout or catalog refresh must not switch action or override inputs.
catalogContext.trainingFormDirty=true;
catalogContext.recordExerciseTouched=true;
nodes.recordExercise.value="lateral_raise";
nodes.recordKg.value="32";nodes.recordReps.value="7";
catalogContext.state.rows.push({exercise_id:"row",session_date:"2026-11-19"});
catalogContext.window.BodyTraceExerciseCatalog.refresh(catalogContext.state.rows);
assert.equal(nodes.recordExercise.value,"lateral_raise");
assert.equal(nodes.recordKg.value,"32");assert.equal(nodes.recordReps.value,"7");
catalogContext.window.BodyTraceExerciseCatalog.apply({sort_mode:"region",custom:[],hidden:[]});
assert.equal(nodes.recordExercise.value,"lateral_raise");
assert.equal(nodes.recordKg.value,"32");assert.equal(nodes.recordReps.value,"7");
// Switching the group intentionally selects the latest in that group.
catalogContext.trainingFormDirty=false;
nodes.recordGroup.value="腿";nodes.recordGroup.listeners.change();
assert.deepEqual(selectIds(),["leg_extension"]);
assert.equal(nodes.recordExercise.value,"leg_extension");
// A hidden exercise must not turn an in-progress draft into a different exercise.
catalogContext.trainingFormDirty=true;
catalogContext.recordExerciseTouched=true;
nodes.recordKg.value="35";nodes.recordReps.value="12";
catalogContext.window.BodyTraceExerciseCatalog.apply({
 sort_mode:"recent",custom:[],hidden:["leg_extension"]
});
assert.equal(nodes.recordExercise.value,"");
assert.equal(nodes.recordKg.value,"35");
catalogContext.window.BodyTraceExerciseCatalog.refresh(catalogContext.state.rows);
assert.equal(nodes.recordExercise.value,"");
assert.equal(nodes.recordReps.value,"12");
// Functional test for new easy-to-find per-exercise add button.
catalogContext.trainingFormDirty=false;
catalogContext.recordExerciseTouched=false;
nodes.recordGroup.value="背";
nodes.quickAddExercise.onclick();
assert.equal(nodes.exerciseManager.hidden,false);
assert.equal(nodes.customActionRegion.value,"背");
assert.equal(nodes.customActionName.focused,true);
nodes.customActionName.value="坐姿划船 · 用户自建";
nodes.addCustomExercise.onclick();
const newId=nodes.recordExercise.value;
assert.ok(newId.startsWith("custom_"));
assert.equal(catalogContext.window.BodyTraceExerciseCatalog.region(newId),"背");
assert.ok(selectIds().includes(newId));
assert.equal(catalogContext.window.BodyTraceExerciseCatalog.getConfig().custom.length,1);
// Rename and regroup without changing the existing action ID.
const editRow=nodes.exerciseManageList.children.find(x=>x.dataset.exerciseId===newId);
editRow.children.at(-1).children.find(b=>b.textContent==="编辑").onclick();
const editor=nodes.exerciseManageList.children.find(x=>x.dataset.exerciseId===newId).children.at(-1);
editor.children[0].value="肱二头肌弯举";editor.children[1].value="肩";
editor.children.find(b=>b.textContent==="保存").onclick();
assert.equal(nodes.recordExercise.value,newId);
assert.equal(nodes.recordGroup.value,"肩");
assert.equal(catalogContext.window.BodyTraceExerciseCatalog.region(newId),"肩");
assert.equal(catalogContext.window.BodyTraceExerciseCatalog.label(newId),"肱二头肌弯举");
// Removing the self-created movement is a catalog operation, not a workout deletion.
nodes.manageExercises.onclick();
const selectedManagerRow=nodes.exerciseManageList.children.find(x=>x.dataset.exerciseId===newId);
assert.ok(selectedManagerRow&&selectedManagerRow.scrolled);
const removeFrom=row=>row.children.at(-1).children.find(b=>b.textContent==="删除"||b.textContent==="确认删除");
removeFrom(selectedManagerRow).onclick();
const confirmationRow=nodes.exerciseManageList.children.find(x=>x.dataset.exerciseId===newId);
removeFrom(confirmationRow).onclick();
assert.equal(catalogContext.window.BodyTraceExerciseCatalog.getConfig().custom.length,0);
assert.ok(!selectIds().includes(newId));
catalogContext.window.BodyTraceExerciseCatalog.apply({custom:[{id:"custom_bicepcurl",label:"肱二头肌",region:"其他"},{id:"custom_unknownx",label:"旧动作",region:"其他"}],hidden:[],overrides:[{id:"row",label:"修改划船",region:"肩"}]});
assert.equal(catalogContext.window.BodyTraceExerciseCatalog.region("custom_bicepcurl"),"肩");
assert.equal(catalogContext.window.BodyTraceExerciseCatalog.region("row"),"肩");
assert.equal(catalogContext.window.BodyTraceExerciseCatalog.label("row"),"修改划船");
assert.ok(!selectIds().includes("custom_unknownx"));
assert.ok(nodes.exerciseManageList.children.some(x=>x.dataset.exerciseId==="custom_unknownx"));
console.log("BodyTrace UI tests passed: catalog recent/region sorting, add/hide/restore/delete actions, leg extension, body schematic, wheel and fixed Release signing.");


// Sleep UX regression: an imported document is analyzed once, stale status
// refreshes cannot reenable buttons, and cached waveforms require no second decode.
{
  const sleepNodes=new Map(), calls={decode:[],cached:[],delete:[]};
  function node(tag="div"){
    return {
      tagName:tag, value:"",textContent:"",children:[],hidden:false,disabled:false,
      classList:{add(){},remove(){},toggle(){}},
      append(...items){this.children.push(...items)},
      replaceChildren(){this.children=[]},
      addEventListener(name,fn){this.handlers??={};this.handlers[name]=fn},
      focus(){}
    };
  }
  const el=id=>{
    if(!sleepNodes.has(id))sleepNodes.set(id,node());
    return sleepNodes.get(id);
  };
  el("sleepThreshold").value="-40";
  el("sleepMinSeconds").value="5";
  el("sleepGapSeconds").value="1";
  const sleepWindow={
    bodyTraceReceive(){},
    BodyTraceNative:{
      sleepAnalyze(...args){calls.decode.push(args)},
      sleepReadCached(...args){calls.cached.push(args)},
      sleepDelete(id){calls.delete.push(id)},
      sleepExport(id){calls.exported??=[];calls.exported.push(id)},
      sleepSetStartTime(...args){calls.dateUpdates??=[];calls.dateUpdates.push(args)},
      sleepStatus(){}
    }
  };
  const sleepContext={
    window:sleepWindow,
    document:{getElementById:el,createElement:node,querySelector:()=>node()},
    toast(){}
  };
  vm.runInNewContext(sleepJS,sleepContext);
  const input={id:"imported_doc",status:"completed",external_file:true,
    source:"saf-document",duration_ms:28800000,bytes:419430400,
    original_name:"8h.m4a",levels_cached:false,started_ms:1795090000000};
  sleepWindow.bodyTraceReceive({type:"sleep_imported",id:input.id,bytes:input.bytes});
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:false,sessions:[input]});
  assert.equal(calls.decode.length,1,"Import should start first analysis automatically");
  assert.equal(el("sleepAnalyze").disabled,true);
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:false,sessions:[input]});
  assert.equal(calls.decode.length,1,"Queued status must not restart analysis");
  assert.equal(el("sleepAnalyze").disabled,true,"Stale status must not unlock button");
  sleepWindow.bodyTraceReceive({type:"sleep_analysis_progress",
    id:input.id,percent:7,updated_ms:1795090000000});
  assert.equal(el("sleepAnalysisTrack").value,7);
  assert.equal(el("sleepAnalysisProgress").hidden,false);
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:true,analysis_id:input.id,analysis_percent:9,sessions:[input]});
  assert.equal(el("sleepAnalyze").disabled,true);
  // The service finished while the UI missed its tiny completion broadcast;
  // status + saved envelope must recover the chart without re-decoding M4A.
  const cached={...input,levels_cached:true};
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:false,sessions:[cached]});
  assert.equal(calls.cached.length,1,"Completed envelope should load from local cache");
  assert.equal(calls.decode.length,1,"Do not re-decode after completed work");
  assert.equal(el("sleepAnalyze").disabled,true,"Cache read should lock the button");
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:false,sessions:[cached]});
  assert.equal(calls.cached.length,1,"Concurrent status must not duplicate cache fetch");
  assert.equal(el("sleepAnalyze").disabled,true);
  const results={type:"sleep_analysis",id:input.id,started_ms:1795090000000,
    total_seconds:2,threshold_dbfs:-40,minimum_seconds:5,
    events:[],levels_dbfs:[-50,-20],peak_levels_dbfs:[-43,-10],
    short_levels_dbfs:[-49,-19],ai_snore_scores:[0.02,0.88],
    ai_model:"yamnet-classification-v1"};
  sleepWindow.bodyTraceReceive(results);
  assert.equal(el("sleepThreshold").value,"-48.0",
   "P20(-50 dBFS)+2 dB should be the adaptive default");
  assert.equal(sleepWindow.BodyTraceAudioFilter.estimateNoiseFloor([-45,-45,-45,-20,-5]),-45);
  assert.match(el("sleepBaselineLabel").textContent,/背景 -50.0 dBFS/);
  el("sleepThresholdUp").onclick();
  assert.equal(el("sleepThreshold").value,"-47.9");
  el("sleepThresholdDown").onclick();
  assert.equal(el("sleepThreshold").value,"-48.0");
  el("sleepThreshold").value="-15.5";
  el("sleepThreshold").handlers.input();
  assert.equal(el("sleepThreshold").value,"-15.5");
  el("sleepThresholdReset").onclick();
  assert.equal(el("sleepThreshold").value,"-48.0");
  assert.equal(el("sleepAnalysisProgress").hidden,true);
  assert.match(el("sleepAnalyze").textContent,/已缓存/);
  assert.equal(el("sleepAnalyzeHint").hidden,true,
   "No duplicate help text when cached results are available");
  assert.equal(el("sleepEditStartRow").hidden,false);
  assert.match(el("sleepTimeSourceHint").textContent,/没有可信的起始时间/);
  el("sleepEditStart").value="2026-11-21T23:00";
  el("sleepSaveStart").onclick();
  assert.deepEqual(calls.dateUpdates,[["imported_doc","2026-11-21T23:00"]]);
  sleepWindow.bodyTraceReceive({type:"sleep_start_updated",id:"imported_doc",
    started_ms:Date.UTC(2026,10,21,15,0,0)});
  assert.match(el("sleepSelectedFile").textContent,/手动确认时间/);
  assert.equal(calls.decode.length,1,"Changing time origin must NOT rerun AI");
  assert.equal(el("sleepDetectionMode").value,"ai",
   "AI scores should switch to the actual sound model by default");
  el("sleepAiHighRecall").onclick();
  assert.equal(el("sleepSnoreThreshold").value,"0.05");
  assert.equal(el("sleepMinSeconds").value,"1");
  assert.equal(el("sleepGapSeconds").value,"3");
  assert.equal(calls.decode.length,1,"Changing AI sensitivity must not re-decode M4A");
  assert.match(el("sleepSelectedFile").textContent,/400.00 MB/);
  el("sleepAiStandard").onclick();
  assert.equal(el("sleepSnoreThreshold").value,"0.15");
  assert.equal(el("sleepMinSeconds").value,"2");
  assert.equal(calls.decode.length,1);
  el("sleepMinSeconds").value="1";
  el("sleepMinSeconds").handlers.input();
  assert.equal(sleepWindow.BodyTraceAudioFilter.detectSnoreEvents(
   [0.02,0.88],0.15,1,3).length,1);
  el("sleepMinSeconds").value="5";
  el("sleepAnalyze").onclick();
  assert.equal(calls.cached.length,2,"Refilter must reuse the local envelope");
  assert.equal(calls.decode.length,1);
  assert.equal(el("sleepAnalyze").disabled,true);
  sleepWindow.bodyTraceReceive(results);
  // External removal is a two-tap confirmation and never a content-URI delete.
  function deleteControl(){
    const card=el("sleepHistory").children[0];
    return card.children.at(-1).children[1];
  }
  assert.match(deleteControl().textContent,/保留原文件/);
  deleteControl().onclick();
  assert.match(deleteControl().textContent,/确认移出/);
  deleteControl().onclick();
  assert.deepEqual(calls.delete,["imported_doc"]);
  // Distinguish an App-owned M4A from an externally referenced audio file:
  // show saved bytes at the top and offer an explicit SAF export action.
  const owned={id:"recorded_doc",status:"completed",source:"local-microphone",
   started_ms:1795090000000,ended_ms:1795090010000,duration_ms:10000,
   bytes:30240,levels_cached:true};
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:false,sessions:[owned]});
  // A newly selected cache is read without decoding. It already has a local file.
  el("sleepSessionSelect").value=owned.id;
  el("sleepSessionSelect").handlers.change();
  assert.equal(calls.decode.length,1,
   "Selecting a cached local recording must not trigger second model inference");
  assert.equal(calls.cached.length,3);
  assert.match(el("sleepSelectedFile").textContent,/0.03 MB/);
  const ownedActions=el("sleepHistory").children[0].children.at(-1).children;
  const exportButton=ownedActions.find(button=>button.textContent==="导出 M4A 到手机");
  assert.ok(exportButton,"App-owned recordings must support explicit file export");
  exportButton.onclick();
  assert.deepEqual(calls.exported,["recorded_doc"]);
  sleepWindow.bodyTraceReceive({type:"sleep_recording_finished",id:owned.id,
    saved:true,bytes:30240,duration_ms:10000});
  assert.match(el("sleepRecordingResult").textContent,/已保存在 APP 本机存储/);
  console.log("Sleep UX tests passed: first-select AI, cache reload, recording completion, file size and export.");
}



// Source-level safety: the media callback must publish the player's actual clock,
// and playback must stop/seek at range ends without a JS wall-clock estimate.
assert.ok(native.includes('m.getCurrentPosition()'));
assert.ok(native.includes('PLAYBACK_POSITION_POLL_MS=220L'));
assert.ok(native.includes('playbackPosition(actualPosition)'));
assert.ok(native.includes('actualPosition>=segment[1]*1000L'));
assert.ok(native.includes('sleep_playback_position'));
assert.ok(sleepJS.includes('evt.type==="sleep_playback_position"'));

// Exact per-second filter and waveform gesture/skip-play regression.
{
  const begin=sleepJS.indexOf(" function detectCandidates(");
  const finish=sleepJS.indexOf(" function applyLiveFilters(",begin);
  assert.ok(begin>0&&finish>begin);
  const detect=vm.runInNewContext(sleepJS.slice(begin,finish)+"\ndetectCandidates");
  const values=[-60,-32,-34,-61,-33,-35,-70,-65,-30,-30,-30];
  const peaks=values.map(x=>x+5);
  const merged=detect(values,peaks,-40,4,1);
  assert.equal(merged.length,1);
  assert.equal(merged[0].start_sec,1);
  assert.equal(merged[0].end_sec,6);
  assert.equal(merged[0].active_sec,4,
    "Allowed gaps join a span but cannot be counted toward minimum");
  assert.equal(detect(values,peaks,-40,4,0).length,0);
  assert.equal(detect(values,peaks,-40,2,0).length,3);
  assert.equal(detect(values,peaks,-20,1,5).length,0);
  const ai=vm.runInNewContext(sleepJS.slice(begin,finish)+"\ndetectSnoreEvents");
  const recovered=ai([0.01,0.32,0.03,0.41,0.01],0.15,2,3);
  assert.equal(recovered.length,1,"Repeated snore class scores should merge");
  assert.equal(recovered[0].active_sec,2);
  assert.equal(ai([0.01,0.02,0.01,0.04],0.15,1,3).length,0);
  // High sample peaks alone must NOT produce events. Short (200ms) RMS
  // recovers intermittent snore-like bursts that 1s averages conceal.
  const quiet=[-45,-45,-45,-45,-45,-45],impulses=quiet.map(()=>-2);
  const short=[-45,-25,-43,-24,-45,-45];
  assert.equal(detect(quiet,impulses,-30,2,3).length,0);
  const rescued=detect(quiet,impulses,-30,2,3,short);
  assert.equal(rescued.length,1);
  assert.equal(rescued[0].start_sec,1);
  assert.equal(rescued[0].end_sec,4);
  assert.equal(rescued[0].active_sec,2);
  assert.equal(detect(quiet,impulses,-30,2,3,[-20]).length,0,
    "Invalid enhanced cache must fall back to full-second RMS");

  const nodes=new Map(),eventsByName={},calls=[],redLines=[];
  const candidateMarks=[],playheadLines=[];
  const fakeCtx={
    setTransform(){},save(){},restore(){},
    fillRect(){},
    beginPath(){},moveTo(){},lineTo(){},
    arc(x,y,r){if(this.fillStyle==="#ff6e81")candidateMarks.push({x,y,w:r*2,h:r*2});},fill(){},fillText(){},setLineDash(){},
    measureText(v){return {width:v.length*6}},
    stroke(){
      if(this.strokeStyle==="#ff536d")redLines.push(true);
      if(this.strokeStyle==="#ff3557")playheadLines.push(true);
    }
  };
  function node(tag="div"){
    return {tagName:tag,hidden:false,disabled:false,checked:false,value:"",
      textContent:"",children:[],style:{},dataset:{},
      classList:{toggle(){},add(){},remove(){}},
      append(...children){this.children.push(...children)},
      replaceChildren(){this.children=[]},
      setAttribute(){},scrollIntoView(){},
      addEventListener(name,fn){this.handlers??={};this.handlers[name]=fn}
    };
  }
  function get(id){
    if(!nodes.has(id))nodes.set(id,node());
    return nodes.get(id);
  }
  const canvas=get("sleepWaveCanvas");
  canvas.width=360;canvas.height=260;
  canvas.getContext=()=>fakeCtx;
  canvas.getBoundingClientRect=()=>({width:360,left:0});
  canvas.setPointerCapture=()=>{};
  canvas.addEventListener=(name,fn)=>{eventsByName[name]=fn};
  get("sleepSkipQuiet").checked=true;
  const fakeWindow={devicePixelRatio:1,bodyTraceReceive(){},addEventListener(){},
    BodyTraceNative:{sleepPlaySequence(...args){calls.push(args)}}};
  vm.runInNewContext(sleepVisualization,{
    window:fakeWindow,document:{
      getElementById:get,querySelectorAll(){return []},
      createElement:node
    },
    requestAnimationFrame(fn){fn()},
    ResizeObserver:undefined,Date,Math,Number
  });
  const levels=Array.from({length:600},()=>-70);
  const levelPeaks=levels.map(x=>x+7);
  for(let i=20;i<30;i++){levels[i]=-24;levelPeaks[i]=-16;}
  for(let i=200;i<220;i++){levels[i]=-22;levelPeaks[i]=-12;}
  const segments=detect(levels,levelPeaks,-40,5,1);
  fakeWindow.bodyTraceReceive({type:"sleep_analysis",id:"night1",date_basis:"imported_at",
    levels_dbfs:levels,peak_levels_dbfs:levelPeaks,threshold_dbfs:-40,
    minimum_seconds:5,gap_seconds:1,events:segments});
  assert.ok(redLines.length>0,"Red reference must be drawn on the actual canvas");
  assert.ok(candidateMarks.length>=2);
  assert.ok(candidateMarks.every(m=>m.w>=4),
    "Short candidate regions need >=4px visibility even when zoomed out");
   assert.ok(candidateMarks.every(m=>m.y>15&&m.h<=4),
    "Candidate dots should be at waveform level, not span chart height");
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().span,600);
  fakeWindow.bodyTraceReceive({type:"sleep_playback",id:"night1",playing:true,
    start_sec:20,position_ms:20000,segment_index:1,total_segments:2,skip:true});
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().playheadSeconds,20);
  fakeWindow.bodyTraceReceive({type:"sleep_playback_position",id:"night1",
    playing:true,position_ms:24420,segment_index:1,total_segments:2,skip:true});
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().playheadSeconds,24.42);
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().playheadActive,true);
  assert.ok(playheadLines.length>=2,
    "Live native playhead needs a visible saturated red vertical stroke");
  fakeWindow.bodyTraceReceive({type:"sleep_playback_position",id:"other",
    playing:true,position_ms:30200});
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().playheadSeconds,24.42,
    "Packets from other recordings must not move the cursor");
  const countBeforeZoom=candidateMarks.length;
  fakeWindow.bodyTraceReceive({type:"sleep_playback_position",id:"night1",
    playing:true,position_ms:202000,segment_index:2,total_segments:2,skip:true});
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().playheadSeconds,202,
    "Skipping should visibly jump to the actual next candidate timestamp");
  assert.ok(candidateMarks.length>countBeforeZoom,
    "Candidate highlights should be redrawn with live playback updates");
  // Tap positions cursor, whereas a pointer drag pans without triggering a tap.
  function pointer(kind,id,x,y=100){
    eventsByName[kind]({pointerId:id,clientX:x,clientY:y});
  }
  pointer("pointerdown",1,120);pointer("pointerup",1,120);
  assert.ok(fakeWindow.BodyTraceSleepVisual.state().cursor>=0);
  const beforeHorizontal=fakeWindow.BodyTraceSleepVisual.state();
  pointer("pointerdown",2,115);pointer("pointerdown",3,215);
  pointer("pointermove",3,280);
  assert.ok(fakeWindow.BodyTraceSleepVisual.state().span<600,
    "Pinch spreading must zoom in the timeline");
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().axisMin,beforeHorizontal.axisMin,
    "Horizontal gestures MUST NOT rescale the vertical dB axis");
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().axisMax,beforeHorizontal.axisMax);
  pointer("pointerup",2,115);pointer("pointerup",3,280);
  assert.ok(candidateMarks.some(m=>m.w>=4),"Pinch zoom must preserve region markers");
  pointer("pointerdown",4,160);pointer("pointermove",4,90);pointer("pointerup",4,90);
  assert.ok(fakeWindow.BodyTraceSleepVisual.state().start>0,
    "One-finger drag must pan a zoomed waveform");
  const beforePageScroll=fakeWindow.BodyTraceSleepVisual.state();
  let prevented=0;
  function touch(kind,points){
   eventsByName[kind]({changedTouches:points.map(([identifier,clientX,clientY])=>({identifier,clientX,clientY})),
    cancelable:true,preventDefault(){prevented++;}});
  }
  touch("touchstart",[[10,160,130]]);
  touch("touchmove",[[10,166,45]]);
  touch("touchend",[[10,166,45]]);
  assert.equal(prevented,0,"Vertical drag must not cancel native page scrolling");
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().start,beforePageScroll.start);
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().cursor,beforePageScroll.cursor);
  touch("touchstart",[[11,160,130]]);
  touch("touchmove",[[11,110,132]]);
  touch("touchend",[[11,110,132]]);
  assert.ok(prevented>0,"Horizontal drag is owned by chart");
  assert.notEqual(fakeWindow.BodyTraceSleepVisual.state().start,beforePageScroll.start);
  const beforeTouchPinch=fakeWindow.BodyTraceSleepVisual.state();
  touch("touchstart",[[12,115,130],[13,205,130]]);
  touch("touchmove",[[12,85,130],[13,235,130]]);
  touch("touchend",[[12,85,130],[13,235,130]]);
  assert.ok(fakeWindow.BodyTraceSleepVisual.state().span<beforeTouchPinch.span,"Touch pinch zoom remains supported");
  const beforeVertical=fakeWindow.BodyTraceSleepVisual.state();
  pointer("pointerdown",5,110,105);pointer("pointerdown",6,240,105);
  pointer("pointermove",5,110,65);
  pointer("pointermove",6,240,65);
  assert.notEqual(fakeWindow.BodyTraceSleepVisual.state().axisMin,beforeVertical.axisMin,
    "Intentional two-finger vertical swipe changes the locked dB axis");
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().span,beforeVertical.span,
    "Vertical swipe must not change horizontal time zoom");
  pointer("pointerup",5,110,65);pointer("pointerup",6,240,65);
  fakeWindow.BodyTraceSleepVisual.setCursor(0);
  fakeWindow.BodyTraceSleepVisual.playFromCursor();
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],"night1");
  assert.equal(calls[0][2],true);
  assert.deepEqual(JSON.parse(calls[0][1]),[[20,30],[200,220]],
    "Skip mode must play only candidates passing threshold+duration+gap");
  fakeWindow.bodyTraceReceive({type:"sleep_playback",id:"night1",
    playing:false,position_ms:202000});
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().playheadActive,false,
    "Stopping playback must freeze the playhead, not fake further movement");
  get("sleepSkipQuiet").checked=false;
  fakeWindow.BodyTraceSleepVisual.playFromCursor();
  assert.deepEqual(JSON.parse(calls[1][1]),[[0,600]],
    "Ordinary mode must play continuously from cursor, without arbitrary 15s cap");
  // Clock-label conversion must cross midnight without shifting the source PCM.
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().timeAxisMode,"relative");
  assert.equal(fakeWindow.BodyTraceSleepVisual.formatTime(14400,"night1"),"+04:00:00");
  const start=Date.UTC(2026,10,21,15,0,0);
  fakeWindow.bodyTraceReceive({type:"sleep_analysis",id:"night2",
    date_basis:"user_supplied",started_ms:start,
    levels_dbfs:levels,peak_levels_dbfs:levelPeaks,threshold_dbfs:-40,
    minimum_seconds:5,gap_seconds:1,events:segments});
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().timeAxisMode,"clock");
  assert.equal(fakeWindow.BodyTraceSleepVisual.formatTime(14400,"night2"),"03:00:00");
  get("sleepTimeMode").value="relative";
  get("sleepTimeMode").handlers.change();
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().timeAxisMode,"relative");
  assert.equal(fakeWindow.BodyTraceSleepVisual.formatTime(14400,"night2"),"+04:00:00");
  fakeWindow.BodyTraceSleepVisual.setTimeMode("clock");
  assert.equal(fakeWindow.BodyTraceSleepVisual.formatTime(14400,"night2"),"03:00:00");
  // Playback can prevent microphone capture for the first 15% of a session.
  // A near-silent lead-in must not stretch the Y axis to -60 dB relative.
  const mutedLeadIn=Array.from({length:600},(_,i)=>i<90?-96:-32);
  fakeWindow.bodyTraceReceive({type:"sleep_analysis",id:"night-muted-leadin",
    background_dbfs:-40,levels_dbfs:mutedLeadIn,
    short_levels_dbfs:mutedLeadIn,peak_levels_dbfs:mutedLeadIn,
    threshold_dbfs:-35,events:[]});
  assert.equal(fakeWindow.BodyTraceSleepVisual.state().axisMin,-5,
    "Missing capture at the beginning must leave the Y lower bound at -5 dB");
  assert.ok(fakeWindow.BodyTraceSleepVisual.state().axisMax>=10,
    "Retain an adaptive upper bound for the audible part of the recording");
  console.log("Sleep gesture/filter/skip + clock/relative timeline regression passed.");
}

// Music-staff UI regression, including pitch-class checks (no Android required).
for(const id of ["voicePitchKey","voicePitchClef","voicePitchTolerance",
 "voicePitchToleranceValue","voicePitchQuality"]){
 assert.ok(html.includes('id="'+id+'"'),"Missing pitch UI setting "+id);
}
const musicA=voiceLabJS.indexOf(" const KEY_SIGNATURES=");
const musicB=voiceLabJS.indexOf(" const el=",musicA);
assert.ok(musicA>=0&&musicB>musicA);
const pitchSettings={key:"C",tolerance:"50"};
const music=vm.runInNewContext("(()=>{const $=id=>({voicePitchKey:{value:settings.key},"+
 "voicePitchTolerance:{value:settings.tolerance}}[id]);"+
 voiceLabJS.slice(musicA,musicB)+
 "return {noteName,gradePitch,inSelectedScale,pitchDeviationPercent};})()",{settings:pitchSettings});
assert.equal(music.noteName(60),"C4");
assert.equal(music.noteName(61),"C♯4");
assert.equal(music.gradePitch(69.25).off,false);
assert.equal(music.gradePitch(69.8).off,true);
pitchSettings.key="Bb";
assert.equal(music.noteName(70),"B♭4");
assert.equal(music.gradePitch(70).off,false);
pitchSettings.key="G";
assert.equal(music.noteName(66),"F♯4");
pitchSettings.key="C#";
assert.equal(music.noteName(60),"B♯3");
pitchSettings.key="Cb";
assert.equal(music.noteName(71),"C♭5");
pitchSettings.key="C";pitchSettings.tolerance="100";
assert.equal(music.gradePitch(70).off,false);
pitchSettings.tolerance="50";
assert.equal(music.gradePitch(70).off,true);
assert.equal(music.inSelectedScale(60),true);
assert.equal(music.inSelectedScale(61),false);
assert.ok(Math.abs(music.pitchDeviationPercent(100)-
  (Math.pow(2,1/12)-1)*100)<1e-8);
assert.ok(voiceLabJS.includes('let pitchViewMode="curve"')&&
 voiceLabJS.includes('function setPitchView(mode)')&&
 voiceLabJS.includes('function defaultPitchAxis(midi)')&&
 voiceLabJS.includes('lineBottom-index*2*stepPx')&&
 voiceLabJS.includes('const visible=pitchPoints.slice(-150)')&&
 voiceLabJS.includes('pitchDeviationPercent(cents)'),
 "Both views share live samples; staff is now karaoke bars rather than noteheads");
for(const id of ["voicePitchModeCurve","voicePitchModeStaff","voicePitchTarget",
 "voicePitchConfig","voicePitchAxisActions","voicePitchAxisLower","voicePitchAxisUpper",
 "voicePitchCentsLabel","voicePitchPercent","voiceIpaPractice","voiceIpaGroups","voiceIpaGrid",
 "voiceIpaSymbol","voiceIpaName","voiceIpaTip","voiceIpaSpeak",
 "voiceIpaCompare","voiceIpaSpeakContrast","voiceIpaAttempt"]){
 assert.ok(html.includes('id="'+id+'"'),"Missing pitch/IPA UI "+id);
}
const catalogStart=voiceLabJS.indexOf(" const IPA_DATA=[");
const catalogEnd=voiceLabJS.indexOf(" const IPA_LABELS=",catalogStart);
assert.ok(catalogStart>=0&&catalogEnd>catalogStart);
const sounds=vm.runInNewContext("(()=>{"+voiceLabJS.slice(catalogStart,catalogEnd)+
 "return IPA_DATA.map(x=>({ipa:x[0],group:x[1],word:x[4],phones:x[5],other:x[7]}));})()");
assert.equal(sounds.length,44,"Complete British-English learner sound inventory");
assert.equal(sounds.filter(x=>x.group==="vowel").length,12);
assert.equal(sounds.filter(x=>x.group==="diphthong").length,8);
assert.equal(sounds.filter(x=>x.group==="consonant").length,24);
assert.equal(new Set(sounds.map(x=>x.ipa)).size,44);
for(const sound of sounds){
 assert.ok(sound.word&&sound.phones&&sound.other,"Every sound must have a word and contrast");
 assert.ok(sounds.some(x=>x.ipa===sound.other),"Contrast must target an existing phoneme");
}
assert.ok(sounds.some(x=>x.ipa==="θ"&&x.other==="s")&&
 sounds.some(x=>x.ipa==="ɪ"&&x.other==="iː")&&
 sounds.some(x=>x.ipa==="e"&&x.other==="ɪ"));
assert.ok(voiceLabJS.includes('function ipaFocusedComparison(')&&
 voiceLabJS.includes('function showIpaAttempt(evt)')&&
 voiceLabJS.includes('recordedIpaTarget=')&&
 voiceLabJS.includes('const diff=ipaFocusedComparison(target,heard);')&&
 voiceLabJS.includes('evt.engine_kind!=="neural_ctc"')&&
 voiceLabJS.includes('voiceLabSpeakExample(row[4])'));
assert.ok(native.includes('voiceLabSpeakExample(String word)')&&
 native.includes('android.speech.tts.TextToSpeech')&&
 native.includes('ipaExampleTts.shutdown()'));
assert.ok(manifest.includes('android.intent.action.TTS_SERVICE'));

console.log("Independent frequency/staff and 44-IPA practice regression passed.");


// Full Sound Lab browser-bridge smoke test: original pitch samples, real SVG
// staff geometry, red feedback only with an explicit target, and IPA playback.
{
 class LabNode{
  constructor(tag=""){
   this.tag=tag;this.children=[];this.handlers={};this.value="";
   this.textContent="";this.hidden=false;this.disabled=false;this.dataset={};
   this.attrs={};this.className="";
   this.classList={add(){},remove(){},toggle(){}};
  }
  addEventListener(t,cb){(this.handlers[t]||=[]).push(cb);}
  click(){for(const cb of this.handlers.click||[])cb({preventDefault(){}});}
  append(...items){this.children.push(...items);}
  appendChild(item){this.children.push(item);}
  replaceChildren(...items){this.children=items;}
  setAttribute(key,value){this.attrs[key]=String(value);}
 }
 const nodes={};
 const get=id=>nodes[id]||(nodes[id]=new LabNode(id));
 for(const [id,value] of Object.entries({voicePitchKey:"C",
  voicePitchClef:"auto",voicePitchTolerance:"50",voicePitchTarget:"",
  voicePhoneDisplay:"en",voiceModelsChoice:"acoustic"}))get(id).value=value;
 const groups=["vowel","diphthong","consonant"].map(group=>{
  const el=new LabNode("button");el.dataset.ipaGroup=group;return el;
 });
 const doc={
  getElementById:get,
  createElement:tag=>new LabNode(tag),
  createElementNS:(ns,tag)=>new LabNode(tag),
  querySelector:()=>new LabNode("button"),
  querySelectorAll:q=>q==="#voiceIpaGroups button"?groups:[]
 };
 const spoken=[],samples=[],lookups=[];
 const native={voiceLabSetLanguage(){},voiceLabStart(){},voiceLabStop(){},
  voiceLabFinishPhoneme(){},voiceLabSpeakExample:word=>spoken.push(word),
  voiceLabPlayPhoneme:ipa=>samples.push(ipa),
  voiceLabLookupWord:word=>lookups.push(word),
  voiceLabSpeakReference(){}};
 const window={BodyTraceNative:native,addEventListener(){}};
 vm.runInNewContext(voiceLabJS,{document:doc,window});
 assert.equal(window.BodyTraceVoiceLab.state().axis,null,
  "Unvoiced placeholder must not lock the frequency range");
 get("voicePitchModeStaff").click();
 window.bodyTraceReceive({type:"voice_lab",state:"running",mode:"pitch"});
 for(const midi of [60.02,60,59.99,61.05,61.01,61.04]){
  window.bodyTraceReceive({type:"voice_lab",state:"pitch_sample",
   midi,pitch_hz:440*Math.pow(2,(midi-69)/12)});
 }
 get("voicePitchTarget").value="60";
 for(const cb of get("voicePitchTarget").handlers.change||[])cb();
 const staffLines=get("voicePitchGrid").children
  .filter(x=>x.tag==="line"&&x.attrs.stroke==="#8daf9e")
  .map(x=>Number(x.attrs.y1));
 assert.deepEqual(staffLines,[177,151,125,99,73],
  "All five staff lines must be physically equally spaced");
 const graphics=get("voicePitchTraces").children;
 assert.equal(graphics.filter(x=>x.tag==="ellipse").length,0,
  "Karaoke style staff must not render elliptic sheet noteheads");
 assert.ok(graphics.some(x=>x.tag==="line"&&x.attrs["stroke-width"]==="7"),
  "Voiced notes must be horizontal bar segments");
 assert.ok(graphics.some(x=>x.tag==="line"&&x.attrs.stroke==="#f17f86"),
  "C sharp must be red when more than 50 cents from a C-major scale note");
 assert.ok(graphics.some(x=>x.tag==="line"&&x.attrs.stroke!=="#f17f86"),
  "C major scale notes must remain pastel");
 const segmentCount=graphics.filter(x=>x.tag==="line"&&
  x.attrs["stroke-width"]==="7").length;
 const segmentLabels=graphics.filter(x=>x.tag==="text"&&
  x.attrs.class==="pitch-segment-label");
 assert.equal(segmentLabels.length,segmentCount,
  "Every sung staff bar, including short bars, must have a note name");
 assert.ok(get("voicePitchPercent").textContent.endsWith("%"),
  "Staff mode must give precise frequency deviation percentage");
 get("voicePitchModeCurve").click();
 const colourPaths=get("voicePitchTraces").children.filter(x=>
  x.tag==="path"&&x.attrs.class==="pitch-coloured-path");
 assert.ok(colourPaths.length>=2,
  "Curve must use pastel and red stroke paths instead of a monochrome trace");
 assert.ok(colourPaths.some(x=>x.attrs.stroke==="#f17f86")&&
  colourPaths.some(x=>x.attrs.stroke!=="#f17f86"),
  "Curve must render red only for out-of-tolerance pitch intervals");
 assert.equal(colourPaths.reduce((sum,x)=>
  sum+(x.attrs.d.match(/M/g)||[]).length,0),5,
  "Coloured intervals must still form the full continuous 6-sample curve");
 assert.equal(window.BodyTraceVoiceLab.state().chartMode,"curve");
 assert.equal(get("voicePitchNote").textContent,"C♯4",
  "Frequency mode must retain current MIDI note display");
 assert.ok(get("voicePitchGrid").children.some(x=>x.tag==="text"&&
  /Hz/.test(x.textContent)&&/[A-G]/.test(x.textContent)),
  "Frequency Y axis must label both note and Hertz");
 assert.ok(get("voicePitchTraces").children.some(x=>x.tag==="text"&&
  /C♯4/.test(x.textContent)),"Frequency graph must show live pitch name");
 const sampleLabels=get("voicePitchTraces").children.filter(x=>
  x.tag==="text"&&x.attrs.class==="pitch-sample-label");
 assert.equal(sampleLabels.length,6,
  "Frequency view must label all six rendered pitch samples, not only latest");
 const sampleDots=get("voicePitchTraces").children.filter(x=>
  x.tag==="circle"&&x.attrs.class==="pitch-sample-dot");
 assert.equal(sampleDots.length,6,"Every frequency sample needs a coloured dot");
 assert.ok(sampleLabels.some(x=>x.attrs.fill==="#f17f86")&&
  sampleLabels.some(x=>x.attrs.fill!=="#f17f86"),
  "Off-tolerance labels must be red and in-tolerance ones pastel");
 assert.ok(sampleLabels.every(x=>sampleDots.some(d=>d.attrs.cx===x.attrs.x&&
  d.attrs.fill===x.attrs.fill)),
  "Each note label must match the adjacent dot colour");
 assert.ok(sampleLabels.some(x=>x.textContent==="C4")&&
  sampleLabels.some(x=>x.textContent==="C♯4"),
  "Repeated and transitional notes must all remain visible");
 assert.equal(get("voicePitchConfig").hidden,false,
  "The tuning settings must be visible in frequency mode");
 assert.equal(get("voicePitchClefSetting").hidden,true,
  "Staff-only clef remains hidden in frequency mode");
 // Clear the staff-mode C4 target before testing nearest-in-scale tolerance.
 get("voicePitchTarget").value="";
 for(const cb of get("voicePitchTarget").handlers.change||[])cb();
 get("voicePitchTolerance").value="100";
 for(const cb of get("voicePitchTolerance").handlers.input||[])cb();
 assert.ok(get("voicePitchTraces").children.filter(x=>
  x.tag==="text"&&x.attrs.class==="pitch-sample-label").every(x=>
  x.attrs.fill!=="#f17f86"),
  "At 100-cent tolerance all these notes must match a nearby scale note");
 get("voicePitchTarget").value="60";
 for(const cb of get("voicePitchTarget").handlers.change||[])cb();
 assert.ok(get("voicePitchTraces").children.some(x=>
  x.tag==="text"&&x.attrs.class==="pitch-sample-label"&&
  x.textContent==="C♯4"&&x.attrs.fill==="#f17f86"),
  "An explicit C4 target must turn C-sharp red even at 100-cent tolerance");
 get("voiceWordInput").value="thinking";
 get("voiceWordSet").click();
 assert.deepEqual(lookups,["thinking"]);
 window.bodyTraceReceive({type:"voice_word_target",query:"thinking",
  state:"ready",word:"thinking",zh:"正在思考",ipa:"ˈθɪŋkɪŋ",
  variants:["ˈθɪŋkɪŋ"]});
 assert.equal(get("voiceWordReference").children[1].children.length,6);
 get("voiceWordReference").children[1].children[0].click();
 assert.equal(samples.at(-1),"θ");
 get("voicePhonemeHold").handlers.pointerdown[0]({preventDefault(){}});
 window.bodyTraceReceive({type:"voice_lab",state:"phoneme_result",
  engine_kind:"neural_ctc",language:"en",
  candidates:["ʂ","ɨ","p","i","k","i","ŋ"].map(ipa=>({ipa})),
  word_matches:[]});
 assert.equal(get("voiceWordCompare").hidden,false);
 assert.ok(get("voiceWordAlignment").children.some(c=>
  c.className.includes("substitute")));
 assert.ok(get("voiceWordAlignment").children.some(c=>
  c.className.includes("insert")));
 get("voicePhonemeSequence").children[0].click();
 assert.equal(samples.at(-1),"ʂ");
 assert.ok(get("voiceWordCompareStatus").textContent.includes("替换"),
  "Aligned comparison must show substituted IPA phones");
 assert.ok(get("voicePhoneExamples").children.some(c=>
  c.children.some(t=>String(t.textContent).includes("书"))));
 get("voicePhonemeSequence").children[1].click();
 assert.equal(samples.at(-1),"ɨ");
 const playerSource=fs.readFileSync(path.join(root,
  "app/src/main/java/com/z2846852/bodytrace/IpaSamplePlayer.java"),"utf8");
 assert.ok(["retroflex_sh.ogg","central_i.ogg","extra_0255.mp3",
  "extra_0291.mp3","extra_027e.mp3"].every(name=>playerSource.includes(name)),
  "Human phoneme playback needs both common English and multilingual IPA assets");
 assert.ok(get("voiceWordCompareStatus").textContent.includes("待核实"),
  "Acoustic mismatches must not be asserted as confirmed pronunciation errors");
 assert.ok(get("voicePhoneExamples").children.some(c=>
  c.children.some(t=>String(t.textContent).includes("în"))));
 const sizes=[];
 for(const group of groups){
  group.click();sizes.push(get("voiceIpaGrid").children.length);
 }
 assert.deepEqual(sizes,[12,8,24]);
 const sharedS=get("voiceIpaGrid").children.find(x=>x.textContent==="s");
 assert.ok(sharedS,"English 44 IPA inventory needs /s/");
 sharedS.click();
 const common=get("voicePhoneExamples").children.flatMap(c=>
  c.children.map(t=>String(t.textContent)));
 assert.ok(common.some(x=>x.includes("英语"))&&
  common.some(x=>x.includes("普通话")),
  "Shared /s/ must show BOTH English and Mandarin examples");
 get("voiceIpaSpeak").click();
 assert.equal(spoken.length,1,"Example playback must be user-initiated");
 assert.ok(/^[a-z]+$/.test(spoken[0]));
 window.bodyTraceReceive({type:"voice_lab",state:"phoneme_result",
  mode:"phoneme",engine_kind:"neural_ctc",language:"en",
  candidates:[{ipa:"ɕ"},{ipa:"ɪ"},{ipa:"<unk>"},{ipa:"ŋ"}],word_matches:[]});
 assert.equal(get("voicePhonemeSequence").children.length,3,
  "CTC metadata must not render as English sound buttons");
 assert.ok(get("voicePhonemeSequence").children[0].className.includes("outside-english"),
  "Multilingual IPA must be distinguished from English phone inventory");
 get("voicePhonemeSequence").children[1].click();
 assert.equal(get("voicePhonemeDrill").hidden,false);
 assert.ok(get("voiceDrillPairs").children.length>=2);
 console.log("Sound Lab SVG + TTS bridge smoke test passed");
}
