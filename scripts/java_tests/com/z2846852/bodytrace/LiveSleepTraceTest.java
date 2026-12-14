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
  t.score(2,.0,.0,false);t.score(1,.1,.2,false);
  JSONObject b=t.snapshot(true);
  check(b.getBoolean("complete")&&b.getBoolean("finalized"),"clean complete trace usable");
  check(b.getJSONArray("ai_snore_scores").getDouble(2)==0,"real zero distinct from null");
  t.score(0,.1,.1,false);t.addEnvelope(-2,-1,-1);
  check(t.snapshot(true).getInt("sample_count")==3&&t.snapshot(true).getJSONArray("ai_snore_scores").getDouble(0)==.82,"finalized trace immutable");
  LiveSleepTrace full=new LiveSleepTrace("overnight",12345L);
  check(full.overview(-1).getJSONObject("snore_metrics").getInt("valid_seconds")==0,"no scores yet, not a measured zero rate");
  for(int i=0;i<8*3600;i++)full.addEnvelope(i==10?-12:-62,i==10?-3:-49,-56);
  full.score(10,.91,.04,false);full.decisionLimit(8,-50);full.decisionLimit(10,-46);
  full.score(8*3600-2,.0,.2,false);
  full.observeValidWindow(10,true);
  full.observeValidWindow(10,true);
  full.observeValidWindow(8*3600-2,false);
  JSONObject overview=full.overview(-1);
  check(overview.getLong("started_ms")==12345L&&overview.getInt("to_second")==28800,"full chart spans eight hours");
  check(overview.getJSONArray("levels").length()<=360&&overview.getJSONArray("peaks").getDouble(0)==-3,"bounded overview preserves a transient peak");
  check(overview.getJSONArray("scores").getDouble(0)==.91&&overview.getJSONArray("scores").isNull(1),"score peaks preserved; unknown remains null");
  check(overview.getJSONArray(LiveSleepTrace.LOUDNESS_LIMIT).getDouble(0)==-50
      &&overview.getJSONArray("short_levels").getDouble(0)==-56,"Overview uses actual short RMS and bin minimum threshold");
  JSONObject tail=full.overview(-2);
  for(JSONObject frame:new JSONObject[]{overview,tail,full.overview(60)}){
   JSONObject metrics=frame.getJSONObject("snore_metrics");
   check(metrics.getInt("valid_seconds")==2&&metrics.getInt("snore_seconds")==1,
       "whole-night totals exclude gaps and duplicates and are independent of chart range");
  }
  check(!full.snapshot(false).has("snore_metrics"),"UI counters never change the stored trace");
  check(tail.getInt("from_second")==28740&&tail.getInt("to_second")==28800&&tail.getInt("seconds_per_bin")==1,"recent minute has one-second resolution");
  check(tail.getJSONArray("scores").getDouble(58)==0&&tail.getJSONArray("scores").isNull(59),"real zero is not a gap");
  JSONObject older=full.overview(60);
  check(older.getInt("from_second")==60&&older.getJSONArray("levels").length()==60,"earlier minute remains selectable");
  full.addEnvelope(-35,-23,-32);
  check(full.overview(-1).getInt("sample_count")==28801&&full.overview(60).getInt("to_second")==120,"read only, live updates do not shift a fixed minute");
  System.out.println("LiveSleepTraceTest passed");
 }
}
