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
        int sha=1,puts,gets;boolean conflict,offline,lostReply,renamed,wrongId,publicRepo;
        static final String OLD="https://api.github.com/repos/z2846852/-", NEW="https://api.github.com/repos/z2846852/MyHealthData";
        public String request(String method,String address,String token,String json,boolean missing)throws Exception{
            if(offline)throw new IOException("fixture offline");
            if(address.equals(OLD)||address.equals(NEW)){
                if(renamed&&address.equals(OLD))throw new GitHubApi.ApiStatusException(301,"fixture renamed");
                if(!renamed&&address.equals(NEW))throw new GitHubApi.ApiStatusException(404,"fixture old name");
                check(method.equals("GET"),"repository metadata read only");
                return new JSONObject().put("id",wrongId?9L:1452220187L)
                    .put("full_name",renamed?"z2846852/MyHealthData":"z2846852/-")
                    .put("private",!publicRepo).put("visibility",publicRepo?"public":"private").toString();
            }
            if(renamed&&address.startsWith(OLD+"/"))throw new GitHubApi.ApiStatusException(301,"fixture moved");
            check(address.startsWith((renamed?NEW:OLD)+"/contents/data/daily/"+DAY+".json"),"unexpected request");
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
    private static void snoreReviewTest()throws Exception{
        Remote repo=new Remote();repo.renamed=true;
        long start=java.time.Instant.parse("2001-01-01T17:00:00Z").toEpochMilli();
        JSONObject marker=new JSONObject().put("kind","snore_end_before_turn")
            .put("at_ms",start+1000).put("turn_at_ms",start+2000).put("debug","ignored");
        JSONObject review=new JSONObject().put("schema_version",1).put("session_id",A).put("started_ms",start)
            .put("events",new JSONArray().put(marker).put(new JSONObject().put("kind","unknown")));
        boolean[] found={true};
        GitHubApi api=new GitHubApi((method,address,token,json,missing)->{
            if(address.equals(Remote.NEW)||address.equals(Remote.OLD))
                return repo.request(method,address,token,json,missing);
            check("GET".equals(method)&&missing&&json==null,"reviews must only be read");
            check(address.equals(Remote.NEW+"/contents/data/sleep/2001-01-02/"+A+
                "/snore-review-v1.json?ref=main"),"recording day at UTC+8, not UTC");
            if(!found[0])return null;
            String content=Base64.getEncoder().encodeToString(review.toString().getBytes(StandardCharsets.UTF_8));
            return new JSONObject().put("encoding","base64").put("content",content).toString();
        });
        JSONArray read=api.readSnoreReview("fixture",A,start);
        check(read.length()==1&&!read.getJSONObject(0).has("debug")&&
             read.getJSONObject(0).getLong("turn_at_ms")==start+2000,"only bounded review fields");
        try{api.readSnoreReview("fixture",A,start+1);throw new AssertionError("wrong clock");}
        catch(IllegalArgumentException expected){}
        review.put("session_id",B);
        try{api.readSnoreReview("fixture",A,start);throw new AssertionError("wrong session");}
        catch(IllegalArgumentException expected){}
        found[0]=false;check(api.readSnoreReview("fixture",A,start).length()==0,"missing is optional");
        repo.publicRepo=true;
        try{api.readSnoreReview("fixture",A,start);throw new AssertionError("public repo");}
        catch(SecurityException expected){}
    }
    private static void gitHistorySizeTest()throws Exception{
        String sha="1".repeat(40),parent="2".repeat(40),tree="3".repeat(40),oldTree="4".repeat(40);
        String repo=Remote.NEW;
        JSONObject currentCommit=new JSONObject().put("sha",sha).put("commit",new JSONObject().put("tree",new JSONObject().put("sha",tree)));
        JSONObject parentCommit=new JSONObject().put("sha",parent).put("commit",new JSONObject().put("tree",new JSONObject().put("sha",oldTree)));
        currentCommit.put("parents",new JSONArray().put(new JSONObject().put("sha",parent)));
        currentCommit.put("files",new JSONArray()
            .put(new JSONObject().put("filename","new.bin").put("status","added"))
            .put(new JSONObject().put("filename","zero.txt").put("status","modified"))
            .put(new JSONObject().put("filename","old.wav").put("status","removed"))
            .put(new JSONObject().put("filename","missing.dat").put("status","modified")));
        parentCommit.put("files",new JSONArray());
        int[] treeReads={0};
        GitHubApi api=new GitHubApi((method,address,token,json,missing)->{
            check(method.equals("GET"),"history must be read only");
            if(address.equals(repo))return new JSONObject().put("id",1452220187L).put("full_name","z2846852/MyHealthData").put("private",true).put("visibility","private").toString();
            if(address.equals(repo+"/commits?sha=main&per_page=10"))return new JSONArray().put(currentCommit).put(parentCommit).toString();
            if(address.equals(repo+"/commits/"+sha))return currentCommit.toString();
            if(address.equals(repo+"/commits/"+parent))return parentCommit.toString();
            if(address.equals(repo+"/git/trees/"+tree+"?recursive=1")){
                treeReads[0]++;
                return new JSONObject().put("truncated",true).put("tree",new JSONArray()
                    .put(new JSONObject().put("path","new.bin").put("type","blob").put("size",2097152))
                    .put(new JSONObject().put("path","zero.txt").put("type","blob").put("size",0))).toString();
            }
            if(address.equals(repo+"/git/trees/"+oldTree+"?recursive=1")){
                treeReads[0]++;
                return new JSONObject().put("tree",new JSONArray().put(new JSONObject().put("path","old.wav").put("type","blob").put("size",9876543))).toString();
            }
            throw new AssertionError("Unexpected content download: "+address);
        });
        JSONArray files=api.readRecentCommits("fixture").getJSONObject(0).getJSONArray("files");
        check(files.getJSONObject(0).getLong("size_bytes")==2097152,"binary size");
        check(files.getJSONObject(1).getLong("size_bytes")==0,"empty file is known zero");
        check(files.getJSONObject(2).getLong("size_bytes")==9876543&&"before".equals(files.getJSONObject(2).getString("size_at")),"deleted parent size");
        check(files.getJSONObject(3).isNull("size_bytes"),"truncated missing path stays unknown");
        check(treeReads[0]==2,"tree metadata only, no blob download");
    }
    private static void verifySleepArchiveTest()throws Exception{
        JSONObject snapshot=new JSONObject().put("session_id","synthetic-night").put("date",DAY)
            .put("archive_part","events").put("events",new JSONArray());
        String path=GitHubApi.sleepSnapshotPath(snapshot);
        String[] content={null};
        boolean[] deny={false},isPublic={false};
        int[] puts={0},reads={0};
        GitHubApi api=new GitHubApi((method,address,token,json,allowMissing)->{
            if(address.equals(Remote.NEW))return new JSONObject().put("id",1452220187L)
                .put("full_name","z2846852/MyHealthData").put("private",!isPublic[0])
                .put("visibility",isPublic[0]?"public":"private").toString();
            if("PUT".equals(method)){
                check(address.equals(Remote.NEW+"/contents/"+path),"Only write the expected path");
                puts[0]++;
                content[0]=new JSONObject(json).getString("content");
                return "{}";
            }
            check("GET".equals(method)&&address.equals(Remote.NEW+"/contents/"+path+"?ref=main"),"Read exact main content");
            reads[0]++;
            if(deny[0])throw new GitHubApi.ApiStatusException(403,"fixture denied");
            if(content[0]==null)throw new GitHubApi.ApiStatusException(404,"fixture missing");
            return new JSONObject().put("encoding","base64").put("content",content[0]).toString();
        });
        api.verifyPrivateSleepArchiveTarget("fixture");
        check(path.equals(api.ensureVerifiedSleepSnapshot("fixture",snapshot))&&puts[0]==1&&reads[0]==2,
            "Missing archives must be uploaded and read back before success");
        api.ensureVerifiedSleepSnapshot("fixture",snapshot);
        check(puts[0]==1&&reads[0]==3,"Existing verified archive must not be reuploaded");
        content[0]=Base64.getEncoder().encodeToString("wrong".getBytes(StandardCharsets.UTF_8));
        try{api.ensureVerifiedSleepSnapshot("fixture",snapshot);throw new AssertionError("Mismatched bytes must fail");}
        catch(SecurityException expected){}
        deny[0]=true;
        try{api.ensureVerifiedSleepSnapshot("fixture",snapshot);throw new AssertionError("Permission failure must fail");}
        catch(GitHubApi.ApiStatusException expected){check(expected.status==403,"Do not treat access denial as missing");}
        check(puts[0]==1,"Wrong content and auth failure cannot trigger PUT");
        isPublic[0]=true;
        try{api.verifyPrivateSleepArchiveTarget("fixture");throw new AssertionError("Public repository must be rejected");}
        catch(SecurityException expected){}
    }
    private static void legacyMealsTest() throws Exception {
        JSONObject meal = new JSONObject().put("kcal", 500).put("detail",
                new JSONArray().put(new JSONObject().put("Aa", 1).put("BB", 2)));
        JSONObject reordered = new JSONObject().put("detail",
                new JSONArray().put(new JSONObject().put("BB", 2).put("Aa", 1))).put("kcal", 500);
        JSONArray single = new JSONArray().put(meal);
        JSONArray merged = null;
        for (int i = 0; i < 4; i++) {
            merged = GitHubApi.mergeDailyRows("nutrition", merged, single);
            check(merged.length() == 1, "legacy meal duplicated after pull");
        }
        JSONArray two = new JSONArray().put(reordered).put(reordered);
        merged = GitHubApi.mergeDailyRows("nutrition", merged, two);
        check(merged.length() == 2, "second identical meal lost or order-sensitive");
        merged = GitHubApi.mergeDailyRows("nutrition", merged, single);
        check(merged.length() == 2 && !merged.getJSONObject(0).has("id"), "local multiplicity or schema changed");
        merged = GitHubApi.mergeDailyRows("nutrition", merged, new JSONArray().put(new JSONObject().put("kcal", 200)));
        check(merged.length() == 3, "unrelated meal overwritten");
        JSONArray local = new JSONArray().put(row(A)).put(row(B));
        JSONArray remote = new JSONArray().put(row(A).put("reps", 9)).put(row(C));
        for (String category : new String[]{"nutrition", "workouts", "measurements", "workout_edits"}) {
            JSONArray rows = GitHubApi.mergeDailyRows(category, local, remote);
            check(rows.length() == 3 && rows.getJSONObject(0).getInt("reps") == 9 &&
                    rows.getJSONObject(1).getString("id").equals(B) && rows.getJSONObject(2).getString("id").equals(C),
                    "UUID precedence/order changed: " + category);
        }
    }
    private static void labTrendReadTest() throws Exception {
        Remote repo = new Remote();
        repo.renamed = true;
        JSONObject sample = new JSONObject().put("date", "2031-08-10").put("metric", "TEST C")
                .put("value", "8.70").put("source", "demo").put("extra", "unused");
        // Synthetic mixed-metric fixture, never real private records.
        JSONArray rows = new JSONArray().put(sample)
                .put(new JSONObject().put("metric","ApoA1").put("value","<0.001"))
                .put(new JSONObject().put("metric","GLU").put("value","NaN"))
                .put(new JSONObject().put("date","2031-08-11").put("metric","L")
                    .put("source","demo").put("value",3.25));
        JSONObject fixture = new JSONObject().put("version", 1).put("rows", rows);
        GitHubApi api = new GitHubApi((method, address, token, json, missing) -> {
            if (address.equals(Remote.NEW)) return repo.request(method,address,token,json,missing);
            check(method.equals("GET") && address.equals(Remote.NEW+"/contents/data/lab-trends.json?ref=main")
                    && json == null && !missing, "read-only lab endpoint");
            return new JSONObject().put("encoding", "base64").put("content", Base64.getEncoder()
                    .encodeToString(fixture.toString().getBytes(StandardCharsets.UTF_8))).toString();
        });
        JSONArray projected = api.readLabTrends("fixture");
        JSONObject out = projected.getJSONObject(0);
        check(projected.length()==2 && out.length()==4 && "TEST C".equals(out.getString("metric")) &&
                out.getDouble("value")==8.7 && !out.has("extra") &&
                projected.getJSONObject(1).getDouble("value")==3.25, "Only chart fields; ignore unrelated metrics");
        for (String bad : new String[]{"", "NaN", "-7", "1e40"}) {
            sample.put("value", bad);
            try { api.readLabTrends("fixture"); throw new AssertionError("bad result"); }
            catch (GitHubApi.LabTrendException expected) {
                String detail = GitHubApi.syncDiagnostic(expected);
                check(detail.startsWith("LAB_VALUE") && detail.contains("1"), "safe row diagnostic");
            }
        }
        sample.put("value", "8.70");
        sample.put("date","2031-02-30");
        try { api.readLabTrends("fixture"); throw new AssertionError("invalid calendar date"); }
        catch (GitHubApi.LabTrendException expected) {
            check(expected.getMessage().startsWith("LAB_DATE"), "date diagnostic");
        }
        sample.put("date","2031-08-10");
        rows.put(sample);
        try { api.readLabTrends("fixture"); throw new AssertionError("duplicate lab result"); }
        catch (GitHubApi.LabTrendException expected) {
            check(expected.getMessage().startsWith("LAB_DUPLICATE"), "duplicate diagnostic");
        }
        fixture.put("rows",new JSONArray().put(new JSONObject().put("metric","GLU")));
        try { api.readLabTrends("fixture"); throw new AssertionError("must not replace cache with an empty projection"); }
        catch (GitHubApi.LabTrendException expected) {
            check(expected.getMessage().startsWith("LAB_NO_TARGET_ROWS"), "empty projection diagnostic");
        }
        fixture.put("version",2);
        try { api.readLabTrends("fixture"); throw new AssertionError("unknown schema"); }
        catch (GitHubApi.LabTrendException expected) {
            check(expected.getMessage().startsWith("LAB_VERSION"), "schema diagnostic");
        }
        check(GitHubApi.syncDiagnostic(new GitHubApi.ApiStatusException(404,"private fixture text")).startsWith("HTTP 404")
                && !GitHubApi.syncDiagnostic(new GitHubApi.ApiStatusException(404,"private fixture text")).contains("private fixture text"),
                "HTTP diagnostic must not leak raw exception");
        check(GitHubApi.syncDiagnostic(new java.net.SocketTimeoutException("private fixture text")).startsWith("NET_TIMEOUT"),
                "timeout diagnostic");
    }

    private static void tlsTest() throws Exception {
        Remote repo=new Remote();repo.renamed=true;
        int[] attempts={0};
        GitHubApi intermittent=new GitHubApi((method,url,token,json,missing)->{
            if(++attempts[0]==1)throw new javax.net.ssl.SSLHandshakeException("connection closed by peer");
            return repo.request(method,url,token,json,missing);
        });
        intermittent.verifyRepositoryAccess("fixture");
        check(attempts[0]==2,"TLS reset retries GET once");
        attempts[0]=0;
        GitHubApi repeat=new GitHubApi((method,url,token,json,missing)->{
            attempts[0]++;
            javax.net.ssl.SSLException e=new javax.net.ssl.SSLException("fixture");
            e.initCause(new java.io.EOFException("fixture"));
            throw e;
        });
        try{repeat.verifyRepositoryAccess("fixture");throw new AssertionError("second reset must surface");}
        catch(javax.net.ssl.SSLException e){
            check(attempts[0]==2 && GitHubApi.syncDiagnostic(e).startsWith("NET_TLS_INTERRUPTED"),"bounded retry and safe code");
        }
        attempts[0]=0;
        GitHubApi cert=new GitHubApi((method,url,token,json,missing)->{
            attempts[0]++;
            javax.net.ssl.SSLHandshakeException e=new javax.net.ssl.SSLHandshakeException("connection closed test");
            e.initCause(new java.security.cert.CertificateNotYetValidException("fixture only"));
            throw e;
        });
        try{cert.verifyRepositoryAccess("fixture");throw new AssertionError("certificate failure must surface");}
        catch(javax.net.ssl.SSLHandshakeException e){
            String safe=GitHubApi.syncDiagnostic(e);
            check(attempts[0]==1 && safe.startsWith("NET_TLS_CERT_DATE") && !safe.contains("fixture"),"certificate is not retried or leaked");
        }
        attempts[0]=0;
        GitHubApi writer=new GitHubApi((method,url,token,json,missing)->{
            if ("PUT".equals(method)) {
                attempts[0]++;
                throw new javax.net.ssl.SSLException("connection reset by peer");
            }
            return repo.request(method,url,token,json,missing);
        });
        try{writer.createEvents("fixture",events(C));throw new AssertionError("write failure must surface");}
        catch(javax.net.ssl.SSLException e){check(attempts[0]==1,"ambiguous PUT is never retried by transport");}
    }
    private static void gymBoundaryTest() throws Exception {
        String boundary="2001-05-06";
        JSONObject record=new JSONObject().put("schema_version",2).put("date",boundary)
                .put("gym_change",true).put("workouts",new JSONArray())
                .put("measurements",new JSONArray()).put("nutrition",new JSONArray());
        GitHubApi api=new GitHubApi((method,address,token,json,missing)->{
            check("GET".equals(method) && json==null,"read only");
            if(address.equals(Remote.NEW)||address.equals(Remote.OLD)){
                Remote repo=new Remote();repo.renamed=true;
                return repo.request(method,address,token,json,missing);
            }
            if(address.endsWith("/contents/data/daily?ref=main"))
                return new JSONArray().put(new JSONObject().put("name",boundary+".json")
                        .put("type","file")).toString();
            check(address.endsWith("/contents/data/daily/"+boundary+".json?ref=main"),"loads the marker-only day");
            return new JSONObject().put("encoding","base64").put("content",Base64.getEncoder()
                    .encodeToString(record.toString().getBytes(StandardCharsets.UTF_8))).toString();
        });
        JSONArray daily=api.readDaily("fixture");
        check(daily.length()==1&&Boolean.TRUE.equals(daily.getJSONObject(0).opt("gym_change")),"marker survives repository read");
        JSONObject v=ViewProjector.project(daily
                .put(new JSONObject().put("date","2000-12-04").put("gym_change",true))
                .put(new JSONObject().put("date","2001-02-30").put("gym_change",true))
                .put(new JSONObject().put("date","2001-06-06").put("gym_change","true"))
                .put(new JSONObject().put("date",boundary).put("gym_change",true)));
        check(v.getJSONArray("gym_changes").toString().equals("[\"2000-12-04\",\"2001-05-06\"]"),
                "valid boolean dates sorted and deduplicated");
        check(v.getJSONArray("workouts").length()==0&&v.getJSONArray("strength_points").length()==0
                &&v.getJSONArray("heatmap").length()==0&&v.getJSONArray("measurements").length()==0,
                "a marker-only date does not manufacture a training or body record");
        check(ViewProjector.project(new JSONArray()).getJSONArray("gym_changes").length()==0,"legacy days need no marker");
    }
    public static void main(String[] args)throws Exception{
        gymBoundaryTest();
        tlsTest();
        labTrendReadTest();
        legacyMealsTest();
        verifySleepArchiveTest();
        snoreReviewTest();
        gitHistorySizeTest();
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
        r.renamed=true;
        api.createEvents("fixture",events("eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee"));
        check(r.data.getJSONArray("workouts").length()==5,"existing client follows verified renamed repo");
        check(api.repositoryFullName().equals("z2846852/MyHealthData"),"new canonical name");
        GitHubApi fresh=new GitHubApi(r);fresh.verifyRepositoryAccess("fixture");
        check(fresh.repositoryFullName().equals("z2846852/MyHealthData"),"fresh client resolves renamed repo");
        r.wrongId=true; before=r.puts;
        try{fresh.createEvents("fixture",events("ffffffff-ffff-ffff-ffff-ffffffffffff"));throw new AssertionError("wrong identity must fail");}catch(SecurityException expected){}
        check(r.puts==before,"no writes to wrong repository");
        r.wrongId=false;r.publicRepo=true;
        try{new GitHubApi(r).verifyRepositoryAccess("fixture");throw new AssertionError("public repo must fail");}catch(SecurityException expected){}
        try{fresh.createEvents("fixture",events("ffffffff-ffff-ffff-ffff-ffffffffffff"));throw new AssertionError("public repo write must fail");}catch(SecurityException expected){}
        check(r.puts==before,"no writes to public repository");
        System.out.println("GitHub production sync conflict/offline/lost reply/rename/identity tests passed");
    }
}
