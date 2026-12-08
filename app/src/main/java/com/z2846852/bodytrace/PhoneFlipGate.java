package com.z2846852.bodytrace;

/** One-shot self-report gesture, not a measurement of the user's body posture. */
final class PhoneFlipGate {
    private static final double G = 9.80665;
    private static final long HOLD_MS = 500, MAX_SAMPLE_GAP_MS = 750;
    enum State { WAITING, ARMED, DETECTED }
    private long previous = -1, since;
    private int face;
    private State state = State.WAITING;

    State update(long ms, float x, float y, float z, boolean screenOff) {
        if (state == State.DETECTED || ms < 0 || ms <= previous) return state;
        if (previous >= 0 && ms - previous > MAX_SAMPLE_GAP_MS) {
            face = 0;
            state = State.WAITING;
        }
        previous = ms;
        // Reject handling motion and near-vertical orientations, not just the sign of Z.
        double magnitude = Math.sqrt(x*x + y*y + z*z);
        int next = 0;
        if (magnitude >= .8*G && magnitude <= 1.2*G && Math.abs(z)/magnitude >= .87) {
            next = z > 0 ? 1 : screenOff ? -1 : -2;
        }
        if (next != face) { face = next; since = ms; }
        if (ms - since < HOLD_MS) return state;
        if (face == 1) state = State.ARMED;
        else if (face == -2) state = State.WAITING; // do not accept after an unlocked flip
        else if (face == -1 && state == State.ARMED) state = State.DETECTED;
        return state;
    }
}
