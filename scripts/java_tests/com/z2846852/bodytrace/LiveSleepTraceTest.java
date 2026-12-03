package com.z2846852.bodytrace;
import org.json.*;
public final class LiveSleepTraceTest {
 static void check(boolean b,String m){if(!b)throw new AssertionError(m);}
 public static void main(String[] args)throws Exception{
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
