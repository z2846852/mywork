package com.z2846852.bodytrace;
import org.json.*;
public final class LiveSleepTraceTest {
 static void check(boolean b,String m){if(!b)throw new AssertionError(m);}
 public static void main(String[] args)throws Exception{
  String old="archive-v2/11:100/22:200/33:300/0.6";
  String v455="archive-v2/11:100/22:200/33:300/0:0/0.6";
  check(SleepArchiveRevision.current("11:100","22:200","33:300","0:0",.6).equals(old),"unchanged historical revision stays identical");
  check(SleepArchiveRevision.matches(old,"11:100","22:200","33:300","0:0",.6),"pre-455 receipt survives upgrade");
  check(SleepArchiveRevision.matches(v455,"11:100","22:200","33:300","0:0",.6),"already-uploaded v455 receipt survives upgrade");
  check(!SleepArchiveRevision.matches(old,"11:100","22:200","33:300","44:400",.6),"actual live cache requires upload");
  check(!SleepArchiveRevision.matches(v455,"11:100","22:201","33:300","0:0",.6),"changed analysis requires upload");
  check(!SleepArchiveRevision.matches(old,"11:101","22:200","33:300","0:0",.6),"changed metadata requires upload");
  check(!SleepArchiveRevision.matches(old,"11:100","22:200","33:301","0:0",.6),"new feedback requires upload");
  check(!SleepArchiveRevision.matches("","11:100","22:200","33:300","0:0",.6),"missing receipt requires upload");
  String newReceipt=SleepArchiveRevision.current("11:100","22:200","33:300","0:0",.6,true);
  check(!SleepArchiveRevision.matches(old,"11:100","22:200","33:300","0:0",.6,true),"historical gap snapshot is reuploaded once");
  check(SleepArchiveRevision.matches(newReceipt,"11:100","22:200","33:300","0:0",.6,true),"updated receipt is stable");
  check(SleepArchiveRevision.matches(old,"11:100","22:200","33:300","0:0",.6,false),"no-gap history remains synced");
  JSONObject gapMeta=new JSONObject().put("ended_ms",5_000_000L).put("recording_breaks_v1",new JSONArray()
    .put(new JSONObject().put("offset_ms",60_000).put("gap_ms",1_200_000).put("resume_ms",4_000_000L).put("source","pcm_heartbeat").put("private_debug","discard"))
    .put(new JSONObject().put("offset_ms",120_000).put("gap_ms",30_000))
    .put(new JSONObject().put("offset_ms",180_000).put("gap_ms",0).put("clock_changed",true).put("resume_ms",5_001_000L)
      .put("previous_end",new JSONObject().put("private_debug","discard")))
    .put(new JSONObject().put("gap_ms",99)).put(new JSONObject().put("offset_ms",200_000).put("gap_ms",-1)));
  JSONObject snapshot=new JSONObject().put("duration_ms",240_000);
  SleepArchiveRevision.attachTimeline(snapshot,gapMeta);
  JSONArray breaks=snapshot.getJSONArray("recording_breaks_v1");
  check(breaks.length()==3&&breaks.getJSONObject(0).getLong("gap_ms")==1_200_000&&breaks.getJSONObject(1).getLong("offset_ms")==120_000,"all genuine media/wall gaps preserved, malformed rows omitted");
  check(breaks.getJSONObject(2).getBoolean("clock_changed")&&breaks.getJSONObject(2).getLong("gap_ms")==0
    &&breaks.getJSONObject(2).getLong("resume_ms")==5_001_000L&&!breaks.getJSONObject(2).has("previous_end"),
    "uncertain wall clock remains explicit, no private diagnostics exported");
  check(!breaks.getJSONObject(0).has("private_debug")&&snapshot.getLong("duration_ms")==240_000&&snapshot.getLong("ended_ms")==5_000_000,"timing metadata only; audio duration untouched");
  JSONObject noGap=new JSONObject();SleepArchiveRevision.attachTimeline(noGap,new JSONObject());
  check(!noGap.has("recording_breaks_v1"),"never synthesize missing history");
  LiveSleepTrace t=new LiveSleepTrace("night-test");
  t.addEnvelope(-40,-20,-30);t.score(0,.82,.04,false);t.decisionLimit(0,-47.2);
  t.addEnvelope(-42,-18,-29);t.maskFeedback(1);t.score(1,.90,.05,true);
  t.addEnvelope(-50,-32,-44);
  JSONObject a=t.snapshot(false);
  check(a.getInt("sample_count")==3&&a.getInt("missing_seconds")==2,"missing/muted windows counted");
  check(a.getJSONArray("ai_snore_scores").isNull(1)&&a.getJSONArray("ai_snore_scores").isNull(2),"missing never zero");
  check(a.getJSONArray("levels_dbfs").getDouble(1)==-42,"raw RMS retained during cue");
  check(a.getInt("feedback_masked_seconds")==1,"Distinguish intentional masking from lost scores");
  check(a.getJSONArray(LiveSleepTrace.LOUDNESS_LIMIT).getDouble(0)==-47.2
      &&a.getJSONArray(LiveSleepTrace.LOUDNESS_LIMIT).isNull(1),"Live threshold persisted; invalid windows stay null");
  JSONObject partial=new JSONObject().put("id","night-test");
  check(LiveSleepTrace.applyTo(partial,a),"Partial cache is playable");
  check(partial.getString("analysis_source").equals("live_pcm")&&partial.getJSONArray("ai_snore_scores").isNull(1),"Partial cache keeps unknown scores");
  check(partial.getJSONArray(LiveSleepTrace.LOUDNESS_LIMIT).getDouble(0)==-47.2,"Actual threshold follows the aligned archive");
  JSONObject wrong=new JSONObject().put("id","other-night");
  check(!LiveSleepTrace.applyTo(wrong,a)&&!wrong.has("levels_dbfs"),"Never attach another night's cache");
  JSONObject truncated=new JSONObject(a.toString()).put("ai_speech_scores",new JSONArray().put(.1));
  JSONObject untouched=new JSONObject().put("id","night-test").put("analysis_source","prior-analysis");
  String prior=untouched.toString();
  check(!LiveSleepTrace.applyTo(untouched,truncated)&&prior.equals(untouched.toString()),
    "misaligned columns rejected atomically before overwriting any source data");
  t.score(2,.0,.0,false);t.score(1,.1,.2,false);
  JSONObject b=t.snapshot(true);
  check(b.getBoolean("complete")&&b.getBoolean("finalized"),"clean complete trace usable");
  check(b.getJSONArray("ai_snore_scores").getDouble(2)==0,"real zero distinct from null");
  t.score(0,.1,.1,false);t.addEnvelope(-2,-1,-1);
  check(t.snapshot(true).getInt("sample_count")==3&&t.snapshot(true).getJSONArray("ai_snore_scores").getDouble(0)==.82,"finalized trace immutable");
  LiveSleepTrace full=new LiveSleepTrace("overnight",12345L);
  check(full.timeline(-1,0,0).getJSONObject("snore_metrics").getInt("valid_seconds")==0,"no scores yet, not a measured zero rate");
  for(int i=0;i<8*3600;i++)full.addEnvelope(i==10?-12:-62,i==10?-3:-49,-56);
  full.score(10,.91,.04,false);full.decisionLimit(8,-50);full.decisionLimit(10,-46);
  full.score(8*3600-2,.0,.2,false);
  full.observeValidWindow(10,true);
  full.observeValidWindow(10,true);
  full.observeValidWindow(8*3600-2,false);
  int cursor=0,seen=0;
  JSONObject page=null;
  do{
   page=full.timeline(cursor,seen,0);
   check(page.getLong("started_ms")==12345L&&page.getInt("sample_count")==28800,"eight-hour clock and header");
   int end=page.getInt("to_second");
   check(page.getInt("from_second")==cursor&&end>cursor&&end-cursor<=LiveSleepTrace.PAGE,"contiguous bounded pages");
   for(String k:new String[]{"levels_dbfs","peak_levels_dbfs","short_levels_dbfs","ai_snore_scores","ai_speech_scores",LiveSleepTrace.LOUDNESS_LIMIT})
    check(page.getJSONArray(k).length()==end-cursor,"aligned original seconds: "+k);
   if(cursor==0){
    check(page.getJSONArray("peak_levels_dbfs").getDouble(10)==-3&&page.getJSONArray("short_levels_dbfs").getDouble(10)==-56,"no max-pooling or fabricated RMS");
    check(page.getJSONArray("ai_snore_scores").getDouble(10)==.91&&page.getJSONArray("ai_snore_scores").isNull(11),"missing score is not zero");
    check(page.getJSONArray(LiveSleepTrace.LOUDNESS_LIMIT).getDouble(8)==-50&&page.getJSONArray(LiveSleepTrace.LOUDNESS_LIMIT).getDouble(10)==-46,"actual per-second decision limits");
   }
   cursor=end;seen=page.getInt("revision");
  }while(cursor<28800);
  JSONArray tail=page.getJSONArray("ai_snore_scores");
  check(tail.getDouble(tail.length()-2)==0&&tail.isNull(tail.length()-1),"real zero versus late score");
  JSONObject heartbeat=full.timeline(-1,seen,0);
  check(!heartbeat.has("levels_dbfs")&&!heartbeat.has("feedback_events"),"past-night view receives heartbeat only");
  JSONObject metrics=heartbeat.getJSONObject("snore_metrics");
  check(metrics.getInt("valid_seconds")==2&&metrics.getInt("snore_seconds")==1,"metrics exclude duplicates and gaps");
  check(full.timeline(cursor,seen,0).getJSONArray("levels_dbfs").length()==0,"idle poll does not resend the night");
  full.score(28799,.77,.03,false);full.decisionLimit(28799,-52);
  full.addEnvelope(-35,-23,-32);
  JSONObject event=new JSONObject().put("kind","cue").put("offset_ms",20000).put("parameters",
    new JSONObject().put("trial_id","A").put("not_for_chart",true));
  full.observeEvent(event);
  event.getJSONObject("parameters").put("trial_id","changed");
  full.observeEvent(new JSONObject().put("kind","execution_completed").put("offset_ms",22000)
    .put("parameters",new JSONObject().put("trial_id","A").put("completed_sound_copies",0)));
  JSONObject delta=full.timeline(cursor,seen,0);
  check(delta.getInt("from_second")==28799&&delta.getInt("to_second")==28801,"one late row plus new envelope");
  check(delta.getJSONArray("ai_snore_scores").getDouble(0)==.77&&delta.getJSONArray("ai_snore_scores").isNull(1),"backfill actual score");
  check(delta.getJSONArray(LiveSleepTrace.LOUDNESS_LIMIT).getDouble(0)==-52,"backfill decision");
  JSONObject params=delta.getJSONArray("feedback_events").getJSONObject(0).getJSONObject("parameters");
  check("A".equals(params.getString("trial_id"))&&!params.has("not_for_chart"),"immutable chart-only cue projection");
  check(delta.getJSONArray("feedback_events").getJSONObject(1).getJSONObject("parameters").getInt("completed_sound_copies")==0,"explicit zero copies retained");
  check(full.timeline(28801,delta.getInt("revision"),2).getJSONArray("feedback_events").length()==0,"no duplicate cues");
  full.score(11,.5,.1,false);
  check(full.timeline(28801,delta.getInt("revision"),2).getInt("from_second")==11,"unexpectedly late correction outside tail is not dropped");
  for(int i=0;i<50;i++)full.observeEvent(new JSONObject().put("kind","manual").put("offset_ms",i));
  check(full.timeline(0,0,2).getJSONArray("feedback_events").length()==LiveSleepTrace.EVENT_PAGE,"event payload is bounded");
  JSONObject replay=full.replayInput(28800,new JSONObject());
  check(replay.getJSONArray("scores").length()==28800&&replay.getJSONArray("scores").getDouble(28799)==.77,"replay freezes the requested prefix");
  check(!full.snapshot(false).has("snore_metrics"),"UI counters never change the stored trace");
  System.out.println("LiveSleepTraceTest passed");
 }
}
