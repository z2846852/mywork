package com.z2846852.bodytrace;

/** AudioSet/YAMNet v1 output-vector mapping used for both context and isolated pulses. */
final class YamnetScores {
    static final int CLASSES = 521;
    private static final int SPEECH = 0, BREATHING = 36, WHEEZE = 37, SNORING = 38,
        GASP = 39, PANT = 40, SNORT = 41, COUGH = 42, SNIFF = 45;
    private static final int[] OTHER = {SPEECH, WHEEZE, GASP, PANT, SNORT, COUGH, SNIFF};

    private YamnetScores() {}

    static float speech(float[] scores) { return scores[SPEECH]; }
    static float snore(float[] scores) { return scores[SNORING]; }
    static float breathing(float[] scores) { return scores[BREATHING]; }
    static double other(float[] scores) {
        double max = 0;
        for (int k : OTHER) max = Math.max(max, scores[k]);
        return max;
    }
}
