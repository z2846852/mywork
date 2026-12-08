package com.z2846852.bodytrace;

/** Detect two stable, opposite flat phone orientations, not human posture. */
final class PhoneFlipGate {
    private static final double G=9.80665;
    private static final long HOLD_MS=500,MAX_SAMPLE_GAP_MS=750;
    enum Face { UNKNOWN, FACE_UP, FACE_DOWN }
    private long previous=-1,since;
    private Face candidate=Face.UNKNOWN,stable=Face.UNKNOWN;

    Face baseline(){return stable;}

    Face update(long ms,float x,float y,float z){
        if(ms<0||ms<=previous)return Face.UNKNOWN;
        if(previous>=0&&ms-previous>MAX_SAMPLE_GAP_MS)candidate=stable=Face.UNKNOWN;
        previous=ms;
        // Reject handling motion and near-vertical orientations, not just the sign of Z.
        double magnitude=Math.sqrt(x*x+y*y+z*z);
        Face next=Face.UNKNOWN;
        if(magnitude>=.8*G&&magnitude<=1.2*G&&Math.abs(z)/magnitude>=.87)
            next=z>0?Face.FACE_UP:Face.FACE_DOWN;
        if(next!=candidate){candidate=next;since=ms;}
        if(next==Face.UNKNOWN||next==stable||ms-since<HOLD_MS)return Face.UNKNOWN;
        Face before=stable;
        stable=next;
        return before==Face.UNKNOWN?Face.UNKNOWN:next;
    }
}
