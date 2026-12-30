package com.z2846852.bodytrace;
public final class FeedbackPolicyTest {
    private static void check(boolean b,String msg){if(!b)throw new AssertionError(msg);}
    public static void main(String[] args){
        check(FeedbackPolicy.directNightAllowed(904,0)&&!FeedbackPolicy.directNightAllowed(8,8),"direct total cap optional; explicit cap retained");
        check(FeedbackPolicy.directNightLimit(0,8)==0&&FeedbackPolicy.directNightLimit(0,12)==0&&FeedbackPolicy.directNightLimit(4,8)==8&&FeedbackPolicy.directNightLimit(0,20)==0&&FeedbackPolicy.directNightLimit(4,20)==20,"legacy default migration; explicit new cap retained");
        check(FeedbackPolicy.mediaVolumePercent(0,15)==0&&FeedbackPolicy.mediaVolumePercent(7,15)==46&&FeedbackPolicy.mediaVolumePercent(14,15)==93&&FeedbackPolicy.mediaVolumePercent(15,15)==100&&FeedbackPolicy.mediaVolumePercent(-1,15)==-1&&FeedbackPolicy.mediaVolumePercent(1,0)==-1&&FeedbackPolicy.mediaVolumePercent(16,15)==-1,"media stream percent and unknown states");
        check(FeedbackPolicy.directSoundCap(100,100)==100&&FeedbackPolicy.directSoundCap(100,35)==35&&FeedbackPolicy.directSoundCap(40,0)==0,"single volume cap honors manual rejection");
        FeedbackPolicy.DirectGainState replay=new FeedbackPolicy.DirectGainState();replay.ensure(99,true,"night",30,100);
        for(int bout=0;bout<12;bout++){String id="bout"+bout;int gain=replay.next();replay.started(99,id,gain);replay.completed(99,id,true);replay.outcome(99,id,"stopped",60,0);check(replay.ready()&&replay.next()==30&&FeedbackPolicy.directNightAllowed(bout+1,0),"night continues after eight successful bouts");}
        check(FeedbackPolicy.lowerLimit(100,50)==49,"reject 50 excludes 50+");
        check(FeedbackPolicy.lowerLimit(40,50)==40,"rejection cannot relax constraints");
        check(FeedbackPolicy.lowerLimit(100,1)==0,"zero channel limit");
        check(FeedbackPolicy.cap(80,70,49)==49,"learned cap");
        check(FeedbackPolicy.cap(80,0,49)==0,"disabled channel");
        check(!FeedbackPolicy.canStart(false,false,0,12,60000,0,60000,0),"no channel");
        check(!FeedbackPolicy.canStart(true,true,12,12,60000,0,60000,0),"session cap");
        check(!FeedbackPolicy.canStart(true,false,0,12,59999,0,60000,0),"cooldown");
        check(!FeedbackPolicy.canStart(true,false,0,12,60000,0,1000,60000),"sleep protection");
        check(FeedbackPolicy.canStart(false,true,0,12,60000,0,60000,0),"vibration only");
        check(FeedbackPolicy.coarse(40,0)==13&&FeedbackPolicy.coarse(40,2)==40,"coarse sweep");
        check(!FeedbackPolicy.reduced(29,0)&&!FeedbackPolicy.reduced(30,4)&&FeedbackPolicy.reduced(30,3),"observation validity");
        check(FeedbackPolicy.coarseRange(10,40,0)==10&&FeedbackPolicy.coarseRange(10,40,1)==25&&FeedbackPolicy.coarseRange(10,40,2)==40,"range sweep");
        check(FeedbackPolicy.coarseRange(30,20,1)==20&&FeedbackPolicy.coarseRange(1,0,1)==0,"range after exclusion");
        check(!FeedbackPolicy.nightBudget(12,12,0,60000)&&!FeedbackPolicy.nightBudget(1,12,1000,60999)&&FeedbackPolicy.nightBudget(1,12,1000,61000),"persistent night budget");
        check(FeedbackPolicy.rank(3,4,0)>FeedbackPolicy.rank(1,4,0),"rank by evidence");
        check(!FeedbackPolicy.rhythmFits("triplet",1800,5000),"three full clips exceed limit");
        check(FeedbackPolicy.rhythmFits("single",1800,2000),"single fits independently");
        check(!FeedbackPolicy.rhythmFits("single",1800,1000),"too-long clip excluded");
        check(!FeedbackPolicy.rhythmFits("triplet",0,170)&&FeedbackPolicy.rhythmFits("triplet",0,180),"pulse minimum");
        int[][] ladder=FeedbackPolicy.vibrationLadder(40,100,1500);
        check(ladder.length==7&&ladder[0][0]==40&&ladder[0][1]==500&&ladder[6][0]==100&&ladder[6][1]==1500,"bounded threshold ladder");
        for(int i=1;i<ladder.length;i++)check((ladder[i][0]==ladder[i-1][0])!=(ladder[i][1]==ladder[i-1][1]),"one coordinate per level");
        check(FeedbackPolicy.nextVibrationLevel(3,7,"stopped")==2&&FeedbackPolicy.nextVibrationLevel(2,7,"continued")==3,"down after response up after persistence");
        check(FeedbackPolicy.nextVibrationLevel(0,7,"stopped")==0&&FeedbackPolicy.nextVibrationLevel(6,7,"continued")==6&&FeedbackPolicy.nextVibrationLevel(2,7,"incomplete")==2,"bounds and invalid observations");
        check(FeedbackPolicy.vibrationLadder(40,20,350)[0][0]==20&&FeedbackPolicy.vibrationLadder(40,20,350)[0][1]==350,"learned caps");
        check(FeedbackPolicy.vibrationLadder(1,0,500).length==0&&FeedbackPolicy.vibrationLadder(1,100,90).length==0,"excluded channel");
        check(!FeedbackPolicy.thresholdBaseline(9,9)&&!FeedbackPolicy.thresholdBaseline(10,2)&&FeedbackPolicy.thresholdBaseline(10,3),"baseline validity");
        check(!FeedbackPolicy.thresholdBudget(8,40,0,500000,500000)&&!FeedbackPolicy.thresholdBudget(1,8,1000,300999,500000)&&!FeedbackPolicy.thresholdBudget(1,8,0,500000,299999)&&FeedbackPolicy.thresholdBudget(1,8,1000,301000,300000),"night budget and cooldown");
        check(FeedbackPolicy.reportLink("session","session",120000)&&!FeedbackPolicy.reportLink("session","session",120001)&&!FeedbackPolicy.reportLink("session","other",100)&&!FeedbackPolicy.reportLink("","",0),"self-report temporal/session link");
        FeedbackPolicy.SnoreTrigger gate=new FeedbackPolicy.SnoreTrigger();
        long tick=0;
        for(int i=0;i<20;i++)gate.sample(tick++,-75,false);
        for(int i=0;i<60;i++)gate.sample(tick++,-25,true);
        check(gate.peaks()==1&&gate.count()==1&&!gate.ready(3),"continuous loud sound is one");
        for(int i=0;i<1200;i++)gate.sample(tick++,-75,false);
        for(int i=0;i<10;i++)gate.sample(tick++,-25,true);
        check(gate.count()==2&&!gate.ready(3),"second sound after a minute");
        for(int i=0;i<1200;i++)gate.sample(tick++,-75,false);
        for(int i=0;i<10;i++)gate.sample(tick++,-25,true);
        check(gate.count()==3&&gate.ready(3)&&!gate.ready(4),"third sound after two minutes");
        gate.consume();for(int i=0;i<10;i++)gate.sample(tick++,-25,true);
        check(gate.count()==0&&!gate.ready(3),"consumed pulse not counted twice");
        for(int i=0;i<5;i++)gate.sample(tick++,-75,false);
        for(int i=0;i<10;i++)gate.sample(tick++,-25,false);
        check(gate.peaks()==1&&gate.count()==0,"non-snore peak separate from confirmed count");
        gate.reset();tick=0;
        for(int i=0;i<10;i++)gate.sample(tick++,-75,false);
        for(int k=0;k<3;k++){
            for(int i=0;i<5;i++)gate.sample(tick++,-25,true);
            for(int i=0;i<5;i++)gate.sample(tick++,-75,false);
        }
        check(gate.count()==3&&gate.ready(3),"three sub-second pulses within two seconds");
        gate.interrupt(tick+10);tick+=11;
        for(int i=0;i<10;i++)gate.sample(tick++,-25,true);
        check(gate.count()==3,"missing data cannot create a new peak");
        for(int i=0;i<6100;i++)gate.sample(tick++,-75,false);
        check(gate.count()==0&&!gate.ready(3),"five minute expiry");
        gate.reset();for(int i=0;i<10;i++)gate.sample(i,-75,false);
        for(int i=10;i<12;i++)gate.sample(i,-25,true);
        gate.sample(12,-75,false);check(gate.count()==0,"short click rejected");
        short[] pcm=new short[16000];
        for(int i=0;i<pcm.length;i++)if((i>=800&&i<4000)||(i>=7200&&i<10400)||(i>=12800&&i<16000))pcm[i]=(short)(Math.sin(i*.2)*12000);
        gate.reset();gate.updatePcm(0,true,pcm,16000,true);check(gate.count()==3&&gate.ready(3),"three RMS pulses in one classifier window");
        // Real room valleys do not fall to -65dBFS. Reproduce the old
        // one-and-done latch with a -39dBFS background and repeated loud peaks.
        gate.reset();tick=0;
        for(int i=0;i<20;i++)gate.sample(tick++,-39,false);
        for(int k=0;k<8;k++){
            for(int i=0;i<12;i++)gate.sample(tick++,-20,true);
            for(int i=0;i<10;i++)gate.sample(tick++,-39,false);
            check(gate.peaks()==k+1&&gate.count()==k+1,"noisy room pulse "+k);
        }
        check(gate.ready(4),"noisy room triggers on fourth or later");
        gate.reset();tick=0;
        for(int i=0;i<20;i++)gate.sample(tick++,-55,false);
        for(int k=0;k<5;k++){
            for(int i=0;i<10;i++)gate.sample(tick++,-24,true);
            for(int i=0;i<10;i++)gate.sample(tick++,-34,false);
        }
        check(gate.count()==5,"relative valleys above initial noise floor");
        gate.reset();tick=0;
        for(int i=0;i<20;i++)gate.sample(tick++,-40,false);
        for(int i=0;i<200;i++)gate.sample(tick++,-20+(i%2==0?0:1),true);
        check(gate.peaks()==1&&gate.count()==1,"sustained sound cannot retrigger");
        gate.reset();tick=0;
        for(int i=0;i<20;i++)gate.sample(tick++,-40,false);
        for(int k=0;k<4;k++){
            for(int i=0;i<12;i++)gate.sample(tick++,-20,k%2==0);
            for(int i=0;i<10;i++)gate.sample(tick++,-40,false);
        }
        check(gate.peaks()==4&&gate.count()==2&&!gate.ready(4),"AI and raw envelope stay distinct");
        for(int i=0;i<13;i++)check(FeedbackPolicy.directGain(i,true)==10*(1+Math.min(i,9)),"10 percent steps");
        check(FeedbackPolicy.directGain(0,false)==100&&FeedbackPolicy.scaleGain(80,10)==8,"relative cap");
        FeedbackPolicy.DirectGainState gains=new FeedbackPolicy.DirectGainState();
        gains.ensure(10,true);
        check(gains.next()==10&&gains.ready(),"initial gain");
        for(int i=0;i<120;i++)check(!gains.observeQuiet(i,true,false),"idle quiet never resets trigger");

        gains.started(10,"a",10);gains.completed(10,"a",true);
        check(gains.next()==10&&!gains.ready(),"playback is not an outcome");
        gains.outcome(10,"a","continued",30,20);
        check(gains.next()==20&&gains.ready()&&gains.followup(),"persistent recurrence advances one stage");
        gains.started(10,"b",20);gains.completed(10,"b",true);
        gains.outcome(10,"b","stopped",60,0);
        check(gains.next()==20&&gains.ready()&&!gains.followup(),"quiet keeps last played gain");
        gains.started(10,"c",20);gains.completed(10,"c",true);
        gains.outcome(10,"c","incomplete",8,4);
        check(gains.next()==20&&gains.ready()&&!gains.followup(),"missing observations permit same-gain retry, not escalation");
        for(int i=0;i<59;i++)check(!gains.observeQuiet(i,true,false),"requires 60 contiguous quiet seconds");
        gains.observeQuiet(59,false,false);
        for(int i=60;i<119;i++)check(!gains.observeQuiet(i,true,false),"gap resets quiet counter");
        check(gains.observeQuiet(119,true,false),"60 valid quiet seconds ends bout");
        check(gains.ready()&&gains.next()==20&&!gains.followup(),"quiet re-arms at retained gain");
        for(int i=120;i<180;i++)check(!gains.observeQuiet(i,true,false),"rearmed idle never repeatedly resets");
        gains.started(10,"d",20);gains.completed(10,"d",true);
        check(gains.report(10,"d",true)==10&&!gains.ready(),"explicit objection pauses bout");
        gains.outcome(10,"d","continued",30,5);
        check(!gains.ready(),"outcome cannot override rejection");
        gains.ensure(11,true);
        for(int level=10;level<=100;level+=10){
            String id="level"+level;gains.started(11,id,level);gains.completed(11,id,true);
            gains.outcome(11,id,"continued",30,20);
        }
        check(gains.ready()&&gains.next()==100&&gains.repeats()==2,"fresh recurrence at maximum schedules two complete copies");
        gains.started(11,"two",100,2);gains.completed(11,"two",true);
        check(!gains.ready()&&gains.repeats()==2,"completion alone never escalates");
        gains.outcome(11,"two","continued",30,20);check(gains.repeats()==3,"fresh recurrence schedules three copies");
        gains.started(11,"three",100,3);gains.completed(11,"three",false);check(gains.repeats()==3,"failed cue does not escalate");
        for(int n=3;n<=10;n++){String id="repeat"+n;gains.started(11,id,100,n);gains.completed(11,id,true);gains.outcome(11,id,"continued",30,20);check(gains.repeats()==Math.min(10,n+1),"bounded repeat ladder");}
        gains.started(11,"quiet",100,10);gains.completed(11,"quiet",true);gains.outcome(11,"quiet","stopped",60,0);check(gains.repeats()==1&&gains.next()==100,"quiet resets repeats");
        check(gains.report(11,"stale",false)==-1,"stale trial rejected");
        gains.ensure(12,false);check(gains.next()==100,"explicit fixed option preserved");

        check(!FeedbackPolicy.confirmSnore(.03,.8,.01,.15),"ordinary breath rejected");
        check(!FeedbackPolicy.confirmSnore(.22,.8,.01,.15),"breathing-dominant ambiguous pulse rejected");
        check(!FeedbackPolicy.confirmSnore(.2,.1,.7,.15),"snort or speech dominant rejected");
        check(FeedbackPolicy.confirmSnore(.65,.7,.1,.15),"overlapping parent breathing label allowed");
        check(FeedbackPolicy.confirmSnore(.61,.67,.33,.15),"synthetic isolated snore above threshold with overlapping breathing label");
        check(!FeedbackPolicy.confirmSnore(Double.NaN,.67,.33,.15),"missing snore score must not trigger");
        check(!FeedbackPolicy.confirmSnore(.61,Double.NaN,.33,.15),"missing competing evidence must not trigger");
        check(!FeedbackPolicy.confirmSnore(.30,.65,.1,.15),"breathing-dominant low snore rejected");
        check(!FeedbackPolicy.confirmSnore(.58,.65,.7,.15),"competing non-snore dominates");
        check(FeedbackPolicy.contextSnore(.85,.92,.2,.15),"strong contextual snore despite parent label");
        check(!FeedbackPolicy.contextSnore(.04,.8,.01,.15),"ordinary breathing context rejected");
        check(FeedbackPolicy.confirmSnore(.8,.5,.1,.15),"snoring dominates breathing");
        check(!FeedbackPolicy.confirmSnore(.19,.01,.01,.01),"conservative minimum");
        // Two envelope peaks in one breath: only one may count even if AI
        // mistakenly accepts both. Each 350ms event gets independent PCM.
        short[] pair=new short[16000];
        for(int k=0;k<pair.length;k++)if((k>=800&&k<6400)||(k>=9600&&k<15200))pair[k]=(short)(Math.sin(k*.2)*12000);
        short[] silence=new short[16000];
        final int[] reviews={0};
        gate.reset();
        gate.updatePcm(0,true,pair,16000,true,(wave,len)->{reviews[0]++;return true;});
        gate.updatePcm(1,true,silence,16000,true,(wave,len)->{reviews[0]++;return true;});
        check(reviews[0]==2&&gate.peaks()==2&&gate.count()==1,"paired peaks merged by refractory");
        gate.reset();reviews[0]=0;
        gate.updatePcm(0,true,pair,16000,false,(wave,len)->{reviews[0]++;return true;});
        gate.updatePcm(1,true,silence,16000,false,(wave,len)->{reviews[0]++;return true;});
        check(reviews[0]==2&&gate.count()==0&&"context".equals(gate.reviewReason()),"context negative vetoes isolated false positives");
        gate.reset();
        for(int k=0;k<4;k++){
            gate.updatePcm(k*2,true,pair,16000,true,(wave,len)->true);
            gate.updatePcm(k*2+1,true,silence,16000,true,(wave,len)->true);
            check(gate.count()==k+1,"one accepted event per pair");
            check(gate.ready(4)==(k==3),"only fourth independent event triggers");
        }
        gate.consume();
        gate.updatePcm(8,true,pair,16000,true,(wave,len)->true);
        gate.updatePcm(9,true,silence,16000,true,(wave,len)->true);
        check(gate.count()==1,"new group after consumption");
        gate.reset();
        gate.updatePcm(0,true,pair,16000,true,(wave,len)->false);
        gate.updatePcm(1,true,silence,16000,true,(wave,len)->false);
        check(gate.count()==0,"isolated negative vetoes positive context");
        check(FeedbackPolicy.strongContextSnore(.969,.969,.1,.15),"strong context tolerates parent breathing label");
        check(!FeedbackPolicy.strongContextSnore(.60,.7,.05,.15),"moderate context cannot rescue");
        check(!FeedbackPolicy.strongContextSnore(.9,.9,.85,.15),"competing sound blocks rescue");
        gate.reset();
        for(int k=0;k<4;k++){
            gate.updatePcm(k*2,true,pair,16000,true,true,(wave,len)->false);
            gate.updatePcm(k*2+1,true,silence,16000,false,false,(wave,len)->false);
            check(gate.count()==k+1,"strong distant context rescues once per episode");
            check(gate.ready(4)==(k==3),"four rescued events trigger once");
        }
        gate.reset();
        for(int k=0;k<4;k++)gate.updatePcm(k,true,pair,16000,true,true,(wave,len)->false);
        check(gate.count()==1,"continuous strong context cannot repeatedly rescue");
        gate.reset();
        gate.updatePcm(0,true,silence,16000,true,true,(wave,len)->false);
        check(gate.count()==0,"strong context alone without pulse cannot count");
        gate.reset();
        gate.updatePcm(0,true,pair,16000,true,true,(wave,len)->true);
        check(gate.count()==1,"normal confirmation consumes contextual rescue");
        check("stopped".equals(FeedbackPolicy.observationResult(30,15,30,0)),"zero positive seconds");
        check("reduced".equals(FeedbackPolicy.observationResult(30,15,30,6)),"relative reduction");
        check("continued".equals(FeedbackPolicy.observationResult(30,15,30,9)),"not enough reduction");
        check("incomplete".equals(FeedbackPolicy.observationResult(9,9,30,0)),"invalid baseline");
        check("incomplete".equals(FeedbackPolicy.observationResult(30,15,29,0)),"invalid followup");
        gains.ensure(13,true,"profile",30,50);
        check(gains.next()==30,"profile starts from bounded seed");
        gains.started(13,"r",30);gains.outcome(13,"r","reduced",30,3);
        check(gains.next()==30,"reduced does not escalate");
        gains.started(13,"s",30);gains.outcome(13,"s","stopped",60,0);
        check(gains.next()==30&&!gains.followup(),"next bout retains played response");
        gains.started(13,"x",30);gains.adjust(13,"x","gain_too_strong");
        gains.outcome(13,"x","stopped",60,0);
        check(!gains.ready(),"quiet outcome cannot override explicit rejection");
        gains.ensure(14,true,"rejected",10,0);
        check(!gains.ready()&&gains.next()==0,"persisted exclusion blocks all output");
        gains.ensure(15,true,"minimum",1,1);
        gains.started(15,"min",1);
        check(gains.adjust(15,"min","gain_too_strong")==0&&!gains.ready(),"minimum rejection disables configuration");
        FeedbackPolicy.SustainedSnoreGate sustained=new FeedbackPolicy.SustainedSnoreGate();
        for(int i=0;i<60;i++){sustained.update(i,true,i==0||i==10||i==20||i==30);check(!sustained.ready(),"four isolated events never trigger");}
        sustained.reset();
        for(int i=0;i<14;i++){sustained.update(i,true,true);check(!sustained.ready(),"no trigger before 15 consecutive positives");}
        sustained.update(14,true,true);check(sustained.ready(),"continuous positive evidence");
        sustained.reset();
        for(int i=0;i<39;i++){sustained.update(i,true,i%2==0);if(i<38)check(!sustained.ready(),"intermittent threshold not reached");}
        check(sustained.ready()&&sustained.hits()==20,"rolling density triggers");
        sustained.update(40,false,false);check(!sustained.ready()&&sustained.quiet()==0,"invalid is not silence or evidence");
        for(int i=41;i<=99;i++)sustained.update(i,true,false);
        check(sustained.quiet()==59,"not quiet at 59");sustained.update(100,true,false);check(sustained.quiet()==60,"quiet at 60");
        sustained.update(102,true,false);check(sustained.quiet()==1,"missing block breaks quiet");
        FeedbackPolicy.SnoreLoudnessGate acoustic=new FeedbackPolicy.SnoreLoudnessGate();
        short[] background=new short[16000];java.util.Arrays.fill(background,(short)100);
        check(!acoustic.update(true,background,16000,false),"learn quiet background");
        check(!acoustic.update(true,background,16000,true),"quiet high AI score excluded");
        short[] pulse=new short[16000];java.util.Arrays.fill(pulse,(short)1000);
        check(acoustic.update(true,pulse,16000,true),"loud positive survives");
        check(!acoustic.update(false,pulse,16000,true),"feedback-contaminated window excluded");
        FeedbackPolicy.DirectGainState manual=new FeedbackPolicy.DirectGainState();
        manual.ensure(20,true,"v5",30,60);manual.started(20,"a",30);manual.completed(20,"a",true);
        manual.outcome(20,"a","continued",1,1);check(!manual.ready()&&manual.next()==30,"single positive cannot escalate");
        manual.ensure(21,true,"v5",30,60);manual.started(21,"b",30);manual.completed(21,"b",true);
        check(manual.adjust(21,"b","gain_hold")==30&&!manual.ready(),"acknowledgment pauses current bout");
        manual.outcome(21,"b","continued",30,20);check(!manual.ready()&&manual.next()==30,"no escalation after acknowledgment");
        manual.ensure(22,true,"v5",30,60);manual.started(22,"c",40);
        check(manual.adjust(22,"c","false_alarm")==30&&!manual.ready(),"false alarm restores prior seed");
        manual.ensure(23,true,"v5",30,50);manual.started(23,"weak",30);
        check(manual.adjust(23,"weak","gain_too_weak")==40&&!manual.ready(),"too weak selects next level but waits for observation");
        manual.completed(23,"weak",true);manual.outcome(23,"weak","continued",30,20);
        check(manual.ready()&&manual.next()==40,"explicit next gain is not double incremented");
        manual.started(23,"retry",40);manual.completed(23,"retry",false);
        check(manual.ready()&&manual.next()==40,"failed output retries without escalation");
        check(FeedbackPolicy.soundFramesComplete(16000,16000)&&!FeedbackPolicy.soundFramesComplete(15999,16000)&&!FeedbackPolicy.soundFramesComplete(0,0),"sound must consume all expected frames");
        check(FeedbackPolicy.requestedOutputComplete(true,false,true,false)&&FeedbackPolicy.requestedOutputComplete(false,true,false,true),"independent sound and vibration completion");
        check(!FeedbackPolicy.requestedOutputComplete(true,true,false,true)&&!FeedbackPolicy.requestedOutputComplete(true,true,true,false),"partial mixed cue must not escalate");
        check(FeedbackPolicy.requestedOutputComplete(true,true,true,true)&&!FeedbackPolicy.requestedOutputComplete(false,false,false,false),"all requested channels must complete");
        FeedbackPolicy.ReplayGate replay6=new FeedbackPolicy.ReplayGate(20,4,.6,6);
        replay6.update(0,true,.01,-60,-60);
        for(int i=1;i<=13;i++){
            boolean positive=i%4==1;
            replay6.update(i,true,positive?.8:.1,-60,positive?-40:-60);
            check(replay6.ready()==(i==13),"V6 four separate events in 20s, second "+i);
        }
        replay6.consume();
        check(!replay6.ready(),"V6 consume");
        replay6.update(14,true,.9,-60,-40);
        check(replay6.hits()==0,"V6 continuous event not counted twice");
        replay6.update(15,true,.2,-60,-30);
        replay6.update(16,true,.9,-60,-58);
        check(replay6.hits()==0,"V6 both AI and loudness required");
        replay6.update(17,false,.9,-60,-30);
        check(!replay6.ready(),"V6 missing input clears evidence");
        FeedbackPolicy.ResponseObservation response6=new FeedbackPolicy.ResponseObservation();
        response6.configure(20,4);
        for(int i=0;i<13;i++){
            String outcome=response6.accept(i,true,i%4==0,i*1000L,0);
            check(i==12?"continued".equals(outcome):outcome==null,"V6 response uses same event gate");
        }
        System.out.println("FeedbackPolicy checks passed");
    }
}