package com.z2846852.bodytrace;
public final class CuePcmTest {
    static void check(boolean b){if(!b)throw new AssertionError("PCM invariant");}
    public static void main(String[] args){
        short[] a=new short[2205];java.util.Arrays.fill(a,(short)10000);
        short[] b=CuePcm.normalize(a);check(b.length==a.length);check(b[0]<b[1000]);check(Math.abs(b[1000])<=6553);
        short[] boosted=CuePcm.prepareSpoken(b);check(boosted.length==b.length&&boosted[1000]>b[1000]&&boosted[1000]<=16383);check(b[1000]<=6553);
        short[] c=CuePcm.render(b,0,"single",true,50);check(c.length==b.length&&c[1000]<=b[1000]/2);
        short[] d=CuePcm.render(b,0,"triplet",true,100);check(d.length==b.length*3+2*(CuePcm.RATE/12));
        boolean rejected=false;try{CuePcm.render(new short[44100],500,"single",true,30);}catch(IllegalArgumentException e){rejected=true;}check(rejected);
        short[] e=CuePcm.render(b,500,"single",false,100);check(e.length==CuePcm.RATE/2);
        int gap=CuePcm.RATE/10;
        check(CuePcm.boundedRepeats(2205,3,1000)==3);
        check(CuePcm.boundedRepeats(2205,10,500)==3);
        short[] repeated=CuePcm.repeatBounded(a,3);check(repeated.length==a.length*3+gap*2);
        check(repeated[0]==a[0]&&repeated[a.length]==0&&repeated[a.length+gap]==a[0]);
        check(CuePcm.completedCopies(2204,2205,3)==0);
        check(CuePcm.completedCopies(2205,2205,3)==1);
        check(CuePcm.completedCopies(2205+gap+2204,2205,3)==1);
        check(CuePcm.completedCopies(repeated.length,2205,3)==3);
        check(CuePcm.completedCopies(-1,2205,3)==-1);
        System.out.println("CuePcm checks passed");
    }
}