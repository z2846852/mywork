package com.z2846852.bodytrace;

import static com.z2846852.bodytrace.PhoneFlipGate.State.*;

public final class PhoneFlipGateTest {
    private static final float G=9.8f;
    private static void assertState(PhoneFlipGate.State expected,PhoneFlipGate.State got,String name) {
        if(expected!=got)throw new AssertionError(name+": "+got+" != "+expected);
    }
    public static void main(String[] args) {
        PhoneFlipGate flip=new PhoneFlipGate();
        assertState(WAITING,flip.update(0,0,0,G,false),"First sample");
        assertState(WAITING,flip.update(499,0,0,G,false),"Brief baseline");
        assertState(ARMED,flip.update(500,0,0,G,false),"Stable baseline");
        assertState(ARMED,flip.update(550,G,0,0,true),"Ignore neutral tilt");
        assertState(ARMED,flip.update(600,0,0,-3*G,true),"Ignore motion");
        assertState(ARMED,flip.update(700,0,0,-G,true),"Brief flip");
        assertState(ARMED,flip.update(1100,0,0,-G,true),"Not yet stable");
        assertState(DETECTED,flip.update(1200,0,0,-G,true),"Stable locked flip");
        assertState(DETECTED,flip.update(1500,0,0,G,false),"One-shot");

        flip=new PhoneFlipGate();
        flip.update(0,0,0,G,false);flip.update(500,0,0,G,false);
        flip.update(550,0,0,-G,false);
        assertState(WAITING,flip.update(1050,0,0,-G,false),"Unlocked flip cannot arm");
        flip.update(1100,0,0,-G,true);
        assertState(WAITING,flip.update(1600,0,0,-G,true),"Locking after already flipped is not a flip");

        flip=new PhoneFlipGate();
        flip.update(0,0,0,G,false);flip.update(500,0,0,G,false);
        assertState(WAITING,flip.update(1450,0,0,-G,true),"Sensor gap prevents inference");
        assertState(WAITING,flip.update(1430,0,0,G,false),"Out-of-order samples do not arm");
        assertState(WAITING,flip.update(1950,0,0,-G,true),"Missing baseline cannot mark side-sleep");
        assertState(WAITING,flip.update(2000,0,0,Float.NaN,true),"Invalid values ignored");
        System.out.println("PhoneFlipGateTest passed");
    }
}
