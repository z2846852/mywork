package com.z2846852.bodytrace;

import org.json.JSONArray;
import org.json.JSONObject;

/** BodyTrace exercise catalog wire contract, shared by the editor and remote restore. */
final class ExerciseCatalog {
    private ExerciseCatalog() {}

    private static boolean majorExerciseRegion(String region) {
        return "胸".equals(region)||"肩".equals(region)||"背".equals(region)||"腿".equals(region);
    }
    static String migrateExerciseRegion(String label,String region) {
        if (!majorExerciseRegion(region) && java.util.regex.Pattern.compile(
                "肱二|二头肌|二頭肌|biceps?|arm curl", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(label).find()) return "肩";
        return region;
    }
    static JSONObject validate(String request) throws Exception {
        JSONObject input = new JSONObject(request);
        if (input.optInt("schema_version", 1) != 1) {
            throw new IllegalArgumentException("动作库 JSON 版本不兼容");
        }
        String mode = input.optString("sort_mode", "recent");
        if (!"recent".equals(mode) && !"region".equals(mode)) {
            throw new IllegalArgumentException("动作排序方式不合法");
        }
        JSONArray custom = input.optJSONArray("custom");
        if (custom == null) custom = new JSONArray();
        if (custom.length() > 64) throw new IllegalArgumentException("自定义动作最多64项");
        JSONArray hidden = input.optJSONArray("hidden");
        if (hidden == null) hidden = new JSONArray();
        if (hidden.length() > 128) throw new IllegalArgumentException("隐藏动作数量超出限制");

        JSONArray sanitizedCustom = new JSONArray();
        java.util.HashSet<String> ids = new java.util.HashSet<>();
        for (int i=0; i<custom.length(); ++i) {
            JSONObject item = custom.getJSONObject(i);
            String id = item.optString("id");
            String label = item.optString("label").trim();
            String region = item.optString("region").trim();
            if (!id.matches("custom_[a-z0-9]{8,32}") || !ids.add(id) ||
                    label.isEmpty() || label.length()>60 ||
                    label.matches("(?s).*?[\\p{Cntrl}].*") ||
                    !("胸".equals(region)||"肩".equals(region)||"背".equals(region)||
                      "腿".equals(region)||"手臂".equals(region)||
                      "核心".equals(region)||"其他".equals(region))) {
                throw new IllegalArgumentException("自定义动作 ID、名称或部位不合法");
            }
            JSONObject entry = new JSONObject();
            entry.put("id", id);entry.put("label",label);entry.put("region",migrateExerciseRegion(label,region));
            sanitizedCustom.put(entry);
        }
        java.util.HashSet<String> hideIds = new java.util.HashSet<>();
        JSONArray sanitizedHidden = new JSONArray();
        for (int i=0; i<hidden.length(); ++i) {
            String id = hidden.getString(i);
            if (!id.matches("[a-z][a-z0-9_]{1,50}")) {
                throw new IllegalArgumentException("隐藏动作标识不合法");
            }
            if (hideIds.add(id)) sanitizedHidden.put(id);
        }
        JSONObject result = new JSONObject();
        result.put("schema_version", 1);
        result.put("sort_mode", mode);
        result.put("custom",sanitizedCustom);
        result.put("hidden",sanitizedHidden);
        JSONArray overrides = input.optJSONArray("overrides");
        JSONArray cleanOverrides = new JSONArray();
        java.util.HashSet<String> overrideIds = new java.util.HashSet<>();
        if (overrides != null) {
            if (overrides.length()>64) throw new IllegalArgumentException("动作修改数量超出限制");
            for (int i=0;i<overrides.length();i++) {
                JSONObject item=overrides.getJSONObject(i);
                String id=item.optString("id"),label=item.optString("label").trim(),region=item.optString("region");
                if (!id.matches("[a-z][a-z0-9_]{1,50}")||id.startsWith("custom_")||!overrideIds.add(id)||
                        label.isEmpty()||label.length()>60||label.matches("(?s).*?[\\p{Cntrl}].*")||
                        !majorExerciseRegion(region)) throw new IllegalArgumentException("动作修改名称或部位不合法");
                cleanOverrides.put(new JSONObject().put("id",id).put("label",label).put("region",region));
            }
        }
        result.put("overrides",cleanOverrides);
        return result;
    }
}
