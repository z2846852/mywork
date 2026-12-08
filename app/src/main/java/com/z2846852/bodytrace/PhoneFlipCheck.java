package com.z2846852.bodytrace;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.json.JSONObject;

/** Service-scoped; uses the recorder's existing partial wake lock only while recording. */
final class PhoneFlipCheck implements SensorEventListener {
    private static final long LIMIT_MS = 120_000;
    private static volatile String last = "{\"type\":\"sleep_flip_status\",\"state\":\"idle\"}";
    private final Context context;
    private final SensorManager sensors;
    private final PowerManager power;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Supplier<String> activeSession;
    private final Consumer<JSONObject> publish;
    private final Runnable timeout = this::expire;
    private PhoneFlipGate gate;
    private String session = "", phase = "idle";
    private long started, generation;
    private boolean saving;

    PhoneFlipCheck(Context ctx, Supplier<String> activeSession, Consumer<JSONObject> publish) {
        context = ctx.getApplicationContext();
        sensors = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
        power = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        this.activeSession = activeSession;
        this.publish = publish;
    }

    static JSONObject status() {
        try { return new JSONObject(last); }
        catch (Exception impossible) { return new JSONObject(); }
    }

    void begin() {
        if (saving || gate != null) { publish.accept(status()); return; }
        session = activeSession.get();
        if (session.isEmpty()) {
            emit("error", "请先开始录音，再测试锁屏翻转", 0, false);
            return;
        }
        if (sensors == null || power == null) {
            emit("error", "无法访问手机传感器或电源状态", 0, false);
            return;
        }
        generation++;
        started = SystemClock.elapsedRealtime();
        gate = new PhoneFlipGate();
        if (!register()) {
            release();
            emit("error", "这台手机没有可用的翻转传感器", 0, false);
            return;
        }
        emit("waiting", "先将手机屏幕朝上放稳，等待提示后锁屏", 0, false);
        main.postDelayed(timeout, LIMIT_MS);
    }

    private boolean register() {
        // If a wake-up sensor is exposed but cannot register, try other sensors;
        // the existing recorder wake lock allows non-wake-up sensor delivery.
        final int[] types = {Sensor.TYPE_GRAVITY, Sensor.TYPE_ACCELEROMETER};
        for (boolean wake : new boolean[]{true, false}) for (int type : types) {
            try {
                Sensor sensor = sensors.getDefaultSensor(type, wake);
                if (sensor != null && sensors.registerListener(this, sensor, 100_000, 0, main))
                    return true;
            } catch (RuntimeException e) {
                android.util.Log.w("SleepFlipCheck", "Unable to register orientation sensor", e);
            }
        }
        return false;
    }

    void cancel() {
        if (gate != null) {
            generation++;
            release();
            emit("cancelled", "已取消翻转测试", 0, false);
        } else publish.accept(status());
    }

    void recordingEnded() {
        Runnable end = () -> {
            if (gate != null && !session.equals(activeSession.get())) cancel();
        };
        if (Looper.myLooper() == Looper.getMainLooper()) end.run();
        else main.post(end);
    }

    private void expire() {
        if (gate == null) return;
        release();
        emit("expired", "两分钟内未收到锁屏翻转，请重试", 0, false);
    }

    private void release() {
        if (sensors != null) sensors.unregisterListener(this);
        main.removeCallbacks(timeout);
        gate = null;
    }

    private void emit(String state, String message, long time, boolean reported) {
        try {
            JSONObject value = new JSONObject().put("type", "sleep_flip_status")
                .put("state", state).put("message", message);
            if (time > 0) value.put("time_ms", time).put("screen_off", true).put("reported", reported);
            phase = state;
            last = value.toString();
            publish.accept(value);
        } catch (Exception ignored) { }
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }

    @Override public void onSensorChanged(SensorEvent event) {
        if (gate == null) return;
        if (!session.equals(activeSession.get())) { cancel(); return; }
        long now = SystemClock.elapsedRealtime();
        if (now - started >= LIMIT_MS) { expire(); return; }
        long t = event.timestamp / 1_000_000L;
        if (t < started || t > now || now - t > 750 || event.values.length < 3) return;
        boolean screenOff = !power.isInteractive();
        PhoneFlipGate.State state = gate.update(t, event.values[0], event.values[1], event.values[2], screenOff);
        if (state == PhoneFlipGate.State.WAITING && "armed".equals(phase)) {
            emit("waiting", "请先将手机屏幕朝上放稳，再锁屏翻转", 0, false);
        } else if (state == PhoneFlipGate.State.ARMED && !"armed".equals(phase)) {
            emit("armed", "已识别屏幕朝上。现在锁屏，再把手机翻成屏幕朝下并放稳", 0, false);
        } else if (state == PhoneFlipGate.State.DETECTED) {
            long wall = System.currentTimeMillis() - (now - t), token = generation;
            String id = session;
            release();
            saving = true;
            new Thread(() -> {
                boolean saved = false;
                try {
                    FeedbackExperiment.reportPhoneFlip(context, id, wall, t);
                    saved = true;
                } catch (Exception e) {
                    android.util.Log.w("SleepFlipCheck", "Unable to save manual side-sleep report", e);
                }
                final boolean reported = saved;
                main.post(() -> {
                    saving = false;
                    if (generation != token) return;
                    emit("detected", reported ? "已检测到锁屏翻转，记为手动侧睡" :
                        "已检测到锁屏翻转，但未能保存侧睡自报", wall, reported);
                });
            }, "sleep-flip-self-report").start();
        }
    }
}
