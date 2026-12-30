"use strict";
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm"),assert=require("node:assert/strict");
const assets=path.resolve(__dirname,"../app/src/main/assets");
const sleepVisualization=fs.readFileSync(path.join(assets,"sleep_visualization.js"),"utf8");
const sleepJS=fs.readFileSync(path.join(assets,"sleep.js"),"utf8");

// Run the actual live timeline code with controlled bridge replies and time.
{
 const start=sleepJS.indexOf(' let activeNightId=');
 const end=sleepJS.indexOf(' $("sleepOvernightMark").onclick',start);
 assert.ok(start>=0&&end>start);
 const source=sleepJS.slice(start,end);
 function fixture(){
  const nodes=new Map(),sent=[];
  let now=1000;
  let painted=0,lastPaint=null;
  const native={sleepLiveTimeline(id,from,revision,events,request){sent.push({id,from,revision,events,request,sentAt:now});}};
  const app=vm.runInNewContext(source+`;
    function changeSelection(id){selectedId=id;analysis=null;}
    ({requestNight,acceptNightFrame,applyNightStatus,health:()=>nightWarning,
     select(id){changeSelection(id);nightGeneration++;showNightFrame();requestNight(true);}})`,{
   $(id){
    if(!nodes.has(id))nodes.set(id,{classList:{contains:()=>true},setAttribute(){},getContext(){return null;}});
    return nodes.get(id);
   },bridge:()=>native,document:{hidden:false},sleepView:"browser",duration:String,
   sessions:[],recording:false,selectedId:"",explicitSelection:"",stopTimer:0,pendingFinalizedId:"",
   pendingReplay:null,analysis:null,window:{BodyTraceSleepVisual:{updateLive(a){painted=a.levels_dbfs.length;lastPaint={gap:a.live_gap_ms,breaks:a.recording_breaks_v1};}}},
   current(){return null;},initAnalysis(){},renderEvents(){},applyLiveFilters(){},estimateNoiseFloor(){return null;},
   finishStart(){},renderRecorderStatus(){},renderQuickSnore(){},
   Date:{now:()=>now}
  });
  return {
   sent,step(ms,poll=true){now+=ms;if(poll)app.requestNight();},refresh(){app.requestNight(true);},
   start(id="night-a"){app.applyNightStatus({recording:true,active_id:id});},
   stop(){app.applyNightStatus({recording:false});},
   select:app.select,
   response(req,count,extra={}){
    const data=Array(count-req.from).fill(-60);
    app.acceptNightFrame({...req,sample_count:count,from_second:req.from,to_second:count,revision:req.revision,
     feedback_events:[],feedback_total:0,feedback_from:0,levels_dbfs:data,short_levels_dbfs:data,peak_levels_dbfs:data,
     ai_snore_scores:data,ai_speech_scores:data,live_loudness_limit_dbfs:data,...extra});
   },
   label(){return painted?"已录 "+painted:"";},
   health:app.health,lastPaint:()=>lastPaint
  };
 }
 {
  const f=fixture();
  f.start();
  let applied=0;
  for(let s=1;s<60;s++){
   f.step(1000,s%2===0);
   for(const req of f.sent.filter(r=>r.sentAt===1000+(s-7)*1000)){
    f.response(req,100+req.request);
    if(f.label()==="已录 "+(100+req.request))applied++;
   }
  }
  assert.ok(applied>=8,"7s replies still advance the live graph despite 5s retries");
 }
 {
  const f=fixture();f.start();
  f.response(f.sent[0],60,{pcm_idle_ms:0,recording_breaks_v1:[]});
  f.step(2000);f.response(f.sent.at(-1),60,{pcm_idle_ms:120000});
  assert.equal(f.lastPaint().gap,120000,"a metadata-only page must repaint a growing gap without fake samples");
  f.step(2000);f.response(f.sent.at(-1),120,{pcm_idle_ms:0,recording_breaks_v1:[{offset_ms:60000,gap_ms:120000}]});
  assert.equal(f.lastPaint().gap,0,"resume clears the transient gap");
  assert.equal(f.lastPaint().breaks[0].gap_ms,120000,"resume receives the new permanent break, not just first-page breaks");
  assert.equal(f.label(),"已录 120");
 }
 {
  const f=fixture();
  f.start(); f.step(6000);
  assert.equal(f.sent.length,2,"retry can coexist with one slow request");
  const [first,second]=f.sent;
  f.response(second,202,{id:"wrong-session"});
  assert.doesNotMatch(f.label(),/已录/);
  f.response(second,202,{pcm_idle_ms:12000});
  f.response(first,101,{pcm_idle_ms:0});
  assert.equal(f.label(),"已录 202","out-of-order old reply must not replace the displayed frame");
  assert.match(f.health(),/未写入新音频/,"discarded response must not clear an actual PCM-stall warning");
 }
 {
  const f=fixture();
  f.start();
  assert.equal(f.sent[0].from,0,"show the entire recording by default");
  f.select("history");
  f.select("night-a");
  for(let i=0;i<20;i++)f.refresh();
  assert.equal(f.sent.length,2,"rapid session switches and forced refreshes have a global 2-slot cap");
  f.response(f.sent[0],101);
  assert.equal(f.sent.length,3,"obsolete replies release their slots for the current view");
  assert.equal(f.sent[2].from,0);
  f.response(f.sent[1],102);
  assert.doesNotMatch(f.label(),/已录/,"neither an old session nor the first visit to the current range may paint");
  f.response(f.sent[2],103);
  assert.equal(f.label(),"已录 103");
 }
 {
  const f=fixture();
  f.start();
  f.stop();f.start("night-a");
  f.response(f.sent[0],101);
  assert.doesNotMatch(f.label(),/已录/,"stop/start retires old requests even with the same session ID");
  f.response(f.sent[1],102);
  assert.equal(f.label(),"已录 102");
 }
 {
  const f=fixture();
  f.start(); f.step(6000); f.step(4000);
  assert.match(f.health(),/不能判断录音/,"a genuinely missing reply still triggers the stale diagnostic");
  f.step(6000);
  assert.equal(f.sent.length,3,"no-reply slots eventually expire and can retry");
  f.response(f.sent[0],101);
  assert.doesNotMatch(f.label(),/已录/,"expired callbacks cannot revive stale data");
  f.response(f.sent[2],103);
  assert.equal(f.label(),"已录 103");
  assert.equal(f.health(),"","a good fresh reply clears the stale diagnostic");
 }
}

// One timeline: complete overview, independently toggleable layers, touch seeking.
{
 const paths=[],dots=[],bars=[],labels=[],nodes=new Map(),handlers=new Map();
 const noop=()=>{};
 let pathPoints=[],lineDash=[];const drawingStack=[];
 const ctx={
  beginPath(){pathPoints=[];},moveTo(x,y){pathPoints.push(["M",x,y]);},
  lineTo(x,y){pathPoints.push(["L",x,y]);},
  stroke(){paths.push({color:this.strokeStyle,points:pathPoints,dash:[...lineDash]});},
  arc(x,y){dots.push({color:this.fillStyle,x,y});},
  measureText(){return {width:35};},
  setTransform:noop,fillRect(x,y,w,h){bars.push({color:this.fillStyle,x,y,w,h});},
  strokeRect:noop,fillText(label,x,y){labels.push({label,x,y});},setLineDash(d){lineDash=[...d];},
  save(){drawingStack.push({dash:[...lineDash],strokeStyle:this.strokeStyle,fillStyle:this.fillStyle});},
  restore(){const saved=drawingStack.pop();if(saved){lineDash=saved.dash;this.strokeStyle=saved.strokeStyle;this.fillStyle=saved.fillStyle;}},
  rect:noop,clip:noop,fill:noop
 };
 const node=()=>({style:{},classList:{toggle:noop},getContext:()=>ctx,
  getBoundingClientRect:()=>({width:320,left:0,top:0}),append:noop,replaceChildren:noop,
  setAttribute:noop,addEventListener:(name,fn)=>handlers.set(name,fn)});
 const doc={createElement:node,querySelectorAll:()=>[],getElementById(id){
  if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);
 }};
 doc.getElementById("sleepShowFeedbackMarkers").checked=true;
 const frames=[],window={addEventListener:noop},timers=new Map();let nextTimer=0;
 vm.runInNewContext(sleepVisualization,{window,document:doc,requestAnimationFrame:fn=>frames.push(fn),
  setTimeout:fn=>{timers.set(++nextTimer,fn);return nextTimer;},clearTimeout:id=>timers.delete(id)});
 const total=7200,values=Array(total).fill(-44);
 values[3591]=-46;values[3595]=-32;values[3596]=-34;values[3601]=null;values[3607]=-39;
 const scores=Array(total).fill(.02);scores[3596]=.81;
 const limits=Array(total).fill(-39);
 window.bodyTraceReceive({type:"sleep_analysis",id:"synthetic",background_dbfs:-44,
  threshold_dbfs:-37,detection_mode:"ai",ai_score_threshold:.60,
  levels_dbfs:values,short_levels_dbfs:values,ai_snore_scores:scores,events:[],
  feedback_events:[{kind:"cue",offset_ms:3596000,vibration:true,parameters:{trial_id:"test"}},{kind:"execution_failed",parameters:{trial_id:"test",completed_sound_copies:2}}]});
 doc.getElementById("sleepShowReplayMarkers").checked=true;
 window.BodyTraceSleepVisual.setReplayPreview("synthetic",
  {ai:.60,rise:5,limits,markers:[{second:3596,planned_sound_copies:4}]});
 assert.equal(frames.length,1,"Analysis plus simulation refresh coalesces into one scheduled chart paint");
 const render=()=>{paths.length=0;dots.length=0;labels.length=0;bars.length=0;while(frames.length)frames.shift()();};
 const points=color=>paths.find(p=>p.color===color).points;

 render();
 const loudnessBars=()=>bars.filter(p=>p.color==="#4d7b73");
 assert.ok(loudnessBars().length>0,"Overview draws measured loudness by default");
 assert.ok(loudnessBars().length<=266+1,"7200 recorded seconds are reduced to screen-width measured bars");
 assert.ok(points("#72b9ff").length<=266*4+4,"AI trend retains extrema without drawing every offscreen sample");
 assert.equal(doc.getElementById("sleepReplaySummary").hidden,false);
 assert.equal(doc.getElementById("sleepFeedbackTimelineLegend").hidden,false);
 const plan=labels.find(l=>l.label==="×4"),actual=labels.find(l=>l.label==="×2");
 assert.ok(plan&&actual&&plan.y<actual.y,"Overview includes both stimulus lanes by default");
 assert.ok(labels.some(l=>l.label==="鼾声密度"));
 assert.ok(paths.some(p=>p.color==="#72b9ff"),"Overview includes the AI score");
 assert.ok(!paths.some(p=>p.color==="#e8b66f"),"No duplicate line atop the measured bars");
 doc.getElementById("sleepLayerLoudness").checked=false;
 doc.getElementById("sleepShowReplayMarkers").checked=false;
 window.BodyTraceSleepVisual.refreshLayers();render();
 assert.equal(loudnessBars().length,0);
 assert.equal(doc.getElementById("sleepReplayLegend").hidden,true);
 assert.ok(labels.some(l=>l.label==="×2"),"Turning off simulation does not hide real reminders");
 assert.ok(paths.some(p=>p.color==="#72b9ff"),"Turning off simulation does not hide raw AI scores");
 doc.getElementById("sleepAllLayers").onclick();render();
 assert.ok(loudnessBars().length>0&&labels.some(l=>l.label==="×4"));
 // Gates are an independent layer: historical absence is visible while selected,
 // and switching the layer off removes all dB threshold strokes, not the trace.
 const recordedGate=doc.getElementById("sleepRecordedLoudnessLegend");
 const simulatedGate=doc.getElementById("sleepSimThresholdLegend");
 const dBTrace=()=>paths.some(p=>p.color==="#efb36d"&&!p.dash.length&&p.points.length>2);
 const dBGateStrokes=()=>paths.filter(p=>p.color==="#efb36d"&&p.dash.length&&p.points.length>1);
 const aiGateStrokes=()=>paths.filter(p=>p.color==="#72b9ff"&&p.dash.length&&p.points.length>1);
 assert.equal(recordedGate.hidden,false,"A requested but unavailable recorded gate visibly reports its absence");
 assert.match(recordedGate.textContent,/当晚门槛未保存，无法回算/);
 assert.ok(dBGateStrokes().length>=1&&dBTrace(),"Simulation displays both threshold and raw relative dB trace");
 assert.ok(aiGateStrokes().length>=1);
 const gateView=window.BodyTraceSleepVisual.state();
 doc.getElementById("sleepLayerThreshold").checked=false;
 window.BodyTraceSleepVisual.refreshLayers();render();
 assert.equal(recordedGate.hidden,true);assert.equal(simulatedGate.hidden,true);
 assert.equal(dBGateStrokes().length,0,"Gate OFF removes upper relative-dB and lower simulated threshold strokes");
 assert.ok(dBTrace(),"Gate OFF must not hide the solid measured relative dB trace");
 assert.ok(aiGateStrokes().length>=1,"The AI score threshold belongs to the independent AI layer");
 assert.equal(window.BodyTraceSleepVisual.state().start,gateView.start);
 assert.equal(window.BodyTraceSleepVisual.state().span,gateView.span);
 doc.getElementById("sleepLayerThreshold").checked=true;
 window.BodyTraceSleepVisual.refreshLayers();render();
 assert.equal(recordedGate.hidden,false);assert.ok(dBGateStrokes().length>=1);
 // Unknown actual feedback history is neither a hidden result nor evidence
 // of zero output. Known zero, missing journal, and incomplete reads differ.
 const historical={type:"sleep_analysis",id:"no-actual-log",background_dbfs:-44,
  threshold_dbfs:-37,detection_mode:"ai",ai_score_threshold:.6,levels_dbfs:values,
  short_levels_dbfs:values,ai_snore_scores:scores,events:[]};
 window.bodyTraceReceive(historical);render();
 const feedbackSummary=doc.getElementById("sleepReplaySummary");
 assert.equal(feedbackSummary.hidden,false);
 assert.match(feedbackSummary.textContent,/实际 无日志，无法判断/);
 assert.doesNotMatch(feedbackSummary.textContent,/0次/,"Unknown journal must not masquerade as a measured zero");
 doc.getElementById("sleepShowFeedbackMarkers").checked=false;
 window.BodyTraceSleepVisual.refreshLayers();render();
 assert.equal(feedbackSummary.hidden,true);
 doc.getElementById("sleepShowFeedbackMarkers").checked=true;
 window.BodyTraceSleepVisual.refreshLayers();render();
 assert.match(feedbackSummary.textContent,/无日志/);
 window.bodyTraceReceive({...historical,feedback_journal_version:1,feedback_events:[]});render();
 assert.equal(feedbackSummary.textContent,"实际 0次 / 0遍","Verified empty journal may report zero");
 window.bodyTraceReceive({...historical,feedback_journal_error:true,feedback_events:[]});render();
 assert.match(feedbackSummary.textContent,/实际 日志读取失败/);
 assert.doesNotMatch(feedbackSummary.textContent,/0次/);
 window.bodyTraceReceive({...historical,feedback_journal_version:1,feedback_journal_error:true,feedback_events:[]});render();
 assert.match(feedbackSummary.textContent,/日志不完整/);
 const eventFrame={type:"sleep_analysis",id:"actual-limit",background_dbfs:-44,threshold_dbfs:-37,
  detection_mode:"ai",ai_score_threshold:.6,levels_dbfs:values,short_levels_dbfs:values,
  ai_snore_scores:scores,events:[],live_loudness_limit_dbfs:values.map((v,i)=>i<3600&&Number.isFinite(v)?-50:null)};
 const tappedCue={kind:"cue",offset_ms:3610000,detector_offset_ms:3596000,sound_enabled:true,
  score:.81,parameters:{trial_id:"tapped",threshold:.6,trigger_window_seconds:20,trigger_qualified_seconds:4,trigger_episodes:4,direct_repeats:2,actualSoundMs:4500,soundMsMax:5000}};
 window.bodyTraceReceive({...eventFrame,feedback_events:[tappedCue,
  {kind:"planned",sound_enabled:true,parameters:{trial_id:"tapped",direct_repeats:3}},
  {kind:"execution_completed",parameters:{trial_id:"tapped",completed_sound_copies:2}}
 ]});render();
 assert.ok(paths.some(p=>p.color==="#70def2"),"Recorded threshold is visible in the default overview");
 doc.getElementById("sleepLayerThreshold").checked=false;
 window.BodyTraceSleepVisual.refreshLayers();render();
 assert.equal(recordedGate.hidden,true);
 assert.ok(!paths.some(p=>p.color==="#70def2"),"Gate OFF removes the real historical threshold");
 assert.ok(loudnessBars().length>0,"Gate OFF does not hide measured audio");
 doc.getElementById("sleepLayerThreshold").checked=true;
 window.BodyTraceSleepVisual.refreshLayers();render();
 assert.ok(paths.some(p=>p.color==="#70def2")&&!recordedGate.hidden,"Gate ON restores measured threshold");
 assert.ok(labels.some(l=>l.label.includes("dBFS")),"The overview uses absolute dBFS with recorded threshold");
 const cueMarker=bars.find(b=>b.color==="#f9c768");
 assert.ok(cueMarker);
 const tapCue={clientX:cueMarker.x+2,clientY:cueMarker.y+1,pointerId:1,pointerType:"mouse"};
 handlers.get("pointerdown")(tapCue);handlers.get("pointerup")(tapCue);render();
 assert.equal(window.BodyTraceSleepVisual.state().span,60);
 assert.equal(window.BodyTraceSleepVisual.state().cursor,3596,"Focus the detector, not the later output timestamp");
 const cueText=doc.getElementById("sleepCueDetails").textContent;
 assert.match(cueText,/实际提醒.*触发/);
 assert.match(cueText,/-34.0 dBFS.*-50.0 dBFS.*\+16.0 dB/);
 assert.match(cueText,/0.810.*20 秒内命中 4 次/);
 assert.match(cueText,/原计划 ×3 → 实播 ×2 · 受 5 秒时长上限限制/);
 window.BodyTraceSleepVisual.focusActualCue({kind:"cue",offset_ms:3610000});
 assert.match(doc.getElementById("sleepCueDetails").textContent,/未记录触发时间.*\n.*触发响度 未记录/);
 assert.match(doc.getElementById("sleepCueDetails").textContent,/原计划 未记录 → 实播 未确认/);
 render();
 assert.ok(paths.some(p=>p.color==="#70def2"),"Actual threshold shown after opening a real cue");
 assert.match(doc.getElementById("sleepRecordedLoudnessLegend").textContent,/当晚实记/);
 assert.ok(labels.some(l=>l.label.includes("dBFS")),"Measured waveform uses the absolute dBFS axis");
 window.bodyTraceReceive({...eventFrame,id:"synthetic",live_loudness_limit_dbfs:undefined,
  feedback_events:[{kind:"cue",offset_ms:3596000,vibration:true,parameters:{trial_id:"test"}},{kind:"execution_failed",parameters:{trial_id:"test",completed_sound_copies:2}}]});
 render();
 window.BodyTraceSleepVisual.refreshLayers();render();
 const fullHeight=doc.getElementById("sleepWaveCanvas").style.height;
 assert.ok(parseFloat(fullHeight)>0,"Complete overview has a measurable chart height");
 const overviewAiY=Math.min(...points("#72b9ff").map(p=>p[2]));
 const highY=Math.min(...loudnessBars().map(b=>b.y));
 const [previewBar,soundBar,vibrationBar]=["#42d9ad","#f9c768","#c6a0ff"].map(c=>bars.find(p=>p.color===c));
 assert.equal(previewBar.x+previewBar.w/2,soundBar.x+soundBar.w,"Simulated and actual bars must align");
 assert.equal(soundBar.x+soundBar.w,vibrationBar.x,"The two real channels share one trigger position");
 assert.equal(previewBar.h,2*soundBar.h,"Both rows share the same playback-count scale");
 assert.equal(previewBar.h,23,"Four planned copies fill the common count scale");
 assert.match(doc.getElementById("sleepReplaySummary").textContent,/模拟 1次 \/ 4遍 · 实际 1次 \/ 2遍/);
 assert.ok(previewBar.y+previewBar.h<soundBar.y,"Simulation occupies a separate row above actual");
 assert.ok(bars.some(b=>b.color.startsWith("rgba(247,130,157,")),"Whole-night density highlights detected snore seconds");
 const densityBefore=bars.filter(b=>b.color.startsWith("rgba(247,130,157,")).map(b=>[b.x,b.w,b.color]);
 window.BodyTraceSleepVisual.setReplayPreview("synthetic",{status:"unavailable",message:"参数超出范围"});render();
 assert.equal(doc.getElementById("sleepWaveCanvas").style.height,fullHeight,"An invalid simulation keeps the requested layer in view");
 assert.equal(doc.getElementById("sleepChartLayers").hidden,false);
 assert.match(doc.getElementById("sleepReplaySummary").textContent,/模拟 参数超出范围 · 实际 1次 \/ 2遍/);
 assert.deepEqual(bars.filter(b=>b.color.startsWith("rgba(247,130,157,")).map(b=>[b.x,b.w,b.color]),densityBefore,"Invalid simulation does not change recorded density");
 window.BodyTraceSleepVisual.setReplayPreview("synthetic",{ai:.72,rise:5,limits,markers:[]});render();
 assert.match(doc.getElementById("sleepReplaySummary").textContent,/模拟 0次 \/ 0遍 · 实际 1次 \/ 2遍/,"A valid zero-trigger result isn't an error");
 assert.deepEqual(bars.filter(b=>b.color.startsWith("rgba(247,130,157,")).map(b=>[b.x,b.w,b.color]),densityBefore,"Changing simulation threshold does not change recorded density");
 window.BodyTraceSleepVisual.setReplayPreview("synthetic",{ai:.60,rise:5,limits,markers:[{second:3596,planned_sound_copies:4}]});render();
 window.BodyTraceSleepVisual.focusFeedback(3596);render();
 assert.equal(window.BodyTraceSleepVisual.state().span,60);
 assert.equal(doc.getElementById("sleepDensityLegend").hidden,false,"Minute detail retains density");
 assert.equal(doc.getElementById("sleepWaveCanvas").style.height,fullHeight,"Zoom does not change the selected layer height");
 assert.equal(bars.filter(b=>b.color.startsWith("rgba(247,130,157,")).length,1,"One recorded hit remains resolvable at minute scale");
 assert.equal(loudnessBars().length,59,"One-minute zoom draws one bar for every valid second");
 assert.ok(Math.abs(highY-Math.min(...loudnessBars().map(b=>b.y)))<.01,"Zoom-out must retain the loudest sample");
 assert.equal(overviewAiY,Math.min(...points("#72b9ff").map(p=>p[2])),"Zoom-out must retain AI peaks");
 const gapRms=Array(120).fill(-42),gapPeak=Array(120).fill(-34);
 const gapShort=Array(120).fill(-36);
 for(let i=30;i<70;i++)gapRms[i]=gapPeak[i]=gapShort[i]=-96;
 gapRms[76]=-90;gapShort[76]=-90;gapPeak[76]=-83;
 window.bodyTraceReceive({type:"sleep_analysis",id:"call-gap",captured_in_app:true,background_dbfs:-42,
  threshold_dbfs:-37,detection_mode:"level",levels_dbfs:gapRms,peak_levels_dbfs:gapPeak,short_levels_dbfs:gapShort,events:[]});
 render();
 assert.ok(!paths.some(p=>p.color==="#e3cb8b"),"No synthetic mean line in a capture gap");
 assert.equal(gapRms[30],-96,"Display substitution must not write back to recorded levels");
 assert.ok(bars.some(b=>b.color==="rgba(155,170,180,.20)"),"Gap has a distinct shaded background");
 window.BodyTraceSleepVisual.focusFeedback(50);render();
 assert.match(doc.getElementById("sleepWaveSelection").textContent,/无有效录音/);
 window.bodyTraceReceive({type:"sleep_analysis",id:"entire-gap",captured_in_app:true,background_dbfs:-42,
  threshold_dbfs:-37,detection_mode:"level",levels_dbfs:Array(20).fill(-96),
  peak_levels_dbfs:Array(20).fill(-96),short_levels_dbfs:Array(20).fill(-96),events:[]});
 render();
 assert.equal(doc.getElementById("sleepGapLegend").hidden,false,"Missing audio must remain explicitly visible");
 assert.ok(!paths.some(p=>p.color==="#e3cb8b"),"No faux line when there is no valid audio");
 const busyLevels=Array(120).fill(-38),busyPeaks=Array(120).fill(-27),busyShort=Array(120).fill(-37),busyLimits=Array(120).fill(-44);
 for(let i=0;i<40;i++)busyLevels[i]=busyPeaks[i]=busyShort[i]=-96,busyLimits[i]=-90;
 busyShort[68]=-47;
 window.bodyTraceReceive({type:"sleep_analysis",id:"busy-mic",captured_in_app:true,background_dbfs:-44,
  threshold_dbfs:-37,detection_mode:"ai",levels_dbfs:busyLevels,peak_levels_dbfs:busyPeaks,short_levels_dbfs:busyShort,
  live_loudness_limit_dbfs:busyLimits,events:[]});
 render();
 const focusAxis=window.BodyTraceSleepVisual.state();
 assert.equal(focusAxis.axisMin+focusAxis.backgroundDb,-50,"Default display uses quietest valid audio, not dummy -90 dBFS threshold");
 assert.ok(points("#70def2").every(p=>p[1]>90),"The recorded threshold cannot appear in the wide missing-audio block");
 assert.ok(!paths.some(p=>p.color==="#e3cb8b"),"Overview uses only a shaded gap, without implying a measurement");
 assert.equal(busyShort[10],-96);assert.equal(busyLimits[10],-90);
 window.bodyTraceReceive({type:"sleep_analysis",id:"density-click",background_dbfs:-44,
  threshold_dbfs:-37,detection_mode:"ai",ai_score_threshold:.60,
  levels_dbfs:values,short_levels_dbfs:values,ai_snore_scores:scores,events:[{start_sec:3595,end_sec:3597}]});
 render();
 const densityLabel=labels.find(l=>l.label==="鼾声密度");
 assert.ok(densityLabel);
 const mouse={clientX:175,clientY:densityLabel.y+13,pointerId:1,pointerType:"mouse"};
 handlers.get("pointerdown")(mouse);handlers.get("pointerup")(mouse);render();
 assert.equal(window.BodyTraceSleepVisual.state().span,600,"Touching the density lane opens ten-minute detail");
 assert.equal(window.BodyTraceSleepVisual.state().cursor,3600);
 assert.equal(doc.getElementById("sleepDensityLegend").hidden,false,"Density remains available on entry to ten-minute detail");
 assert.equal(doc.getElementById("sleepCandidateLegend").hidden,false,"Detailed candidate markers remain available beside density");
 assert.ok(dots.some(d=>d.color==="#ff6e81"),"Candidate event has a point marker");
 doc.getElementById("sleepLayerSnore").checked=false;window.BodyTraceSleepVisual.refreshLayers();render();
 assert.equal(doc.getElementById("sleepDensityLegend").hidden,true,"Only explicit layer off hides the strip");
 assert.equal(doc.getElementById("sleepCandidateLegend").hidden,true);
 doc.getElementById("sleepLayerSnore").checked=true;window.BodyTraceSleepVisual.refreshLayers();render();
 assert.equal(doc.getElementById("sleepDensityLegend").hidden,false);
 const calls=[];
 window.BodyTraceNative={sleepPlaySequence:(...args)=>calls.push(["play",...args]),sleepTogglePlaybackPause:id=>calls.push(["toggle",id]),sleepStopPlayback:()=>calls.push(["stop"])};
 const playback=(flags)=>window.bodyTraceReceive({type:"sleep_playback",id:"density-click",position_ms:3600123,...flags});
 doc.getElementById("sleepPlayTop").onclick();
 assert.equal(calls[0][0],"play");
 playback({playing:true});
 for(const id of ["sleepPlayTop","sleepPlaySelection"])assert.match(doc.getElementById(id).textContent,/暂停/);
 doc.getElementById("sleepPlaySelection").onclick();
 playback({playing:false,paused:true});
 for(const id of ["sleepPlayTop","sleepPlaySelection"])assert.match(doc.getElementById(id).textContent,/继续/);
 assert.equal(window.BodyTraceSleepVisual.state().playheadSeconds,3600.123);
 doc.getElementById("sleepPlayTop").onclick();
 assert.deepEqual(calls.slice(1),[["toggle","density-click"],["toggle","density-click"]]);
 const tapWave=(x)=>{const e={clientX:x,clientY:230,pointerId:2,pointerType:"mouse"};
  handlers.get("pointerdown")(e);handlers.get("pointerup")(e);};
 playback({playing:true});
 tapWave(95);
 const runningPick=window.BodyTraceSleepVisual.state().cursor;
 assert.notEqual(runningPick,3600);
 assert.equal(window.BodyTraceSleepVisual.state().playheadSeconds,-1);
 assert.deepEqual(calls.at(-1),["stop"],"Picking a point must only stop the old queue");
 playback({playing:true}); // Old native callback must not retake the transport.
 assert.equal(window.BodyTraceSleepVisual.state().playheadSeconds,-1);
 assert.match(doc.getElementById("sleepPlayTop").textContent,/从 .* 播放/);
 doc.getElementById("sleepPlayTop").onclick();
 assert.deepEqual(JSON.parse(calls.at(-1)[2]),[[runningPick,7200]]);
 playback({playing:false,paused:true});
 tapWave(215);
 const pausedPick=window.BodyTraceSleepVisual.state().cursor;
 assert.equal(window.BodyTraceSleepVisual.state().playheadSeconds,-1);
 assert.deepEqual(calls.at(-1),["stop"],"Paused selection never starts audio");
 doc.getElementById("sleepPlayTop").onclick();
 assert.deepEqual(JSON.parse(calls.at(-1)[2]),[[pausedPick,7200]]);
 playback({playing:false,paused:false});
 const beforeIdleTap=calls.length;
 tapWave(290);
 assert.equal(calls.length,beforeIdleTap,"Idle selection is silent");
 doc.getElementById("sleepPlayTop").onclick();

 // Long press and touch drag preview time without issuing playback commands.
 playback({playing:true});
 const touch=(event,x,y)=>handlers.get(event)({changedTouches:[{identifier:3,clientX:x,clientY:y}],cancelable:true,preventDefault(){}});
 const originalCursor=window.BodyTraceSleepVisual.state().cursor;
 const beforeDrag=calls.length;
 touch("touchstart",100,215);
 assert.equal(timers.size,1);for(const [id,cb] of [...timers]){timers.delete(id);cb();}
 const held=window.BodyTraceSleepVisual.state().cursor;
 assert.notEqual(held,originalCursor,"Long press moves the visible cursor before release");
 touch("touchmove",220,217);render();
 const dragged=window.BodyTraceSleepVisual.state().cursor;
 assert.ok(dragged>held,"Horizontal scrub follows the finger before release");
 assert.ok(labels.some(l=>l.label===window.BodyTraceSleepVisual.formatTime(dragged,"density-click")),
  "Exact time is rendered on the canvas before release");
 assert.equal(calls.length,beforeDrag,"Dragging must not call the native transport");
 touch("touchend",220,217);
 assert.deepEqual(calls.slice(beforeDrag),[["stop"]],"Touch release never starts the selected audio");
 const beforePan=window.BodyTraceSleepVisual.state();
 touch("touchstart",115,215);touch("touchmove",145,215);
 assert.equal(timers.size,0,"An immediate swipe cancels the hold timer");
 assert.ok(window.BodyTraceSleepVisual.state().start<beforePan.start,"Swipe pans toward earlier time");
 assert.equal(window.BodyTraceSleepVisual.state().cursor,dragged,"Pan must not scrub");
 touch("touchend",145,215);
 const afterPan=window.BodyTraceSleepVisual.state();
 touch("touchstart",115,215);touch("touchend",115,215);
 assert.equal(window.BodyTraceSleepVisual.state().cursor,dragged,"Brief tap must not scrub");
 assert.equal(window.BodyTraceSleepVisual.state().start,afterPan.start);
 touch("touchstart",115,215);
 for(const [id,cb] of [...timers]){timers.delete(id);cb();}
 touch("touchmove",145,215);
 assert.notEqual(window.BodyTraceSleepVisual.state().cursor,dragged);
 touch("touchcancel",145,215);
 assert.equal(window.BodyTraceSleepVisual.state().start,afterPan.start);
 assert.equal(window.BodyTraceSleepVisual.state().cursor,dragged);
 assert.equal(calls.length,beforeDrag+1,"Cancelled gestures leave the transport untouched");
 touch("touchstart",110,215);touch("touchmove",115,250);touch("touchend",115,250);
 assert.equal(window.BodyTraceSleepVisual.state().cursor,dragged,"Vertical page scroll does not change playback position");
 assert.equal(calls.length,beforeDrag+1);
 doc.getElementById("sleepPlayTop").onclick();
 assert.deepEqual(JSON.parse(calls.at(-1)[2]),[[dragged,7200]]);

  // Two real minutes separated by a 20-minute period without PCM. The right
  // edge remains real wall time and clicks still seek the compact media file.
  const t=Date.parse("2000-01-01T01:00:00+08:00"),data=Array(120).fill(-42);
  const frame={type:"sleep_analysis",id:"missing-wall-time",date_basis:"recorded_at",started_ms:t,
   captured_in_app:true,background_dbfs:-42,detection_mode:"level",threshold_dbfs:-35,
   levels_dbfs:data,peak_levels_dbfs:data,short_levels_dbfs:data,events:[],
   recording_breaks_v1:[{offset_ms:60000,gap_ms:1200000}]};
  window.bodyTraceReceive(frame);render();
  assert.equal(window.BodyTraceSleepVisual.state().wallSpan,1320);
  assert.equal(window.BodyTraceSleepVisual.state().seconds,120,"missing wall time never inflates media seconds");
  const band=bars.find(b=>b.color==="#22343c");assert.ok(band&&Math.abs(band.w-266*1200/1320)<1,"wall gap has its proportional canvas width");
  assert.ok(labels.some(l=>l.label==="01:22:00"),"rightmost tick is real clock time");
  assert.match(doc.getElementById("sleepTimeModeHint").textContent,/01:01:00–01:21:00 · 00:20:00/,"exact interruption interval and duration shown");
  assert.ok(labels.some(l=>l.label==="00:20:00"),"duration printed inside proportional gap");
  const beforeGapTap=calls.length;tapWave(175);render();
  assert.equal(window.BodyTraceSleepVisual.state().gapSelected,true);
  assert.match(doc.getElementById("sleepWaveSelection").textContent,/未录到音频.*00:20:00/);
  assert.equal(doc.getElementById("sleepPlayTop").disabled,true);
  assert.equal(calls.length,beforeGapTap,"never seek or play from missing audio");
  tapWave(302);render();
  assert.equal(window.BodyTraceSleepVisual.state().gapSelected,false);
  const chosen=window.BodyTraceSleepVisual.state().cursor;assert.ok(chosen>60&&chosen<120);
  doc.getElementById("sleepPlayTop").onclick();assert.deepEqual(JSON.parse(calls.at(-1)[2]),[[chosen,120]]);
  window.BodyTraceSleepVisual.setTimeMode("relative");render();
  assert.equal(window.BodyTraceSleepVisual.state().wallSpan,120,"relative audio mode keeps compact media time");
  window.BodyTraceSleepVisual.updateLive({...frame,id:"ongoing-gap",live:true,recording_breaks_v1:[],live_gap_ms:120000});render();
  assert.equal(window.BodyTraceSleepVisual.state().wallSpan,240,"ongoing missing tail advances without another PCM sample");
  window.BodyTraceSleepVisual.updateLive({...frame,id:"ongoing-gap",live:true,recording_breaks_v1:[{offset_ms:60000,gap_ms:120000}],live_gap_ms:0});render();
  assert.equal(window.BodyTraceSleepVisual.state().wallSpan,240,"closed gap replaces pending gap without double-counting");
  window.bodyTraceReceive({...frame,id:"initial-interruption",recording_breaks_v1:[{offset_ms:0,gap_ms:1200000}]});render();
  assert.equal(window.BodyTraceSleepVisual.state().wallSpan,1320,"initial missing audio remains visible");
  assert.match(doc.getElementById("sleepTimeModeHint").textContent,/01:00:00–01:20:00 · 00:20:00/);
  assert.ok(bars.some(b=>b.color==="#22343c"&&Math.abs(b.x-42)<1),"gap starts at left edge");
  assert.equal(data.length,120);
  const gapScores=Array(120).fill(.02);gapScores[59]=.9;gapScores[60]=.85;gapScores[61]=null;
  window.bodyTraceReceive({...frame,id:"density-wall",detection_mode:"ai",ai_score_threshold:.6,ai_snore_scores:gapScores});render();
  const strip=bars.filter(b=>b.h===18&&b.color==="#56636c");
  const densityGap=strip.find(b=>b.w>200);assert.ok(densityGap&&Math.abs(densityGap.w-266*1200/1320)<1,"Density shows the real interruption as missing, never as a hit");
  const hits=bars.filter(b=>b.h===18&&b.color.startsWith("rgba(247,130,157,"));
  assert.equal(hits.length,2,"Both sides of the gap retain their real scores");
  assert.ok(hits.every(b=>b.x+b.w<=densityGap.x+1e-6||b.x>=densityGap.x+densityGap.w-1e-6));
  assert.ok(strip.some(b=>b.w<2),"A missing individual score is visibly unknown");
  window.bodyTraceReceive({...frame,id:"density-no-threshold",detection_mode:"ai",ai_snore_scores:gapScores});render();
  assert.equal(doc.getElementById("sleepDensityLegend").hidden,false,"Missing threshold keeps a truthful unknown strip");
  assert.ok(!bars.some(b=>b.color.startsWith("rgba(247,130,157,")),"Never infer hits without an observed threshold");
  window.BodyTraceSleepVisual.setRecording(true);
 assert.equal(doc.getElementById("sleepPlayTop").disabled,true);
 assert.equal(doc.getElementById("sleepPlaySelection").disabled,true);

}

// Archived nights replay their own settings, preserve gaps and prefer native thresholds.
{
 const node=()=>({style:{},getContext:()=>({}),addEventListener(){},classList:{toggle(){}}});
 const window={addEventListener(){}};
 vm.runInNewContext(sleepVisualization,{window,document:{getElementById:node,querySelectorAll:()=>[]},requestAnimationFrame(){}});
 const settings=(rise,armed)=>({trigger_rule_version:6,threshold:.6,trigger_rise_db:rise,
  trigger_window_seconds:20,trigger_episodes:4,feedback_armed:armed});
 const frame={levels_dbfs:[-50,-40,-90,-30,-45],short_levels_dbfs:[-49,-37,-89,-28,-40],
  ai_snore_scores:[.1,.9,.1,.9,.9],recorded_loudness_validity:"QH?Hh",
  recorded_loudness_settings:[{second:0,settings:settings(6,true)},
   {second:3,settings:settings(9,true)},{second:4,settings:settings(9,false)}]};
 const calc=window.BodyTraceRecordedLoudness;
 assert.equal(JSON.stringify(calc(frame)),JSON.stringify({values:[-44,-44,null,-21,null],actual:false}));
 assert.equal(JSON.stringify(calc({...frame,live_loudness_limit_dbfs:[-41,null,null,-19,null]})),
  JSON.stringify({values:[-41,null,null,-19,null],actual:true}),"Do not overwrite recorded thresholds or fill native gaps");
 assert.equal(calc({...frame,recorded_loudness_validity:undefined}),null);
}

// Sleep UX regression: an imported document is analyzed once, stale status
// refreshes cannot reenable buttons, and cached waveforms require no second decode.
{
  const sleepNodes=new Map(), calls={decode:[],cached:[],delete:[]};
  function node(tag="div"){
    return {
      tagName:tag, value:"",textContent:"",children:[],hidden:false,disabled:false,style:{},selectedOptions:[],options:[],
      classList:{add(){},remove(){},toggle(){}},
      append(...items){this.children.push(...items)},
      replaceChildren(){this.children=[]},
      addEventListener(name,fn){this.handlers??={};this.handlers[name]=fn},
      focus(){},setAttribute(){},querySelectorAll(){return []}
    };
  }
  const el=id=>{
    if(!sleepNodes.has(id))sleepNodes.set(id,node());
    return sleepNodes.get(id);
  };
  el("sleepThreshold").value="-40";
  el("sleepMinSeconds").value="5";
  el("sleepGapSeconds").value="1";
  const sleepWindow={
    bodyTraceReceive(){},
    addEventListener(){},
    BodyTraceNative:{
      sleepAnalyze(...args){calls.decode.push(args)},
      sleepReadCached(...args){calls.cached.push(args)},
      sleepDelete(id){calls.delete.push(id)},
      sleepExport(id){calls.exported??=[];calls.exported.push(id)},
      sleepSetStartTime(...args){calls.dateUpdates??=[];calls.dateUpdates.push(args)},
      sleepStatus(){}
    }
  };
  const sleepContext={
    window:sleepWindow,
    document:{getElementById:el,createElement:node,querySelector:()=>node(),addEventListener(){}},
    setInterval(){},
    toast(){}
  };
  vm.runInNewContext(sleepJS,sleepContext);
  const input={id:"imported_doc",status:"completed",external_file:true,
    source:"saf-document",duration_ms:28800000,bytes:419430400,
    original_name:"8h.m4a",levels_cached:false,started_ms:1795090000000};
  sleepWindow.bodyTraceReceive({type:"sleep_imported",id:input.id,bytes:input.bytes});
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:false,sessions:[input]});
  assert.equal(calls.decode.length,1,"Import should start first analysis automatically");
  assert.equal(el("sleepAnalyze").disabled,true);
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:false,sessions:[input]});
  assert.equal(calls.decode.length,1,"Queued status must not restart analysis");
  assert.equal(el("sleepAnalyze").disabled,true,"Stale status must not unlock button");
  sleepWindow.bodyTraceReceive({type:"sleep_analysis_progress",
    id:input.id,percent:7,updated_ms:1795090000000});
  assert.equal(el("sleepAnalysisTrack").value,7);
  assert.equal(el("sleepAnalysisProgress").hidden,false);
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:true,analysis_id:input.id,analysis_percent:9,sessions:[input]});
  assert.equal(el("sleepAnalyze").disabled,true);
  // The service finished while the UI missed its tiny completion broadcast;
  // status + saved envelope must recover the chart without re-decoding M4A.
  const cached={...input,levels_cached:true};
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:false,sessions:[cached]});
  assert.equal(calls.cached.length,1,"Completed envelope should load from local cache");
  assert.equal(calls.decode.length,1,"Do not re-decode after completed work");
  assert.equal(el("sleepAnalyze").disabled,true,"Cache read should lock the button");
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:false,sessions:[cached]});
  assert.equal(calls.cached.length,1,"Concurrent status must not duplicate cache fetch");
  assert.equal(el("sleepAnalyze").disabled,true);
  const results={type:"sleep_analysis",id:input.id,started_ms:1795090000000,
    total_seconds:2,threshold_dbfs:-40,minimum_seconds:5,
    events:[],levels_dbfs:[-50,-20],peak_levels_dbfs:[-43,-10],
    short_levels_dbfs:[-49,-19],ai_snore_scores:[0.02,0.88],
    ai_model:"yamnet-classification-v1"};
  sleepWindow.bodyTraceReceive(results);
  assert.equal(el("sleepThreshold").value,"-48.0",
   "P20(-50 dBFS)+2 dB should be the adaptive default");
  assert.equal(sleepWindow.BodyTraceAudioFilter.estimateNoiseFloor([-45,-45,-45,-20,-5]),-45);
  assert.match(el("sleepBaselineLabel").textContent,/背景 -50.0 dBFS/);
  el("sleepThresholdUp").onclick();
  assert.equal(el("sleepThreshold").value,"-47.9");
  el("sleepThresholdDown").onclick();
  assert.equal(el("sleepThreshold").value,"-48.0");
  el("sleepThreshold").value="-15.5";
  el("sleepThreshold").handlers.input();
  assert.equal(el("sleepThreshold").value,"-15.5");
  el("sleepThresholdReset").onclick();
  assert.equal(el("sleepThreshold").value,"-48.0");
  assert.equal(el("sleepAnalysisProgress").hidden,true);
  assert.equal(el("sleepAnalyze").hidden,true);
  assert.equal(el("sleepAnalyzeHint").hidden,true,
   "No duplicate help text when cached results are available");
  assert.equal(el("sleepEditStartRow").hidden,false);
  assert.match(el("sleepTimeSourceHint").textContent,/没有可信的起始时间/);
  el("sleepEditStart").value="2026-11-21T23:00";
  el("sleepSaveStart").onclick();
  assert.deepEqual(calls.dateUpdates,[["imported_doc","2026-11-21T23:00"]]);
  sleepWindow.bodyTraceReceive({type:"sleep_start_updated",id:"imported_doc",
    started_ms:Date.UTC(2026,10,21,15,0,0)});
  assert.match(el("sleepSelectedFile").textContent,/手动确认时间/);
  assert.equal(calls.decode.length,1,"Changing time origin must NOT rerun AI");
  assert.equal(el("sleepDetectionMode").value,"ai",
   "AI scores should switch to the actual sound model by default");
  el("sleepAiHighRecall").onclick();
  assert.equal(el("sleepSnoreThreshold").value,"0.05");
  assert.equal(el("sleepMinSeconds").value,"1");
  assert.equal(el("sleepGapSeconds").value,"3");
  assert.equal(calls.decode.length,1,"Changing AI sensitivity must not re-decode M4A");
  assert.match(el("sleepSelectedFile").textContent,/400.00 MB/);
  el("sleepAiStandard").onclick();
  assert.equal(el("sleepSnoreThreshold").value,"0.15");
  assert.equal(el("sleepMinSeconds").value,"2");
  assert.equal(calls.decode.length,1);
  el("sleepMinSeconds").value="1";
  el("sleepMinSeconds").handlers.input();
  assert.equal(sleepWindow.BodyTraceAudioFilter.detectSnoreEvents(
   [0.02,0.88],0.15,1,3).length,1);
  el("sleepMinSeconds").value="5";
  el("sleepAnalyze").onclick();
  assert.equal(calls.cached.length,2,"Refilter must reuse the local envelope");
  assert.equal(calls.decode.length,1);
  assert.equal(el("sleepAnalyze").disabled,true);
  sleepWindow.bodyTraceReceive(results);
  assert.match(el("sleepInterventionNote").textContent,/无法回溯/);
  assert.equal(el("sleepInterventionCount").textContent,"无日志");
  // External removal is a two-tap confirmation and never a content-URI delete.
  function deleteControl(){
    const card=el("sleepHistory").children[0];
    return card.children.at(-1).children[1];
  }
  assert.match(deleteControl().textContent,/保留原文件/);
  deleteControl().onclick();
  assert.match(deleteControl().textContent,/确认移出/);
  deleteControl().onclick();
  assert.deepEqual(calls.delete,["imported_doc"]);
  // Distinguish an App-owned M4A from an externally referenced audio file:
  // show saved bytes at the top and offer an explicit SAF export action.
  const owned={id:"recorded_doc",status:"completed",source:"local-microphone",
   started_ms:1795090000000,ended_ms:1795090010000,duration_ms:10000,
   bytes:30240,levels_cached:true};
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,
    analysis_running:false,sessions:[owned]});
  // A newly selected cache is read without decoding. It already has a local file.
  el("sleepSessionSelect").value=owned.id;
  el("sleepSessionSelect").handlers.change();
  assert.equal(calls.decode.length,1,
   "Selecting a cached local recording must not trigger second model inference");
  assert.equal(calls.cached.length,3);
  assert.match(el("sleepSelectedFile").textContent,/0.03 MB/);
  const ownedActions=el("sleepHistory").children[0].children.at(-1).children;
  const exportButton=ownedActions.find(button=>button.textContent==="导出 M4A 到手机");
  assert.ok(exportButton,"App-owned recordings must support explicit file export");
  exportButton.onclick();
  assert.deepEqual(calls.exported,["recorded_doc"]);
  sleepWindow.bodyTraceReceive({type:"sleep_recording_finished",id:owned.id,
    saved:true,bytes:30240,duration_ms:10000});
  assert.match(el("sleepRecordingResult").textContent,/已保存在 APP 本机存储/);
  const stamp=(day,h,m,s)=>new Date(2026,11,day,h,m,s).getTime();
  calls.located=[];calls.flips=[];
  sleepWindow.BodyTraceSleepVisual={focusActualCue:event=>calls.located.push(event),focusFeedback:sec=>calls.flips.push(sec)};
  const actualEvents=[
    {kind:"cue",time_ms:stamp(7,0,0,3),offset_ms:7800,detector_offset_ms:6000,sound_enabled:true,vibration:true},
    {kind:"planned",time_ms:stamp(7,0,0,1),offset_ms:6000},
    {kind:"preview",time_ms:stamp(7,0,0,1),offset_ms:6500},
    {kind:"execution_failed",time_ms:stamp(7,0,0,5),offset_ms:9500},
    {kind:"cue",time_ms:stamp(6,23,59,58),offset_ms:2300,sound_enabled:false,vibration:true},
    {kind:"cue",time_ms:stamp(7,0,0,0),offset_ms:5000,sound_enabled:false,vibration:false},
    {kind:"cue",offset_ms:9100,sound_enabled:true,vibration:false},
    {kind:"phone_flip",offset_ms:8200,time_ms:stamp(7,0,0,4),direction:"face_up",screen_off:true},
    {kind:"phone_flip",offset_ms:3200,time_ms:stamp(6,23,59,59),direction:"face_down",screen_off:false},
    {kind:"phone_flip_monitor",offset_ms:20,available:true}
  ];
  el("sleepTimeMode").value="relative";
  sleepWindow.bodyTraceReceive({...results,id:owned.id,levels_dbfs:Array(12).fill(-40),feedback_journal_version:1,feedback_events:actualEvents});
  const times=el("sleepInterventionList").children;
  assert.equal(el("sleepInterventionTimes").hidden,false);
  assert.equal(el("sleepInterventionCount").textContent,"3 次");
  assert.deepEqual(times.map(row=>row.children[0].children.map(e=>e.textContent)),[
   ["2026/12/06 23:59:58","振动"],
   ["2026/12/07 00:00:03","提示音＋振动"],
   ["未记录钟表时间","提示音"]
  ],"Across midnight, use logged wall time, not the graph time mode or revised start");
  times[1].children[1].onclick();
  assert.equal(calls.located[0].detector_offset_ms,6000,"Forward the full cue including detector timestamp");
  times[0].children[1].onclick();
  assert.equal(calls.located[1].offset_ms,2300,"Old cues without detector offsets can still locate playback");
  assert.equal(calls.decode.length,1,"Listing cues must not re-analyze the recording");
  assert.equal(el("sleepPhoneFlipCount").textContent,"2 次");
  const flips=el("sleepPhoneFlipList").children;
  assert.deepEqual(flips.map(row=>row.children[0].children[1].textContent),
   ["翻到屏幕朝下 · 亮屏","翻到屏幕朝上 · 熄屏"]);
  flips[0].children[1].onclick();
  assert.deepEqual(calls.flips,[3.2]);
  sleepWindow.bodyTraceReceive({...results,id:owned.id,levels_dbfs:Array(12).fill(-40),feedback_journal_version:1,
   feedback_events:[{kind:"phone_flip_monitor",offset_ms:20,available:true}]});
  assert.equal(el("sleepPhoneFlipCount").textContent,"0 次");
  assert.match(el("sleepPhoneFlipNote").textContent,/没有记录到翻转/);

  const recovered={...owned,id:"live_recovered",levels_cached:false,live_cache_available:true};
  sleepWindow.bodyTraceReceive({type:"sleep_recording_finished",id:recovered.id,saved:true});
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[recovered]});
  assert.equal(calls.cached.at(-1)[0],recovered.id,"Finalized partial live trace is used immediately");
  sleepWindow.bodyTraceReceive({...results,id:recovered.id,analysis_source:"live_pcm",
   ai_snore_scores:[null,.88],ai_speech_scores:[null,.1],
   live_analysis_v1:{missing_seconds:1,feedback_masked_seconds:1}});
  assert.match(el("sleepAnalyzeHint").textContent,/1 秒反馈已排除/);
  assert.equal(el("sleepAnalyze").hidden,true,"Expected feedback masking needs no repair");
  assert.equal(calls.decode.length,1,"Feedback-masked score must never restart overnight decoding");
  sleepWindow.bodyTraceReceive({...results,id:recovered.id,analysis_source:"live_pcm",
   ai_snore_scores:[null,.88],live_analysis_v1:{missing_seconds:1,feedback_masked_seconds:0}});
  assert.match(el("sleepAnalyzeHint").textContent,/1 秒无 AI 数据/);
  assert.equal(calls.decode.length,1,"Unexpected score gaps are reported without automatic decoding");
  el("sleepAnalyze").onclick();
  assert.equal(calls.decode.length,2,"Explicit repair of an unexpected gap can decode");
  sleepWindow.bodyTraceReceive({...results,id:recovered.id,analysis_source:"offline_decoded"});
  const noCache={...owned,id:"uncached_native",levels_cached:false};
  sleepWindow.bodyTraceReceive({type:"sleep_recording_finished",id:noCache.id,saved:true});
  sleepWindow.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[noCache]});
  assert.equal(calls.decode.length,2,"Local recording without a usable trace is also manual-only");
  assert.match(el("sleepAnalyzeHint").textContent,/无预存分析结果/);
  const simulation=[];
  let currentThreshold=.27;
  sleepWindow.BodyTraceNative.sleepReplaySettingsForPreview=()=>JSON.stringify({window:20,count:4,ai:currentThreshold,rise:6,repeat:60});
  sleepWindow.BodyTraceNative.sleepReplayPreview=raw=>{
   simulation.push(JSON.parse(raw));return JSON.stringify({markers:[],hits:[],limits:[],floors:[]});
  };
  sleepWindow.bodyTraceReceive({...results,id:noCache.id,analysis_source:"offline_decoded"});
  currentThreshold=.42;
  el("sleepReplayLoad").onclick();
  assert.equal(simulation.at(-1).ai,.42,"One-tap refresh reads saved current settings");
  assert.deepEqual(simulation.at(-1).scores,[.02,.88],"Refresh reuses saved scores rather than opening audio");
  assert.equal(calls.decode.length,2,"Refreshing replay never schedules an audio decode");
 // Replay errors must not remove independently recorded actual interventions
 // or keep stale predicted stimulus counts and derived before/after metrics.
 const previews=[],mutations=[];
 sleepWindow.BodyTraceSleepVisual.setReplayPreview=(id,data)=>previews.push({id,data});
 for(const name of ["sleepStart","sleepStop","sleepPlay","sleepPlaySequence","sleepFeedbackSave","sleepFeedbackStart","sleepFeedbackStop","sleepFeedbackPreview"])
   sleepWindow.BodyTraceNative[name]=()=>mutations.push(name);
 sleepContext.setTimeout=fn=>{fn();return 1;};sleepContext.clearTimeout=()=>{};
 sleepWindow.BodyTraceNative.sleepReplayPreview=raw=>{
  const p=JSON.parse(raw);
  return JSON.stringify(p.ai>.7?{error:"fixture failure"}:p.ai>.65?{markers:[],hits:null}:
   {markers:[{second:0,planned_sound_copies:1}],hits:[0],limits:[-50,-50],floors:[-56,-56]});
 };
 const cue={kind:"cue",offset_ms:1000,sound_enabled:true,parameters:{trial_id:"fixture-only"}};
 sleepWindow.bodyTraceReceive({...results,id:noCache.id,analysis_source:"offline_decoded",feedback_journal_version:1,feedback_events:[cue]});
 el("sleepReplayLoad").onclick();
 const rows=()=>el("sleepReplayList").children;
 const actual=()=>rows().filter(row=>row.children[0].children[0].textContent.includes("实际"));
 assert.equal(rows().length,2,"one actual and one synthetic row");assert.equal(actual().length,1);
 assert.equal(actual()[0].children[0].children.length,2,"comparison detail exists only with valid simulation");
 for(const value of ["","0.67","0.77"]){
  el("sleepReplayAI").value=value;el("sleepReplayAI").oninput();
  assert.equal(rows().length,1,"invalid input, malformed result or native error preserves just the actual row");
  assert.equal(actual().length,1);assert.equal(actual()[0].children[0].children.length,1,"no stale comparison metrics");
  assert.equal(previews.at(-1).data.status,"unavailable");assert.equal(el("sleepInterventionCount").textContent,"1 次");
 }
 el("sleepReplayLoad").onclick();assert.equal(rows().length,2);assert.equal(actual().length,1);
 // Independent log availability: inaccessible history must never become an
 // assertion of zero real cues, including while simulation is unavailable.
 for(const [extra,expected] of [
  [{feedback_events:[]},/实际 无日志，无法判断/],
  [{feedback_journal_version:1,feedback_events:[]},/实际 0 次/],
  [{feedback_journal_error:"fixture",feedback_events:[]},/实际 日志读取失败/],
  [{feedback_journal_error:"fixture",feedback_events:[cue]},/实际 1 次（日志不完整）/]
 ]){
  sleepWindow.bodyTraceReceive({...results,id:noCache.id,analysis_source:"offline_decoded",...extra});
  el("sleepReplayLoad").onclick();assert.match(el("sleepReplayStatus").textContent,expected);
  el("sleepReplayAI").value="";el("sleepReplayAI").oninput();assert.match(el("sleepReplayStatus").textContent,expected);
 }
 assert.deepEqual(mutations,[],"replay failures and refreshes must not write settings or operate the recorder/player");
 assert.equal(calls.decode.length,2,"replay recovery is cache-only");
  console.log("Sleep UX tests passed: live cache, manual recovery, and automatic import analysis.");
}

// Background estimator is tested directly from the production function.
{
 const source=sleepJS.slice(sleepJS.indexOf("function estimateNoiseFloor("),sleepJS.indexOf("function noiseFloor()"));
 const estimate=vm.runInNewContext(source+"\n estimateNoiseFloor");
 const levels=[...Array(100).fill(-96),null,-46,-44,-42,-40,-38];
 const peaks=levels.map(v=>v===-96?-96:v===null?null:v+4);
 assert.equal(estimate(levels,peaks,levels,true),-46);
 assert.equal(estimate([null,null]),null);
 assert.equal(estimate([-90,-89,-88]),-90);
 assert.equal(estimate(Array(10).fill(-96),Array(10).fill(-96),Array(10).fill(-96),true),null);
 assert.equal(estimate(Array(10).fill(-96),Array(10).fill(-96),Array(10).fill(-96),false),-96);
}


// Auto-recovery settings and heartbeat timeline use the production control,
// with a synthetic local-only bridge and no microphone APIs.
{
 const start=sleepJS.indexOf(' // Read the durable Android setting');
 const end=sleepJS.indexOf(' let activeNightId=',start);
 assert.ok(start>=0&&end>start);
 class Element {
  constructor(){this.handlers={};this.children=[];this.dataset={}; this.classList={contains:()=>true};}
  addEventListener(name,fn){this.handlers[name]=fn;}
  querySelector(){return this.summary??=new Element();}
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=children;}
 }
 const nodes=new Map();
 const $=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
 const document={hidden:false,createElement:()=>new Element()};
 const vmContext={$,document,sleepView:"browser",setInterval:()=>null};
 const time=Date.UTC(2026,11,20,14,30,17);
 const entries=Array.from({length:12},(_,i)=>({time_ms:time+i*300000,kind:i===9?"fault":i===10?"resumed":"ok",
  capture:i===11?"no_audio":"audio",detail:i===11?"<b>麦克风被占用</b>":""}));
 let stored=false,refuse=false,reads=0,requested=[];
 let native={sleepAutoRecoveryStatus(){
  reads++;return JSON.stringify({enabled:stored,interval_minutes:5,entries});
 },sleepSetAutoRecovery(enabled){
  requested.push(enabled);if(!refuse)stored=enabled;
  return JSON.stringify({enabled:stored,interval_minutes:5,entries});
 }};
 vmContext.bridge=()=>native;
 const app=vm.runInNewContext(sleepJS.slice(start,end)+"\n({refreshAutoRecovery})",vmContext);
 app.refreshAutoRecovery(true);
 const toggle=$("sleepAutoRecoveryEnabled"),list=$("sleepAutoRecoveryEntries"),more=$("sleepAutoRecoveryMore");
 assert.equal(toggle.checked,false);
 assert.equal(toggle.disabled,false);
 assert.equal(list.children.length,8);
 assert.equal(list.children[0].children[0].dateTime,new Date(time+11*300000).toISOString());
 assert.match(list.children[0].children[0].textContent,/^2026-12-\d\d \d\d:\d\d:17$/);
 assert.equal(list.children[0].children[1].textContent,"服务在线");
 assert.equal(list.children[0].children[2].textContent," · 无录音 · <b>麦克风被占用</b>");
 assert.match($("sleepAutoRecoveryLogHint").textContent,/服务可能在线但没有录音/);
 assert.equal(list.children[1].children[1].textContent,"已续录");
 assert.equal(list.children[2].children[1].textContent,"心跳异常");
 assert.equal(more.hidden,false);
 more.handlers.click();
 assert.equal(list.children.length,12);
 assert.equal(more.hidden,true);
 toggle.checked=true;toggle.handlers.change();
 assert.deepEqual(requested,[true]);
 assert.equal(toggle.checked,true);
 refuse=true;toggle.checked=false;toggle.handlers.change();
 assert.equal(toggle.checked,true);
 assert.match($("sleepAutoRecoveryState").textContent,/未能保存/);
 refuse=false;toggle.checked=false;toggle.handlers.change();
 assert.equal(toggle.checked,false);
 assert.equal(list.children.length,12,"Turning off recovery does not erase the local history");
 const prev=reads;
 document.hidden=true;app.refreshAutoRecovery(true);
 assert.equal(reads,prev,"No native polling against a hidden document");
 document.hidden=false;native={};app.refreshAutoRecovery(true);
 assert.equal(toggle.disabled,true);
 assert.match($("sleepAutoRecoveryState").textContent,/新版 APK/);
 console.log("Auto-recovery UI tests passed: native state, offline fallback, dated heartbeat and audio status.");
}


// Native recording progress states must not render a false healthy indicator.
{
 const src=sleepJS.slice(sleepJS.indexOf(' let nativeCaptureWarning='),sleepJS.indexOf(' function renderQuickSnore('));
 const el={textContent:"",classList:{toggle(){}}};
 const state={nightFrame:{sample_count:0},nightWarning:"",recording:true,stopTimer:0,startMessage:"",$:()=>el};
 const app=vm.runInNewContext(src+"\n({applyCaptureNotice,renderRecorderStatus})",state);
 for(const [capture_state,expected] of [["starting",/等待音频/],["suppressed",/暂时静音/],["recovering",/设备失效/],["waiting",/原会话等待恢复/],["silent",/静音采样/],["recording",/^录音中$/]]){
  app.applyCaptureNotice({recording:true,capture_state});app.renderRecorderStatus();assert.match(el.textContent,expected);
 }
 state.recording=false;
 app.applyCaptureNotice({recording:false,capture_state:"recovering"});app.renderRecorderStatus();assert.equal(el.textContent,"未录音");
 console.log("Recorder status: startup, system silencing, missing frames, recovery and idle differ.");
}
