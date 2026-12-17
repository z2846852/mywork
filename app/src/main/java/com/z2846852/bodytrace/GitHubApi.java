package com.z2846852.bodytrace;

import android.util.Base64;
import org.json.JSONObject;
import org.json.JSONArray;

import javax.net.ssl.HttpsURLConnection;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** All network traffic goes directly to GitHub over HTTPS; no app-owned backend. */
final class GitHubApi {
    // Internal logical base, resolved only to the same verified private repository.
    private static final String REPO = "https://api.github.com/repos/z2846852/-";
    private static final String RENAMED_REPO = "https://api.github.com/repos/z2846852/MyHealthData";
    private static final long DATA_REPOSITORY_ID = 1452220187L;
    private volatile String selectedRepo;

    String repositoryFullName() {
        return REPO.equals(selectedRepo) ? "z2846852/-" : "z2846852/MyHealthData";
    }

    private static boolean expectedPrivateRepo(JSONObject repo) {
        String name = repo.optString("full_name");
        return repo.optLong("id", -1L) == DATA_REPOSITORY_ID
                && ("z2846852/-".equalsIgnoreCase(name) || "z2846852/MyHealthData".equalsIgnoreCase(name))
                && repo.optBoolean("private", false) && "private".equals(repo.optString("visibility"));
    }

    private static boolean redirect(int status) {
        return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    }

    /** Resolve explicit allowlisted names; never trust a Location header or a reused name. */
    private synchronized String resolveRepository(String token) throws Exception {
        String preferred = REPO.equals(selectedRepo) ? REPO : RENAMED_REPO;
        String alternate = REPO.equals(preferred) ? RENAMED_REPO : REPO;
        try {
            for (String candidate : new String[]{preferred, alternate}) {
                String metadata;
                try {
                    metadata = rawRequest("GET", candidate, token, null, false);
                } catch (ApiStatusException e) {
                    if (candidate.equals(preferred) && (redirect(e.status) || e.status == 404)) continue;
                    throw e;
                }
                JSONObject repo = new JSONObject(metadata);
                if (!expectedPrivateRepo(repo))
                    throw new SecurityException("GitHub 返回的仓库身份或私有属性不匹配");
                String canonical = "z2846852/MyHealthData".equalsIgnoreCase(repo.optString("full_name"))
                        ? RENAMED_REPO : REPO;
                if (!candidate.equals(canonical))
                    throw new SecurityException("GitHub 仓库地址与返回名称不匹配");
                selectedRepo = canonical;
                return metadata;
            }
            throw new IllegalStateException("无法解析私有数据仓库");
        } catch (Exception e) {
            selectedRepo = null;
            throw e;
        }
    }
    private static final int LIMIT = 4 * 1024 * 1024;
    interface Transport { String request(String method,String address,String token,String json,boolean allowMissing)throws Exception; }
    private final Transport testTransport;
    GitHubApi(){this(null);}
    GitHubApi(Transport transport){this.testTransport=transport;}

    /** Distinguish private-repository PAT authorization from data-file access. */
    void verifyRepositoryAccess(String token) throws Exception {
        try {
            JSONObject repo = new JSONObject(request("GET", REPO, token, null));
            if (!expectedPrivateRepo(repo)) {
                throw new IllegalStateException("GitHub 返回了非预期仓库");
            }
        } catch (ApiStatusException e) {
            if (e.status == 404) {
                throw new IllegalStateException(
                        "HTTP 404（仓库授权）：无法访问私有数据仓库（旧名 -，新名 MyHealthData）。" +
                        "检查 Resource owner 是否为 z2846852，且 Only select repositories " +
                        "已选中原私有数据仓库（不是 mywork）。");
            }
            throw e;
        }
    }

    /** Match legacy meals as a multiset per day, never rewriting the stored records.
     * Two identical meals on one side remain two; pulling the same file does not add two more. */
    static JSONArray mergeDailyRows(String category, JSONArray local, JSONArray remote) throws Exception {
        java.util.LinkedHashMap<String, JSONObject> rows = new java.util.LinkedHashMap<>();
        for (int pass = 0; pass < 2; pass++) {
            JSONArray items = pass == 0 ? local : remote;
            if (items == null) continue;
            java.util.Map<String, Integer> counts = new java.util.HashMap<>();
            for (int i = 0; i < items.length(); i++) {
                JSONObject row = items.getJSONObject(i);
                String id = row.isNull("id") ? "" : row.optString("id", "");
                String key;
                if (!id.isEmpty()) key = "id:" + id;
                else if ("nutrition".equals(category)) {
                    String content = canonicalMealValue(row);
                    int occurrence = counts.merge(content, 1, Integer::sum);
                    key = "meal:" + occurrence + ":" + content;
                } else key = (pass == 0 ? "local:" : "remote:") + i;
                rows.put(key, row); // Remote continues to win on matching UUID.
            }
        }
        JSONArray result = new JSONArray();
        for (JSONObject row : rows.values()) result.put(row);
        return result;
    }

    // Object key order can change on GitHub round trips; array order is significant.
    private static String canonicalMealValue(Object value) throws Exception {
        if (value instanceof JSONObject) {
            JSONObject object = (JSONObject) value;
            java.util.TreeSet<String> keys = new java.util.TreeSet<>();
            java.util.Iterator<String> it = object.keys();
            while (it.hasNext()) keys.add(it.next());
            StringBuilder out = new StringBuilder("{");
            for (String key : keys) {
                if (out.length() > 1) out.append(',');
                out.append(JSONObject.quote(key)).append(':').append(canonicalMealValue(object.get(key)));
            }
            return out.append('}').toString();
        }
        if (value instanceof JSONArray) {
            JSONArray array = (JSONArray) value;
            StringBuilder out = new StringBuilder("[");
            for (int i = 0; i < array.length(); i++) {
                if (i > 0) out.append(',');
                out.append(canonicalMealValue(array.get(i)));
            }
            return out.append(']').toString();
        }
        return value instanceof String ? JSONObject.quote((String) value) : String.valueOf(value);
    }

    /** Safe diagnostics: never include response bodies, raw results, tokens or exception text. */
    static final class LabTrendException extends IllegalArgumentException {
        LabTrendException(String code, String detail) { super(code + " · " + detail); }
    }

    private enum TlsFailure { NONE, CERT_DATE, CERT, INTERRUPTED, OTHER }

    private static TlsFailure tlsFailure(Throwable error) {
        int causeDepth = 0;
        boolean ssl = false, cert = false, certDate = false, interrupted = false;
        // Bound nested causes. Only fixed classes and allowlisted phrases affect the code.
        for (Throwable cause = error; cause != null && causeDepth++ < 12; cause = cause.getCause()) {
            ssl |= cause instanceof javax.net.ssl.SSLException;
            cert |= cause instanceof java.security.cert.CertificateException
                 || cause instanceof java.security.cert.CertPathValidatorException
                 || cause instanceof javax.net.ssl.SSLPeerUnverifiedException;
            certDate |= cause instanceof java.security.cert.CertificateExpiredException
                     || cause instanceof java.security.cert.CertificateNotYetValidException;
            if (cause instanceof java.security.cert.CertPathValidatorException) {
                java.security.cert.CertPathValidatorException.Reason reason =
                    ((java.security.cert.CertPathValidatorException)cause).getReason();
                certDate |= reason == java.security.cert.CertPathValidatorException.BasicReason.EXPIRED
                         || reason == java.security.cert.CertPathValidatorException.BasicReason.NOT_YET_VALID;
            }
            interrupted |= cause instanceof java.io.EOFException
                        || cause instanceof java.net.SocketException;
            if (cause instanceof javax.net.ssl.SSLException && cause.getMessage() != null) {
                String msg = cause.getMessage().toLowerCase(java.util.Locale.ROOT);
                interrupted |= msg.contains("connection closed") || msg.contains("connection reset")
                            || msg.contains("closed by peer") || msg.contains("unexpected end")
                            || msg.contains("broken pipe") || msg.contains("end of file");
            }
        }
        if (certDate) return TlsFailure.CERT_DATE;
        if (cert) return TlsFailure.CERT;
        if (!ssl) return TlsFailure.NONE;
        return interrupted ? TlsFailure.INTERRUPTED : TlsFailure.OTHER;
    }

    static String syncDiagnostic(Exception e) {
        if (e instanceof LabTrendException) return e.getMessage();
        if (e instanceof ApiStatusException) {
            int status = ((ApiStatusException)e).status;
            String reason = status == 401 ? "令牌无效或已过期"
                    : status == 403 ? "访问被拒绝或限流"
                    : status == 404 ? "资源不存在或当前令牌无权访问"
                    : status == 429 ? "请求限流" : status == 409 ? "写入冲突" : "GitHub 请求失败";
            return "HTTP " + status + " · " + reason;
        }
        if (e instanceof java.net.SocketTimeoutException) return "NET_TIMEOUT · 网络请求超时";
        if (e instanceof java.net.UnknownHostException) return "NET_DNS · 域名解析失败";
        switch (tlsFailure(e)) {
            case CERT_DATE: return "NET_TLS_CERT_DATE · 证书日期异常，请检查手机是否自动设置时间";
            case CERT: return "NET_TLS_CERT · 证书验证未通过，请检查 VPN、代理或网络";
            case INTERRUPTED: return "NET_TLS_INTERRUPTED · 安全连接中途断开";
            case OTHER: return "NET_TLS · 安全连接未建立";
            default: break;
        }
        if (e instanceof java.io.IOException) return "IO_ERROR · 网络或文件读写失败";
        if (e instanceof SecurityException) return "SECURITY · 仓库身份或安全校验失败";
        if (e instanceof org.json.JSONException) return "JSON_INVALID · JSON 格式或字段不合法";
        if (e instanceof IllegalArgumentException) return "ARG_INVALID · 参数或数据校验失败";
        if (e instanceof IllegalStateException) return "STATE_INVALID · 操作状态或数据校验失败";
        return "SYNC_UNKNOWN · 未分类异常";
    }

    /** Read-only history, separate from editable daily records. Only cache a valid snapshot. */
    JSONArray readLabTrends(String token) throws Exception {
        String url = REPO + "/contents/data/lab-trends.json?ref=main";
        String response = request("GET", url, token, null);
        JSONObject meta;
        try { meta = new JSONObject(response); }
        catch (Exception e) { throw new LabTrendException("LAB_RESPONSE", "GitHub 文件响应不是有效 JSON"); }
        if (!"base64".equals(meta.optString("encoding")))
            throw new LabTrendException("LAB_ENCODING", "文件编码不受支持");
        byte[] bytes;
        try { bytes = Base64.decode(meta.getString("content"), Base64.DEFAULT); }
        catch (Exception e) { throw new LabTrendException("LAB_BASE64", "文件内容解码失败"); }
        if (bytes.length > 512 * 1024)
            throw new LabTrendException("LAB_SIZE", "文件超过 512 KiB");
        JSONObject doc;
        try { doc = new JSONObject(new String(bytes, StandardCharsets.UTF_8)); }
        catch (Exception e) { throw new LabTrendException("LAB_JSON", "体检文件 JSON 格式错误"); }
        if (doc.optInt("version", -1) != 1)
            throw new LabTrendException("LAB_VERSION", "不支持的体检文件版本");
        JSONArray rows = doc.optJSONArray("rows");
        if (rows == null) throw new LabTrendException("LAB_ROWS", "缺少有效 rows 数组");
        JSONArray safe = new JSONArray();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            String location = "第 " + (i + 1) + " 条：";
            if (row == null || !(row.opt("metric") instanceof String) || row.optString("metric").trim().isEmpty())
                throw new LabTrendException("LAB_METRIC", location + "缺少有效指标标识");
            String metric = row.getString("metric");
            // Project only the four chart series; unrelated metrics may have different formats.
            if (!metric.matches("L|H|TEST C|TG3")) continue;
            String date = row.optString("date", "");
            String source = row.optString("source", "");
            Object raw = row.opt("value");
            String value = String.valueOf(raw);
            try {
                if (!(row.opt("date") instanceof String) || !date.matches("\\d{4}-\\d{2}-\\d{2}")
                        || !java.time.LocalDate.parse(date).toString().equals(date))
                    throw new java.time.DateTimeException("invalid date");
            } catch (java.time.DateTimeException e) {
                throw new LabTrendException("LAB_DATE", location + "日期格式不合法");
            }
            if (!(row.opt("source") instanceof String) || source.trim().isEmpty() || source.length() > 64)
                throw new LabTrendException("LAB_SOURCE", location + "来源字段不合法");
            if (!(raw instanceof String || raw instanceof Number) || !value.matches("\\d{1,6}(\\.\\d{1,2})?"))
                throw new LabTrendException("LAB_VALUE", location + "目标指标数值格式不合法");
            if (!seen.add(date + "/" + source + "/" + metric))
                throw new LabTrendException("LAB_DUPLICATE", location + "目标指标记录重复");
            safe.put(new JSONObject().put("date", date).put("source", source)
                    .put("metric", metric).put("value", Double.parseDouble(value)));
        }
        if (safe.length() == 0)
            throw new LabTrendException("LAB_NO_TARGET_ROWS", "未找到可绘制的血脂记录，保留旧缓存");
        return safe;
    }

    /** List and retrieve daily JSON directly. No CSV or Actions required for charts. */
    JSONArray readDaily(String token) throws Exception {
        String listingJson;
        try {
            listingJson = request("GET", REPO + "/contents/data/daily?ref=main",
                    token, null);
        } catch (ApiStatusException e) {
            if (e.status == 404) {
                throw new IllegalStateException(
                        "HTTP 404（数据目录）：仓库授权通过，但无法读取 data/daily。" +
                        "请检查 PAT 的 Repository permissions → Contents 至少为 Read。");
            }
            throw e;
        }
        JSONArray listing = new JSONArray(listingJson);
        if (listing.length() >= 1000) {
            throw new IllegalStateException("GitHub directory listing reached 1000 files; shard by year before continuing");
        }
        JSONArray result = new JSONArray();
        for (int i = 0; i < listing.length(); i++) {
            JSONObject entry = listing.getJSONObject(i);
            String name = entry.optString("name");
            if (!"file".equals(entry.optString("type")) ||
                    !name.matches("\\d{4}-\\d{2}-\\d{2}\\.json")) continue;
            if (entry.optLong("size") > 1000000) {
                throw new IllegalStateException("One daily JSON file is too large");
            }
            String url = REPO + "/contents/data/daily/" + name + "?ref=main";
            JSONObject meta = new JSONObject(request("GET", url, token, null));
            if (!"base64".equals(meta.optString("encoding"))) {
                throw new IllegalStateException("Unsupported daily file encoding");
            }
            String decoded = new String(Base64.decode(
                    meta.getString("content"), Base64.DEFAULT),
                    StandardCharsets.UTF_8);
            JSONObject daily = new JSONObject(decoded);
            if (daily.getInt("schema_version") != 2 ||
                    !name.equals(daily.getString("date") + ".json")) {
                throw new IllegalStateException("Invalid daily JSON schema/date");
            }
            result.put(daily);
        }
        return result;
    }

    /** Upload every pending event for one date in ONE GitHub Contents PUT.
     * The date file is re-read on a write conflict; event UUIDs make retries
     * safe even if GitHub accepted a request whose response was lost.
     * Different dates remain independent commits; no force-push or overwrite. */
    void createEvents(String token, JSONArray events) throws Exception {
        if (events == null || events.length() == 0) return;
        String date = events.getJSONObject(0).getString("date");
        if (!date.matches("\\d{4}-\\d{2}-\\d{2}")) {
            throw new IllegalArgumentException("Invalid daily date");
        }
        java.util.HashSet<String> inputIds = new java.util.HashSet<>();
        for (int i = 0; i < events.length(); ++i) {
            JSONObject event = events.getJSONObject(i);
            String id = event.getString("id");
            if (!date.equals(event.getString("date")) ||
                    !id.matches("[0-9a-f]{8}-[0-9a-f-]{27,40}") ||
                    "raw_note".equals(event.optString("type")) ||
                    !inputIds.add(id)) {
                throw new IllegalArgumentException("Invalid or duplicate daily event in batch");
            }
        }
        final String url = REPO + "/contents/data/daily/" + date + ".json";
        for (int attempt = 0; attempt < 4; ++attempt) {
            String existing = request("GET", url + "?ref=main", token, null, true);
            JSONObject daily;
            String sha = null;
            if (existing == null) {
                daily = new JSONObject();
                daily.put("schema_version", 2);
                daily.put("date", date);
                daily.put("workouts", new JSONArray());
                daily.put("measurements", new JSONArray());
                daily.put("nutrition", new JSONArray());
            } else {
                JSONObject meta = new JSONObject(existing);
                sha = meta.getString("sha");
                if (!"base64".equals(meta.getString("encoding"))) {
                    throw new IllegalStateException("Unexpected daily file encoding");
                }
                daily = new JSONObject(new String(Base64.decode(
                        meta.getString("content"), Base64.DEFAULT),
                        StandardCharsets.UTF_8));
                if (daily.getInt("schema_version") != 2 ||
                        !date.equals(daily.getString("date"))) {
                    throw new IllegalStateException("Unsupported daily JSON format/date");
                }
            }
            int added = 0;
            for (int i = 0; i < events.length(); ++i) {
                JSONObject event = events.getJSONObject(i);
                String id = event.getString("id");
                String type = event.optString("type");
                boolean isNutrition = "nutrition".equals(type);
                boolean isMeasurement = "measurement".equals(type);
                boolean isWorkoutEdit = "workout_edit".equals(type);
                String category = isNutrition ? "nutrition" :
                        isMeasurement ? "measurements" :
                        isWorkoutEdit ? "workout_edits" : "workouts";
                JSONArray records = daily.optJSONArray(category);
                if (records == null) {
                    records = new JSONArray();
                    daily.put(category, records);
                }
                boolean exists = false;
                for (int n = 0; n < records.length(); ++n) {
                    if (id.equals(records.getJSONObject(n).optString("id"))) {
                        exists = true;
                        break;
                    }
                }
                if (exists) continue; // Previously committed UUID: safe retry.
                if (records.length() >= 500)
                    throw new IllegalStateException("Daily record is full");
                JSONObject row = new JSONObject();
                String[] allowed = isNutrition ?
                        new String[]{"id", "meal", "food", "grams", "kcal_per_100g",
                            "protein_per_100g", "carbs_per_100g", "fat_per_100g",
                            "entry_kind", "intake_creatine", "intake_protein_powder",
                            "intake_carbs", "intake_sugar_oil", "source", "created_at"} :
                        isMeasurement ?
                        new String[]{"id", "weight_kg", "shoulder_cm", "chest_cm", "waist_cm",
                            "upper_arm_cm", "hip_cm", "thigh_cm", "calf_cm",
                            "abdomen_cm", "body_fat_pct", "muscle_mass_kg", "skeletal_muscle_kg", "body_age_years",
                            "source", "created_at"} :
                        isWorkoutEdit ?
                        new String[]{"id", "target_id", "action", "session_date", "load_key", "load_kg",
                            "reps", "copies", "note", "source", "created_at", "pulley_ratio", "nominal_load_kg"} :
                        new String[]{"id", "exercise_id", "exercise_label", "exercise_region",
                            "reps", "load_kg", "assistance_kg", "attempt_status",
                            "load_basis", "date_basis", "note", "source", "created_at", "pulley_ratio", "nominal_load_kg"};
                for (String key : allowed)
                    if (event.has(key)) row.put(key, event.get(key));
                records.put(row);
                added++;
            }
            if (added == 0) return;
            JSONObject put = new JSONObject();
            put.put("message", "daily: batch append " + added + " records " + date);
            put.put("branch", "main");
            if (sha != null) put.put("sha", sha);
            put.put("content", Base64.encodeToString(
                    (daily.toString(2) + "\n").getBytes(StandardCharsets.UTF_8),
                    Base64.NO_WRAP));
            try {
                request("PUT", url, token, put.toString());
                return;
            } catch (ApiStatusException conflict) {
                if ((conflict.status == 409 || conflict.status == 422) && attempt < 3) {
                    // Re-read the latest remote file before merging again.
                    continue;
                }
                throw conflict;
            }
        }
        throw new IllegalStateException("Concurrent daily file update did not settle");
    }

    void createEvent(String token, JSONObject event) throws Exception {
        JSONArray one = new JSONArray();
        one.put(event);
        createEvents(token, one);
    }
    // Read only tree metadata, never download the changed file to determine its size.
    private java.util.Map<String,Long> gitTreeSizes(String token,String treeSha,
            java.util.Map<String,java.util.Map<String,Long>> cache){
        if(treeSha==null||!treeSha.matches("[0-9a-f]{40}"))return java.util.Collections.emptyMap();
        if(cache.containsKey(treeSha))return cache.get(treeSha);
        java.util.Map<String,Long> sizes=new java.util.HashMap<>();
        try{
            JSONObject tree=new JSONObject(request("GET",REPO+"/git/trees/"+treeSha+"?recursive=1",token,null));
            JSONArray entries=tree.getJSONArray("tree");
            // A truncated tree still has valid entries. Missing paths remain unknown.
            for(int i=0;i<entries.length();i++){
                JSONObject e=entries.getJSONObject(i);
                long size=e.optLong("size",-1);
                if("blob".equals(e.optString("type"))&&size>=0)sizes.put(e.getString("path"),size);
            }
        }catch(Exception ignored){/* optional metadata failure must not hide the diff */}
        cache.put(treeSha,sizes);
        return sizes;
    }
    private static String gitTreeSha(JSONObject commit){
        if(commit==null)return "";
        JSONObject tree=commit.optJSONObject("tree");
        return tree==null?"":tree.optString("sha","");
    }
    /** Fetch the latest 10 commit snapshots and their changed-file diffs from private data repo. */
    JSONArray readRecentCommits(String token) throws Exception {
        verifyRepositoryAccess(token);
        JSONArray listing = new JSONArray(request(
                "GET", REPO + "/commits?sha=main&per_page=10", token, null));
        java.util.Map<String,String> treesByCommit=new java.util.HashMap<>();
        java.util.Map<String,java.util.Map<String,Long>> sizeCache=new java.util.HashMap<>();
        for(int i=0;i<listing.length()&&i<10;i++){
            JSONObject row=listing.getJSONObject(i);
            treesByCommit.put(row.optString("sha"),gitTreeSha(row.optJSONObject("commit")));
        }
        JSONArray result = new JSONArray();
        for (int i = 0; i < listing.length() && i < 10; ++i) {
            JSONObject item = listing.getJSONObject(i);
            String sha = item.getString("sha");
            if (!sha.matches("[0-9a-f]{40}")) {
                throw new IllegalStateException("Git SHA 格式不合法");
            }
            JSONObject out = new JSONObject();
            out.put("sha", sha);
            JSONObject commit = item.optJSONObject("commit");
            if (commit != null) {
                String msg = commit.optString("message", "");
                int newLine = msg.indexOf('\n');
                out.put("message", newLine < 0 ? msg : msg.substring(0, newLine));
                JSONObject author = commit.optJSONObject("author");
                out.put("date", author == null ? "" : author.optString("date"));
            }
            try {
                JSONObject detail = new JSONObject(request(
                        "GET", REPO + "/commits/" + sha, token, null));
                if(!sha.equals(detail.optString("sha")))throw new IllegalStateException("Git 提交 SHA 不一致");
                JSONObject stats = detail.optJSONObject("stats");
                out.put("additions", stats == null ? 0 : stats.optInt("additions"));
                out.put("deletions", stats == null ? 0 : stats.optInt("deletions"));
                JSONArray changed = detail.optJSONArray("files");
                JSONArray files = new JSONArray();
                java.util.Map<String,Long> currentSizes=java.util.Collections.emptyMap();
                java.util.Map<String,Long> oldSizes=null;
                if(changed!=null&&changed.length()>0){
                    currentSizes=gitTreeSizes(token,gitTreeSha(detail.optJSONObject("commit")),sizeCache);
                }
                if (changed != null) {
                    for (int n = 0; n < changed.length() && n < 120; ++n) {
                        JSONObject remote = changed.getJSONObject(n);
                        JSONObject entry = new JSONObject();
                        for (String key : new String[]{"filename", "status", "additions", "deletions"}) {
                            if (remote.has(key)) entry.put(key, remote.get(key));
                        }
                        boolean removed="removed".equals(remote.optString("status"));
                        if(removed&&oldSizes==null){
                            oldSizes=java.util.Collections.emptyMap();
                            try{
                                JSONArray parents=detail.optJSONArray("parents");
                                String parent=parents==null||parents.length()==0?"":parents.getJSONObject(0).optString("sha");
                                if(parent.matches("[0-9a-f]{40}")){
                                    String oldTree=treesByCommit.get(parent);
                                    if(oldTree==null||oldTree.isEmpty()){
                                        JSONObject previous=new JSONObject(request("GET",REPO+"/git/commits/"+parent,token,null));
                                        if(parent.equals(previous.optString("sha")))oldTree=gitTreeSha(previous);
                                    }
                                    oldSizes=gitTreeSizes(token,oldTree,sizeCache);
                                }
                            }catch(Exception ignored){/* deleted size unavailable */}
                        }
                        Long size=(removed?oldSizes:currentSizes).get(remote.optString("filename"));
                        entry.put("size_bytes",size==null?JSONObject.NULL:size);
                        entry.put("size_at",removed?"before":"after");
                        String patch = remote.optString("patch", "");
                        if (patch.length() > 20000) {
                            // Preserve more lines for an always-visible review, but bound
                            // WebView payload size for unusually large GitHub commits.
                            patch = patch.substring(0, 20000);
                            entry.put("patch_truncated", true);
                        }
                        entry.put("patch", patch);
                        files.put(entry);
                    }
                }
                out.put("files", files);
                out.put("incomplete", changed == null || changed.length() > files.length());
            } catch (Exception detailError) {
                out.put("detail_error", true);
            }
            result.put(out);
        }
        return result;
    }

    /** User-editable exercise settings; separate from daily training events. */
    JSONObject readExerciseCatalog(String token) throws Exception {
        String url = REPO + "/contents/data/exercise_catalog.json?ref=main";
        String current = request("GET", url, token, null, true);
        if (current == null) return null;
        JSONObject meta = new JSONObject(current);
        if (!"base64".equals(meta.getString("encoding"))) {
            throw new IllegalStateException("Exercise catalog encoding unsupported");
        }
        byte[] bytes = Base64.decode(meta.getString("content"), Base64.DEFAULT);
        if (bytes.length > 50000) throw new IllegalStateException("Exercise catalog too large");
        JSONObject result = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        result.put("_remote_sha", meta.getString("sha"));
        return result;
    }

    String writeExerciseCatalog(String token, JSONObject catalog) throws Exception {
        final String url = REPO + "/contents/data/exercise_catalog.json";
        JSONObject publicPart = new JSONObject(catalog.toString());
        publicPart.remove("_dirty"); // Local upload queue state is never remote JSON.
        publicPart.remove("_remote_sha"); // SHA baseline is never public JSON.
        String expectedSha = catalog.optString("_remote_sha", "");
        if (publicPart.optInt("schema_version") != 1) {
            throw new IllegalArgumentException("Unsupported catalog schema");
        }
        for (int attempt = 0; attempt < 4; ++attempt) {
            String existing = request("GET", url + "?ref=main", token, null, true);
            JSONObject put = new JSONObject();
            put.put("message", "settings: update BodyTrace exercise catalog");
            put.put("branch", "main");
            if (existing != null) {
                JSONObject meta = new JSONObject(existing);
                String currentSha = meta.getString("sha");
                if (!currentSha.equals(expectedSha)) {
                    // The response might have been lost after a successful upload.
                    String remoteText = new String(Base64.decode(
                            meta.getString("content"), Base64.DEFAULT), StandardCharsets.UTF_8);
                    JSONObject remote = new JSONObject(remoteText);
                    boolean equivalent = publicPart.optString("sort_mode").equals(remote.optString("sort_mode"))
                            && publicPart.getJSONArray("custom").toString().equals(
                                remote.optJSONArray("custom") == null ? "" : remote.getJSONArray("custom").toString())
                            && publicPart.getJSONArray("hidden").toString().equals(
                                remote.optJSONArray("hidden") == null ? "" : remote.getJSONArray("hidden").toString())
                            && (publicPart.optJSONArray("overrides")==null?"[]":publicPart.getJSONArray("overrides").toString()).equals(
                                remote.optJSONArray("overrides")==null?"[]":remote.getJSONArray("overrides").toString());
                    if (equivalent) return currentSha;
                    throw new IllegalStateException(
                        "远端动作目录已被其他人修改，本机设置已保留，拒绝覆盖远端；请先比较变更。");
                }
                put.put("sha", currentSha);
            } else if (!expectedSha.isEmpty()) {
                throw new IllegalStateException("远端动作目录已被删除，本机设置已保留，拒绝覆盖");
            }
            put.put("content", Base64.encodeToString(
                    (publicPart.toString(2) + "\n").getBytes(StandardCharsets.UTF_8),
                    Base64.NO_WRAP));
            try {
                JSONObject uploaded = new JSONObject(request("PUT", url, token, put.toString()));
                return uploaded.getJSONObject("content").getString("sha");
            } catch (ApiStatusException err) {
                if ((err.status == 409 || err.status == 422) && attempt < 3) continue;
                throw err;
            }
        }
        throw new IllegalStateException("Exercise catalog update did not settle");
    }

    /** Write a raw, uninterpreted note to the private inbox; one file per note. */
    void createRawNote(String token, JSONObject note) throws Exception {
        String date = note.getString("date");
        String id = note.getString("id");
        String value = note.getString("text");
        if (!date.matches("\\d{4}-\\d{2}-\\d{2}") ||
                !id.matches("[0-9a-f]{8}-[0-9a-f-]{27,40}") ||
                value.trim().isEmpty() || value.length() > 10000) {
            throw new IllegalArgumentException("Invalid raw inbox note");
        }
        String path = "data/raw_inbox/" + date + "/" + id + ".json";
        String url = REPO + "/contents/" + path;
        JSONObject body = new JSONObject();
        body.put("message", "raw: archive unprocessed note " + date + " " + id.substring(0, 8));
        body.put("branch", "main");
        body.put("content", Base64.encodeToString(
                (note.toString(2) + "\n").getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
        try {
            request("PUT", url, token, body.toString());
        } catch (ApiStatusException e) {
            if (e.status != 409 && e.status != 422) throw e;
            // A request may have succeeded before a network timeout. Treat it as
            // idempotent only if the stored note is exactly the same raw text.
            JSONObject saved = new JSONObject(request("GET", url + "?ref=main", token, null));
            String decoded = new String(Base64.decode(
                    saved.getString("content"), Base64.DEFAULT), StandardCharsets.UTF_8);
            JSONObject existing = new JSONObject(decoded);
            if (!id.equals(existing.optString("id")) ||
                    !value.equals(existing.optString("text"))) {
                throw e;
            }
        }
    }

    /** Immutable nightly snapshots. One Contents PUT per new revision; retries
     * with the same content are idempotent. No overwrite of other-device data. */
    static String sleepSnapshotPath(JSONObject snapshot)throws Exception{
        String id=snapshot.getString("session_id"),date=snapshot.getString("date");
        if(!id.matches("[0-9a-zA-Z_-]{6,80}")||!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))
            throw new IllegalArgumentException("睡眠数据 ID 或日期无效");
        byte[] bytes=(snapshot.toString()+"\n").getBytes(StandardCharsets.UTF_8);
        if(bytes.length>900000)throw new IllegalStateException("本晚 JSON 超过900KB，保留本地，请使用导出");
        byte[] digest=java.security.MessageDigest.getInstance("SHA-256").digest(bytes);
        StringBuilder hash=new StringBuilder();
        for(byte b:digest)hash.append(String.format(java.util.Locale.ROOT,"%02x",b&255));
        String part=snapshot.optString("archive_part","");
        if(!part.isEmpty()&&!"analysis".equals(part)&&!"events".equals(part))throw new IllegalArgumentException("未知睡眠分块类型");
        return "data/sleep/"+date+"/"+id+"/"+(part.isEmpty()?"":part+"/")+hash+".json";
    }
    String uploadSleepSnapshot(String token,JSONObject snapshot)throws Exception{
        String path=sleepSnapshotPath(snapshot);
        JSONObject repo=new JSONObject(request("GET",REPO,token,null));
        if(!expectedPrivateRepo(repo))
            throw new SecurityException("睡眠数据仅允许上传到已验证的私有数据仓库");
        byte[] bytes=(snapshot.toString()+"\n").getBytes(StandardCharsets.UTF_8);
        String url=REPO+"/contents/"+path;
        JSONObject body=new JSONObject().put("message","sleep: archive nightly experiment")
            .put("branch","main").put("content",Base64.encodeToString(bytes,Base64.NO_WRAP));
        // Existing immutable content is never updated. Verify exact bytes on a conflict.
        try{request("PUT",url,token,body.toString());}
        catch(ApiStatusException e){
            if(e.status!=409&&e.status!=422)throw e;
            JSONObject saved=new JSONObject(request("GET",url+"?ref=main",token,null));
            if(!"base64".equals(saved.optString("encoding"))||
                !java.util.Arrays.equals(bytes,Base64.decode(saved.getString("content"),Base64.DEFAULT)))throw e;
        }
        return path;
    }

    /** Destructive local cleanup requires fresh verification, not cached sync receipts. */
    void verifyPrivateSleepArchiveTarget(String token)throws Exception{
        if(!expectedPrivateRepo(new JSONObject(request("GET",REPO,token,null))))
            throw new SecurityException("仅允许归档到已验证的私有数据仓库");
    }
    // Read a sidecar without changing immutable recordings or their upload digests.
    JSONArray readSnoreReview(String token,String id,long start)throws Exception{
        if(id==null||!id.matches("[0-9a-zA-Z_-]{6,80}")||start<=0)
            throw new IllegalArgumentException("录音标识无效");
        String date=java.time.Instant.ofEpochMilli(start).atZone(java.time.ZoneId.of("Asia/Shanghai"))
            .toLocalDate().toString();
        verifyPrivateSleepArchiveTarget(token);
        String path="/contents/data/sleep/"+date+"/"+id+"/snore-review-v1.json?ref=main";
        String response=request("GET",REPO+path,token,null,true);
        if(response==null)return new JSONArray();
        JSONObject meta=new JSONObject(response);
        if(!"base64".equals(meta.optString("encoding"))||meta.getString("content").length()>400000)
            throw new IllegalArgumentException("对照文件格式无效");
        byte[] bytes=Base64.decode(meta.getString("content"),Base64.DEFAULT);
        if(bytes.length>256*1024)throw new IllegalArgumentException("对照文件过大");
        JSONObject doc=new JSONObject(new String(bytes,StandardCharsets.UTF_8));
        if(doc.optInt("schema_version")!=1||!id.equals(doc.getString("session_id"))||
                doc.getLong("started_ms")!=start)throw new IllegalArgumentException("录音不匹配");
        JSONArray src=doc.getJSONArray("events"),out=new JSONArray();
        if(src.length()>512)throw new IllegalArgumentException("对照标记过多");
        for(int i=0;i<src.length();i++){
            JSONObject e=src.getJSONObject(i);
            String kind=e.getString("kind");
            switch(kind){
                case "snore_end_before_turn":case "snore_end_near_turn":
                case "snore_end_without_observed_turn":case "snore_end_uncertain":
                case "movement_context":break;
                default:continue;
            }
            String note=e.optString("note","");
            if(note.length()>256)throw new IllegalArgumentException("复核说明过长");
            JSONObject item=new JSONObject().put("at_ms",e.getLong("at_ms")).put("kind",kind)
                .put("note",note);
            if(!e.isNull("turn_at_ms"))item.put("turn_at_ms",e.getLong("turn_at_ms"));
            String evidence=e.optString("evidence","");
            if("audio_video".equals(evidence)||"video".equals(evidence)||"detector_only".equals(evidence))
                item.put("evidence",evidence);
            out.put(item);
        }
        return out;
    }
    String ensureVerifiedSleepSnapshot(String token,JSONObject snapshot)throws Exception{
        String path=sleepSnapshotPath(snapshot);
        byte[] expected=(snapshot.toString()+"\n").getBytes(StandardCharsets.UTF_8);
        String url=REPO+"/contents/"+path+"?ref=main";
        JSONObject saved;
        try{saved=new JSONObject(request("GET",url,token,null));}
        catch(ApiStatusException missing){
            if(missing.status!=404)throw missing;
            uploadSleepSnapshot(token,snapshot);
            saved=new JSONObject(request("GET",url,token,null));
        }
        if(!"base64".equals(saved.optString("encoding"))||
            !java.util.Arrays.equals(expected,Base64.decode(saved.getString("content"),Base64.DEFAULT)))
            throw new SecurityException("云端归档内容与本机不一致");
        return path;
    }

    String uploadPhoneUsage(String token,JSONObject report)throws Exception{
        String day=report.getString("date"),device=report.getString("device");
        if(!day.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")||!device.matches("[a-z0-9]{32}"))
            throw new IllegalArgumentException("手机报告日期或标识无效");
        int cutoff=report.getInt("day_cutoff_hour");
        if(cutoff<0||cutoff>8)throw new IllegalArgumentException("手机报告分界无效");
        byte[] bytes=(report.toString()+"\n").getBytes(StandardCharsets.UTF_8);
        if(bytes.length>131072)throw new IllegalArgumentException("手机报告超过128KB，已保留本机");
        JSONObject repo=new JSONObject(request("GET",REPO,token,null));
        if(!expectedPrivateRepo(repo))
            throw new SecurityException("手机用量仅允许写入已验证的私有数据仓库");
        String path="data/phone-usage/"+day+"/"+device+"-"+cutoff+".json";
        String url=REPO+"/contents/"+path;
        JSONObject body=new JSONObject().put("message","phone: archive daily usage totals")
            .put("branch","main").put("content",Base64.encodeToString(bytes,Base64.NO_WRAP));
        try{request("PUT",url,token,body.toString());}
        catch(ApiStatusException e){
            if(e.status!=409&&e.status!=422)throw e;
            JSONObject saved=new JSONObject(request("GET",url+"?ref=main",token,null));
            if(!"base64".equals(saved.optString("encoding"))||
                !java.util.Arrays.equals(bytes,Base64.decode(saved.getString("content"),Base64.DEFAULT)))throw e;
        }
        return path;
    }

    /** Manual backups of individual custom cues only, never full-night audio. */
    String uploadFeedbackMaterial(String token,String kind,String id,byte[] bytes)throws Exception{
        boolean sound="sound".equals(kind)&&CueLibrary.validId(id);
        boolean vibration="vibration".equals(kind)&&VibrationLibrary.validId(id);
        if((!sound&&!vibration)||bytes==null||bytes.length==0||bytes.length>(sound?4*1024*1024:12000))
            throw new IllegalArgumentException("素材无效");
        JSONObject repo=new JSONObject(request("GET",REPO,token,null));
        if(!expectedPrivateRepo(repo))
            throw new SecurityException("素材仅允许上传到已验证的私有数据仓库");
        String path="data/sleep/materials/"+kind+"/"+id+(sound?".audio":".json");
        String url=REPO+"/contents/"+path;
        // Git blob hash works even when Contents omits base64 for files >1 MB.
        java.security.MessageDigest md=java.security.MessageDigest.getInstance("SHA-1");
        md.update(("blob "+bytes.length+"\0").getBytes(StandardCharsets.UTF_8));
        StringBuilder hash=new StringBuilder();
        for(byte x:md.digest(bytes))hash.append(String.format(java.util.Locale.ROOT,"%02x",x&255));
        String existing=request("GET",url+"?ref=main",token,null,true);
        if(existing!=null){
            if(hash.toString().equals(new JSONObject(existing).optString("sha")))return path;
            throw new IllegalStateException("云端同名素材内容不同，未覆盖");
        }
        JSONObject body=new JSONObject().put("message","sleep: back up custom feedback material")
                .put("branch","main").put("content",Base64.encodeToString(bytes,Base64.NO_WRAP));
        try{request("PUT",url,token,body.toString());}
        catch(ApiStatusException e){
            if(e.status!=409&&e.status!=422)throw e;
            JSONObject saved=new JSONObject(request("GET",url+"?ref=main",token,null));
            if(!hash.toString().equals(saved.optString("sha")))throw e;
        }
        return path;
    }

    static final class ApiStatusException extends IllegalStateException {
        final int status;
        ApiStatusException(int status, String text) {
            super(text);
            this.status = status;
        }
    }

    private String request(String method, String address, String token, String json) throws Exception {
        return request(method, address, token, json, false);
    }

    private String request(String method, String address, String token, String json,
                           boolean allowMissing) throws Exception {
        boolean allowedLogRead = "GET".equals(method) &&
                (address.equals(REPO + "/commits?sha=main&per_page=10")
                 || address.matches(java.util.regex.Pattern.quote(REPO) + "/commits/[0-9a-f]{40}")
                 || address.matches(java.util.regex.Pattern.quote(REPO) + "/git/commits/[0-9a-f]{40}")
                 || address.matches(java.util.regex.Pattern.quote(REPO) + "/git/trees/[0-9a-f]{40}\\?recursive=1"));
        if (!address.equals(REPO) && !address.startsWith(REPO + "/contents/")
                && !allowedLogRead) {
            throw new SecurityException("Unexpected API host/path");
        }
        if (token == null || token.trim().isEmpty()) {
            throw new IllegalArgumentException("Missing GitHub token");
        }
        if (address.equals(REPO)) {
            if (!"GET".equals(method)) throw new SecurityException("Unexpected repository operation");
            return resolveRepository(token);
        }
        // Verify identity before every write (including after a concurrent rename).
        // Reads reuse the resolved address unless GitHub explicitly redirects it.
        if (selectedRepo == null || "PUT".equals(method)) resolveRepository(token);
        String suffix = address.substring(REPO.length());
        String target = selectedRepo;
        if (target == null) throw new IllegalStateException("Repository not resolved");
        try {
            return rawRequest(method, target + suffix, token, json, allowMissing);
        } catch (ApiStatusException e) {
            if (!redirect(e.status)) throw e;
            resolveRepository(token);
            String current = selectedRepo;
            if (current == null || current.equals(target)) throw e;
            return rawRequest(method, current + suffix, token, json, allowMissing);
        }
    }

    private String rawRequest(String method, String address, String token, String json,
                              boolean allowMissing) throws Exception {
        try {
            return rawAttempt(method,address,token,json,allowMissing,false);
        } catch (Exception e) {
            // A dropped HTTPS GET can be replayed once on a new connection.
            // Never retry a certificate failure or a request which can write.
            if (!"GET".equals(method) || json != null || Thread.currentThread().isInterrupted()
                    || tlsFailure(e) != TlsFailure.INTERRUPTED) throw e;
            return rawAttempt(method,address,token,null,allowMissing,true);
        }
    }

    private String rawAttempt(String method, String address, String token, String json,
                              boolean allowMissing, boolean fresh) throws Exception {
        if(testTransport!=null)return testTransport.request(method,address,token,json,allowMissing);
        HttpsURLConnection connection = (HttpsURLConnection) new URL(address).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod(method);
            if (fresh) connection.setRequestProperty("Connection", "close");
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(20000);
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("Accept", "application/vnd.github+json");
            connection.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
            if (json != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                byte[] payload = json.getBytes(StandardCharsets.UTF_8);
                try (OutputStream stream = connection.getOutputStream()) {
                    stream.write(payload);
                }
            }
            int status = connection.getResponseCode();
            if (status == 204) return ""; // repository_dispatch success has no body
            InputStream stream = status >= 200 && status < 300
                    ? connection.getInputStream() : connection.getErrorStream();
            String response = stream == null ? "" : slurp(stream);
            if (status == 404 && allowMissing) return null;
            if (status < 200 || status >= 300) {
                // Never echo API response or bearer token into the WebView.
                String label = status == 401 ? "HTTP 401：令牌无效、被撤销或已过期"
                        : status == 403 ? ("0".equals(connection.getHeaderField("X-RateLimit-Remaining"))
                            ? "HTTP 403：GitHub API 请求额度耗尽，请稍后再同步"
                            : connection.getHeaderField("Retry-After")!=null
                                ? "HTTP 403：GitHub 暂时限流，请停止重复同步并稍后再试"
                                : "HTTP 403：私有仓库访问被拒绝，可能是 PAT 权限或 GitHub 限流")
                        : status == 404 ? "HTTP 404：私有仓库/资源对当前令牌不可见"
                        : status == 409 ? "GitHub 写入冲突"
                        : status == 422 ? "事件已存在或请求不符合 GitHub 规则"
                        : "GitHub HTTP " + status;
                throw new ApiStatusException(status, label);
            }
            return response;
        } finally {
            connection.disconnect();
        }
    }

    private static String slurp(InputStream stream) throws Exception {
        try (InputStream in = stream; ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int n;
            while ((n = in.read(buffer)) != -1) {
                if (bytes.size() + n > LIMIT) throw new IllegalStateException("GitHub response too large");
                bytes.write(buffer, 0, n);
            }
            return bytes.toString(StandardCharsets.UTF_8.name());
        }
    }
}
