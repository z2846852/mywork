#!/usr/bin/env python3
"""Offline PCM -> pinned YAMNet context + isolated pulses -> production V5 acoustic gates.
Outputs opportunities, not the Android feedback timeline. No recording or data is uploaded.
"""
import argparse
import base64
import hashlib
import json
import math
from pathlib import Path
import subprocess
import tempfile
import wave
import numpy as np
from replay_snore_audio import ROOT, MODEL_SHA, interpreter_for

def replay(audio, model, threshold, excluded):
    if hashlib.sha256(model.read_bytes()).hexdigest()!=MODEL_SHA:
        raise ValueError("YAMNet SHA256 mismatch; run scripts/fetch_yamnet.sh")
    it, inp, out, shape=interpreter_for(model)
    def scores(pcm):
        it.set_tensor(inp["index"],(pcm.astype(np.float32)/32768).reshape(shape))
        it.invoke()
        y=it.get_tensor(out["index"])[0]
        s,b,o=map(float,(y[38],y[36],max(y[k] for k in (0,37,39,40,41,42,45))))
        if not all(map(math.isfinite,(s,b,o))):
            raise ValueError("non-finite YAMNet scores")
        return s,b,o
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(["javac","-d",tmp,str(ROOT/"app/src/main/java/com/z2846852/bodytrace/FeedbackPolicy.java"),str(ROOT/"scripts/SnoreV5PcmReplay.java")],check=True)
        java=subprocess.Popen(["java","-cp",tmp,"com.z2846852.bodytrace.SnoreV5PcmReplay",str(threshold)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
        ff=subprocess.Popen(["ffmpeg","-nostdin","-v","error","-i",str(audio),"-f","s16le","-ac","1","-ar","16000","-"],stdout=subprocess.PIPE)
        second=0;previous_bad=True
        try:
            while True:
                raw=ff.stdout.read(32000)
                if len(raw)!=32000: break
                bad=any(second<end and second+1>start for start,end in excluded)
                valid=not bad and not previous_bad
                previous_bad=bad
                pcm=np.frombuffer(raw,dtype="<i2")
                s,b,o=scores(np.zeros(15600,dtype=np.int16) if bad else pcm[:15600])
                java.stdin.write(f"W {second} {int(valid)} {s} {b} {o} "+base64.b64encode(raw).decode()+"\n");java.stdin.flush()
                while True:
                    reply=java.stdout.readline().strip().split()
                    if not reply: raise RuntimeError("Java replay terminated")
                    if reply[0]=="P":
                        n=int(reply[1]);pulse=np.frombuffer(base64.b64decode(reply[2]),dtype="<i2")
                        if n!=len(pulse) or not 2400<=n<=15600: raise ValueError("invalid pulse")
                        padded=np.zeros(15600,dtype=np.int16);offset=(15600-n)//2;padded[offset:offset+n]=pulse
                        ps,pb,po=scores(padded)
                        accepted=ps>=max(.35,threshold) and ps>=pb*.65 and ps>=po
                        java.stdin.write(str(int(accepted))+"\n");java.stdin.flush()
                    elif reply[0]=="R":
                        _,sec,state,opportunity,hits,run=reply
                        yield dict(second=int(sec),state=state,opportunity=bool(int(opportunity)),hits=int(hits),continuous=int(run),score=s)
                        break
                    else: raise RuntimeError("unknown Java reply")
                second+=1
            if ff.wait()!=0 or second==0: raise RuntimeError("audio decode failed or empty")
            java.stdin.close()
            if java.wait()!=0: raise RuntimeError("Java replay failed")
        finally:
            for proc in (ff,java):
                if proc.poll() is None: proc.kill();proc.wait()
            ff.stdout.close();java.stdout.close()
            if not java.stdin.closed: java.stdin.close()

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("audio",type=Path,nargs="?")
    p.add_argument("--self-test",action="store_true")
    p.add_argument("--model",type=Path,default=ROOT/"app/src/main/assets/yamnet.tflite")
    p.add_argument("--threshold",type=float,default=.5)
    p.add_argument("--exclude",action="append",default=[])
    a=p.parse_args()
    if a.self_test==(a.audio is not None) or not .01<=a.threshold<=.8: p.error("choose one audio or --self-test; threshold .01-.8")
    excluded=[]
    for v in a.exclude:
        start,end=map(float,v.split(":"))
        if not (math.isfinite(start) and math.isfinite(end) and 0<=start<end): p.error("invalid excluded interval")
        excluded.append((start,end))
    if a.self_test:
        with tempfile.TemporaryDirectory() as tmp:
            audio=Path(tmp)/"silence.wav"
            with wave.open(str(audio),"wb") as f:
                f.setparams((1,2,16000,0,"NONE","not compressed"));f.writeframes(bytes(32000*8))
            rows=list(replay(audio,a.model,a.threshold,[(3,4)]))
            assert [r["state"] for r in rows]==list("?QQ??QQQ"),rows
            assert not any(r["opportunity"] for r in rows)
            print("Real YAMNet PCM silence / invalid-window smoke passed")
    else:
        for row in replay(a.audio,a.model,a.threshold,excluded): print(json.dumps(row,ensure_ascii=False))
if __name__=="__main__":main()
