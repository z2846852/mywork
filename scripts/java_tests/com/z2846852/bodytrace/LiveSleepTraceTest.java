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
  t.addEnvelope(-40,-20,-30);t.score(0,.82,.04,false);
  t.addEnvelope(-42,-18,-29);t.score(1,.90,.05,true);
  t.addEnvelope(-50,-32,-44);
  JSONObject a=t.snapshot(false);
  check(a.getInt("sample_count")==3&&a.getInt("missing_seconds")==2,"missing/muted windows counted");
  check(a.getJSONArray("ai_snore_scores").isNull(1)&&a.getJSONArray("ai_snore_scores").isNull(2),"missing never zero");
  check(a.getJSONArray("levels_dbfs").getDouble(1)==-42,"raw RMS retained during cue");
  t.score(2,.0,.0,false);t.score(1,.1,.2,false);
  JSONObject b=t.snapshot(true);
  check(b.getBoolean("complete")&&b.getBoolean("finalized"),"clean complete trace usable");
  check(b.getJSONArray("ai_snore_scores").getDouble(2)==0,"real zero distinct from null");
  t.score(0,.1,.1,false);t.addEnvelope(-2,-1,-1);
  check(t.snapshot(true).getInt("sample_count")==3&&t.snapshot(true).getJSONArray("ai_snore_scores").getDouble(0)==.82,"finalized trace immutable");
  System.out.println("LiveSleepTraceTest passed");
 }
}
