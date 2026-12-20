package com.z2846852.bodytrace;

import android.annotation.SuppressLint;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.media.MediaPlayer;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.database.Cursor;
import android.provider.OpenableColumns;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.graphics.Color;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.Executors;

/** Native networking, local encrypted state and offline-first training event queue. */
public final class MainActivity extends Activity {
    private WebView web;
    private UiBundleManager uiBundles;
    private ApkUpdateManager apkUpdates;
    private volatile boolean awaitingApkInstallerPermission=false;
    private volatile boolean awaitingPhoneUsagePermission=false;
    private static final int SLEEP_AUDIO_PERMISSION_REQUEST=7203;
    private static final int VOICE_LAB_MIC_PERMISSION_REQUEST=7206;
    private static final int SLEEP_FEEDBACK_PERMISSION_REQUEST=7207;
    private static final int SLEEP_MONITOR_PERMISSION_REQUEST=7208;
    private VoiceLabController voiceLab;
    private IpaSamplePlayer ipaSamplePlayer;
    // Whole example words use Google audio with local cache and system TTS fallback.
    private ExampleSpeechPlayer exampleSpeechPlayer;
    private PhoneModelPacks phoneModels;
    private String pendingVoiceLabMode="";
    private static final int PICK_SLEEP_AUDIO_REQUEST=7204;
    private static final int EXPORT_SLEEP_AUDIO_REQUEST=7205;
    private String pendingSleepExportId="";
    private static final long SLEEP_IMPORT_MAX_BYTES=2L*1024*1024*1024; // 2 GiB
    private String pendingSleepStart="";
    private final Handler sleepHandler=new Handler(Looper.getMainLooper());
    private MediaPlayer sleepPlayer;
    private android.media.MediaRecorder cueRecorder;
    private File cueTemp;
    private long cueStarted;
    private static final int CUE_RECORD_PERMISSION_REQUEST=7213;
    private final Runnable cueAutoStop=()->stopCueRecord(true);
    private Runnable stopPlayback;
    private final java.util.ArrayList<int[]> playbackRanges=new java.util.ArrayList<>();
    private int playbackIndex=0;
    private String playbackSessionId="";
    private boolean playbackSkipping=false;
    // All player state and callbacks are confined to the main looper.
    private boolean playbackPaused,playbackPrepared,playbackSeeking,playbackRangeReady,playbackStartedInRange,playbackCompletedWhilePaused;
    // Actual decoder clock, rather than a JS timer, drives the red waveform playhead.
    private static final long PLAYBACK_POSITION_POLL_MS=220L;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile int latestSleepCacheRequest;
    // An optional network overlay must not delay playback, analysis or recording metadata.
    private final ThreadPoolExecutor snoreReviewWorker=new ThreadPoolExecutor(1,1,0L,TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(1),new ThreadPoolExecutor.DiscardOldestPolicy());
    // A queued manual refresh replaces obsolete work; never block audio, YAMNet,
    // the UI, or cache reads on a full-night feedback simulation.
    private final ThreadPoolExecutor liveReplayWorker=new ThreadPoolExecutor(1,1,0L,TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(1),new ThreadPoolExecutor.DiscardOldestPolicy());
    private volatile int latestLiveReplay;
    private SecureStore vault;
    private JsonStore plain;
    private boolean migrated = false;
    private final GitHubApi github = new GitHubApi();
    private static final ZoneOffset BEIJING = ZoneOffset.ofHours(8);
    private static final int PICK_AVATAR_REQUEST = 7005;
    private static final int PICK_APK_PATCH_REQUEST = 7210;
    private static final int AVATAR_MAX_BYTES = 12 * 1024 * 1024;
    private volatile Uri pendingSharedAvatar = null;
    private volatile boolean uiReady = false;
    private final BroadcastReceiver sleepAnalysisReceiver=new BroadcastReceiver(){
        @Override public void onReceive(Context context,Intent intent){
            String raw=intent.getStringExtra(SleepAnalysisService.EXTRA_JSON);
            if(raw==null)return;
            try{
                JSONObject event=new JSONObject(raw);
                if("sleep_analysis_ready".equals(event.optString("type"))){
                    String id=event.getString("id");
                    int threshold=event.getInt("threshold");
                    int minimum=event.getInt("minimum");
                    int gap=event.getInt("gap");
                    worker.execute(()->deliverSleepAnalysis(id,threshold,minimum,gap));
                }else{
                    reply(event);
                    if("error".equals(event.optString("type"))||("sleep_cleanup".equals(event.optString("type"))&&
                            !"running".equals(event.optString("state"))))
                        worker.execute(MainActivity.this::sendSleepStatus);
                }
            }catch(Exception ignored){}
        }
    };

    @Override @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    protected void onCreate(Bundle state) {
        // Do not resurrect a stale WebView/task snapshot after APK replacement.
        // UI navigation and the user draft are restored from durable preferences.
        super.onCreate(null);
        IntentFilter analysisFilter=new IntentFilter(SleepAnalysisService.ACTION_EVENT);
        if(Build.VERSION.SDK_INT>=33)
            registerReceiver(sleepAnalysisReceiver,analysisFilter,Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(sleepAnalysisReceiver,analysisFilter);
        pendingSharedAvatar = sharedImageUri(getIntent());
        getWindow().setStatusBarColor(Color.rgb(13, 17, 23));
        getWindow().setNavigationBarColor(Color.rgb(13, 17, 23));
        vault = new SecureStore(getApplicationContext());
        plain = new JsonStore(getApplicationContext());
        apkUpdates=new ApkUpdateManager(this);
        phoneModels=new PhoneModelPacks(this);
        voiceLab=new VoiceLabController(this,this::reply,phoneModels);
        ipaSamplePlayer=new IpaSamplePlayer(this,detail->{
            try{reply(message("voice_sample_audio").put("message",detail));}
            catch(Exception ignored){}
        });
        try {
            uiBundles=new UiBundleManager(this);
            uiBundles.prepareBoot();
        }catch(Exception ignored){
            // Embedded signed-APK UI is always a complete offline fallback.
            uiBundles=null;
        }
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBlockNetworkLoads(true); // Only local trusted HTML; network is performed in native Java.
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return true; // Never navigate to a remote page with the privileged bridge.
            }
            @Override public boolean onRenderProcessGone(WebView view,
                    android.webkit.RenderProcessGoneDetail detail) {
                // Android WebView renderer death normally closes the host app
                // unless explicitly handled. Keep a one-time local diagnostic.
                BodyTraceApp.record(MainActivity.this,"WebView renderer",
                    detail.didCrash()?"renderer crashed":"renderer terminated");
                if(view.getParent() instanceof android.view.ViewGroup)
                    ((android.view.ViewGroup)view.getParent()).removeView(view);
                view.destroy();
                web=null;uiReady=false;
                android.content.SharedPreferences p=getSharedPreferences(
                    "bodytrace_renderer_recovery",MODE_PRIVATE);
                long now=System.currentTimeMillis();
                long last=p.getLong("last_ms",0L);
                int attempts=(now-last<60_000L?p.getInt("attempts",0):0)+1;
                p.edit().putLong("last_ms",now).putInt("attempts",attempts).apply();
                if(attempts<=2){
                    new Handler(Looper.getMainLooper()).post(()->{
                        if(!isFinishing()&&!isDestroyed())recreate();
                    });
                }else{
                    android.widget.TextView failure=new android.widget.TextView(MainActivity.this);
                    failure.setText("界面启动异常。请从桌面重新打开，必要时到日志页查看本机诊断。");
                    failure.setTextSize(17);
                    failure.setPadding(36,60,36,36);
                    setContentView(failure);
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "BodyTraceNative");
        setContentView(web);
        applyImmersiveMode();
        try {
            String html = readUiAsset("index.html");
            // Only user-approved SHA256-verified UI updates can override these.
            // The APK remains fully functional offline and without any patch.
            String css = readUiAsset("features.css");
            String js = readUiAsset("wheel.js") + "\n" + readUiAsset("features.js") +
                    "\n" + readUiAsset("exercise_catalog.js") + "\n" + readUiAsset("git_log.js") + "\n" + readUiAsset("sleep.js") + "\n" + readUiAsset("rest_timer.js") + "\n" + readUiAsset("sleep_visualization.js") + "\n" + readUiAsset("voice_lab.js");
            html = html.replace("</head>", "<style>" + css + "</style><script>" +
                    readUiAsset("contribution-calendar.js") + "</script></head>");
            // The friendly cartoon avatar is a local SVG; no heavy GLB or
            // third-party scripts are loaded in the 2D release.
            html = html.replace("</body>", "<script>" + js + "</script></body>");
            // Basic body schematic is generated locally as lightweight SVG.
            // Historical imported images remain stored, but are not displayed.
            web.loadDataWithBaseURL("https://bodytrace.invalid/", html, "text/html", "UTF-8", null);
        } catch (Exception error) {
            web.loadData("<h1>本地界面加载失败</h1>", "text/html", "UTF-8");
        }
        // Schedule optional reports off the UI thread after the core interface is initialized.
        worker.execute(()->PhoneUsageJob.schedule(getApplicationContext()));
    }

    /** Match Replay: hide status in both orientations, navigation only in landscape. */
    private void applyImmersiveMode() {
        final android.view.Window window = getWindow();
        final boolean landscape = getResources().getConfiguration().orientation ==
                android.content.res.Configuration.ORIENTATION_LANDSCAPE;
        // Keep the native content fitted to visible insets (navigation, cutout, IME).
        // Unlike Replay's Compose UI, this WebView does not consume native insets itself.
        if (Build.VERSION.SDK_INT >= 30) {
            android.view.WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                controller.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                controller.hide(android.view.WindowInsets.Type.statusBars());
                if (landscape) controller.hide(android.view.WindowInsets.Type.navigationBars());
                else controller.show(android.view.WindowInsets.Type.navigationBars());
                return;
            }
        }
        android.view.View decor = window.getDecorView();
        int flags = decor.getSystemUiVisibility();
        flags &= ~(android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
                android.view.View.SYSTEM_UI_FLAG_IMMERSIVE |
                android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        flags |= android.view.View.SYSTEM_UI_FLAG_FULLSCREEN |
                android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        if (landscape) flags |= android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION;
        decor.setSystemUiVisibility(flags);
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyImmersiveMode();
    }

    // Android share sheet: users can share the downloaded cartoon image
    // directly from a gallery or file app. Only an image URI is consumed.
    private static Uri sharedImageUri(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String type = intent.getType();
        if (type == null || !type.startsWith("image/")) return null;
        Object shared = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        return shared instanceof Uri ? (Uri) shared : null;
    }

    private void consumePendingSharedAvatar() {
        Uri image = pendingSharedAvatar;
        pendingSharedAvatar = null;
        if (image == null) return;
        try {
            importAvatar(image);
        } catch (Exception e) {
            error("分享图片导入失败：" + safeMessage(e));
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        Uri image = sharedImageUri(intent);
        if (image == null) return;
        pendingSharedAvatar = image;
        if (uiReady) worker.execute(this::consumePendingSharedAvatar);
    }

    private static final class AvatarResource {
        final byte[] bytes;
        final String mime;
        AvatarResource(byte[] bytes, String mime) {
            this.bytes = bytes;
            this.mime = mime;
        }
    }

    private File avatarDirectory() {
        return new File(getFilesDir(), "resource_library/avatar");
    }

    private AvatarResource activeAvatar() throws Exception {
        File folder = avatarDirectory();
        File pointer = new File(folder, "current.txt");
        if (pointer.isFile()) {
            byte[] nameBytes = java.nio.file.Files.readAllBytes(pointer.toPath());
            String currentName = new String(nameBytes, StandardCharsets.UTF_8).trim();
            if (currentName.matches("sha256-[0-9a-f]{64}\\.(png|jpg|webp)")) {
                File stored = new File(folder, currentName);
                if (stored.isFile() && stored.length() > 0 && stored.length() <= AVATAR_MAX_BYTES) {
                    byte[] bytes = java.nio.file.Files.readAllBytes(stored.toPath());
                    return new AvatarResource(bytes, sniffAvatarMime(bytes));
                }
            }
        }
        return new AvatarResource(readAssetBytes("avatar_cartoon_cutout.svg"), "image/svg+xml");
    }

    private static String sniffAvatarMime(byte[] bytes) {
        if (bytes.length >= 8 && (bytes[0] & 255) == 0x89 &&
                bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G') return "image/png";
        if (bytes.length >= 3 && (bytes[0] & 255) == 0xFF &&
                (bytes[1] & 255) == 0xD8 && (bytes[2] & 255) == 0xFF) return "image/jpeg";
        if (bytes.length >= 12 && bytes[0]=='R' && bytes[1]=='I' &&
                bytes[2]=='F' && bytes[3]=='F' &&
                bytes[8]=='W' && bytes[9]=='E' && bytes[10]=='B' && bytes[11]=='P')
            return "image/webp";
        throw new IllegalArgumentException("请选择有效 PNG / JPEG / WebP 图像");
    }

    private void importAvatar(Uri uri) throws Exception {
        if (uri == null) throw new IllegalArgumentException("没有选择图片");
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            if (input == null) throw new IllegalArgumentException("无法读取图片");
            byte[] buffer = new byte[8192];
            int n;
            while ((n = input.read(buffer)) != -1) {
                if (output.size() + n > AVATAR_MAX_BYTES) {
                    throw new IllegalArgumentException("图片超过12MB；请使用不超过12MB的原图");
                }
                output.write(buffer, 0, n);
            }
        }
        byte[] bytes = output.toByteArray();
        String mime = sniffAvatarMime(bytes);
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(bytes);
        StringBuilder hex = new StringBuilder();
        for (byte b : hash) hex.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xFF));
        String suffix = "image/png".equals(mime) ? "png" :
                "image/webp".equals(mime) ? "webp" : "jpg";
        String name = "sha256-" + hex + "." + suffix;
        File folder = avatarDirectory();
        if (!folder.isDirectory() && !folder.mkdirs())
            throw new IllegalStateException("创建角色资源目录失败");
        File dest = new File(folder, name);
        if (!dest.isFile()) {
            File tmp = File.createTempFile("incoming-", ".tmp", folder);
            try {
                try (OutputStream stream = new FileOutputStream(tmp)) {
                    stream.write(bytes);
                    stream.flush();
                }
                if (!tmp.renameTo(dest)) throw new IllegalStateException("保存角色图失败");
            } finally {
                if (tmp.exists()) tmp.delete();
            }
        }
        File pointerTemp = File.createTempFile("current-", ".tmp", folder);
        try {
            try (OutputStream stream = new FileOutputStream(pointerTemp)) {
                stream.write(name.getBytes(StandardCharsets.UTF_8));
            }
            File pointer = new File(folder, "current.txt");
            if (pointer.isFile() && !pointer.delete())
                throw new IllegalStateException("切换当前人物图失败");
            if (!pointerTemp.renameTo(pointer))
                throw new IllegalStateException("保存当前人物图引用失败");
        } finally {
            if (pointerTemp.exists()) pointerTemp.delete();
        }
        // Only the active resource is shown; older versions stay on disk.
        JSONObject result = message("avatar_imported");
        result.put("mime", mime);
        result.put("base64", android.util.Base64.encodeToString(
                bytes, android.util.Base64.NO_WRAP));
        result.put("sha256", hex.toString());
        result.put("size_bytes", bytes.length);
        reply(result);
    }

    private void openVerifiedApkInstaller(){
        try{
            if(!apkUpdates.hasPendingInstall())
                throw new IllegalStateException("尚无已验证的更新 APK");
            boolean requiresPermission=Build.VERSION.SDK_INT>=26&&
                !getPackageManager().canRequestPackageInstalls();
            if(requiresPermission){
                awaitingApkInstallerPermission=true;
                reply(message("apk_update").put("state","requires_permission")
                    .put("message","需要允许本 APP 安装未知来源应用，授权后将继续打开系统安装确认。"));
            }
            apkUpdates.launchInstaller(MainActivity.this);
        }catch(Exception e){
            awaitingApkInstallerPermission=false;
            try{reply(message("apk_update").put("state","error")
                .put("message","打开系统安装器失败："+safeMessage(e)));}
            catch(Exception ignored){}
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if(resultCode!=RESULT_OK){
            if(requestCode==PICK_SLEEP_AUDIO_REQUEST){
                pendingSleepStart="";
                reply(message("sleep_import_cancelled"));
            }else if(requestCode==EXPORT_SLEEP_AUDIO_REQUEST){
                pendingSleepExportId="";
            }
            return;
        }
        Uri uri=data==null?null:data.getData();
        if(requestCode==7214){if(uri==null){error("未选择实验日志保存位置");return;}worker.execute(()->{try(OutputStream out=getContentResolver().openOutputStream(uri,"w")){if(out==null)throw new IllegalStateException("不能写入文件");FeedbackExperiment.writeJournal(this,out);reply(message("sleep_feedback_session_exported").put("message","长期实验 JSONL 已保存"));}catch(Exception e){error("反馈实验导出失败："+safeMessage(e));}});return;}
        if(requestCode==7211||requestCode==7212){if(uri==null){error("未获得提示录音");return;}worker.execute(()->{try{String id=CueLibrary.add(this,uri);reply(SleepRecorderService.feedbackStatus(this));reply(message("sleep_feedback_material_saved").put("kind","sound").put("id",id));}catch(Exception e){error("反馈录音导入失败："+safeMessage(e));}});return;}
        if(requestCode==PICK_APK_PATCH_REQUEST){
            if(uri==null){error("未选择差分补丁");return;}
            worker.execute(()->{
                try{
                    JSONObject status=apkUpdates.prepareLocalPatch(uri,MainActivity.this::reply);
                    reply(status);
                    if("ready".equals(status.optString("state")))
                        runOnUiThread(()->openVerifiedApkInstaller());
                }catch(Exception e){
                    try{reply(message("apk_update").put("state","error")
                        .put("message","本地补丁安装失败："+safeMessage(e)));}
                    catch(Exception ignored){}
                }
            });
            return;
        }
        if(requestCode==EXPORT_SLEEP_AUDIO_REQUEST){
            String sourceId=pendingSleepExportId;
            pendingSleepExportId="";
            if(uri==null||sourceId.isEmpty()){
                error("录音导出失败：未选择目标文件");
                return;
            }
            worker.execute(()->{
                try{
                    SleepSessions.verifyId(sourceId);
                    JSONObject meta=SleepSessions.loadMetadata(this,sourceId);
                    if(SleepSessions.isExternal(meta))
                        throw new IllegalArgumentException("外部导入音频不需要重复导出");
                    File source=SleepSessions.audio(this,sourceId);
                    if(!source.isFile()||source.length()<=1024)
                        throw new IllegalStateException("APP 原始录音不存在或无效");
                    long bytes=0;
                    try(InputStream in=new FileInputStream(source);
                        OutputStream out=getContentResolver().openOutputStream(uri,"w")){
                        if(out==null)throw new IllegalStateException("无法写入目标文件");
                        byte[] buffer=new byte[65536];int size;
                        while((size=in.read(buffer))!=-1){
                            out.write(buffer,0,size);bytes+=size;
                        }
                        out.flush();
                    }
                    if(bytes!=source.length())
                        throw new IllegalStateException("录音导出大小不一致");
                    reply(message("sleep_exported").put("id",sourceId)
                        .put("bytes",bytes));
                }catch(Exception e){
                    error("睡眠录音导出失败："+safeMessage(e));
                }
            });
            return;
        }
        if(requestCode==PICK_SLEEP_AUDIO_REQUEST){
            String reportedStart=pendingSleepStart;
            pendingSleepStart="";
            try{
                if(uri==null || !"content".equals(uri.getScheme()))
                    throw new IllegalArgumentException("请选择有效音频文档");
                // ACTION_OPEN_DOCUMENT: persist read-only access over reboot;
                // never request write/delete access to the original file.
                getContentResolver().takePersistableUriPermission(
                    uri,Intent.FLAG_GRANT_READ_URI_PERMISSION);
                worker.execute(()->{
                    try{importSleepAudio(uri,reportedStart);}
                    catch(Exception failure){error("睡眠录音导入失败："+safeMessage(failure));}
                });
            }catch(Exception e){
                error("无法永久读取所选录音，请从系统文件管理器重新选择："+safeMessage(e));
            }
            return;
        }
        if(requestCode!=PICK_AVATAR_REQUEST)return;
        worker.execute(() -> {
            try { importAvatar(uri); }
            catch (Exception failure){error("导入高清人物图失败：" + safeMessage(failure));}
        });
    }


    /**
     * ACTION_OPEN_DOCUMENT grants a persistable read-only content URI.
     * Do NOT copy an 8-hour 400 MB file to private storage. The original audio
     * is never written, moved or deleted by this import flow.
     */
    private void importSleepAudio(Uri uri,String reportedStart) throws Exception {
        if(uri==null || !"content".equals(uri.getScheme()))
            throw new IllegalArgumentException("请选择有效的本机音频文件");
        String duplicate=SleepSessions.findExternalByUri(this,uri);
        if(!duplicate.isEmpty()){
            JSONObject existing=SleepSessions.load(this,duplicate);
            JSONObject msg=message("sleep_imported");
            msg.put("id",duplicate).put("bytes",existing.optLong("original_bytes",0));
            msg.put("already_exists",true);
            reply(msg);
            sendSleepStatus();
            return;
        }
        String filename="录音";
        long knownSize=-1;
        try(Cursor cursor=getContentResolver().query(uri,
                new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE},null,null,null)){
            if(cursor!=null&&cursor.moveToFirst()){
                int nameCol=cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int sizeCol=cursor.getColumnIndex(OpenableColumns.SIZE);
                if(nameCol>=0&&!cursor.isNull(nameCol))filename=cursor.getString(nameCol);
                if(sizeCol>=0&&!cursor.isNull(sizeCol))knownSize=cursor.getLong(sizeCol);
            }
        }
        if(filename==null)filename="录音";
        if(filename.length()>100)filename=filename.substring(0,100);
        String lower=filename.toLowerCase(java.util.Locale.ROOT);
        String ext=lower.contains(".")?lower.substring(lower.lastIndexOf('.')+1):"";
        if(!ext.matches("mp3|m4a|mp4|wav|ogg|opus|flac|3gp|aac|amr")){
            String mime=getContentResolver().getType(uri);
            if("audio/mpeg".equals(mime))ext="mp3";
            else if("audio/wav".equals(mime)||"audio/x-wav".equals(mime))ext="wav";
            else if("audio/flac".equals(mime))ext="flac";
            else if("audio/ogg".equals(mime))ext="ogg";
            else if("audio/mp4".equals(mime)||"audio/x-m4a".equals(mime))ext="m4a";
            else throw new IllegalArgumentException("不支持的音频格式。请选择 MP3/M4A/WAV/FLAC/OGG 等文件");
        }
        if(knownSize>SLEEP_IMPORT_MAX_BYTES)
            throw new IllegalArgumentException("录音超过2 GB读取上限");
        long importedAt=System.currentTimeMillis();
        String id=importedAt+"-"+UUID.randomUUID().toString().substring(0,8);
        long duration=0;
        // Read audio track metadata directly through the document provider.
        // This does not copy the source file into app-private storage.
        MediaExtractor extractor=new MediaExtractor();
        try{
            extractor.setDataSource(this,uri,null);
            boolean audioTrack=false;
            for(int i=0;i<extractor.getTrackCount();i++){
                MediaFormat format=extractor.getTrackFormat(i);
                String mime=format.getString(MediaFormat.KEY_MIME);
                if(mime!=null&&mime.startsWith("audio/")){
                    audioTrack=true;
                    if(format.containsKey(MediaFormat.KEY_DURATION))
                        duration=Math.max(0,format.getLong(MediaFormat.KEY_DURATION)/1000L);
                    break;
                }
            }
            if(!audioTrack)throw new IllegalArgumentException("文件没有可解码的音轨");
        }finally{extractor.release();}
        long startTime=importedAt;
        String dateBasis="imported_at";
        // The media date may actually be the FILE FINALIZATION TIME. Prefer
        // the strongly structured YYYYMMDD_HHMMSS filename when present.
        Long embeddedDate=readEmbeddedMediaDate(uri);
        SleepRecordingTime.Guess filenameGuess=SleepRecordingTime.infer(
            filename,duration,embeddedDate,importedAt);
        if(filenameGuess!=null){
            startTime=filenameGuess.startMillis;
            dateBasis=filenameGuess.basis;
        }else if(embeddedDate!=null){
            startTime=embeddedDate;
            dateBasis="media_date_unverified";
        }
        // The user's explicit recording-start time takes precedence over all estimates.
        if(reportedStart!=null&&!reportedStart.trim().isEmpty()){
            LocalDateTime local=LocalDateTime.parse(reportedStart.trim(),
                DateTimeFormatter.ISO_LOCAL_DATE_TIME);
            startTime=local.toInstant(BEIJING).toEpochMilli();
            dateBasis="user_supplied";
        }
        JSONObject session=new JSONObject();
        session.put("id",id).put("started_ms",startTime)
            .put("ended_ms",startTime+duration)
            .put("duration_ms",duration)
            .put("imported_ms",importedAt)
            .put("date_basis",dateBasis)
            .put("media_date_checked",true)
            .put("filename_time_checked",true)
            .put("media_date_role",filenameGuess!=null&&filenameGuess.mediaLooksLikeEnd?
                "likely_end":"unverified")
            .put("media_date_ms",embeddedDate==null?JSONObject.NULL:embeddedDate)
            .put("source","saf-document")
            .put("source_uri",uri.toString())
            .put("original_name",filename)
            .put("original_bytes",Math.max(0,knownSize))
            .put("audio_extension",ext)
            .put("status","completed");
        SleepSessions.write(this,session);
        JSONObject msg=message("sleep_imported");
        msg.put("id",id).put("bytes",Math.max(0,knownSize));
        msg.put("copied",false);
        reply(msg);
        sendSleepStatus();
    }

    /**
     * Extract the embedded date only when the file explicitly includes a
     * timezone. Neither SAF LAST_MODIFIED nor import time is recording start.
     * MediaMetadataRetriever.DATE may represent creation OR modification.
     */
    private Long readEmbeddedMediaDate(Uri uri){
        MediaMetadataRetriever retriever=new MediaMetadataRetriever();
        try{
            retriever.setDataSource(this,uri);
            return parseEmbeddedMediaDate(
                retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE));
        }catch(Exception ignored){
            return null;
        }finally{
            try{retriever.release();}catch(Exception ignored){}
        }
    }

    private static Long parseEmbeddedMediaDate(String value){
        if(value==null||value.trim().isEmpty())return null;
        String raw=value.trim();
        try{
            java.time.Instant instant;
            if(raw.matches("[0-9]{8}T[0-9]{6}(\\.[0-9]+)?Z")){
                String compact=raw.replaceFirst("\\.[0-9]+Z$","Z");
                LocalDateTime t=LocalDateTime.parse(compact,
                    DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'"));
                instant=t.toInstant(ZoneOffset.UTC);
            }else{
                instant=OffsetDateTime.parse(raw).toInstant();
            }
            long millis=instant.toEpochMilli();
            // Reject placeholder 1904/1970 timestamps and impossible futures.
            if(millis<946684800000L||
                    millis>System.currentTimeMillis()+86400000L)return null;
            return millis;
        }catch(Exception ignored){
            return null;
        }
    }

    private byte[] readAssetBytes(String name) throws Exception {
        try (InputStream in = getAssets().open(name);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] bytes = new byte[4096];
            int count;
            while ((count = in.read(bytes)) > 0) out.write(bytes, 0, count);
            return out.toByteArray();
        }
    }

    private String readUiAsset(String name) throws Exception {
        if(uiBundles!=null){
            String updated=uiBundles.readOverride(name);
            if(updated!=null)return updated;
        }
        return readAsset(name);
    }

    private String readAsset(String name) throws Exception {
        try (InputStream in = getAssets().open(name);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] b = new byte[4096];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }

    private void reply(JSONObject object) {
        runOnUiThread(() -> {
            // Sample once at UI dispatch, not before a slow history scan or queued reply.
            if("sleep_status".equals(object.optString("type"))||
                    "sleep_feedback_status".equals(object.optString("type"))){
                String active=SleepRecorderService.currentSessionId();
                try{object.put("recording",!active.isEmpty()).put("active_id",active)
                    .put("active_started_ms",SleepRecorderService.currentSessionStart(active));}
                catch(org.json.JSONException invalid){return;}
            }
            if("voice_lab".equals(object.optString("type"))&&"pitch".equals(object.optString("mode"))){
                String state=object.optString("state");
                if("running".equals(state)&&voiceLab!=null&&voiceLab.isRunning()){
                    getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }else if("stopped".equals(state)||"error".equals(state)){
                    getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            }
            if (web != null) web.evaluateJavascript(
                    object.optString("type").startsWith("sleep_feedback_")?
                        "window.bodyTraceReceiveFeedback && window.bodyTraceReceiveFeedback("+object.toString()+")":
                        "window.bodyTraceReceive && window.bodyTraceReceive(" + object.toString() + ")", null);
        });
    }

    private JSONObject message(String kind) {
        JSONObject j = new JSONObject();
        try { j.put("type", kind); } catch (Exception ignored) { }
        return j;
    }

    private void error(String message) {
        try {
            JSONObject j = message("error");
            j.put("message", message);
            reply(j);
        } catch (Exception ignored) { }
    }

    /**
     * One-time metadata migration. The small session JSON is updated in place;
     * the original audio, 8-hour RMS envelope and cached YAMNet scores remain.
     * Manual user-supplied starts are never overwritten.
     */
    private void updateImportedTimeGuess(JSONObject session) throws Exception {
        if(!SleepSessions.isExternal(session)||
                "user_supplied".equals(session.optString("date_basis"))||
                session.optBoolean("filename_time_checked",false))return;
        String id=session.getString("id");
        JSONObject meta=SleepSessions.loadMetadata(this,id);
        if("user_supplied".equals(meta.optString("date_basis"))||
                meta.optBoolean("filename_time_checked",false))return;
        Long mediaDate=meta.isNull("media_date_ms")?null:
                (meta.has("media_date_ms")?meta.optLong("media_date_ms"):null);
        // For files imported by the previous app, media_date_unverified was
        // incorrectly stored as started_ms. Treat it as media DATE instead.
        if(mediaDate==null&&"media_date_unverified".equals(meta.optString("date_basis")))
            mediaDate=meta.optLong("started_ms",0);
        if(mediaDate!=null&&mediaDate<=0)mediaDate=null;
        if(mediaDate==null){
            try{mediaDate=readEmbeddedMediaDate(SleepSessions.externalUri(meta));}
            catch(Exception ignored){/* Filename may still be sufficient. */}
        }
        long duration=meta.optLong("duration_ms",0);
        SleepRecordingTime.Guess guess=SleepRecordingTime.infer(
            meta.optString("original_name",""),duration,mediaDate,
            System.currentTimeMillis());
        if(guess!=null){
            meta.put("started_ms",guess.startMillis);
            meta.put("ended_ms",guess.startMillis+duration);
            meta.put("date_basis",guess.basis);
            meta.put("media_date_role",guess.mediaLooksLikeEnd?"likely_end":"unverified");
        }else if("imported_at".equals(meta.optString("date_basis"))&&mediaDate!=null){
            meta.put("started_ms",mediaDate);
            meta.put("ended_ms",mediaDate+duration);
            meta.put("date_basis","media_date_unverified");
        }
        meta.put("media_date_checked",true);
        meta.put("filename_time_checked",true);
        if(mediaDate!=null)meta.put("media_date_ms",mediaDate);
        SleepSessions.write(this,meta);
        session.put("started_ms",meta.optLong("started_ms"));
        session.put("date_basis",meta.optString("date_basis"));
        session.put("media_date_role",meta.optString("media_date_role",""));
    }

    /** Load cached envelope on the regular worker only AFTER decoding is done.
     * Large (8h+) arrays must never cross Android's Broadcast/Intent Binder limit. */
    private void deliverSleepAnalysis(String sessionId,int threshold,int minimum,int gap){
        deliverSleepAnalysis(sessionId,threshold,minimum,gap,0);
    }
    private void deliverSleepAnalysis(String sessionId,int threshold,int minimum,int gap,int request){
        try{
            SleepSessions.verifyId(sessionId);
            JSONObject session=SleepSessions.load(this,sessionId);
            // Upgrade existing cached imports without repeating YAMNet analysis.
            // A previously imported media DATE can be the recording END, so
            // re-evaluate it against the filename even when media_date_checked=true.
            updateImportedTimeGuess(session);
            JSONArray levels=session.optJSONArray("levels_dbfs");
            JSONArray peaks=session.optJSONArray("peak_levels_dbfs");
            JSONArray shortLevels=session.optJSONArray("short_levels_dbfs");
            JSONArray aiScores=session.optJSONArray("ai_snore_scores");
            JSONArray speechScores=session.optJSONArray("ai_speech_scores");
            if(levels==null||peaks==null||levels.length()!=peaks.length())
                throw new IllegalStateException("音频分析缓存不存在，请重新分析");
            if(shortLevels!=null&&shortLevels.length()!=levels.length())shortLevels=null;
            if(aiScores!=null&&aiScores.length()!=levels.length())aiScores=null;
            if(speechScores!=null&&speechScores.length()!=levels.length())speechScores=null;
            JSONArray events=SleepAudioAnalyzer.detect(levels,shortLevels,threshold,minimum,gap);
            JSONObject answer=message("sleep_analysis");
            answer.put("id",sessionId);
            if(request>0)answer.put("cache_request",request);
            answer.put("started_ms",session.optLong("started_ms"));
            answer.put(RecordingBreaks.KEY,session.optJSONArray(RecordingBreaks.KEY));
            answer.put("date_basis",session.optString("date_basis",
                SleepSessions.isExternal(session)?"imported_at":"recorded_at"));
            answer.put("original_name",session.optString("original_name",""));
            answer.put("analysis_source",session.optString("analysis_source"));
            answer.put("captured_in_app",!SleepSessions.isExternal(session)&&!"imported-audio".equals(session.optString("source")));
            if(session.has("live_analysis_v1"))answer.put("live_analysis_v1",session.get("live_analysis_v1"));
            answer.put("total_seconds",levels.length());
            answer.put("levels_dbfs",levels);
            answer.put("peak_levels_dbfs",peaks);
            if(shortLevels!=null)answer.put("short_levels_dbfs",shortLevels);
            if(aiScores!=null){
                answer.put("ai_snore_scores",aiScores);
                if(speechScores!=null)answer.put("ai_speech_scores",speechScores);
                answer.put("ai_model",session.optString("ai_model",""));
            }
            answer.put("threshold_dbfs",threshold);
            answer.put("minimum_seconds",minimum);
            answer.put("gap_seconds",gap);
            answer.put("events",events);
            if(session.has(LiveSleepTrace.LOUDNESS_LIMIT))
                answer.put(LiveSleepTrace.LOUDNESS_LIMIT,session.get(LiveSleepTrace.LOUDNESS_LIMIT));
            if("live_pcm".equals(session.optString("analysis_source"))){
                JSONArray settings=session.optJSONArray("snore_settings_v1");
                JSONObject diagnostics=session.optJSONObject("trigger_diagnostics_v1");
                if(settings!=null&&diagnostics!=null&&diagnostics.optInt("qualified_rule_version")==6)
                    answer.put("recorded_loudness_settings",settings)
                        .put("recorded_loudness_validity",diagnostics.optString("qualified_windows_v1"));
            }
            answer.put("feedback_journal_version",session.optInt("feedback_journal_version",0));
            try{answer.put("feedback_events",SleepSessions.readFeedback(this,sessionId));}
            catch(Exception failure){answer.put("feedback_journal_error",safeMessage(failure));}
            if(request>0&&request!=latestSleepCacheRequest)return;
            reply(answer);
            // Opening a saved local chart doesn't change the listing. Don't
            // put a full scan between queued selections of different nights.
            if(request==0||SleepSessions.isExternal(session))sendSleepStatus();
        }catch(Exception e){sleepCacheError(sessionId,request,"睡眠录音分析结果读取失败："+safeMessage(e));}
    }
    private void sleepCacheError(String id,int request,String reason){
        if(request==0){error(reason);return;}
        try{reply(message("sleep_cache_error").put("id",id).put("cache_request",request).put("message",reason));}
        catch(org.json.JSONException ignored){}
    }

    private void sendPhoneUsageStatus(){
        try{
            PhoneUsageDaily usage=new PhoneUsageDaily(this);
            reply(message("phone_usage_status").put("enabled",usage.enabled())
                .put("permission",usage.ready()).put("cutoff",usage.cutoff()).put("last_date",usage.lastDate()));
        }catch(Exception ignored){}
    }

    private void sendPhoneSleepReports(){
        sendPhoneUsageStatus();
        try{reply(new PhoneSleepHistory(this).scanAllRetainedEvents());}
        catch(Exception failure){
            try{reply(message("phone_sleep").put("state","error")
                .put("message","手机行为报告生成失败："+safeMessage(failure)));}
            catch(Exception ignored){}
        }
    }

    // NaN selects the original per-recording metrics; otherwise use one frozen threshold.
    private double sleepComparisonThreshold=Double.NaN;
    private void sendSleepStatus() {
        try {
            JSONObject result=message("sleep_status");
            result.put("analysis_running",SleepAnalysisService.isRunning());
            result.put("analysis_id",SleepAnalysisService.currentId());
            result.put("analysis_percent",SleepAnalysisService.currentProgress());
            android.content.SharedPreferences last=getSharedPreferences(
                "bodytrace_sleep_analysis",MODE_PRIVATE);
            result.put("last_analysis_id",last.getString("last_id",""));
            result.put("comparison_threshold",Double.isFinite(sleepComparisonThreshold)?sleepComparisonThreshold:JSONObject.NULL);
            JSONArray listed=SleepSessions.list(this,sleepComparisonThreshold);
            android.content.SharedPreferences uploads=getSharedPreferences("sleep_experiment_sync",MODE_PRIVATE);
            for(int i=0;i<listed.length();i++){
                JSONObject row=listed.getJSONObject(i);
                String path=uploads.getString(row.getString("id"),"");
                if(!path.isEmpty())row.put("experiment_uploaded_path",path);
                row.put("experiment_sync_state",sleepArchiveSynced(uploads,row.getString("id"))?"synced":"pending");
            }
            result.put("sessions",listed);
            for(int i=0;i<listed.length();i++){
                JSONObject row=listed.getJSONObject(i);
                if(row.optBoolean("recovery_pending")){
                    runOnUiThread(()->offerSleepRecovery(row,false));
                    break;
                }
            }
            reply(result);
            sendSleepSyncCounts();
            reply(SleepRecorderService.feedbackStatus(this));
        }catch(Exception e){error("读取睡眠记录失败："+safeMessage(e));}
    }
    private void cueRecordStatus(boolean active,String text){
        try{reply(message("sleep_feedback_clip_recording").put("active",active).put("message",text));}catch(Exception ignored){}
    }
    private void startCueRecord(){
        if(cueRecorder!=null){stopCueRecord(true);return;}
        if(SleepRecorderService.isMicrophoneActive()||SnoreFeedbackController.isCuePlaying()||(voiceLab!=null&&voiceLab.isRunning())){error("请先停止其他麦克风或提示音操作");return;}
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},CUE_RECORD_PERMISSION_REQUEST);return;
        }
        try{
            cueTemp=File.createTempFile("mywork-cue-",".m4a",getCacheDir());
            cueRecorder=Build.VERSION.SDK_INT>=31?new android.media.MediaRecorder(this):new android.media.MediaRecorder();
            cueRecorder.setAudioSource(android.media.MediaRecorder.AudioSource.MIC);
            cueRecorder.setOutputFormat(android.media.MediaRecorder.OutputFormat.MPEG_4);
            cueRecorder.setAudioEncoder(android.media.MediaRecorder.AudioEncoder.AAC);
            cueRecorder.setAudioSamplingRate(44100);cueRecorder.setAudioEncodingBitRate(64000);
            cueRecorder.setOutputFile(cueTemp.getAbsolutePath());cueRecorder.prepare();cueRecorder.start();
            cueStarted=android.os.SystemClock.elapsedRealtime();sleepHandler.postDelayed(cueAutoStop,14900);
            cueRecordStatus(true,"录音中，点击停止；最长约15秒");
        }catch(Exception e){stopCueRecord(false);error("提示录音启动失败："+safeMessage(e));}
    }
    private void stopCueRecord(boolean save){
        sleepHandler.removeCallbacks(cueAutoStop);
        android.media.MediaRecorder recorder=cueRecorder;File temp=cueTemp;cueRecorder=null;cueTemp=null;
        if(recorder==null){if(temp!=null)temp.delete();return;}
        boolean ok=false;try{recorder.stop();ok=true;}catch(Exception ignored){}finally{recorder.release();}
        if(save&&ok&&temp!=null&&android.os.SystemClock.elapsedRealtime()-cueStarted>=150){
            cueRecordStatus(false,"正在处理录音…");
            worker.execute(()->{try{String id=CueLibrary.addFile(this,temp);reply(SleepRecorderService.feedbackStatus(this));reply(message("sleep_feedback_material_saved").put("kind","sound").put("id",id));cueRecordStatus(false,"录音已保存，可试听或加入素材池");}catch(Exception e){error("提示录音保存失败："+safeMessage(e));}finally{temp.delete();}});
        }else{if(temp!=null)temp.delete();cueRecordStatus(false,save?"录音太短或无效":"录音已取消");}
    }
    private android.app.AlertDialog feedbackVolumeDialog;
    private void refreshFeedbackVolumeStatus(){
        worker.execute(()->{try{reply(SleepRecorderService.feedbackStatus(this));}catch(Exception ignored){}});
    }
    // Both entry points use this preflight. Never change the system volume or
    // silently disable feedback because of a low volume.
    private void checkFeedbackMediaVolume(Runnable start,boolean forRecording){
        if(!SnoreFeedbackController.Settings.load(this).soundEnabled){start.run();return;}
        JSONObject state=SnoreFeedbackController.mediaVolumeStatus(this);
        if(state.optBoolean("at_max")){start.run();return;}
        if(feedbackVolumeDialog!=null&&feedbackVolumeDialog.isShowing())return;
        Runnable cancelled=()->{
            if(forRecording)reply(message("sleep_start_cancelled"));
            refreshFeedbackVolumeStatus();worker.execute(this::sendSleepStatus);
        };
        android.app.AlertDialog dialog=new android.app.AlertDialog.Builder(this)
            .setTitle("开启鼾声反馈 · 检查媒体音量")
            .setMessage(SnoreFeedbackController.mediaVolumeMessage(state))
            .setPositiveButton("继续开启",(d,w)->start.run())
            .setNegativeButton("取消",(d,w)->cancelled.run())
            .setNeutralButton("调节媒体音量",null).create();
        feedbackVolumeDialog=dialog;
        final Runnable refresh=new Runnable(){public void run(){
            if(!dialog.isShowing())return;
            JSONObject current=SnoreFeedbackController.mediaVolumeStatus(MainActivity.this);
            dialog.setMessage(SnoreFeedbackController.mediaVolumeMessage(current));
            sleepHandler.postDelayed(this,500);
        }};
        dialog.setOnShowListener(d->{
            dialog.getButton(android.app.AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v->{
                try{
                    android.media.AudioManager audio=(android.media.AudioManager)getSystemService(Context.AUDIO_SERVICE);
                    if(audio!=null)audio.adjustStreamVolume(android.media.AudioManager.STREAM_MUSIC,android.media.AudioManager.ADJUST_SAME,android.media.AudioManager.FLAG_SHOW_UI);
                }catch(Exception e){error("请使用音量键调节系统媒体音量");}
            });
            refresh.run();
        });
        dialog.setOnCancelListener(d->cancelled.run());
        dialog.setOnDismissListener(d->{sleepHandler.removeCallbacks(refresh);feedbackVolumeDialog=null;});
        dialog.show();
    }
    private void sleepStartFailed(String reason){
        try{reply(message("sleep_start_failed").put("message",reason));}
        catch(org.json.JSONException ignored){error(reason);}
    }
    private static final int SLEEP_CONTINUE_REQUEST=7240;
    private String pendingResumeId="", offeredRecoveryId="";
    private android.app.AlertDialog recoveryDialog;
    private boolean recoverySaving;
    private void offerSleepRecovery(JSONObject row,boolean explicit){
        String id=row.optString("id");
        if(isFinishing()||isDestroyed()||!row.optBoolean("recovery_pending")
                ||SleepRecorderService.isCurrentSession(id)||SleepRecorderService.isMicrophoneActive()
                ||SleepRecovery.busy()||recoverySaving||recoveryDialog!=null||feedbackVolumeDialog!=null
                ||!pendingResumeId.isEmpty()||(!explicit&&offeredRecoveryId.equals(id)))return;
        offeredRecoveryId=id;
        boolean saveOnly=row.optBoolean("recovery_save_only");
        long sec=row.optLong("duration_ms")/1000;
        String start=java.time.Instant.ofEpochMilli(row.optLong("started_ms")).atOffset(BEIJING)
            .format(DateTimeFormatter.ofPattern("MM月dd日 HH:mm"));
        String hint=sec>0?"，已记录到约 "+String.format(java.util.Locale.ROOT,"%02d:%02d:%02d",sec/3600,sec/60%60,sec%60):"";
        android.app.AlertDialog.Builder builder=new android.app.AlertDialog.Builder(this)
            .setTitle(saveOnly?"录音尚未保存完成":"上次录音未正常结束")
            .setMessage(start+" 开始"+hint+"。\n"+(saveOnly?"可以重新保存已写入的音频。":
                "继续录音会重新打开麦克风，接在同一条记录后面。中断期间没有声音，时间线上会标出断点。"))
            .setNeutralButton("稍后",null)
            .setNegativeButton("停止并保存",(d,w)->saveInterruptedRecording(id));
        if(!saveOnly)builder.setPositiveButton("继续录音",(d,w)->{
            if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
                pendingResumeId=id;
                requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},SLEEP_CONTINUE_REQUEST);
            }else startSleepCapture(id);
        });
        recoveryDialog=builder.create();
        recoveryDialog.setOnDismissListener(d->recoveryDialog=null);
        recoveryDialog.show();
    }

    private void saveInterruptedRecording(String id){
        if(recoverySaving)return;
        if(sleepCleanupBusy.get()||SleepRecorderService.isMicrophoneActive()||SleepAnalysisService.isRunning()){
            sleepStartFailed("请先完成录音、分析或清理，断点已保留");return;
        }
        recoverySaving=true;
        if(sleepPlayer!=null)stopSleepPlayback();
        android.widget.Toast.makeText(this,"正在恢复并保存录音…",android.widget.Toast.LENGTH_SHORT).show();
        worker.execute(()->{
            try{
                JSONObject saved=SleepRecovery.save(this,id);
                reply(message("sleep_recording_finished").put("id",id).put("saved",true)
                    .put("bytes",saved.getLong("audio_bytes")).put("duration_ms",saved.getLong("duration_ms")));
                runOnUiThread(()->android.widget.Toast.makeText(this,"已保存中断前的录音",android.widget.Toast.LENGTH_SHORT).show());
            }catch(Exception error){sleepStartFailed("保存未完成，断点已保留："+safeMessage(error));}
            finally{
                runOnUiThread(()->recoverySaving=false);
                sendSleepStatus();
            }
        });
    }

    private void startSleepCapture(){startSleepCapture(null);}
    private void startSleepCapture(String resumeId) {
        if(recoverySaving||SleepRecovery.busy()){sleepStartFailed("正在处理录音断点");return;}
        if(sleepCleanupBusy.get()){sleepStartFailed("正在归档旧音频，请先等清理完成");return;}
        if(cueRecorder!=null){sleepStartFailed("请先结束提示音录制");return;}
        if(SleepRecorderService.isRecording()){worker.execute(this::sendSleepStatus);return;}
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            sleepStartFailed("没有麦克风权限，无法开始睡眠录音");return;
        }
        checkFeedbackMediaVolume(()->startSleepCaptureConfirmed(resumeId),true);
    }
    private void startSleepCaptureConfirmed(String resumeId){
        if(SleepRecorderService.isRecording())return;
        if(SleepAnalysisService.isRunning()||sleepCleanupBusy.get()){
            sleepStartFailed("请等录音分析或清理完成后再开始录音");return;
        }
        try{
            // A previously queued, paused or playing clip must not feed capture.
            if(sleepPlayer!=null)stopSleepPlayback();
            Intent service=new Intent(this,SleepRecorderService.class).setAction(SleepRecorderService.ACTION_START);
            if(resumeId!=null){
                service.putExtra(SleepRecorderService.EXTRA_RESUME,resumeId);
                reply(message("sleep_resuming").put("id",resumeId));
            }
            startForegroundService(service);
            sleepHandler.postDelayed(()->worker.execute(this::sendSleepStatus),1300);
        }catch(Exception e){sleepStartFailed("启动前台录音失败："+safeMessage(e));}
    }
    private void startMicMonitor() {
        if(cueRecorder!=null){error("请先结束提示音录制");return;}
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            error("麦克风权限未开启，不能监听");return;
        }
        try {
            startForegroundService(new Intent(this,SleepRecorderService.class)
                .setAction(SleepRecorderService.ACTION_MONITOR_ON));
            sleepHandler.postDelayed(()->worker.execute(()->{
                try{reply(SleepRecorderService.feedbackStatus(this));}
                catch(Exception ignored){}
            }),650);
        }catch(Exception e){error("麦克风监听失败："+safeMessage(e));}
    }
    private void startSnoreFeedback() {
        if(cueRecorder!=null){error("请先结束提示音录制");return;}
        if(SleepRecorderService.isFeedbackEnabled()){
            worker.execute(()->{
                try{reply(SleepRecorderService.feedbackStatus(this));}catch(Exception ignored){}
            });return;
        }
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            error("没有麦克风权限，无法启动实时反馈");return;
        }
        checkFeedbackMediaVolume(this::startSnoreFeedbackConfirmed,false);
    }
    private void startSnoreFeedbackConfirmed(){
        if(SleepRecorderService.isFeedbackEnabled())return;
        try{
            startForegroundService(new Intent(this,SleepRecorderService.class)
                .setAction(SleepRecorderService.ACTION_FEEDBACK_ON));
            sleepHandler.postDelayed(()->worker.execute(()->{
                try{reply(SleepRecorderService.feedbackStatus(this));}catch(Exception ignored){}
            }),1100);
        }catch(Exception e){error("无法启动鼾声反馈："+safeMessage(e));}
    }
    @Override public void onRequestPermissionsResult(int requestCode,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(requestCode,permissions,grants);
        if(requestCode==CUE_RECORD_PERMISSION_REQUEST){if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)startCueRecord();else error("录音权限未授权");return;}
        if(requestCode==VOICE_LAB_MIC_PERMISSION_REQUEST){
            String requested=pendingVoiceLabMode;
            pendingVoiceLabMode="";
            if(requested.isEmpty())return;
            if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==
                    PackageManager.PERMISSION_GRANTED){
                if("phoneme".equals(requested)){
                    try{reply(message("voice_lab").put("mode","phoneme")
                        .put("state","permission_ready")
                        .put("message","麦克风权限已开启，请再次按住录音按钮"));}
                    catch(Exception ignored){}
                }else voiceLab.start(requested);
            }else try{
                reply(message("voice_lab").put("mode",requested).put("state","error")
                    .put("message","麦克风权限被拒绝，实时声音实验未启动"));
            }catch(Exception ignored){}
            return;
        }
        if(requestCode==SLEEP_MONITOR_PERMISSION_REQUEST){
            if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)
                startMicMonitor();
            else error("麦克风权限未开启，监听未启动");
            return;
        }
        if(requestCode==SLEEP_FEEDBACK_PERMISSION_REQUEST){
            if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)
                startSnoreFeedback();
            else error("麦克风权限被拒绝，实时反馈未启动");
            return;
        }
        if(requestCode==SLEEP_CONTINUE_REQUEST){
            String id=pendingResumeId;pendingResumeId="";
            if(!id.isEmpty()&&checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)
                startSleepCapture(id);
            else sleepStartFailed("未获麦克风权限，录音断点已保留");
            return;
        }
        if(requestCode!=SLEEP_AUDIO_PERMISSION_REQUEST)return;
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)
            startSleepCapture();
        else sleepStartFailed("麦克风授权被拒绝，未启动录音");
    }
    private void openFeatureUsage(){
        try{WorkFeatureUsage.onOpen(this,vault.read("token"));}
        catch(Exception ignored){WorkFeatureUsage.onOpen(this,"");}
    }
    @Override protected void onResume(){
        super.onResume();
        applyImmersiveMode();
        if(uiReady){worker.execute(this::sendSleepStatus);worker.execute(this::openFeatureUsage);refreshFeedbackVolumeStatus();}
        if(awaitingPhoneUsagePermission){
            awaitingPhoneUsagePermission=false;
            worker.execute(this::sendPhoneSleepReports);
        }
        if(awaitingApkInstallerPermission&&apkUpdates!=null&&
            apkUpdates.hasPendingInstall()&&
            (Build.VERSION.SDK_INT<26||
                getPackageManager().canRequestPackageInstalls())){
            awaitingApkInstallerPermission=false;
            // The user has explicitly returned from the per-app install
            // permission screen. Android still confirms the APK installation.
            sleepHandler.post(()->{
                try{apkUpdates.launchInstaller(this);}
                catch(Exception e){error("打开系统安装器失败："+safeMessage(e));}
            });
        }
    }
    private void playbackEvent(boolean playing,boolean paused,boolean preparing,int positionMs){
        if(playbackSessionId.isEmpty())return;
        try{
            JSONObject msg=message("sleep_playback");
            msg.put("id",playbackSessionId);
            msg.put("playing",playing);
            msg.put("paused",paused);
            msg.put("preparing",preparing);
            msg.put("start_sec",positionMs<0?-1:positionMs/1000);
            if(positionMs>=0)msg.put("position_ms",positionMs);
            msg.put("segment_index",playbackIndex+1);
            msg.put("total_segments",playbackRanges.size());
            msg.put("skip",playbackSkipping);
            reply(msg);
        }catch(Exception ignored){}
    }

    /** Poll the actual MediaPlayer clock. Android's media seek may be
     * approximate; never synthesize playback progress with wall time. */
    private void playbackPosition(int positionMs){
        if(playbackSessionId.isEmpty())return;
        try{
            JSONObject msg=message("sleep_playback_position");
            msg.put("id",playbackSessionId);
            msg.put("playing",true);
            msg.put("position_ms",Math.max(0,positionMs));
            msg.put("segment_index",playbackIndex+1);
            msg.put("total_segments",playbackRanges.size());
            msg.put("skip",playbackSkipping);
            reply(msg);
        }catch(Exception ignored){}
    }

    private void clearPlaybackPoll(){
        if(stopPlayback!=null){sleepHandler.removeCallbacks(stopPlayback);stopPlayback=null;}
    }

    private void stopSleepPlayback(){
        clearPlaybackPoll();
        MediaPlayer old=sleepPlayer;
        sleepPlayer=null; // callbacks already enqueued by the old player must be ignored
        if(old!=null){
            try{old.stop();}catch(Exception ignored){}
            try{old.release();}catch(Exception ignored){}
        }
        playbackEvent(false,false,false,-1);
        playbackRanges.clear();
        playbackSessionId="";
        playbackIndex=0;
        playbackSkipping=false;
        playbackPaused=playbackPrepared=playbackSeeking=playbackRangeReady=playbackStartedInRange=playbackCompletedWhilePaused=false;
    }

    private void playbackFailed(MediaPlayer player,Exception failure){
        if(sleepPlayer!=player)return;
        stopSleepPlayback();
        error("录音播放状态异常："+safeMessage(failure));
    }

    private void advancePlaybackRange(MediaPlayer player){
        if(sleepPlayer!=player)return;
        clearPlaybackPoll();
        playbackRangeReady=false;
        playbackStartedInRange=false;
        playbackCompletedWhilePaused=false;
        playbackIndex++;
        playNextRange(player);
    }

    /** Seek through validated ranges inside one MediaPlayer. No PCM copies and
     * no JS timers; backgrounded WebView cannot interrupt event advancement. */
    private void playNextRange(MediaPlayer player){
        if(sleepPlayer!=player||playbackPaused||!playbackPrepared||playbackSeeking)return;
        clearPlaybackPoll();
        if(playbackIndex>=playbackRanges.size()){stopSleepPlayback();return;}
        playbackRangeReady=false;
        playbackSeeking=true;
        try{
            player.seekTo(playbackRanges.get(playbackIndex)[0]*1000);
            playbackEvent(false,false,true,-1);
        }catch(IllegalStateException failure){playbackFailed(player,failure);}
    }

    private void startReadyPlayback(MediaPlayer player){
        if(sleepPlayer!=player||playbackPaused||!playbackRangeReady||playbackIndex>=playbackRanges.size())return;
        int segmentEnd=playbackRanges.get(playbackIndex)[1];
        try{
            int position=Math.max(0,player.getCurrentPosition());
            if(position>=segmentEnd*1000L){advancePlaybackRange(player);return;}
            player.start();
            playbackStartedInRange=true;
            playbackEvent(true,false,false,Math.max(0,player.getCurrentPosition()));
            clearPlaybackPoll();
            stopPlayback=new Runnable(){
                @Override public void run(){
                    if(stopPlayback!=this||sleepPlayer!=player||playbackPaused||!playbackRangeReady)return;
                    try{
                        int actualPosition=player.getCurrentPosition();
                        // Use the decoder clock, not a wall-time timer. Natural EOF is
                        // also handled by onCompletion (and never inferred from a pause).
                        int mediaEnd=player.getDuration();
                        if(actualPosition>=segmentEnd*1000L&&(mediaEnd<=0||segmentEnd*1000L<mediaEnd)){
                            player.pause();
                            advancePlaybackRange(player);
                            return;
                        }
                        playbackPosition(actualPosition);
                        sleepHandler.postDelayed(this,PLAYBACK_POSITION_POLL_MS);
                    }catch(IllegalStateException failure){playbackFailed(player,failure);}
                }
            };
            sleepHandler.post(stopPlayback);
        }catch(IllegalStateException failure){playbackFailed(player,failure);}
    }

    private void toggleSleepPlaybackPause(String sessionId){
        MediaPlayer player=sleepPlayer;
        if(player==null||!playbackSessionId.equals(sessionId))return;
        if(SleepRecorderService.isRecording()){stopSleepPlayback();return;}
        try{
            if(!playbackPaused){
                playbackPaused=true;
                clearPlaybackPoll();
                if(playbackStartedInRange)player.pause();
                playbackEvent(false,true,false,playbackRangeReady?player.getCurrentPosition():-1);
            }else{
                playbackPaused=false;
                if(playbackCompletedWhilePaused){advancePlaybackRange(player);return;}
                if(playbackRangeReady){startReadyPlayback(player);return;}
                if(playbackPrepared&&!playbackSeeking){playNextRange(player);return;}
                playbackEvent(false,false,true,-1);
            }
        }catch(IllegalStateException failure){playbackFailed(player,failure);}
    }

    private void beginRangePlayback(String sessionId,java.util.ArrayList<int[]> ranges,
            boolean skip) throws Exception {
        stopSleepPlayback();
        JSONObject session=SleepSessions.loadMetadata(this,sessionId);
        playbackSessionId=sessionId;
        playbackRanges.addAll(ranges);
        playbackIndex=0;
        playbackSkipping=skip;
        MediaPlayer player=new MediaPlayer();
        sleepPlayer=player;
        SleepSessions.configurePlayer(this,session,player);
        player.setOnErrorListener((m,what,extra)->{
            if(sleepPlayer==m){
                stopSleepPlayback();
                error("录音播放器无法继续：媒体解码或定位失败");
            }
            return true;
        });
        player.setOnCompletionListener(m->{
            if(sleepPlayer!=m||!playbackRangeReady||!playbackStartedInRange)return;
            if(playbackPaused){playbackCompletedWhilePaused=true;return;}
            advancePlaybackRange(m);
        });
        player.setOnPreparedListener(m->{
            if(sleepPlayer!=m)return;
            playbackPrepared=true;
            playNextRange(m);
        });
        player.setOnSeekCompleteListener(m->{
            if(sleepPlayer!=m||!playbackSeeking||playbackIndex>=playbackRanges.size())return;
            playbackSeeking=false;
            playbackRangeReady=true;
            if(!playbackPaused){startReadyPlayback(m);return;}
            try{playbackEvent(false,true,false,m.getCurrentPosition());}
            catch(IllegalStateException failure){playbackFailed(m,failure);}
        });
        player.prepareAsync();
        playbackEvent(false,false,true,-1);
    }

    private JSONArray localDays() throws Exception {
        return plain.getDays();
    }

    /** Migrate old encrypted JSON once; leave PAT encrypted in Keystore. */
    private void ensureMigrated() throws Exception {
        if (migrated) return;
        String oldDays = vault.read("daily_json");
        if (oldDays != null) {
            JSONArray combined = mergeDays(plain.getDays(), new JSONArray(oldDays));
            plain.putDays(combined);
            vault.delete("daily_json");
        }
        String oldPending = vault.read("pending");
        if (oldPending != null) {
            JSONArray combined = plain.getPending();
            java.util.HashSet<String> ids = new java.util.HashSet<>();
            for (int i = 0; i < combined.length(); ++i) {
                ids.add(combined.getJSONObject(i).optString("id", ""));
            }
            JSONArray old = new JSONArray(oldPending);
            for (int i = 0; i < old.length(); ++i) {
                JSONObject row = old.getJSONObject(i);
                if (ids.add(row.optString("id", ""))) combined.put(row);
            }
            plain.putPending(combined);
            vault.delete("pending");
        }
        String oldRaw = vault.read("raw_entries");
        if (oldRaw != null) {
            JSONArray combined = plain.getRaw();
            java.util.HashSet<String> ids = new java.util.HashSet<>();
            for (int i = 0; i < combined.length(); ++i) {
                ids.add(combined.getJSONObject(i).optString("id", ""));
            }
            JSONArray old = new JSONArray(oldRaw);
            for (int i = 0; i < old.length(); ++i) {
                JSONObject row = old.getJSONObject(i);
                if (ids.add(row.optString("id", ""))) combined.put(row);
            }
            plain.putRaw(combined);
            vault.delete("raw_entries");
        }
        plain.putView(ViewProjector.project(plain.getDays()));
        migrated = true;
    }

    private void replyData(JSONArray days, boolean cached) throws Exception {
        JSONObject view = ViewProjector.project(days);
        plain.putView(view);
        JSONObject result = message("data");
        result.put("days", days);
        result.put("view_model", view);
        result.put("cached", cached);
        reply(result);
    }


    /** A daily array is a local encrypted snapshot, not a CSV or derived chart. */
    private static JSONArray appendLocal(JSONArray days, JSONObject event) throws Exception {
        String date = event.getString("date");
        JSONObject current = null;
        for (int i = 0; i < days.length(); ++i) {
            JSONObject item = days.getJSONObject(i);
            if (date.equals(item.optString("date"))) {
                current = item;
                break;
            }
        }
        if (current == null) {
            current = new JSONObject();
            current.put("schema_version", 2);
            current.put("date", date);
            current.put("workouts", new JSONArray());
            current.put("measurements", new JSONArray());
            current.put("nutrition", new JSONArray());
            days.put(current);
        }
        String type = event.optString("type");
        String category = "nutrition".equals(type) ? "nutrition" :
                "measurement".equals(type) ? "measurements" :
                "workout_edit".equals(type) ? "workout_edits" : "workouts";
        JSONArray entries = current.optJSONArray(category);
        if (entries == null) {
            entries = new JSONArray();
            current.put(category, entries);
        }
        for (int i = 0; i < entries.length(); ++i) {
            if (event.getString("id").equals(entries.getJSONObject(i).optString("id"))) {
                return days;
            }
        }
        JSONObject row = new JSONObject(event.toString());
        row.remove("schema_version");
        row.remove("date");
        row.remove("type");
        entries.put(row);
        return days;
    }

    /** Remote values win on the same UUID; locally saved/unsynced UUIDs survive pull. */
    private static JSONArray mergeDays(JSONArray local, JSONArray remote) throws Exception {
        java.util.TreeMap<String, JSONObject> merged = new java.util.TreeMap<>();
        for (int pass = 0; pass < 2; ++pass) {
            JSONArray source = pass == 0 ? local : remote;
            for (int i = 0; i < source.length(); ++i) {
                JSONObject incoming = source.getJSONObject(i);
                String date = incoming.getString("date");
                JSONObject existing = merged.get(date);
                if (existing == null) {
                    merged.put(date, new JSONObject(incoming.toString()));
                    continue;
                }
                // Preserve future optional root fields added by ChatGPT.
                // Remote wins on matching keys, arrays below merge by UUID.
                java.util.Iterator<String> keys = incoming.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    if (!key.equals("workouts") && !key.equals("measurements")
                            && !key.equals("nutrition") && !key.equals("workout_edits")) {
                        existing.put(key, incoming.get(key));
                    }
                }
                for (String category : new String[]{"workouts", "measurements", "nutrition", "workout_edits"}) {
                    existing.put(category, GitHubApi.mergeDailyRows(category,
                            existing.optJSONArray(category), incoming.optJSONArray(category)));
                }
            }
        }
        JSONArray result = new JSONArray();
        for (JSONObject day : merged.values()) result.put(day);
        return result;
    }

    /** Device-global display preference, not stored in the workout catalog
     * or private GitHub repo. Persists between relaunches and APK upgrades. */
    private void sendUiPreferences(){
        try{
            android.content.SharedPreferences p=getSharedPreferences("bodytrace_ui_prefs",MODE_PRIVATE);
            JSONObject event=message("ui_preferences");
            event.put("show_workout_history",p.getBoolean("show_workout_history",true));
            event.put("strength_detail_expanded",p.getBoolean("strength_detail_expanded",false));
            event.put("home_trend_expanded",p.getBoolean("home_trend_expanded",true));
            JSONObject pulleyRatios=new JSONObject();
            for(java.util.Map.Entry<String,?> entry:p.getAll().entrySet()){
                if(entry.getKey().startsWith("pulley_ratio_")&&entry.getValue() instanceof Integer){
                    int ratio=(Integer)entry.getValue();
                    if(ratio==1||ratio==2)pulleyRatios.put(entry.getKey().substring("pulley_ratio_".length()),ratio);
                }
            }
            event.put("exercise_pulley_ratios",pulleyRatios);
            JSONObject scroll=new JSONObject();
            for(String page:new String[]{"home","analytics","record","body","sleep","voice","settings"})
                scroll.put(page,Math.max(0,p.getInt("scroll_"+page,0)));
            event.put("page_scroll_positions",scroll);
            event.put("rest_timer_state",p.getString("rest_timer_state","{}"));
            event.put("record_advanced_expanded",p.getBoolean("record_advanced_expanded",false));
            String lastPage=p.getString("last_main_page","home");
            if("home".equals(lastPage)&&"trends".equals(p.getString("overview_view","summary")))
                lastPage="analytics"; // Upgrade from former nested Trends view.
            event.put("last_main_page",lastPage);
            reply(event);
        }catch(Exception ex){error("读取训练显示设置失败："+safeMessage(ex));}
    }

    private void restore() {
        try {
            ensureMigrated();
            String token = vault.read("token");
            JSONObject status = message("status");
            status.put("connected", token != null && !token.isEmpty());
            status.put("repo", github.repositoryFullName());
            reply(status);
            replyData(localDays(), true);
            JSONArray pending = plain.getPending();
            JSONObject q = message("pending");
            q.put("count", pending.length());
            q.put("events", pending);
            reply(q);
            JSONObject rawHistory = message("raw_history");
            rawHistory.put("notes", localRawNotes());
            reply(rawHistory);
            sendCatalog(plain.getCatalog());
            try {
                JSONArray cached = plain.getLabTrends();
                if (cached != null) reply(message("lab_trends").put("rows", cached));
            } catch (Exception invalidCache) {
                getSharedPreferences("bodytrace_daily_sync",MODE_PRIVATE).edit()
                    .putString("lab_error","LAB_CACHE_READ · 本机血脂缓存读取失败，请重新同步").commit();
            }
            sendSyncHistory("history"); // Local-only metadata, zero network calls.
            sendSleepSyncCounts();
            // Offline-first local restore; daily GitHub sync starts only after the UI is ready.
        } catch (Exception e) {
            error("本机 JSON 读取或旧版本迁移失败，可先在 GitHub 检查备份。");
        }
    }

    /** A content-addressed snapshot is uploaded only when its content changes.
     * Local successful paths are receipts, not a substitute for remote backups. */
    private boolean sleepArchiveSynced(android.content.SharedPreferences uploads,String id)throws Exception{
        return !uploads.getString(id,"").isEmpty()&&SleepSessions.experimentRevisionMatches(this,id,uploads.getString(id+":revision",""));
    }
    private void sendSleepSyncCounts(){
        try{
            android.content.SharedPreferences uploads=getSharedPreferences("sleep_experiment_sync",MODE_PRIVATE);
            int pending=0,synced=0;
            for(String id:SleepSessions.experimentSyncIds(this)){
                if(sleepArchiveSynced(uploads,id))synced++;else pending++;
            }
            reply(message("sleep_sync_counts").put("pending",pending).put("synced",synced));
        }catch(Exception e){
            try{reply(message("sleep_sync_counts").put("pending",JSONObject.NULL).put("synced",JSONObject.NULL));}catch(Exception ignored){}
        }
    }
    private static final java.util.concurrent.atomic.AtomicBoolean sleepCleanupBusy=new java.util.concurrent.atomic.AtomicBoolean();
    private static volatile String sleepCleanupLatest="";
    private void sleepCleanupState(String state,int total,int done,int removed,long bytes,String message){
        try{
            sleepCleanupLatest=message("sleep_cleanup").put("state",state).put("total",total).put("done",done)
                .put("removed",removed).put("bytes",bytes).put("message",message).toString();
            sendBroadcast(new Intent(SleepAnalysisService.ACTION_EVENT).setPackage(getPackageName())
                .putExtra(SleepAnalysisService.EXTRA_JSON,sleepCleanupLatest));
        }catch(Exception ignored){}
    }
    private void cleanOldSleepAudio(){
        int done=0,removed=0,total=0;long bytes=0;
        String firstError="";
        try{
            SleepSessions.list(this); // regular refresh and safe metadata migrations first
            long cutoff=System.currentTimeMillis()-SleepSessions.OLD_AUDIO_AGE_MS;
            java.util.List<String> ids=SleepSessions.cleanupCandidates(this,cutoff);
            total=ids.size();
            if(total>0){
                String token=vault.read("token");
                if(token==null||token.isEmpty())throw new IllegalStateException("请先连接私有 GitHub 数据仓库");
                github.verifyPrivateSleepArchiveTarget(token);
                for(String id:ids){
                    if(Thread.currentThread().isInterrupted())break;
                    sleepCleanupState("running",total,done,removed,bytes,"检查第 "+(done+1)+" 条录音…");
                    try{
                        String revision=SleepSessions.experimentRevision(this,id);
                        JSONObject session=SleepSessions.load(this,id);
                        if(!SleepSessions.hasCleanupAnalysis(session)){
                            final int current=done+1, n=total, processed=done, deleted=removed;
                            final long savedBytes=bytes;
                            JSONObject decoded=SleepAudioAnalyzer.decodeEnvelope(this,session,pct->
                                sleepCleanupState("running",n,processed,deleted,savedBytes,"分析第 "+current+" 条："+pct+"%"));
                            SleepSessions.saveCleanupAnalysis(this,id,decoded,revision);
                            revision=SleepSessions.experimentRevision(this,id);
                        }
                        SleepSessions.verifyCleanupJournal(this,id);
                        JSONObject snapshot=SleepSessions.experimentSnapshot(this,id);
                        java.util.List<JSONObject> parts=SleepSessions.archiveParts(this,id,snapshot);
                        JSONObject info=snapshot.optJSONObject("analysis_v1");
                        if(info==null||!info.optBoolean("available")||info.optInt("sample_count")<=0)
                            throw new IllegalStateException("缺少波形归档");
                        for(JSONObject part:parts)github.ensureVerifiedSleepSnapshot(token,part);
                        String remotePath=github.ensureVerifiedSleepSnapshot(token,snapshot);
                        github.verifyPrivateSleepArchiveTarget(token);
                        bytes+=SleepSessions.removeVerifiedOldAudio(this,id,cutoff,revision,remotePath);
                        removed++;
                        try{
                            getSharedPreferences("sleep_experiment_sync",MODE_PRIVATE).edit()
                                .putString(id,remotePath)
                                .putString(id+":revision",SleepSessions.experimentRevision(this,id)).apply();
                        }catch(Exception ignored){/* cloud verification already succeeded */}
                    }catch(Exception error){
                        if(firstError.isEmpty())firstError=safeMessage(error);
                        if(error instanceof SecurityException||error instanceof java.io.IOException||
                            error instanceof GitHubApi.ApiStatusException){done++;break;}
                    }
                    done++;
                }
            }
            sleepCleanupState("done",total,done,removed,bytes,firstError);
        }catch(Exception error){
            sleepCleanupState("error",total,done,removed,bytes,safeMessage(error));
        }finally{
            sleepCleanupBusy.set(false);
        }
    }
    private String syncSleepExperiment(String token,String sessionId)throws Exception{
        android.content.SharedPreferences uploads=getSharedPreferences("sleep_experiment_sync",MODE_PRIVATE);
        String revision=SleepSessions.experimentRevision(this,sessionId);
        if(sleepArchiveSynced(uploads,sessionId))return uploads.getString(sessionId,"");
        JSONObject snapshot=SleepSessions.experimentSnapshot(this,sessionId);
        java.util.List<JSONObject> parts=SleepSessions.archiveParts(this,sessionId,snapshot);
        String path=GitHubApi.sleepSnapshotPath(snapshot);
        if(!path.equals(uploads.getString(sessionId,""))){
            // Publish referenced parts first; only a complete manifest earns a receipt.
            for(JSONObject part:parts){
                String partPath=GitHubApi.sleepSnapshotPath(part);
                if(uploads.getBoolean("part:"+partPath,false))continue;
                String saved=github.uploadSleepSnapshot(token,part);
                if(!uploads.edit().putBoolean("part:"+saved,true).commit())
                    throw new IllegalStateException("睡眠分块回执保存失败，可安全重试");
            }
            path=github.uploadSleepSnapshot(token,snapshot);
        }
        if(!uploads.edit().putString(sessionId,path).putString(sessionId+":revision",revision).commit())
            throw new IllegalStateException("睡眠同步回执保存失败，可安全重试");
        return path;
    }
    private void syncSleepExperiments(String token)throws Exception{
        Exception localFailure=null;
        for(String id:SleepSessions.experimentSyncIds(this)){
            if(SleepRecorderService.isCurrentSession(id)||(SleepAnalysisService.isRunning()&&id.equals(SleepAnalysisService.currentId())))continue;
            try{syncSleepExperiment(token,id);}
            catch(GitHubApi.ApiStatusException remote){throw remote;}
            catch(java.io.IOException remote){throw remote;}
            catch(SecurityException remote){throw remote;}
            catch(Exception e){if(localFailure==null)localFailure=e;}
            sendSleepSyncCounts();
        }
        if(localFailure!=null)throw localFailure;
    }

    /** Keep per-stage diagnostics; failed uploads stay queued and partial sync
     * never advances the timestamp of the last fully successful sync. */
    private void syncInternal(String token, java.util.List<String> failures,
                              android.content.SharedPreferences history) {
        try {
            try { drainPending(token); }
            catch (Exception upload) {
                failures.add("待上传记录：" + GitHubApi.syncDiagnostic(upload));
            }
            try { syncExerciseCatalog(token); }
            catch (Exception catalogError) {
                failures.add("动作目录：" + GitHubApi.syncDiagnostic(catalogError));
            }
            String labError = "";
            String labStage = "远程读取";
            try {
                JSONArray labs = github.readLabTrends(token);
                labStage = "缓存写入";
                plain.putLabTrends(labs);
                labStage = "界面更新";
                reply(message("lab_trends").put("rows", labs));
            } catch (Exception unavailable) {
                labError = ("缓存写入".equals(labStage) ? "LAB_CACHE_WRITE · 本机血脂缓存写入失败"
                        : "界面更新".equals(labStage) ? "LAB_UI · 血脂界面更新失败"
                        : GitHubApi.syncDiagnostic(unavailable));
                failures.add("血脂趋势：" + labError);
            }
            android.content.SharedPreferences.Editor labHistory = history.edit().putString("lab_error",labError);
            if (labError.isEmpty()) labHistory.putLong("lab_last_success_ms",System.currentTimeMillis());
            labHistory.commit();
            try {
                JSONArray remote = github.readDaily(token);
                JSONArray combined = mergeDays(localDays(), remote);
                plain.putDays(combined);
                replyData(combined, false);
            } catch(Exception pullError) {
                failures.add("健身数据拉取：" + GitHubApi.syncDiagnostic(pullError));
            }
            try { new PhoneUsageDaily(this).sync(github,token); }
            catch (Exception usageError) {
                failures.add("手机用量：" + GitHubApi.syncDiagnostic(usageError));
            }
            sendPhoneUsageStatus();
            try { syncSleepExperiments(token); }
            catch (Exception sleepError) {
                failures.add("睡眠实验：" + GitHubApi.syncDiagnostic(sleepError));
            }
            sendSleepStatus();
        } catch (Exception e) {
            failures.add("同步流程：" + GitHubApi.syncDiagnostic(e));
        }
    }

    /** Sync metadata never leaves the device; separate last attempt and last success.
     * A partially failed sync must NOT advance last_success_ms. */
    private void sendSyncHistory(String state){
        try{
            android.content.SharedPreferences p=getSharedPreferences(
                "bodytrace_daily_sync",MODE_PRIVATE);
            reply(message("sync_status").put("state",state)
                .put("last_attempt_ms",p.getLong("last_attempt_ms",0))
                .put("last_success_ms",p.getLong("last_success_ms",0))
                .put("last_result",p.getString("last_result","never"))
                .put("failure_detail",p.getString("failure_detail",""))
                .put("lab_error",p.getString("lab_error",""))
                .put("lab_last_success_ms",p.getLong("lab_last_success_ms",0)));
        }catch(Exception e){error("读取同步时间失败："+safeMessage(e));}
    }

    private boolean syncWithHistory(String token){
        android.content.SharedPreferences p=getSharedPreferences(
            "bodytrace_daily_sync",MODE_PRIVATE);
        p.edit().putLong("last_attempt_ms",System.currentTimeMillis())
            .putString("last_result","started").commit();
        sendSyncHistory("started");
        java.util.List<String> failures=new java.util.ArrayList<>();
        syncInternal(token,failures,p);
        boolean success=failures.isEmpty();
        android.content.SharedPreferences.Editor edit=p.edit()
            .putString("last_result",success?"complete":"partial")
            .putString("failure_detail",String.join("；",failures));
        if(success)edit.putLong("last_success_ms",System.currentTimeMillis());
        edit.commit();
        sendSyncHistory(success?"complete":"partial");
        sendSleepSyncCounts();
        return success;
    }

    /** App startup triggers a single network attempt per Beijing calendar day.
     * Persist the attempt BEFORE networking: failures never cause retry storms.
     * The user can always retry explicitly via either Sync button. */
    private void syncOnceOnFirstOpenToday() {
        try {
            String token=vault.read("token");
            if(token==null||token.isEmpty())return;
            android.content.SharedPreferences p=getSharedPreferences(
                "bodytrace_daily_sync",MODE_PRIVATE);
            String today=LocalDate.now(BEIJING).toString();
            if(today.equals(p.getString("last_attempt_date","")))return;
            if(!p.edit().putString("last_attempt_date",today).commit())
                throw new IllegalStateException("无法保存每日同步状态");
            syncWithHistory(token);
        }catch(Exception e){
            error("每日同步未能完成，本机记录保留；可手动同步：" + safeMessage(e));
        }
    }

    private JSONArray localRawNotes() throws Exception {
        return plain.getRaw();
    }

    private void sendPending() throws Exception {
        JSONArray pending = plain.getPending();
        JSONObject update = message("pending");
        update.put("count", pending.length());
        update.put("events", pending);
        reply(update);
    }

    private void markRawUploaded(String id) throws Exception {
        JSONArray history = localRawNotes();
        for (int i = 0; i < history.length(); i++) {
            JSONObject note = history.getJSONObject(i);
            if (id.equals(note.optString("id"))) {
                note.put("local_status", "uploaded");
                break;
            }
        }
        plain.putRaw(history);
        JSONObject update = message("raw_history");
        update.put("notes", history);
        reply(update);
    }

    /** Upload all events from the same calendar day in one request.
     * The durable queue is shortened ONLY after GitHub confirms that date;
     * any timeout or conflict leaves that date's events available for retry.
     * Raw inbox notes retain their independent, idempotent uploads. */
    private void drainPending(String token) throws Exception {
        JSONArray pending = plain.getPending();
        while (pending.length() > 0) {
            JSONObject first = pending.getJSONObject(0);
            boolean isRaw = "raw_note".equals(first.optString("type"));
            java.util.HashSet<String> uploadedIds = new java.util.HashSet<>();
            JSONArray completed = new JSONArray();
            if (isRaw) {
                github.createRawNote(token, first);
                uploadedIds.add(first.getString("id"));
                completed.put(first);
            } else {
                String date = first.getString("date");
                for (int i = 0; i < pending.length(); ++i) {
                    JSONObject event = pending.getJSONObject(i);
                    if (!"raw_note".equals(event.optString("type")) &&
                            date.equals(event.optString("date"))) {
                        completed.put(event);
                        uploadedIds.add(event.getString("id"));
                    }
                }
                github.createEvents(token, completed); // A single daily JSON commit.
            }
            JSONArray remaining = new JSONArray();
            for (int i = 0; i < pending.length(); ++i) {
                JSONObject event = pending.getJSONObject(i);
                if (!uploadedIds.contains(event.optString("id")))
                    remaining.put(event);
            }
            // A successful remote write is the ONLY point at which we advance
            // the local queue. UUID de-duplication also covers lost responses.
            plain.putPending(remaining);
            pending = remaining;
            if (isRaw) {
                markRawUploaded(first.getString("id"));
                JSONObject result = message("raw_uploaded");
                result.put("id", first.getString("id"));
                reply(result);
            } else {
                JSONObject result = message("saved_batch");
                result.put("count", completed.length());
                result.put("date", first.getString("date"));
                reply(result);
            }
            sendPending();
        }
    }

    private static String safeMessage(Exception e) {
        String s = e.getMessage();
        return s == null ? "未知错误" : s.length() > 140 ? s.substring(0, 140) : s;
    }

    private static boolean majorExerciseRegion(String region) {
        return "胸".equals(region)||"肩".equals(region)||"背".equals(region)||"腿".equals(region);
    }
    private static String migrateExerciseRegion(String label,String region) {
        if (!majorExerciseRegion(region) && java.util.regex.Pattern.compile(
                "肱二|二头肌|二頭肌|biceps?|arm curl", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(label).find()) return "肩";
        return region;
    }
    private static JSONObject validateCatalog(String request) throws Exception {
        JSONObject input = new JSONObject(request);
        if (input.optInt("schema_version", 1) != 1) {
            throw new IllegalArgumentException("动作库 JSON 版本不兼容");
        }
        String mode = input.optString("sort_mode", "recent");
        if (!"recent".equals(mode) && !"region".equals(mode)) {
            throw new IllegalArgumentException("动作排序方式不合法");
        }
        JSONArray custom = input.optJSONArray("custom");
        if (custom == null) custom = new JSONArray();
        if (custom.length() > 64) throw new IllegalArgumentException("自定义动作最多64项");
        JSONArray hidden = input.optJSONArray("hidden");
        if (hidden == null) hidden = new JSONArray();
        if (hidden.length() > 128) throw new IllegalArgumentException("隐藏动作数量超出限制");

        JSONArray sanitizedCustom = new JSONArray();
        java.util.HashSet<String> ids = new java.util.HashSet<>();
        for (int i=0; i<custom.length(); ++i) {
            JSONObject item = custom.getJSONObject(i);
            String id = item.optString("id");
            String label = item.optString("label").trim();
            String region = item.optString("region").trim();
            if (!id.matches("custom_[a-z0-9]{8,32}") || !ids.add(id) ||
                    label.isEmpty() || label.length()>60 ||
                    label.matches("(?s).*?[\\p{Cntrl}].*") ||
                    !("胸".equals(region)||"肩".equals(region)||"背".equals(region)||
                      "腿".equals(region)||"手臂".equals(region)||
                      "核心".equals(region)||"其他".equals(region))) {
                throw new IllegalArgumentException("自定义动作 ID、名称或部位不合法");
            }
            JSONObject entry = new JSONObject();
            entry.put("id", id);entry.put("label",label);entry.put("region",migrateExerciseRegion(label,region));
            sanitizedCustom.put(entry);
        }
        java.util.HashSet<String> hideIds = new java.util.HashSet<>();
        JSONArray sanitizedHidden = new JSONArray();
        for (int i=0; i<hidden.length(); ++i) {
            String id = hidden.getString(i);
            if (!id.matches("[a-z][a-z0-9_]{1,50}")) {
                throw new IllegalArgumentException("隐藏动作标识不合法");
            }
            if (hideIds.add(id)) sanitizedHidden.put(id);
        }
        JSONObject result = new JSONObject();
        result.put("schema_version", 1);
        result.put("sort_mode", mode);
        result.put("custom",sanitizedCustom);
        result.put("hidden",sanitizedHidden);
        JSONArray overrides = input.optJSONArray("overrides");
        JSONArray cleanOverrides = new JSONArray();
        java.util.HashSet<String> overrideIds = new java.util.HashSet<>();
        if (overrides != null) {
            if (overrides.length()>64) throw new IllegalArgumentException("动作修改数量超出限制");
            for (int i=0;i<overrides.length();i++) {
                JSONObject item=overrides.getJSONObject(i);
                String id=item.optString("id"),label=item.optString("label").trim(),region=item.optString("region");
                if (!id.matches("[a-z][a-z0-9_]{1,50}")||id.startsWith("custom_")||!overrideIds.add(id)||
                        label.isEmpty()||label.length()>60||label.matches("(?s).*?[\\p{Cntrl}].*")||
                        !majorExerciseRegion(region)) throw new IllegalArgumentException("动作修改名称或部位不合法");
                cleanOverrides.put(new JSONObject().put("id",id).put("label",label).put("region",region));
            }
        }
        result.put("overrides",cleanOverrides);
        return result;
    }

    private void sendCatalog(JSONObject catalog) throws Exception {
        JSONObject response = message("exercise_catalog");
        response.put("catalog",catalog);
        reply(response);
    }

    /** Prefer local unsynced catalog over remote; otherwise pull the shared GitHub file. */
    private void syncExerciseCatalog(String token) throws Exception {
        JSONObject local = plain.getCatalog();
        if (local.optBoolean("_dirty", false)) {
            String updatedSha = github.writeExerciseCatalog(token,local);
            local.put("_remote_sha", updatedSha);
            local.put("_dirty",false);
            plain.putCatalog(local);
            sendCatalog(local);
        } else {
            JSONObject remote = github.readExerciseCatalog(token);
            if (remote != null) {
                JSONObject clean = validateCatalog(remote.toString());
                clean.put("_remote_sha", remote.optString("_remote_sha", ""));
                clean.put("_dirty",false);
                plain.putCatalog(clean);
                sendCatalog(clean);
            } else {
                sendCatalog(local);
            }
        }
    }

    private JSONObject validatedEvent(String request) throws Exception {
        JSONObject input = new JSONObject(request);
        String date = input.getString("date");
        LocalDate day = LocalDate.parse(date);
        if (!day.toString().equals(date) || day.isAfter(LocalDate.now(BEIJING).plusDays(1))) {
            throw new IllegalArgumentException("训练日期不合法");
        }
        String id = input.getString("exercise_id");
        String ex = id, customLabel = null, customRegion = null;
        switch (id) {
            case "adductor": case "abductor": case "lateral_raise": case "row":
            case "assisted_pullup": case "assisted_dip":
            case "smith_bench": case "chest_press": case "pec_deck":
            case "reverse_fly": case "vertical_traction":
            case "prone_leg_curl": case "seated_leg_curl": case "hip_thrust":
            case "leg_press": case "leg_press_45": case "single_leg_press":
            case "leg_extension": case "shoulder_press": case "incline_chest_press":
            case "horizontal_bench": case "barbell_bench": case "dumbbell_bench":
            case "incline_dumbbell_bench": case "decline_bench":
            case "front_raise": case "rear_delt_fly":
            case "dumbbell_shoulder_press": case "overhead_press": case "face_pull":
                break;
            default:
                if (!id.matches("custom_[a-z0-9]{8,32}")) {
                    throw new IllegalArgumentException("未知训练动作，请在动作管理中新增");
                }
                JSONArray configured = plain.getCatalog().optJSONArray("custom");
                boolean found = false;
                if (configured != null) for (int i=0; i<configured.length(); ++i) {
                    JSONObject option = configured.getJSONObject(i);
                    if (id.equals(option.optString("id"))) {
                        customLabel = option.optString("label");
                        customRegion = migrateExerciseRegion(customLabel,option.optString("region"));
                        found = true;break;
                    }
                }
                if (!found) throw new IllegalArgumentException("自定义动作不存在，请先保存动作目录");
        }
        if (customLabel == null) {
            JSONArray overrides=plain.getCatalog().optJSONArray("overrides");
            if (overrides != null) for(int i=0;i<overrides.length();i++) {
                JSONObject option=overrides.getJSONObject(i);
                if(id.equals(option.optString("id"))) {
                    customLabel=option.optString("label");customRegion=option.optString("region");break;
                }
            }
        }
        int reps = input.getInt("reps");
        double kg = input.getDouble("kg");
        if (reps < 0 || reps > 200 || !Double.isFinite(kg) || kg < 0 || kg > 500
                || Math.rint(kg * 10) != kg * 10) {
            throw new IllegalArgumentException("重量须为0–500kg、最多一位小数；次数0–200（0=尝试失败）");
        }
        JSONObject result = new JSONObject();
        result.put("schema_version", 1);
        result.put("type", "workout");
        result.put("id", UUID.randomUUID().toString());
        result.put("date", date);
        result.put("exercise_id", ex);
        if (customLabel != null) {
            result.put("exercise_label", customLabel);
            result.put("exercise_region", customRegion);
        }
        result.put("reps", reps);
        if (reps == 0) result.put("attempt_status", "failed");
        String loadBasis = input.optString("load_basis", "machine");
        if (!"machine".equals(loadBasis) && !"per_side".equals(loadBasis) &&
            !"bodyweight".equals(loadBasis) && !"unspecified".equals(loadBasis)) {
            throw new IllegalArgumentException("重量记录方式不合法");
        }
        result.put("load_basis", loadBasis);
        int pulleyRatio=input.optInt("pulley_ratio",1);
        boolean ratioAllowed="machine".equals(loadBasis)&&!ex.equals("assisted_pullup")&&!ex.equals("assisted_dip");
        if((pulleyRatio!=1&&pulleyRatio!=2)||(!ratioAllowed&&pulleyRatio!=1))
            throw new IllegalArgumentException("滑轮倍率不合法");
        if(ratioAllowed){result.put("pulley_ratio",pulleyRatio);result.put("nominal_load_kg",kg);}
        String note = input.optString("note", "").trim();
        if (note.length() > 200 || note.matches("(?s).*?[\\p{Cntrl}].*")) {
            throw new IllegalArgumentException("训练备注过长或包含非法字符");
        }
        if (!note.isEmpty()) result.put("note", note);
        result.put(ex.equals("assisted_pullup") || ex.equals("assisted_dip") ?
                "assistance_kg" : "load_kg", kg/pulleyRatio);
        result.put("created_at", OffsetDateTime.now(BEIJING).toString());
        result.put("source", "bodytrace-android");
        return result;
    }


    /** A recorded set is never overwritten. Corrections have their own UUID and
     * are appended to the source day, so GitHub pull cannot resurrect deletions. */
    private static JSONObject validatedWorkoutEdit(String request) throws Exception {
        JSONObject input = new JSONObject(request);
        String date = input.getString("date");
        LocalDate day = LocalDate.parse(date);
        if(!date.equals(day.toString()) || day.isAfter(LocalDate.now(BEIJING).plusDays(1)))
            throw new IllegalArgumentException("修正日期不合法");
        String target=input.getString("target_id");
        if(!target.matches("[0-9a-fA-F-]{36}"))
            throw new IllegalArgumentException("目标训练记录没有可编辑 UUID");
        String action=input.getString("action");
        if(!"replace".equals(action) && !"delete".equals(action))
            throw new IllegalArgumentException("不支持该修正操作");
        JSONObject event=new JSONObject();
        event.put("schema_version",1);
        event.put("type","workout_edit");
        event.put("id",UUID.randomUUID().toString());
        event.put("date",date);
        event.put("target_id",target);
        event.put("action",action);
        if("replace".equals(action)){
            // The edit is stored next to the original row; the effective session
            // day can move without losing its stable UUID or creating a second row.
            String sessionDate=input.optString("session_date",date);
            LocalDate sessionDay=LocalDate.parse(sessionDate);
            if(!sessionDate.equals(sessionDay.toString()) ||
               sessionDay.isAfter(LocalDate.now(BEIJING).plusDays(1)))
                throw new IllegalArgumentException("修改后的训练日期不合法");
            event.put("session_date",sessionDate);
            String loadKey=input.getString("load_key");
            if(!"load_kg".equals(loadKey) && !"assistance_kg".equals(loadKey))
                throw new IllegalArgumentException("无效的负重字段");
            double load=input.getDouble("load_kg");
            int reps=input.getInt("reps");
            int copies=input.getInt("copies");
            if(!Double.isFinite(load) || load<0 || load>500 ||
               Math.abs(load*10-Math.rint(load*10))>0.00001 ||
               reps<0 || reps>200 || copies<1 || copies>10)
                throw new IllegalArgumentException("负重0–500kg、次数0–200、组数1–10；重量精度0.1kg");
            event.put("load_key",loadKey);
            int pulleyRatio=input.optInt("pulley_ratio",1);
            if((pulleyRatio!=1&&pulleyRatio!=2)||("assistance_kg".equals(loadKey)&&pulleyRatio!=1))
                throw new IllegalArgumentException("滑轮倍率不合法");
            double nominal=Math.round(load*10)/10.0;
            event.put("load_kg",nominal/pulleyRatio);
            if(input.has("pulley_ratio")&&"load_kg".equals(loadKey)){
                event.put("pulley_ratio",pulleyRatio);
                event.put("nominal_load_kg",nominal);
            }
            event.put("reps",reps);
            event.put("copies",copies);
            String note=input.optString("note","").trim();
            if(note.length()>200)throw new IllegalArgumentException("备注最多200字");
            event.put("note",note);
        }
        event.put("created_at",OffsetDateTime.now(BEIJING).toString());
        event.put("source","bodytrace-android");
        return event;
    }

    private static JSONObject validatedNutrition(String request) throws Exception {
        JSONObject input = new JSONObject(request);
        String date = input.getString("date");
        LocalDate day = LocalDate.parse(date);
        if (!date.equals(day.toString()) || day.isAfter(LocalDate.now(BEIJING).plusDays(1))) {
            throw new IllegalArgumentException("饮食日期不合法");
        }
        if ("daily_checkin".equals(input.optString("entry_kind"))) {
            String[] flags = new String[]{"intake_creatine", "intake_protein_powder",
                    "intake_carbs", "intake_sugar_oil"};
            JSONObject event = new JSONObject();
            event.put("schema_version", 1);
            event.put("type", "nutrition");
            event.put("id", UUID.randomUUID().toString());
            event.put("date", date);
            event.put("entry_kind", "daily_checkin");
            for (String key : flags) {
                if (!input.has(key) || !(input.get(key) instanceof Boolean)) {
                    throw new IllegalArgumentException("摄入勾选必须明确填写四个布尔值");
                }
                event.put(key, input.getBoolean(key));
            }
            event.put("source", "bodytrace-android");
            event.put("created_at", OffsetDateTime.now(BEIJING).toString());
            return event;
        }
        if (input.has("entry_kind")) {
            throw new IllegalArgumentException("未知饮食条目类型");
        }
        String food = input.getString("food").trim();
        if (food.isEmpty() || food.length() > 100) {
            throw new IllegalArgumentException("食物名称需1至100字符");
        }
        String meal = input.optString("meal", "other");
        if (!meal.equals("breakfast") && !meal.equals("lunch") &&
                !meal.equals("dinner") && !meal.equals("snack") && !meal.equals("other")) {
            throw new IllegalArgumentException("餐次不合法");
        }
        double grams = input.getDouble("grams");
        double kcal = input.getDouble("kcal_per_100g");
        double protein = input.has("protein_per_100g") ?
                input.getDouble("protein_per_100g") : 0;
        double carbs = input.has("carbs_per_100g") ?
                input.getDouble("carbs_per_100g") : 0;
        double fat = input.has("fat_per_100g") ?
                input.getDouble("fat_per_100g") : 0;
        if (!Double.isFinite(grams) || grams <= 0 || grams > 5000 ||
                !Double.isFinite(kcal) || kcal < 0 || kcal > 1200 ||
                !Double.isFinite(protein) || protein < 0 || protein > 100 ||
                !Double.isFinite(carbs) || carbs < 0 || carbs > 100 ||
                !Double.isFinite(fat) || fat < 0 || fat > 100) {
            throw new IllegalArgumentException("重量、热量或营养素超出合理输入范围");
        }
        JSONObject event = new JSONObject();
        event.put("schema_version", 1);
        event.put("type", "nutrition");
        event.put("id", UUID.randomUUID().toString());
        event.put("date", date);
        event.put("meal", meal);
        event.put("food", food);
        event.put("grams", grams);
        event.put("kcal_per_100g", kcal);
        if (input.has("protein_per_100g")) event.put("protein_per_100g", protein);
        if (input.has("carbs_per_100g")) event.put("carbs_per_100g", carbs);
        if (input.has("fat_per_100g")) event.put("fat_per_100g", fat);
        event.put("source", "bodytrace-android");
        event.put("created_at", OffsetDateTime.now(BEIJING).toString());
        return event;
    }


    /** Preserve only fields explicitly measured/edited; never copy old measurements. */
    private static JSONObject validatedMeasurement(String request) throws Exception {
        JSONObject input = new JSONObject(request);
        String date = input.getString("date");
        LocalDate day = LocalDate.parse(date);
        if (!date.equals(day.toString()) || day.isAfter(LocalDate.now(BEIJING).plusDays(1))) {
            throw new IllegalArgumentException("测量日期不合法");
        }
        JSONObject event = new JSONObject();
        event.put("schema_version", 1);
        event.put("type", "measurement");
        event.put("id", UUID.randomUUID().toString());
        event.put("date", date);
        final String[] keys = {"weight_kg", "body_fat_pct", "shoulder_cm", "chest_cm",
                "waist_cm", "upper_arm_cm", "abdomen_cm", "hip_cm", "thigh_cm",
                "calf_cm", "muscle_mass_kg", "skeletal_muscle_kg", "body_age_years"};
        int supplied = 0;
        for (String key : keys) {
            if (!input.has(key) || input.isNull(key)) continue;
            Object raw = input.get(key);
            if (!(raw instanceof Number)) throw new IllegalArgumentException(key + " 需要数字");
            double value = ((Number) raw).doubleValue();
            boolean bodyAge = key.equals("body_age_years");
            double min = key.equals("weight_kg") ? 20 : (key.equals("body_fat_pct") || bodyAge) ? 1 : 5;
            double max = bodyAge ? 150 : key.equals("body_fat_pct") ? 75 : 300;
            if (bodyAge && value != Math.rint(value)) throw new IllegalArgumentException("身体年龄需要整数");
            if (!Double.isFinite(value) || value < min || value > max ||
                    Math.abs(value * 10 - Math.rint(value * 10)) > 0.00001) {
                throw new IllegalArgumentException(key + " 超出范围或不是0.1精度");
            }
            event.put(key, Math.round(value * 10.0) / 10.0);
            supplied++;
        }
        if (supplied == 0) throw new IllegalArgumentException("请先选择至少一项本次实际测量数据");
        event.put("source", "bodytrace-android");
        event.put("created_at", OffsetDateTime.now(BEIJING).toString());
        return event;
    }

    private static JSONObject validatedRaw(String text) throws Exception {
        if (text == null || text.trim().isEmpty() || text.length() > 10000) {
            throw new IllegalArgumentException("Raw 原文必须为1至10000字符");
        }
        JSONObject note = new JSONObject();
        note.put("schema_version", 1);
        note.put("type", "raw_note");
        note.put("id", UUID.randomUUID().toString());
        note.put("date", LocalDate.now(BEIJING).toString());
        note.put("created_at", OffsetDateTime.now(BEIJING).toString());
        note.put("source", "bodytrace-android");
        note.put("status", "unprocessed");
        note.put("text", text);
        return note;
    }

    private final class Bridge {
        @JavascriptInterface public void pickAvatar() {
            runOnUiThread(() -> {
                try {
                    Intent choose = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    choose.addCategory(Intent.CATEGORY_OPENABLE);
                    choose.setType("image/*");
                    choose.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(choose, PICK_AVATAR_REQUEST);
                } catch (Exception e) {
                    error("打开图片选择器失败：" + safeMessage(e));
                }
            });
        }

        @JavascriptInterface public void ready() {
            if(uiBundles!=null)uiBundles.markReady();
            worker.execute(() -> {
                restore();
                sendUiPreferences();
                try{
                    android.content.SharedPreferences diagnostic=getSharedPreferences(
                        "bodytrace_startup_diagnostics",MODE_PRIVATE);
                    String detail=diagnostic.getString("last_error","");
                    if(!detail.isEmpty())
                        reply(message("startup_diagnostic")
                            .put("message",detail)
                            .put("when_ms",diagnostic.getLong("last_error_ms",0L)));
                }catch(Exception ignored){}
                // Show the local installed version without fetching GitHub.
                try{reply(message("apk_update").put("state","local_version")
                    .put("installed_version",apkUpdates.currentVersion())
                    .put("previous_version",apkUpdates.previousVersion()));}
                catch(Exception ignored){}
                uiReady = true;
                WorkFeatureUsage.snapshot(MainActivity.this,MainActivity.this::reply);
                openFeatureUsage();
                consumePendingSharedAvatar();
                sendSleepStatus();
                try{
                    if(uiBundles!=null)reply(uiBundles.status());
                }catch(Exception ignored){}
                syncOnceOnFirstOpenToday();
            });
        }

        @JavascriptInterface public void checkApkVersion(){
            worker.execute(()->{
                try{
                    // Report the local PackageManager version immediately, then
                    // make ONE small GitHub Release JSON request. No APK download.
                    reply(message("apk_update").put("state","version_checking")
                        .put("installed_version",apkUpdates.currentVersion())
                        .put("message","正在读取 GitHub 最新版本…"));
                    reply(apkUpdates.checkVersionsOnly());
                }catch(Exception e){
                    try{
                        JSONObject failed=message("apk_update")
                            .put("state","version_error")
                            .put("message","版本检查失败："+safeMessage(e));
                        try{failed.put("installed_version",apkUpdates.currentVersion());}
                        catch(Exception ignored){}
                        reply(failed);
                    }catch(Exception ignored){}
                }
            });
        }

        @JavascriptInterface public void fetchReleaseHistory(int page){
            worker.execute(()->{
                try{reply(ReleaseHistory.list(page));}
                catch(Exception e){
                    try{reply(message("release_history").put("state","error")
                        .put("page",page).put("message","版本历史查询失败："+safeMessage(e)));}
                    catch(Exception ignored){}
                }
            });
        }
        @JavascriptInterface public void fetchReleaseChanges(String previous,String current){
            worker.execute(()->{
                try{reply(ReleaseHistory.changes(previous,current));}
                catch(Exception e){
                    try{reply(message("release_history").put("state","error")
                        .put("previous",previous).put("current",current)
                        .put("message","提交对比失败："+safeMessage(e)));}
                    catch(Exception ignored){}
                }
            });
        }
        @JavascriptInterface public void githubRequestStats(){
            worker.execute(()->{
                try{reply(GitHubRequestStats.snapshot(MainActivity.this));}
                catch(Exception e){error("读取请求统计失败："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void checkApkUpdate(){
            worker.execute(()->{
                try{
                    JSONObject status=apkUpdates.checkAndPrepare(MainActivity.this::reply);
                    reply(status);
                    if("ready".equals(status.optString("state"))){
                        runOnUiThread(()->openVerifiedApkInstaller());
                    }
                }catch(Exception e){
                    try{
                        reply(message("apk_update").put("state","error")
                            .put("message","APK 更新失败："+safeMessage(e)));
                    }catch(Exception ignored){}
                }
            });
        }
        @JavascriptInterface public void importApkPatch(){
            runOnUiThread(()->{
                try{
                    Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    pick.setType("*/*");
                    pick.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(pick,PICK_APK_PATCH_REQUEST);
                }catch(Exception e){error("无法选择补丁："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void installPendingApk(){
            runOnUiThread(()->openVerifiedApkInstaller());
        }


        @JavascriptInterface public void checkUiUpdates(){
            worker.execute(()->{
                try {
                    if(uiBundles==null)
                        throw new IllegalStateException("请先安装支持界面增量更新的 APK");
                    reply(uiBundles.fetchLatest());
                }catch(Exception e){
                    JSONObject report=message("ui_update");
                    try{
                        report.put("state","error");
                        report.put("message","检查界面更新失败："+safeMessage(e));
                    }catch(Exception ignored){}
                    reply(report);
                }
            });
        }

        @JavascriptInterface public void rollbackUi(){
            worker.execute(()->{
                if(uiBundles!=null){
                    uiBundles.rollback();
                    try{reply(uiBundles.status());}catch(Exception ignored){}
                }
            });
        }

        @JavascriptInterface public void restartUi(){
            runOnUiThread(()->recreate());
        }

        @JavascriptInterface public void connect(String rawToken) {
            worker.execute(() -> {
                String token = rawToken == null ? "" : rawToken.trim();
                if (token.length() < 20 || token.length() > 300) {
                    error("请粘贴有效的 GitHub fine-grained token。");
                    return;
                }
                try {
                    // GitHub is an optional sync backend, not the primary UI store.
                    ensureMigrated();
                    // Do not describe a private-repo 404 as "repo missing":
                    // first test repository metadata, then Contents permission.
                    github.verifyRepositoryAccess(token);
                    // Connection validation is explicit, but does not imply
                    // upload/download. The first daily launch or Sync button does that.
                    vault.write("token",token);
                    JSONObject status=message("status");
                    status.put("connected",true);
                    status.put("repo",github.repositoryFullName());
                    reply(status);
                } catch (Exception e) {
                    error("连接失败：" + safeMessage(e));
                }
            });
        }
        @JavascriptInterface public void sync() {
            worker.execute(() -> {
                try {
                    ensureMigrated();
                    String token = vault.read("token");
                    if (token == null || token.isEmpty()) {
                        error("请先连接 GitHub"); return;
                    }
                    syncWithHistory(token);
                } catch (Exception e) { error(safeMessage(e)); }
            });
        }
        @JavascriptInterface public void readGitLog() {
            worker.execute(() -> {
                try {
                    String token = vault.read("token");
                    if (token == null || token.isEmpty()) {
                        throw new IllegalStateException("请先连接 GitHub");
                    }
                    JSONObject result = message("git_log");
                    result.put("commits", github.readRecentCommits(token));
                    result.put("repository", github.repositoryFullName());
                    reply(result);
                } catch (Exception e) {
                    try {
                        JSONObject response = message("git_log_error");
                        response.put("message", safeMessage(e));
                        reply(response);
                    } catch (Exception ignored) { }
                }
            });
        }
        @JavascriptInterface public void showViewModel() {
            worker.execute(() -> {
                try {
                    ensureMigrated();
                    JSONObject out = message("view_json");
                    out.put("view_model", new JSONObject(plain.getView()));
                    reply(out);
                } catch (Exception e) {
                    error("读取派生 JSON 失败：" + safeMessage(e));
                }
            });
        }

        @JavascriptInterface public void featureUsageSnapshot(){
            WorkFeatureUsage.snapshot(MainActivity.this,MainActivity.this::reply);
        }
        @JavascriptInterface public void featureUsageOpened(String id){
            WorkFeatureUsage.openedByUser(MainActivity.this,id);
        }
        @JavascriptInterface public void featureUsageCollection(boolean enabled){
            WorkFeatureUsage.setCollection(MainActivity.this,enabled,MainActivity.this::reply);
        }
        @JavascriptInterface public void featureUsageCloud(boolean enabled){
            WorkFeatureUsage.setCloud(MainActivity.this,enabled,MainActivity.this::reply);
        }
        @JavascriptInterface public void featureUsageSync(){
            worker.execute(()->{
                String pat="";
                try{pat=vault.read("token");}catch(Exception ignored){}
                WorkFeatureUsage.sync(MainActivity.this,pat,MainActivity.this::reply);
            });
        }

        /** Durable navigation preference, independent of WebView DOM Storage.
         * Synchronous commit avoids losing the last tap when the app closes. */
        @JavascriptInterface public void setUiNavigation(String mainPage){
            if(mainPage==null||!("home".equals(mainPage)||"analytics".equals(mainPage)||
                 "record".equals(mainPage)||"body".equals(mainPage)||
                 "sleep".equals(mainPage)||"voice".equals(mainPage)||
                 "settings".equals(mainPage)))return;
            boolean written=getSharedPreferences("bodytrace_ui_prefs",MODE_PRIVATE)
                .edit().putString("last_main_page",mainPage)
                .remove("overview_view").commit();
            if(!written)error("页面偏好保存失败");
        }

        /** The record-page e1RM predictor calibrates each exercise independently.
         * DOM Storage is disabled, so persist to native SharedPreferences. */
        @JavascriptInterface public String loadE1rmCalibration(){
            return getSharedPreferences("bodytrace_e1rm_calibration",MODE_PRIVATE)
                .getString("v1","{}");
        }

        @JavascriptInterface public boolean saveE1rmCalibration(String raw){
            try{
                if(raw==null||raw.length()>64000)
                    throw new IllegalArgumentException("e1RM 校准内容过大");
                JSONObject source=new JSONObject(raw);
                if(source.length()>250)
                    throw new IllegalArgumentException("校准动作数量超限");
                JSONObject clean=new JSONObject();
                java.util.Iterator<String> keys=source.keys();
                while(keys.hasNext()){
                    String id=keys.next();
                    if(!id.matches("[a-z][a-z0-9_]{1,63}"))
                        throw new IllegalArgumentException("无效的校准动作编号");
                    JSONObject item=source.optJSONObject(id);
                    if(item==null)throw new IllegalArgumentException("校准参数格式错误");
                    double coeff=item.optDouble("coeff",Double.NaN);
                    double gain=item.optDouble("gain",Double.NaN);
                    double offset=item.optDouble("offset",Double.NaN);
                    if(!Double.isFinite(coeff)||coeff<15||coeff>60||
                       !Double.isFinite(gain)||gain<0.05||gain>5||
                       !Double.isFinite(offset)||offset< -200||offset>500)
                        throw new IllegalArgumentException("校准参数超出有效范围");
                    clean.put(id,new JSONObject()
                        .put("coeff",coeff).put("gain",gain).put("offset",offset));
                }
                return getSharedPreferences("bodytrace_e1rm_calibration",MODE_PRIVATE)
                    .edit().putString("v1",clean.toString()).commit();
            }catch(Exception e){
                error("保存 e1RM 校准失败："+safeMessage(e));return false;
            }
        }

        /** Reference goals are local training preferences, not uploaded workout
         * entries. DOM storage is deliberately disabled in this WebView. */
        @JavascriptInterface public String loadStrengthGoals(){
            return getSharedPreferences("bodytrace_strength_goals",MODE_PRIVATE)
                .getString("v1","{}");
        }

        @JavascriptInterface public boolean saveStrengthGoals(String payload){
            try{
                if(payload==null||payload.length()>64000)
                    throw new IllegalArgumentException("目标设置过大");
                JSONObject input=new JSONObject(payload);
                if(input.length()>300)
                    throw new IllegalArgumentException("目标动作过多");
                JSONObject clean=new JSONObject();
                java.util.Iterator<String> keys=input.keys();
                while(keys.hasNext()){
                    String key=keys.next();
                    if(!key.matches("[a-zA-Z0-9_\\-]{1,72}\\|(machine|per_side|assisted|bodyweight)"))
                        throw new IllegalArgumentException("目标动作编号无效");
                    JSONObject item=input.optJSONObject(key);
                    if(item==null)throw new IllegalArgumentException("无效的目标数据");
                    Object rawKg=item.opt("kg");
                    double kg=rawKg==null||rawKg==JSONObject.NULL?0:item.optDouble("kg",0);
                    int reps=item.optInt("reps",8);
                    if(!Double.isFinite(kg)||kg<0||kg>1000||reps<1||reps>15)
                        throw new IllegalArgumentException("目标重量或次数无效");
                    String origin=item.optString("origin","manual");
                    if(!("manual".equals(origin)||"generated".equals(origin)||
                         "personal".equals(origin)||"device".equals(origin)||
                         "none".equals(origin)))
                        throw new IllegalArgumentException("目标来源无效");
                    JSONObject saved=new JSONObject();
                    if(kg>0)saved.put("kg",kg);
                    else saved.put("kg",JSONObject.NULL);
                    saved.put("reps",reps);
                    saved.put("hidden",item.optBoolean("hidden",false));
                    saved.put("origin",origin);
                    clean.put(key,saved);
                }
                return getSharedPreferences("bodytrace_strength_goals",MODE_PRIVATE)
                    .edit().putString("v1",clean.toString()).commit();
            }catch(Exception e){
                error("保存力量参考设置失败："+safeMessage(e));
                return false;
            }
        }

        /** External standards are opened OUTSIDE the bridge-enabled WebView.
         * The slug is restricted to a fixed HTTPS path. */
        @JavascriptInterface public void openStrengthGuide(String slug){
            if(slug==null||slug.length()>70||!slug.matches("[a-z]+(-[a-z]+)*"))return;
            Uri destination=Uri.parse(
                "https://strengthlevel.com/strength-standards/"+slug+"/kg");
            runOnUiThread(()->{
                try{startActivity(new Intent(Intent.ACTION_VIEW,destination)
                    .addCategory(Intent.CATEGORY_BROWSABLE));}
                catch(Exception e){error("无法打开标准查询网页："+safeMessage(e));}
            });
        }

        /** Machine selection is a local per-exercise preference, never a historical edit. */
        @JavascriptInterface public void setExercisePulleyRatio(String exerciseId,int ratio){
            if(exerciseId==null||!exerciseId.matches("[a-zA-Z0-9_-]{1,100}")||(ratio!=1&&ratio!=2))return;
            boolean written=getSharedPreferences("bodytrace_ui_prefs",MODE_PRIVATE)
                .edit().putInt("pulley_ratio_"+exerciseId,ratio).commit();
            if(!written)error("器械倍率保存失败");
        }

        /** Persist the overview-only strength dashboard expansion. */
        @JavascriptInterface public void setHomeTrendExpanded(boolean expanded){
            boolean written=getSharedPreferences("bodytrace_ui_prefs",MODE_PRIVATE)
                .edit().putBoolean("home_trend_expanded",expanded).commit();
            if(!written)error("概况力量趋势展开状态保存失败");
        }

        /** Persist expansion of the per-exercise chart section across app restarts. */
        @JavascriptInterface public void setStrengthDetailExpanded(boolean expanded){
            boolean written=getSharedPreferences("bodytrace_ui_prefs",MODE_PRIVATE)
                .edit().putBoolean("strength_detail_expanded",expanded).commit();
            if(!written)error("单动作详情展开状态保存失败");
        }

        /** Save the page's document scroll offset when switching tabs or pausing.
         * Do not write on every scroll frame. WebView DOM storage is disabled. */
        @JavascriptInterface public void setUiScrollPosition(String mainPage,int top){
            if(mainPage==null||!("home".equals(mainPage)||"analytics".equals(mainPage)||
                 "record".equals(mainPage)||"body".equals(mainPage)||
                 "sleep".equals(mainPage)||"voice".equals(mainPage)||
                 "settings".equals(mainPage)))return;
            getSharedPreferences("bodytrace_ui_prefs",MODE_PRIVATE)
                .edit().putInt("scroll_"+mainPage,Math.max(0,Math.min(top,2000000))).apply();
        }

        /** Keep rest timer and per-exercise rest presets after WebView recreation.
         * Persist only when the user changes a timer or preset, never per tick. */
        /** Keep optional recording settings collapsed/expanded between launches. */
        @JavascriptInterface public void setRecordAdvancedExpanded(boolean expanded){
            getSharedPreferences("bodytrace_ui_prefs",MODE_PRIVATE)
                .edit().putBoolean("record_advanced_expanded",expanded).apply();
        }

        @JavascriptInterface public void setRestTimerState(String json){
            try{
                if(json==null||json.length()>12000)
                    throw new IllegalArgumentException("休息设置过长");
                JSONObject request=new JSONObject(json);
                JSONObject safe=new JSONObject();
                boolean running=request.optBoolean("running",false);
                String exercise=request.optString("exercise_id","");
                long deadline=request.optLong("deadline_ms",0L);
                int seconds=request.optInt("duration_seconds",0);
                if(running&&(!exercise.matches("[a-z][a-z0-9_]{1,63}")||
                   seconds<30||seconds>600||deadline<=0||
                   deadline>System.currentTimeMillis()+24L*3600000L))
                    throw new IllegalArgumentException("无效的休息计时状态");
                safe.put("running",running);
                safe.put("deadline_ms",running?deadline:0L);
                safe.put("duration_seconds",running?seconds:0);
                safe.put("exercise_id",running?exercise:"");
                for(String category:new String[]{"overrides","goals"}){
                    JSONObject raw=request.optJSONObject(category);
                    JSONObject clean=new JSONObject();
                    if(raw!=null){
                        if(raw.length()>128)throw new IllegalArgumentException("动作设置太多");
                        java.util.Iterator<String> it=raw.keys();
                        while(it.hasNext()){
                            String key=it.next();
                            if(!key.matches("[a-z][a-z0-9_]{1,63}"))
                                throw new IllegalArgumentException("无效的动作编号");
                            int value=raw.getInt(key);
                            if("overrides".equals(category)?value<30||value>600:
                               !(value==2||value==3||value==4||value==5||
                                 value==6||value==8||value==10))
                                throw new IllegalArgumentException("组间休息或目标组数无效");
                            clean.put(key,value);
                        }
                    }
                    safe.put(category,clean);
                }
                if(!getSharedPreferences("bodytrace_ui_prefs",MODE_PRIVATE)
                     .edit().putString("rest_timer_state",safe.toString()).commit())
                    throw new IllegalStateException("休息设置写入失败");
            }catch(Exception ex){error("休息计时保存失败："+safeMessage(ex));}
        }

        @JavascriptInterface public void setWorkoutHistoryVisible(boolean visible){
            worker.execute(()->{
                try{
                    boolean written=getSharedPreferences("bodytrace_ui_prefs",MODE_PRIVATE)
                        .edit().putBoolean("show_workout_history",visible).commit();
                    if(!written)throw new IllegalStateException("偏好设置写入失败");
                    sendUiPreferences();
                }catch(Exception ex){
                    error("无法持久保存训练历史开关："+safeMessage(ex));
                }
            });
        }

        @JavascriptInterface public void saveCatalog(String catalogJson) {
            worker.execute(() -> {
                try {
                    ensureMigrated();
                    JSONObject clean = validateCatalog(catalogJson);
                    clean.put("_remote_sha", plain.getCatalog().optString("_remote_sha", ""));
                    clean.put("_dirty",true);
                    plain.putCatalog(clean);
                    sendCatalog(clean); // UI responds immediately offline.
                    // Dirty catalog is committed to GitHub at the next scheduled
                    // or explicitly requested sync, never on each local edit.
                } catch (Exception e) {
                    error("动作管理保存失败：" + safeMessage(e));
                }
            });
        }

        @JavascriptInterface public void save(String eventJson) {
            saveBatch(eventJson); // Backward compatible one-set bridge method.
        }
        @JavascriptInterface public void saveBatch(String batchJson) {
            worker.execute(() -> {
                try {
                    ensureMigrated();
                    JSONObject params = new JSONObject(batchJson);
                    int setCount = params.optInt("sets", 1);
                    if (setCount < 1 || setCount > 10)
                        throw new IllegalArgumentException("连续组数仅支持1–10组");
                    // Validate every request before mutating local storage.
                    JSONObject first = validatedEvent(batchJson);
                    JSONArray created = new JSONArray().put(first);
                    for (int i = 1; i < setCount; ++i) created.put(validatedEvent(batchJson));

                    JSONArray pending = plain.getPending();
                    JSONArray days = localDays();
                    for (int i = 0; i < created.length(); ++i) {
                        JSONObject event = created.getJSONObject(i);
                        pending.put(event);
                        days = appendLocal(days, event);
                    }
                    // Persist queue before UI refresh/network to survive interruptions.
                    plain.putPending(pending);
                    plain.putDays(days);
                    WorkFeatureUsage.trainingSaved(MainActivity.this);
                    JSONObject view = ViewProjector.project(days);
                    plain.putView(view);
                    JSONObject saved = message("local_saved");
                    saved.put("event", first);
                    saved.put("events", created);
                    saved.put("count", pending.length());
                    saved.put("days", days);
                    saved.put("view_model", view);
                    reply(saved);
                    // Queue is durable; no automatic GitHub request on save.
                } catch (Exception e) {
                    error("记录训练失败：" + safeMessage(e));
                }
            });
        }
        @JavascriptInterface public void editWorkout(String json) {
            worker.execute(()->{
                try{
                    ensureMigrated();
                    JSONObject event=validatedWorkoutEdit(json);
                    JSONArray days=localDays();
                    String target=event.getString("target_id");
                    JSONObject day=null;
                    for(int i=0;i<days.length();i++){
                        JSONObject item=days.getJSONObject(i);
                        if(event.getString("date").equals(item.optString("date"))){day=item;break;}
                    }
                    if(day==null)throw new IllegalArgumentException("该日期没有原始训练记录");
                    // Materialize existing edits first. Also permit future edits of
                    // duplicated sets with deterministic, stable UUIDs.
                    JSONArray effective=WorkoutEdits.apply(day.optJSONArray("workouts"),
                        day.optJSONArray("workout_edits"));
                    boolean present=false;
                    for(int i=0;i<effective.length();i++){
                        if(target.equals(effective.getJSONObject(i).optString("id"))){
                            present=true;break;
                        }
                    }
                    if(!present)throw new IllegalArgumentException("此训练组已经删除或不存在，请刷新后再操作");
                    JSONArray pending=plain.getPending();
                    pending.put(event);
                    days=appendLocal(days,event);
                    // Offline-first: queue is durable before any GitHub calls.
                    plain.putPending(pending);
                    plain.putDays(days);
                    JSONObject view=ViewProjector.project(days);
                    plain.putView(view);
                    JSONObject msg=message("workout_edit_local_saved");
                    msg.put("event",event);
                    msg.put("count",pending.length());
                    msg.put("view_model",view);
                    reply(msg);
                    // Workout corrections stay in the local outbox until daily/manual sync.
                }catch(Exception e){error("训练修正失败："+safeMessage(e));}
            });
        }

        @JavascriptInterface public void saveMeasurement(String measurementJson) {
            worker.execute(() -> {
                try {
                    ensureMigrated();
                    JSONObject event = validatedMeasurement(measurementJson);
                    JSONArray pending = plain.getPending();
                    pending.put(event);
                    plain.putPending(pending);
                    JSONArray days = appendLocal(localDays(), event);
                    plain.putDays(days);
                    JSONObject view = ViewProjector.project(days);
                    plain.putView(view);
                    JSONObject saved = message("measurement_local_saved");
                    saved.put("event", event);
                    saved.put("count", pending.length());
                    saved.put("view_model", view);
                    reply(saved);
                    // Measurement remains local until daily/manual sync.
                } catch (Exception e) {
                    error("记录身体数据失败：" + safeMessage(e));
                }
            });
        }
        @JavascriptInterface public void sleepImport(String reportedStart){
            runOnUiThread(()->{
                try{
                    if(SleepRecorderService.isRecording())
                        throw new IllegalStateException("请先停止当前录音再导入");
                    if(reportedStart!=null && !reportedStart.trim().isEmpty()){
                        LocalDateTime.parse(reportedStart.trim(),DateTimeFormatter.ISO_LOCAL_DATE_TIME);
                    }
                    pendingSleepStart=reportedStart==null?"":reportedStart.trim();
                    Intent choose=new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    choose.addCategory(Intent.CATEGORY_OPENABLE);
                    choose.setType("audio/*");
                    choose.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(choose,PICK_SLEEP_AUDIO_REQUEST);
                }catch(Exception ex){error("无法打开录音选择器："+safeMessage(ex));}
            });
        }

        @JavascriptInterface public void phoneUsageSync(){
            worker.execute(()->{
                try{
                    PhoneUsageDaily usage=new PhoneUsageDaily(MainActivity.this);
                    if(!usage.enabled())throw new IllegalStateException("请先启用每日同步");
                    if(!usage.ready())throw new IllegalStateException("请先授予使用情况访问权限");
                    String token=vault.read("token");
                    if(token==null||token.isEmpty())throw new IllegalStateException("请先连接私有数据仓库");
                    usage.sync(github,token);
                }catch(Exception e){error("手机用量同步失败："+safeMessage(e));}
                finally{sendPhoneUsageStatus();}
            });
        }
        @JavascriptInterface public void phoneUsageStatus(){
            worker.execute(MainActivity.this::sendPhoneUsageStatus);
        }
        @JavascriptInterface public void phoneUsageCutoff(int hour){
            worker.execute(()->{
                try{new PhoneUsageDaily(MainActivity.this).setCutoff(hour);}
                catch(Exception e){error(safeMessage(e));}
                sendPhoneUsageStatus();
            });
        }
        @JavascriptInterface public void phoneUsageEnabled(boolean enabled){
            worker.execute(()->{
                new PhoneUsageDaily(MainActivity.this).setEnabled(enabled);
                if(!PhoneUsageJob.schedule(getApplicationContext()))error("手机用量后台任务调度失败，可稍后重试");
                sendPhoneUsageStatus();
            });
        }

        @JavascriptInterface public void phoneSleepReports(){
            worker.execute(MainActivity.this::sendPhoneSleepReports);
        }
        @JavascriptInterface public void reviewPhoneSleep(String id,String decision){
            worker.execute(()->{
                try{
                    new PhoneSleepHistory(MainActivity.this).review(id,decision);
                    sendPhoneSleepReports();
                }catch(Exception failure){
                    error("手机行为确认保存失败："+safeMessage(failure));
                    sendPhoneSleepReports(); // Clear UI busy state even on failure.
                }
            });
        }
        @JavascriptInterface public void requestPhoneUsageAccess(){
            runOnUiThread(()->{
                try{
                    if(new PhoneSleepHistory(MainActivity.this).hasUsageAccess()){
                        worker.execute(MainActivity.this::sendPhoneSleepReports);
                        return;
                    }
                    awaitingPhoneUsagePermission=true;
                    Intent settings=new Intent(
                        android.provider.Settings.ACTION_USAGE_ACCESS_SETTINGS);
                    startActivity(settings);
                }catch(Exception e){
                    awaitingPhoneUsagePermission=false;
                    error("无法打开手机使用情况权限设置："+safeMessage(e));
                }
            });
        }

        @JavascriptInterface public void vivoSleepProbe(){
            // Never request private permissions silently or send results online.
            worker.execute(()->{
                try{reply(new VivoSleepProbe(MainActivity.this).read());}
                catch(Exception e){
                    try{reply(message("vivo_sleep").put("capability","ERROR")
                        .put("message","vivo 健康读取失败："+safeMessage(e)));}
                    catch(Exception ignored){}
                }
            });
        }

        @JavascriptInterface public void voiceLabStart(String requestedMode){
            runOnUiThread(()->{
                if(!("pitch".equals(requestedMode)||"phoneme".equals(requestedMode))){
                    error("无效的实时声音模式");return;
                }
                if(cueRecorder!=null){
                    try{reply(message("voice_lab").put("mode",requestedMode)
                        .put("state","error").put("message","请先结束提示音录制"));}
                    catch(Exception ignored){}
                    return;
                }
                if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=
                        PackageManager.PERMISSION_GRANTED){
                    pendingVoiceLabMode=requestedMode;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},
                        VOICE_LAB_MIC_PERMISSION_REQUEST);
                }else voiceLab.start(requestedMode);
            });
        }
        @JavascriptInterface public void voiceLabLookupWord(String word){
            worker.execute(()->voiceLab.lookupWord(word));
        }
        @JavascriptInterface public void voiceLabPlayPhoneme(String ipa){
            if(ipa==null||ipa.codePointCount(0,ipa.length())>4)return;
            runOnUiThread(()->ipaSamplePlayer.play(ipa));
        }
        @JavascriptInterface public void voiceLabSpeakReference(String word,String language){
            if(word==null||word.length()>40||
                !("en".equals(language)||"zh".equals(language)))return;
            if("en".equals(language)&&!word.matches("[A-Za-z]{1,40}"))return;
            if("zh".equals(language)&&!word.matches("[\\p{IsHan}]{1,6}"))return;
            java.util.Locale loc="zh".equals(language)?java.util.Locale.SIMPLIFIED_CHINESE:
                java.util.Locale.UK;
            runOnUiThread(()->playVoiceIpaWord(word,loc));
        }
        @JavascriptInterface public void voiceLabSpeakExample(String word){
            if(word==null||!word.matches("[A-Za-z]{1,32}")){
                voiceIpaTtsReport("示例词只能包含英文字母");return;
            }
            runOnUiThread(()->playVoiceIpaWord(word,java.util.Locale.UK));
        }

        @JavascriptInterface public void voiceLabSetLanguage(String language){
            voiceLab.setLanguage(language);
        }
        @JavascriptInterface public void voiceLabStop(){
            runOnUiThread(()->{
                pendingVoiceLabMode="";
                voiceLab.cancel(true);
            });
        }
        @JavascriptInterface public void voiceLabFinishPhoneme(){
            runOnUiThread(()->voiceLab.finishPhoneme());
        }
        @JavascriptInterface public void voiceModelsStatus(){
            worker.execute(()->{
                try{reply(phoneModels.state("手机本地模型状态"));}
                catch(Exception e){error("读取音素模型列表失败："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void voiceModelsInstall(String modelId){
            worker.execute(()->{
                try{
                    if("all".equals(modelId))
                        phoneModels.installAll(MainActivity.this::reply);
                    else phoneModels.install(modelId,MainActivity.this::reply);
                }
                catch(Exception e){
                    try{reply(message("voice_models").put("state","error")
                        .put("id",modelId).put("message","模型安装失败："+safeMessage(e)));}
                    catch(Exception ignored){}
                    try{reply(phoneModels.state("下载失败："+safeMessage(e)+
                        "；已完整资源不会重复下载"));}
                    catch(Exception ignored){}
                }
            });
        }
        @JavascriptInterface public void voiceModelsSelect(String modelId){
            worker.execute(()->{
                try{
                    phoneModels.select(modelId);
                    reply(phoneModels.state("已切换所选音素模型"));
                }catch(Exception e){error("模型切换失败："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void voiceModelsDelete(String modelId){
            worker.execute(()->{
                try{
                    if(voiceLab.isRunning())
                        throw new IllegalStateException("请先结束麦克风录音");
                    phoneModels.delete(modelId);
                    reply(phoneModels.state("已删除模型包；APK 无需重新安装"));
                }catch(Exception e){error("删除模型失败："+safeMessage(e));}
            });
        }

        @JavascriptInterface public void voiceLabCapabilities(){
            runOnUiThread(()->{
                try{
                    reply(message("voice_lab").put("state","capabilities")
                        .put("raw_pcm",true).put("pitch_yin",true)
                        .put("acoustic_vowel_probe",true)
                        .put("acoustic_fricative_probe",true)
                        .put("segment_on_release",true)
                        .put("trained_phone_model",false)
                        .put("recognition_uses_asr",false));
                }catch(Exception ignored){}
            });
        }

        @JavascriptInterface public void sleepMaterialAction(String kind,String id,String action){
            worker.execute(()->{
                try{
                    boolean sound="sound".equals(kind)&&CueLibrary.validId(id);
                    boolean vibration="vibration".equals(kind)&&VibrationLibrary.validId(id);
                    if(!sound&&!vibration)throw new IllegalArgumentException("只能操作自定义素材");
                    String msg;
                    if("upload".equals(action)){
                        String token=vault.read("token");
                        if(token==null||token.isEmpty())throw new IllegalStateException("请先在日志页连接私有 GitHub 数据仓库");
                        byte[] bytes=sound?CueLibrary.backup(MainActivity.this,id):
                            VibrationLibrary.load(MainActivity.this,id).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
                        github.uploadFeedbackMaterial(token,kind,id,bytes);
                        msg="已备份到私有 GitHub";
                    }else if("delete".equals(action)){
                        if(SleepRecorderService.isFeedbackEnabled()||SnoreFeedbackController.isCuePlaying())
                            throw new IllegalStateException("请先关闭自动反馈和试听");
                        // Validate existence before adjusting the saved selection.
                        if(sound){if(!CueLibrary.file(MainActivity.this,id).isFile())throw new IllegalStateException("录音素材不存在");}
                        else VibrationLibrary.load(MainActivity.this,id);
                        SnoreFeedbackController.Settings settings=SnoreFeedbackController.Settings.load(MainActivity.this);
                        if(sound&&id.equals(settings.sound)){settings.sound="soft";settings.soundRhythm="single";settings.soundMs=0;}
                        if(vibration&&id.equals(settings.vibrationPattern)){settings.vibrationPattern="triplet";settings.vibrate=false;}
                        java.util.ArrayList<String> pool=new java.util.ArrayList<>(java.util.Arrays.asList((sound?settings.soundPool:settings.vibrationPool).split(",")));
                        pool.removeIf(id::equals);
                        String remaining=String.join(",",pool);
                        if(remaining.isEmpty())remaining="__none__";
                        if(sound)settings.soundPool=remaining;else settings.vibrationPool=remaining;
                        SnoreFeedbackController.Settings.save(MainActivity.this,settings.json().toString());
                        if(sound)CueLibrary.remove(MainActivity.this,id);else VibrationLibrary.remove(MainActivity.this,id);
                        msg="已删除本机素材，GitHub 备份及历史记录保留";
                    }else throw new IllegalArgumentException("未知素材操作");
                    reply(message("sleep_feedback_material_action").put("ok",true).put("kind",kind).put("id",id).put("action",action).put("message",msg));
                    reply(SleepRecorderService.feedbackStatus(MainActivity.this));
                }catch(Exception e){
                    try{reply(message("sleep_feedback_material_action").put("ok",false).put("kind",kind).put("id",id).put("action",action).put("message",safeMessage(e)));reply(SleepRecorderService.feedbackStatus(MainActivity.this));}catch(Exception ignored){}
                }
            });
        }
        @JavascriptInterface public void sleepVibrationSave(String raw){
            worker.execute(()->{try{
                JSONObject cue=VibrationLibrary.save(MainActivity.this,raw);
                reply(SleepRecorderService.feedbackStatus(MainActivity.this));
                reply(message("sleep_feedback_material_saved").put("kind","vibration").put("id",cue.getString("id")));
            }catch(Exception ex){error("自定义振动保存失败："+safeMessage(ex));}});
        }
        @JavascriptInterface public void sleepVibrationTouch(int percent){
            runOnUiThread(()->{try{
                if(SleepRecorderService.isFeedbackEnabled()||SnoreFeedbackController.isCuePlaying())return;
                android.os.Vibrator v=SnoreFeedbackController.getVibrator(MainActivity.this);
                if(v==null||!v.hasVibrator())return;
                if(percent<=0){v.cancel();return;}
                int p=Math.max(1,Math.min(100,percent));
                boolean amplitude=v.hasAmplitudeControl()&&!SnoreFeedbackController.Settings.load(MainActivity.this).vibrationCompatibility;
                android.os.VibrationEffect effect=android.os.VibrationEffect.createOneShot(amplitude?100:Math.max(1,p),amplitude?Math.max(1,Math.round(p*255/100f)):android.os.VibrationEffect.DEFAULT_AMPLITUDE);
                v.vibrate(effect,new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).build());
            }catch(Exception ignored){}});
        }
        @JavascriptInterface public void sleepCueImport(boolean record){
            runOnUiThread(()->{try{
                if(record){startCueRecord();return;}
                if(cueRecorder!=null)throw new IllegalStateException("请先结束提示音录制");
                Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("audio/*").addCategory(Intent.CATEGORY_OPENABLE);
                startActivityForResult(i,7211);
            }catch(Exception e){error("反馈录音入口失败："+safeMessage(e));}});
        }
        @JavascriptInterface public void sleepExperimentSelfReport(String kind,String expectedTrial){
            worker.execute(()->{try{
                JSONObject state=FeedbackExperiment.selfReport(MainActivity.this,kind,expectedTrial);
                reply(message("sleep_feedback_self_report").put("ok",true).put("state",state));
            }catch(Exception ex){try{reply(message("sleep_feedback_self_report").put("ok",false).put("message",safeMessage(ex)));}catch(Exception ignored){}}});
        }
        @JavascriptInterface public void sleepExperimentReview(String scope){
            worker.execute(()->{try{
                if(!"acceptable".equals(scope)&&SleepRecorderService.isFeedbackEnabled())
                    startService(new Intent(MainActivity.this,SleepRecorderService.class).setAction(SleepRecorderService.ACTION_FEEDBACK_OFF));
                FeedbackExperiment.reject(MainActivity.this,scope);reply(SleepRecorderService.feedbackStatus(MainActivity.this));
            }catch(Exception e){error("反馈实验评价失败："+safeMessage(e));}});
        }
        @JavascriptInterface public void sleepExperimentExclude(String kind,String id){
            worker.execute(()->{try{
                if(SleepRecorderService.isFeedbackEnabled())startService(new Intent(MainActivity.this,SleepRecorderService.class).setAction(SleepRecorderService.ACTION_FEEDBACK_OFF));
                FeedbackExperiment.excludeType(MainActivity.this,kind,id);reply(SleepRecorderService.feedbackStatus(MainActivity.this));
            }catch(Exception e){error("排除刺激类型失败："+safeMessage(e));}});
        }
        @JavascriptInterface public void sleepExperimentRestore(String key){worker.execute(()->{try{FeedbackExperiment.restore(MainActivity.this,key);reply(SleepRecorderService.feedbackStatus(MainActivity.this));}catch(Exception e){error("恢复反馈限制失败："+safeMessage(e));}});}
        @JavascriptInterface public void sleepExperimentExport(){
            runOnUiThread(()->{try{startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,"mywork-feedback-experiments.jsonl"),7214);}
                catch(Exception e){error("反馈实验导出失败："+safeMessage(e));}});
        }
        @JavascriptInterface public String sleepReplaySettingsForPreview(){
            try{
                SnoreFeedbackController.Settings s=SnoreFeedbackController.Settings.load(MainActivity.this);
                return new JSONObject().put("window",s.triggerWindow).put("count",s.minimum)
                    .put("ai",s.threshold).put("rise",s.triggerRise).put("repeat",s.repeat).toString();
            }catch(Exception ignored){return "{}";}
        }
        @JavascriptInterface public String sleepReplayPreview(String raw) {
            try{return computeReplay(new JSONObject(raw)).toString();}
            catch(Exception e){return "{\"error\":\"模拟失败，请重新分析录音\"}";}
        }

        private JSONObject computeReplay(JSONObject input)throws Exception{
                JSONArray scores=input.getJSONArray("scores"), rms=input.getJSONArray("rms"), peaks=input.getJSONArray("shortRms");
                int size=scores.length();
                if(size>SnoreMetrics.MAX_SECONDS||rms.length()!=size||peaks.length()!=size)throw new IllegalArgumentException("曲线长度不一致");
                int window=Math.max(5,Math.min(120,input.getInt("window"))), required=Math.max(1,Math.min(Math.min(30,window),input.getInt("count")));
                int repeat=FeedbackPolicy.replayRepeat(Math.min(300,input.getInt("repeat")));
                FeedbackPolicy.ReplayGate gate=new FeedbackPolicy.ReplayGate(window,required,input.getDouble("ai"),input.getDouble("rise"));
                JSONArray markers=new JSONArray(), hits=new JSONArray(), limits=new JSONArray(), floors=new JSONArray();
                SnoreFeedbackController.Settings s=SnoreFeedbackController.Settings.load(MainActivity.this);
                s.threshold=input.getDouble("ai");
                String profile="v6:"+FeedbackExperiment.directProfile(s);
                android.content.SharedPreferences profilePrefs=FeedbackExperiment.prefs(MainActivity.this);
                int seed=profilePrefs.getInt("direct_seed_"+profile,s.startGain),cap=profilePrefs.getInt("direct_cap_"+profile,100);
                boolean outputAllowed=new FeedbackExperiment(MainActivity.this).enforceLimits(s)
                    &&(!s.soundEnabled||FeedbackPolicy.directSoundCap(s.volume,profilePrefs.getInt("soundLimit",100))>0)
                    &&(!s.vibrate||Math.min(s.vibrationAmplitude,s.vibrationMax)>0);
                int singleFrames=outputAllowed&&s.soundEnabled?SnoreFeedbackController.renderSingleSound(MainActivity.this,s).length:0;
                FeedbackPolicy.DirectGainState gain=new FeedbackPolicy.DirectGainState();
                gain.ensure(1,true,profile,seed,cap);
                FeedbackPolicy.ResponseObservation response=new FeedbackPolicy.ResponseObservation();
                response.configure(window,required);
                long last=-repeat,outputUntil=0,observeAt=0;
                String pending=null;
                boolean previous=false;
                for(int i=0;i<size;i++){
                    long now=i*1000L;
                    boolean valid=now>=outputUntil&&!scores.isNull(i)&&!rms.isNull(i)&&!peaks.isNull(i)
                        &&!(rms.optDouble(i,Double.NaN)==-96&&peaks.optDouble(i,Double.NaN)==-96);
                    boolean hit=gate.update(i,valid,scores.optDouble(i,Double.NaN),rms.optDouble(i,Double.NaN),peaks.optDouble(i,Double.NaN));
                    if(hit&&!previous)hits.put(i);
                    previous=hit;
                    limits.put(Double.isFinite(gate.decisionLimit())?gate.decisionLimit():JSONObject.NULL);
                    floors.put(Double.isFinite(gate.decisionFloor())?gate.decisionFloor():JSONObject.NULL);
                    if(gain.observeQuiet(i,valid,hit))gate.reset();
                    if(pending!=null){
                        String outcome=response.accept(i,valid,hit,now,observeAt);
                        if(outcome!=null){
                            boolean stopped="stopped".equals(outcome);
                            gain.outcome(1,pending,outcome,stopped?response.quiet():response.samples(),stopped?0:response.hits(),true);
                            pending=null;
                            if(!gain.followup())gate.reset();
                        }
                    }
                    if(FeedbackPolicy.canPlanV5(true,outputAllowed,valid,pending!=null,gate.ready(),gain.ready(),
                            FeedbackPolicy.directNightAllowed(markers.length(),s.maxCues),i-last<repeat,now<outputUntil)){
                        int plays=singleFrames>0?CuePcm.boundedRepeats(singleFrames,gain.repeats(),s.soundMsMax):0;
                        long frames=(long)singleFrames*plays+(long)(CuePcm.RATE/10)*Math.max(0,plays-1);
                        long duration=Math.max(frames*1000/CuePcm.RATE,s.vibrate?s.vibrationMs:0);
                        markers.put(new JSONObject().put("second",i).put("count",gate.hits())
                            .put("planned_sound_copies",plays).put("gain",gain.next()));
                        pending="replay-"+i;
                        gain.started(1,pending,gain.next(),Math.max(1,plays));gain.completed(1,pending,true);
                        outputUntil=now+duration+560;observeAt=now+duration+1560;
                        last=i;gate.reset();response.configure(window,required);
                    }
                }
                return new JSONObject().put("markers",markers).put("hits",hits).put("limits",limits).put("floors",floors);
        }

        // Prepare the JS string off the UI thread. No broadcast, audio bytes,
        // filesystem, or second decoder is involved in the live chart.
        private void replyLive(JSONObject frame){
            String script="window.bodyTraceReceive && window.bodyTraceReceive("+frame.toString()+")";
            runOnUiThread(()->{if(web!=null)web.evaluateJavascript(script,null);});
        }

        @JavascriptInterface public void sleepLiveReplay(String id,String raw,int count,int request){
            latestLiveReplay=request;
            liveReplayWorker.execute(()->{
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
                try{
                    LiveSleepTrace trace=SleepRecorderService.currentTrace(id);
                    if(trace==null||request!=latestLiveReplay)return;
                    JSONObject result=computeReplay(trace.replayInput(count,new JSONObject(raw)));
                    JSONArray markers=result.getJSONArray("markers"),hits=result.getJSONArray("hits"),
                        limits=result.getJSONArray("limits"),floors=result.getJSONArray("floors");
                    int mark=0,hit=0;
                    for(int from=0;from<count;from+=LiveSleepTrace.PAGE){
                        if(request!=latestLiveReplay||trace!=SleepRecorderService.currentTrace(id)
                            ||Thread.currentThread().isInterrupted())return;
                        int end=Math.min(count,from+LiveSleepTrace.PAGE);
                        JSONArray m=new JSONArray(),h=new JSONArray(),l=new JSONArray(),f=new JSONArray();
                        while(mark<markers.length()&&markers.getJSONObject(mark).getInt("second")<end)
                            m.put(markers.get(mark++));
                        while(hit<hits.length()&&hits.getInt(hit)<end)h.put(hits.get(hit++));
                        for(int i=from;i<end;i++){l.put(limits.get(i));f.put(floors.get(i));}
                        replyLive(message("sleep_live_replay").put("id",id).put("request",request)
                            .put("through_second",count).put("from_second",from).put("to_second",end)
                            .put("markers",m).put("hits",h).put("limits",l).put("floors",f));
                    }
                }catch(Exception failure){
                    try{replyLive(message("sleep_live_replay").put("id",id).put("request",request).put("error",true));}
                    catch(org.json.JSONException ignored){}
                }
            });
        }

        @JavascriptInterface public boolean sleepFeedbackSave(String raw) {
            try {
                SnoreFeedbackController.Settings.save(MainActivity.this,raw);
                return true;
            }catch(Exception e){error("反馈配置保存失败："+safeMessage(e));return false;}
        }
        @JavascriptInterface public void sleepMicMonitorStart(){
            runOnUiThread(()->{
                if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=
                        PackageManager.PERMISSION_GRANTED){
                    if(Build.VERSION.SDK_INT>=33)
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO,
                            Manifest.permission.POST_NOTIFICATIONS},
                            SLEEP_MONITOR_PERMISSION_REQUEST);
                    else requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},
                        SLEEP_MONITOR_PERMISSION_REQUEST);
                }else startMicMonitor();
            });
        }
        @JavascriptInterface public void sleepMicMonitorStop(){
            runOnUiThread(()->{
                if(SleepRecorderService.isRecording()){
                    error("正在录音，不能单独关闭麦克风；可以关闭反馈");
                    return;
                }
                if(SleepRecorderService.isMicrophoneActive())
                    startService(new Intent(MainActivity.this,SleepRecorderService.class)
                        .setAction(SleepRecorderService.ACTION_MONITOR_OFF));
            });
        }
        @JavascriptInterface public void sleepFlipStart(){
            runOnUiThread(()->{
                try{startForegroundService(new Intent(MainActivity.this,PhoneFlipTestService.class));}
                catch(Exception e){try{reply(message("sleep_flip_status").put("state","error")
                    .put("message","无法开始翻转测试："+safeMessage(e)).put("reported",false));}catch(Exception ignored){}}
            });
        }
        @JavascriptInterface public void sleepFlipCancel(){
            runOnUiThread(()->{
                if(!stopService(new Intent(MainActivity.this,PhoneFlipTestService.class)))reply(PhoneFlipTestService.status());
            });
        }
        @JavascriptInterface public void sleepFlipStatus(){reply(PhoneFlipTestService.status());}
        @JavascriptInterface public String sleepAutoRecoveryStatus(){
            return SleepRecorderService.autoRecoveryStatus(MainActivity.this).toString();
        }
        @JavascriptInterface public String sleepSetAutoRecovery(boolean enabled){
            SleepAutoRecovery.setEnabled(MainActivity.this,enabled);
            return sleepAutoRecoveryStatus();
        }
        @JavascriptInterface public void sleepFeedbackStatus(){
            worker.execute(()->{
                try{reply(SleepRecorderService.feedbackStatus(MainActivity.this));}
                catch(Exception e){error("无法读取实时反馈状态："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void sleepFeedbackMark(){
            try{
                if(!SleepRecorderService.markSnore(MainActivity.this)){
                    reply(message("sleep_feedback_error").put("message","请先开启麦克风采集"));return;
                }
                reply(SleepRecorderService.feedbackStatus(MainActivity.this));
            }catch(Exception e){error("鼾声标记失败："+safeMessage(e));}
        }
        @JavascriptInterface public void sleepSaveWearableReview(String sessionId,String raw){
            worker.execute(()->{
                try{
                    SleepSessions.saveWearableReview(MainActivity.this,sessionId,raw);
                    reply(message("sleep_wearable_saved").put("id",sessionId).put("ok",true));
                    sendSleepStatus();
                }catch(Exception e){
                    try{reply(message("sleep_wearable_saved").put("id",sessionId).put("ok",false).put("message",safeMessage(e)));}
                    catch(Exception ignored){}
                }
            });
        }
        @JavascriptInterface public void sleepRateNight(String sessionId,int quality){
            worker.execute(()->{try{
                SleepSessions.rateSleep(MainActivity.this,sessionId,quality);sendSleepStatus();
            }catch(Exception e){error("睡眠评分保存失败："+safeMessage(e));}});
        }
        @JavascriptInterface public void sleepCleanupStatus(){
            String state=sleepCleanupLatest;
            if(!state.isEmpty())try{reply(new JSONObject(state));}catch(Exception ignored){}
        }
        @JavascriptInterface public void sleepCleanOldAudio(){
            runOnUiThread(()->{
                if(SleepRecorderService.isRecording()||SleepAnalysisService.isRunning()){
                    sleepCleanupState("error",0,0,0,0,"请先停止录音或等当前分析完成");return;
                }
                if(!sleepCleanupBusy.compareAndSet(false,true))return;
                stopSleepPlayback();
                sleepCleanupState("running",0,0,0,0,"正在查找 30 天前的录音…");
                worker.execute(MainActivity.this::cleanOldSleepAudio);
            });
        }
        @JavascriptInterface public void sleepLoadSnoreReview(String sessionId,int request){
            snoreReviewWorker.execute(()->{
                JSONObject answer=message("sleep_snore_review");
                try{
                    answer.put("id",sessionId).put("request",request);
                    JSONObject session=SleepSessions.loadMetadata(MainActivity.this,sessionId);
                    long start=session.getLong("started_ms");
                    answer.put("started_ms",start);
                    String token=vault.read("token");
                    if(token==null||token.isEmpty())answer.put("status","disconnected");
                    else{
                        JSONArray events=github.readSnoreReview(token,sessionId,start);
                        answer.put("status","ready").put("events",events);
                    }
                }catch(Exception e){
                    // Never return a raw server response, private path, or token to the page.
                    try{answer.put("status",e instanceof java.io.IOException?"network":"unavailable");}
                    catch(Exception ignored){return;}
                }
                if(!snoreReviewWorker.isShutdown())reply(answer);
            });
        }
        @JavascriptInterface public void sleepUploadExperiment(String sessionId){
            worker.execute(()->{
                try{
                    String token=vault.read("token");
                    if(token==null||token.isEmpty())throw new IllegalStateException("请先在日志页连接私有 GitHub 数据仓库");
                    String path=syncSleepExperiment(token,sessionId);
                    reply(message("sleep_experiment_uploaded").put("id",sessionId).put("ok",true).put("path",path));
                    sendSleepStatus();
                }catch(Exception e){
                    try{reply(message("sleep_experiment_uploaded").put("id",sessionId).put("ok",false).put("message",safeMessage(e)));}
                    catch(Exception ignored){}
                }
            });
        }
        @JavascriptInterface public void sleepFeedbackExportSession(String sessionId){
            worker.execute(()->{
                try{
                    JSONObject snapshot=SleepSessions.experimentSnapshot(MainActivity.this,sessionId);
                    // Keep the full private snapshot intact; clipboard is a bounded summary.
                    String raw=SleepReport.compact(snapshot).toString();
                    runOnUiThread(()->{
                        try{android.content.ClipboardManager clipboard=(android.content.ClipboardManager)getSystemService(Context.CLIPBOARD_SERVICE);
                            clipboard.setPrimaryClip(android.content.ClipData.newPlainText(getString(R.string.app_name)+" 录音反馈日志",raw));
                            reply(message("sleep_feedback_session_exported").put("message","精简睡眠报告已复制到剪贴板"));}
                        catch(Exception e){error("反馈日志复制失败："+safeMessage(e));}
                    });
                }catch(Exception e){error("反馈日志读取失败："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void sleepFeedbackExportLog(){
            runOnUiThread(()->{
                try{
                    String raw=SleepRecorderService.liveLogExport().toString(2);
                    Intent share=new Intent(Intent.ACTION_SEND).setType("text/plain")
                        .putExtra(Intent.EXTRA_SUBJECT,getString(R.string.app_name)+" 实时鼾声实验记录")
                        .putExtra(Intent.EXTRA_TEXT,raw);
                    startActivity(Intent.createChooser(share,"分享或保存实验日志"));
                }catch(Exception e){error("鼾声反馈日志导出失败："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void sleepFeedbackPreview(String raw){
            try{
                SnoreFeedbackController.Settings settings=SnoreFeedbackController.Settings.parse(raw);
                JSONObject previewConfig=new JSONObject(raw);
                boolean motorTest=previewConfig.optBoolean("defaultMotorTest",false);
                boolean foregroundPreview=!previewConfig.optBoolean("nightChannelTest",false);
                if(motorTest){settings.soundEnabled=false;settings.vibrate=true;settings.vibrationMs=800;settings.vibrationPattern="continuous";settings.vibrationCompatibility=true;}
                new Thread(()->{
                    boolean played=false;
                    String failure="";
                    try{played=SnoreFeedbackController.playCue(getApplicationContext(),settings,
                        (samples,rate,duration,vibrate)->{
                            SleepRecorderService.recordPreview(MainActivity.this,settings,duration);
                            try{reply(SleepRecorderService.speakerWave(samples,rate,
                                duration,vibrate,"手动试听"));}
                            catch(Exception ignored){}
                        },foregroundPreview,motorTest);}catch(Exception e){failure=safeMessage(e);}
                    String channel=settings.vibrate?(settings.soundEnabled?"mixed":"vibration"):"sound";
                    String title=settings.vibrate?(settings.soundEnabled?"声音＋振动":"振动"):"声音";
                    try{reply(message("sleep_feedback_preview").put("ok",played).put("channel",channel)
                        .put("motor_test",motorTest).put("night_channel",!foregroundPreview)
                        .put("message",played?title+"请求已执行（请确认实际体感）":failure.isEmpty()?"仍在播放上一个提示":failure)); }
                    catch(Exception ignored){}
                },"snore-feedback-preview").start();
            }catch(Exception e){error("试听配置无效："+safeMessage(e));}
        }
        @JavascriptInterface public void sleepFeedbackStart(String raw){
            runOnUiThread(()->{
                try{
                    SnoreFeedbackController.Settings.save(MainActivity.this,raw);
                    if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=
                            PackageManager.PERMISSION_GRANTED){
                        if(Build.VERSION.SDK_INT>=33)
                            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO,
                                Manifest.permission.POST_NOTIFICATIONS},
                                SLEEP_FEEDBACK_PERMISSION_REQUEST);
                        else requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},
                            SLEEP_FEEDBACK_PERMISSION_REQUEST);
                    }else startSnoreFeedback();
                }catch(Exception e){error("实时反馈启动失败："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void sleepFeedbackStop(){
            runOnUiThread(()->{
                try{
                    if(SleepRecorderService.isFeedbackEnabled())
                        startService(new Intent(MainActivity.this,SleepRecorderService.class)
                            .setAction(SleepRecorderService.ACTION_FEEDBACK_OFF));
                    sleepHandler.postDelayed(()->worker.execute(()->{
                        try{reply(SleepRecorderService.feedbackStatus(MainActivity.this));}
                        catch(Exception ignored){}
                    }),500);
                }catch(Exception e){error("无法停止反馈："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void sleepCompareMetrics(boolean enabled){
            worker.execute(()->{
                sleepComparisonThreshold=enabled?SnoreFeedbackController.Settings.load(MainActivity.this).threshold:Double.NaN;
                sendSleepStatus();
            });
        }
        @JavascriptInterface public void sleepLiveTimeline(String session,int from,int revision,int eventFrom,int request){
            // Bounded in-memory read on the WebView bridge thread, independent
            // of slow history/network operations on the Activity worker.
            try{replyLive(SleepRecorderService.liveTimeline(session,from,revision,eventFrom)
                .put("type","sleep_live_timeline").put("request",request));}
            catch(Exception ignored){}
        }

        @JavascriptInterface public void sleepStatus(){
            worker.execute(MainActivity.this::sendSleepStatus);
        }
        @JavascriptInterface public void sleepRecover(String sessionId){
            worker.execute(()->{
                try{
                    JSONObject s=SleepSessions.loadMetadata(MainActivity.this,sessionId);
                    if(!SleepRecovery.pending(MainActivity.this,s))throw new IllegalStateException("断点已处理");
                    s.put("recovery_pending",true).put("recovery_save_only",
                        !RecordingBreaks.canResume(s,Math.max(1,s.optLong("duration_ms"))));
                    runOnUiThread(()->offerSleepRecovery(s,true));
                }catch(Exception e){sleepStartFailed("无法打开录音断点："+safeMessage(e));sendSleepStatus();}
            });
        }
        @JavascriptInterface public void sleepStart(){
            runOnUiThread(()->{
                if(SleepRecorderService.isRecording()){
                    worker.execute(MainActivity.this::sendSleepStatus);return;
                }
                if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
                    if(Build.VERSION.SDK_INT>=33)
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO,
                            Manifest.permission.POST_NOTIFICATIONS},SLEEP_AUDIO_PERMISSION_REQUEST);
                    else requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},
                        SLEEP_AUDIO_PERMISSION_REQUEST);
                }else startSleepCapture();
            });
        }
        @JavascriptInterface public void sleepSetStartTime(String sessionId,String localStart){
            worker.execute(()->{
                try{
                    SleepSessions.verifyId(sessionId);
                    JSONObject data=SleepSessions.loadMetadata(MainActivity.this,sessionId);
                    if(!SleepSessions.isExternal(data))
                        throw new IllegalArgumentException("APP 自录音有准确起点，无需修改");
                    if(SleepAnalysisService.isRunning()&&
                            sessionId.equals(SleepAnalysisService.currentId()))
                        throw new IllegalStateException("AI 分析进行中，请完成后再修正时间");
                    LocalDateTime local=LocalDateTime.parse(localStart,
                        DateTimeFormatter.ISO_LOCAL_DATE_TIME);
                    long start=local.toInstant(BEIJING).toEpochMilli();
                    if(start<946684800000L || start>System.currentTimeMillis()+86400000L)
                        throw new IllegalArgumentException("时间超出允许范围");
                    long duration=data.optLong("duration_ms",0);
                    data.put("started_ms",start);
                    data.put("ended_ms",start+duration);
                    data.put("date_basis","user_supplied");
                    // Metadata only. The stored waveform and 8h AI scores are untouched.
                    SleepSessions.write(MainActivity.this,data);
                    reply(message("sleep_start_updated").put("id",sessionId)
                        .put("started_ms",start));
                    sendSleepStatus();
                }catch(Exception e){
                    error("睡眠录音开始时间修改失败："+safeMessage(e));
                }
            });
        }

        @JavascriptInterface public void sleepExport(String sessionId){
            runOnUiThread(()->{
                try{
                    SleepSessions.verifyId(sessionId);
                    JSONObject metadata=SleepSessions.loadMetadata(MainActivity.this,sessionId);
                    if(SleepRecovery.pending(MainActivity.this,metadata))throw new IllegalStateException("请先保存录音断点");
                    if(SleepSessions.isExternal(metadata))
                        throw new IllegalArgumentException("请直接在原文件所在位置管理导入录音");
                    File file=SleepSessions.audio(MainActivity.this,sessionId);
                    if(!file.isFile()||file.length()<=1024)
                        throw new IllegalStateException("尚未保存有效的 M4A 录音");
                    if(SleepRecorderService.isCurrentSession(sessionId))
                        throw new IllegalStateException("请停止录音后再导出");
                    String filename="BodyTrace_"+sessionId+".m4a";
                    Intent choose=new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    choose.addCategory(Intent.CATEGORY_OPENABLE);
                    choose.setType("audio/mp4");
                    choose.putExtra(Intent.EXTRA_TITLE,filename);
                    pendingSleepExportId=sessionId;
                    startActivityForResult(choose,EXPORT_SLEEP_AUDIO_REQUEST);
                }catch(Exception e){
                    pendingSleepExportId="";
                    error("睡眠录音导出失败："+safeMessage(e));
                }
            });
        }
        @JavascriptInterface public void sleepStop(){
            runOnUiThread(()->{
                if(!SleepRecorderService.isRecording()){
                    worker.execute(MainActivity.this::sendSleepStatus);return;
                }
                Intent service=new Intent(MainActivity.this,SleepRecorderService.class)
                    .setAction(SleepRecorderService.ACTION_STOP);
                startService(service);
                sleepHandler.postDelayed(()->worker.execute(MainActivity.this::sendSleepStatus),1200);
            });
        }
        @JavascriptInterface public void sleepAnalyze(String sessionId,int threshold,int seconds,int gap){
            launchSleepAnalysis(sessionId,threshold,seconds,gap,false);
        }
        /** Explicit one-time YAMNet rebuild for old sleep recordings. */
        @JavascriptInterface public void sleepAnalyzeSpeech(String sessionId,int threshold,int seconds,int gap){
            launchSleepAnalysis(sessionId,threshold,seconds,gap,true);
        }
        private void launchSleepAnalysis(String sessionId,int threshold,int seconds,int gap,boolean refreshSpeech){
            // Foreground service is launched from a user action on the UI thread.
            // Never block the one worker shared by GitHub sync and local JSON.
            runOnUiThread(()->{
                try{
                    SleepSessions.verifyId(sessionId);
                    if(sleepCleanupBusy.get())throw new IllegalStateException("正在归档旧音频，请先等清理完成");
                    if(SleepRecorderService.isRecording())
                        throw new IllegalStateException("请先停止录音再分析");
                    if(threshold<-90||threshold>-5||seconds<1||seconds>120||gap<0||gap>5)
                        throw new IllegalArgumentException("阈值或持续时间超出范围");
                    if(SleepAnalysisService.isRunning()){
                        if(sessionId.equals(SleepAnalysisService.currentId())){
                            worker.execute(MainActivity.this::sendSleepStatus);
                            return;
                        }
                        throw new IllegalStateException("已有另一段录音正在后台分析");
                    }
                    Intent service=new Intent(MainActivity.this,SleepAnalysisService.class)
                        .setAction(SleepAnalysisService.ACTION_START)
                        .putExtra(SleepAnalysisService.EXTRA_ID,sessionId)
                        .putExtra(SleepAnalysisService.EXTRA_THRESHOLD,threshold)
                        .putExtra(SleepAnalysisService.EXTRA_MINIMUM,seconds)
                        .putExtra(SleepAnalysisService.EXTRA_GAP,gap)
                        .putExtra(SleepAnalysisService.EXTRA_REFRESH_SPEECH,refreshSpeech);
                    startForegroundService(service);
                }catch(Exception e){error("睡眠录音分析启动失败："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void sleepReadCached(String sessionId,int threshold,int seconds,int gap){
            sleepReadCachedForView(sessionId,threshold,seconds,gap,0);
        }
        @JavascriptInterface public void sleepReadCachedForView(String sessionId,int threshold,int seconds,int gap,int request){
            latestSleepCacheRequest=request;
            worker.execute(()->{
                if(request>0&&request!=latestSleepCacheRequest)return;
                try{
                    SleepSessions.verifyId(sessionId);
                    if(threshold<-90||threshold>-5||seconds<1||seconds>120||gap<0||gap>5)
                        throw new IllegalArgumentException("音频筛选参数无效");
                    deliverSleepAnalysis(sessionId,threshold,seconds,gap,request);
                }catch(Exception e){sleepCacheError(sessionId,request,"睡眠录音缓存读取失败："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void sleepPlay(String sessionId,int offset,int duration){
            runOnUiThread(()->{
                try{
                    SleepSessions.verifyId(sessionId);
                    if(sleepCleanupBusy.get())throw new IllegalStateException("正在归档旧音频，请先等清理完成");
                    if(SleepRecorderService.isRecording())
                        throw new IllegalStateException("录音进行中不可播放");
                    if(offset<0||duration<1||duration>180||
                            (long)offset+duration>86400)
                        throw new IllegalArgumentException("无效回放时段");
                    java.util.ArrayList<int[]> ranges=new java.util.ArrayList<>();
                    ranges.add(new int[]{offset,offset+duration});
                    beginRangePlayback(sessionId,ranges,false);
                }catch(Exception e){stopSleepPlayback();error("无法播放片段："+safeMessage(e));}
            });
        }

        /** Consecutive playback with precise native seeks between qualifying
         * sound events. The user can alternatively supply one long range from
         * their cursor to the end of the original recording. */
        @JavascriptInterface public void sleepPlaySequence(String sessionId,
                String rangesJson,boolean skip){
            runOnUiThread(()->{
                try{
                    SleepSessions.verifyId(sessionId);
                    if(sleepCleanupBusy.get())throw new IllegalStateException("正在归档旧音频，请先等清理完成");
                    if(SleepRecorderService.isRecording())
                        throw new IllegalStateException("录音进行中不可播放");
                    if(rangesJson==null||rangesJson.length()>200000)
                        throw new IllegalArgumentException("播放时间段参数过长");
                    JSONArray request=new JSONArray(rangesJson);
                    if(request.length()<1||request.length()>5000)
                        throw new IllegalArgumentException("播放片段数量不合法");
                    java.util.ArrayList<int[]> ranges=new java.util.ArrayList<>();
                    int prevEnd=0;
                    for(int i=0;i<request.length();i++){
                        JSONArray pair=request.getJSONArray(i);
                        if(pair.length()!=2)throw new IllegalArgumentException("无效播放区间");
                        int first=pair.getInt(0),last=pair.getInt(1);
                        if(first<prevEnd||last<=first||last>86400)
                            throw new IllegalArgumentException("播放区间必须有序且在24小时内");
                        ranges.add(new int[]{first,last});
                        prevEnd=last;
                    }
                    beginRangePlayback(sessionId,ranges,skip);
                }catch(Exception e){stopSleepPlayback();error("无法连播声音片段："+safeMessage(e));}
            });
        }
        @JavascriptInterface public void sleepTogglePlaybackPause(String sessionId){
            runOnUiThread(()->toggleSleepPlaybackPause(sessionId));
        }
        @JavascriptInterface public void sleepStopPlayback(){
            runOnUiThread(MainActivity.this::stopSleepPlayback);
        }

        @JavascriptInterface public void sleepDelete(String sessionId){
            runOnUiThread(MainActivity.this::stopSleepPlayback);
            worker.execute(()->{
                try{
                    SleepSessions.verifyId(sessionId);
                    synchronized(SleepSessions.class){
                    if(SleepRecorderService.isCurrentSession(sessionId))
                        throw new IllegalStateException("不能删除正在录制的文件");
                    if(SleepAnalysisService.isRunning()&&
                        SleepAnalysisService.currentId().equals(sessionId))
                        throw new IllegalStateException("该录音仍在后台分析，完成后再移除");
                    JSONObject session=SleepSessions.load(MainActivity.this,sessionId);
                    // External SAF files are NEVER deleted or modified here.
                    // Old imported copies / our own recorder files are app-owned.
                    if(!SleepSessions.isExternal(session)){
                        SleepRecovery.cleanup(MainActivity.this,sessionId);
                        File audio=SleepSessions.audio(MainActivity.this,sessionId);
                        if(audio.exists()&&!audio.delete())
                            throw new IllegalStateException("无法删除 App 内音频副本");
                    }
                    File cache=SleepSessions.envelopeFile(MainActivity.this,sessionId);
                    new android.util.AtomicFile(SleepSessions.liveCheckpointFile(MainActivity.this,sessionId)).delete();
                    if(cache.exists()&&!cache.delete())
                        throw new IllegalStateException("无法删除 App 的图表缓存");
                    File feedback=SleepSessions.feedbackFile(MainActivity.this,sessionId);
                    if(feedback.exists()&&!feedback.delete())throw new IllegalStateException("无法删除反馈日志");
                    File metadata=SleepSessions.json(MainActivity.this,sessionId);
                    if(!metadata.delete())throw new IllegalStateException("无法移除睡眠记录");
                    if(SleepSessions.isExternal(session)){
                        try{
                            getContentResolver().releasePersistableUriPermission(
                                SleepSessions.externalUri(session),Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        }catch(SecurityException ignored){
                            // Permission may already be revoked by the document provider.
                        }
                    }
                    JSONObject notice=message("sleep_removed");
                    notice.put("id",sessionId);
                    notice.put("original_preserved",SleepSessions.isExternal(session));
                    reply(notice);
                    }
                    sendSleepStatus();
                }catch(Exception e){error("删除睡眠录音失败："+safeMessage(e));}
            });
        }

        @JavascriptInterface public void saveNutrition(String nutritionJson) {
            worker.execute(() -> {
                try {
                    ensureMigrated();
                    JSONObject event = validatedNutrition(nutritionJson);
                    JSONArray pending = plain.getPending();
                    pending.put(event);
                    plain.putPending(pending);
                    JSONArray days = appendLocal(localDays(), event);
                    plain.putDays(days);
                    JSONObject msg = message("nutrition_local_saved");
                    msg.put("event", event);
                    msg.put("count", pending.length());
                    msg.put("view_model", ViewProjector.project(days));
                    reply(msg);
                    // Nutrition event remains queued until daily/manual sync.
                } catch (Exception e) {
                    error("饮食记录失败：" + safeMessage(e));
                }
            });
        }
        @JavascriptInterface public void saveRaw(String text) {
            worker.execute(() -> {
                try {
                    ensureMigrated();
                    JSONObject raw = validatedRaw(text);
                    JSONArray pending = plain.getPending();
                    pending.put(raw);
                    plain.putPending(pending);
                    JSONArray history = localRawNotes();
                    JSONObject copy = new JSONObject(raw.toString());
                    copy.put("local_status", "queued");
                    history.put(copy);
                    plain.putRaw(history);
                    JSONObject saved = message("raw_local_saved");
                    saved.put("note", copy);
                    saved.put("count", pending.length());
                    reply(saved);
                    // Raw inbox stays local until daily/manual sync.
                } catch (Exception e) {
                    error("保存 Raw 失败：" + safeMessage(e));
                }
            });
        }

        @JavascriptInterface public void disconnect() {
            worker.execute(() -> {
                // Offline-first: removing a token must never delete local history.
                vault.delete("token");
                JSONObject result = message("disconnected");
                reply(result);
            });
        }
    }

    private void voiceIpaTtsReport(String message){
        try{
            reply(message("voice_tts").put("state","status")
                .put("message",message));
        }catch(Exception ignored){}
    }

    private void playVoiceIpaWord(String word, java.util.Locale locale){
        if(exampleSpeechPlayer==null)
            exampleSpeechPlayer=new ExampleSpeechPlayer(this,this::voiceIpaTtsReport);
        exampleSpeechPlayer.speak(word,locale);
    }

    @Override protected void onPause() {
        if(cueRecorder!=null)stopCueRecord(true);
        if(ipaSamplePlayer!=null)ipaSamplePlayer.stop();
        if(voiceLab!=null&&voiceLab.isRunning())
            voiceLab.cancel(true,"应用离开前台，麦克风已关闭；曲线保留。");
        super.onPause();
    }

    @Override protected void onDestroy() {
        if(recoveryDialog!=null)recoveryDialog.dismiss();
        if(cueRecorder!=null)stopCueRecord(false);
        if(ipaSamplePlayer!=null)ipaSamplePlayer.stop();
        if(voiceLab!=null)voiceLab.cancel(false);
        if(exampleSpeechPlayer!=null){
            exampleSpeechPlayer.close();
            exampleSpeechPlayer=null;
        }
        unregisterReceiver(sleepAnalysisReceiver);
        stopSleepPlayback();
        sleepHandler.removeCallbacksAndMessages(null);
        super.onDestroy();
        worker.shutdown();
        liveReplayWorker.shutdownNow();
        snoreReviewWorker.shutdownNow();
        if (web != null) {
            web.removeJavascriptInterface("BodyTraceNative");
            web.destroy();
            web = null;
        }
    }
}
