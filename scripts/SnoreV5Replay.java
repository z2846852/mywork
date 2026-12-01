package com.z2846852.bodytrace;

import java.io.BufferedReader;
import java.io.InputStreamReader;

/** Replay recorded V5 qualified evidence, not the Android actuator or a causal experiment. */
public final class SnoreV5Replay {
    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        FeedbackPolicy.SustainedSnoreGate gate = new FeedbackPolicy.SustainedSnoreGate();
        int second = 0, opportunities = 0, valid = 0, hits = 0;
        int c;
        while ((c = in.read()) != -1) {
            if (Character.isWhitespace(c)) continue;
            if (c != 'H' && c != 'Q' && c != 'h' && c != 'q' && c != '?')
                throw new IllegalArgumentException("Invalid trace character at second " + second);
            boolean armedValid = c == 'H' || c == 'Q';
            boolean qualified = c == 'H';
            if (armedValid) valid++;
            if (qualified) hits++;
            gate.update(second, armedValid, qualified);
            if (gate.ready()) {
                System.out.printf("{\"second\":%d,\"kind\":\"gate_opportunity\",\"hits\":%d,\"continuous\":%d}%n",
                        second, gate.hits(), gate.continuous());
                opportunities++;
                // Hypothetical consumption only. Actual plans, cooldown, gain and
                // actuator outcomes must be checked against the original event log.
                gate.reset();
            }
            second++;
        }
        if (second == 0) throw new IllegalArgumentException("Empty trace");
        System.out.printf("{\"kind\":\"summary\",\"seconds\":%d,\"armed_valid_seconds\":%d,\"qualified_seconds\":%d,\"gate_opportunities\":%d}%n",
                second, valid, hits, opportunities);
    }
}
