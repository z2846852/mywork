package com.z2846852.bodytrace;

/** Preserve receipts across optional archive additions. Only real input changes
 * invalidate old receipts; v0.2.455 accidentally appended a missing-file stamp. */
final class SleepArchiveRevision {
    private static final String ABSENT="0:0";
    private SleepArchiveRevision(){}
    static String current(String meta,String envelope,String events,String live,double threshold){
        String prefix="archive-v2/"+meta+"/"+envelope+"/"+events+"/";
        return prefix+(ABSENT.equals(live)?"":live+"/")+threshold;
    }
    static boolean matches(String receipt,String meta,String envelope,String events,String live,double threshold){
        if(current(meta,envelope,events,live,threshold).equals(receipt))return true;
        // A v455 receipt may have been successfully saved with the extra absent
        // segment. Accept only this exact equivalent, never a changed input.
        return ABSENT.equals(live)&&("archive-v2/"+meta+"/"+envelope+"/"+events+"/"+ABSENT+"/"+threshold).equals(receipt);
    }
}
