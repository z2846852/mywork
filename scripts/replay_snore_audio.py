#!/usr/bin/env python3
"""Local M4A/WAV -> pinned YAMNet -> production Java gate, no feedback output.

Requires ffmpeg, JDK 17, numpy and ai-edge-litert (or tflite-runtime / TensorFlow).
Run from any directory; audio never leaves the machine.
This measures acoustic trigger opportunities only, not Android service/actuator behavior,
sleep stages or treatment effects. Annotations or expected counts must come from a human.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent
MODEL_SHA = "10c95ea3eb9a7bb4cb8bddf6feb023250381008177ac162ce169694d05c317de"

def parse_args():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("audio", type=Path)
    p.add_argument("--model", type=Path, default=ROOT/"app/src/main/assets/yamnet.tflite")
    p.add_argument("--threshold", type=float, default=.5)
    p.add_argument("--minimum", type=int, default=4)
    p.add_argument("--decay", type=int, default=20)
    p.add_argument("--cooldown", type=int, default=60)
    p.add_argument("--exclude", action="append", default=[], metavar="START:END",
                   help="Half-open seconds [start,end) of known output/missing/contaminated data; repeatable")
    p.add_argument("--expect-at-least", type=int)
    p.add_argument("--expect-at-most", type=int)
    return p.parse_args()

def interpreter_for(model):
    try:
        from ai_edge_litert.interpreter import Interpreter
    except ImportError:
        try:
            from tflite_runtime.interpreter import Interpreter
        except ImportError:
            from tensorflow.lite import Interpreter
    it = Interpreter(model_path=str(model), num_threads=2)
    shape = list(it.get_input_details()[0]["shape"])
    target = [15600] if len(shape)==1 else [1,15600] if len(shape)==2 and shape[0]==1 else None
    if target is None:
        raise ValueError("unsupported input shape: "+str(shape))
    if shape != target:
        it.resize_tensor_input(it.get_input_details()[0]["index"], target, strict=True)
    it.allocate_tensors()
    import numpy as np
    inp, out = it.get_input_details()[0], it.get_output_details()[0]
    if inp["dtype"]!=np.float32 or out["dtype"]!=np.float32 or list(out["shape"])!=[1,521]:
        raise ValueError("unexpected YAMNet tensors")
    return it, inp, out, target

def main():
    a = parse_args()
    if not a.audio.is_file():
        raise FileNotFoundError(a.audio)
    if hashlib.sha256(a.model.read_bytes()).hexdigest()!=MODEL_SHA:
        raise ValueError("model SHA256 mismatch; run scripts/fetch_yamnet.sh")
    excluded = []
    for interval in a.exclude:
        start, end = map(float, interval.split(":"))
        if not math.isfinite(start) or not math.isfinite(end) or not 0<=start<end:
            raise ValueError("invalid exclusion: "+interval)
        excluded.append((start,end))
    import numpy as np
    it, inp, out, shape = interpreter_for(a.model)
    with tempfile.TemporaryDirectory() as tmp:
        src = ROOT/"app/src/main/java/com/z2846852/bodytrace/AiSnoreCounter.java"
        subprocess.run(["javac","-d",tmp,str(src),str(ROOT/"scripts/SnoreReplayGate.java")],check=True)
        # Stream decoded PCM; only per-second scores are stored temporarily.
        score_path = Path(tmp)/"scores.tsv"
        ff = subprocess.Popen(["ffmpeg","-nostdin","-v","error","-i",str(a.audio),
                               "-f","s16le","-acodec","pcm_s16le","-ac","1","-ar","16000","-"],
                              stdout=subprocess.PIPE)
        try:
            with score_path.open("w",encoding="utf-8") as scores:
                second=0
                previous_bad=True  # same conservative initial window as live recorder
                while True:
                    raw=ff.stdout.read(32000)
                    if len(raw)!=32000:  # do not invent a full trailing second
                        break
                    bad=any(second<end and second+1>start for start,end in excluded)
                    valid=not bad and not previous_bad
                    previous_bad=bad
                    pcm=np.frombuffer(raw,dtype="<i2")[:15600].astype(np.float32)/32768.0
                    it.set_tensor(inp["index"],pcm.reshape(shape))
                    it.invoke()
                    raw_score=float(it.get_tensor(out["index"])[0,38])
                    if not math.isfinite(raw_score):
                        valid=False
                    score=math.floor(max(0,min(1,raw_score))*1000+.5)/1000 if valid else 0.0
                    scores.write(f"{second} {int(valid)} {score:.3f}\n")
                    second+=1
            if ff.wait()!=0:
                raise RuntimeError("ffmpeg decode failed")
        finally:
            ff.stdout.close()
            if ff.poll() is None:
                ff.kill()
                ff.wait()
        if second==0:
            raise ValueError("no complete audio seconds")
        with score_path.open("r",encoding="utf-8") as scores:
            result=subprocess.run(["java","-cp",tmp,"com.z2846852.bodytrace.SnoreReplayGate",
                                   str(a.threshold),str(a.minimum),str(a.decay),str(a.cooldown)],
                                  stdin=scores,capture_output=True,text=True,check=True)
        print(result.stdout,end="")
        summary=json.loads(result.stdout.strip().splitlines()[-1])
        count=summary["would_trigger"]
        if a.expect_at_least is not None and count<a.expect_at_least:
            raise SystemExit("FAIL: fewer trigger opportunities than annotated minimum")
        if a.expect_at_most is not None and count>a.expect_at_most:
            raise SystemExit("FAIL: more trigger opportunities than annotated maximum")

if __name__=="__main__":
    main()
