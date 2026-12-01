package com.z2846852.bodytrace;
import java.io.*;
import java.nio.*;
import java.util.Base64;
/** Streaming host bridge: same production acoustic and duration gates, external TFLite inference. */
public final class SnoreV5PcmReplay {
    public static void main(String[] args)throws Exception{
        double threshold=Double.parseDouble(args[0]);
        BufferedReader in=new BufferedReader(new InputStreamReader(System.in));
        FeedbackPolicy.SnoreLoudnessGate loud=new FeedbackPolicy.SnoreLoudnessGate();
        FeedbackPolicy.SnoreTrigger envelope=new FeedbackPolicy.SnoreTrigger();
        FeedbackPolicy.SustainedSnoreGate gate=new FeedbackPolicy.SustainedSnoreGate();
        String line;
        while((line=in.readLine())!=null){
            String[] w=line.split(" ",7);
            if(w.length!=7||!w[0].equals("W"))throw new IOException("bad PCM request");
            long second=Long.parseLong(w[1]);boolean valid=w[2].equals("1");
            boolean context=FeedbackPolicy.contextSnore(Double.parseDouble(w[3]),Double.parseDouble(w[4]),Double.parseDouble(w[5]),threshold);
            byte[] bytes=Base64.getDecoder().decode(w[6]);
            if(bytes.length!=32000)throw new IOException("bad PCM length");
            short[] pcm=new short[16000];ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(pcm);
            boolean isLoud=loud.update(valid,pcm,16000,context);
            envelope.updatePcm(second,valid,pcm,16000,context,(pulse,len)->{
                ByteBuffer b=ByteBuffer.allocate(len*2).order(ByteOrder.LITTLE_ENDIAN);
                for(int i=0;i<len;i++)b.putShort(pulse[i]);
                System.out.println("P "+len+" "+Base64.getEncoder().encodeToString(b.array()));System.out.flush();
                try{
                    String result=in.readLine();
                    if(!"0".equals(result)&&!"1".equals(result))throw new IOException("bad pulse reply");
                    return "1".equals(result);
                }catch(IOException ex){throw new UncheckedIOException(ex);}
            });
            boolean qualified=valid&&((isLoud&&context)||envelope.confirmedInSecond(second)>0);
            gate.update(second,valid,qualified);
            boolean opportunity=gate.ready();
            System.out.println("R "+second+" "+(valid?(qualified?"H":"Q"):"?")+" "+(opportunity?1:0)+" "+gate.hits()+" "+gate.continuous());System.out.flush();
            if(opportunity){gate.reset();envelope.consume();}
        }
    }
}
