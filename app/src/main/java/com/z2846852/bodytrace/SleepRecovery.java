package com.z2846852.bodytrace;

import android.content.Context;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import org.json.JSONObject;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;

/** All expensive I/O is on the capture or recovery thread, never on the UI thread. */
final class SleepRecovery {
    private SleepRecovery(){}
    private static volatile String owner="";
    static boolean busy(){return !owner.isEmpty();}
    static boolean owns(String id){return !id.isEmpty()&&id.equals(owner);}

    static File journal(Context c,String id){
        SleepSessions.verifyId(id);
        return new File(SleepSessions.audioDir(c),id+".aacj");
    }
    private static File temp(Context c,String id){
        SleepSessions.verifyId(id);
        return new File(SleepSessions.audioDir(c),id+".joining");
    }

    static void cleanup(Context c,String id){
        for(File file:new File[]{journal(c,id),temp(c,id)})
            if(file.exists()&&!file.delete())android.util.Log.w("SleepRecorder","无法清理临时音频");
    }

    static boolean pending(Context c,JSONObject s){
        if(!s.optBoolean(RecordingBreaks.CHECKPOINT))return false;
        String id=s.optString("id");
        return RecordingBreaks.pending(s,SleepRecorderService.isCurrentSession(id),journal(c,id).length());
    }

    // Serialize acquisition with session inspection, deletion, archive and analysis.
    static JSONObject claim(Context c,String id,boolean resume)throws Exception{
        return claim(c,id,resume,false);
    }

    static JSONObject claim(Context c,String id,boolean resume,boolean automatic)throws Exception {
        synchronized(SleepSessions.class){
            SleepSessions.verifyId(id);
            if(busy()||SleepRecorderService.isRecording()||SleepAnalysisService.isRunning())
                throw new IllegalStateException("请先结束其他录音或分析");
            JSONObject s=SleepSessions.metadataForRecovery(c,id);
            JSONObject end=s.optJSONObject(SleepRecordingDfx.KEY);
            if(automatic&&(end==null||
                    !SleepRecoveryPolicy.automaticExitAllowed(end.optInt("android_exit_code",-1))))
                throw new IllegalStateException("系统退出原因不允许自动续录");
            if(!pending(c,s))throw new IllegalStateException("录音断点已处理或不可用");
            if(!resume){
                // If killed again during remux, user has already asked to stop.
                s.put("recovery_save_requested",true);
                SleepSessions.write(c,s);
            }
            owner=id;
            return s;
        }
    }
    static void release(String id){
        synchronized(SleepSessions.class){if(owns(id))owner="";}
    }

    /** Repack the verified AAC prefix, never the incomplete MP4. Only swap after
     * the new track can be opened and its duration agrees with the journal. */
    static long materialize(Context c,String id)throws Exception {
        File destination=SleepSessions.audio(c,id);
        File temporary=temp(c,id);
        MediaMuxer muxer=new MediaMuxer(temporary.getPath(),MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        AacJournal.Scan scan;
        try{
            MediaFormat format=MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC,AacJournal.SAMPLE_RATE,1);
            // MPEG-4 AudioSpecificConfig: object type 2 (LC), rate index 8, mono.
            format.setByteBuffer("csd-0",ByteBuffer.wrap(new byte[]{0x14,0x08}));
            int track=muxer.addTrack(format);
            muxer.start();
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            ByteBuffer frame=ByteBuffer.allocateDirect(AacJournal.MAX_FRAME);
            scan=AacJournal.scan(journal(c,id),(data,size,pts)->{
                frame.clear();frame.put(data,0,size);frame.flip();
                info.set(0,size,pts,MediaCodec.BUFFER_FLAG_KEY_FRAME);
                muxer.writeSampleData(track,frame,info);
            });
            if(scan.frames==0)throw new IOException("没有完整音频帧，保留已有记录");
            // Set the last access unit's duration as well (including one-frame clips).
            frame.clear();
            info.set(0,0,scan.frames*AacJournal.FRAME_US,MediaCodec.BUFFER_FLAG_END_OF_STREAM);
            muxer.writeSampleData(track,frame,info);
            muxer.stop();
        }finally{muxer.release();}
        MediaExtractor probe=new MediaExtractor();
        try{
            probe.setDataSource(temporary.getPath());
            MediaFormat f=probe.getTrackFormat(0);
            if(!MediaFormat.MIMETYPE_AUDIO_AAC.equals(f.getString(MediaFormat.KEY_MIME))
                    ||Math.abs(f.getLong(MediaFormat.KEY_DURATION)-scan.durationMs*1000)>AacJournal.FRAME_US)
                throw new IOException("恢复音频时长校验失败");
            probe.selectTrack(0);
            if(probe.getSampleTime()<0)throw new IOException("恢复音频无法读取");
        }finally{probe.release();}
        if(!temporary.renameTo(destination))throw new IOException("无法保存恢复的录音");
        return scan.durationMs;
    }

    static JSONObject checkpoint(Context c,String id) {
        try{return SleepSessions.readLiveCheckpoint(c,id);}
        catch(Exception damaged){
            android.util.Log.w("SleepRecorder","缺少有效断点图表，未观测的秒数标记为缺失",damaged);
            return null;
        }
    }
    static JSONObject save(Context c,String id)throws Exception {
        JSONObject session=claim(c,id,false);
        try{
            long duration=materialize(c,id);
            long bytes=SleepSessions.audio(c,id).length();
            JSONObject dfx=session.getJSONObject(SleepRecordingDfx.KEY);
            // Preserve the original interruption reason and original stop intent.
            dfx.put("audio_finalized",true).put("saved_after_interruption",true);
            session.put("duration_ms",duration).put("audio_bytes",bytes).put("status","completed")
                .put("ended_ms",session.getLong("started_ms")+duration+RecordingBreaks.gapTotal(session));
            session.remove("error");session.remove("duration_is_lower_bound");
            session.remove(RecordingBreaks.CHECKPOINT);session.remove("recovery_save_requested");
            JSONObject checkpoint=checkpoint(c,id);
            if(checkpoint!=null){
                LiveSleepTrace trace=new LiveSleepTrace(id,session.optLong("started_ms"));
                trace.restore(checkpoint,(int)(duration/1000),"");
                JSONObject cached=trace.snapshot(true);
                session.put("live_analysis_v1",SleepSessions.liveTraceInfo(cached));
                LiveSleepTrace.applyTo(session,cached);
                SleepSessions.writeLiveCheckpoint(c,id,cached);
                session.remove("live_checkpoint_unavailable");
            }else{
                // Keep the original broken cache, but do not advertise/read it
                // as an analysis. Playback, manual analysis and sync stay usable.
                session.remove("live_analysis_v1");
                session.put("live_checkpoint_unavailable",true);
            }
            try{
                String seal=SleepCleanupJournal.fingerprint(SleepSessions.feedbackFile(c,id));
                if(!seal.isEmpty())session.put("feedback_journal_sha256",seal);
            }catch(Exception unavailable){android.util.Log.w("SleepRecorder","反馈记录不完整",unavailable);}
            session.put("feedback_journal_incomplete",true);
            SleepSessions.write(c,session);
            cleanup(c,id);
            return session;
        }finally{release(id);}
    }
}
