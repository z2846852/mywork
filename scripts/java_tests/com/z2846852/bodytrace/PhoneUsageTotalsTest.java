package com.z2846852.bodytrace;

final class PhoneUsageTotalsTest {
    public static void main(String[] args){
        PhoneUsageTotals t=new PhoneUsageTotals(100,300,170);
        t.accept(50,15,null);
        t.accept(60,1,"video");
        t.accept(140,1,"notes");
        t.accept(155,2,"video"); // stale pause doesn't clear current app
        t.accept(180,17,null);
        t.accept(200,16,null);
        t.accept(220,26,null);
        t.accept(250,27,null);
        t.accept(310,15,null);
        if(t.screen!=100||t.lateScreen!=30||t.apps.size()!=2||t.apps.get("video")!=40||
            t.apps.get("notes")!=40||t.lateApps.get("notes")!=10)
            throw new AssertionError("split/lock coverage");
        PhoneUsageTotals empty=new PhoneUsageTotals(100,300,170);
        empty.accept(310,15,null);
        if(empty.first!=-1||empty.screen!=0)throw new AssertionError("missing day");
        System.out.println("PhoneUsageTotalsTest passed");
    }
}
