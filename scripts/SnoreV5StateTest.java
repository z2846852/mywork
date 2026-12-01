package com.z2846852.bodytrace;

import java.util.*;

/** Deterministic lifecycle simulation. No Android, sound, or hardware. */
public final class SnoreV5StateTest {
    private static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}

    static final class Night {
        final FeedbackPolicy.SustainedSnoreGate gate=new FeedbackPolicy.SustainedSnoreGate();
        final FeedbackPolicy.ResponseObservation observation=new FeedbackPolicy.ResponseObservation();
        final FeedbackPolicy.DirectGainState gain=new FeedbackPolicy.DirectGainState();
        final List<Integer> played=new ArrayList<>();
        final List<String> results=new ArrayList<>();
        final List<Long> plans=new ArrayList<>();
        long second=-1,previousCue=0,readyMs,epoch=1;
        boolean armed=true,pending,outputBusy;
        int cap=0,repeat=15;
        String trial;
        Night(int initial,int ceiling){gain.ensure(epoch,true,"fixture",initial,ceiling);}
        void tick(boolean valid,boolean positive){
            second++;
            long now=(second+1)*1000L;
            if(!armed){gate.reset();return;}
            valid=valid&&!outputBusy;
            gate.update(second,valid,positive);
            if(gain.observeQuiet(second,valid,positive))gate.reset();
            if(pending&&!outputBusy){
                String result=observation.accept(second,valid,positive,now,readyMs);
                if(result!=null){
                    if("incomplete".equals(result))gate.reset();
                    results.add(result);pending=false;
                    gain.outcome(epoch,trial,result,"stopped".equals(result)?observation.quiet():observation.samples(),
                            "stopped".equals(result)?0:observation.hits());
                }
            }
            if(FeedbackPolicy.canPlanV5(armed,true,valid,pending,gate.ready(),gain.ready(),
                    FeedbackPolicy.directNightAllowed(plans.size(),cap),
                    FeedbackPolicy.repeatCooling(previousCue,now,repeat),outputBusy)){
                previousCue=now;plans.add(second);trial="trial-"+plans.size();gate.reset();observation.reset();
                pending=true;outputBusy=true;
            }
        }
        void ticks(int n,boolean valid,boolean positive){for(int i=0;i<n;i++)tick(valid,positive);}
        void start(){check(outputBusy,"must plan before output");played.add(gain.next());gain.started(epoch,trial,gain.next());}
        void complete(boolean success){
            check(outputBusy,"must have a pending output");outputBusy=false;
            gain.completed(epoch,trial,success);
            if(!success){pending=false;results.add("incomplete");gate.reset();}
            else readyMs=(second+1)*1000L+1500L;
        }
        void cue(){start();complete(true);}
    }
    public static void main(String[] args){
        Night a=new Night(30,100);
        a.ticks(14,true,true);check(a.plans.isEmpty(),"14 seconds is insufficient");
        a.tick(true,true);check(a.plans.equals(List.of(14L)),"first plan at 15s");
        a.cue();a.ticks(31,true,true);
        check(a.results.equals(List.of("continued"))&&a.gain.next()==40,"persistent post-cue evidence increases exactly one step");
        check(a.plans.size()==1,"cooldown remains active");
        a.ticks(29,true,true);check(a.plans.equals(List.of(14L,74L)),"60s cooldown boundary");
        a.cue();a.ticks(61,true,false);
        check(a.results.equals(List.of("continued","stopped"))&&a.gain.next()==40&&a.gain.ready(),"quiet retains last actual gain");
        a.ticks(15,true,true);check(a.plans.size()==3,"new bout after quiet");a.cue();
        check(a.played.equals(List.of(30,40,40)),"retained gain used");

        Night b=new Night(30,100);
        b.ticks(15,true,true);b.cue();b.ticks(8,true,true);b.tick(false,false);
        check(b.results.equals(List.of("incomplete"))&&b.gain.next()==30&&b.gain.ready(),"lost data never raises gain");
        b.ticks(50,true,true);check(b.plans.size()==1,"gap does not bypass cooldown");
        b.tick(true,true);check(b.plans.equals(List.of(14L,74L)),"fresh evidence retries despite continuing snore");
        b.cue();check(b.played.equals(List.of(30,30)),"retry is same gain");
        b.ticks(61,true,false);check(b.gain.ready(),"quiet retains gain");

        Night c=new Night(30,40);
        c.ticks(15,true,true);c.cue();c.ticks(60,true,true);c.cue();c.ticks(60,true,true);c.cue();
        check(c.played.equals(List.of(30,40,40)),"upper bound stops escalation, not fresh same-gain cues");
        c.ticks(61,true,false);check(c.gain.ready()&&c.gain.next()==40,"quiet re-arms even at cap");

        Night d=new Night(30,100);
        d.ticks(15,true,true);d.start();d.gain.adjust(d.epoch,d.trial,"gain_too_strong");d.complete(true);
        d.ticks(120,true,true);check(d.plans.size()==1&&d.gain.next()==20,"explicit objection overrides continuation");

        Night e=new Night(30,100);
        e.ticks(15,true,true);e.start();e.complete(false);e.ticks(59,true,true);
        check(e.plans.size()==1&&e.gain.next()==30&&e.gain.ready(),"output failure does not imply a response");
        e.tick(true,true);e.cue();check(e.played.equals(List.of(30,30)),"failed output retries only after fresh evidence and cooldown");
        e.ticks(61,true,false);check(e.gain.ready(),"rearm after failure");

        Night f=new Night(30,100);
        f.cap=1;f.ticks(15,true,true);f.cue();f.ticks(61,true,false);f.ticks(100,true,true);
        check(f.plans.size()==1,"explicit night limit honored");
        Night g=new Night(30,100);
        for(int i=0;i<12;i++){g.ticks(15,true,true);g.cue();g.ticks(61,true,false);}
        check(g.plans.size()==12&&g.played.stream().allMatch(x->x==30),"unlimited default has no hidden eight-cue limit");

        Night weak=new Night(30,50);weak.ticks(15,true,true);weak.start();
        weak.gain.adjust(weak.epoch,weak.trial,"gain_too_weak");weak.complete(true);weak.ticks(60,true,true);weak.cue();
        check(weak.played.equals(List.of(30,40)),"too-weak action applies exactly one step");
        weak.ticks(60,true,true);weak.cue();check(weak.played.equals(List.of(30,40,50)),"later recurrence still escalates within cap");
        FeedbackPolicy.ResponseObservation obs=new FeedbackPolicy.ResponseObservation();
        check(obs.accept(0,true,true,1499,1500)==null&&obs.samples()==0,"washout is not observed");
        check("incomplete".equals(obs.accept(1,false,false,181501,1500)),"observation timeout");
        Night longNight=new Night(30,50);
        for(int t=0;t<43200;t++){
            boolean valid=t%997!=0;
            boolean positive=t%240<150;
            longNight.tick(valid,positive);
            if(longNight.outputBusy){longNight.start();longNight.complete(t%11!=0);}
        }
        check(longNight.plans.size()>12,"12-hour virtual night continues beyond initial bouts");
        for(int i=1;i<longNight.plans.size();i++)check(longNight.plans.get(i)-longNight.plans.get(i-1)>=60,"cooldown holds throughout 12-hour simulation");
        check(longNight.played.stream().allMatch(v->v>=1&&v<=50),"all simulated output stays inside user cap");
        System.out.println("V5 lifecycle regression passed (including 43,200 virtual seconds)");
    }
}
