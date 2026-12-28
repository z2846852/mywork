package com.z2846852.bodytrace;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.IBinder;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.PowerManager;
import android.os.SystemClock;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * One AudioRecord feeds: 1) optional M4A encoding, 2) optional YAMNet feedback,
 * 3) always-on ephemeral microphone waveform telemetry.
 * Mic-only testing creates no session/files, and can be upgraded to recording
 * without releasing the microphone. No raw PCM is sent to the WebView.
 */
public final class SleepRecorderService extends Service {
    static final String ACTION_START = "com.z2846852.bodytrace.SLEEP_START";
    static final String ACTION_STOP = "com.z2846852.bodytrace.SLEEP_STOP";
    static final String ACTION_STOP_NOTIFICATION = "com.z2846852.bodytrace.SLEEP_STOP_NOTIFICATION";
    static final String ACTION_MONITOR_ON = "com.z2846852.bodytrace.SLEEP_MIC_MONITOR_ON";
    static final String ACTION_MONITOR_OFF = "com.z2846852.bodytrace.SLEEP_MIC_MONITOR_OFF";
    static final String ACTION_FEEDBACK_ON = "com.z2846852.bodytrace.SLEEP_FEEDBACK_ON";
    static final String ACTION_FEEDBACK_OFF = "com.z2846852.bodytrace.SLEEP_FEEDBACK_OFF";
    static final String ACTION_REJECT_LAST = "com.z2846852.bodytrace.SLEEP_REJECT_LAST";
    private static final String CHANNEL = "bodytrace_sleep_mic";
    private static final int NOTIFICATION_ID = 4215;
    // A terminal notice is independent of the foreground service notification.
    private static final String INTERRUPTION_CHANNEL = "bodytrace_sleep_interruption";
    private static final int INTERRUPTION_ID = 4219;
    private static final int SAMPLE_RATE = 16000;
    private static final long MAX_DURATION_MS = 12L*60*60*1000;
    private static volatile String currentId = "";
    // Protect metadata during writer creation/finalization without exposing an unfinished session to inference.
    private static volatile String lifecycleId = "";
    private static volatile boolean microphoneActive;
    private static volatile boolean feedbackEnabled;
    private static volatile double lastFeedbackScore;
    private static volatile int snoreTriggerCount,snoreEnvelopeCount,snoreSustainedSeconds;
    private static volatile int feedbackCount;
    private static volatile long lastFeedbackMs;
    private static volatile long feedbackStartedMs;
    private static volatile String triggerReason="自动反馈关闭";
    private static final FeedbackPolicy.DirectGainState directGainState=new FeedbackPolicy.DirectGainState();
    static void directOutcome(String id,String result,int valid,int hits){
        directGainState.outcome(feedbackStartedMs,id,result,valid,hits,true);
    }
    static boolean isCurrentDirectTrial(String id){return feedbackEnabled&&directGainState.matches(feedbackStartedMs,id);}
    static int reportDirectGain(String id,String action){
        if(!feedbackEnabled)return -1;
        return directGainState.adjust(feedbackStartedMs,id,action);
    }
    private volatile Thread autoCueThread;
    private void stopAutoCue(){Thread cue=autoCueThread;if(cue!=null)cue.interrupt();}
    private static volatile String inferenceState="idle",inferenceError="";
    private static volatile long inferredWindows,droppedWindows;
    private static volatile JSONObject latestMic;
    // Bounded in-process log survives WebView recreation and screen-off capture.
    private static final java.util.ArrayDeque<JSONObject> liveLog=new java.util.ArrayDeque<>();
    private static volatile long captureStartedMs;
    private static long recordingOriginElapsed;
    private static long recordingBaseSamples;
    private static volatile long capturedSamples;
    private static volatile long lastRecordedPcmElapsed;
    private static int recordingCueCount,recordingSoundCount,recordingVibrationCount;
    private static volatile String journalError="";
    private static volatile boolean recordingJournalIncomplete;
    private static final StringBuilder snoreWindows=new StringBuilder();
    // Keep the policy input separate from the raw classifier candidate timeline.
    private static final StringBuilder qualifiedWindows=new StringBuilder();
    private static final JSONArrayHolder snoreConfig=new JSONArrayHolder();
    private static final class JSONArrayHolder { JSONArray changes=new JSONArray(); String last=""; }
    private static int snoreLastCheckpoint;
    private static final java.util.LinkedHashMap<String,Integer> triggerDiagnostics=new java.util.LinkedHashMap<>();
    private static int diagnosticMaxCount;
    private static synchronized void countTriggerDiagnostic(String session,String reason,int count){
        if(session.isEmpty()||!session.equals(currentId))return;
        triggerDiagnostics.put(reason,triggerDiagnostics.getOrDefault(reason,0)+1);
        diagnosticMaxCount=Math.max(diagnosticMaxCount,count);
    }
    private static synchronized void replaceTriggerDiagnostic(String session,String previous,String actual){
        if(session.isEmpty()||!session.equals(currentId)||previous.equals(actual))return;
        int n=triggerDiagnostics.getOrDefault(previous,0);
        if(n>0){triggerDiagnostics.put(previous,n-1);triggerDiagnostics.put(actual,triggerDiagnostics.getOrDefault(actual,0)+1);}
    }
    private static synchronized void observeNight(android.content.Context c,String session,long second,double score,boolean invalid,boolean armed,SnoreFeedbackController.Settings settings,boolean triggerValid,boolean qualified){
        if(session.isEmpty()||!session.equals(currentId))return;
        long offset=second*SAMPLE_RATE-recordingBaseSamples;
        if(offset<0)return; // never include a window beginning before recording
        int index=(int)(offset/SAMPLE_RATE);
        if(index<snoreWindows.length()||index>=SnoreMetrics.MAX_SECONDS)return;
        try{
            JSONObject config=settings.json().put("feedback_armed",armed);
            String encoded=config.toString();
            if(!encoded.equals(snoreConfig.last)){
                snoreConfig.changes.put(new JSONObject().put("second",index).put("settings",config));
                snoreConfig.last=encoded;
            }
            char value=invalid||!Double.isFinite(score)?'?':score>=settings.threshold?(armed?'H':'h'):(armed?'Q':'q');
            SnoreMetrics.record(snoreWindows,index,value);
            LiveSleepTrace trace=activeUiTrace;
            if(trace!=null&&session.equals(trace.id)&&SnoreMetrics.valid(value))
                trace.observeValidWindow(index,SnoreMetrics.hit(value));
            char policyValue=!triggerValid?'?':qualified?(armed?'H':'h'):(armed?'Q':'q');
            SnoreMetrics.record(qualifiedWindows,index,policyValue);
            if(snoreWindows.length()-snoreLastCheckpoint>=30){
                saveNight(c);snoreLastCheckpoint=snoreWindows.length();
            }
        }catch(Exception e){journalError="鼾声实验指标保存失败："+e.getMessage();android.util.Log.e("SleepFeedback",journalError,e);}
    }
    private static synchronized void saveNight(android.content.Context c)throws Exception{
        if(!currentId.isEmpty())SleepSessions.saveSnoreMetrics(c,currentId,snoreWindows.toString(),snoreConfig.changes,
            new JSONObject().put("schema_version",1).put("gate_window_counts",new JSONObject(triggerDiagnostics)).put("max_trigger_count",diagnosticMaxCount)
                .put("qualified_windows_v1",qualifiedWindows.toString()).put("qualified_rule_version",6));
    }
    /** Timestamp at actual action, not after playback. Separate from live monitor-only history. */
    private static synchronized void recordingEvent(android.content.Context context,String kind,
            double score,SnoreFeedbackController.Settings settings,long detectorSecond,int duration){
        String session=currentId;
        if(session.isEmpty())return;
        long elapsed=SystemClock.elapsedRealtime();
        try{
            JSONObject event=new JSONObject().put("kind",kind)
                .put("offset_ms",Math.max(0,elapsed-recordingOriginElapsed))
                .put("time_ms",System.currentTimeMillis());
            if(Double.isFinite(score))event.put("score",score);
            if("feedback_on".equals(kind))event.put("media_volume",SnoreFeedbackController.mediaVolumeStatus(context));
            if(settings!=null)event.put("sound",settings.sound).put("volume",settings.volume)
                .put("vibration","cue".equals(kind)?settings.actualVibrationMs>0:settings.vibrate)
                .put("sound_enabled","cue".equals(kind)?settings.actualSoundMs>0:settings.soundEnabled)
                .put("parameters",settings.json()).put("threshold",settings.threshold)
                .put("minimum",settings.minimum).put("repeat",settings.repeat);
            if(duration>0)event.put("planned_duration_ms",duration);
            if(detectorSecond>=0){
                long offset=(detectorSecond*SAMPLE_RATE-recordingBaseSamples)*1000L/SAMPLE_RATE;
                if(offset>=0)event.put("detector_offset_ms",offset);
            }
            SleepSessions.appendFeedback(context,session,event);
            LiveSleepTrace trace=activeUiTrace;
            if(trace!=null&&session.equals(trace.id))trace.observeEvent(event);
            if("cue".equals(kind)){
                recordingCueCount++;
                if(settings!=null&&settings.actualVibrationMs>0)recordingVibrationCount++;
                if(settings!=null&&settings.actualSoundMs>0)recordingSoundCount++;
            }
        }catch(Exception e){
            recordingJournalIncomplete=true;
            journalError="反馈日志保存失败："+e.getMessage();
            android.util.Log.e("SleepFeedback",journalError,e);
        }
    }
    private static synchronized void trialRecordingEvent(android.content.Context context,String session,String kind,double score,SnoreFeedbackController.Settings settings,long second,int duration){
        if(session.equals(currentId))recordingEvent(context,kind,score,settings,second,duration);
    }
    static synchronized void recordSelfReport(android.content.Context context,JSONObject event)throws Exception{
        String session=currentId;
        if(session.isEmpty()||!session.equals(event.optString("session_id")))throw new IllegalStateException("录音已结束或切换");
        event.put("offset_ms",Math.max(0,SystemClock.elapsedRealtime()-recordingOriginElapsed));
        SleepSessions.appendFeedback(context,session,event);
    }
    private static synchronized void recordPhoneFlipSignal(android.content.Context context,String session,
            String kind,long elapsed,long wall,String direction,boolean screenOff,boolean available){
        if(session.isEmpty()||!session.equals(currentId)||elapsed<recordingOriginElapsed)return;
        try{
            JSONObject event=new JSONObject().put("kind",kind).put("offset_ms",elapsed-recordingOriginElapsed)
                .put("time_ms",wall);
            if(direction==null)event.put("available",available);
            else event.put("direction",direction).put("screen_off",screenOff);
            SleepSessions.appendFeedback(context,session,event);
            LiveSleepTrace trace=activeUiTrace;
            if(trace!=null&&session.equals(trace.id))trace.observeEvent(event);
        }catch(Exception error){recordingJournalIncomplete=true;journalError="手机翻转记录保存失败："+error.getMessage();}
    }
    static void recordPreview(android.content.Context context,SnoreFeedbackController.Settings settings,int duration){
        recordingEvent(context,"preview",Double.NaN,settings,-1,duration);
    }
    private static synchronized void clearLiveLog(){
        liveLog.clear();captureStartedMs=System.currentTimeMillis();
    }
    private static synchronized void addLiveLog(String kind,double score,String sound,
            int volume,boolean vibration,long second){
        try{
            JSONObject item=new JSONObject().put("kind",kind).put("time_ms",System.currentTimeMillis())
                .put("score",score).put("sound",sound).put("volume",volume)
                .put("vibration",vibration).put("second",second);
            if(liveLog.size()>=1000)liveLog.removeFirst();
            liveLog.addLast(item);
        }catch(Exception e){android.util.Log.w("SleepFeedback","live log",e);}
    }
    private static synchronized JSONArray recentLiveLog(){
        JSONArray items=new JSONArray();int skip=Math.max(0,liveLog.size()-3);
        for(JSONObject item:liveLog){if(skip>0)skip--;else items.put(item);}
        return items;
    }
    static synchronized JSONArray liveLogSnapshot(){
        JSONArray items=new JSONArray();
        for(JSONObject item:liveLog)items.put(item);
        return items;
    }
    static synchronized boolean markSnore(android.content.Context context){
        if(!microphoneActive||latestMic==null)return false;
        addLiveLog("manual",lastFeedbackScore,"",0,false,latestMic.optLong("second",-1));
        recordingEvent(context,"manual",inferredWindows>0?lastFeedbackScore:Double.NaN,null,-1,0);
        return true;
    }
    static synchronized JSONObject liveLogExport() throws Exception {
        return new JSONObject().put("capture_started_ms",captureStartedMs)
            .put("scope","current_or_last_capture_in_process")
            .put("max_events",1000).put("events",liveLogSnapshot());
    }
    private static final class LiveWindow {
        final long second; final short[] pcm; final boolean muted;
        final LiveSleepTrace trace; final int traceSecond;
        final long capturedElapsedMs=SystemClock.elapsedRealtime();
        LiveWindow(long second,short[] pcm,boolean muted,LiveSleepTrace trace,int traceSecond){
            this.second=second;this.pcm=pcm;this.muted=muted;this.trace=trace;this.traceSecond=traceSecond;
        }
    }
    private final ArrayBlockingQueue<LiveWindow> inferenceQueue = new ArrayBlockingQueue<>(4);
    private volatile AudioRecord microphone;
    private volatile boolean running;
    private volatile boolean captureDone=true;
    private static volatile LiveSleepTrace activeUiTrace;
    private volatile LiveSleepTrace liveTrace;
    private volatile boolean recordRequested;
    private volatile boolean started;
    private Thread captureThread;
    private Thread inferenceThread;
    private PowerManager.WakeLock wakeLock;
    private OvernightPhoneFlip phoneFlipMonitor;
    private final class OvernightPhoneFlip implements PhoneFlipSensor.Observer {
        private final String session;
        // Dedicated short callbacks; a journal append must never block the main looper.
        private final HandlerThread thread=new HandlerThread("sleep-phone-flip",android.os.Process.THREAD_PRIORITY_BACKGROUND);
        private final Handler handler;
        private final PhoneFlipSensor sensor;
        private volatile boolean closed;
        OvernightPhoneFlip(String session){
            this.session=session;
            thread.start();
            try{
                handler=new Handler(thread.getLooper());
                sensor=new PhoneFlipSensor(SleepRecorderService.this,handler,this);
                handler.post(()->{
                    if(closed||!session.equals(currentId))return;
                    boolean available=sensor.start();
                    recordPhoneFlipSignal(SleepRecorderService.this,session,"phone_flip_monitor",
                        SystemClock.elapsedRealtime(),System.currentTimeMillis(),null,false,available);
                    if(!available)thread.quitSafely();
                });
            }catch(RuntimeException error){thread.quitSafely();throw error;}
        }
        @Override public void baseline(PhoneFlipGate.Face face){}
        @Override public void flipped(PhoneFlipGate.Face face,long wall,long elapsed,boolean screenOff){
            if(!closed)recordPhoneFlipSignal(SleepRecorderService.this,session,"phone_flip",elapsed,wall,
                PhoneFlipSensor.direction(face),screenOff,true);
        }
        void close(){
            closed=true;
            handler.post(()->{sensor.stop();thread.quitSafely();});
        }
    }
    private synchronized void startPhoneFlipMonitor(String session){
        if(!running||phoneFlipMonitor!=null)return;
        try{phoneFlipMonitor=new OvernightPhoneFlip(session);}
        catch(RuntimeException error){
            android.util.Log.w("PhoneFlipSensor","Unable to start optional recording monitor",error);
            recordPhoneFlipSignal(this,session,"phone_flip_monitor",SystemClock.elapsedRealtime(),
                System.currentTimeMillis(),null,false,false);
        }
    }
    private synchronized void stopPhoneFlipMonitor(){
        if(phoneFlipMonitor!=null){phoneFlipMonitor.close();phoneFlipMonitor=null;}
    }
    static final String EXTRA_RESUME="resume_recording_id";
    private String resumeId="";
    private SleepAutoRecovery.Lease automaticLease;
    private volatile boolean audioSuppressed;
    private volatile boolean audioFault, waitingForInput, digitalSilence;
    private boolean inputUnusable(){
        return audioSuppressed||audioFault||waitingForInput||digitalSilence||
            SystemClock.elapsedRealtime()-captureProgressElapsed>=10_000L;
    }

    private static volatile String captureState="idle";
    private volatile long captureProgressElapsed;
    private volatile boolean captureHasFrames;
    private final Handler serviceHeartbeats=new Handler(android.os.Looper.getMainLooper());
    private final Runnable captureWatchdog=new Runnable(){
        @Override public void run(){
            if(!running)return;
            String state=SleepRecoveryPolicy.captureState(audioSuppressed,audioFault,waitingForInput,digitalSilence,captureHasFrames,
                captureProgressElapsed,SystemClock.elapsedRealtime());
            if(!state.equals(captureState)){
                captureState=state;
                // No liveness claim based solely on the service still being alive.
                // An independent thread can show a stalled read/encoder even if the capture loop hangs.
                if(running){
                    try{((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).notify(NOTIFICATION_ID,notification());}
                    catch(RuntimeException denied){android.util.Log.w("SleepRecorder","Cannot update recording notification",denied);}
                    sendFeedbackStatus();
                }
            }
            if(running)serviceHeartbeats.postDelayed(this,2000L);
        }
    };
    static String captureState(){return captureState;}
    private final Runnable servicePulse=new Runnable(){
        @Override public void run(){
            String active=currentId;
            if(!running||active.isEmpty())return;
            long last=lastRecordedPcmElapsed;
            boolean samples=last>0&&SystemClock.elapsedRealtime()-last<10_000L;
            SleepAutoRecovery.pulse(SleepRecorderService.this,active);
            boolean healthy=samples&&!inputUnusable();
            SleepAutoRecovery.log(SleepRecorderService.this,healthy?"ok":"fault",
                audioSuppressed?"服务仍在运行；系统暂时静音了麦克风，例如语音通话。":
                digitalSilence?"持续收到全零采样，保留录音会话。":
                !healthy?"服务仍在运行；暂未采到可用音频。":"服务仍在运行；录音采集正常。");
            serviceHeartbeats.postDelayed(this,SleepAutoRecovery.INTERVAL_MS);
        }
    };
    static JSONObject autoRecoveryStatus(android.content.Context c){
        return SleepAutoRecovery.status(c,microphoneActive||SleepRecovery.busy());
    }
    private int restartMode(){
        return running&&(isRecording()||recordRequested)?START_STICKY:START_NOT_STICKY;
    }
    private boolean mayContinueAutomatic(){
        return automaticLease==null||SleepAutoRecovery.enabled(this)&&
            SystemClock.elapsedRealtime()<automaticLease.deadline;
    }
    private JSONObject resumeMeta;
    private JSONArray priorEvents;
    private LiveSleepTrace restoredTrace;
    private long prefixMs;
    private static volatile JSONArray recordingBreaks;
    private String id;
    private long startMs;
    private volatile long startElapsed;
    private final Object stopGuard=new Object();
    private String stopOrigin=SleepRecordingDfx.NONE;
    private boolean serviceDestroyed,captureEnding;
    private long recordedStartMs;

    static boolean isRecording() { return !currentId.isEmpty(); }
    static boolean isMicrophoneActive() { return microphoneActive; }
    static boolean isCurrentSession(String session) { return !session.isEmpty()&&(currentId.equals(session)||lifecycleId.equals(session)||SleepRecovery.owns(session)); }
    static String currentSessionId() { return currentId; }
    static long currentSessionStart(String session){
        LiveSleepTrace trace=activeUiTrace;
        return trace!=null&&trace.id.equals(session)?trace.startedMs:0L;
    }
    static boolean isFeedbackEnabled() { return feedbackEnabled; }

    static LiveSleepTrace currentTrace(String session){
        LiveSleepTrace trace=activeUiTrace;
        return trace!=null&&session.equals(currentId)&&session.equals(trace.id)?trace:null;
    }

    static JSONObject liveTimeline(String session,int from,int revision,int eventFrom)throws Exception{
        LiveSleepTrace trace=currentTrace(session);
        if(trace==null)return new JSONObject().put("id",session);
        JSONObject page=trace.timeline(from,revision,eventFrom)
            .put("pcm_idle_ms",Math.max(0,SystemClock.elapsedRealtime()-lastRecordedPcmElapsed));
        if(recordingBreaks!=null)page.put(RecordingBreaks.KEY,recordingBreaks);
        if(recordingJournalIncomplete)page.put("feedback_journal_incomplete",true);
        return page;
    }

    static JSONObject feedbackStatus(android.content.Context c) throws Exception {
        return new JSONObject().put("type","sleep_feedback_status")
            .put("active",feedbackEnabled&&microphoneActive)
            .put("microphone_active",microphoneActive)
            .put("monitor_only",microphoneActive&&!isRecording())
            .put("recording",isRecording()).put("capture_state",captureState).put("media_volume",SnoreFeedbackController.mediaVolumeStatus(c))
            .put("settings",SnoreFeedbackController.Settings.load(c).json()).put("experiment",FeedbackExperiment.summary(c)).put("clips",CueLibrary.list(c)).put("vibration_clips",VibrationLibrary.list(c)).put("vibration_hardware",SnoreFeedbackController.vibrationHardware(c))
            .put("inference_state",inferenceState).put("inference_error",inferenceError)
            .put("inferred_windows",inferredWindows).put("dropped_windows",droppedWindows)
            .put("latest_mic",latestMic)
            .put("last_score",lastFeedbackScore).put("trigger_count",snoreTriggerCount).put("sustained_seconds",snoreSustainedSeconds).put("envelope_count",snoreEnvelopeCount)
            .put("trigger_reason",feedbackEnabled?triggerReason:"自动反馈关闭").put("direct_next_gain",directGainState.next()).put("direct_followup",directGainState.followup()).put("direct_gain_locked",directGainState.locked()).put("direct_can_extend",directGainState.canExtend()).put("direct_next_repeats",directGainState.repeats()).put("cues",feedbackCount).put("last_cue_ms",lastFeedbackMs)
            .put("started_ms",feedbackStartedMs).put("capture_started_ms",captureStartedMs)
            .put("recent_events",recentLiveLog()).put("recording_id",currentId)
            .put("recording_cues",recordingCueCount).put("recording_sound_cues",recordingSoundCount)
            .put("recording_vibration_cues",recordingVibrationCount).put("journal_error",journalError);
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public synchronized int onStartCommand(Intent intent,int flags,int startId) {
        if(intent==null){
            if(running)return restartMode();
            boolean pending=SleepAutoRecovery.hasPending(this);
            automaticLease=SleepAutoRecovery.take(this);
            if(automaticLease==null){
                if(pending)postInterruption("录音未自动恢复；请打开应用查看断点和诊断。");
                stopSelf(startId);return START_NOT_STICKY;
            }
            startCapture(true,automaticLease.id);
            return restartMode();
        }
        String action=intent.getAction();
        if(ACTION_STOP.equals(action)||ACTION_STOP_NOTIFICATION.equals(action)){
            requestStop(ACTION_STOP_NOTIFICATION.equals(action)?SleepRecordingDfx.NOTIFICATION:SleepRecordingDfx.APP,false);
            if(captureThread==null)stopSelf(startId);
            return START_NOT_STICKY;
        }
        if(ACTION_MONITOR_OFF.equals(action)){
            // A recording owns the mic; never silently end the saved M4A here.
            if(isRecording()||recordRequested)sendError("正在录音，麦克风不能单独关闭；可关闭鼾声反馈");
            else requestStop(SleepRecordingDfx.NONE,false);
            sendFeedbackStatus();
            return restartMode();
        }
        if(ACTION_REJECT_LAST.equals(action)){
            if(feedbackEnabled)recordingEvent(this,"feedback_off",Double.NaN,null,-1,0);
            feedbackEnabled=false;SleepAutoRecovery.feedback(this,currentId,false);stopAutoCue();
            try{FeedbackExperiment.rejectRecent(this);}catch(Exception e){sendError("反馈评价："+e.getMessage());}
            sendFeedbackStatus();return restartMode();
        }
        if(ACTION_FEEDBACK_OFF.equals(action)){
            if(feedbackEnabled)recordingEvent(this,"feedback_off",Double.NaN,null,-1,0);
            feedbackEnabled=false;SleepAutoRecovery.feedback(this,currentId,false);stopAutoCue();
            sendFeedbackStatus();
            return restartMode();
        }
        if(ACTION_START.equals(action)){
            String resume=intent.getStringExtra(EXTRA_RESUME);
            if(SleepRecovery.busy()||(resume!=null&&(running||microphoneActive))){
                sendError("请先完成正在进行的录音或断点处理");
                if(!running&&!microphoneActive)stopSelf(startId);
                return restartMode();
            }
            if(running){
                if(!isRecording())recordRequested=true; // upgrade mic-only capture in place
            }else{automaticLease=null;startCapture(true,resume);}
            sendFeedbackStatus();
            return restartMode();
        }
        if(ACTION_MONITOR_ON.equals(action)){
            if(!running)startCapture(false,null);
            sendFeedbackStatus();
            return restartMode();
        }
        if(ACTION_FEEDBACK_ON.equals(action)){
            if(!isRecording()){
                sendError("请先开始录音，录音会自动开启鼾声反馈");
                sendFeedbackStatus();return restartMode();
            }
            if(!feedbackEnabled){
                feedbackStartedMs=Math.max(System.currentTimeMillis(),feedbackStartedMs+1);
                feedbackEnabled=true;SleepAutoRecovery.feedback(this,currentId,true);triggerReason="等待持续鼾声达到门槛";
                recordingEvent(this,"feedback_on",Double.NaN,SnoreFeedbackController.Settings.load(this),-1,0);
            }
            sendFeedbackStatus();
            return restartMode();
        }
        return restartMode();
    }

    private void startCapture(boolean saveAudio,String resume) {
        if(running||microphoneActive)return;
        if(captureThread!=null&&captureThread.isAlive()){
            sendError("上一段录音正在收尾");
            return;
        }
        if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            if(automaticLease!=null)failedAutomatic("麦克风未授权；请在应用里手动续录。");
            feedbackEnabled=false;
            sendError("麦克风未授权");
            if(saveAudio)postInterruption("麦克风未授权，录音未开始。");
            stopSelf();return;
        }
        try{
            createChannel();
            captureState="starting";
            captureHasFrames=false;
            captureProgressElapsed=SystemClock.elapsedRealtime();
            if(Build.VERSION.SDK_INT>=29)
                startForeground(NOTIFICATION_ID,notification(),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            else startForeground(NOTIFICATION_ID,notification());
            id=null;resumeId=resume==null?"":resume;resumeMeta=null;prefixMs=0;
            restoredTrace=null;priorEvents=null;recordingBreaks=null;
            startElapsed=SystemClock.elapsedRealtime();
            audioSuppressed=false;audioFault=false;waitingForInput=false;digitalSilence=false;
            recordRequested=saveAudio;
            renewCaptureWakeLock();
            synchronized(stopGuard){stopOrigin=SleepRecordingDfx.NONE;serviceDestroyed=false;captureEnding=false;}
            running=true;
            microphoneActive=true;
            feedbackCount=0;lastFeedbackMs=0;lastFeedbackScore=0;snoreTriggerCount=0;snoreSustainedSeconds=0;snoreEnvelopeCount=0;clearLiveLog();
            inferredWindows=0;droppedWindows=0;latestMic=null;capturedSamples=0;
            inferenceState="loading";inferenceError="";
            if(feedbackEnabled)feedbackStartedMs=System.currentTimeMillis();
            inferenceQueue.clear();captureDone=false;liveTrace=null;activeUiTrace=null;
            captureThread=new Thread(this::capture,"sleep-pcm-shared");
            captureThread.start();
            serviceHeartbeats.removeCallbacks(captureWatchdog);
            serviceHeartbeats.post(captureWatchdog);
            sendFeedbackStatus();
        }catch(Exception e){
            running=false;microphoneActive=false;feedbackEnabled=false;captureState="idle";
            serviceHeartbeats.removeCallbacks(captureWatchdog);
            if(automaticLease!=null)failedAutomatic("系统未允许在后台恢复麦克风；请打开应用手动续录。");
            sendError("麦克风启动失败："+e.getClass().getSimpleName());
            if(saveAudio)postInterruption("麦克风启动失败，请打开应用检查。");
            releaseWakeLock();
            stopSelf();
        }
    }

    private void failedAutomatic(String detail){
        SleepAutoRecovery.Lease lease=automaticLease;
        if(lease!=null){
            SleepAutoRecovery.clear(this,lease.id);
            SleepAutoRecovery.log(this,"blocked",detail);
        }
    }

    // Scan the existing AAC journal before opening the microphone.
    private void prepareResume()throws Exception {
        if(!mayContinueAutomatic())throw new IllegalStateException("自动续录已关闭或过期");
        resumeMeta=SleepRecovery.claim(this,resumeId,true,automaticLease!=null);
        File file=SleepRecovery.journal(this,resumeId);
        AacJournal.Scan scan=AacJournal.scan(file,null);
        if(!RecordingBreaks.canResume(resumeMeta,scan.durationMs))
            throw new IllegalStateException("没有可续录的有效时长，请停止并保存");
        prefixMs=scan.durationMs;
        restoredTrace=new LiveSleepTrace(resumeId,resumeMeta.getLong("started_ms"));
        int seconds=(int)(prefixMs/1000);
        restoredTrace.restore(SleepRecovery.checkpoint(this,resumeId),seconds,
            resumeMeta.optString("snore_windows_v1",""));
        priorEvents=SleepSessions.readFeedback(this,resumeId);
        for(int i=0;i<priorEvents.length();i++){
            JSONObject event=priorEvents.getJSONObject(i);
            if(event.optLong("offset_ms")<=prefixMs)restoredTrace.observeEvent(event);
        }
        AacJournal.repairTail(file,scan);
    }

    private AacWriter beginRecording() throws Exception {
        if(!recordRequested||!running)throw new IllegalStateException("录音启动已取消");
        recordedStartMs=System.currentTimeMillis();
        boolean resume=resumeMeta!=null;
        startMs=resume?resumeMeta.getLong("started_ms"):recordedStartMs;
        String target=resume?resumeId:startMs+"-"+UUID.randomUUID().toString().substring(0,8);
        lifecycleId=target;
        PowerManager pm=(PowerManager)getSystemService(POWER_SERVICE);
        renewCaptureWakeLock();
        startElapsed=SystemClock.elapsedRealtime();
        JSONObject local=new JSONObject().put("pid",android.os.Process.myPid())
            .put("segment_started_ms",recordedStartMs)
            .put("battery_exempt",pm.isIgnoringBatteryOptimizations(getPackageName()))
            .put("wake_lock_held",wakeLock!=null&&wakeLock.isHeld())
            .put("app_version_code",getPackageManager().getPackageInfo(getPackageName(),0).versionCode);
        JSONObject session=resume?resumeMeta:new JSONObject()
            .put("id",target).put("started_ms",startMs)
            .put("status","recording").put("codec","AAC-LC")
            .put("source","local-microphone").put("feedback_journal_version",1);
        session.put(SleepRecordingDfx.LOCAL,local).put(RecordingBreaks.CHECKPOINT,true);
        AacWriter writer=new AacWriter(SleepSessions.audio(this,target),SleepRecovery.journal(this,target),resume);
        try{
            if(resume)recordingBreaks=RecordingBreaks.resume(session,prefixMs,recordedStartMs);
            synchronized(stopGuard){
                if(!running||!mayContinueAutomatic())throw new IllegalStateException("录音启动已取消");
                SleepSessions.write(this,session);
                id=target;
            }
            return writer;
        }catch(Exception e){writer.close();throw e;}
    }

    private void restoreMetrics(){
        int seconds=(int)(prefixMs/1000);
        snoreWindows.append(RecordingBreaks.prefix(resumeMeta.optString("snore_windows_v1",""),seconds));
        snoreLastCheckpoint=snoreWindows.length();
        JSONArray configs=resumeMeta.optJSONArray("snore_settings_v1");
        if(configs!=null)snoreConfig.changes=configs;
        JSONObject diagnostics=resumeMeta.optJSONObject("trigger_diagnostics_v1");
        if(diagnostics!=null){
            qualifiedWindows.append(RecordingBreaks.prefix(diagnostics.optString("qualified_windows_v1",""),seconds));
            diagnosticMaxCount=diagnostics.optInt("max_trigger_count");
            JSONObject counts=diagnostics.optJSONObject("gate_window_counts");
            if(counts!=null)for(java.util.Iterator<String> it=counts.keys();it.hasNext();){
                String key=it.next();triggerDiagnostics.put(key,counts.optInt(key));
            }
        }
        for(int i=0;i<priorEvents.length();i++){
            JSONObject event=priorEvents.optJSONObject(i);
            if(event!=null&&"cue".equals(event.optString("kind"))&&event.optLong("offset_ms")<=prefixMs){
                recordingCueCount++;
                if(event.optBoolean("sound_enabled"))recordingSoundCount++;
                if(event.optBoolean("vibration"))recordingVibrationCount++;
            }
        }
        recordingJournalIncomplete=true; // Last event may have been torn at interruption.
        priorEvents=null;resumeMeta=null;
    }

    private void onRecordingOpened() throws Exception {
        synchronized(SleepRecorderService.class){
            long now=SystemClock.elapsedRealtime();
            recordingOriginElapsed=now-prefixMs;
            recordingBaseSamples=capturedSamples-((prefixMs+999)/1000)*SAMPLE_RATE;
            lastRecordedPcmElapsed=now;
            recordingCueCount=0;recordingSoundCount=0;recordingVibrationCount=0;journalError="";recordingJournalIncomplete=false;
            snoreWindows.setLength(0);qualifiedWindows.setLength(0);snoreConfig.changes=new JSONArray();snoreConfig.last="";snoreLastCheckpoint=0;
            triggerDiagnostics.clear();diagnosticMaxCount=0;
            liveTrace=restoredTrace!=null?restoredTrace:new LiveSleepTrace(id,recordedStartMs);
            if(restoredTrace!=null)restoreMetrics();
            activeUiTrace=liveTrace;
            started=true;currentId=id;lifecycleId="";
            if(!resumeId.isEmpty())SleepRecovery.release(resumeId);
            feedbackStartedMs=Math.max(System.currentTimeMillis(),feedbackStartedMs+1);
            feedbackCount=0;snoreTriggerCount=0;snoreSustainedSeconds=0;triggerReason="等待持续鼾声达到门槛";
            feedbackEnabled=automaticLease==null||automaticLease.feedback;
            if(feedbackEnabled)
                recordingEvent(this,"feedback_on",Double.NaN,SnoreFeedbackController.Settings.load(this),-1,0);
            synchronized(stopGuard){
                if(running){
                    if(automaticLease==null)SleepAutoRecovery.arm(this,id,prefixMs,feedbackEnabled);
                    else SleepAutoRecovery.pulse(this,id);
                    SleepAutoRecovery.log(this,automaticLease==null?"started":"resumed",
                        automaticLease==null?"睡眠录音开始。":"已从同一晚的断点续录；缺失时间在录音时间轴上标出。");
                }
            }
        }
        startPhoneFlipMonitor(id);
        serviceHeartbeats.removeCallbacks(servicePulse);
        serviceHeartbeats.postDelayed(servicePulse,SleepAutoRecovery.INTERVAL_MS);
        recordRequested=false;
        ((NotificationManager)getSystemService(NOTIFICATION_SERVICE))
            .notify(NOTIFICATION_ID,notification());
        sendFeedbackStatus();
        WorkFeatureUsage.recordingStarted(this);
    }

    private SleepRecordingDfx.Heartbeat heartbeat;
    private long captureEndElapsed,segmentGapMs;

    private AudioRecord openMic(int minimum){
        AudioRecord next=new AudioRecord(MediaRecorder.AudioSource.MIC,SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,Math.max(32768,minimum*2));
        try{
            if(next.getState()!=AudioRecord.STATE_INITIALIZED)
                throw new IllegalStateException("麦克风初始化失败");
            synchronized(stopGuard){
                if(!running){next.release();return null;}
                next.startRecording();
                if(next.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)
                    throw new IllegalStateException("麦克风无法开始录制");
                microphone=next;
            }
            return next;
        }catch(RuntimeException e){next.release();throw e;}
    }

    private static boolean clientSilenced(AudioRecord record){
        if(Build.VERSION.SDK_INT<29||record==null)return false;
        try{
            android.media.AudioRecordingConfiguration config=record.getActiveRecordingConfiguration();
            return config!=null&&config.isClientSilenced();
        }catch(RuntimeException unavailable){return false;}
    }

    private void noteFault(long now){
        if(heartbeat.firstFault>=0)return;
        heartbeat.firstFault=Math.max(0,now-startElapsed);
        try{
            heartbeat.saver=((PowerManager)getSystemService(POWER_SERVICE)).isPowerSaveMode();
            heartbeat.powerKnown=true;
            heartbeat.battery=((android.os.BatteryManager)getSystemService(BATTERY_SERVICE))
                .getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY);
        }catch(RuntimeException ignored){}
    }

    // Reuse the existing media-to-wall mapping. Never insert invented PCM.
    private void noteGap(long now,long mediaMs){
        long gap=now-startElapsed-mediaMs-segmentGapMs;
        if(gap<5000||id==null)return;
        noteFault(now);
        try{
            JSONArray items=recordingBreaks==null?new JSONArray():new JSONArray(recordingBreaks.toString());
            items.put(new JSONObject().put("offset_ms",prefixMs+mediaMs).put("gap_ms",gap)
                .put("resume_ms",System.currentTimeMillis()).put("source","pcm_heartbeat"));
            recordingBreaks=items;
            segmentGapMs+=gap;
            synchronized(SleepSessions.class){
                JSONObject meta=SleepSessions.loadMetadata(this,id);
                SleepSessions.write(this,meta.put(RecordingBreaks.KEY,items));
            }
        }catch(Exception e){android.util.Log.w("SleepRecorder","Gap checkpoint unavailable",e);}
    }

    private void capture() {
        AudioRecord record=null;
        AacWriter writer=null;
        boolean valid=false;
        String problem="", stage="mic_open", reason=SleepRecordingDfx.UNKNOWN;
        long writtenSamples=0,mediaMs=0;
        try {
            if(!resumeId.isEmpty()){
                prepareResume();
                if(!running)throw new IllegalStateException("已取消续录");
            }
            int minimum=AudioRecord.getMinBufferSize(SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT);
            if(minimum<=0)throw new IllegalStateException("设备不支持16kHz麦克风");
            record=openMic(minimum);
            heartbeat=new SleepRecordingDfx.Heartbeat(SystemClock.elapsedRealtime());
            segmentGapMs=0;
            inferenceThread=new Thread(this::inferLoop,"sleep-yamnet-live");
            inferenceThread.start();
            short[] pcm=new short[1600];
            final long[] second={0};
            SleepAudioAnalyzer.EnvelopeAccumulator envelope=new SleepAudioAnalyzer.EnvelopeAccumulator(
                SAMPLE_RATE,1,(rms,peak,shortRms)->sendMicrophoneSecond(second[0]++,rms,peak,shortRms));
            short[] window=new short[SAMPLE_RATE];
            int windowPos=0;
            long windowSecond=0;
            boolean windowMuted=false;
            int traceSecond=0;
            // A 64ms AAC frame rarely ends on a second. Keep all new audio but
            // mark that split analysis second unknown; never stitch a classifier
            // window across an outage or shift subsequent timestamps.
            int alignmentSamples=(int)((1000-prefixMs%1000)%1000)*SAMPLE_RATE/1000;
            SleepAudioAnalyzer.EnvelopeAccumulator recordEnvelope=null;
            long nextDeadOpen=0;
            long nextMicCheck=0;
            while(running&&SystemClock.elapsedRealtime()-startElapsed+prefixMs<MAX_DURATION_MS&&
                    (automaticLease==null||SystemClock.elapsedRealtime()<automaticLease.deadline)){
                stage="mic_read";
                long now=SystemClock.elapsedRealtime();
                if(record==null){
                    // Only reachable after Android explicitly invalidated the old handle.
                    // Never reopen a live handle solely because another app is using audio.
                    if(now<nextDeadOpen){SystemClock.sleep(100);continue;}
                    if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED)
                        throw new SecurityException("麦克风权限已撤回");
                    heartbeat.attempts++;
                    try{record=openMic(minimum);}
                    catch(IllegalStateException notAvailable){
                        nextDeadOpen=SystemClock.elapsedRealtime()+7000L;
                        continue;
                    }
                    if(record==null)break; // stop requested during open
                    nextMicCheck=0;
                }
                if(Build.VERSION.SDK_INT>=29&&now>=nextMicCheck){
                    nextMicCheck=now+1000L;
                    boolean wasSuppressed=audioSuppressed;
                    audioSuppressed=clientSilenced(record);
                    if(audioSuppressed!=wasSuppressed&&id!=null)
                        SleepAutoRecovery.log(this,audioSuppressed?"fault":"resumed",audioSuppressed?
                            "系统将本应用的麦克风静音，服务继续运行。":"麦克风不再被系统静音，等待音频恢复。");
                }
                int count=record.read(pcm,0,pcm.length,AudioRecord.READ_NON_BLOCKING);
                if(!running)break;
                now=SystemClock.elapsedRealtime();
                boolean stalled=heartbeat.noProgress(now);
                boolean liveHandle=audioSuppressed||count>=0||count==AudioRecord.ERROR_DEAD_OBJECT||
                    (record.getState()==AudioRecord.STATE_INITIALIZED&&
                     record.getRecordingState()==AudioRecord.RECORDSTATE_RECORDING);
                SleepRecoveryPolicy.ReadAction action=SleepRecoveryPolicy.readAction(audioSuppressed,count,liveHandle);
                if(action==SleepRecoveryPolicy.ReadAction.REPLACE_DEAD){
                    noteFault(now);
                    if(!audioFault&&id!=null)SleepAutoRecovery.log(this,"fault","系统报告麦克风对象已失效；保留会话，等待设备可用。");
                    audioFault=true;audioSuppressed=false;digitalSilence=false;windowMuted=true;
                    microphone=null;
                    try{record.stop();}catch(RuntimeException ignored){}
                    record.release();record=null;
                    nextDeadOpen=now+7000L;
                    continue;
                }
                if(action==SleepRecoveryPolicy.ReadAction.FAIL)
                    throw new IllegalStateException("麦克风读取错误："+count);
                // Getting any non-negative read from the replacement proves its handle is
                // live again, not that real PCM was written. The watchdog reports the latter.
                if(count>=0)audioFault=false;
                if(action==SleepRecoveryPolicy.ReadAction.WAIT){
                    if(count<0)windowMuted=true;
                    if(audioSuppressed||stalled){
                        if(!waitingForInput&&id!=null&&!audioSuppressed)
                            SleepAutoRecovery.log(this,"fault","暂未收到可用音频；原录音会话等待输入恢复。");
                        waitingForInput=true;digitalSilence=false;windowMuted=true;
                        heartbeat.zeroSamples=0;
                    }
                    // 0 is normal between non-blocking reads. Do not reset a partial
                    // inference window or touch the device on each ordinary poll.
                    SystemClock.sleep(waitingForInput?100:50);
                    continue;
                }
                if(waitingForInput&&id!=null)SleepAutoRecovery.log(this,"resumed","原录音会话恢复采样。");
                waitingForInput=false;
                if(writer==null&&recordRequested){
                    stage="encoder_open";
                    writer=beginRecording();
                    onRecordingOpened();
                    heartbeat=new SleepRecordingDfx.Heartbeat(startElapsed);
                    now=startElapsed;
                }
                digitalSilence=heartbeat.accept(now,pcm,count,SAMPLE_RATE);
                if(writer!=null){
                    long previousGap=segmentGapMs;
                    noteGap(now,writtenSamples*1000L/SAMPLE_RATE);
                    if(previousGap!=segmentGapMs)windowMuted=true;
                }
                // Align both recorded envelope and inference blocks to the first
                // sample written to M4A, even when upgrading mic-only mode.
                if(writer!=null&&recordEnvelope==null){
                    final LiveSleepTrace trace=liveTrace;
                    recordEnvelope=new SleepAudioAnalyzer.EnvelopeAccumulator(SAMPLE_RATE,1,(rms,peak,shortRms)->{
                        int n=trace.addEnvelope(rms,peak,shortRms);
                        if(n>0&&n%30==0)checkpointLiveTrace(trace);
                    });
                    windowPos=0;windowMuted=false;windowSecond=(capturedSamples+SAMPLE_RATE-1)/SAMPLE_RATE;traceSecond=(int)((prefixMs+999)/1000);
                }
                if(writer!=null){
                    stage="encoder_write";
                    writer.write(pcm,count);
                    lastRecordedPcmElapsed=SystemClock.elapsedRealtime();
                    writtenSamples+=count;
                }
                if(writer!=null&&writtenSamples==count){
                    try{((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).cancel(INTERRUPTION_ID);}
                    catch(RuntimeException ignored){}
                }
                captureProgressElapsed=SystemClock.elapsedRealtime();
                captureHasFrames=true;
                stage="recording";
                capturedSamples+=count;
                // Same statistics as offline analysis, with indexed whole-second model windows.
                boolean muted=digitalSilence||SnoreFeedbackController.suppressMicrophone();
                for(int i=0;i<count;i++){
                    envelope.add(pcm[i]);
                    if(alignmentSamples>0){
                        if(--alignmentSamples==0)liveTrace.addEnvelope(Double.NaN,Double.NaN,Double.NaN);
                        continue;
                    }
                    if(recordEnvelope!=null)recordEnvelope.add(pcm[i]);
                    window[windowPos++]=pcm[i];
                    windowMuted|=muted;
                    if(windowPos==SAMPLE_RATE){
                        LiveWindow block=new LiveWindow(windowSecond++,window,windowMuted,recordEnvelope==null?null:liveTrace,recordEnvelope==null?-1:traceSecond++);
                        if(block.trace!=null&&block.muted)block.trace.maskFeedback(block.traceSecond);
                        if(!inferenceQueue.offer(block)){
                            inferenceQueue.poll();droppedWindows++;inferenceQueue.offer(block);
                        }
                        window=new short[SAMPLE_RATE];windowPos=0;windowMuted=false;
                    }
                }
            }
            captureEndElapsed=SystemClock.elapsedRealtime();
            synchronized(stopGuard){
                captureEnding=true;
                reason=SleepRecordingDfx.outcome(stopOrigin,serviceDestroyed,
                    SystemClock.elapsedRealtime()-startElapsed+prefixMs>=MAX_DURATION_MS||
                    (automaticLease!=null&&SystemClock.elapsedRealtime()>=automaticLease.deadline));
            }
            if(writer!=null){
                stage="encoder_finish";
                writer.finish();writer=null;
                if(prefixMs>0)mediaMs=SleepRecovery.materialize(this,id);
                valid=true;
            }
        }catch(Exception e){
            captureEndElapsed=SystemClock.elapsedRealtime();
            synchronized(stopGuard){captureEnding=true;}
            reason=SleepRecordingDfx.failure(stage);
            problem="录音中断："+e.getClass().getSimpleName()+" "+e.getMessage();
            sendError(problem);
        }finally{
            if(writer!=null||valid)noteGap(captureEndElapsed,writtenSamples*1000L/SAMPLE_RATE);
            if(feedbackEnabled)recordingEvent(this,"feedback_off",Double.NaN,null,-1,0);
            boolean wantedRecording=recordRequested||id!=null||!resumeId.isEmpty();
            boolean cancelledBeforeOpen=id==null&&SleepRecordingDfx.manual(stopOrigin);
            running=false;microphoneActive=false;feedbackEnabled=false;captureState="idle";
            serviceHeartbeats.removeCallbacks(captureWatchdog);
            stopPhoneFlipMonitor();
            inferenceState="idle";
            recordRequested=false;stopAutoCue();
            captureDone=true; // Drain already captured complete windows without emitting feedback.
            if(record!=null){
                try{record.stop();}catch(Exception ignored){}
                try{record.release();}catch(Exception ignored){}
            }
            microphone=null;
            if(writer!=null)try{writer.close();}catch(Exception ignored){}
            if(inferenceThread!=null){
                try{inferenceThread.join(5000);}catch(InterruptedException ignored){
                    Thread.currentThread().interrupt();
                }
                inferenceThread=null;
            }
            inferenceQueue.clear();
            priorEvents=null;
            boolean saved=false;
            if(!resumeId.isEmpty()&&id==null){
                lifecycleId="";
                if(automaticLease!=null)failedAutomatic("自动续录未成功；已保留原录音断点，可在应用里续录或保存。");
                try{broadcast(new JSONObject().put("type","sleep_start_failed").put("message",problem+"；原断点已保留"));}catch(Exception ignored){}
            }else {
                if(id!=null){
                    SleepAutoRecovery.clear(this,id);
                    SleepAutoRecovery.log(this,SleepRecordingDfx.NORMAL.equals(reason)||"duration_limit".equals(reason)?
                        "stopped":"interrupted",SleepRecordingDfx.NORMAL.equals(reason)?
                        "主动停止录音。":"duration_limit".equals(reason)?"达到本次录音时限。":"录音已中断；保留已写入的内容。");
                }
                saved=finalizeSession(valid,problem,reason,prefixMs+writtenSamples*1000L/SAMPLE_RATE,mediaMs);
            }
            serviceHeartbeats.removeCallbacks(servicePulse);
            if(!resumeId.isEmpty()&&resumeMeta!=null)SleepRecovery.release(resumeId);
            resumeMeta=null;restoredTrace=null;
            if(activeUiTrace==liveTrace)activeUiTrace=null;
            releaseWakeLock();
            sendFeedbackStatus();
            stopForeground(STOP_FOREGROUND_REMOVE);
            if(SleepRecoveryPolicy.reportInterrupted(wantedRecording,saved,cancelledBeforeOpen))
                postInterruption("录音未正常结束。请打开应用查看诊断和已保留的断点。");
            stopSelf();
        }
    }

    private void checkpointLiveTrace(LiveSleepTrace trace){
        try{SleepSessions.writeLiveCheckpoint(this,trace.id,trace.snapshot(false));}
        catch(Exception e){android.util.Log.w("SleepFeedback","Live analysis checkpoint failed; audio retained",e);}
    }

    private void sendMicrophoneSecond(long second,double rms,double peak,double shortRms) {
        try {
            JSONObject event=new JSONObject().put("type","sleep_feedback_mic")
                .put("active",true).put("recording",isRecording())
                .put("second",second).put("rms_dbfs",rms)
                .put("peak_dbfs",peak).put("short_rms_dbfs",shortRms);
            latestMic=event;broadcast(event);
        }catch(Exception e){android.util.Log.w("SleepFeedback","mic telemetry",e);}
    }

    private void inferLoop() {
        AiSnoreCounter snoreTrigger=new AiSnoreCounter();
        FeedbackPolicy.ReplayGate sustainedGate=new FeedbackPolicy.ReplayGate(20,4,.5,6);
        FeedbackPolicy.SnoreLoudnessGate loudnessGate=new FeedbackPolicy.SnoreLoudnessGate();
        FeedbackPolicy.SnoreTrigger envelopeTrigger=new FeedbackPolicy.SnoreTrigger();
        long triggerArm=-1;
        double triggerThreshold=Double.NaN;
        int triggerRequired=-1,triggerWindow=-1;
        double triggerRise=Double.NaN;
        boolean previousArmed=false;
        long previousCue=0,lastSecond=-2;
        boolean previousMuted=true;
        FeedbackExperiment experiment=new FeedbackExperiment(this);
        long publishedOutcome=0;
        String lastLimitReason="";
        try(SleepYamnetClassifier classifier=new SleepYamnetClassifier(this,SAMPLE_RATE,1)){
            inferenceState="running";sendFeedbackStatus();
            while(running||!captureDone||!inferenceQueue.isEmpty()){
                LiveWindow block=inferenceQueue.poll(300,TimeUnit.MILLISECONDS);
                if(block==null)continue;
                boolean uncertain=block.muted||previousMuted||block.second!=lastSecond+1;
                lastSecond=block.second;previousMuted=block.muted;
                int before=classifier.scoreCount();
                for(short sample:block.pcm)classifier.addSample(block.muted?0:sample);
                if(classifier.scoreCount()==before)continue;
                double score=classifier.lastSnoreScore();
                if(block.trace!=null)block.trace.score(block.traceSecond,score,classifier.lastSpeechScore(),block.muted);
                if(!running)continue; // tail drain saves scores only, never cues
                lastFeedbackScore=score;inferredWindows++;
                SnoreFeedbackController.Settings settings=SnoreFeedbackController.Settings.load(this);
                PowerManager power=(PowerManager)getSystemService(POWER_SERVICE);
                boolean screenOn=power!=null&&power.isInteractive();
                String profile="v6:"+FeedbackExperiment.directProfile(settings);
                String diagnosticSession=currentId;
                long arm=feedbackStartedMs;
                boolean armed=feedbackEnabled&&!diagnosticSession.isEmpty();
                directGainState.ensure(arm,true,profile,FeedbackExperiment.prefs(this).getInt("direct_seed_"+profile,settings.startGain),FeedbackExperiment.prefs(this).getInt("direct_cap_"+profile,100));
                if(arm!=triggerArm||armed!=previousArmed||Double.compare(triggerThreshold,settings.threshold)!=0||triggerRequired!=settings.minimum||triggerWindow!=settings.triggerWindow||Double.compare(triggerRise,settings.triggerRise)!=0){
                    experiment.close();snoreTrigger.reset();envelopeTrigger.reset();sustainedGate=new FeedbackPolicy.ReplayGate(settings.triggerWindow,settings.minimum,settings.threshold,settings.triggerRise);loudnessGate.reset();triggerArm=arm;previousArmed=armed;triggerThreshold=settings.threshold;triggerRequired=settings.minimum;triggerWindow=settings.triggerWindow;triggerRise=settings.triggerRise;
                }
                boolean stale=SystemClock.elapsedRealtime()-block.capturedElapsedMs>2000L;
                boolean outputBusy=SnoreFeedbackController.suppressMicrophone()||(autoCueThread!=null&&autoCueThread.isAlive());
                long now=SystemClock.elapsedRealtime();
                boolean repeatCooling=previousCue!=0&&now-previousCue<FeedbackPolicy.replayRepeat(settings.repeat)*1000L;
                boolean triggerValid=!inputUnusable()&&!uncertain&&!stale&&Double.isFinite(score)&&!outputBusy&&(!armed||block.second*SAMPLE_RATE>=recordingBaseSamples);
                double[] feature={Double.NaN,Double.NaN};
                SleepAudioAnalyzer.EnvelopeAccumulator envelope=new SleepAudioAnalyzer.EnvelopeAccumulator(SAMPLE_RATE,1,(rms,peak,shortRms)->{feature[0]=rms;feature[1]=shortRms;});
                for(short sample:block.pcm)envelope.add(sample);
                envelope.finish();
                boolean qualified=sustainedGate.update(block.second,triggerValid,score,feature[0],feature[1]);
                if(armed&&block.trace!=null)
                    block.trace.decisionLimit(block.traceSecond,sustainedGate.decisionLimit());
                boolean loud=Double.isFinite(sustainedGate.limit())&&feature[1]>=sustainedGate.limit();
                observeNight(this,diagnosticSession,block.second,score,uncertain,armed,settings,triggerValid,qualified);
                snoreTrigger.update(block.second,triggerValid,qualified?1.0:0.0,settings.threshold,settings.decaySeconds);
                snoreTriggerCount=sustainedGate.hits();snoreSustainedSeconds=sustainedGate.continuous();snoreEnvelopeCount=sustainedGate.hits();
                if(!diagnosticSession.isEmpty()&&triggerValid&&snoreTrigger.confirmedInSecond(block.second)>0)
                    trialRecordingEvent(this,diagnosticSession,"snore_detected",score,null,block.second,0);
                if(armed&&directGainState.observeQuiet(block.second,triggerValid,qualified)){
                    if(!FeedbackExperiment.prefs(this).edit().putInt("direct_seed_"+profile,directGainState.next()).commit())throw new java.io.IOException("保留音量失败");
                    SnoreFeedbackController.Settings retained=SnoreFeedbackController.Settings.parse(settings.json().toString());
                    retained.directGainPercent=directGainState.next();
                    retained.vibrationAmplitude=retained.vibrate&&retained.directGainPercent>0?FeedbackPolicy.scaleGain(Math.min(Math.min(settings.vibrationAmplitude,settings.vibrationMax),FeedbackExperiment.prefs(this).getInt("vibrationLimit",100)),retained.directGainPercent):0;
                    int retainedSoundCap=FeedbackPolicy.directSoundCap(settings.volume,FeedbackExperiment.prefs(this).getInt("soundLimit",100));
                    retained.volume=retained.soundEnabled&&retained.directGainPercent>0?FeedbackPolicy.scaleGain(retainedSoundCap,retained.directGainPercent):0;
                    trialRecordingEvent(this,diagnosticSession,"quiet_rearmed",score,retained,block.second,0);
                    snoreTrigger.reset();envelopeTrigger.reset();sustainedGate.reset();snoreTriggerCount=0;snoreSustainedSeconds=0;
                }
                if(armed)experiment.observe(block.second,score,!triggerValid,block.capturedElapsedMs,settings.threshold,screenOn,qualified);
                else experiment.close();
                long revision=experiment.outcomeRevision();
                if(revision!=publishedOutcome){publishedOutcome=revision;
                    // A failed/incomplete observation cannot reuse pre-failure evidence.
                    if(!directGainState.followup()){sustainedGate.reset();snoreTriggerCount=0;snoreSustainedSeconds=0;}
                    sendFeedbackStatus();}
                boolean followup=directGainState.followup();
                boolean readyToTrigger=sustainedGate.ready();
                String triggerPath=readyToTrigger?(followup?"window_followup":"window_count"):"";

                String diagnosticReason;
                if(!armed){triggerReason="自动反馈关闭";diagnosticReason="disabled";}
                else if(!settings.soundEnabled&&!settings.vibrate){triggerReason="请至少开启一种提醒方式";diagnosticReason="no_sound";}
                else if(outputBusy||block.muted){triggerReason="正在播报或防止声音回录";diagnosticReason="output_or_washout";}
                else if(stale){triggerReason="跳过过期音频";diagnosticReason="stale_inference";}
                else if(!triggerValid){triggerReason="等待有效录音";diagnosticReason="invalid_input";}
                else if(experiment.hasPending()){triggerReason="反馈后观察：仍持续打鼾才升级，连续60秒未检出则结束本轮";diagnosticReason="observing";}
                else if(directGainState.next()==0){triggerReason="该配置已被人工拒绝";diagnosticReason="profile_excluded";}
                else if(!directGainState.ready()){triggerReason="当前轮已被人工暂停或拒绝，等待60秒有效安静后重新计数";diagnosticReason="awaiting_quiet";}
                else if(!FeedbackExperiment.directAllowed(this,settings.maxCues)){triggerReason="达到设置的本晚反馈次数上限 "+settings.maxCues;diagnosticReason="night_limit";}
                else if(repeatCooling){triggerReason="等待最短反馈间隔 "+FeedbackPolicy.replayRepeat(settings.repeat)+"秒";diagnosticReason="cooldown";}
                else if(followup){triggerReason="持续鼾声，满足条件后按当前下一档反馈";diagnosticReason="followup";}
                else if(readyToTrigger){triggerReason="持续鼾声达到门槛，准备反馈";diagnosticReason="trigger_ready";}
                else{triggerReason="最近"+settings.triggerWindow+"秒鼾声 "+snoreTriggerCount+"/"+settings.minimum+"次";diagnosticReason="below_trigger_count";}
                countTriggerDiagnostic(diagnosticSession,diagnosticReason,snoreTriggerCount);
                String limitReason=armed&&("night_limit".equals(diagnosticReason)||"awaiting_quiet".equals(diagnosticReason)||"profile_excluded".equals(diagnosticReason))?diagnosticReason:"";
                if(!limitReason.isEmpty()&&!limitReason.equals(lastLimitReason))trialRecordingEvent(this,diagnosticSession,"feedback_"+limitReason,score,settings,block.second,0);
                if(!limitReason.isEmpty()||!readyToTrigger)lastLimitReason=limitReason;
                broadcast(new JSONObject().put("type","sleep_feedback_score")
                    .put("second",block.second).put("score",score)
                    .put("muted",block.muted).put("trigger_count",snoreTriggerCount).put("sustained_seconds",snoreSustainedSeconds).put("envelope_count",snoreEnvelopeCount).put("trigger_required",settings.minimum).put("trigger_window_seconds",settings.triggerWindow).put("qualified",qualified).put("loudness_gate",loud).put("background_dbfs",Double.isFinite(sustainedGate.floor())?sustainedGate.floor():-100).put("short_rms_dbfs",Double.isFinite(feature[1])?feature[1]:-100).put("direct_followup",followup).put("confirmed_pulses",snoreTrigger.confirmedInSecond(block.second)).put("ai_curve_active",snoreTrigger.active()).put("ai_curve_wait_low",snoreTrigger.waitingForLow()).put("decay_remaining",snoreTrigger.secondsToDecay()).put("decay_seconds",settings.decaySeconds).put("ai_enter",settings.threshold).put("ai_exit",AiSnoreCounter.exit(settings.threshold)).put("context_snore",classifier.contextSnore()).put("context_breathing",classifier.contextBreathing()).put("trigger_reason",triggerReason).put("direct_next_gain",directGainState.next()).put("direct_gain_locked",directGainState.locked()).put("direct_can_extend",directGainState.canExtend()).put("direct_next_repeats",directGainState.repeats()).put("inferred_windows",inferredWindows)
                    .put("dropped_windows",droppedWindows));
                if(FeedbackPolicy.canPlanV5(armed,settings.soundEnabled||settings.vibrate,triggerValid,experiment.hasPending(),
                        readyToTrigger,directGainState.ready(),FeedbackExperiment.directAllowed(this,settings.maxCues),repeatCooling,
                        SnoreFeedbackController.isCuePlaying()||(autoCueThread!=null&&autoCueThread.isAlive()))){
                    final SnoreFeedbackController.Settings selected=SnoreFeedbackController.Settings.parse(settings.json().toString());
                    selected.directGain=true;
                    selected.directProfile=profile;
                    selected.directGainPercent=directGainState.next();
                    selected.directRepeats=selected.soundEnabled?directGainState.repeats():1;
                    selected.triggerPath=triggerPath;
                    selected.triggerSustainedSeconds=snoreSustainedSeconds;
                    selected.triggerPeakCount=sustainedGate.hits();
                    selected.triggerQualifiedSeconds=snoreTriggerCount;
                    int soundCap=FeedbackPolicy.directSoundCap(settings.volume,FeedbackExperiment.prefs(this).getInt("soundLimit",100));
                    int vibrationCap=Math.min(Math.min(settings.vibrationAmplitude,settings.vibrationMax),FeedbackExperiment.prefs(this).getInt("vibrationLimit",100));
                    if(selected.soundEnabled&&soundCap<=0||selected.vibrate&&vibrationCap<=0){triggerReason="已达人工强度限制";replaceTriggerDiagnostic(diagnosticSession,diagnosticReason,"user_amplitude_limit");sendFeedbackStatus();continue;}
                    // Sound and vibration both follow the current gain, within their configured caps.
                    selected.volume=selected.soundEnabled?FeedbackPolicy.scaleGain(soundCap,selected.directGainPercent):settings.volume;
                    selected.vibrationAmplitude=selected.vibrate?FeedbackPolicy.scaleGain(vibrationCap,selected.directGainPercent):settings.vibrationAmplitude;
                     selected.speechBoost=settings.speechBoost&&FeedbackExperiment.prefs(this).getInt("soundLimit",100)==100&&FeedbackExperiment.prefs(this).getInt("direct_cap_"+profile,100)==100;
                     try{selected.appVersion=getPackageManager().getPackageInfo(getPackageName(),0).versionName;}catch(Exception ignored){}
                    if(!experiment.enforceLimits(selected)){triggerReason="用户设置的素材或强度上限阻止播报";replaceTriggerDiagnostic(diagnosticSession,diagnosticReason,"user_limit_or_excluded");if(!"user_limit_or_excluded".equals(lastLimitReason))trialRecordingEvent(this,diagnosticSession,"feedback_user_limit_or_excluded",score,selected,block.second,0);lastLimitReason="user_limit_or_excluded";sendFeedbackStatus();continue;}
                    lastLimitReason="";
                     replaceTriggerDiagnostic(diagnosticSession,diagnosticReason,"trial_planned");
                    triggerReason="触发成功，正在输出";
                    previousCue=now;snoreTrigger.consume();envelopeTrigger.consume();sustainedGate.reset();snoreTriggerCount=0;snoreSustainedSeconds=0;snoreEnvelopeCount=0;
                    experiment.begin(selected,now,diagnosticSession);
                    final String originalSettings=settings.json().toString();
                    final String plannedSettings=selected.json().toString();
                    trialRecordingEvent(this,diagnosticSession,"planned",score,selected,block.second,0);
                    // Longer dream motifs never block the YAMNet inference thread.
                    Thread cue=new Thread(()->{
                        boolean success=false;
                        try{
                            if(!running||inputUnusable()||!feedbackEnabled||feedbackStartedMs!=arm||Thread.currentThread().isInterrupted())return;
                            if(!diagnosticSession.equals(currentId)||!originalSettings.equals(SnoreFeedbackController.Settings.load(this).json().toString())||!experiment.enforceLimits(selected)||!plannedSettings.equals(selected.json().toString()))return;
                            if(SnoreFeedbackController.playCue(this,selected,(samples,rate,duration,vibration)->
                                    {
                                        directGainState.started(arm,selected.trialId,selected.directGainPercent,selected.directRepeats);
                                        try{experiment.started(selected);}catch(Exception e){sendError("实验开始日志失败："+e.getMessage());}
                                        trialRecordingEvent(this,diagnosticSession,"cue",score,selected,block.second,duration);

                                        sendSpeakerWave(samples,rate,duration,vibration,"鼾声触发");

                                        if(running&&feedbackEnabled&&feedbackStartedMs==arm&&diagnosticSession.equals(currentId)){
                                            feedbackCount++;lastFeedbackMs=System.currentTimeMillis();
                                            addLiveLog("cue",score,selected.actualSoundMs>0?selected.sound:"off",selected.actualSoundMs>0?selected.volume:0,selected.actualVibrationMs>0,block.second);
                                            sendFeedbackStatus();
                                        }
                                    },screenOn,false)){
                                success=true;
                            }
                        }catch(Exception e){if(running)sendError("自动提示音失败："+e.getMessage());}
                        finally{directGainState.completed(arm,selected.trialId,success);trialRecordingEvent(this,diagnosticSession,success?"execution_completed":"execution_failed",score,selected,block.second,0);try{experiment.executed(selected.trialId,success);}catch(Exception e){feedbackEnabled=false;sendError("实验日志失败："+e.getMessage());}}
                        if(running){triggerReason=success?"播报已完成 · 正在监听是否仍有鼾声":"反馈未完整执行 · 检查声音及震动日志";sendFeedbackStatus();}
                    },"sleep-auto-cue");
                    autoCueThread=cue;cue.start();
                }
            }
        }catch(Exception e){
            if(!running)return;
            inferenceError=e.getClass().getSimpleName()+" "+String.valueOf(e.getMessage());
            inferenceState="error";
            android.util.Log.e("SleepFeedback","Live inference failed",e);
            if(feedbackEnabled)recordingEvent(this,"feedback_off",Double.NaN,null,-1,0);
            feedbackEnabled=false;sendFeedbackStatus();
        }finally{try{experiment.close();}catch(Exception e){sendError("实验日志保存失败："+e.getMessage());}}
    }

    static JSONObject speakerWave(short[] samples,int rate,int duration,
                                  boolean vibration,String reason) throws Exception {
        JSONArray envelope=new JSONArray();
        int bins=72;
        for(int b=0;b<bins;b++){
            int start=b*samples.length/bins;
            int end=(b+1)*samples.length/bins;
            int peak=0;
            for(int i=start;i<end;i++)peak=Math.max(peak,Math.abs(samples[i]));
            envelope.put(Math.round(peak*1000.0/32768.0)/1000.0);
        }
        return new JSONObject().put("type","sleep_feedback_output")
            .put("wave",envelope).put("sound",samples.length>0).put("duration_ms",duration)
            .put("vibration",vibration).put("reason",reason)
            .put("sample_rate",rate);
    }

    private void sendSpeakerWave(short[] samples,int rate,int duration,boolean vibrate,
                                 String reason){
        try{broadcast(speakerWave(samples,rate,duration,vibrate,reason));}
        catch(Exception ignored){}
    }

    private void requestStop(String origin,boolean destroyed) {
        synchronized(stopGuard){
            if(SleepRecordingDfx.manual(origin))SleepAutoRecovery.clear(this,currentId);
            if(running&&!captureEnding){
                serviceDestroyed=destroyed;
                String active=currentId;
                if(SleepRecordingDfx.manual(origin)){
                    stopOrigin=origin;
                    // Commit the tap before stopping the mic. It is distinct from a successful M4A close.
                    if(!active.isEmpty()&&!SleepSessions.persistStopIntent(this,active,origin))
                        android.util.Log.w("SleepRecorder","Unable to persist stop intent");
                }
            }
            running=false;
        }
        stopAutoCue();
        stopPhoneFlipMonitor();
        AudioRecord record=microphone;
        if(record!=null)try{record.stop();}catch(Exception ignored){}
    }

    private void renewCaptureWakeLock(){
        PowerManager pm=(PowerManager)getSystemService(POWER_SERVICE);
        PowerManager.WakeLock next=pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"bodytrace:sleep-microphone");
        next.setReferenceCounted(false);
        next.acquire(MAX_DURATION_MS);
        releaseWakeLock();
        wakeLock=next;
    }

    private void releaseWakeLock(){
        if(wakeLock!=null){
            try{if(wakeLock.isHeld())wakeLock.release();}catch(Exception ignored){}
            wakeLock=null;
        }
    }

    private boolean finalizeSession(boolean valid,String problem,String reason,long pcmMs,long mediaMs){
        if(id==null||id.isEmpty()){currentId="";lifecycleId="";return false;}
        lifecycleId=id;
        boolean hadStarted=started;
        started=false;
        synchronized(SleepRecorderService.class){
            if(hadStarted)try{saveNight(this);}catch(Exception e){journalError="最终鼾声实验保存失败："+e.getMessage();sendError(journalError);}
            currentId="";
        }
        boolean saved=false;
        long bytes=0,elapsed=0;
        String failure=problem==null?"":problem;
        try{
            JSONObject session;
            try{session=SleepSessions.load(this,id);}
            catch(Exception e){session=new JSONObject().put("id",id).put("started_ms",startMs);}
            elapsed=pcmMs; // Exclude wall gaps and flush/remux time from captured audio.
            File audio=SleepSessions.audio(this,id);
            bytes=audio.isFile()?audio.length():0;
            if(valid&&bytes<=1024)reason="empty_audio";
            boolean finalized=valid&&bytes>1024;
            saved=SleepRecordingDfx.completed(reason,finalized,bytes);
            String origin; synchronized(stopGuard){origin=stopOrigin;}
            JSONObject end=SleepRecordingDfx.end(origin,reason,pcmMs,finalized);
            if(heartbeat!=null){
                end.put("segment_wall_ms",Math.max(0,captureEndElapsed-startElapsed))
                    .put("mic_restarts",heartbeat.attempts).put("max_idle_ms",heartbeat.maxIdle)
                    .put("longest_zero_ms",heartbeat.longestZero*1000L/SAMPLE_RATE);
                if(heartbeat.firstFault>=0)end.put("first_fault_offset_ms",heartbeat.firstFault)
                    .put("battery_at_fault",heartbeat.battery);
                if(heartbeat.powerKnown)end.put("power_save_at_fault",heartbeat.saver);
            }
            session.put(SleepRecordingDfx.KEY,end);
            if(recordingBreaks!=null)session.put(RecordingBreaks.KEY,recordingBreaks);
            if(saved||finalized)session.remove("duration_is_lower_bound");
            else session.put("duration_is_lower_bound",true);
            if(mediaMs>0)elapsed=mediaMs;
            session.put("ended_ms",startMs+elapsed+RecordingBreaks.gapTotal(session)).put("duration_ms",elapsed)
                .put("audio_bytes",bytes).put("status",saved?"completed":"interrupted");
            if(!saved){
                if(failure.isEmpty())failure="录音未能正常完成，音频可能不完整";
                session.put("error",failure);
            }else{
                session.remove("error");
                try{
                    String seal=SleepCleanupJournal.fingerprint(SleepSessions.feedbackFile(this,id));
                    if(!seal.isEmpty())session.put("feedback_journal_sha256",seal);
                    session.put("feedback_journal_incomplete",recordingJournalIncomplete||seal.isEmpty());
                }catch(Exception journalFailure){
                    session.put("feedback_journal_incomplete",true);
                }
            }
            // Save the numeric trace regardless of score gaps. Feedback windows
            // must remain unknown and must not trigger a second inference pass.
            LiveSleepTrace trace=liveTrace;
            if(trace!=null&&id.equals(trace.id)){
                try{
                    JSONObject cached=trace.snapshot(true);
                    session.put("live_analysis_v1",SleepSessions.liveTraceInfo(cached));
                    if(saved)LiveSleepTrace.applyTo(session,cached);
                    SleepSessions.writeLiveCheckpoint(this,id,cached);
                    session.remove("live_checkpoint_unavailable");
                }catch(Exception e){android.util.Log.w("SleepFeedback","Live analysis finalization failed; audio retained",e);}
            }
            if(saved)session.remove(RecordingBreaks.CHECKPOINT);
            SleepSessions.write(this,session);
            SleepSessions.clearStopIntent(this,id);
            if(saved)SleepRecovery.cleanup(this,id);
        }catch(Exception e){
            saved=false;
            failure="录音数据保存失败："+e.getClass().getSimpleName();
        }finally{lifecycleId="";}
        try{
            broadcast(new JSONObject().put("type","sleep_recording_finished")
                .put("id",id).put("saved",saved)
                .put("bytes",bytes).put("duration_ms",elapsed).put("message",failure));
        }catch(Exception ignored){}
        return saved;
    }

    private void broadcast(JSONObject event){
        sendBroadcast(new Intent(SleepAnalysisService.ACTION_EVENT)
            .setPackage(getPackageName())
            .putExtra(SleepAnalysisService.EXTRA_JSON,event.toString()));
    }
    private void sendFeedbackStatus(){
        try{broadcast(feedbackStatus(this));}catch(Exception ignored){}
    }
    private void sendError(String message){
        try{broadcast(new JSONObject().put("type","sleep_feedback_error")
            .put("message",message));}catch(Exception ignored){}
    }

    private void createChannel(){
        NotificationManager manager=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        NotificationChannel channel=new NotificationChannel(CHANNEL,
            "睡眠录音和麦克风测试",NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("麦克风状态及可选鼾声提示，通知可停止");
        manager.createNotificationChannel(channel);
        NotificationChannel interrupted=new NotificationChannel(INTERRUPTION_CHANNEL,
            "录音中断提醒",NotificationManager.IMPORTANCE_LOW);
        interrupted.setDescription("录音无法继续时保留通知，点击查看断点");
        interrupted.setSound(null,null);
        interrupted.enableVibration(false);
        manager.createNotificationChannel(interrupted);
    }

    private void postInterruption(String detail){
        try{
            createChannel();
            PendingIntent open=PendingIntent.getActivity(this,4215,new Intent(this,MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
            Notification notice=new Notification.Builder(this,INTERRUPTION_CHANNEL)
                .setSmallIcon(android.R.drawable.ic_dialog_alert)
                .setContentTitle(getString(R.string.app_name)+" · 录音中断")
                .setContentText(detail).setStyle(new Notification.BigTextStyle().bigText(detail))
                .setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE).build();
            ((NotificationManager)getSystemService(NOTIFICATION_SERVICE)).notify(INTERRUPTION_ID,notice);
        }catch(RuntimeException denied){android.util.Log.w("SleepRecorder","Cannot show interruption notification",denied);}
    }

    private Notification notification(){
        int immutable=PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open=PendingIntent.getActivity(this,4215,
            new Intent(this,MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_SINGLE_TOP),
            immutable);
        PendingIntent stop=PendingIntent.getService(this,4216,
            new Intent(this,SleepRecorderService.class).setAction(ACTION_STOP_NOTIFICATION),immutable);
        PendingIntent quiet=PendingIntent.getService(this,4217,new Intent(this,SleepRecorderService.class).setAction(ACTION_FEEDBACK_OFF),immutable);
        PendingIntent reject=PendingIntent.getService(this,4218,new Intent(this,SleepRecorderService.class).setAction(ACTION_REJECT_LAST),immutable);
        return new Notification.Builder(this,CHANNEL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(getString(R.string.app_name)+" · "+
                ("suppressed".equals(captureState)?"麦克风暂被静音":
                 "waiting".equals(captureState)?"暂未写入新音频":
                 "silent".equals(captureState)?"收到持续静音采样":
                 "recovering".equals(captureState)?"麦克风设备失效 · 等待恢复":
                 "starting".equals(captureState)?"正在启动麦克风":
                 isRecording()?"正在录音":"麦克风监听中"))
            .setContentText("suppressed".equals(captureState)?"没有可用录音；等待系统恢复":
                "waiting".equals(captureState)?"保留当前录音，输入恢复后继续":
                "silent".equals(captureState)?"录音会话保持中；没有检测到信号":
                "recovering".equals(captureState)?"尚未写入新音频，保留已有内容":
                "可录制、监听与鼾声提醒 · 点击停止")
            .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .addAction(android.R.drawable.ic_delete,"刚才干扰睡眠",reject)
            .addAction(android.R.drawable.ic_media_pause,"停止反馈",quiet)
            .addAction(android.R.drawable.ic_media_pause,"停止麦克风",stop)
            .build();
    }

    @Override public void onDestroy(){
        requestStop(SleepRecordingDfx.NONE,true);
        super.onDestroy();
    }

    /** Raw PCM16 input -> AAC-LC encoder -> MP4 muxer, preserving the existing .m4a contract. */
    private static final class AacWriter implements AutoCloseable {
        private final MediaCodec encoder;
        private final MediaMuxer muxer;
        private final AacJournal journal;
        private final MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
        private int track=-1;
        private boolean started;
        private boolean finished;
        private boolean eosReached;
        private long samplesQueued;

        AacWriter(File destination,File shadow,boolean resume) throws Exception {
            MediaFormat format=MediaFormat.createAudioFormat(
                MediaFormat.MIMETYPE_AUDIO_AAC,SAMPLE_RATE,1);
            format.setInteger(MediaFormat.KEY_AAC_PROFILE,
                MediaCodecInfo.CodecProfileLevel.AACObjectLC);
            format.setInteger(MediaFormat.KEY_BIT_RATE,24000);
            format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE,8192);
            encoder=MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
            AacJournal opened=null;
            try{
                encoder.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);
                encoder.start();
                journal=opened=new AacJournal(shadow);
                // A continuation appends only to the durable journal. Never
                // truncate the first recording while opening a new encoder.
                muxer=resume?null:new MediaMuxer(destination.getAbsolutePath(),
                    MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            }catch(Exception error){
                if(opened!=null)try{opened.close();}catch(Exception ignored){}
                try{encoder.release();}catch(Exception ignored){}
                throw error;
            }
        }

        void write(short[] pcm,int count) throws Exception {
            int consumed=0;
            long deadline=SystemClock.elapsedRealtime()+5000;
            while(consumed<count){
                if(SystemClock.elapsedRealtime()>=deadline)
                    throw new IllegalStateException("AAC输入缓冲等待超时");
                int slot=encoder.dequeueInputBuffer(10000);
                if(slot<0){drain(false);continue;}
                ByteBuffer buffer=encoder.getInputBuffer(slot);
                if(buffer==null)throw new IllegalStateException("AAC编码缓冲区无效");
                buffer.clear();
                buffer.order(ByteOrder.LITTLE_ENDIAN);
                int n=Math.min(count-consumed,buffer.remaining()/2);
                if(n<=0)throw new IllegalStateException("AAC输入缓冲区过小");
                for(int i=0;i<n;i++)buffer.putShort(pcm[consumed+i]);
                long pts=samplesQueued*1000000L/SAMPLE_RATE;
                encoder.queueInputBuffer(slot,0,n*2,pts,0);
                samplesQueued+=n;
                consumed+=n;
                drain(false);
            }
        }

        void finish() throws Exception {
            if(finished)return;
            int tries=0;
            while(tries++<100){
                int slot=encoder.dequeueInputBuffer(10000);
                if(slot<0){drain(false);continue;}
                encoder.queueInputBuffer(slot,0,0,
                    samplesQueued*1000000L/SAMPLE_RATE,
                    MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                break;
            }
            if(tries>100)throw new IllegalStateException("AAC无法写入结束标记");
            for(int i=0;i<500&&!eosReached;i++)drain(true);
            if(!eosReached)throw new IllegalStateException("AAC编码完成超时");
            finished=true;
            if(muxer==null){
                releaseResources();
                if(!started)throw new IllegalStateException("续录编码器未就绪");
            }else SleepRecordingDfx.finishContainer(started,muxer::stop,this::releaseResources);
        }

        private void drain(boolean wait)throws Exception{
            while(true){
                int index=encoder.dequeueOutputBuffer(info,wait?10000:0);
                if(index==MediaCodec.INFO_TRY_AGAIN_LATER)return;
                if(index==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                    if(started)throw new IllegalStateException("重复的AAC输出格式");
                    if(muxer!=null){
                        track=muxer.addTrack(encoder.getOutputFormat());
                        muxer.start();
                    }
                    started=true;
                    continue;
                }
                if(index<0)return;
                ByteBuffer buffer=encoder.getOutputBuffer(index);
                if(buffer==null)throw new IllegalStateException("AAC输出缓冲区为空");
                if((info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)!=0)info.size=0;
                if(info.size>0){
                    if(!started)throw new IllegalStateException("AAC格式尚未就绪");
                    buffer.position(info.offset);
                    buffer.limit(info.offset+info.size);
                    journal.write(buffer);
                    if(muxer!=null)muxer.writeSampleData(track,buffer,info);
                }
                boolean eos=(info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0;
                encoder.releaseOutputBuffer(index,false);
                if(eos){eosReached=true;return;}
            }
        }

        @Override public void close(){
            if(finished)return;
            finished=true;
            if(started&&muxer!=null)try{muxer.stop();}catch(Exception ignored){}
            releaseResources();
        }

        private void releaseResources(){
            try{encoder.stop();}catch(Exception ignored){}
            try{encoder.release();}catch(Exception ignored){}
            if(muxer!=null)try{muxer.release();}catch(Exception ignored){}
            try{journal.close();}catch(Exception error){android.util.Log.w("SleepRecorder","录音断点写入失败",error);}
        }
    }
}
