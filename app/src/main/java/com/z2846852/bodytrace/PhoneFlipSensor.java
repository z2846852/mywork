package com.z2846852.bodytrace;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Handler;
import android.os.PowerManager;
import android.os.SystemClock;

/** Sensor samples are ephemeral and confined to the supplied Handler's looper. */
final class PhoneFlipSensor implements SensorEventListener {
    interface Observer {
        void baseline(PhoneFlipGate.Face face);
        void flipped(PhoneFlipGate.Face destination,long wall,long elapsed,boolean screenOff);
    }
    private final SensorManager sensors;
    private final PowerManager power;
    private final Handler handler;
    private final Observer observer;
    private PhoneFlipGate gate;
    private long started;

    PhoneFlipSensor(Context c,Handler handler,Observer observer){
        sensors=(SensorManager)c.getSystemService(Context.SENSOR_SERVICE);
        power=(PowerManager)c.getSystemService(Context.POWER_SERVICE);
        this.handler=handler;this.observer=observer;
    }

    boolean start(){
        if(sensors==null||power==null)return false;
        started=SystemClock.elapsedRealtime();
        gate=new PhoneFlipGate();
        int[] types={Sensor.TYPE_GRAVITY,Sensor.TYPE_ACCELEROMETER};
        for(boolean wake:new boolean[]{true,false})for(int type:types){
            try{
                Sensor sensor=sensors.getDefaultSensor(type,wake);
                if(sensor!=null&&sensors.registerListener(this,sensor,100_000,0,handler))return true;
            }catch(RuntimeException error){android.util.Log.w("PhoneFlipSensor","Sensor registration failed",error);}
        }
        gate=null;
        return false;
    }

    void stop(){
        gate=null;
        if(sensors!=null)try{sensors.unregisterListener(this);}
        catch(RuntimeException error){android.util.Log.w("PhoneFlipSensor","Sensor cleanup failed",error);}
    }

    static String direction(PhoneFlipGate.Face face){return face==PhoneFlipGate.Face.FACE_UP?"face_up":"face_down";}

    @Override public void onAccuracyChanged(Sensor sensor,int accuracy){}

    @Override public void onSensorChanged(SensorEvent event){
        if(gate==null)return;
        long now=SystemClock.elapsedRealtime(),t=event.timestamp/1_000_000L;
        if(t<started||t>now||now-t>750||event.values.length<3)return;
        PhoneFlipGate.Face before=gate.baseline();
        PhoneFlipGate.Face detected=gate.update(t,event.values[0],event.values[1],event.values[2]);
        if(detected!=PhoneFlipGate.Face.UNKNOWN){
            observer.flipped(detected,System.currentTimeMillis()-(now-t),t,!power.isInteractive());
        }else if(gate.baseline()!=before){
            observer.baseline(gate.baseline());
        }
    }
}
