package com.z2846852.bodytrace;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
/** Score-stream replay using the production gate. Never emits physical stimuli. */
public final class SnoreReplayGate {
    public static void main(String[] args)throws Exception{
        if(args.length!=4)throw new IllegalArgumentException("threshold minimum decay cooldown");
        double threshold=Double.parseDouble(args[0]);int minimum=Integer.parseInt(args[1]),decay=Integer.parseInt(args[2]),cooldown=Integer.parseInt(args[3]);
        if(!Double.isFinite(threshold)||threshold<.01||threshold>.80||minimum<3||minimum>5||decay<5||decay>60||cooldown<1||cooldown>60)throw new IllegalArgumentException("invalid replay settings");
        AiSnoreCounter gate=new AiSnoreCounter();long last=-1,lastTrial=-1,valid=0,hits=0,invalid=0;int trials=0;
        BufferedReader input=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8));
        String line;
        while((line=input.readLine())!=null){
            if(line.isEmpty()||line.startsWith("#"))continue;
            String[] fields=line.split("\\s+");
            if(fields.length!=3)throw new IllegalArgumentException("expected second valid score");
            long second=Long.parseLong(fields[0]);boolean ok="1".equals(fields[1]);double score=Double.parseDouble(fields[2]);
            if(second<=last||second<0||(!ok&&!"0".equals(fields[1]))||ok&&(!Double.isFinite(score)||score<0||score>1))throw new IllegalArgumentException("invalid score stream at "+second);
            if(last>=0&&second>last+1)invalid+=second-last-1;
            last=second;
            if(ok){valid++;if(score>=threshold)hits++;}else invalid++;
            gate.update(second,ok,score,threshold,decay);
            if(ok&&gate.ready(minimum)&&(lastTrial<0||second-lastTrial>=cooldown)){
                System.out.println("{\"kind\":\"would_trigger\",\"second\":"+second+",\"path\":\""+(gate.peaksReady(minimum)?"peaks":"sustained")+"\",\"peaks\":"+gate.count()+",\"sustained_seconds\":"+gate.sustainedSeconds()+"}");
                trials++;lastTrial=second;gate.consume();
            }
        }
        System.out.println("{\"kind\":\"summary\",\"valid_seconds\":"+valid+",\"positive_seconds\":"+hits+",\"invalid_seconds\":"+invalid+",\"would_trigger\":"+trials+"}");
    }
}
