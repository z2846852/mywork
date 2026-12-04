package com.z2846852.bodytrace;
/** Pure policy shared by runtime and host regression test. */
final class FeedbackPolicy {
    private FeedbackPolicy(){}
    static int lowerLimit(int prior,int rejected){return Math.max(0,Math.min(prior,rejected-1));}
    static int cap(int proposed,int user,int learned){return Math.max(0,Math.min(proposed,Math.min(user,learned)));}
    static boolean canStart(boolean sound,boolean vibration,int n,int max,long now,long lastEnd,long elapsed,long delay){
        return (sound||vibration)&&n<max&&now-lastEnd>=60000&&elapsed>=delay;
    }
    static int coarse(int upper,int stage){return Math.max(1,upper*(Math.min(2,Math.max(0,stage))+1)/3);}
    static int coarseRange(int lower,int upper,int stage){
        if(upper<=0)return 0;
        int lo=Math.max(1,Math.min(lower,upper));
        return lo+(upper-lo)*Math.min(2,Math.max(0,stage))/2;
    }
    static boolean rhythmFits(String rhythm,long clipMs,int limit){
        if(limit<150||clipMs<0)return false;
        return "single".equals(rhythm)?clipMs<=limit:limit>=180&&(clipMs==0||clipMs*3+170<=limit);
    }
    static double rank(int ok,int n,int accepted){
        return (ok+1.0)/(n+2.0)+Math.min(2,accepted)*0.05;
    }
    static boolean directNightAllowed(int count,int max){return max==0||count<max;}
    static int directSoundCap(int volume,int learned){return Math.max(0,Math.min(volume,learned));}
    static int directNightLimit(int version,int value){return version<4?0:Math.max(0,Math.min(100,value));}
    static int mediaVolumePercent(int current,int max){return max<=0||current<0||current>max?-1:(int)(100L*current/max);}
    static boolean nightBudget(int count,int max,long lastWall,long now){
        return count<max&&(lastWall==0||now-lastWall>=60000);
    }
    static boolean reduced(int valid,int hits){return valid>=30&&hits<=3;}
    // No causal claim: compare valid, contiguous pre/post acoustic windows.
    static String observationResult(int beforeValid,int beforeHits,int afterValid,int afterHits){
        if(beforeValid<10||beforeHits<3||beforeHits>beforeValid||afterValid<30||afterHits<0||afterHits>afterValid)return "incomplete";
        if(afterHits==0)return "stopped";
        return 2L*afterHits*beforeValid<=1L*beforeHits*afterValid?"reduced":"continued";
    }
    static int[][] vibrationLadder(int lower,int upper,int durationCap){
        if(upper<1||durationCap<100)return new int[0][];
        int hi=Math.min(100,upper),lo=Math.max(1,Math.min(lower,hi)),base=Math.min(500,durationCap),end=Math.min(durationCap,1500);
        java.util.ArrayList<int[]> out=new java.util.ArrayList<>();
        out.add(new int[]{lo,base});
        for(int v=lo+20;v<hi;v+=20)out.add(new int[]{v,base});
        if(hi!=lo)out.add(new int[]{hi,base});
        for(int ms:new int[]{800,1200})if(ms>base&&ms<end)out.add(new int[]{hi,ms});
        if(end>base)out.add(new int[]{hi,end});
        return out.toArray(new int[0][]);
    }
    static int nextVibrationLevel(int level,int length,String outcome){
        if(length<=0)return 0;
        int current=Math.max(0,Math.min(length-1,level));
        return "stopped".equals(outcome)?Math.max(0,current-1):"continued".equals(outcome)?Math.min(length-1,current+1):current;
    }
    static int directGain(int completed,boolean sweep){return sweep?10*(1+Math.min(9,Math.max(0,completed))):100;}
    // Explicit subjective feedback adjusts the actual played level, not the
    // next scheduled level. No click does not prove absence of awareness.
    static final class DirectGainState {
        private long epoch=-1,lastQuietSecond=Long.MIN_VALUE;
        private boolean sweep,locked,rejected,manual,awaiting,blocked,boutActive,followup;
        private int next=10,played,lower,quiet,seed=10,ceiling=100,nextRepeats=1,playedRepeats=1;
        static final int MAX_REPEATS=10;
        private String profile="";
        private String trial="";
        private final java.util.TreeSet<Integer> levels=new java.util.TreeSet<>();
        synchronized void ensure(long arm,boolean enabled){
            ensure(arm,enabled,"",10,100);
        }
        synchronized void ensure(long arm,boolean enabled,String key,int initial,int cap){
            if(epoch==arm&&sweep==enabled&&profile.equals(key))return;
            epoch=arm;sweep=enabled;profile=key;ceiling=Math.max(0,Math.min(100,cap));seed=Math.max(0,Math.min(ceiling,Math.max(1,initial)));trial="";played=lower=0;resetBout();
        }
        private void resetBout(){
            locked=rejected=manual=awaiting=blocked=boutActive=followup=false;next=sweep?Math.min(seed,ceiling):ceiling;
            quiet=0;lastQuietSecond=Long.MIN_VALUE;levels.clear();nextRepeats=playedRepeats=1;
        }
        synchronized int next(){return next;}
        synchronized boolean locked(){return locked;}
        synchronized boolean ready(){return ceiling>0&&!awaiting&&!blocked;}
        synchronized boolean followup(){return followup&&ready();}
        synchronized int repeats(){return next==100?nextRepeats:1;}
        synchronized boolean canExtend(){return repeats()>1;}
        synchronized void extended(long arm,String id){}
        synchronized boolean matches(long arm,String id){return epoch==arm&&!trial.isEmpty()&&trial.equals(id);}
        synchronized void started(long arm,String id,int gain){started(arm,id,gain,repeats());}
        synchronized void started(long arm,String id,int gain,int repeats){
            if(epoch!=arm||id==null||id.isEmpty())return;
            trial=id;played=Math.max(1,Math.min(100,gain));playedRepeats=nextRepeats=played==100?Math.max(1,Math.min(MAX_REPEATS,repeats)):1;rejected=false;manual=false;awaiting=true;boutActive=true;followup=false;
            quiet=0;lastQuietSecond=Long.MIN_VALUE;
            Integer previous=levels.lower(played);lower=previous==null?0:previous;
            levels.add(played);
        }
        synchronized void completed(long arm,String id,boolean ok){
            if(!matches(arm,id))return;
            if(!ok){awaiting=false;followup=false;if(!rejected&&!locked){next=manual?next:played;blocked=false;}}
            // Playback completion is not evidence for increasing intensity.
        }
        synchronized void outcome(long arm,String id,String result,int valid,int hits){outcome(arm,id,result,valid,hits,false);}
        synchronized void outcome(long arm,String id,String result,int valid,int hits,boolean replayConfirmed){
            if(!matches(arm,id)||!awaiting)return;
            awaiting=false;
            if(rejected){blocked=true;return;}
            if("incomplete".equals(result)){followup=false;if(!locked){next=manual?next:played;blocked=false;}return;}
            if("stopped".equals(result)&&valid>=SustainedSnoreGate.QUIET&&hits==0){
                seed=Math.min(ceiling,(locked||manual)?next:played);resetBout();return;
            }
            if("continued".equals(result)&&(replayConfirmed?valid>=1&&hits>=1:valid>=30&&hits>=15)){
                if(locked){blocked=true;return;}
                // Fresh sustained evidence increases volume first, then complete sequential copies.
                next=manual?Math.min(ceiling,next):sweep?Math.min(ceiling,played+10):ceiling;
                nextRepeats=played==100&&next==100&&!manual?Math.min(MAX_REPEATS,playedRepeats+1):1;
                followup=true;return;
            }
            blocked=true;
        }
        synchronized boolean observeQuiet(long second,boolean valid,boolean hit){
            // Only close a real feedback bout, not the idle listening state.
            if(awaiting||!boutActive)return false;
            if(!valid||hit){quiet=0;lastQuietSecond=Long.MIN_VALUE;return false;}
            if(lastQuietSecond==Long.MIN_VALUE||second!=lastQuietSecond+1)quiet=0;
            lastQuietSecond=second;
            if(++quiet<SustainedSnoreGate.QUIET)return false;
            if(!rejected||manual)seed=Math.min(ceiling,(locked||manual)?next:played);resetBout();return true;
        }
        synchronized int report(long arm,String id,boolean tooStrong){
            return adjust(arm,id,tooStrong?"gain_too_strong":"gain_hold");
        }
        synchronized int adjust(long arm,String id,String action){
            if(!matches(arm,id))return -1;
            switch(action){
                case "gain_too_strong":
                    next=played<=1?0:Math.max(1,(manual?next:played)-10);
                    ceiling=Math.min(ceiling,next);seed=Math.min(seed,ceiling);nextRepeats=1;manual=true;locked=true;rejected=true;blocked=true;break;
                case "gain_too_weak":
                    next=Math.min(ceiling,(manual?next:played)+10);
                    manual=true;
                    // Explicit too-weak request selects the next level; do not override an earlier objection.
                    if(!rejected){locked=false;blocked=false;}
                    break;
                case "gain_hold":
                    if(!manual&&!rejected)next=played;
                    seed=Math.min(ceiling,next);locked=true;blocked=true;break;
                case "false_alarm":
                    blocked=true;rejected=true;manual=false;next=seed;nextRepeats=1;break;
                default:return -1;
            }
            return next;
        }
    }
    static boolean soundFramesComplete(int played,int expected){return expected>0&&played>=expected;}
    static boolean requestedOutputComplete(boolean sound,boolean vibration,boolean soundComplete,boolean vibrationDispatched){
        return (sound||vibration)&&(!sound||soundComplete)&&(!vibration||vibrationDispatched);
    }
    static int scaleGain(int max,int gain){return Math.max(1,Math.min(100,Math.round(max*gain/100f)));}
    static boolean thresholdBaseline(int valid,int hits){return valid>=10&&hits>=3;}
    static boolean confirmSnore(double snore,double breathing,double other,double threshold){
        return Double.isFinite(snore)&&Double.isFinite(breathing)&&Double.isFinite(other)
            &&snore>=Math.max(.35,threshold)&&snore>=breathing*.65&&snore>=other;
    }
    static boolean contextSnore(double snore,double breathing,double other,double threshold){
        // Breathing and Snoring are overlapping multilabel categories, not exclusive.
        return Double.isFinite(snore)&&Double.isFinite(breathing)&&Double.isFinite(other)
            &&snore>=Math.max(.30,threshold)&&snore>=breathing*.55&&snore>=other;
    }
    // A high-confidence full-context result can rescue a distant sound
    // fragmented by the envelope detector, but never a low-confidence breath.
    static boolean strongContextSnore(double snore,double breathing,double other,double threshold){
        return contextSnore(snore,breathing,other,threshold)&&snore>=Math.max(.85,threshold)
            &&snore>=.85*breathing&&snore-other>=.15;
    }
    // V5: rolling, contiguous evidence; a high classifier score alone never qualifies.
    // Timing is an engineering default, not a clinically validated threshold.
    static final class SustainedSnoreGate {
        static final int WINDOW=60, REQUIRED=20, CONTINUOUS=15, QUIET=60;
        static final double RISE_DB=6.0;
        private final boolean[] ring=new boolean[WINDOW];
        private int filled, hits, cursor, run, quiet;
        private long last=Long.MIN_VALUE;
        void reset(){java.util.Arrays.fill(ring,false);filled=hits=cursor=run=quiet=0;last=Long.MIN_VALUE;}
        void update(long second,boolean valid,boolean positive){
            if(!valid){reset();return;}
            if(last!=Long.MIN_VALUE&&second!=last+1)reset();
            last=second;
            if(filled==WINDOW){if(ring[cursor])hits--;}else filled++;
            ring[cursor]=positive;cursor=(cursor+1)%WINDOW;
            if(positive){hits++;run++;quiet=0;}else{run=0;quiet++;}
        }
        boolean ready(){return run>0&&(run>=CONTINUOUS||(filled>=30&&hits>=REQUIRED));}
        int hits(){return hits;}
        int continuous(){return run;}
        int quiet(){return quiet;}
        int valid(){return filled;}
    }
    // V6: one event gate shared by live input and historical replay.
    static final class ReplayGate {
        private final int window,required;
        private final double threshold,rise;
        private final java.util.ArrayDeque<Long> events=new java.util.ArrayDeque<>();
        private double floor=Double.NaN,decisionFloor=Double.NaN,decisionLimit=Double.NaN;
        private long last=Long.MIN_VALUE;
        private boolean positive,previous;
        private int quiet,run;
        ReplayGate(int window,int required,double threshold,double rise){this.window=window;this.required=required;this.threshold=threshold;this.rise=rise;}
        void reset(){events.clear();positive=previous=false;last=Long.MIN_VALUE;quiet=run=0;}
        boolean update(long second,boolean valid,double score,double rms,double shortRms){
            if(!valid||!Double.isFinite(score)||!Double.isFinite(rms)||!Double.isFinite(shortRms)){reset();decisionFloor=decisionLimit=Double.NaN;return false;}
            if(!Double.isFinite(floor))floor=rms;
            decisionFloor=floor;decisionLimit=limit();
            boolean hit=score>=threshold&&shortRms>=decisionLimit;
            if(score<threshold)floor=Math.max(-96,Math.min(0,floor+(rms-floor)*(rms<floor?.45:.02)));
            accept(second,true,hit);return hit;
        }
        void accept(long second,boolean valid,boolean hit){
            if(!valid){reset();return;}
            if(last!=Long.MIN_VALUE&&second!=last+1)reset();
            last=second;while(!events.isEmpty()&&second-events.peekFirst()>=window)events.removeFirst();
            if(hit&&!previous)events.addLast(second);
            previous=positive=hit;
            if(hit){run++;quiet=0;}else{run=0;quiet++;}
        }
        boolean ready(){return positive&&events.size()>=required;}
        int hits(){return events.size();}
        int continuous(){return run;}
        int quiet(){return quiet;}
        double floor(){return floor;}
        double limit(){return Math.max(-90,floor+rise);}
        double decisionFloor(){return decisionFloor;}
        double decisionLimit(){return decisionLimit;}
        void consume(){events.clear();}
    }
    static int replayRepeat(int configured){return Math.max(15,configured);}
    // Pure post-output observation. Runtime and host replay share these transitions.
    static final class ResponseObservation {
        static final long TIMEOUT_MS=180000L;
        static final int MIN_CONTINUED_SAMPLES=30;
        private final SustainedSnoreGate gate=new SustainedSnoreGate();
        private ReplayGate replay;
        void configure(int window,int required){replay=new ReplayGate(window,required,0,0);reset();}
        private int samples,hits;
        void reset(){gate.reset();if(replay!=null)replay.reset();samples=hits=0;}
        int samples(){return samples;}
        int hits(){return hits;}
        int quiet(){return replay!=null?replay.quiet():gate.quiet();}
        String accept(long second,boolean valid,boolean qualified,long capturedMs,long readyMs){
            if(capturedMs<readyMs)return null;
            if(capturedMs-readyMs>TIMEOUT_MS)return "incomplete";
            if(!valid)return samples>0?"incomplete":null;
            samples++;if(qualified)hits++;
            if(replay!=null){
                replay.accept(second,true,qualified);
                if(replay.quiet()>=SustainedSnoreGate.QUIET)return "stopped";
                if(replay.ready())return "continued";
                return null;
            }
            gate.update(second,true,qualified);
            if(gate.quiet()>=SustainedSnoreGate.QUIET)return "stopped";
            if(samples>=MIN_CONTINUED_SAMPLES&&gate.ready())return "continued";
            return null;
        }
    }
    static int effectiveRepeatSeconds(int configured){return Math.max(60,configured);}
    static boolean repeatCooling(long previousCue,long now,int configured){
        return previousCue!=0&&now-previousCue<effectiveRepeatSeconds(configured)*1000L;
    }
    // Same admission rule for live execution and deterministic host tests.
    static boolean canPlanV5(boolean armed,boolean channel,boolean valid,boolean pending,
            boolean gateReady,boolean gainReady,boolean budgetAllowed,boolean cooling,boolean outputBusy){
        return armed&&channel&&valid&&!pending&&gateReady&&gainReady&&budgetAllowed&&!cooling&&!outputBusy;
    }
    // 50ms RMS envelope, minimum 150ms dwell. Track the quieter part of
    // valid non-snoring blocks; freeze the floor on positive blocks/output.
    static final class SnoreLoudnessGate {
        private double floor=Double.NaN, peak=Double.NaN;
        private boolean loud;
        void reset(){floor=peak=Double.NaN;loud=false;}
        boolean update(boolean valid,short[] pcm,int rate,boolean ai){
            loud=false;
            if(!valid||rate<20||pcm.length!=rate)return false;
            double[] db=new double[20];int n=rate/20;peak=-100;
            for(int i=0;i<20;i++){
                double sum=0;
                for(int k=i*n;k<(i+1)*n;k++){double v=pcm[k]/32768.0;sum+=v*v;}
                db[i]=10*Math.log10(Math.max(1e-10,sum/n));peak=Math.max(peak,db[i]);
            }
            double[] sorted=db.clone();java.util.Arrays.sort(sorted);
            double low=sorted[3];
            if(!Double.isFinite(floor))floor=low;
            double enter=Math.max(-75,floor+SustainedSnoreGate.RISE_DB);
            int dwell=0;
            for(double x:db){dwell=x>=enter?dwell+1:0;if(dwell>=3)loud=true;}
            if(!ai)floor=Math.max(-96,Math.min(0,floor+(low-floor)*(low<floor?.45:.08)));
            return loud;
        }
        double floor(){return floor;}
        double peak(){return peak;}
    }
    interface PulseClassifier { boolean confirm(short[] pcm,int length); }
    static final int SNORE_WINDOW_SECONDS=300;
    // Count rises of the 50ms RMS envelope, independently of classifier windows.
    // 150ms dwell and separate on/off thresholds reject carrier cycles and brief clicks.
    static final class SnoreTrigger {
        private final java.util.ArrayDeque<Long> peaks=new java.util.ArrayDeque<>(),snore=new java.util.ArrayDeque<>();
        private long last=Long.MIN_VALUE;
        private double floor=Double.NaN,peak=Double.NaN,onsetFloor=Double.NaN;
        private int rise,fall;
        private boolean active,classified,needQuiet,pulseReviewed,pulseContext;
        private long lastConfirmed=Long.MIN_VALUE;
        private final short[] pulse=new short[15600];
        private int pulseLength;
        private boolean contextEpisodeCounted;
        private String reviewReason="waiting";
        String reviewReason(){return reviewReason;}
        void reset(){peaks.clear();snore.clear();last=Long.MIN_VALUE;floor=peak=onsetFloor=Double.NaN;rise=fall=0;active=classified=needQuiet=pulseReviewed=pulseContext=false;pulseLength=0;lastConfirmed=Long.MIN_VALUE;contextEpisodeCounted=false;reviewReason="waiting";}
        private void expire(long tick){
            while(!peaks.isEmpty()&&tick-peaks.peekFirst()>=SNORE_WINDOW_SECONDS*20L)peaks.removeFirst();
            while(!snore.isEmpty()&&tick-snore.peekFirst()>=SNORE_WINDOW_SECONDS*20L)snore.removeFirst();
        }
        // A gap is not a quiet valley. Keep older verified counts, but require
        // a new real valley before counting any new rise.
        void interrupt(long tick){last=tick;expire(tick);active=classified=false;needQuiet=true;rise=fall=0;pulseLength=0;pulseReviewed=pulseContext=false;contextEpisodeCounted=false;}
        void sample(long tick,double db,boolean ai){
            if(last!=Long.MIN_VALUE&&tick!=last+1)interrupt(tick-1);
            if(!Double.isFinite(db)){interrupt(tick);return;}
            last=tick;expire(tick);
            // Initialise against actual room noise, rather than a fixed -65dBFS
            // floor. A valley need not be silence: release on a sustained 7dB
            // fall from the local peak, even when the room noise is relatively loud.
            if(!Double.isFinite(floor))floor=Math.max(-96,db);
            double on=Math.max(-75,floor+6);
            if(needQuiet){
                double quiet=Double.isFinite(peak)?Math.max(floor+3,peak-7):floor+3;
                if(db<=quiet){if(++fall>=3){needQuiet=false;fall=0;floor=db;peak=Double.NaN;}}
                else fall=0;
                return;
            }
            if(!active){
                if(db>=on){
                    if(rise==0){onsetFloor=floor;peak=db;}
                    else peak=Math.max(peak,db);
                    if(++rise>=3){active=true;classified=false;fall=0;peaks.addLast(tick);}
                }else{
                    rise=0;
                    floor=Math.max(-96,Math.min(0,floor+(db-floor)*(db<floor?.45:.12)));
                }
            }else{
                peak=Math.max(peak,db);
                double off=Math.max(onsetFloor+3,peak-7);
                if(db<=off){
                    if(++fall>=3){active=false;classified=false;rise=fall=0;floor=Math.max(-96,db);peak=Double.NaN;}
                }else fall=0;
            }
            if(active&&!classified&&ai&&fall==0){snore.addLast(tick);classified=true;}
        }
        void updatePcm(long second,boolean valid,short[] pcm,int rate,boolean ai){
            if(!valid||rate<20||pcm.length!=rate){interrupt(second*20+19);return;}
            int n=rate/20;
            for(int i=0;i<20;i++){
                double sum=0;
                for(int k=i*n;k<(i+1)*n;k++){double v=pcm[k]/32768.0;sum+=v*v;}
                double db=10*Math.log10(Math.max(1e-10,sum/n));
                sample(second*20+i,db,ai);
            }
        }
        // Production: each envelope event gets its own PCM and classifier
        // decision. No inheritance of a positive one-second label.
        void updatePcm(long second,boolean valid,short[] pcm,int rate,boolean contextSnore,PulseClassifier verifier){
            updatePcm(second,valid,pcm,rate,contextSnore,false,verifier);
        }
        void updatePcm(long second,boolean valid,short[] pcm,int rate,boolean contextSnore,boolean strongContext,PulseClassifier verifier){
            if(!valid||rate!=16000||pcm.length!=rate){interrupt(second*20+19);return;}
            if(last!=Long.MIN_VALUE&&second*20!=last+1)interrupt(second*20-1);
            if(!contextSnore)contextEpisodeCounted=false;
            boolean overlap=active&&!pulseReviewed;
            int n=rate/20;
            for(int i=0;i<20;i++){
                long tick=second*20+i;
                int start=i*n;
                double sum=0;
                for(int k=start;k<start+n;k++){double v=pcm[k]/32768.0;sum+=v*v;}
                double db=10*Math.log10(Math.max(1e-10,sum/n));
                boolean wasActive=active;
                sample(tick,db,false);
                if(!wasActive&&!active&&rise==0){pulseLength=0;pulseReviewed=pulseContext=false;continue;}
                if(active||wasActive)overlap=true;
                if(wasActive&&!active){
                    reviewPulse(tick,verifier);pulseLength=0;pulseReviewed=pulseContext=false;continue;
                }
                if(!pulseReviewed&&(active?fall==0:rise>0)){
                    int count=Math.min(n,pulse.length-pulseLength);
                    System.arraycopy(pcm,start,pulse,pulseLength,count);
                    pulseLength+=count;
                    pulseContext|=contextSnore;
                    if(active&&pulseLength==pulse.length)reviewPulse(tick,verifier);
                }
            }
            // Only one fallback per continuous contextual episode, and only
            // with an actual overlapping envelope event. Do not count a
            // later completion of the very same pulse again.
            long tick=second*20+19;
            if(strongContext&&overlap&&!contextEpisodeCounted&&
                (lastConfirmed==Long.MIN_VALUE||tick-lastConfirmed>=24)){
                snore.addLast(tick);lastConfirmed=tick;contextEpisodeCounted=true;
                if(active||rise>0)pulseReviewed=true;
                reviewReason="context_rescue";
            }
        }
        private void reviewPulse(long tick,PulseClassifier verifier){
            if(pulseReviewed)return;
            pulseReviewed=true;
            // Independent PCM confirmation AND positive contextual evidence.
            // Keep at least 1.2s between accepted events, including across consume().
            if(pulseLength<4800){reviewReason="short";return;}
            boolean isolated=verifier.confirm(pulse,pulseLength);
            if(!isolated){reviewReason="isolated";return;}
            if(!pulseContext){reviewReason="context";return;}
            if(lastConfirmed!=Long.MIN_VALUE&&tick-lastConfirmed<24){reviewReason="duplicate";return;}
            snore.addLast(tick);lastConfirmed=tick;contextEpisodeCounted=true;reviewReason="accepted";
        }
        int confirmedInSecond(long second){int n=0;for(long tick:snore)if(tick/20==second)n++;return n;}
        int peaks(){return peaks.size();}
        int count(){return snore.size();}
        boolean ready(int required){return snore.size()>=Math.max(3,required)&&last-snore.peekLast()<40;}
        void consume(){peaks.clear();snore.clear();} // preserve current pulse latch
    }
    static boolean thresholdBudget(int count,int max,long lastWall,long now,long sinceEnd){
        return count<Math.min(max,8)&&sinceEnd>=300000&&(lastWall==0||now-lastWall>=300000);
    }
    static boolean reportLink(String current,String trialSession,long age){
        return current!=null&&!current.isEmpty()&&current.equals(trialSession)&&age>=0&&age<=120000;
    }
}