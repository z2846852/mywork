package com.z2846852.bodytrace;

import org.json.JSONObject;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.file.*;
import java.util.concurrent.TimeUnit;

/** Host fault injection. No device, microphone, account or original audio. */
public final class SleepRecoveryTest {
    private static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
    private static void run(String... args)throws Exception {
        Process p=new ProcessBuilder(args).inheritIO().start();
        try{
            check(p.waitFor(120,TimeUnit.SECONDS)&&p.exitValue()==0,"media command failed or timed out");
        }finally{
            if(p.isAlive()){p.destroyForcibly();p.waitFor(10,TimeUnit.SECONDS);}
        }
    }

    private static void killWriter(Path file,Path fixture,int frames)throws Exception {
        String java=Paths.get(System.getProperty("java.home"),"bin",
            System.getProperty("os.name").startsWith("Windows")?"java.exe":"java").toString();
        Process p=new ProcessBuilder(java,"-cp",System.getProperty("java.class.path"),
            SleepRecoveryTest.class.getName(),file.toString(),fixture.toString(),String.valueOf(frames))
            .redirectError(ProcessBuilder.Redirect.INHERIT).start();
        try{
            InputStream ready=p.getInputStream();
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(150);
            while(ready.available()==0&&p.isAlive()&&System.nanoTime()<deadline)Thread.sleep(20);
            check(ready.available()>0&&ready.read()==1,"writer failed or timed out before crash point");
            check(p.isAlive(),"writer exited normally before forced-stop injection");
        }finally{
            p.destroyForcibly();
            check(p.waitFor(10,TimeUnit.SECONDS)&&p.exitValue()!=0,"expected a killed process");
        }
    }

    private static void runAudio(Path dir)throws Exception {
        Path file=dir.resolve("session.aacj"),fixture=dir.resolve("tone.aac"),restored=dir.resolve("restored.aac");
        run("ffmpeg","-v","error","-f","lavfi","-i","sine=frequency=440:sample_rate=16000",
            "-ac","1","-c:a","aac","-b:a","24k","-frames:a","125","-f","adts",fixture.toString());
        // 112500 access units = exactly 2h. No close(), then another forced stop.
        killWriter(file,fixture,112500);
        AacJournal.Scan first=AacJournal.scan(file.toFile(),null);
        check(first.durationMs==7200000&&!first.torn,"2h saved after abrupt process death");
        killWriter(file,fixture,126);
        try(RandomAccessFile tail=new RandomAccessFile(file.toFile(),"rw")){
            tail.setLength(tail.length()-1);
        }
        AacJournal.Scan partial=AacJournal.scan(file.toFile(),null);
        check(partial.torn&&partial.frames==112625,"only incomplete last frame excluded");
        // A stale scan must not truncate a file if another writer has appended.
        long partialLength=Files.size(file);
        try(RandomAccessFile changed=new RandomAccessFile(file.toFile(),"rw")){
            changed.seek(partialLength);changed.write(0);
            try{
                AacJournal.repairTail(file.toFile(),partial);
                throw new AssertionError("stale recovery scan accepted");
            }catch(IOException expected){
                check(changed.length()==partialLength+1,"stale recovery scan must preserve appended bytes");
            }
            changed.setLength(partialLength);
        }
        AacJournal.repairTail(file.toFile(),partial);
        check(Files.size(file)==partial.bytes,"repair truncates only the incomplete tail");
        killWriter(file,fixture,125);
        try(OutputStream out=new BufferedOutputStream(Files.newOutputStream(restored))){
            long[] index={0};
            AacJournal.Scan all=AacJournal.scan(file.toFile(),(frame,n,pts)->{
                check(pts==index[0]++*64000L,"discontinuous compressed clock");
                int size=n+7;
                byte[] adts={(byte)255,(byte)241,96,(byte)(64|(size>>>11)),(byte)(size>>>3),
                    (byte)(((size&7)<<5)|31),(byte)252};
                out.write(adts);out.write(frame,0,n);
            });
            check(all.durationMs==7216000&&!all.torn,"only real frames after repeated continuation");
        }
        Path media=dir.resolve("restored.m4a");
        run("ffmpeg","-xerror","-v","error","-f","aac","-i",restored.toString(),"-c","copy",media.toString());
        run("ffmpeg","-xerror","-v","error","-i",media.toString(),"-f","null","-");
        try(RandomAccessFile bad=new RandomAccessFile(file.toFile(),"rw")){
            bad.seek(44);int b=bad.read();bad.seek(44);bad.write(b^1);
        }
        long before=Files.size(file);
        try{AacJournal.scan(file.toFile(),null);throw new AssertionError("middle corruption accepted");}
        catch(IOException expected){check(Files.size(file)==before,"corruption must not truncate good frames");}
    }
    private static void state()throws Exception {
        JSONObject s=new JSONObject().put("source","local-microphone").put("status","interrupted")
            .put("id","sleep-test").put("started_ms",1_000_000L)
            .put(SleepRecordingDfx.KEY,SleepRecordingDfx.end("none","process_exit",7200000,false));
        check(!RecordingBreaks.pending(s,false,12),"legacy file must not prompt");
        s.put(RecordingBreaks.CHECKPOINT,true);
        check(!RecordingBreaks.pending(s,true,123)&&!RecordingBreaks.pending(s,false,0),"active or empty");
        check(RecordingBreaks.pending(s,false,123)&&RecordingBreaks.canResume(s,7200000),"interrupted");
        RecordingBreaks.resume(s,7200000,1_000_000L+7200000+900000);
        check(!RecordingBreaks.pending(s,false,123)&&s.getString("id").equals("sleep-test"),"same active ID");
        s.put("status","interrupted").put(SleepRecordingDfx.KEY,SleepRecordingDfx.end("none","mic_read_failed",7220000,false));
        RecordingBreaks.resume(s,7220000,1_000_000L+7220000+910000);
        check(RecordingBreaks.gapTotal(s)==910000,"breaks must not double-count wall time");
        org.json.JSONArray breaks=s.getJSONArray(RecordingBreaks.KEY);
        check(breaks.length()==2&&breaks.getJSONObject(0).getLong("offset_ms")==7200000
            &&breaks.getJSONObject(1).getLong("offset_ms")==7220000
            &&breaks.getJSONObject(1).getLong("gap_ms")==10000,"each original gap retained, in media order");
        // Clock can move backwards, which is uncertainty rather than negative
        // missing audio. A further process interruption must retain both earlier gaps.
        s.put("status","interrupted").put(SleepRecordingDfx.KEY,SleepRecordingDfx.end("none","process_exit",7230000,false));
        RecordingBreaks.resume(s,7230000,1_000_000L+7230000+905000);
        check(RecordingBreaks.gapTotal(s)==910000&&breaks.length()==3
            &&breaks.getJSONObject(2).getBoolean("clock_changed")
            &&breaks.getJSONObject(2).getLong("gap_ms")==0,"clock rollback is not invented missing audio");
        s.put("status","interrupted").put(SleepRecordingDfx.KEY,SleepRecordingDfx.end("none","process_exit",7230000,false));
        check(!RecordingBreaks.canResume(s,0)&&!RecordingBreaks.canResume(s,12*3600_000L),"missing/maximum media must not be resumed");
        s.put("recovery_save_requested",true);
        check(!RecordingBreaks.canResume(s,7230000),"pending save must not start microphone");
        s.remove("recovery_save_requested");
        for(String origin:new String[]{"notification_button","app_button"}){
            s.put("status","interrupted").put(SleepRecordingDfx.KEY,SleepRecordingDfx.end(origin,"audio_finalize_failed",7220000,false));
            check(!RecordingBreaks.canResume(s,7220000),"manual stop permits saving only");
        }
        s.put("status","completed");
        check(!RecordingBreaks.pending(s,false,123),"no prompt after completion");
        LiveSleepTrace trace=new LiveSleepTrace("sleep-test");
        trace.addEnvelope(-40,-30,-35);trace.score(0,.8,.1,false);
        LiveSleepTrace resumed=new LiveSleepTrace("sleep-test");
        resumed.restore(trace.snapshot(false),7200,"H");
        resumed.addEnvelope(-32,-22,-29);
        JSONObject frame=resumed.timeline(7199,0,0);
        check(frame.getInt("sample_count")==7201&&frame.getJSONArray("levels_dbfs").isNull(0)
            &&frame.getJSONArray("levels_dbfs").getDouble(1)==-32,"unknown tail and resumed envelope");
        check(resumed.timeline(0,0,0).getJSONArray("ai_snore_scores").getDouble(0)==.8,"prior trace retained");
    }
    public static void main(String[] args)throws Exception {
        if(args.length>0){
            byte[] adts=Files.readAllBytes(Paths.get(args[1]));
            AacJournal journal=new AacJournal(new File(args[0]));
            ByteBuffer b=ByteBuffer.allocateDirect(adts.length);b.put(adts);
            for(int i=0,pos=0;i<Integer.parseInt(args[2]);i++){
                int n=(adts[pos+3]&3)<<11|(adts[pos+4]&255)<<3|(adts[pos+5]&255)>>5;
                b.limit(pos+n);b.position(pos+7);
                journal.write(b.asReadOnlyBuffer());
                pos=(pos+n)%adts.length;
            }
            System.out.write(1);System.out.flush();Thread.sleep(45000);
            throw new AssertionError("writer was not killed");
        }
        state();
        Path dir=Files.createTempDirectory("recording-recovery");
        try{runAudio(dir);}finally{
            try(DirectoryStream<Path> files=Files.newDirectoryStream(dir)){
                for(Path f:files)Files.delete(f);
            }
            Files.delete(dir);
        }
        System.out.println("SleepRecoveryTest: process death, 2h AAC, repeated resume, torn/corrupt frames, DFX and timeline passed");
    }
}
