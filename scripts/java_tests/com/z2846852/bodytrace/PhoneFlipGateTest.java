package com.z2846852.bodytrace;

public final class PhoneFlipGateTest {
    private static final float G=9.8f;
    private static void check(PhoneFlipGate.Face expected,PhoneFlipGate.Face got,String name){
        if(expected!=got)throw new AssertionError(name+": "+got+" != "+expected);
    }
    public static void main(String[] args){
        PhoneFlipGate flip=new PhoneFlipGate();
        PhoneFlipGate.Face none=PhoneFlipGate.Face.UNKNOWN,up=PhoneFlipGate.Face.FACE_UP,down=PhoneFlipGate.Face.FACE_DOWN;
        check(none,flip.update(0,0,0,G),"First sample");
        check(none,flip.update(499,0,0,G),"Brief baseline");
        check(none,flip.update(500,0,0,G),"Stable baseline is not an event");
        check(up,flip.baseline(),"Stable baseline");
        check(none,flip.update(550,G,0,0),"Neutral tilt");
        check(none,flip.update(600,0,0,-3*G),"Handling motion");
        check(none,flip.update(700,0,0,-G),"Brief flip");
        check(none,flip.update(1100,0,0,-G),"Not yet stable");
        check(down,flip.update(1200,0,0,-G),"Stable flip");
        check(none,flip.update(1500,0,0,-G),"Suppress repeat notifications");
        check(none,flip.update(1600,G,0,0),"Allow crossing edge");
        check(none,flip.update(1700,0,0,G),"Start return");
        check(up,flip.update(2200,0,0,G),"Detect return direction");

        flip=new PhoneFlipGate();
        flip.update(0,0,0,-G);flip.update(500,0,0,-G);
        check(down,flip.baseline(),"Down-facing baseline supported");
        flip.update(550,0,0,G);
        check(none,flip.update(600,0,0,-G),"Ignore momentary reversed orientation");
        flip.update(650,0,0,G);
        check(up,flip.update(1150,0,0,G),"Starts face-down, detects face-up");
        check(none,flip.update(2000,0,0,-G),"Sensor gap prevents inference");
        check(none,flip.baseline(),"Require baseline after sensor gap");
        check(none,flip.update(1990,0,0,G),"Ignore out-of-order sample");
        check(none,flip.update(2500,0,0,-G),"Re-established baseline is not an event");
        check(down,flip.baseline(),"Re-established baseline after gap");
        check(none,flip.update(2600,0,0,Float.NaN),"Invalid values ignored");
        System.out.println("PhoneFlipGateTest passed");
    }
}
