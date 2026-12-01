package com.z2846852.bodytrace;
import org.json.*;
import java.nio.charset.StandardCharsets;
import java.io.IOException;
import java.util.Base64;
public final class GitHubApiSyncTest {
    static final String DAY="2026-12-01";
    static final String A="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",B="bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",C="cccccccc-cccc-cccc-cccc-cccccccccccc";
    static void check(boolean b,String s){if(!b)throw new AssertionError(s);}
    static JSONObject row(String id){return new JSONObject().put("id",id).put("date",DAY).put("exercise_id","row").put("reps",8);}
    static JSONArray events(String id){return new JSONArray().put(row(id));}
    static final class Remote implements GitHubApi.Transport {
        JSONObject data=new JSONObject().put("schema_version",2).put("date",DAY).put("workouts",new JSONArray().put(row(A))).put("measurements",new JSONArray()).put("nutrition",new JSONArray());
        int sha=1,puts,gets;boolean conflict,offline,lostReply;
        public String request(String method,String address,String token,String json,boolean missing)throws Exception{
            check(address.contains("/contents/data/daily/"+DAY+".json"),"unexpected request");
            if(offline)throw new IOException("fixture offline");
            if(method.equals("GET")){gets++;return new JSONObject().put("sha","rev"+sha).put("encoding","base64").put("content",Base64.getEncoder().encodeToString(data.toString().getBytes(StandardCharsets.UTF_8))).toString();}
            puts++;
            if(conflict){conflict=false;data.getJSONArray("workouts").put(row(B));sha++;throw new GitHubApi.ApiStatusException(409,"fixture conflict");}
            JSONObject body=new JSONObject(json);
            check(body.getString("sha").equals("rev"+sha),"optimistic SHA required");
            data=new JSONObject(new String(Base64.getDecoder().decode(body.getString("content")),StandardCharsets.UTF_8));sha++;
            if(lostReply){lostReply=false;throw new IOException("response lost after commit");}
            return "{}";
        }
    }
    public static void main(String[] args)throws Exception{
        Remote r=new Remote();GitHubApi api=new GitHubApi(r);r.conflict=true;
        api.createEvents("fixture",events(C));
        check(r.gets==2&&r.puts==2&&r.data.getJSONArray("workouts").length()==3,"re-read and preserve concurrent remote update");
        api.createEvents("fixture",events(C));check(r.puts==2,"same UUID does not rewrite");
        String d="dddddddd-dddd-dddd-dddd-dddddddddddd";r.offline=true;
        try{api.createEvents("fixture",events(d));throw new AssertionError("offline must report failure");}catch(IOException expected){}
        r.offline=false;r.lostReply=true;
        try{api.createEvents("fixture",events(d));throw new AssertionError("lost response must report failure");}catch(IOException expected){}
        check(r.data.getJSONArray("workouts").length()==4,"server accepted before lost response");
        int before=r.puts;api.createEvents("fixture",events(d));
        check(r.puts==before&&r.data.getJSONArray("workouts").length()==4,"retry after lost response is idempotent");
        System.out.println("GitHub production sync conflict/offline/lost reply tests passed");
    }
}
