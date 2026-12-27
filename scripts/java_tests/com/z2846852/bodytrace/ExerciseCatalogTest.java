package com.z2846852.bodytrace;

import org.json.JSONArray;
import org.json.JSONObject;

/** Synthetic editor and restore inputs; only canonical public catalog fields survive validation. */
public final class ExerciseCatalogTest {
    private static void require(boolean ok) { if(!ok) throw new AssertionError("catalog mismatch"); }
    private static void reject(JSONObject invalid) throws Exception {
        try {ExerciseCatalog.validate(invalid.toString());} catch(IllegalArgumentException expected){return;}
        throw new AssertionError("accepted invalid catalog");
    }
    private static JSONObject row(String id,String label,String region)throws Exception{
        return new JSONObject().put("id",id).put("label",label).put("region",region);
    }
    public static void main(String[] args) throws Exception {
        JSONObject a=row("custom_example1"," arm curl ","其他").put("obsolete",true);
        JSONObject input=new JSONObject().put("schema_version",1).put("sort_mode","region")
            .put("custom",new JSONArray().put(a))
            .put("hidden",new JSONArray().put("leg_press").put("leg_press"))
            .put("overrides",new JSONArray().put(row("leg_press","Example","腿")));
        JSONObject out=ExerciseCatalog.validate(input.toString());
        JSONObject c=out.getJSONArray("custom").getJSONObject(0);
        require(c.getString("label").equals("arm curl") && c.getString("region").equals("肩"));
        require(!c.has("obsolete") && out.getJSONArray("hidden").length()==1);
        require(out.getJSONArray("overrides").getJSONObject(0).getString("region").equals("腿"));
        require(ExerciseCatalog.migrateExerciseRegion("arm curl","背").equals("背"));
        require(ExerciseCatalog.validate(out.toString()).similar(out));
        require(ExerciseCatalog.validate("{}").getString("sort_mode").equals("recent"));
        reject(new JSONObject().put("custom",new JSONArray().put(a).put(a)));
        reject(new JSONObject().put("custom",new JSONArray().put(row("leg_press","Example","腿"))));
        reject(new JSONObject().put("overrides",new JSONArray().put(a)));
        reject(new JSONObject().put("schema_version",2));
        reject(new JSONObject().put("sort_mode","unsupported"));
        System.out.println("PASS catalog round trip, editor, region, duplicate and invalid input contracts");
    }
}
