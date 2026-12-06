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
        long minute=60_000, cut=24*60*minute, noon=12*60*minute;
        PhoneUsageTotals prior=new PhoneUsageTotals(0,cut,cut-5*60*minute);
        prior.accept(cut-2*minute,PhoneUsageTotals.ENTER,"video");
        if(!prior.awaitsBoundary(cut+minute,6*60*minute)||prior.screen!=0)
            throw new AssertionError("05:01 scan must not seal or invent the open interval");
        if(prior.awaitsBoundary(cut+6*60*minute,6*60*minute)||!prior.hasUnclosedBoundary())
            throw new AssertionError("missing close must expire without hidden estimates");
        prior.accept(cut+4*minute,PhoneUsageTotals.LEAVE,"video");
        prior.accept(cut+4*minute,PhoneUsageTotals.SCREEN_OFF,null);
        if(prior.hasUnclosedBoundary()||prior.apps.get("video")!=2*minute||
            prior.lateApps.get("video")!=2*minute||prior.screen!=2*minute)
            throw new AssertionError("04:58 to 05:00 must be counted exactly once");
        PhoneUsageTotals next=new PhoneUsageTotals(cut,2*cut,2*cut-5*60*minute);
        next.accept(cut-2*minute,PhoneUsageTotals.ENTER,"video");
        next.accept(cut+4*minute,PhoneUsageTotals.SCREEN_OFF,null);
        if(next.apps.get("video")!=4*minute)throw new AssertionError("next day counts only its side");
        PhoneUsageTotals inactive=new PhoneUsageTotals(0,cut,noon);
        inactive.accept(cut-6*minute,PhoneUsageTotals.SCREEN_ON,null);
        inactive.accept(cut-3*minute,PhoneUsageTotals.SCREEN_OFF,null);
        if(inactive.hasUnclosedBoundary())throw new AssertionError("no wait with known screen off");
        System.out.println("PhoneUsageTotalsTest passed");
    }
}
