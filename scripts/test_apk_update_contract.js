// Source-level Android updater contract; APK/device installation is separate.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root,name),"utf8");
const apkUpdate = read("app/src/main/java/com/z2846852/bodytrace/ApkUpdateManager.java");
const native = read("app/src/main/java/com/z2846852/bodytrace/MainActivity.java");
const workflow = read(".github/workflows/android.yml");
// Check the actual APK path rather than a translated message. The manual action
// tries the current static index first. API fallback must force a refresh and
// return before any staging/download if the only available metadata is stale.
const prepareMethod=apkUpdate.slice(
 apkUpdate.indexOf('synchronized JSONObject checkAndPrepare('),
 apkUpdate.indexOf('synchronized JSONObject prepareLocalPatch('));
const prepareFallback=prepareMethod.slice(prepareMethod.indexOf('}catch(Exception e){'));
const defer=prepareFallback.match(
 /if\s*\(snapshot\.stale\)\s*return status\("version_deferred"[^;]*\.put\("latest_version",targetVersion\);/);
const apkWork=prepareFallback.search(/dir\.mkdirs\(|new File\(dir,|\bdownload\(/);
assert.ok(prepareMethod.indexOf('staticIndex=staticUpdateIndex()')>=0&&
 prepareMethod.indexOf('staticIndex=staticUpdateIndex()')<prepareMethod.indexOf('}catch(Exception e){')&&
 prepareFallback.includes('GitHubReleaseCache.Snapshot snapshot=new GitHubReleaseCache(context).get(true)')&&
 defer&&defer.index<apkWork&&
 !apkUpdate.includes('checkedRelease'),
 "APK preparation must defer stale API metadata before staging or downloading");
assert.ok(prepareMethod.indexOf('validateApk(staged,targetVersion,fullDigest)')>=0&&
 prepareMethod.indexOf('validateApk(staged,targetVersion,fullDigest)')<
 prepareMethod.indexOf('result.put("state","ready")')&&
 prepareMethod.indexOf('result.put("state","ready")')>=0,
 "Successful download must still verify the APK before opening the installer");
const nightlyWorkflow=fs.readFileSync(path.join(root,".github/workflows/nightly-tests.yml"),"utf8");
assert.ok(nightlyWorkflow.includes('run: python3 scripts/test_apk_delta.py')&&
 workflow.includes('release-updates/BodyTrace-updates.json')&&
 workflow.includes('--max-versions 10'),
 "Nightly must test APK delta roundtrip; the independent signing job must publish its index");


assert.ok(native.includes('result=automatic?null:apkUpdates.cachedReady()') &&
 native.indexOf('result=automatic?null:apkUpdates.cachedReady()') <
 native.indexOf('result=apkUpdates.checkAndPrepare(') &&
 native.includes('if(manual)openVerifiedApkInstaller();else offerPreparedApk(status)') &&
 native.includes('dailyApkUpdate();') &&
 apkUpdate.includes('validateApk(apk,version,hash)'),
 "Daily preparation must never install without user action; manual update must reuse verified cache first");
console.log("APK updater release freshness, cache and installer gating contract passed.");
