/* Interactive, cached one-second RMS/peak audio explorer.
 * Never load source PCM into WebView. Android keeps the original M4A and caches
 * one-second envelopes locally. Filtering and chart gestures are JS only.
 */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const canvas=$("sleepWaveCanvas"),panel=$("sleepVisualization");
 const context=canvas.getContext("2d");
 const COLORS={background:"#102127",peak:"#8297a9",rms:"#65d6b2",
  grid:"#334952",event:"#e87e8c",text:"#b1c9ce",threshold:"#ff536d"};
 const clamp=(v,low,high)=>Math.max(low,Math.min(high,v));
 const pad=n=>String(Math.floor(n)).padStart(2,"0");
 const relative=sec=>{
  const t=Math.max(0,Math.floor(sec));
  return pad(Math.floor(t/3600))+":"+pad(Math.floor(t%3600/60))+":"+pad(t%60);
 };
 let result=null,windowStart=0,windowSpan=0,cursor=-1,paintPending=false,selectedGap=null;
 let replayPreview=null;
 // "all" expands from start, a positive span follows the right edge. A
 // manual gesture or navigation holds the reviewed interval in place.
 let liveFollow=null;
 const sessionReplay=()=>replayPreview&&result?.id===replayPreview.id?replayPreview:null;
 const layers={
  level:"sleepLayerLoudness",gate:"sleepLayerThreshold",snore:"sleepLayerSnore",
  actual:"sleepShowFeedbackMarkers",simulation:"sleepShowReplayMarkers",ai:"sleepLayerAi"
 };
 if($("sleepLayerReview"))layers.review="sleepLayerReview";
 const layer=name=>$(layers[name])?.checked!==false;
 const activeReplay=()=>layer("simulation")&&sessionReplay()?.status==="ready"?sessionReplay():null;
 // Density and detailed event markers share the user-controlled snore layer.
 const densityVisible=()=>layer("snore")&&result?.detection_mode==="ai"&&aiMode();
 const candidatesVisible=()=>layer("snore")&&(!densityVisible()||windowSpan<3600);
 const aiVisible=()=>layer("ai")&&aiMode();
 let selectedCue=null,overviewCues=[],actualLaneBounds=null;
 const actualCues=()=>(result?.feedback_events||[]).filter(e=>e?.kind==="cue"&&
  Number.isFinite(e.offset_ms)&&e.offset_ms>=0&&(e.sound_enabled!==false||e.vibration===true));
 const actualVisible=()=>layer("actual")&&(!!result?.feedback_journal_version||actualCues().length>0);
 const simulationVisible=()=>layer("simulation")&&!!sessionReplay();
 const outputLaneCount=()=>Number(actualVisible())+Number(simulationVisible());
 const chartExtra=()=>outputLaneCount()*39+(aiVisible()?101:0)+(densityVisible()?46:0);
 function setReplayPreview(id,data){
  replayPreview=data?{id,status:"ready",...data}:null;
  if(cursor>=0&&result?.id===id)showCursor(cursor,true,true);
  schedule();
 }
 // Legacy reconstruction: same V6 floor update and recorded input validity.
 // Do not use today's settings, the P20 reference, or the simulated output mask.
 function recordedLoudness(frame){
  const n=frame?.levels_dbfs?.length||0, live=frame?.live_loudness_limit_dbfs;
  if(Array.isArray(live)&&live.length===n&&live.some(Number.isFinite))return {values:live,actual:true};
  const validity=frame?.recorded_loudness_validity, settings=frame?.recorded_loudness_settings;
  const rms=frame?.levels_dbfs,short=frame?.short_levels_dbfs,score=frame?.ai_snore_scores;
  if(typeof validity!=="string"||!Array.isArray(settings)||!settings.length||short?.length!==n||score?.length!==n)return null;
  const changes=settings.filter(e=>Number.isInteger(e?.second)&&e.second>=0).slice().sort((a,b)=>a.second-b.second);
  let at=0,key="",floor=null,c=null;
  const values=Array(n).fill(null);
  for(let i=0;i<n;i++){
   while(at<changes.length&&changes[at].second<=i){
    c=changes[at++].settings;
    const next=JSON.stringify([c?.feedback_armed,c?.threshold,c?.trigger_rise_db,c?.trigger_window_seconds,c?.trigger_episodes]);
    if(next!==key){floor=null;key=next;}
   }
   if(c?.trigger_rule_version!==6||typeof c.feedback_armed!=="boolean"||
      !Number.isFinite(c.threshold)||!Number.isFinite(c.trigger_rise_db)||
      !/[HQhq]/.test(validity[i]||"")||![rms[i],short[i],score[i]].every(Number.isFinite))continue;
   if(floor===null)floor=rms[i];
   if(c.feedback_armed)values[i]=Math.max(-90,floor+c.trigger_rise_db);
   if(score[i]<c.threshold)floor=clamp(floor+(rms[i]-floor)*(rms[i]<floor?.45:.02),-96,0);
  }
  return values.some(Number.isFinite)?{values,actual:false}:null;
 }
 window.BodyTraceRecordedLoudness=recordedLoudness;
 let recordingThreshold=null;
 const timeModeById=new Map();
 let timeAxisMode="relative";
 let playheadSeconds=-1,playheadActive=false,followPlayback=true;
 let playbackMode="idle",captureActive=false,audioAvailable=true,selectionPending=false;
 function renderTransport(){
  const action=playbackMode==="paused"?"继续":playbackMode==="idle"?"播放":"暂停";
  for(const id of ["sleepPlayTop","sleepPlaySelection"]){
   const btn=$(id);if(!btn)continue;
   btn.disabled=!result||!total()||captureActive||!audioAvailable||!!selectedGap;
   const label=selectionPending&&cursor>=0?"从 "+stamp(cursor)+" 播放":action;
   btn.textContent=captureActive?"录音中 · 不可回听":(action==="暂停"&&!selectionPending?"Ⅱ":"▶")+" "+label;
   btn.setAttribute("aria-label",captureActive?"录音中不可回听":label+"录音回听");
  }
 }
 function resetTransport(){
  selectionPending=false;selectedGap=null;playbackMode="idle";playheadSeconds=-1;playheadActive=false;renderTransport();schedule();
 }
 function togglePlayback(){
  if(!result||captureActive||!audioAvailable||selectedGap)return;
  if(selectionPending||playbackMode==="idle"){playFromCursor();return;}
  const native=window.BodyTraceNative;
  if(native?.sleepTogglePlaybackPause)native.sleepTogglePlaybackPause(result.id);
  else if(playbackMode!=="paused")native?.sleepStopPlayback?.();
 }
 const axisById=new Map();
 let axisMin=-10,axisMax=25,backgroundDb=-40;
 // Also used by the live recording summary's independent relative scale.
 function quantile(values,p){
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
  return sorted.length?sorted[Math.floor((sorted.length-1)*p)]:null;
 }
 let axisWindow=null;
 function initializeAxis(evt){
  backgroundDb=Number.isFinite(evt.background_dbfs)?evt.background_dbfs:0;
  axisWindow=null;
 }
 function visibleAudioAxis(short,gaps){
  const manual=axisById.get(result.id);
  if(manual){axisMin=manual.low;axisMax=manual.high;return;}
  const from=Math.max(0,Math.floor(windowStart)),to=Math.min(short.length,Math.ceil(windowStart+windowSpan));
  if(axisWindow?.short===short&&axisWindow.mask===gaps.mask&&axisWindow.from===from&&axisWindow.to===to){
   axisMin=axisWindow.low;axisMax=axisWindow.high;return;
  }
  let min=Infinity,max=-Infinity;
  for(let i=from;i<to;i++){
   const v=short[i];
   if(gaps.mask[i]||!Number.isFinite(v))continue;
   min=Math.min(min,v);max=Math.max(max,v);
  }
  // The dB range is derived only from measured sound, never from thresholds
  // or the recorder's missing-audio floor. Leave a little readable margin.
  const lower=Number.isFinite(min)?Math.floor((min-2)/5)*5:Math.floor((backgroundDb-4)/5)*5;
  const upper=Number.isFinite(max)?Math.min(0,Math.ceil((max+2)/5)*5):Math.min(0,lower+15);
  axisMax=upper-backgroundDb;axisMin=Math.min(lower,upper-10)-backgroundDb;
  axisWindow={short,mask:gaps.mask,from,to,low:axisMin,high:axisMax};
 }
 function adjustAxis(low,high){
  if(!result||!Number.isFinite(low)||!Number.isFinite(high))return;
  const span=high-low;
  if(span<4||span>125)return;
  axisMin=low;axisMax=high;
  axisById.set(result.id,{low,high});
  schedule();
 }
 let lastTap={at:0,x:0},gesture=null,gestureHadMultiple=false,holdTimer=null,scrubOrigin=null;
 const pointers=new Map();
 const total=()=>Array.isArray(result?.levels_dbfs)?result.levels_dbfs.length:0;
 const rms=()=>result?.levels_dbfs||[];
 const peaks=()=>result?.peak_levels_dbfs||[];
 const shortRms=()=>Array.isArray(result?.short_levels_dbfs)&&
  result.short_levels_dbfs.length===rms().length?result.short_levels_dbfs:rms();
 const events=()=>Array.isArray(result?.events)?result.events:[];
 const aiMode=()=>{
  const scores=result?.detection_mode==="speech"?
   result?.ai_speech_scores:result?.detection_mode==="ai"?result?.ai_snore_scores:null;
  return Array.isArray(scores)&&scores.length===total();
 };
 const aiScores=()=>!aiMode()?[]:result.detection_mode==="speech"?
  result.ai_speech_scores:result.ai_snore_scores;
 function hasRecordingStart(){
  return !!result&&result.date_basis!=="imported_at"&&
   Number.isFinite(Number(result.started_ms))&&Number(result.started_ms)>0;
 }
 function breakMap(frame,includePending=false){
  const n=frame?.levels_dbfs?.length||0;
  const items=(frame?.recording_breaks_v1||[]).filter(g=>Number.isFinite(g?.offset_ms)&&g.offset_ms>=0&&Number.isFinite(g.gap_ms)&&g.gap_ms>0)
   .map(g=>({at:g.offset_ms/1000,duration:g.gap_ms/1000,pending:false,clockChanged:g.clock_changed===true}));
  if(includePending&&frame?.live&&Number.isFinite(frame.live_gap_ms)&&frame.live_gap_ms>=5000)
   items.push({at:n,duration:frame.live_gap_ms/1000,pending:true});
  items.sort((a,b)=>a.at-b.at);
  let added=0;
  return items.map(g=>{const a=g.at+added;added+=g.duration;return {...g,start:a,end:a+g.duration};});
 }
 function wallOffset(sec,items,includeEqual=true){
  let wall=sec;
  for(const g of items)if(g.at<sec||(includeEqual&&g.at===sec))wall+=g.duration;
  return wall;
 }
 function mediaAt(wall,items){
  let removed=0;
  for(const g of items){
   if(wall<g.start)break;
   if(wall<g.end)return {sec:g.at,gap:g};
   removed+=g.duration;
  }
  return {sec:wall-removed,gap:null};
 }
 function recordingWall(sec){
  return Number(result.started_ms)+wallOffset(sec,breakMap(result))*1000;
 }
 function clockStamp(wall){
  return new Date(wall).toLocaleTimeString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false,hour:"2-digit",minute:"2-digit",second:"2-digit"});
 }
 // Clock mode shows continuous wall time; recordings and playback remain compact media time.
 function timelineGeometry(){
  const items=timeAxisMode==="clock"&&hasRecordingStart()?breakMap(result,true):[];
  const start=wallOffset(windowStart,items,false),end=wallOffset(windowStart+windowSpan,items,true);
  return {items,start,end,span:Math.max(.001,end-start)};
 }
 function stamp(sec){
  if(timeAxisMode!=="clock"||!hasRecordingStart())return "+"+relative(sec);
  return clockStamp(recordingWall(sec));
 }
 function updateTimeModeLabel(){
  $("sleepTimeMode").value=timeAxisMode;
  const basis=result?.date_basis;
  const warning=!hasRecordingStart()?
   "录制起点未知 · 可展开校正时间":
   timeAxisMode==="clock"&&basis==="media_date_unverified"?
    "媒体日期可能是结束时间":
   timeAxisMode==="clock"&&basis==="filename_inferred"?
    "开始时间由文件名推断":
   "";
  const breaks=breakMap(result,true).map(g=>{
   const period=hasRecordingStart()&&!g.clockChanged?clockStamp(Number(result.started_ms)+g.start*1000)+"–"+clockStamp(Number(result.started_ms)+g.end*1000):"+"+relative(g.at);
   return (g.pending?"正在中断 ":"录音中断 ")+period+" · "+relative(g.duration);
  });
  if((result?.recording_breaks_v1||[]).some(g=>g.clock_changed))breaks.push("系统时间有变化，绝对时刻可能不准确");
  const hint=[warning,...breaks].filter(Boolean).join("；");
  $("sleepTimeModeHint").textContent=hint;
  $("sleepTimeModeHint").hidden=!hint;
 }
 function setTimeMode(mode){
  if(mode==="clock"&&!hasRecordingStart()){
   timeAxisMode="relative";
  }else timeAxisMode=mode==="relative"?"relative":"clock";
  if(selectedGap){selectedGap=null;selectionPending=false;$("sleepWaveSelection").textContent="";renderTransport();}
  if(result)timeModeById.set(result.id,timeAxisMode);
  updateTimeModeLabel();
  refreshFilters();
  window.BodyTraceSleepRenderEvents?.();
 }
 function plotSize(){
  const width=Math.max(240,Math.round(canvas.getBoundingClientRect().width||320));
  const extra=chartExtra();
  return {width,left:42,right:width-12,top:15+extra,bottom:174+extra,
   plotWidth:width-54};
 }
 function pointAt(x){
  const {left,plotWidth}=plotSize(),g=timelineGeometry();
  const wall=g.start+clamp((x-left)/plotWidth,0,1)*g.span;
  const p=mediaAt(wall,g.items);
  return {sec:clamp(p.sec,0,total()),gap:p.gap,wall};
 }
 function secAt(x){return pointAt(x).sec;}
 function selectGap(p){
  selectedGap=p;selectedCue=null;cursor=-1;renderCueDetails();selectionPending=false;
  $("sleepWaveSelection").textContent=clockStamp(Number(result.started_ms)+p.wall*1000)+" · 未录到音频（不可回听） · 中断 "+relative(p.gap.duration);
  $("sleepFocusSelection").disabled=true;renderTransport();schedule();
 }
 function finishGapSelection(){
  if(captureActive||!audioAvailable)return;
  selectionPending=true;
  const wasPlaying=playbackMode!=="idle";
  playbackMode="idle";playheadActive=false;playheadSeconds=-1;
  if(wasPlaying)window.BodyTraceNative?.sleepStopPlayback?.();
  renderTransport();schedule();
 }
 function schedule(){
  if(paintPending)return;
  paintPending=true;
  requestAnimationFrame(()=>{paintPending=false;draw();});
 }
 // Keep first/last and both extrema of each visible bucket in time order.
 // Missing data breaks the line even inside a bucket. At full resolution every
 // original sample is drawn, and no stored sample or threshold is modified.
 function drawTrend(ctx,{value,yAt,left,plotWidth,start,span,length,color,width=1,mapX=null,breakAt=null}){
  const from=Math.max(0,Math.floor(start)),to=Math.min(length,Math.ceil(start+span));
  const stride=Math.max(1,Math.ceil((to-from)/Math.max(1,Math.floor(plotWidth/4))));
  ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineJoin="round";ctx.lineCap="round";
  ctx.beginPath();let connected=false;
  const emit=({i,v})=>{
   const x=mapX?mapX(i+.5):left+clamp((i+.5-start)/span,0,1)*plotWidth,y=yAt(v);
   if(connected)ctx.lineTo(x,y);else ctx.moveTo(x,y);connected=true;
  };
  for(let a=from;a<to;a+=stride){
   let first=null,last=null,low=null,high=null;
   const flush=()=>{
    if(!first)return;
    let previous=-1;
    for(const point of [first,low,high,last].sort((p,q)=>p.i-q.i)){
     if(point.i!==previous)emit(point);
     previous=point.i;
    }
    first=last=low=high=null;
   };
   for(let i=a;i<Math.min(to,a+stride);i++){
    if(breakAt?.(i)){flush();connected=false;}
    const raw=value(i),v=Number(raw);
    if(raw==null||!Number.isFinite(v)){flush();connected=false;continue;}
    const point={i,v};
    if(!first)first=low=high=point;
    if(v<low.v)low=point;
    if(v>high.v)high=point;
    last=point;
   }
   flush();
  }
  ctx.stroke();
 }
 // Display-only overlay. Long runs at the recorder's digital floor may be
 // microphone contention; don't infer an interruption from ordinary quiet.
 let gapCache=null;
 function gapsFor(levels,pks,shortLevels,local){
  if(gapCache?.levels===levels&&gapCache.pks===pks&&gapCache.shortLevels===shortLevels&&gapCache.local===local)return gapCache;
  const mask=new Uint8Array(levels.length),ranges=[];
  const floor=i=>local&&levels[i]===-96&&pks[i]===-96&&shortLevels[i]===-96;
  for(let i=0;i<levels.length;){
   if(floor(i)){
    let end=i+1;while(end<levels.length&&floor(end))end++;
    if(end-i>=5)mask.fill(1,i,end);
    i=end;
   }else{if(!Number.isFinite(levels[i])&&!Number.isFinite(shortLevels[i]))mask[i]=1;i++;}
  }
  const sums=new Float64Array(levels.length+1),counts=new Uint32Array(levels.length+1);
  for(let i=0;i<levels.length;i++){
   const valid=!mask[i]&&Number.isFinite(levels[i]);
   sums[i+1]=sums[i]+(valid?levels[i]:0);counts[i+1]=counts[i]+(valid?1:0);
  }
  for(let i=0;i<mask.length;){
   if(!mask[i]){i++;continue;}
   let end=i+1;while(end<mask.length&&mask[end])end++;
   const a=Math.max(0,i-30),b=Math.min(mask.length,end+30),n=counts[b]-counts[a];
   const count=counts[mask.length];
   ranges.push({start:i,end,average:n?(sums[b]-sums[a])/n:count?sums[mask.length]/count:null});
   i=end;
  }
  return gapCache={levels,pks,shortLevels,local,mask,ranges};
 }
 const recordingGaps=()=>gapsFor(rms(),peaks(),shortRms(),result?.captured_in_app===true);
 let terminalEvents=null,finishedCopies=new Map(),plannedCopies=new Map();
 function actualCopies(event){
  const events=result?.feedback_events;
  if(terminalEvents!==events){
   terminalEvents=events;finishedCopies=new Map();plannedCopies=new Map();
   for(const e of events||[]){
    const p=e.parameters,id=p?.trial_id;
    if(!id)continue;
    if(e.kind==="planned"&&e.sound_enabled!==false&&p.soundEnabled!==false&&Number.isInteger(p.direct_repeats)&&p.direct_repeats>0){
     plannedCopies.set(id,p.direct_repeats);continue;
    }
    if(e.kind!=="execution_completed"&&e.kind!=="execution_failed")continue;
    const n=p.completed_sound_copies;
    const legacy=p.direct_repeats;
    if(Number.isInteger(n)&&n>=0)finishedCopies.set(id,n);
    else if(p.sound_completed===true&&Number.isInteger(legacy)&&legacy>0)finishedCopies.set(id,legacy);
   }
  }
  if(event.sound_enabled===false)return null;
  return finishedCopies.get(event.parameters?.trial_id)??"?";
 }
 function drawGapGuide(ctx,gaps,{top,bottom,left,right,windowEnd,xAt,yAt,reference}){
  ctx.save();
  for(const gap of gaps.ranges){
   if(gap.end<=windowStart||gap.start>=windowEnd)continue;
   const x1=clamp(xAt(gap.start),left,right),x2=clamp(xAt(gap.end),left,right);
   ctx.fillStyle="rgba(155,170,180,.20)";ctx.fillRect(x1,top,Math.max(1,x2-x1),bottom-top);
   if(reference&&gap.average!==null){
    const y=yAt(gap.average);
    ctx.strokeStyle="#e3cb8b";ctx.lineWidth=1.15;ctx.setLineDash([4,3]);
    ctx.beginPath();ctx.moveTo(x1,y);ctx.lineTo(x2,y);ctx.stroke();ctx.setLineDash([]);
   }
   if(x2-x1>=48){
    ctx.fillStyle=COLORS.text;ctx.textAlign="center";ctx.textBaseline="top";
    ctx.fillText("无有效录音",(x1+x2)/2,top+5);
   }
  }
  ctx.restore();
 }
 // One measured short RMS (the maximum of each displayed bucket) per column.
 function drawLoudnessColumns(ctx,{left,bottom,plotWidth,yAt,start,span,shortLevels,gaps,mapX=null,mapEnd=null,breakAt=null}){
  const from=Math.max(0,Math.floor(start)),to=Math.min(shortLevels.length,Math.ceil(start+span));
  const stride=Math.max(1,Math.ceil((to-from)/Math.max(1,Math.floor(plotWidth/3))));
  const xAt=mapX||(i=>left+clamp((i-start)/span,0,1)*plotWidth);
  let peak=-Infinity,first=from,last=from;
  const emit=()=>{
   if(!Number.isFinite(peak))return;
   const lo=xAt(first),hi=(mapEnd||xAt)(last+1),y=Math.min(bottom-1,yAt(peak));
   if(hi>lo){
    const margin=Math.min(.6,(hi-lo)*.14);
    ctx.fillRect(lo+margin,y,hi-lo-2*margin,bottom-y);
   }
   peak=-Infinity;
  };
  ctx.save();
  ctx.fillStyle="#4d7b73";
  for(let a=from;a<to;a+=stride){
   for(let i=a;i<Math.min(to,a+stride);i++){
    if(breakAt?.(i))emit();
    const v=shortLevels[i];
    if(gaps?.mask[i]||!Number.isFinite(v)){emit();continue;}
    if(!Number.isFinite(peak))first=i;
    last=i;peak=Math.max(peak,v);
   }
   emit();
  }
  ctx.restore();
 }
 window.BodyTraceLiveEnvelope=function(canvas,rows,threshold,seconds=60){
  const ctx=canvas.getContext("2d");if(!ctx)return;
  const w=canvas.width,h=canvas.height,left=46,bottom=h-18,top=8,plotWidth=w-left-8;
  const shortLevels=rows.map(r=>r.short_rms_dbfs);
  const usable=rows.filter(r=>!r.muted&&Number.isFinite(r.rms_dbfs)&&r.rms_dbfs>-90);
  const bg=quantile(usable.map(r=>r.rms_dbfs),.20)??-40,low=-5,high=Math.max(10,Math.ceil((Math.max(8,(quantile(usable.map(r=>r.short_rms_dbfs).filter(Number.isFinite),.995)??bg+12)-bg)+2)/5)*5);
  const yAt=db=>clamp(top+(high-(db-bg))/(high-low)*(bottom-top),top,bottom);
  ctx.fillStyle=COLORS.background;ctx.fillRect(0,0,w,h);
  ctx.font="16px system-ui";ctx.textBaseline="middle";ctx.textAlign="left";ctx.fillStyle=COLORS.text;
  const step=high<=25?5:high<=50?10:20;
  for(let d=0;d<=high;d+=step){const y=yAt(bg+d);ctx.strokeStyle=COLORS.grid;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(w-8,y);ctx.stroke();ctx.fillStyle=COLORS.text;ctx.fillText("+"+d,3,y);}
  const span=Math.max(1,seconds),offset=Math.max(0,span-rows.length);
  const empty=Array(offset).fill(null);
  drawLoudnessColumns(ctx,{left,bottom,plotWidth,yAt,start:0,span,shortLevels:empty.concat(shortLevels)});
  for(let i=0;i<rows.length;i++){
   if(rows[i].muted||!Number.isFinite(rows[i].score)||rows[i].score<threshold)continue;
   const x=left+(offset+i)/span*plotWidth,y=yAt(rows[i].short_rms_dbfs);
   ctx.fillStyle="#ff6e81";ctx.beginPath();ctx.arc(x,y,2,0,Math.PI*2);ctx.fill();
  }
  for(let i=0;i<rows.length;i++){
   if(rows[i].muted||!rows[i].confirmed)continue;
   const x=left+(offset+i+.5)/span*plotWidth;
   ctx.fillStyle="#70dfa5";ctx.beginPath();ctx.arc(x,top+6,4,0,Math.PI*2);ctx.fill();
   if(rows[i].confirmed>1)ctx.fillText(String(rows[i].confirmed),x+5,top+6);
  }
  ctx.fillStyle=COLORS.text;ctx.textBaseline="bottom";ctx.fillText("-"+span+"s",left,h);ctx.textAlign="right";ctx.fillText("现在",w-8,h);ctx.textAlign="left";
 };
 window.BodyTraceLiveAiScore=function(canvas,rows,threshold,seconds=60){
  const ctx=canvas?.getContext("2d");if(!ctx)return;
  const w=canvas.width,h=canvas.height,left=46,right=w-8,top=10,bottom=h-20,span=Math.max(1,seconds),offset=Math.max(0,span-rows.length);
  const y=v=>bottom-(bottom-top)*clamp(v,0,1),x=i=>left+(offset+i+.5)/span*(right-left);
  ctx.fillStyle=COLORS.background;ctx.fillRect(0,0,w,h);
  ctx.font="15px system-ui";ctx.textAlign="left";ctx.textBaseline="middle";
  for(const value of [0,.5,1]){
   ctx.strokeStyle=COLORS.grid;ctx.beginPath();ctx.moveTo(left,y(value));ctx.lineTo(right,y(value));ctx.stroke();ctx.fillStyle=COLORS.text;ctx.fillText(value.toFixed(1),3,y(value));
  }
  if(Number.isFinite(threshold)){ctx.save();ctx.strokeStyle="#e9b566";ctx.lineWidth=2;ctx.setLineDash([6,5]);ctx.beginPath();ctx.moveTo(left,y(threshold));ctx.lineTo(right,y(threshold));ctx.stroke();ctx.restore();}
  let previous=null;
  for(let i=0;i<rows.length;i++){
   const row=rows[i];if(row.muted||!Number.isFinite(row.score)){previous=null;continue;}
   const point=[x(i),y(row.score)];
   if(previous){ctx.strokeStyle="#c5b4ef";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(...previous);ctx.lineTo(...point);ctx.stroke();}
   ctx.fillStyle=row.score>=threshold?"#ff7187":"#c5b4ef";ctx.beginPath();ctx.arc(...point,2.5,0,Math.PI*2);ctx.fill();previous=point;
  }
  ctx.fillStyle=COLORS.text;ctx.textBaseline="bottom";ctx.fillText("-"+span+"s",left,h);ctx.textAlign="right";ctx.fillText("现在",right,h);ctx.textAlign="left";
 };
 function replayValues(replay,i){
  const a=result?.ai_snore_scores?.[i],d=shortRms()[i],limit=replay.limits?.[i];
  const floor=replay.floors?.[i]??(limit==null?null:Number(limit)-Number(replay.rise));
  if(a==null||d==null||limit==null||floor==null||![a,d,limit,floor].every(v=>Number.isFinite(Number(v))))return null;
  const ai=Number(a),db=Number(d)-Number(floor);
  const aiNorm=clamp((ai-replay.ai)/(1-replay.ai),0,1);
  const dbNorm=clamp((Number(d)-Number(limit))/12,0,1);
  return {ai,db,combined:Math.min(aiNorm,dbNorm),qualified:ai>=replay.ai&&Number(d)>=Number(limit)};
 }
 // Density is derived from recorded AI scores and the recognition filter,
 // not from the feedback simulator. A dim cell with no hits is valid silence
 // for this filter; a grey strip means some seconds have no usable score.
 function drawSnoreDensity(ctx,gaps,{top,left,right,plotWidth,xAt,xBefore,geom,wallX}){
  const from=Math.max(0,windowStart),end=Math.min(total(),windowStart+windowSpan);
  const target=Math.max(1,Math.floor(plotWidth/1.7));
  // Preserve the whole-night minute aggregation, but resolve to smaller
  // intervals (one second at minute scale) when the user zooms in.
  const step=windowSpan>=3600?60*Math.max(1,Math.ceil(windowSpan/60/target)):
   Math.max(1,Math.ceil(windowSpan/target));
  const threshold=Number.isFinite(result.ai_score_threshold)?result.ai_score_threshold:NaN,scores=aiScores(),y=top-39;
  ctx.fillStyle=COLORS.text;ctx.font="10px system-ui,sans-serif";
  ctx.fillText("鼾声密度",left,y-6);
  function paint(start,stop){
   let hits=0,seen=0;
   for(let i=Math.floor(start);i<Math.ceil(stop);i++){
    if(gaps.mask[i]||!Number.isFinite(scores[i])||!Number.isFinite(threshold))continue;
    const seconds=Math.min(stop,i+1)-Math.max(start,i);
    seen+=seconds;if(scores[i]>=threshold)hits+=seconds;
   }
   const x=Math.max(left,xAt(start)),w=Math.min(right,xBefore(stop))-x;
   if(w<=0)return;
   ctx.fillStyle=!seen?"#56636c":hits?"rgba(247,130,157,"+(.36+.64*Math.sqrt(hits/seen))+")":"#1b3039";
   const width=Math.min(w,Math.max(1,w-.5));
   ctx.fillRect(x,y,width,18);
   if(seen&&seen<stop-start-1e-6){ctx.fillStyle="#82909a";ctx.fillRect(x,y+15,width,3);}
  }
  for(let t=Math.floor(from/step)*step;t<end;t+=step){
   let start=Math.max(from,t);const stop=Math.min(end,t+step);
   // Compact media bins do not span missing wall intervals. Leave gaps
   // explicitly grey, including a pending interruption at the right edge.
   for(const gap of geom.items){
    if(gap.at>start&&gap.at<stop){paint(start,gap.at);start=gap.at;}
   }
   paint(start,stop);
  }
  ctx.fillStyle="#56636c";
  for(const gap of geom.items){
   const x=Math.max(left,wallX(gap.start)),w=Math.min(right,wallX(gap.end))-x;
   if(w>0)ctx.fillRect(x,y,w,18);
  }
 }
 // Review annotations stay separate from detector output and reminder history.
 const reviewKinds=new Map([
  ["snore_end_before_turn",["先停鼾后翻身","#58dfcc"]],
  ["snore_end_near_turn",["翻身附近停鼾","#ffc26f"]],
  ["snore_end_without_observed_turn",["未见明显翻身","#99baff"]],
  ["snore_end_uncertain",["无法判断","#bfadce"]],
  ["movement_context",["动作对照","#bac6c8"]]
 ]);
 let review=null,reviewRequest=0,reviewPaint="";
 function reviewSecond(at){
  if(!Number.isSafeInteger(at))return null;
  let ms=at-Number(result.started_ms);
  for(const gap of result.recording_breaks_v1||[]){
   if(ms<gap.offset_ms)break;
   if(gap.clock_changed||ms<gap.offset_ms+gap.gap_ms)return null;
   ms-=gap.gap_ms;
  }
  return ms>=0&&ms<total()*1000?ms/1000:null;
 }
 function loadReview(refresh=false){
  if(!$("sleepReview"))return;
  const eligible=result&&!result.live&&hasRecordingStart()&&window.BodyTraceNative?.sleepLoadSnoreReview;
  $("sleepReviewOption").hidden=!eligible;renderLayerChoice();
  if(!eligible){
   review=null;$("sleepReview").hidden=true;return;
  }
  const start=Number(result.started_ms);
  if(!refresh&&review?.id===result.id&&review.start===start)return;
  review={id:result.id,start,request:++reviewRequest,rows:[],index:0,status:"loading"};
  renderReview();
  try{window.BodyTraceNative.sleepLoadSnoreReview(result.id,review.request);}
  catch(_){review.status="unavailable";renderReview();}
 }
 function receiveReview(evt){
  if(!review||evt.id!==review.id||evt.request!==review.request)return;
  review.status=evt.status;
  if(evt.status==="ready"){
   if(evt.started_ms!==review.start||!Array.isArray(evt.events)){
    review.status="unavailable";
   }else{
    review.rows=evt.events.filter(e=>reviewKinds.has(e?.kind))
     .map(e=>({...e,sec:reviewSecond(e.at_ms),turn:reviewSecond(e.turn_at_ms)}))
     .filter(e=>e.sec!==null).sort((a,b)=>a.sec-b.sec);
    review.omitted=evt.events.length-review.rows.length;
   }
  }
  reviewPaint="";renderReview();
 }
 function focusReview(i){
  if(!review?.rows.length)return;
  review.index=(i+review.rows.length)%review.rows.length;
  const {sec,turn}=review.rows[review.index];
  const other=turn??sec;
  setSpan(Math.min(total(),Math.max(60,Math.abs(other-sec)+30)),(sec+other)/2);
  selectPlaybackPoint(sec);renderReview();
 }
 function renderReview(){
  if(!review)return;
  const panel=$("sleepReview"),r=review;
  panel.hidden=!layer("review");
  if(panel.hidden)return;
  const reviewGeometry=timelineGeometry();
  const key=[r.request,r.status,r.index,windowStart,windowSpan,timeAxisMode,JSON.stringify(reviewGeometry.items)].join(":");
  if(key===reviewPaint)return;
  reviewPaint=key;
  $("sleepReviewRefresh").disabled=r.status==="loading";
  const status=$("sleepReviewStatus");
  const messages={loading:"正在读取复核标记…",disconnected:"请先在日志页连接私有数据仓库。",
   network:"网络不可用，点刷新重试。",ready:r.omitted?"有标记不在可对齐的录音范围内。":
    r.rows.length?"":"这段录音暂无复核标记。"};
  status.textContent=messages[r.status]??"标记读取失败，请检查同步权限和录音时间。";
  status.hidden=!status.textContent;
  $("sleepReviewData").hidden=!r.rows.length;
  if(!r.rows.length)return;
  const counts=$("sleepReviewCounts"),track=$("sleepReviewTrack"),row=r.rows[r.index];
  counts.replaceChildren();track.replaceChildren();
  for(const [kind,[label,color]] of reviewKinds){
   const n=r.rows.filter(e=>e.kind===kind).length;
   if(!n)continue;
   const item=document.createElement("span");
   item.textContent=label+" "+n;item.style.setProperty("--dot",color);counts.append(item);
  }
  function mark(sec,i,turn){
   if(sec===null||sec<windowStart||sec>windowStart+windowSpan||!windowSpan)return;
   const [name,color]=reviewKinds.get(r.rows[i].kind);
   const b=document.createElement("button");b.type="button";
   b.setAttribute("aria-label",stamp(sec)+" "+(turn?"翻身":name));
   b.style.left=(100*(wallOffset(sec,reviewGeometry.items)-reviewGeometry.start)/reviewGeometry.span)+"%";
   b.style.setProperty("--dot",turn?"#fff":color);
   if(turn)b.className="sr-turn";
   else b.setAttribute("aria-pressed",String(i===r.index));
   b.onclick=()=>focusReview(i);track.append(b);
  }
  r.rows.forEach((e,i)=>mark(e.sec,i,false));
  if(row.turn!==null&&row.turn!==row.sec)mark(row.turn,r.index,true);
  $("sleepReviewPrev").disabled=$("sleepReviewNext").disabled=r.rows.length===1;
  const focus=$("sleepReviewFocus");
  focus.textContent=(r.index+1)+"/"+r.rows.length+" · "+stamp(row.sec)+" · "+reviewKinds.get(row.kind)[0]+" ›";
  focus.setAttribute("aria-label",focus.textContent+" 定位至录音");
  const info=[];
  const evidence={audio_video:"录音＋画面",video:"仅画面",detector_only:"仅检测记录"}[row.evidence];
  if(evidence)info.push(evidence);
  if(row.turn!==null){
   const delta=(row.turn_at_ms-row.at_ms)/1000;
   info.push("◆ "+stamp(row.turn)+" 翻身"+(delta?"（约"+Math.abs(delta).toFixed(1)+" 秒"+(delta>0?"后":"前")+"）":""));
  }
  if(row.note)info.push(row.note);
  $("sleepReviewNote").textContent=info.join(" · ");
 }
 if($("sleepReview")){
  $("sleepReviewRefresh").onclick=()=>loadReview(true);
  $("sleepReviewPrev").onclick=()=>focusReview(review.index-1);
  $("sleepReviewNext").onclick=()=>focusReview(review.index+1);
  $("sleepReviewFocus").onclick=()=>focusReview(review.index);
 }
 function draw(){
  if(!result||!total())return;
  renderReview();
  const bounds=canvas.getBoundingClientRect();
  const width=Math.max(240,Math.round(bounds.width||320));
  const replay=activeReplay(),actual=actualVisible(),simulation=simulationVisible(),
   compare=actual||simulation,showAi=aiVisible(),extra=chartExtra(),density=densityVisible();
  // Missing history is not measured zero; keep the caption without adding
  // an empty stimulus lane or implying that recording captured no reminders.
  const actualMissing=layer("actual")&&!actual;
  const actualMissingLabel=result.feedback_journal_error?"实际 日志读取失败":"实际 无日志，无法判断";
  canvas.style.height=(208+extra)+"px";
  if($("sleepEmptyLayers"))$("sleepEmptyLayers").hidden=Object.keys(layers).some(k=>layer(k)&&(k!=="review"||review?.rows.length));
  if($("sleepFeedbackTimelineLegend"))$("sleepFeedbackTimelineLegend").hidden=false;
  $("sleepWaveSelection").hidden=!!selectedCue;
  if($("sleepCueDetails"))$("sleepCueDetails").hidden=!selectedCue;
  if($("sleepChartLayers"))$("sleepChartLayers").hidden=false;
  if($("sleepReplayLegend"))$("sleepReplayLegend").hidden=!simulation;
  const summaryNode=$("sleepReplaySummary");
  if(summaryNode){
   summaryNode.hidden=!compare&&!actualMissing;
   summaryNode.textContent=actualMissing?actualMissingLabel:"";
  }
  if($("sleepActualMarkerLegend"))$("sleepActualMarkerLegend").hidden=!layer("actual")||!(result.feedback_events||[]).length;
  const exactShort=Array.isArray(result.short_levels_dbfs)&&result.short_levels_dbfs.length===total();
  const loudnessLabel=$("sleepLoudnessColumnsLegend");
  if(loudnessLabel){loudnessLabel.hidden=!layer("level");loudnessLabel.textContent=exactShort?"▮ 实测响度":"▮ 平均电平";}
  const recordedLabel=$("sleepRecordedLoudnessLegend");
  if(recordedLabel){
   recordedLabel.hidden=!layer("gate");
   recordedLabel.textContent=recordingThreshold?(recordingThreshold.actual?"━ 当晚实记门槛":"┄ 当晚门槛（按当晚设置回算）"):"当晚门槛未保存，无法回算";
  }
  if($("sleepReplayThresholdLegend"))$("sleepReplayThresholdLegend").hidden=!showAi;
  if($("sleepReplayCombinedLegend"))$("sleepReplayCombinedLegend").hidden=!replay;
  if($("sleepSimThresholdLegend"))$("sleepSimThresholdLegend").hidden=!replay||!layer("gate");
  if($("sleepDensityLegend"))$("sleepDensityLegend").hidden=!density;
  if($("sleepCandidateLegend"))$("sleepCandidateLegend").hidden=!candidatesVisible()||!events().length;
  const height=208+extra,dpr=Math.min(3,window.devicePixelRatio||1);
  const deviceW=Math.round(width*dpr),deviceH=Math.round(height*dpr);
  if(canvas.width!==deviceW||canvas.height!==deviceH){
   canvas.width=deviceW;canvas.height=deviceH;
  }
  context.setTransform(dpr,0,0,dpr,0,0);
  const ctx=context,{left,right,top,bottom,plotWidth}=plotSize();
  const plotHeight=bottom-top,shortLevels=shortRms(),gaps=recordingGaps();
  visibleAudioAxis(shortLevels,gaps);
  ctx.fillStyle=COLORS.background;ctx.fillRect(0,0,width,height);
  const yAt=db=>clamp(top+
   (axisMax-(Number(db)-backgroundDb))/(axisMax-axisMin)*plotHeight,top,bottom);
  const geom=timelineGeometry();
  const wallX=wall=>left+(wall-geom.start)/geom.span*plotWidth;
  const xAt=sec=>clamp(wallX(wallOffset(sec,geom.items)),left,right);
  const xBefore=sec=>clamp(wallX(wallOffset(sec,geom.items,false)),left,right);
  const pixelMedia=px=>mediaAt(geom.start+px/plotWidth*geom.span,geom.items);
  const splitSeconds=new Set(geom.items.map(g=>Math.ceil(g.at)));
  ctx.font="10px system-ui,sans-serif";
  ctx.textAlign="left";ctx.textBaseline="middle";
  overviewCues=[];actualLaneBounds=null;
  if(compare||showAi){
   const aiTop=outputLaneCount()*39+9,aiBottom=aiTop+80,ay=v=>aiBottom-clamp(v,0,1)*(aiBottom-aiTop);
   const dbMax=40,dy=v=>ay(v/dbMax);
   const scores=aiScores();
   const get=(i)=>replayValues(replay,i);
   ctx.save();
   ctx.font="10px system-ui,sans-serif";
   if(compare){
    const lanes=[];
    if(simulation)lanes.push({label:"模拟",isSimulation:true,bottom:34,events:replay?.markers||[]});
    if(actual){
     const bottom=34+lanes.length*39;
     const cues=actualCues().filter(e=>e.offset_ms/1000>=windowStart&&e.offset_ms/1000<windowStart+windowSpan);
     overviewCues=cues.map(e=>({e,x:clamp(xAt(e.offset_ms/1000),left+3,right-3)}));
     actualLaneBounds=[bottom-29,bottom+4];
     lanes.push({label:"实际",isSimulation:false,bottom,events:cues.map(e=>({...e,second:e.offset_ms/1000}))});
    }
     const grouped=lanes.map((lane,index)=>{
      const bins=new Map();let triggers=0,copies=0,unknown=0;
      for(const event of lane.events){
       const t=Number(event.second);
       if(!Number.isFinite(t)||t<windowStart||t>=windowStart+windowSpan)continue;
       const key=Math.round((xAt(t)-left)/5);
       const bin=bins.get(key)||{copies:0,triggers:0,unknown:0,vibration:0,sound:false};
       const count=lane.isSimulation?event.planned_sound_copies:actualCopies(event);
       bin.triggers++;triggers++;
       if(Number.isInteger(count)&&count>=0){bin.copies+=count;copies+=count;bin.sound=true;}
       else if(count!==null){bin.unknown++;unknown++;bin.sound=true;}
       if(event.vibration===true)bin.vibration++;
       bins.set(key,bin);
      }
      return {bins,triggers,copies,unknown};
     });
     let maxCopies=1;
     for(const g of grouped)for(const b of g.bins.values())maxCopies=Math.max(maxCopies,b.copies);
     for(const [index,lane] of lanes.entries()){
      const g=grouped[index];
      ctx.font="10px system-ui,sans-serif";ctx.fillStyle=COLORS.text;ctx.fillText(lane.label,4,lane.bottom-14);
      ctx.strokeStyle=COLORS.grid;ctx.lineWidth=.7;ctx.beginPath();
      ctx.moveTo(left,lane.bottom);ctx.lineTo(right,lane.bottom);ctx.stroke();
      let labelRight=left;
      for(const [key,bin] of [...g.bins].sort(([a],[b])=>a-b)){
       const x=clamp(left+key*5,left+3,right-3),height=bin.copies/maxCopies*23;
       const color=lane.isSimulation?"#42d9ad":"#f9c768";
       ctx.fillStyle=color;ctx.strokeStyle=color;
       if(bin.sound){
        if(bin.copies>0)ctx.fillRect(x-2,lane.bottom-height,bin.vibration?2:4,height);
        else ctx.strokeRect(x-2,lane.bottom-3,bin.vibration?2:4,3);
       }
       if(bin.vibration){ctx.fillStyle="#c6a0ff";ctx.fillRect(bin.sound?x:x-1,lane.bottom-4,2,4);}
       const label=(bin.sound?(bin.triggers>1?"合计":"×")+bin.copies:"")+(bin.unknown?"?":"")||"振";
       ctx.font="bold 9px system-ui,sans-serif";
       const w=ctx.measureText(label).width,tx=clamp(x-w/2,left,right-w);
       if(tx>=labelRight&&tx+w<=right){ctx.fillStyle=lane.isSimulation?"#78e6c5":"#ffe0a0";ctx.fillText(label,tx,lane.bottom-28);labelRight=tx+w+3;}
      }
     }
     const summarise=g=>g.triggers+"次 / "+g.copies+"遍"+(g.unknown?" + "+g.unknown+"未确认":"");
     const pending=sessionReplay()?.message||"待重算";
     if(simulation&&!replay){ctx.font="10px system-ui,sans-serif";ctx.fillStyle=COLORS.text;ctx.fillText(pending,left,18);}
     const summary=lanes.map((lane,i)=>{
      if(lane.isSimulation){
       if(!replay)return "模拟 "+pending;
       if(replay.through<=windowStart)return "模拟 待更新";
       return "模拟 "+summarise(grouped[i])+(replay.through?"（至 "+stamp(replay.through)+"）":"");
      }
      return "实际 "+(result.feedback_journal_error?"日志不完整":summarise(grouped[i]));
     });
     if(actualMissing)summary.push(actualMissingLabel);
     if(summaryNode)summaryNode.textContent=summary.join(" · ");
    }
    if(showAi){
   for(const score of [0,.25,.5,.75,1]){
    const y=ay(score);ctx.strokeStyle=COLORS.grid;ctx.lineWidth=.75;
    ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
    ctx.fillStyle=COLORS.text;ctx.fillText(score.toFixed(score%0.5===0?1:2),4,y);
    if(replay){ctx.fillStyle="#efb36d";ctx.textAlign="right";ctx.fillText("+"+Math.round(score*dbMax),right-2,y-5);ctx.textAlign="left";}
   }
   function line(value,yAt,color,width){
    drawTrend(ctx,{value,yAt,color,width,left,plotWidth,start:windowStart,span:windowSpan,length:scores.length,mapX:xAt,breakAt:i=>splitSeconds.has(i)});
   }
   ctx.beginPath();ctx.rect(left,aiTop,plotWidth,aiBottom-aiTop);ctx.clip();
   line(i=>scores[i],ay,"#72b9ff",1.2);
   if(replay){
    line(i=>get(i)?.db,dy,"#efb36d",1.2);
    ctx.setLineDash([4,3]);ctx.lineWidth=.9;
    ctx.strokeStyle="#72b9ff";ctx.beginPath();ctx.moveTo(left,ay(replay.ai));ctx.lineTo(right,ay(replay.ai));ctx.stroke();
    if(layer("gate")){
     ctx.strokeStyle="#efb36d";ctx.beginPath();ctx.moveTo(left,dy(replay.rise));ctx.lineTo(right,dy(replay.rise));ctx.stroke();
    }
    ctx.setLineDash([]);
    line(i=>get(i)?.combined,ay,"#42d9ad",1.55);
   }
   }
   ctx.restore();
  }
  if(density)drawSnoreDensity(ctx,gaps,{top,left,right,plotWidth,xAt,xBefore,geom,wallX});
  ctx.font="9px system-ui,sans-serif";ctx.fillStyle=COLORS.text;
  ctx.fillText(recordingThreshold?"实测短时响度 · dBFS":Number.isFinite(result.background_dbfs)?"相对背景 dB":"原始 dBFS · 背景未知",left,top-7);
  ctx.font="10px system-ui,sans-serif";
  const axisRange=axisMax-axisMin;
  const step=axisRange>70?20:axisRange>32?10:axisRange>16?5:2;
  const shift=recordingThreshold?backgroundDb:0;
  for(let tick=Math.ceil((axisMin+shift)/step)*step;tick<=axisMax+shift;tick+=step){
   const delta=tick-shift;
   const y=yAt(backgroundDb+delta);
   ctx.strokeStyle=COLORS.grid;ctx.lineWidth=.75;
   ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
   ctx.fillStyle=COLORS.text;
   ctx.fillText(recordingThreshold?String(tick):(delta>0?"+":"")+delta,4,y);
  }
  const threshold=Number(result.threshold_dbfs);
  const gapLegend=$("sleepGapLegend");if(gapLegend){
   gapLegend.hidden=!gaps.ranges.length&&!geom.items.length;
   gapLegend.textContent="▧ 无有效录音";
  }
  if(layer("level"))drawLoudnessColumns(ctx,{left,bottom,plotWidth,yAt,start:windowStart,span:windowSpan,shortLevels,gaps,mapX:xAt,mapEnd:xBefore,breakAt:i=>splitSeconds.has(i)});
  drawGapGuide(ctx,gaps,{top,bottom,left,right,windowEnd:windowStart+windowSpan,xAt,yAt,reference:false});
  // Events are point markers, not filled columns; group only screen collisions.
  const candidates=new Map();
  for(const event of candidatesVisible()?events():[]){
   const a=Math.max(windowStart,Number(event.start_sec)),b=Math.min(windowStart+windowSpan,Number(event.end_sec));
   if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)continue;
   const x=xAt((a+b)/2),key=Math.round(x/5);
   let level=null;
   for(let i=Math.max(0,Math.floor(a));i<Math.min(total(),Math.ceil(b));i++){
    const v=shortLevels[i];if(!gaps.mask[i]&&v!=null&&Number.isFinite(Number(v)))level=level===null?Number(v):Math.max(level,Number(v));
   }
   if(level===null)continue;
    const old=candidates.get(key);if(!old||level>old.level)candidates.set(key,{x,level});
  }
  ctx.fillStyle=result.detection_mode==="speech"?"#b9a9dd":"#ff6e81";
  for(const {x,level} of candidates.values()){
   ctx.beginPath();ctx.arc(clamp(x,left+2,right-2),clamp(yAt(level),top+2,bottom-2),2,0,Math.PI*2);ctx.fill();
  }
  // A high-contrast horizontal RED reference, moving synchronously with slider.
  const thresholdY=yAt(threshold);
  if(layer("gate")&&!aiMode()){
  ctx.save();
  ctx.strokeStyle=COLORS.threshold;ctx.lineWidth=2;
  ctx.setLineDash([7,4]);ctx.beginPath();
  ctx.moveTo(left,thresholdY);ctx.lineTo(right,thresholdY);ctx.stroke();
  ctx.setLineDash([]);
  const offset=threshold-backgroundDb;
  const label="阈值 "+(offset>=0?"+":"")+offset.toFixed(1)+" dB";
  ctx.font="bold 11px system-ui,sans-serif";
  const labelWidth=ctx.measureText(label).width+10;
  const labelX=Math.max(left,Math.min(right-labelWidth,left+6));
  const labelY=clamp(thresholdY-22,top+2,bottom-19);
  ctx.fillStyle="#572b39";ctx.fillRect(labelX,labelY,labelWidth,17);
  ctx.fillStyle="#ffbdc7";ctx.textBaseline="middle";
  ctx.fillText(label,labelX+5,labelY+8);
  ctx.restore();
  }
  if(layer("gate")&&recordingThreshold){
   const values=recordingThreshold.values;
   ctx.save();ctx.strokeStyle="#70def2";ctx.lineWidth=1.7;
   if(!recordingThreshold.actual)ctx.setLineDash([5,3]);
   ctx.beginPath();let prev=false,painted=false,outside=false;
   for(let px=0;px<plotWidth;px++){
    const a=pixelMedia(px),b=pixelMedia(px+1);
    if(a.gap||b.gap){prev=false;continue;}
    const from=Math.max(0,Math.floor(a.sec));
    const to=Math.min(values.length,Math.max(from+1,Math.floor(b.sec)));
    let v=Infinity;
    for(let i=from;i<to;i++){
     if(gaps.mask[i]||!Number.isFinite(shortLevels[i])||!Number.isFinite(values[i]))continue;
     if(values[i]<backgroundDb+axisMin||values[i]>backgroundDb+axisMax){outside=true;continue;}
     v=Math.min(v,values[i]);
    }
    if(!Number.isFinite(v)){prev=false;continue;}
    const x=left+px+.5,y=yAt(v);
    if(prev)ctx.lineTo(x,y);else{ctx.moveTo(x-.5,y);ctx.lineTo(x+.5,y);}
    prev=painted=true;
   }
   if(painted)ctx.stroke();ctx.restore();
   if(outside&&recordedLabel)recordedLabel.textContent+=" · 部分在显示范围外";
  }
  if(layer("gate")&&replay&&Array.isArray(replay.limits)){
   ctx.save();ctx.strokeStyle="#efb36d";ctx.lineWidth=1.25;ctx.setLineDash([4,3]);ctx.beginPath();
   let started=false;
   for(let px=0;px<plotWidth;px++){
    const p=pixelMedia(px);if(p.gap){started=false;continue;}
    const i=Math.max(0,Math.floor(p.sec));
    const v=replay.limits[i];if(gaps.mask[i]||!Number.isFinite(shortLevels[i])||!Number.isFinite(v)||v<backgroundDb+axisMin||v>backgroundDb+axisMax){started=false;continue;}
    const x=left+px+.5,y=yAt(v);
    if(started)ctx.lineTo(x,y);else{ctx.moveTo(x,y);started=true;}
   }
   ctx.stroke();ctx.restore();
  }
  // Reserve physical wall-time width for missing audio. No measured levels, AI
  // scores or simulated thresholds are drawn in these intervals.
  for(const g of geom.items){
   const a=clamp(wallX(g.start),left,right),b=clamp(wallX(g.end),left,right);
   if(b<=a)continue;
   ctx.fillStyle="#22343c";ctx.fillRect(a,2,b-a,bottom-2);
   if(b-a>=44){ctx.fillStyle=COLORS.text;ctx.textAlign="center";ctx.textBaseline="top";ctx.fillText("未录音",(a+b)/2,top+5);
    if(b-a>=64)ctx.fillText(relative(g.duration),(a+b)/2,top+17);
   }
  }
  // Vertical grid / axes. Reduce labels on narrow phones to avoid collisions.
  const ticks=width<400?2:3;
  ctx.textBaseline="alphabetic";ctx.font="10px system-ui,sans-serif";
  for(let i=0;i<=ticks;i++){
   const wall=geom.start+geom.span*i/ticks,x=wallX(wall);
   ctx.strokeStyle=COLORS.grid;ctx.lineWidth=.7;
   ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,bottom);ctx.stroke();
   ctx.fillStyle=COLORS.text;
   ctx.textAlign=i===0?"left":i===ticks?"right":"center";
   // Whole-night view does not need seconds in every tick label.
   const label=timeAxisMode==="clock"&&hasRecordingStart()?clockStamp(Number(result.started_ms)+wall*1000):stamp(wall);
   ctx.fillText(geom.span>=1800?label.slice(0,-3):label,x,196+extra);
  }
  ctx.textAlign="left";
  // Persistent output markers independent of current AI threshold/filter.
  if(layer("actual")&&Array.isArray(result.feedback_events)){
   const buckets=new Map();
   for(const event of result.feedback_events){
    if(event.kind==="cue"||event.kind==="snore_detected")continue; // AI curve already shows these; retain exact timestamps in event list.
    const sec=Number(event.offset_ms)/1000;
    if(!Number.isFinite(sec)||sec<windowStart||sec>windowStart+windowSpan)continue;
    const kinds=event.kind==="cue"||event.kind==="preview"?
     [...(event.sound_enabled!==false?["cue"]:[]),...(event.vibration?["vibrate"]:[])]:
     event.kind==="manual"?["manual"]:["feedback_on","feedback_off"].includes(event.kind)?["switch"]:[];
    const x=Math.round(xAt(sec)/5)*5;
    for(const kind of kinds){const key=kind+":"+x;
     if(!buckets.has(key))buckets.set(key,{x,kind,preview:event.kind==="preview",on:event.kind==="feedback_on"});}

   }
   for(const {x,kind,preview,on} of buckets.values()){
    const color=kind==="cue"?"#f9c768":kind==="vibrate"?"#c6a0ff":kind==="manual"?"#91b8ff":"#69e8d3";
    const y=kind==="cue"?top+7:kind==="vibrate"?top+15:kind==="manual"?top+23:top+30;
    ctx.strokeStyle=color;ctx.fillStyle=color;ctx.globalAlpha=.85;ctx.lineWidth=1;
    ctx.beginPath();ctx.arc(clamp(x,left+3,right-3),y,3,0,Math.PI*2);
    if(preview||kind==="switch"&&!on)ctx.stroke();else ctx.fill();
   }
   ctx.globalAlpha=1;
  }
  // The player has no silence inserted. Mark the exact media boundary.
  for(const gap of timeAxisMode==="clock"?[]:result.recording_breaks_v1||[]){
   const sec=gap.offset_ms/1000;
   if(sec<windowStart||sec>windowStart+windowSpan)continue;
   const x=xAt(sec);
   ctx.strokeStyle="#ffa552";ctx.lineWidth=2;
   ctx.beginPath();ctx.moveTo(x,extra?5:top);ctx.lineTo(x,bottom);ctx.stroke();
   ctx.fillStyle="#ffa552";ctx.textAlign="left";
   ctx.fillText("断点",Math.min(x+3,right-32),top+14);
  }
  if(cursor>=windowStart&&cursor<=windowStart+windowSpan){
   const x=xAt(cursor);
   ctx.strokeStyle="#ffe7b2";ctx.lineWidth=1.4;
   ctx.beginPath();ctx.moveTo(x,extra?5:top);ctx.lineTo(x,bottom);ctx.stroke();
   ctx.fillStyle="#ffe7b2";ctx.beginPath();ctx.arc(x,top+4,3.5,0,Math.PI*2);ctx.fill();
  }
  // Playback playhead has its own vivid red vertical cursor. Never move
  // the manual selection cursor to simulate time; native MediaPlayer owns it.
  if(!scrubOrigin&&playheadSeconds>=windowStart&&playheadSeconds<=windowStart+windowSpan){
   const x=xAt(playheadSeconds);
   ctx.save();ctx.globalAlpha=playheadActive?1:.70;
   ctx.strokeStyle="#0d1820";ctx.lineWidth=5;
   ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,bottom);ctx.stroke();
   ctx.strokeStyle="#ff3557";ctx.lineWidth=2.8;
   ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,bottom);ctx.stroke();
   ctx.fillStyle="#ff3557";ctx.beginPath();ctx.arc(x,top+5,5,0,Math.PI*2);ctx.fill();
   ctx.fillStyle="#fff4f4";ctx.beginPath();ctx.arc(x,top+5,1.8,0,Math.PI*2);ctx.fill();
   ctx.restore();
  }
  // Keep the exact time beside the finger even when the footer is off screen.
  if((scrubOrigin||selectionPending)&&cursor>=windowStart&&cursor<=windowStart+windowSpan){
   const label=stamp(cursor);
   ctx.save();ctx.font="bold 13px sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
   const width=ctx.measureText(label).width+14;
   const x=clamp(xAt(cursor),left+width/2,right-width/2),y=top+19;
   ctx.fillStyle="#19332f";ctx.fillRect(x-width/2,y-10,width,20);
   ctx.fillStyle="#ffe7b2";ctx.fillText(label,x,y);ctx.restore();
  }
  updateZoomButtons();
 }
 function updateZoomButtons(){
  for(const button of document.querySelectorAll("[data-sleep-zoom]")){
   const size=button.dataset.sleepZoom;
   const active=result?.live&&liveFollow!==null?size===String(liveFollow):
    size==="all"?Math.abs(windowSpan-total())<.5:
    Math.abs(windowSpan-Number(size))<.5;
   button.classList.toggle("active",active);
  }
 }
 function setSpan(seconds,focus){
  if(!total())return;
  liveFollow=null;
  const oldSpan=windowSpan;
  const anchor=Number.isFinite(focus)?focus:
   (playheadSeconds>=0&&playheadActive?playheadSeconds:windowStart+oldSpan/2);
  windowSpan=clamp(Number(seconds),5,total());
  windowStart=clamp(anchor-windowSpan/2,0,Math.max(0,total()-windowSpan));
  schedule();
 }
 function moveSpan(direction){
  liveFollow=null;
  if(playheadActive)followPlayback=false;
  windowStart=clamp(windowStart+direction*windowSpan*.75,0,
   Math.max(0,total()-windowSpan));
  schedule();
 }
 function showCursor(sec,keepCue=false,keepWindow=false){
  if(!keepCue)liveFollow=null;
  if(!keepCue){selectedCue=null;renderCueDetails();}
  if(!result)return;
  selectedGap=null;cursor=clamp(Math.floor(sec),0,total()-1);
  if(selectionPending)renderTransport();
  if(!keepWindow&&(cursor<windowStart||cursor>windowStart+windowSpan)){
   windowStart=clamp(cursor-windowSpan*.5,0,Math.max(0,total()-windowSpan));
  }
  const value=rms()[cursor],short=shortRms()[cursor],score=aiScores()[cursor];
   const eligible=events().some(e=>cursor>=e.start_sec&&cursor<e.end_sec);
   const detector=Number.isFinite(short)?short:value;
   const delta=detector-backgroundDb;
   const datePrefix=timeAxisMode==="clock"&&hasRecordingStart()?
    new Date(recordingWall(cursor)).toLocaleDateString(
     "zh-CN",{timeZone:"Asia/Shanghai",month:"2-digit",day:"2-digit"})+" ":"";
   $("sleepWaveSelection").textContent=datePrefix+stamp(cursor)+
    (aiMode()?" · AI "+(Number.isFinite(score)?score.toFixed(3):"缺测"):
     " · "+(Number.isFinite(detector)?detector.toFixed(1):"未知")+" dBFS")+
    (aiMode()&&!Number.isFinite(score)?"":" · "+(eligible?"候选":"未命中"))+
    (aiMode()?" · "+(Number.isFinite(detector)?detector.toFixed(1):"未知")+" dBFS":"");
  const replay=activeReplay();
  if(replay){
   const v=replayValues(replay,cursor);
   $("sleepWaveSelection").textContent=datePrefix+stamp(cursor)+(v?" · AI "+v.ai.toFixed(3)+" / "+Number(replay.ai).toFixed(2)+" · 相对 "+v.db.toFixed(1)+" dB · 换算 "+v.combined.toFixed(3)+(v.qualified?" · 达标":" · 未达标"):" · 数据缺失");
  }
  if(recordingThreshold){
   const v=recordingThreshold.values[cursor];
   const label=recordingThreshold.actual?"当晚门槛":"当晚门槛回算";
   $("sleepWaveSelection").textContent=datePrefix+stamp(cursor)+" · 实测 "+
     (Number.isFinite(detector)?detector.toFixed(1)+" dBFS":"缺测")+" · "+label+" "+
     (Number.isFinite(v)?v.toFixed(1)+" dBFS":"缺测")+
     (Number.isFinite(v)&&Number.isFinite(detector)?" · 相差 "+(detector-v).toFixed(1)+" dB":"")+
     (aiMode()?" · AI "+(Number.isFinite(score)?score.toFixed(3):"缺测"):"");
  }
  if(recordingGaps().mask[cursor])$("sleepWaveSelection").textContent=datePrefix+stamp(cursor)+" · 无有效录音";
  renderTransport();
  $("sleepFocusSelection").disabled=false;
  schedule();
 }
 function metrics(){
  const levels=rms();
  if(!levels.length)return;
  // The P20 reference was computed once on file load by sleep.js.
  // Slider changes must not sort tens of thousands of samples again.
  const isAI=aiMode();
  const observed=isAI?aiScores().filter(Number.isFinite).length:levels.length;
  const active=isAI?aiScores().filter(v=>Number.isFinite(v)&&v>=Number(result.ai_score_threshold)).length:
   shortRms().filter(v=>v>=result.threshold_dbfs).length;
  const max=events().reduce((n,e)=>Math.max(n,Number(e.end_sec)-Number(e.start_sec)),0);
  const cells=[
   ["合格片段",events().length+" 段"],
   [isAI?"AI 命中时间":"超响度阈值比例",
    observed?(100*active/observed).toFixed(1)+"%":"—"],
   ["最长片段",relative(max)],
   ["本晚背景 P20",Number.isFinite(result.background_dbfs)?backgroundDb.toFixed(1)+" dBFS":"—"]
  ];
  const root=$("sleepSoundStats");root.replaceChildren();
  for(const [name,value] of cells){
   const item=document.createElement("div");item.className="sleep-sound-stat";
   const label=document.createElement("small");label.textContent=name;
   const strong=document.createElement("strong");strong.textContent=value;
   item.append(label,strong);root.append(item);
  }
  const warning=$("sleepNoiseWarning");
  warning.hidden=isAI||active/levels.length<.90;
  if(!warning.hidden)warning.textContent=
   "阈值过低：整晚至少90%的短时RMS都超过红线；建议调高阈值。";
  const compact=$("sleepNoiseHint");
  compact.hidden=warning.hidden;
  if(!compact.hidden)compact.textContent="阈值过低，几乎整晚都超标，请调高红线";
  $("sleepQuickSummary").textContent=
   !observed?"等待有效得分":events().length+" 段 · "+(active/observed*100).toFixed(1)+
   (isAI?"% AI命中（有效得分）":"% 超响度阈值");
 }
 function plotHourBars(){
  const root=$("sleepHourlyActivity");root.replaceChildren();
  if(!result||!total())return;
  const high=[],seconds=total(),hours=Math.ceil(seconds/3600);
  for(let h=0;h<hours;h++){
   let count=0;
   for(let t=h*3600;t<Math.min(seconds,(h+1)*3600);t++){
    if(aiMode()?Number.isFinite(aiScores()[t])&&aiScores()[t]>=Number(result.ai_score_threshold):
     shortRms()[t]>=result.threshold_dbfs)count++;
   }
   high.push(count);
  }
  const max=Math.max(1,...high);
  for(let i=0;i<hours;i++){
   const btn=document.createElement("button");
   btn.type="button";btn.className="sleep-hour-block";
   btn.setAttribute("aria-label","查看第"+(i+1)+"小时，超阈值"+high[i]+"秒");
   const title=document.createElement("small");
   title.textContent=stamp(i*3600).slice(0,-3);
   const bar=document.createElement("div");bar.className="sleep-hour-bar";
   const fill=document.createElement("span");fill.style.height=(high[i]/max*100)+"%";bar.append(fill);
   const count=document.createElement("strong");count.textContent=high[i]+"s";
   btn.append(title,bar,count);
   btn.onclick=()=>{
    setSpan(Math.min(3600,total()),Math.min(total()-1,i*3600+1800));
    showCursor(Math.min(total()-1,i*3600));
   };
   root.append(btn);
  }
 }
 function renderLayerChoice(){
  const controls=$("sleepAllLayers");if(!controls)return;
  const ids=Object.values(layers).filter(id=>id!==layers.review||!$("sleepReviewOption")?.hidden);
  const count=ids.filter(id=>$(id)?.checked!==false).length;
  controls.classList.toggle("active",count===ids.length);
  controls.setAttribute("aria-pressed",String(count===ids.length));
 }
 function refreshLayers(){renderLayerChoice();schedule();}
 for(const id of Object.values(layers))$(id)?.addEventListener("change",refreshLayers);
 if($("sleepAllLayers"))$("sleepAllLayers").onclick=()=>{
  for(const id of Object.values(layers))if($(id))$(id).checked=true;
  refreshLayers();
 };
 function refreshFilters(){
  if(!result)return;
  metrics();plotHourBars();refreshLayers();
  if(cursor>=0&&!selectedGap)showCursor(cursor,true,true);
  $("sleepPreviousEvent").disabled=!events().length;
  $("sleepNextEvent").disabled=!events().length;
 }
 function update(evt){
  if(!evt||!Array.isArray(evt.levels_dbfs)||!evt.levels_dbfs.length){
   clearGesture(true);panel.hidden=true;result=null;loadReview();resetTransport();return;
  }
  const same=result&&result.id===evt.id;
  const wasLive=!!result?.live;
  if(evt.live){gapCache=null;axisWindow=null;}
  if(evt.live||result?.levels_dbfs!==evt.levels_dbfs||result?.live_loudness_limit_dbfs!==evt.live_loudness_limit_dbfs)
   recordingThreshold=recordedLoudness(evt);
  result=evt;panel.hidden=false;
  if(!same){
   clearGesture(true);
   selectedCue=null;renderCueDetails();
   initializeAxis(evt);
   cursor=-1;$("sleepWaveSelection").textContent="";$("sleepFocusSelection").disabled=true;
   resetTransport();followPlayback=true;
   windowStart=0;windowSpan=total();liveFollow=evt.live?"all":null;
   // Clock time is the default when start time exists; never fabricate it
   // from imported_at. A user's per-recording toggle is retained in memory.
   timeAxisMode=hasRecordingStart()?
    (timeModeById.get(evt.id)||"clock"):"relative";
  }
  else{
   if(wasLive||evt.live){
    initializeAxis(evt);
    if(cursor>=total())cursor=total()-1;
   }
   if(wasLive&&liveFollow!==null&&!pointers.size){
    windowSpan=liveFollow==="all"?total():Math.min(total(),liveFollow);
    windowStart=total()-windowSpan;
   }else{
    windowSpan=clamp(windowSpan,1,total());
    windowStart=clamp(windowStart,0,Math.max(0,total()-windowSpan));
   }
   if(selectedCue)renderCueDetails();
   if(!evt.live)liveFollow=null;
  }
  updateTimeModeLabel();loadReview();
  $("sleepVisualCaveat").textContent=aiMode()?
    result.detection_mode==="speech"?
     "疑似梦话仅表示检测到人声；不能确认说话者在睡眠中，也不上传音频或自动转写。":
     "AI YAMNet 对每秒音频在本机分类；模型得分不是概率，也不是医学诊断。":
    "纵轴是相对本晚背景的 dB，而非校准声压 dB SPL；横轴可切换录制时钟或相对时长。";
  refreshFilters();
 }
 function playFromCursor(){
  if(!result||captureActive||!audioAvailable||selectedGap)return false;
  const now=cursor>=0?cursor:0;
  const skip=$("sleepSkipQuiet").checked;
  let ranges;
  if(skip){
   ranges=events().filter(e=>Number(e.end_sec)>now)
    .map(e=>[Math.floor(Math.max(Number(e.start_sec),now)),Math.ceil(e.end_sec)]);
   if(!ranges.length){
    $("sleepPlaybackStatus").textContent="当前游标之后没有满足筛选条件的片段";
    return false;
   }
   if(ranges.length>3000)ranges=ranges.slice(0,3000);
  }else ranges=[[now,total()]];
  if(!window.BodyTraceNative?.sleepPlaySequence){
   $("sleepPlaybackStatus").textContent="请安装支持连续播放的新版 APK";
   return false;
  }
  $("sleepPlaybackStatus").textContent=skip?"正在准备有效片段连续播放…":
   "正在从 "+stamp(now)+" 播放…";
  selectionPending=false;
  followPlayback=true;
  playheadSeconds=now;
  renderTransport();
  schedule();
  window.BodyTraceNative.sleepPlaySequence(result.id,JSON.stringify(ranges),skip);
  return true;
 }
 // A completed gesture picks a target. Never seek or autoplay from the
 // chart; stop the previous queue once, after the selection is committed.
 function selectPlaybackPoint(sec,keepWindow=false){
  showCursor(sec,false,keepWindow);
  if(captureActive||!audioAvailable)return;
  selectionPending=true;
  const shouldStop=playbackMode!=="idle";
  playbackMode="idle";playheadActive=false;playheadSeconds=-1;
  renderTransport();
  if(shouldStop)window.BodyTraceNative?.sleepStopPlayback?.();
  schedule();
 }
 function playEvent(index){
  const event=events()[index];
  if(!result||!event||captureActive||!audioAvailable)return;
  selectionPending=false;
  showCursor(event.start_sec);
  renderTransport();
  followPlayback=true;
  playheadSeconds=Number(event.start_sec);
  setSpan(Math.min(windowSpan,600),event.start_sec);
  if(window.BodyTraceNative?.sleepPlaySequence){
   window.BodyTraceNative.sleepPlaySequence(result.id,
    JSON.stringify([[Math.floor(event.start_sec),Math.ceil(event.end_sec)]]),true);
  }else if(window.BodyTraceNative?.sleepPlay){
   window.BodyTraceNative.sleepPlay(result.id,Math.floor(event.start_sec),
    Math.min(180,Math.max(1,Math.ceil(event.end_sec-event.start_sec))));
  }
 }
 function moveEvent(direction){
  const list=events();
  if(!list.length)return;
  const origin=cursor>=0?cursor:(direction>0?-1:total());
  let index;
  if(direction>0){
   index=list.findIndex(e=>Number(e.start_sec)>origin);
   if(index<0)index=list.length-1;
  }else{
   index=list.length-1;
   while(index>0&&Number(list[index].start_sec)>=origin)index--;
  }
  playEvent(index);
 }
 $("sleepTimeMode").addEventListener("change",()=>{
  setTimeMode($("sleepTimeMode").value);
 });
 for(const zoom of document.querySelectorAll("[data-sleep-zoom]")){
  zoom.onclick=()=>{if(!result)return;
   const size=zoom.dataset.sleepZoom==="all"?total():Number(zoom.dataset.sleepZoom);
   if(result.live&&(zoom.dataset.sleepZoom==="all"||cursor<0)){
    liveFollow=zoom.dataset.sleepZoom==="all"?"all":size;
    selectedCue=null;renderCueDetails();
    cursor=-1;$("sleepWaveSelection").textContent="";$("sleepFocusSelection").disabled=true;
    windowSpan=Math.min(total(),size);windowStart=total()-windowSpan;
    schedule();return;
   }
   if(zoom.dataset.sleepZoom==="all"&&selectedCue){selectedCue=null;renderCueDetails();if(cursor>=0)showCursor(cursor,true);}
   setSpan(size,cursor>=0?cursor:windowStart+windowSpan/2);
  };
 }
 $("sleepPreviousWindow").onclick=()=>moveSpan(-1);
 $("sleepNextWindow").onclick=()=>moveSpan(1);
 $("sleepPlaySelection").onclick=togglePlayback;
 if($("sleepPlayTop"))$("sleepPlayTop").onclick=togglePlayback;
 $("sleepFocusSelection").onclick=()=>{if(cursor>=0)setSpan(Math.min(600,total()),cursor);};
 $("sleepPreviousEvent").onclick=()=>moveEvent(-1);
 $("sleepNextEvent").onclick=()=>moveEvent(1);
 $("sleepSkipQuiet").addEventListener("change",()=>{
  $("sleepPlaybackStatus").textContent=$("sleepSkipQuiet").checked?
   "已启用跳过安静段：只连播满足阈值、持续时间、空隙规则的片段":
   "普通播放：从游标位置连续播放原录音";
 });
 // Single vertical touch belongs to native page scrolling. Horizontal dragging
 // pans the time axis; holding still enters scrub mode for that gesture only.
 // Use non-passive Touch Events for chart drags and explicit two-finger gestures;
 // mouse/pen retain Pointer Events. Never cancel the first touchstart.
 function localX(evt){return evt.clientX-canvas.getBoundingClientRect().left;}
 function stopHold(){if(holdTimer!==null){clearTimeout(holdTimer);holdTimer=null;}}
 function scrub(x){
  if(!scrubOrigin)scrubOrigin={cursor,selectedCue,selectedGap,selectionPending,liveFollow,followPlayback};
  const {left,right}=plotSize();
  const p=pointAt(clamp(x,left,right));if(p.gap){selectGap(p);return;}
  const next=clamp(Math.floor(p.sec),0,total()-1);
  if(next!==cursor||selectedCue||selectedGap)showCursor(next,false,true);
 }
 function restoreScrub(){
  if(!scrubOrigin)return;
  const previous=scrubOrigin;scrubOrigin=null;selectedCue=previous.selectedCue;selectedGap=null;
  // Interrupted holds must not change the committed position or playback state.
  if(previous.selectedGap)selectGap(previous.selectedGap);
  else if(previous.cursor>=0){renderCueDetails();showCursor(previous.cursor,true,true);}
  else{cursor=-1;$("sleepWaveSelection").textContent="";$("sleepFocusSelection").disabled=true;renderCueDetails();}
  selectionPending=previous.selectionPending;liveFollow=previous.liveFollow;followPlayback=previous.followPlayback;
  renderTransport();schedule();
 }
 function clearGesture(discard){
  stopHold();
  if(discard)scrubOrigin=null;else restoreScrub();
  pointers.clear();gesture=null;gestureHadMultiple=false;lastTap.at=0;
 }
 function resetGesture(){
  const pts=[...pointers.values()];
  if(pts.length===1)gesture={kind:"single",x:pts[0].x,y:pts[0].y,mode:null,moved:false,
   start:windowStart,span:windowSpan,plotWidth:plotSize().plotWidth};
  else if(pts.length>=2){
   const distanceX=Math.max(1,Math.abs(pts[0].x-pts[1].x));
   const distanceY=Math.max(1,Math.abs(pts[0].y-pts[1].y));
   const midX=(pts[0].x+pts[1].x)/2,midY=(pts[0].y+pts[1].y)/2;
   gesture={kind:"dual",mode:null,distanceX,distanceY,midX,midY,
    startYs:pts.map(p=>p.y),span:windowSpan,
    anchor:secAt(midX),low:axisMin,high:axisMax,moved:true};
  }else gesture=null;
 }
 function startPointer(evt){
  if(!result)return;
  pointers.set(evt.pointerId,{x:localX(evt),y:evt.clientY});
  stopHold();
  if(pointers.size>=2){gestureHadMultiple=true;lastTap.at=0;restoreScrub();}
  resetGesture();
  if(pointers.size===1&&!gestureHadMultiple&&typeof setTimeout==="function"){
   holdTimer=setTimeout(()=>{
    holdTimer=null;
    if(gesture?.kind!=="single"||gesture.mode||pointers.size!==1)return;
    gesture.mode="scrub";gesture.moved=true;lastTap.at=0;scrub([...pointers.values()][0].x);
   },400);
  }
 }
 function movePointer(evt){
  if(!pointers.has(evt.pointerId)||!result)return;
  const p=pointers.get(evt.pointerId);
  p.x=localX(evt);p.y=evt.clientY;
  if(!gesture)return;
  if(pointers.size>=2&&gesture.kind==="dual"){
   const pts=[...pointers.values()];
   const midX=(pts[0].x+pts[1].x)/2,midY=(pts[0].y+pts[1].y)/2;
   const distanceX=Math.max(1,Math.abs(pts[0].x-pts[1].x));
   const distanceY=Math.max(1,Math.abs(pts[0].y-pts[1].y));
   const moveY=Math.abs(midY-gesture.midY),moveX=Math.abs(midX-gesture.midX);
   const diffX=Math.abs(distanceX-gesture.distanceX);
   const diffY=Math.abs(distanceY-gesture.distanceY);
   if(!gesture.mode){
    // Do not treat the FIRST finger's vertical move as a pinch. Wait for
    // BOTH fingers to move, then classify same-direction vs opposite-direction.
    const dyA=pts[0].y-gesture.startYs[0];
    const dyB=pts[1].y-gesture.startYs[1];
    const twoMoved=Math.abs(dyA)>6&&Math.abs(dyB)>6;
    if(twoMoved&&dyA*dyB>0&&moveY>8&&moveY>moveX)
     gesture.mode="vertical-pan";
    else if(twoMoved&&dyA*dyB<0&&diffY>12)
     gesture.mode="vertical-zoom";
    else if(diffX>8||moveX>10)gesture.mode="horizontal";
   }
   if(gesture.mode==="vertical-pan"){
    // Only an explicit two-finger vertical drag changes the dB axis.
    const dy=(midY-gesture.midY)/(plotSize().bottom-plotSize().top);
    const delta=dy*(gesture.high-gesture.low);
    adjustAxis(gesture.low+delta,gesture.high+delta);
   }else if(gesture.mode==="vertical-zoom"){
    // Vertical two-finger pinch changes the dB range, not time.
    const range=clamp((gesture.high-gesture.low)*
      gesture.distanceY/distanceY,4,125);
    const center=(gesture.high+gesture.low)/2;
    adjustAxis(center-range/2,center+range/2);
   }else if(gesture.mode==="horizontal"){
    liveFollow=null;
    if(playheadActive)followPlayback=false;
    const {left,plotWidth}=plotSize();
    windowSpan=clamp(gesture.span*gesture.distanceX/distanceX,5,total());
    windowStart=clamp(gesture.anchor-
      (midX-left)/plotWidth*windowSpan,0,Math.max(0,total()-windowSpan));
    schedule();
   }
  }else if(pointers.size===1&&gesture.kind==="single"&&!gestureHadMultiple){
   const dx=p.x-gesture.x,dy=p.y-gesture.y;
   if(!gesture.mode&&Math.max(Math.abs(dx),Math.abs(dy))>=7){
    stopHold();
    gesture.mode=Math.abs(dx)>Math.abs(dy)*1.25?"pan":"page";
    gesture.moved=true;lastTap.at=0;
   }
   if(gesture.mode==="scrub")scrub(p.x);
   else if(gesture.mode==="pan"){
    liveFollow=null;
    if(playheadActive)followPlayback=false;
    windowStart=clamp(gesture.start-dx/gesture.plotWidth*gesture.span,0,Math.max(0,total()-windowSpan));
    schedule();
   }
  }
 }
 function pointerFinish(evt,cancelled){
  const p=pointers.get(evt.pointerId);
  if(!p)return;
  stopHold();
  const single=!gestureHadMultiple&&pointers.size===1&&gesture?.kind==="single";
  const tapped=!cancelled&&single&&!gesture.moved;
  const scrubbed=single&&gesture.mode==="scrub";
  pointers.delete(evt.pointerId);
  if(scrubbed){
   if(cancelled)restoreScrub();
   else{
    scrub(localX(evt));scrubOrigin=null;if(selectedGap)finishGapSelection();else selectPlaybackPoint(cursor,true);
   }
   lastTap.at=0;
  }else if(tapped){
   const p=pointAt(localX(evt)),sec=p.sec,now=Date.now(),x=localX(evt);
   const y=evt.clientY-canvas.getBoundingClientRect().top,{top,left,right}=plotSize();
   const onPlot=x>=left&&x<=right;
   if(onPlot&&p.gap){selectGap(p);finishGapSelection();lastTap.at=0;}
   else if(onPlot&&actualLaneBounds&&y>=actualLaneBounds[0]&&y<=actualLaneBounds[1]){
    const near=overviewCues.reduce((best,p)=>!best||Math.abs(x-p.x)<Math.abs(x-best.x)?p:best,null);
    if(near&&Math.abs(x-near.x)<=12)focusActualCue(near.e);
    else if(evt.pointerType!=="touch")selectPlaybackPoint(sec);
    lastTap.at=0;
   }else if(onPlot&&densityVisible()&&windowSpan>600&&y>=top-45&&y<=top-18){
    if(playheadActive)followPlayback=false;
    setSpan(Math.min(600,total()),sec);showCursor(sec);lastTap.at=0;
   }else if(onPlot&&now-lastTap.at<320&&Math.abs(x-lastTap.x)<32){
    setSpan(Math.min(windowSpan,Math.max(30,windowSpan/2)),sec);
    lastTap.at=0;
   }else if(onPlot){
    // Touching briefly is not a seek. Keep desktop click-to-select and
    // explicit cue/gap navigation, plus double-tap zoom, as before.
    if(evt.pointerType!=="touch")selectPlaybackPoint(sec);
    lastTap={at:now,x};
   }
  }
  resetGesture();
  if(!pointers.size)gestureHadMultiple=false;
 }
 // Native scrolling can cancel touch streams. Finish without selecting a point.
 canvas.addEventListener("pointerdown",evt=>{
  if(evt.pointerType==="touch"||!result)return;
  canvas.setPointerCapture?.(evt.pointerId);startPointer(evt);
 });
 canvas.addEventListener("pointermove",evt=>{if(evt.pointerType!=="touch")movePointer(evt);});
 canvas.addEventListener("pointerup",evt=>{if(evt.pointerType!=="touch")pointerFinish(evt,false);});
 canvas.addEventListener("pointercancel",evt=>{if(evt.pointerType!=="touch")pointerFinish(evt,true);});
 canvas.addEventListener("lostpointercapture",evt=>{
  if(evt.pointerType!=="touch"&&pointers.has(evt.pointerId))pointerFinish(evt,true);
 });
 const touchPoint=t=>({pointerId:"touch:"+t.identifier,pointerType:"touch",clientX:t.clientX,clientY:t.clientY});
 const cancelNative=evt=>{if(evt.cancelable)evt.preventDefault();};
 canvas.addEventListener("touchstart",evt=>{
  if(!result)return;
  // If a one-finger page scroll already won, do not hijack it mid-scroll.
  if(gesture?.mode==="page")return;
  for(const t of evt.changedTouches)startPointer(touchPoint(t));
  if(pointers.size>=2)cancelNative(evt);
 },{passive:false});
 canvas.addEventListener("touchmove",evt=>{
  if(!result||!pointers.size)return;
  // Lock direction at the first deliberate move; vertical wins ambiguous drags.
  for(const t of evt.changedTouches)movePointer(touchPoint(t));
  if(gestureHadMultiple||gesture?.mode==="scrub"||gesture?.mode==="pan")cancelNative(evt);
 },{passive:false});
 function finishTouch(evt,cancelled){
  const wasChart=gestureHadMultiple||gesture?.mode==="scrub"||gesture?.mode==="pan";
  for(const t of evt.changedTouches)pointerFinish(touchPoint(t),cancelled);
  if(wasChart)cancelNative(evt);
 }
 canvas.addEventListener("touchend",evt=>finishTouch(evt,false),{passive:false});
 canvas.addEventListener("touchcancel",evt=>finishTouch(evt,true),{passive:false});
 canvas.addEventListener("contextmenu",evt=>{if(result)evt.preventDefault();});
 canvas.addEventListener("wheel",evt=>{
  if(!result)return;
  evt.preventDefault();
  const sec=secAt(localX(evt)),{left,plotWidth}=plotSize();
  const span=clamp(windowSpan*(evt.deltaY>0?1.2:1/1.2),5,total());
  windowStart=clamp(sec-(localX(evt)-left)/plotWidth*span,
   0,Math.max(0,total()-span));
  liveFollow=null;windowSpan=span;schedule();
 },{passive:false});
 function renderCueDetails(){
  const detail=$("sleepCueDetails");if(!detail)return;
  detail.hidden=!selectedCue;
  if(!selectedCue){detail.textContent="";return;}
  const e=selectedCue,p=e.parameters||{};
  const valid=Number.isFinite(e.detector_offset_ms)&&e.detector_offset_ms>=0&&e.detector_offset_ms<total()*1000;
  const i=valid?Math.floor(e.detector_offset_ms/1000):-1;
  const exact=result.short_levels_dbfs?.length===total(),v=exact&&!recordingGaps().mask[i]?result.short_levels_dbfs[i]:null;
  const limit=recordingThreshold?.values[i];
  const db=Number.isFinite(v)&&Number.isFinite(limit)?" · 差 "+(v-limit>=0?"+":"")+(v-limit).toFixed(1)+" dB":"";
  const count=p.trigger_qualified_seconds,needed=p.trigger_episodes??p.minimum??e.minimum,span=p.trigger_window_seconds;
  const score=Number.isFinite(e.score)?e.score:result.ai_snore_scores?.[i],aiLimit=p.threshold??e.threshold;
  const lines=["实际提醒 "+stamp(e.offset_ms/1000)+(valid?" · 触发 "+stamp(i):" · 未记录触发时间"),
   "触发响度 "+(Number.isFinite(v)?v.toFixed(1)+" dBFS":"未记录")+" / "+
   (recordingThreshold?.actual?"当晚实记门槛 ":"当晚门槛（回算） ")+(Number.isFinite(limit)?limit.toFixed(1)+" dBFS":"不可用")+db,
   "AI "+(Number.isFinite(score)?score.toFixed(3):"未记录")+(Number.isFinite(aiLimit)?" / 门槛 "+aiLimit.toFixed(2):"")+
   " · "+(Number.isFinite(span)?span+" 秒内":"本窗口")+"命中 "+(Number.isFinite(count)?count+" 次":"未记录")+
   (Number.isFinite(needed)?" / 设定 "+needed+" 次":"")+(p.trigger_path==="window_followup"?" · 续播条件":"")];
  if(e.sound_enabled!==false){
   const actual=actualCopies(e),plan=plannedCopies.get(p.trial_id),shaped=p.direct_repeats;
   const duration=p.actualSoundMs,cap=p.soundMsMax;
   const single=Number.isFinite(duration)&&Number.isInteger(shaped)&&shaped>0?(duration-100*(shaped-1))/shaped:0;
   const capped=Number.isInteger(plan)&&plan>shaped&&single>0&&Number.isFinite(cap)&&
    single*plan+100*(plan-1)>cap+2;
   lines.push("本次原计划 "+(plan?"×"+plan:"未记录")+" → 实播 "+(Number.isInteger(actual)?"×"+actual:"未确认")+
    (capped?" · 受 "+(cap/1000)+" 秒时长上限限制":plan>shaped?" · 输出遍数缩减":""));
  }
  detail.textContent=lines.join("\n");
 }
 function focusActualCue(e){
  if(!result||!e||!Number.isFinite(e.offset_ms)||e.offset_ms<0||!total())return;
  const ms=e.detector_offset_ms;
  const sec=Number.isFinite(ms)&&ms>=0&&ms<total()*1000?ms/1000:e.offset_ms/1000;
  if(playheadActive)followPlayback=false;
  selectedCue=e;showCursor(sec,true);setSpan(Math.min(60,total()),sec);renderCueDetails();
  panel.scrollIntoView?.({behavior:"smooth",block:"nearest"});
 }
 window.BodyTraceSleepVisual={cueSoundCopies:actualCopies,focusActualCue,
  focus(start,end){
   if(!result)return;
   const mid=(Number(start)+Number(end))/2;
   showCursor(mid);setSpan(Math.min(600,total()),mid);
   panel.scrollIntoView?.({behavior:"smooth",block:"nearest"});
  },
  focusFeedback(sec){if(!result)return;showCursor(sec);setSpan(Math.min(60,total()),sec);panel.scrollIntoView?.({behavior:"smooth",block:"nearest"});},
  refreshFilters,refreshLayers,resetTransport,updateLive:update,clear(){update(null);},
  setRecording(active){captureActive=!!active;renderTransport();},
  setAudioAvailable(available){audioAvailable=!!available;renderTransport();},
  setReplayPreview,
  setCursor:showCursor,
  playFromCursor,playEvent,
  prepareExternalPlayback(){selectionPending=false;renderTransport();},
  setTimeMode,
  formatTime:(seconds,id)=>result&&result.id===id?stamp(seconds):null,
  state:()=>({id:result?.id||"",seconds:total(),start:windowStart,
   span:windowSpan,wallSpan:timelineGeometry().span,gapSelected:!!selectedGap,cursor,events:events().length,timeAxisMode,
   axisMin,axisMax,backgroundDb,playheadSeconds,playheadActive,followPlayback,selectionPending})
 };
 const priorReceive=window.bodyTraceReceive;
 window.bodyTraceReceive=function(evt){
  if(typeof priorReceive==="function")priorReceive(evt);
  if(evt?.type==="sleep_snore_review"){receiveReview(evt);return;}
  if(evt?.type==="sleep_analysis"&&
    (!window.BodyTraceSleepAcceptsAnalysis||window.BodyTraceSleepAcceptsAnalysis(evt)))update(evt);
  else if(evt?.type==="sleep_playback"||evt?.type==="sleep_playback_position"){
   if(!result||evt.id!==result.id||selectionPending)return;
   if(evt.type==="sleep_playback"){
    playbackMode=evt.paused?"paused":evt.preparing?"preparing":evt.playing?"playing":"idle";
    if(evt.paused&&Number.isFinite(evt.position_ms))playheadSeconds=clamp(evt.position_ms/1000,0,total());
    renderTransport();
   }
   if(evt.playing){
    if(playbackMode!=="playing"){playbackMode="playing";renderTransport();}
    const reported=Number(evt.position_ms);
    // The native player sends its REAL decoded position at ~220ms intervals.
    // Ignore stale packets and reject invalid positions from other sessions.
    if(!Number.isFinite(reported)||reported<0)return;
    playheadSeconds=clamp(reported/1000,0,total());
    playheadActive=true;
    if(followPlayback&&!scrubOrigin&&
       (playheadSeconds<windowStart||playheadSeconds>windowStart+windowSpan)){
     windowStart=clamp(playheadSeconds-windowSpan*.22,0,
      Math.max(0,total()-windowSpan));
    }
   }else if(evt.type==="sleep_playback"){
    playheadActive=false;
   }
   schedule();
  }else if(evt?.type==="sleep_status"&&!Array.isArray(evt?.sessions))update(null);
 };
 if(typeof ResizeObserver==="function")new ResizeObserver(schedule).observe(canvas);
 else window.addEventListener("resize",schedule);
})();
