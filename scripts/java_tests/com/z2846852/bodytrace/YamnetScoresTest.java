package com.z2846852.bodytrace;

/** Impulse inputs, indexed by the published AudioSet class map, not by production constants. */
public final class YamnetScoresTest {
    public static void main(String[] args) {
        if (YamnetScores.CLASSES != 521) throw new AssertionError("unexpected class count");
        for (int i=0; i<521; i++) {
            float[] scores=new float[521];
            scores[i]=0.75f;
            boolean competing=i==0||i==37||i==39||i==40||i==41||i==42||i==45;
            if (YamnetScores.snore(scores)!=(i==38?.75f:0f) ||
                    YamnetScores.breathing(scores)!=(i==36?.75f:0f) ||
                    YamnetScores.speech(scores)!=(i==0?.75f:0f) ||
                    YamnetScores.other(scores)!=(competing?.75:0))
                throw new AssertionError("wrong mapping at index "+i);
        }
        float[] mixed = new float[521];
        mixed[38]=1f; mixed[41]=.3f; mixed[39]=.8f;
        if (YamnetScores.other(mixed) != (double).8f || YamnetScores.snore(mixed)!=1f)
            throw new AssertionError("wrong competing-class maximum");
        System.out.println("PASS all 521 AudioSet indices and mixed-score routing");
    }
}
