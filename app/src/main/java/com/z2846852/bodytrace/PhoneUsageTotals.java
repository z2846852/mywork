package com.z2846852.bodytrace;

import java.util.Map;
import java.util.TreeMap;

/** Observed screen and primary foreground intervals; never fills gaps with guesses. */
final class PhoneUsageTotals {
    static final int ENTER=1, LEAVE=2, SCREEN_ON=15, SCREEN_OFF=16, UNLOCK=18, LOCK=17,
        START=27, STOP=26;
    final Map<String,Long> apps=new TreeMap<>(), lateApps=new TreeMap<>();
    final long start, end, lateStart;
    long screen, lateScreen, first=-1, last=-1;
    private long previous=-1;
    private boolean interactive, locked;
    private String app;
    PhoneUsageTotals(long start,long end,long lateStart){this.start=start;this.end=end;this.lateStart=lateStart;}
    boolean awaitsBoundary(long now,long maxWaitMs){
        return interactive && previous>=0 && previous<end && now<end+maxWaitMs;
    }
    boolean hasUnclosedBoundary(){return interactive && previous>=0 && previous<end;}
    void accept(long ts,int type,String pkg){
        if(previous>ts)return;
        if(ts>=start&&ts<end){if(first<0)first=ts;last=ts;}
        if(previous>=0){
            long from=Math.max(start,previous);
            long to=Math.min(end,ts);
            long duration=Math.max(0,to-from);
            long late=Math.max(0,to-Math.max(lateStart,from));
            if(interactive&&duration>0){
                screen+=duration;lateScreen+=late;
                if(!locked&&app!=null){
                    apps.merge(app,duration,Long::sum);
                    if(late>0)lateApps.merge(app,late,Long::sum);
                }
            }
        }
        previous=ts;
        switch(type){
            case SCREEN_ON:interactive=true;break;
            case SCREEN_OFF:interactive=false;break;
            case LOCK:locked=true;app=null;break;
            case UNLOCK:locked=false;break;
            case ENTER:
                // A resumed app is usable evidence of an interactive screen if the
                // initial screen event was pruned, except while explicitly locked.
                if(pkg!=null&&!pkg.isEmpty()){app=pkg;if(!locked)interactive=true;}
                break;
            case LEAVE:if(app!=null&&app.equals(pkg))app=null;break;
            case START:case STOP:interactive=false;locked=false;app=null;break;
            default:break;
        }
    }
}
