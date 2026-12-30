/* BodyTrace sleep screen: local-only recording, offline analysis and clip review. */
(function(){
 "use strict";
 const $=id=>document.getElementById(id);
 const receiver=window.bodyTraceReceive;
 let recording=false,sessions=[],selectedId="",analysis=null,busy=false,sleepView="browser";
 let comparisonThreshold=null;
 let wearableEditorId="",wearableSaving=false,experimentUploading="";
 const experimentUploadResults=new Map();
 let pendingDelete="";
 let eventLimit=80,feedbackEventLimit=40;
 let runningAnalysisId="";
 let analysisStarting=false;
 let loadingCachedId="",cacheRequest=0,explicitSelection="";
 let completedAnalysisId="";
 let importing=false;
 let pendingImportId="",pendingFinalizedId="";
 const autoAnalysisAttemptedIds=new Set();
 let startEditorSessionId="";
 let pendingRemoveId="";
 let playbackActive=false,cleanupRunning=false;
 const noiseBySession=new Map();
 const thresholdBySession=new Map();
 const snoreThresholdBySession=new Map();
 const speechThresholdBySession=new Map();
 const detectorModeBySession=new Map();
 const SPEECH_DEFAULT_SCORE=0.20;
 const AI_DEFAULT_SCORE=0.15;
 const AI_HIGH_RECALL_SCORE=0.05;
 function aiAvailable(){
  return Array.isArray(analysis?.ai_snore_scores)&&
   analysis.ai_snore_scores.length===analysis.levels_dbfs?.length;
 }
 function speechAvailable(){
  return Array.isArray(analysis?.ai_speech_scores)&&
   analysis.ai_speech_scores.length===analysis.levels_dbfs?.length;
 }
 function aiActive(){return aiAvailable()&&$("sleepDetectionMode").value==="ai";}
 function speechActive(){return speechAvailable()&&$("sleepDetectionMode").value==="speech";}
 function selectedAiScores(){return speechActive()?analysis.ai_speech_scores:
  aiActive()?analysis.ai_snore_scores:null;}
 function selectedAiActive(){return aiActive()||speechActive();}
 const DEFAULT_ABOVE_BACKGROUND=2.0;
 const clampDb=value=>Math.max(-90,Math.min(-5,Math.round(value*10)/10));
 function estimateNoiseFloor(levels,peaks,shortLevels,local=false){
  if(!Array.isArray(levels))return null;
  const valid=[];
  const hasChannels=Array.isArray(peaks)&&Array.isArray(shortLevels)&&peaks.length===levels.length&&shortLevels.length===levels.length;
  const floor=i=>local&&hasChannels&&levels[i]===-96&&peaks[i]===-96&&shortLevels[i]===-96;
  for(let i=0;i<levels.length;){
   if(floor(i)){
    let end=i+1;while(end<levels.length&&floor(end))end++;
    if(end-i>=5){i=end;continue;}
   }
   const value=levels[i++];
   if(typeof value==="number"&&Number.isFinite(value)&&value>=-96&&value<=0)valid.push(value);
  }
  valid.sort((a,b)=>a-b);
  if(!valid.length)return null;
  return Math.round(valid[Math.floor((valid.length-1)*.20)]*10)/10;
 }
 function noiseFloor(){
  return noiseBySession.get(selectedId)??null;
 }
 function setThreshold(value,update=true){
  const corrected=clampDb(value);
  $("sleepThreshold").value=corrected.toFixed(1);
  if(selectedId)thresholdBySession.set(selectedId,corrected);
  updateThreshold();
  if(update)onFilterChanged();
 }
 function restoreBaseline(){
  const floor=noiseFloor();
  setThreshold(floor===null?-40:floor+DEFAULT_ABOVE_BACKGROUND);
 }
 function onFilterChanged(){
  if(playbackActive&&$("sleepSkipQuiet").checked){
   bridge()?.sleepStopPlayback?.();
   playbackActive=false;
   $("sleepPlaybackStatus").textContent=
    "已修改筛选规则，跳段播放停止，请重新播放";
  }
  applyLiveFilters();
 }
 // Match native filter: only above-threshold seconds count toward minimum;
 // allowed gaps join valid spans but do not count as sound.
 function detectCandidates(levels,peaks,threshold,minimum,maxGap,shortLevels){
  if(!Array.isArray(levels)||!Number.isFinite(threshold)||
     !Number.isInteger(minimum)||minimum<1||minimum>120||
     !Number.isInteger(maxGap)||maxGap<0||maxGap>5)return [];
  const result=[];
  const useShort=Array.isArray(shortLevels)&&shortLevels.length===levels.length;
  const detector=useShort?shortLevels:levels;
  let start=-1,lastHigh=-1,active=0,peak=-96;
  for(let t=0;t<=levels.length;t++){
   const loud=t<levels.length&&Number(detector[t])>=threshold;
   if(loud){
    if(start<0)start=t;
    lastHigh=t;active++;
    const value=Number(peaks?.[t]);
    peak=Math.max(peak,Number.isFinite(value)?value:Number(levels[t]));
   }else if(start>=0&&(t===levels.length||t-lastHigh>maxGap)){
    if(active>=minimum)result.push({
     start_sec:start,end_sec:lastHigh+1,active_sec:active,peak_dbfs:peak
    });
    start=-1;lastHigh=-1;active=0;peak=-96;
   }
  }
  return result;
 }
 // Merge model-positive one-second windows; scores are NOT calibrated probabilities.
 function detectSnoreEvents(scores,threshold,minimum,maxGap){
  if(!Array.isArray(scores)||!Number.isFinite(threshold)||threshold<0||threshold>1||
   !Number.isInteger(minimum)||minimum<1||minimum>120||
   !Number.isInteger(maxGap)||maxGap<0||maxGap>5)return [];
  const found=[];
  let start=-1,lastHigh=-1,active=0,maxScore=0;
  for(let t=0;t<=scores.length;t++){
   const score=scores[t];
   const loud=Number.isFinite(score)&&score>=threshold;
   if(loud){
    if(start<0)start=t;
    lastHigh=t;active++;maxScore=Math.max(maxScore,score);
   }else if(start>=0&&(!Number.isFinite(score)||t-lastHigh>maxGap)){
    if(active>=minimum)found.push({
     start_sec:start,end_sec:lastHigh+1,active_sec:active,
     ai_score:Math.round(maxScore*1000)/1000
    });
    start=-1;lastHigh=-1;active=0;maxScore=0;
   }
  }
  return found;
 }
 function updateDetectorControls(){
  const mode=$("sleepDetectionMode").value;
  const active=selectedAiActive();
  $("sleepAiControls").hidden=!active;
  $("sleepAiScoreControls").hidden=!active;
  $("sleepThresholdWorkbench").hidden=mode!=="level";
  $("sleepDetectionMode").disabled=!aiAvailable()&&!speechAvailable();
  const missing=mode==="speech"&&!speechAvailable();
  $("sleepDetectorNote").textContent=missing?
   "旧录音缺少人声标签；不会自动重新解码。点击补充后可以反复筛选。检测到人声不一定是在说梦话。":
   aiAvailable()||speechAvailable()?"":"AI 结果未生成";
  $("sleepDetectorNote").hidden=!(missing||(!aiAvailable()&&!speechAvailable()));
  $("sleepSpeechUpgrade").hidden=!analysis?.id||speechAvailable()||!aiAvailable();
  $("sleepSpeechUpgrade").disabled=busy||recording;
  $("sleepAiPresetHint").textContent=mode==="speech"?
   "人声模型得分不是概率；标准 0.20/2 秒，高召回 0.05/1 秒；不自动转写。":
   "标准 0.15/2 秒；高召回 0.05/1 秒；仅重新筛选缓存。";
  const score=Number($("sleepSnoreThreshold").value);
  const minimum=Number($("sleepMinSeconds").value);
  const gap=Number($("sleepGapSeconds").value);
  const normalScore=mode==="speech"?SPEECH_DEFAULT_SCORE:AI_DEFAULT_SCORE;
  const standard=active&&Math.abs(score-normalScore)<.001&&minimum===2&&gap===3;
  const recall=active&&Math.abs(score-AI_HIGH_RECALL_SCORE)<.001&&minimum===1&&gap===3;
  for(const [id,pressed] of [["sleepAiStandard",standard],["sleepAiHighRecall",recall]]){
   $(id).classList.toggle("active",pressed);
   $(id).setAttribute("aria-pressed",String(pressed));
  }
 }
 function applyLiveFilters(updateUi=true){
  if(!analysis||!Array.isArray(analysis.levels_dbfs))return false;
  const threshold=Number($("sleepThreshold").value);
  const minimum=Number($("sleepMinSeconds").value);
  const gap=Number($("sleepGapSeconds").value);
  if(!Number.isFinite(threshold)||threshold<-90||threshold>-5||
     !Number.isInteger(minimum)||minimum<1||minimum>120||
     !Number.isInteger(gap)||gap<0||gap>5)return false;
  analysis.threshold_dbfs=threshold;
  analysis.minimum_seconds=minimum;
  analysis.gap_seconds=gap;
  const scoreThreshold=Number($("sleepSnoreThreshold").value);
  analysis.detection_mode=$("sleepDetectionMode").value;
  if(!["ai","speech","level"].includes(analysis.detection_mode))
   analysis.detection_mode="level";
  analysis.ai_score_threshold=scoreThreshold;
  const scores=selectedAiScores();
  analysis.events=analysis.detection_mode==="speech"&&!speechAvailable()?[]:
   scores?detectSnoreEvents(scores,scoreThreshold,minimum,gap):
   analysis.detection_mode==="ai"?[]:
   detectCandidates(analysis.levels_dbfs,
    analysis.peak_levels_dbfs,threshold,minimum,gap,analysis.short_levels_dbfs);
  updateDetectorControls();
  if(updateUi){
   renderEvents();
   window.BodyTraceSleepVisual?.refreshFilters?.();
  }
  return true;
 }
 window.BodyTraceAudioFilter={detect:detectCandidates,
  detectSnoreEvents,estimateNoiseFloor};
 function updateAnalysisProgress(percent,updatedMs){
  const raw=Number(percent);
  const pct=Number.isFinite(raw)?Math.max(0,Math.min(100,Math.floor(raw))):0;
  $("sleepAnalysisProgress").hidden=false;
  $("sleepAnalysisTrack").value=pct;
  $("sleepAnalysisPercent").textContent=pct+"%";
  const stamp=Number(updatedMs)||Date.now();
  const label=new Date(stamp).toLocaleTimeString("zh-CN",
   {timeZone:"Asia/Shanghai",hour12:false});
  $("sleepAnalysisStage").textContent="最后更新 "+label+
   " · "+(pct===0?"正在初始化解码器或读取音频":"已解码约 "+pct+"%")+
   "";
 }
 function clearAnalysisProgress(){
  $("sleepAnalysisProgress").hidden=true;
  runningAnalysisId="";
 }
 const bridge=()=>window.BodyTraceNative||null;
 const pad=n=>String(n).padStart(2,"0");
 const time=ms=>!Number.isFinite(Number(ms))?"未知时间":
  new Date(Number(ms)).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false,
   year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"});
 const clock=ms=>new Date(Number(ms)).toLocaleTimeString("zh-CN",
  {timeZone:"Asia/Shanghai",hour12:false,hour:"2-digit",minute:"2-digit",second:"2-digit"});
 const duration=sec=>{
  const n=Math.max(0,Math.floor(Number(sec)||0));
  return Math.floor(n/3600)+"小时"+pad(Math.floor(n%3600/60))+"分"+pad(n%60)+"秒";
 };
 const statusText=code=>({
  recording:"录音中",saving:"保存中",completed:"已完成",interrupted:"可能被系统中断",failed:"录音失败"
 })[code]||code||"未知";
 function updateThreshold(){
  const raw=Number($("sleepThreshold").value);
  const floor=noiseFloor();
  $("sleepThresholdText").textContent=raw.toFixed(1)+" dBFS";
  $("sleepThresholdRelative").textContent=floor===null?
   "等待背景估算":((raw-floor)>=0?"+":"")+(raw-floor).toFixed(1)+" dB / 背景";
  $("sleepBaselineLabel").textContent=floor===null?"":
   "背景 "+floor.toFixed(1)+" dBFS (P20)";
 }
 function current(){
  return sessions.find(s=>s.id===selectedId)||null;
 }
 const hasCache=target=>!!(target?.levels_cached||target?.live_cache_available);
 const isImported=target=>!!(target?.external_file||target?.source==="imported-audio");
 function missingLiveScores(){
  const info=analysis?.analysis_source==="live_pcm"?analysis.live_analysis_v1:null;
  const missed=Number(info?.missing_seconds)||0,masked=Number(info?.feedback_masked_seconds)||0;
  return {missed,masked,unknown:Math.max(0,missed-masked)};
 }
 function initAnalysis(evt){
   const hasAi=aiAvailable();
   $("sleepDetectionMode").value=detectorModeBySession.get(selectedId)||(hasAi?"ai":"level");
   const knownScore=$("sleepDetectionMode").value==="speech"?
    speechThresholdBySession.get(selectedId)??SPEECH_DEFAULT_SCORE:
    snoreThresholdBySession.get(selectedId)??AI_DEFAULT_SCORE;
   $("sleepSnoreThreshold").value=knownScore.toFixed(2);
   $("sleepSnoreThresholdText").textContent=knownScore.toFixed(2);
   if(!noiseBySession.has(selectedId)){
    const floor=estimateNoiseFloor(evt.levels_dbfs,evt.peak_levels_dbfs,evt.short_levels_dbfs,evt.captured_in_app===true);
    if(floor!==null)noiseBySession.set(selectedId,floor);
   }
   const known=thresholdBySession.get(selectedId);
   setThreshold(known??((noiseFloor()??-42)+DEFAULT_ABOVE_BACKGROUND),false);
   analysis.background_dbfs=noiseFloor();
   applyLiveFilters(false);
 }
 function requestCache(id){
  loadingCachedId=id;
  const request=++cacheRequest;
  busy=true;
  render();
  const args=[id,Number($("sleepThreshold").value),Number($("sleepMinSeconds").value),Number($("sleepGapSeconds").value)];
  if(bridge()?.sleepReadCachedForView)bridge().sleepReadCachedForView(...args,request);
  else bridge().sleepReadCached(...args);
 }
 function readCachedIfAvailable(id){
  const target=sessions.find(s=>s.id===id);
  if(busy||(startTimer&&target?.recovery_pending)||id===activeNightId||(analysis?.id===id&&!analysis.live)||!hasCache(target)||
   !["completed","interrupted"].includes(target.status)||
   !(bridge()?.sleepReadCachedForView||bridge()?.sleepReadCached))return;
  requestCache(id);
 }
 // A view has a single real session ID. Retire the old chart and any pending
 // cache read atomically; changing this ID never starts or stops capture.
 function changeSelection(id){
  if(selectedId===id)return;
  if(loadingCachedId){
   loadingCachedId="";
   busy=!!(analysisStarting||runningAnalysisId);
  }
  if(playbackActive)bridge()?.sleepStopPlayback?.();
  playbackActive=false;
  $("sleepPlaybackStatus").textContent="";
  window.BodyTraceSleepVisual?.clear?.();
  analysis=null;
  pendingReplay=null;lastReplayKey="";
  selectedId=id;
  eventLimit=80;feedbackEventLimit=40;
 }
 function selectSession(id,manual=true){
  if(busy&&!loadingCachedId&&id!==selectedId){
   $("sleepSessionSelect").value=selectedId;
   toast("已有整晚录音正在后台分析，完成后可切换",true);return;
  }
  if(manual){explicitSelection=id;pendingImportId="";pendingFinalizedId="";}
  const switchingLive=activeNightId&&id!==selectedId&&(selectedId===activeNightId||id===activeNightId);
  changeSelection(id);
  if(switchingLive)nightGeneration++;
  render();
  if(switchingLive){showNightFrame();requestNight(true);}
  // A local recording is never decoded just because it was opened.
  // Imported audio cannot have a live trace, so keep import analysis.
  const target=current();
  if(!target||id===activeNightId||
    !(target.status==="completed"||target.status==="interrupted"))return;
  if(hasCache(target))readCachedIfAvailable(id);
  else if(!recording&&!startTimer&&isImported(target)&&!autoAnalysisAttemptedIds.has(id)){
   autoAnalysisAttemptedIds.add(id);
   analyze();
  }
 }
 const nightNumber=v=>v===null||v===undefined||!Number.isFinite(Number(v))?null:Number(v);
 const nightFmt=v=>nightNumber(v)===null?"—":duration(Math.max(0,Number(v)));
 const nightRate=x=>x?.valid_seconds>0&&nightNumber(x.episodes_per_hour)!==null?Number(x.episodes_per_hour).toFixed(1)+" 次/h":"—";
 const nightMode=x=>!x?"待分析":x.source==="offline"?"离线回算":x.armed_seconds>0?(x.silent_seconds>0?"混合":"反馈开启"):(x.valid_seconds>0?"静默":"无有效窗口");
 const nightMetrics=session=>comparisonThreshold===null?session?.snore_metrics:session?.comparison_metrics;
 function validSnoreMetric(m){
  return Number.isFinite(m?.valid_seconds)&&m.valid_seconds>0&&Number.isFinite(m.snore_seconds)&&m.snore_seconds>=0&&m.snore_seconds<=m.valid_seconds;
 }
 function interventionCounts(m){
  const values=["sound_count","vibration_count","mixed_count"].map(k=>nightNumber(m?.[k]));
  if(values.some(v=>v===null||!Number.isSafeInteger(v)||v<0))return {total:null,sound:null,vibration:null,mixed:null};
  const [a,b,c]=values;
  if(c>a||c>b||!Number.isSafeInteger(a+b-c))return {total:null,sound:null,vibration:null,mixed:null};
  return {total:a+b-c,sound:a-c,vibration:b-c,mixed:c};
 }
 function nightValue(session,key){
  const m=nightMetrics(session);
  if(key==="sleep_quality")return nightNumber(session?.sleep_quality);
   if(key==="intervention_count")return interventionCounts(m).total;
  if(key==="snore_fraction")return m?.valid_seconds>0?100*m.snore_seconds/m.valid_seconds:null;
  if(["episodes_per_hour","snore_seconds"].includes(key)&&!(m?.valid_seconds>0))return null;
  return nightNumber(m?.[key]);
 }
 function nightValueText(v,key){
  if(v===null)return "—";
  if(key==="snore_seconds")return nightFmt(v);
  if(key==="episodes_per_hour")return v.toFixed(1)+" 次/h";
  if(key==="snore_fraction")return v.toFixed(1)+"%";
  return String(v);
 }
 function nightBar(root,label,value,max,detail,offline,onClick){
  const row=document.createElement("div");row.style.cssText="display:grid;grid-template-columns:minmax(70px,110px) 1fr minmax(48px,auto);align-items:center;gap:5px;font-size:12px";
  const name=document.createElement(onClick?"button":"span");name.textContent=label;name.title=detail||label;
  if(onClick){name.type="button";name.className="secondary mini";name.style.cssText="padding:2px 4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";name.onclick=onClick;}
  const track=document.createElement("div");track.style.cssText="height:10px;border-radius:3px;background:rgba(128,128,128,.17);overflow:hidden";
  const fill=document.createElement("div");fill.style.cssText="height:100%;border-radius:3px;background:"+(offline?"#879bb7":"#43a88d");
  fill.style.width=value===null?"0%":Math.max(0,Math.min(100,value/max*100))+"%";track.append(fill);
  const count=document.createElement("span");count.textContent=detail;count.style.textAlign="right";
  row.append(name,track,count);root.append(row);
 }
 function renderNightHistory(){
  const root=$("sleepNightHistoryChart");if(!root)return;root.replaceChildren();
  const key=$("sleepNightHistoryMetric").value;
  const rows=sessions.filter(s=>s.status!=="recording").slice(0,14).reverse();
  const max=Math.max(key==="sleep_quality"?5:key==="snore_fraction"?100:1,...rows.map(s=>nightValue(s,key)??0));
  for(const s of rows){
   const val=nightValue(s,key),m=nightMetrics(s);
   const label=s.date_basis==="imported_at"?(s.original_name||"导入"):(s.started_ms?new Date(s.started_ms).toLocaleDateString("zh-CN",{month:"numeric",day:"numeric",timeZone:"Asia/Shanghai"}):"未知");
   nightBar(root,label+(m?.source==="offline"?" 离":!m?" 待":""),val,max,nightValueText(val,key),m?.source==="offline",()=>selectSession(s.id));
  }
  if(!rows.length)root.textContent="暂无历史录音";
 }
 function wearableTemplate(chosen){
  const iso=ms=>new Date(ms+8*3600000).toISOString().slice(0,19)+"+08:00";
  return {schema_version:1,coverage_start:iso(Number(chosen.started_ms)),coverage_end:iso(recordedWall(chosen,Number(chosen.duration_ms))),uncertainty_seconds:120,baseline_bpm:null,sleep_score:null,sleep_minutes:null,awake:[],heart_rate_peaks:[]};
 }
 function renderWearable(chosen){
  const data=chosen.wearable_review_v1,root=$("sleepWearableTimeline"),summary=$("sleepWearableSummary"),editor=$("sleepWearableJson");
  if(!root||!editor)return;
  const disabled=recording||busy||chosen.status==="recording"||wearableSaving||!bridge()?.sleepSaveWearableReview;
  for(const id of ["sleepWearableSave","sleepWearableClear","sleepWearableTemplate"])$(id).disabled=disabled;
  $("sleepWearableExport").disabled=recording||busy||!bridge()?.sleepFeedbackExportSession;
  $("sleepExperimentUpload").disabled=recording||busy||!!experimentUploading||!bridge()?.sleepUploadExperiment;
  $("sleepExperimentUpload").textContent=experimentUploading===chosen.id?"上传中…":"同步本晚";
  $("sleepExperimentUploadStatus").textContent=(experimentUploading===chosen.id?experimentUploadResults.get(chosen.id):null)||
    (chosen.experiment_sync_state==="synced"?"✓ 已同步本晚"+(chosen.levels_cached?"分析与反馈 JSON":"反馈 JSON · 尚无离线分析"):"待上传 · 随每日首次打开或手动同步");
  if(wearableEditorId!==chosen.id){wearableEditorId=chosen.id;editor.value=data?JSON.stringify(data,null,2):"";$("sleepWearableStatus").textContent="";}
  root.replaceChildren();
  if(!data){summary.textContent="尚未录入手环数据 · 可复制精简报告与手环截图";return;}
  const start=Date.parse(data.coverage_start),end=Date.parse(data.coverage_end),tol=Number(data.uncertainty_seconds)*1000;
  const awake=Array.isArray(data.awake)?data.awake:[],peaks=Array.isArray(data.heart_rate_peaks)?data.heart_rate_peaks:[];
  const journal=analysis?.id===chosen.id&&analysis.feedback_journal_version&&!analysis.feedback_journal_error?
    (analysis.feedback_events||[]) : null;
  const cues=journal?.filter(e=>e.kind==="cue")??null;
  const outcomeByTrial=new Map(),reportsByTrial=new Map();
  for(const e of journal||[]){
   if(!e.trial_id)continue;
   if(e.kind==="trial_outcome")outcomeByTrial.set(e.trial_id,e);
   if(e.kind==="self_report"){const list=reportsByTrial.get(e.trial_id)||[];list.push(e.report);reportsByTrial.set(e.trial_id,list);}
  }
  const baseline=nightNumber(data.baseline_bpm);
  const label=t=>clock(t);
  const text=["截图估算 ±"+data.uncertainty_seconds+"s",label(start)+"–"+label(end),"清醒标记 "+awake.length+" 段","心率峰 "+peaks.length+" 个"];
  if(baseline!==null)text.push("基准 "+baseline+" bpm");
  if(nightNumber(data.sleep_score)!==null)text.push("评分 "+data.sleep_score);
  if(nightNumber(data.sleep_minutes)!==null)text.push("睡眠 "+data.sleep_minutes+" 分");
  summary.textContent=text.join(" · ");
  // Each marker can be near several cues. Keep every match rather than invent causality.
  const rows=(cues||[]).map(e=>({e,t:Number(e.time_ms)||Number(chosen.started_ms)+Number(e.offset_ms)})).filter(x=>Number.isFinite(x.t)).sort((a,b)=>a.t-b.t);
  let covered=0,near=0;
  for(const {e,t} of rows){
   const from=t-tol,to=t+tol+60000;
   const inRange=from>=start&&to<=end;
   if(inRange)covered++;
   const aw=awake.filter(x=>Date.parse(x.end)>=from&&Date.parse(x.start)<=to);
   const hr=peaks.filter(x=>Date.parse(x.time)>=from&&Date.parse(x.time)<=to);
   if(inRange&&(aw.length||hr.length))near++;
   const row=document.createElement("div");row.className="sleep-recorded-feedback-row";
   const info=document.createElement("div"),title=document.createElement("strong"),detail=document.createElement("small");
   const p=e.parameters||{};
   title.textContent=label(t)+" · "+[e.sound_enabled?"声 "+(e.volume??"—")+"%":"",e.vibration?"振 "+(p.vibrationAmplitude??"—")+"%":""].filter(Boolean).join(" / ");
   const rel=ms=>{const n=Math.round((ms-t)/1000);return (n>=0?"+":"")+n+"s";};
   const markers=[...aw.map(x=>"清醒 "+label(Date.parse(x.start))+" ("+rel(Date.parse(x.start))+")"),...hr.map(x=>"心率 "+x.bpm+" bpm ("+rel(Date.parse(x.time))+(baseline!==null?", 基准差 "+(x.bpm-baseline)+"":"")+")")];
   const outcome=outcomeByTrial.get(p.trial_id),reports=reportsByTrial.get(p.trial_id)||[];
   const reportLabels={gain_hold:"保持",gain_too_strong:"太强",sound_too_loud:"声音太吵",false_alarm:"误报",gain_too_weak:"太弱",felt_vibration:"感到振动",heard_snoring:"听到鼾声",aware_snoring:"意识到打鼾",turned_side:"翻身",awake_unsure:"醒来原因未知"};
   const result=outcome?("AI "+outcome.snore_seconds+"/"+outcome.valid_seconds+"s"+(outcome.result==="incomplete"?"（观察不完整）":"")):"AI结果未知";
   detail.textContent=[result,...reports.map(v=>reportLabels[v]||v),markers.length?markers.join(" · ")+(inRange?"":" · 覆盖不完整"):inRange?"截图未标记（不等于未觉醒）":"手环覆盖不足"].join(" · ");
   info.append(title,detail);row.append(info);root.append(row);
  }
  summary.textContent+=" · "+(cues===null?"刺激日志待加载或未知":near+"/"+covered+" 个完整覆盖刺激附近有标记");
  if(!rows.length)root.textContent=cues===null?"暂无可对齐的刺激日志":"本晚无自动刺激记录";
 }
 function renderNightDecisionReport(chosen){
  const summary=$("sleepNightDecisionSummary"),hours=$("sleepNightDecisionHours"),reasons=$("sleepNightDecisionReasons");
  if(!summary||!hours||!reasons)return;
  hours.replaceChildren();reasons.replaceChildren();
  const report=chosen?.feedback_report_v1;
  if(!report){summary.textContent="旧录音尚无独立策略报告；原始鼾声统计仍可查看。";return;}
  const lines=[];
  if(chosen.status==="recording")lines.push("录音进行中 · 最近保存的检查点");
  if(report.rule_version===5||report.rule_version===6){
   lines.push("合格鼾声 "+nightFmt(report.armed_qualified_seconds)+" / 有效开启 "+nightFmt(report.armed_valid_seconds));
   if(Number(report.silent_valid_seconds)>0)lines.push("反馈关闭时合格鼾声 "+nightFmt(report.silent_qualified_seconds)+" / 有效关闭 "+nightFmt(report.silent_valid_seconds));
   lines.push("无效或未知 "+nightFmt(report.unknown_seconds));
   const rows=Array.isArray(report.hourly)?report.hourly:[];
   const max=Math.max(1,...rows.map(h=>Number(h.armed_qualified_seconds)||0));
   for(const h of rows){
    const label=chosen.date_basis==="imported_at"?"+"+h.offset_seconds/3600+"h":clock(recordedWall(chosen,h.offset_seconds*1000));
    const v=h.armed_valid_seconds>0?nightNumber(h.armed_qualified_seconds):null;
    nightBar(hours,label,v,max,v===null?"无有效开启数据":nightFmt(v),false);
   }
  }else lines.push("合格鼾声证据未知");
  const e=report.journal_present?report.event_counts:null;
  if(e){
   lines.push("计划 "+e.planned+" · 实际开始 "+e.cue+" · 完成 "+e.execution_completed+" · 失败 "+e.execution_failed);
   const rule=report.rule_version;
    if(rule===5||rule===6){
     const key="v"+rule+"_";
     lines.unshift("V"+rule+" 反馈观察：未检出 "+(e[key+"stopped"]??"—")+" · 续鼾 "+(e[key+"continued"]??"—")+" · 不完整 "+(e[key+"incomplete"]??"—"));
     const other=rule===5?"v6_":"v5_";
     if((e[other+"stopped"]||0)+(e[other+"continued"]||0)+(e[other+"incomplete"]||0)>0)lines.push("另有不同策略版本的观察结果，未混入上方统计。");
    }else lines.unshift("反馈观察口径未知");
   lines.push("人工自报 "+e.self_report+" 条"+(e.other_outcome?" · 旧口径结果 "+e.other_outcome+" 条":""));
   if(e.planned!==e.execution_completed+e.execution_failed)lines.push("计划与完成/失败数不闭合，请核查日志；差额不自动算失败。");
  }else lines.push("反馈事件日志未知");
  summary.textContent=lines.join("\n");
  const labels={disabled:"反馈关闭",no_sound:"未启用输出通道",output_or_washout:"输出或洗脱",stale_inference:"推理过期",invalid_input:"输入无效",observing:"反馈后观察",profile_excluded:"人工拒绝",awaiting_quiet:"等待安静重新监听",night_limit:"达到人工次数上限",cooldown:"冷却间隔",followup:"等待续鼾触发",trigger_ready:"门槛已达到",below_trigger_count:"合格鼾声未达到门槛",trial_planned:"已计划反馈",user_amplitude_limit:"人工强度上限",user_limit_or_excluded:"人工限制或素材排除"};
  const items=Object.entries(report.gate_window_counts||{}).filter(([,v])=>Number.isFinite(v)&&v>0).sort((a,b)=>b[1]-a[1]);
  if(!items.length){reasons.textContent="暂无运行诊断";return;}
  const note=document.createElement("small");note.className="sub";note.textContent="按每次推理决策的主状态计数，不是实际鼾声次数或失败次数。";reasons.append(note);
  for(const [key,n] of items)nightBar(reasons,labels[key]||key,n,items[0][1],n+" 次",false);
 }
 function renderNightExperiment(chosen){
  const panel=$("sleepNightExperiment");if(!panel)return;
  panel.hidden=!chosen||sleepView!=="metrics";
  if(!chosen)return;
  const m=nightMetrics(chosen), mode=nightMode(m), comparing=comparisonThreshold!==null;
  const compare=$("sleepNightCompare"),rebuild=$("sleepNightRebuild");
  if(compare){compare.textContent=comparing?"返回原始指标":"统一回算";compare.disabled=recording||busy;compare.setAttribute("aria-pressed",String(comparing));}
  if(rebuild){rebuild.hidden=!comparing||!!m;rebuild.disabled=recording||busy||!!loadingCachedId;}
  if($("sleepNightCompareHint"))$("sleepNightCompareHint").textContent=comparing?"统一离线 · AI ≥"+comparisonThreshold.toFixed(2)+" · 全部历史同口径，原始数据不变":"按当前反馈 AI 阈值统一回算历史及本次录音";
  const sessionLabel=$("sleepNightSessionLabel");
   if(sessionLabel)sessionLabel.textContent=(chosen.date_basis==="imported_at"?"导入录音 · 起始日期未知":time(chosen.started_ms))+" · "+nightFmt(Number(chosen.duration_ms)/1000);
   $("sleepNightSummary").textContent=m?(comparing?"统一回算":mode)+" · 有效 "+nightFmt(m.valid_seconds)+(m.source==="offline"?" · AI ≥"+Number(m.threshold??0.15).toFixed(2)+(!m.journal_known?" · 反馈日志未知":""):""):
    comparing?(chosen.comparison_metrics_error?"统一回算失败，点刷新重试":"暂无同模型 AI 缓存，请补全后比较"):chosen.snore_metrics_error?"缓存读取失败，点刷新重试":"暂无 AI 指标，选择录音后可分析";
  const kpis=$("sleepNightKpis");kpis.replaceChildren();
   const channels=interventionCounts(m);
   const metrics=[["鼾声片段/h",nightRate(m)],["累计时长",nightValueText(nightValue(chosen,"snore_seconds"),"snore_seconds")],["时间占比",nightValueText(nightValue(chosen,"snore_fraction"),"snore_fraction")],["干预（有输出）",nightValueText(channels.total,"count")],["仅声音 / 仅振动",nightValueText(channels.sound,"count")+" / "+nightValueText(channels.vibration,"count")],["声震混合",nightValueText(channels.mixed,"count")]];
  for(const [label,value] of metrics){const box=document.createElement("div");box.style.cssText="padding:4px;border:1px solid rgba(128,128,128,.25);border-radius:5px;min-width:0";
   const title=document.createElement("small"),number=document.createElement("strong");title.textContent=label;title.style.cssText="display:block;opacity:.75;font-size:11px";number.textContent=value;number.style.cssText="display:block;font-size:14px";box.append(title,number);kpis.append(box);}
  const quality=$("sleepNightQuality");quality.value=String(chosen.sleep_quality||0);
  quality.disabled=chosen.status==="recording"||recording||typeof bridge()?.sleepRateNight!=="function";
  quality.onchange=()=>bridge()?.sleepRateNight?.(chosen.id,Number(quality.value));
  renderNightDecisionReport(chosen);
  renderWearable(chosen);
  const hourly=m?.hourly||[],chart=$("sleepNightHourlyChart");chart.replaceChildren();
  const max=Math.max(1,...hourly.map(h=>h.valid_seconds>0?Number(h.episodes_per_hour)||0:0));
  hourly.forEach((h,i)=>{
   const offset=Number(h.offset_seconds)||i*3600;
   const label=chosen.date_basis==="imported_at"?"+"+(offset/3600)+"h":clock(recordedWall(chosen,offset*1000));
   nightBar(chart,label,h.valid_seconds>0?nightNumber(h.episodes_per_hour):null,max,nightRate(h),m.source==="offline");
  });
  if(!hourly.length)chart.textContent="暂无小时指标";
  const hourLines=hourly.map((h,i)=>"第"+(i+1)+"小时 · "+nightRate(h)+" · 鼾声 "+(h.valid_seconds>0?nightFmt(h.snore_seconds):"—")+" · 有效 "+nightFmt(h.valid_seconds));
  const responses=(m?.responses||[]).map(r=>nightFmt(r.offset_ms/1000)+" "+(r.sound&&r.vibration?"混合":r.sound?"声音":"震动")+" · "+(!r.observed?"未获得有效观察":(r.censored?"至少 ":"")+nightFmt(r.quiet_seconds)+(r.censored?"（观察中断/结束）":"")));
  $("sleepNightDetail").textContent=[...hourLines,...responses,...(m?.source==="offline"?["历史回算不能还原实时反馈后的未检出时长"]:[])].join("\n")||"暂无有效记录";
  $("sleepNightHistory").textContent=sessions.slice(0,14).map(s=>{const n=nightMetrics(s);return time(s.started_ms)+" · "+nightMode(n)+" · "+nightRate(n)+" · "+nightValueText(nightValue(s,"snore_seconds"),"snore_seconds")+" · 干预 "+nightValueText(nightValue(s,"intervention_count"),"intervention_count")+" · 评分 "+(s.sleep_quality||"—");}).join("\n")||"暂无记录";
  renderNightHistory();
 }
 function recordedWall(session,offsetMs){
  let value=Number(session.started_ms)+offsetMs;
  for(const gap of session.recording_breaks_v1||[]){
   if(gap.offset_ms<=offsetMs)value+=gap.gap_ms;
  }
  return value;
 }
 function recordingDfxText(data){
  if(!data||data.v!==1)return "";
  const stops={app_button:"页面主动停止",notification_button:"通知栏主动停止",none:"无主动停止记录"};
  const reasons={user_stop:"正常结束",duration_limit:"达到录音时长上限",service_destroyed:"录音服务被关闭",
   process_exit:"录音进程退出",mic_start_failed:"麦克风启动失败",mic_read_failed:"麦克风读取失败",
   encoder_start_failed:"编码器启动失败",encoder_write_failed:"音频写入失败",audio_finalize_failed:"音频封装失败",
   empty_audio:"未生成有效音频",recording_error:"录音报错",unknown:"原因未确认"};
  const codes={0:"Android 未知原因",1:"进程自行退出",2:"进程收到信号",3:"系统因内存回收",4:"应用崩溃",
   5:"原生崩溃",6:"应用无响应",7:"进程初始化失败",8:"权限变化",9:"资源使用过量",
   10:"系统记录为用户请求",11:"系统记录为用户停止",12:"进程依赖终止",13:"系统其他原因",
   14:"系统冻结",15:"应用状态变化",16:"应用更新"};
  const system=Number.isInteger(data.android_exit_code)?
   (codes[data.android_exit_code]||"Android 退出码 "+data.android_exit_code):"";
  return [stops[data.stop_origin]||"停止来源未知",reasons[data.reason]||reasons.unknown,system,
   data.saved_after_interruption?"已保存断点前音频":(Number(data.pcm_ms)>0?"已采集 "+duration(data.pcm_ms/1000):""),
   data.audio_finalized?"":"音频未正常封装",
   data.battery_exempt===false?"仍受系统电池优化":""].filter(Boolean).join(" · ");
 }
 let startTimer=0,stopTimer=0,startMessage="";
 // Reading an old result uses the analysis UI but not the microphone or decoder.
 const startBlocked=()=>!!(startTimer||cleanupRunning||analysisStarting||runningAnalysisId||(busy&&!loadingCachedId));
 function finishStart(message=""){
  clearTimeout(startTimer);startTimer=0;startMessage=message;
 }
 function finishStop(){
  clearTimeout(stopTimer);stopTimer=0;
 }
 let nativeCaptureWarning="";
 function captureNotice(state){
  return state==="suppressed"?"系统暂时静音麦克风 · 等待恢复":
   state==="waiting"?"暂未写入新音频 · 原会话等待恢复":
   state==="silent"?"持续收到静音采样 · 录音会话保持中":
   state==="recovering"?"麦克风设备失效 · 等待恢复":
   state==="starting"?"正在启动麦克风 · 等待音频":"";
 }
 function applyCaptureNotice(evt){
  nativeCaptureWarning=evt.recording?captureNotice(evt.capture_state):"";
 }
 function renderRecorderStatus(){
  const elapsed=nightFrame?.sample_count;
  const warning=nativeCaptureWarning||nightWarning;
  $("sleepStatus").textContent=stopTimer?"正在停止并保存…":recording?
   (warning||"录音中")+(elapsed?" · "+duration(elapsed):""):startMessage||"未录音";
  $("sleepStatus").classList.toggle("sleep-live",recording);
 }
 function renderQuickSnore(chosen){
  const quick=$("sleepNightQuickSnore");
  if(!quick)return;
  const live=activeNightId&&chosen?.id===activeNightId;
  const source=live&&validSnoreMetric(nightFrame?.snore_metrics)?nightFrame.snore_metrics:chosen?.snore_metrics;
  const offline=chosen?.comparison_metrics;
  const metric=validSnoreMetric(source)?source:validSnoreMetric(offline)?offline:null;
  quick.hidden=!chosen;
  quick.textContent=metric?
   "疑似鼾声累计 "+nightFmt(metric.snore_seconds)+" · "+(100*metric.snore_seconds/metric.valid_seconds).toFixed(1)+"%"+(metric===source?"":" · 离线回算"):
   "疑似鼾声累计：暂无数据";
 }
 function render(){
  syncTimelinePanels();
  renderRecorderStatus();
  const record=$("sleepStart"),recordAction=recording?"停止并保存录音":"开始录音";
  record.disabled=!!stopTimer||(!recording&&startBlocked());
  record.textContent=recording?"■ 停止并保存":"● 开始录音";
  record.title=recordAction;record.setAttribute("aria-label",recordAction);
  record.classList.toggle("is-recording",recording);
  window.BodyTraceSleepVisual?.setRecording?.(recording||!!startTimer);
  $("sleepImport").disabled=importing||busy||recording||!!startTimer;
  $("sleepImport").textContent=importing?"…":"＋";
  $("sleepImport").title=importing?"读取音频信息…":"导入本机音频";
  const chosen=current();
  const recovery=$("sleepRecover");
  if(recovery){
   const interrupted=chosen?.recovery_pending?chosen:sessions.find(item=>item.recovery_pending);
   recovery.hidden=recording||!interrupted;
   recovery.disabled=!!startTimer||cleanupRunning||!!runningAnalysisId;
   if(interrupted){
    recovery.textContent=(interrupted.recovery_save_only?"重试保存":"处理录音断点")+" · "+time(interrupted.started_ms);
    recovery.onclick=()=>bridge()?.sleepRecover?.(interrupted.id);
   }
  }
  const dfx=$("sleepRecordingDfx");
  if(dfx){
   const unavailable=chosen?.no_audio_checkpoint&&!chosen.recording_end_v1?.audio_finalized;
   dfx.textContent=chosen?.id===activeNightId?"":chosen?.recovery_pending?"录音未正常结束，断点仍保存在手机上":
    unavailable?"没有可续录的音频断点，未封装的旧录音可能无法播放":recordingDfxText(chosen?.recording_end_v1);
   dfx.hidden=!dfx.textContent;
  }
  const audioPruned=chosen?.audio_pruned===true;
  window.BodyTraceSleepVisual?.setAudioAvailable?.(!audioPruned&&!chosen?.recovery_pending&&!cleanupRunning);
  if($("sleepCleanOldAudio"))$("sleepCleanOldAudio").disabled=recording||busy||cleanupRunning;
  renderNightExperiment(chosen);
  renderQuickSnore(chosen);
  $("sleepAnalyze").disabled=!chosen||recording||!!startTimer||busy||cleanupRunning||audioPruned||!!chosen?.recovery_pending||!!loadingCachedId||
   !(chosen.status==="completed"||chosen.status==="interrupted");
  const ready=analysis?.id===selectedId&&aiAvailable();
  const {missed,masked,unknown}=missingLiveScores();
  $("sleepAnalyze").textContent=loadingCachedId?"读取结果…":
   busy?"AI 分析中":missed?"手动补算":"分析录音";
  $("sleepAnalyze").hidden=viewingLive()||!chosen||audioPruned||ready&&!unknown&&!busy&&!loadingCachedId;
  $("sleepAnalyzeHint").textContent=chosen?.recovery_pending?
   (chosen.recovery_save_only?"请先保存录音断点":"请先继续录音或停止并保存"):audioPruned?"音频已清理 · 曲线和事件保留":ready?(missed?
   ["录音时已分析",masked?masked+" 秒反馈已排除":"",unknown?unknown+" 秒无 AI 数据":""].filter(Boolean).join(" · "):
   (analysis.analysis_source==="live_pcm"?"录音时已分析":"")):
   hasCache(chosen)?"已有声音数据":recording?"这条录音没有缓存，录音结束后可手动分析":"无预存分析结果，可手动分析此录音";
  $("sleepAnalyzeHint").hidden=viewingLive()||!chosen||busy||!!loadingCachedId||!$("sleepAnalyzeHint").textContent;
  const select=$("sleepSessionSelect");
  select.replaceChildren();
  if(!sessions.length){
   const empty=document.createElement("option");empty.value="";empty.textContent="暂无录音";
   select.append(empty);
  }
  for(const session of sessions){
   const opt=document.createElement("option");opt.value=session.id;
   const prefix=session.original_name||(
    session.date_basis==="imported_at"?"导入音频":time(session.started_ms));
   opt.textContent=session.id===activeNightId?liveLabel(session.started_ms):
    session.recovery_pending?"断点 · "+prefix:session.status==="saving"?prefix+" · 保存中":(hasCache(session)?"✓ ":"")+prefix+
    " · "+duration(Number(session.duration_ms||0)/1000);
   select.append(opt);
  }
  select.value=chosen?.id||"";
  const chosenBytes=Number(chosen?.bytes)||0;
  const chosenDuration=Number(chosen?.duration_ms)||(
   chosen?.ended_ms&&chosen?.started_ms?
    Math.max(0,Number(chosen.ended_ms)-Number(chosen.started_ms)):0);
  const knownTime=!!chosen&&
   (chosen.external_file?
    ["user_supplied","media_date_unverified","filename_inferred",
     "filename_media_end_match"].includes(chosen.date_basis):
    chosen.date_basis!=="imported_at")&&
   Number.isFinite(Number(chosen.started_ms))&&Number(chosen.started_ms)>0;
  const timeSource=!chosen?"":chosen.date_basis==="user_supplied"?
   "手动确认时间":
   chosen.date_basis==="filename_media_end_match"?
    "文件名录制时间（与结束时间吻合）":
   chosen.date_basis==="filename_inferred"?
    "文件名推断录制开始时间":
   chosen.date_basis==="media_date_unverified"?
    "媒体日期（可能是录制结束时间）":
   knownTime?"APP 实际录制时间":"录音开始时间未知";
  $("sleepSelectedFile").textContent=chosen?
   (audioPruned?"已归档 · 声音已清理":chosenBytes>0?(chosenBytes/1048576).toFixed(2)+" MB":"大小未知")+
   " · "+duration(chosenDuration/1000)+" · "+timeSource+
   (hasCache(chosen)?" · 有分析结果":" · 无分析结果"):
   "";
  $("sleepEditStartRow").hidden=!chosen?.external_file;
  if(chosen?.external_file){
   if(startEditorSessionId!==selectedId){
    const ms=knownTime?Number(chosen.started_ms):0;
    $("sleepEditStart").value=ms?
     new Date(ms+8*60*60*1000).toISOString().slice(0,19):"";
    startEditorSessionId=selectedId;
   }
   $("sleepTimeSourceHint").textContent=chosen.date_basis==="filename_media_end_match"?
    "识别了文件名中的录制时间；结合音频时长计算的结束时间与媒体日期接近。这是高置信推断，可手动校正。":
    chosen.date_basis==="filename_inferred"?
    "已提取文件名中的时间（默认按北京时间）。这是录制开始时间的推断，请确认。":
    chosen.date_basis==="media_date_unverified"?
    "内嵌媒体日期可能是文件结束写入时间，不一定是录制开始；请优先根据文件名确认。":
    knownTime?"当前录制起点已指定。修改这里只更新时间轴，不会重新分析 AI。":
    "此录音没有可信的起始时间。手动填入后横轴即可显示凌晨 03:00 等真实时间。";
  }
  $("sleepLibraryCount").textContent=sessions.length+" 条记录";
  $("sleepSelected").textContent=chosen?
   "已选："+(chosen.date_basis==="imported_at"?"导入录音（未知录制起始日期）":
    time(chosen.started_ms))+" · "+statusText(chosen.status):
   "";
  const history=$("sleepHistory");history.replaceChildren();
  if(!sessions.length){
   const empty=document.createElement("p");empty.className="sub";
   empty.textContent="还没有录音记录。首次使用请先授予麦克风权限，再点击开始。";
   history.append(empty);
  }
  for(const item of sessions){
   const card=document.createElement("article");
   card.className="sleep-history-card"+(item.id===selectedId?" selected":"");
   const title=document.createElement("strong");
   title.textContent=item.id===activeNightId?liveLabel(item.started_ms):(item.date_basis==="imported_at"?
    "导入录音 · 原始开始时间未提供":time(item.started_ms))+
    " · "+statusText(item.status);
   const extra=document.createElement("div");extra.className="sub";
   const millis=item.recovery_pending?Number(item.duration_ms||0):Number(item.duration_ms)>0?Number(item.duration_ms):
    (item.ended_ms||Date.now())-item.started_ms;
   const sourceLabel=item.external_file?"引用原文件 · 不占用音频副本空间":
    item.source==="imported-audio"?"旧版导入副本":"APP 内录制";
   extra.textContent=item.id===activeNightId?"本机录制 · 实时更新":sourceLabel+" · "+
    (item.original_name?item.original_name+" · ":"")+
    "时长 "+duration(millis/1000)+" · "+
     (item.audio_pruned?"已归档 · 声音已清理":Number(item.bytes)>0?(Number(item.bytes)/1048576).toFixed(2)+" MB":
       "文件大小未确定")+"（音频文件）"+
     (item.levels_cached?" · ✓ 波形已缓存":" · 未解析");
   card.append(title,extra);
   if(item.error){
    const err=document.createElement("p");err.className="sleep-error";
    err.textContent=item.error;card.append(err);
   }
   const actions=document.createElement("div");actions.className="sleep-history-actions";
   const choose=document.createElement("button");
   choose.type="button";choose.className="mini"+(item.id===selectedId?" active":"");
   choose.textContent=item.id===selectedId?"已选中":"查看";
   choose.onclick=()=>{selectSession(item.id);$("sleepCollectionDetails").open=false;};
   actions.append(choose);
   if(!item.recovery_pending&&!item.external_file&&item.source==="local-microphone"&&
       item.status!=="recording"&&item.status!=="saving"&&Number(item.bytes)>1024){
    const exportButton=document.createElement("button");
    exportButton.type="button";exportButton.className="mini secondary";
    exportButton.textContent="导出 M4A 到手机";
    exportButton.onclick=()=>{
     if(!bridge()?.sleepExport){toast("需要新版 APK 才能导出录音",true);return;}
     bridge().sleepExport(item.id);
    };
    actions.append(exportButton);
   }
   if(!cleanupRunning&&!recording&&item.status!=="recording"&&item.status!=="saving"){
    const del=document.createElement("button");
    del.type="button";del.className="mini danger-soft";
    const external=!!item.external_file;
    const ownedCopy=item.source==="imported-audio";
    del.textContent=pendingRemoveId===item.id?"正在移除…":
     pendingDelete===item.id?
       (external?"确认移出（不删原件）":"确认清除 APP 内文件"):
       external?"移出列表（保留原文件）":
       ownedCopy?"清除导入副本":"删除 APP 录音";
    del.disabled=pendingRemoveId===item.id||!!runningAnalysisId&&
     runningAnalysisId===item.id&&busy;
    del.onclick=()=>{
     if(pendingDelete!==item.id){
      pendingDelete=item.id;render();return;
     }
     if(!bridge()?.sleepDelete){toast("请安装支持移除录音的版本",true);return;}
     pendingRemoveId=item.id;render();
     bridge().sleepDelete(item.id);
    };
    actions.append(del);
   }
   card.append(actions);history.append(card);
  }
  renderEvents();
 }
 let replayResult=null,replaySession="",replayTimer=0,replayLimit=60;
 const replayIds=["sleepReplayWindow","sleepReplayCount","sleepReplayAI","sleepReplayRise","sleepReplayRepeat"];
 function replayParams(){
  const raw=replayIds.map(id=>String($(id).value).trim());
  if(raw.some(v=>!v))return null;
  const n=raw.map(Number);
  if(n.some(v=>!Number.isFinite(v))||n[0]<5||n[0]>120||n[1]<1||n[1]>Math.min(30,n[0])||n[2]<.01||n[2]>.8||n[3]<0||n[3]>30||n[4]<15||n[4]>300)return null;
  return {window:n[0],count:n[1],ai:n[2],rise:n[3],repeat:n[4]};
 }
 function loadReplaySettings(){
  $("sleepReplayWindow").value=$("sleepFeedbackTriggerWindow").value;
  $("sleepReplayCount").value=$("sleepFeedbackMinimum").value;
  $("sleepReplayAI").value=$("sleepFeedbackThreshold").value;
  $("sleepReplayRise").value=$("sleepFeedbackTriggerRise").value;
  $("sleepReplayRepeat").value=$("sleepFeedbackRepeat").value;
  try{
   const saved=JSON.parse(bridge()?.sleepReplaySettingsForPreview?.()||"{}");
   ["window","count","ai","rise","repeat"].forEach((k,i)=>{if(Number.isFinite(saved[k]))$(replayIds[i]).value=String(saved[k]);});
  }catch(_){}
 }
 // Real cues are independent of the simulator. Filter only to known media offsets
 // for this chronological comparison list; the recorded intervention list
 // retains entries even when an old log lacks a usable offset.
 function replayActualRows(){
  return (Array.isArray(analysis?.feedback_events)?analysis.feedback_events:[])
   .filter(e=>e?.kind==="cue"&&(e.sound_enabled!==false||e.vibration!==false)&&Number.isFinite(e.offset_ms)&&e.offset_ms>=0)
   .map(e=>({second:e.offset_ms/1000,actual:true,event:e}));
 }
 // A missing/corrupt journal is not a measured zero even when the simulator is ready.
 function replayActualSummary(actual){
  if(analysis?.feedback_journal_error)return actual.length?"实际 "+actual.length+" 次（日志不完整）":"实际 日志读取失败";
  if(!analysis?.feedback_journal_version&&!actual.length)return "实际 无日志，无法判断";
  return "实际 "+actual.length+" 次";
 }
 function renderReplayRows(actual,simulation=null,p=null){
  const list=$("sleepReplayList");list.replaceChildren();
  const items=[...actual,...(simulation?.markers||[]).map(e=>({...e,actual:false}))].sort((x,y)=>x.second-y.second);
  for(const m of items.slice(0,replayLimit)){
   const row=document.createElement("div");row.className="sleep-recorded-feedback-row";
   const label=document.createElement("strong");
   const kind=m.actual?"实际 "+(m.event.sound_enabled===false?"纯振动":"×"+(window.BodyTraceSleepVisual?.cueSoundCopies?.(m.event)??"?")):
    "模拟 ×"+(m.planned_sound_copies??"?");
   label.textContent=(window.BodyTraceSleepVisual?.formatTime?.(m.second,analysis.id)||duration(m.second))+" · "+kind;
   label.style.color=m.actual?"#9380ce":"#329875";
   const controls=document.createElement("div");controls.className="actions";
   for(const name of ["定位","回听"]){
    const btn=document.createElement("button");btn.type="button";btn.className="secondary mini";btn.textContent=name;
    btn.disabled=name==="回听"&&(recording||cleanupRunning||current()?.audio_pruned===true);
    btn.onclick=()=>{
     if(m.actual)window.BodyTraceSleepVisual?.focusActualCue?.(m.event);else window.BodyTraceSleepVisual?.focusFeedback?.(m.second);
     if(name==="回听"&&!recording){
      window.BodyTraceSleepVisual?.prepareExternalPlayback?.();
      const from=Math.max(0,Math.floor(m.second)-10);
      bridge()?.sleepPlay?.(analysis.id,from,Math.min(30,analysis.levels_dbfs.length-from));
     }
    };controls.append(btn);
   }
   const info=document.createElement("div");info.append(label);
   if(m.actual&&!analysis.live&&simulation&&p){
    const detail=document.createElement("small"),end=m.second+Math.max(0,Number(m.event.planned_duration_ms)||0)/1000+1.5;
    const before=simulation.hits.filter(t=>t>=m.second-p.window&&t<m.second).length,
     after=simulation.hits.filter(t=>t>=end&&t<end+p.window).length;
    detail.textContent=" · 当前参数：前"+p.window+"秒 "+before+"次 / 后"+p.window+"秒 "+after+"次";info.append(detail);
   }
   row.append(info,controls);list.append(row);
  }
  if(items.length>replayLimit){const btn=document.createElement("button");btn.type="button";btn.className="secondary mini";btn.textContent="更多 "+replayLimit+"/"+items.length;btn.onclick=()=>{replayLimit+=60;renderReplayRows(actual,simulation,p);};list.append(btn);}
 }
 function setReplayIssue(message){
  const summary=$("sleepReplayStatus");
  const actual=replayActualRows();
  summary.hidden=false;summary.textContent=replayActualSummary(actual)+" · 模拟："+message;
  // Invalidate the old simulation only. Do not erase real cues or keep
  // stale simulated before/after metrics after editing, waiting or error.
  renderReplayRows(actual);
  window.BodyTraceSleepVisual?.setReplayPreview?.(selectedId,{status:"unavailable",message});
 }
 let pendingReplay=null,liveReplaySeq=0,lastReplayKey="",lastReplayAt=0,liveReplayIssue="";
 function refreshLiveReplay(key,p){
  const now=Date.now(),source=analysis.ai_snore_scores;
  if(!bridge()?.sleepLiveReplay){setReplayIssue("需更新 APK");return false;}
  if(!source.some(Number.isFinite)){setReplayIssue("等待 AI 得分");return false;}
  if(viewingLive()&&nightVisible()&&!nightLoading()&&
     (key!==lastReplayKey||now-lastReplayAt>=30000)){
   lastReplayKey=key;lastReplayAt=now;liveReplayIssue="";
   const request=++liveReplaySeq;
   pendingReplay={key,request,source,through:source.length,limits:[],floors:[],hits:[],markers:[]};
   try{bridge().sleepLiveReplay(selectedId,JSON.stringify(p),source.length,request);}
   catch(_){pendingReplay=null;liveReplayIssue="重算失败，请重试";}
  }
  if(liveReplayIssue){setReplayIssue(liveReplayIssue);return false;}
  if(replayResult?.key===key&&replayResult.source===source)return true;
  setReplayIssue(pendingReplay?.key===key?"计算中…":"待重算");
  return false;
 }
 function acceptLiveReplay(evt){
  const task=pendingReplay;
  if(!task||evt.request!==task.request||!viewingLive()||evt.id!==selectedId||
     task.source!==analysis?.ai_snore_scores||task.key!==selectedId+JSON.stringify(replayParams()))return;
  const from=evt.from_second??0,end=evt.to_second??evt.through_second;
  if(evt.error||evt.through_second!==task.through||from!==task.limits.length||
    !Number.isInteger(end)||end<=from||end>task.through||
    !["markers","hits","limits","floors"].every(k=>Array.isArray(evt[k]))||
    evt.limits.length!==end-from||evt.floors.length!==end-from){
   pendingReplay=null;liveReplayIssue="重算失败，请重试";setReplayIssue(liveReplayIssue);return;
  }
  for(const key of ["markers","hits","limits","floors"])task[key].push(...evt[key]);
  if(end!==task.through)return;
  pendingReplay=null;replayResult=task;
  renderReplay();
 }
 function renderReplay(){
  const panel=$("sleepReplayPanel"),valid=analysis?.id===selectedId&&aiAvailable()&&Array.isArray(analysis.short_levels_dbfs)&&analysis.short_levels_dbfs.length===analysis.levels_dbfs.length;
  panel.hidden=!valid;$("sleepReplayControls").hidden=!valid;$("sleepReplayLoad").hidden=!valid;
  if(!valid){window.BodyTraceSleepVisual?.setReplayPreview?.("",null);return;}
  if(replaySession!==selectedId){replaySession=selectedId;replayResult=null;lastReplayKey="";replayLimit=60;loadReplaySettings();}
  const p=replayParams();
  if(!p){setReplayIssue("参数超出范围");return;}
  const key=selectedId+JSON.stringify(p);
  if(analysis.live){
   if(!refreshLiveReplay(key,p))return;
  }else if(replayResult?.key!==key||replayResult.source!==analysis.ai_snore_scores){
   if(!bridge()?.sleepReplayPreview){setReplayIssue("需更新 APK");return;}
   try{const result=JSON.parse(bridge().sleepReplayPreview(JSON.stringify({...p,scores:analysis.ai_snore_scores,rms:analysis.levels_dbfs,shortRms:analysis.short_levels_dbfs})));
    if(result.error||!Array.isArray(result.markers)||!Array.isArray(result.hits))throw Error("模拟结果不完整");replayResult={...result,key,source:analysis.ai_snore_scores};replayLimit=60;
   }catch(e){setReplayIssue("重算失败，请重试");return;}
  }
  const actual=replayActualRows();
  $("sleepReplayStatus").textContent=replayActualSummary(actual)+" · 模拟 "+replayResult.markers.length+" 次 · 有效鼾声 "+replayResult.hits.length+" 次"+(analysis.live?" · 模拟截至 "+duration(replayResult.through):"");
  renderReplayRows(actual,replayResult,p);
  window.BodyTraceSleepVisual?.setReplayPreview?.(selectedId,{through:replayResult.through,markers:replayResult.markers,limits:replayResult.limits,floors:replayResult.floors,ai:p.ai,rise:p.rise});
 }
 for(const id of replayIds)$(id).oninput=()=>{clearTimeout(replayTimer);replayTimer=setTimeout(renderReplay,120);};
 $("sleepReplayLoad").onclick=()=>{$("sleepShowReplayMarkers").checked=true;replayResult=null;lastReplayKey="";loadReplaySettings();renderReplay();window.BodyTraceSleepVisual?.refreshLayers?.();};
 $("sleepReplayApply").onclick=()=>{const p=replayParams();if(!p)return;for(const [id,val] of [["sleepFeedbackTriggerWindow",p.window],["sleepFeedbackMinimum",p.count],["sleepFeedbackThreshold",p.ai],["sleepFeedbackTriggerRise",p.rise],["sleepFeedbackRepeat",p.repeat]])$(id).value=val;$("sleepFeedbackRepeat").dispatchEvent(new Event("input"));$("sleepFeedbackRepeat").dispatchEvent(new Event("change"));};
 const phoneFlipLabel=direction=>({face_up:"翻到屏幕朝上",face_down:"翻到屏幕朝下"}[direction]||"手机翻转");
 let flipHistorySession=null,flipHistoryLimit=30;
 function renderPhoneFlipHistory(record){
  const panel=$("sleepPhoneFlips"),root=$("sleepPhoneFlipList"),note=$("sleepPhoneFlipNote");
  if(!panel||!root||!note)return;
  if(flipHistorySession!==selectedId){flipHistorySession=selectedId;flipHistoryLimit=30;panel.open=false;}
  panel.hidden=!record;root.replaceChildren();if(!record)return;
  const events=Array.isArray(record.feedback_events)?record.feedback_events:[];
  const entries=events.filter(e=>e?.kind==="phone_flip"&&Number.isFinite(e.offset_ms)&&e.offset_ms>=0)
   .sort((a,b)=>a.offset_ms-b.offset_ms);
  const monitor=events.find(e=>e?.kind==="phone_flip_monitor");
  $("sleepPhoneFlipCount").textContent=entries.length||monitor?.available===true?entries.length+" 次":"";
  note.textContent=record.feedback_journal_error?"日志读取失败，记录可能不完整。":entries.length?
   "只记录手机翻转，不代表身体翻身，也不改变提醒。":
   monitor?.available===true?"这段录音没有记录到翻转。":monitor?.available===false?
   "这段录音未能开启手机翻转检测。":"这段录音没有手机翻转日志。";
  for(const e of entries.slice(0,flipHistoryLimit)){
   const row=document.createElement("div"),info=document.createElement("div"),stamp=document.createElement("time"),label=document.createElement("small");
   row.className="sleep-recorded-feedback-row";
   const sec=e.offset_ms/1000;
   if(Number.isFinite(e.time_ms)&&e.time_ms>0){
    stamp.textContent=time(e.time_ms);stamp.dateTime=new Date(e.time_ms).toISOString();
   }else stamp.textContent="+"+duration(sec);
   label.textContent=phoneFlipLabel(e.direction)+(e.screen_off===true?" · 熄屏":e.screen_off===false?" · 亮屏":"");
   info.append(stamp,label);row.append(info);
   if(sec<(record.levels_dbfs?.length||0)){
    const btn=document.createElement("button");btn.className="secondary mini";btn.type="button";btn.textContent="定位";
    btn.onclick=()=>window.BodyTraceSleepVisual?.focusFeedback?.(sec);row.append(btn);
   }
   root.append(row);
  }
  if(entries.length>flipHistoryLimit){
   const btn=document.createElement("button");btn.type="button";btn.className="secondary mini";btn.textContent="查看更多";
   btn.onclick=()=>{flipHistoryLimit+=30;renderPhoneFlipHistory(record);};root.append(btn);
  }
 }
 let interventionSession=null,interventionLimit=40;
 function renderInterventionTimes(){
  const panel=$("sleepInterventionTimes"),root=$("sleepInterventionList"),note=$("sleepInterventionNote");
  if(interventionSession!==selectedId){interventionSession=selectedId;interventionLimit=40;panel.open=false;}
  const current=analysis?.id===selectedId?analysis:null;
  renderPhoneFlipHistory(current);
  panel.hidden=!current;root.replaceChildren();if(!current)return;
  const entries=(Array.isArray(current.feedback_events)?current.feedback_events:[])
   .filter(e=>e?.kind==="cue"&&(e.sound_enabled!==false||e.vibration!==false))
   // Monotonic recording offsets preserve order even if the phone's wall clock changes.
   .sort((a,b)=>(a.offset_ms??Infinity)-(b.offset_ms??Infinity));
  const known=!!current.feedback_journal_version||entries.length>0;
  $("sleepInterventionCount").textContent=known?entries.length+" 次":"无日志";
  note.textContent=current.feedback_journal_error?"反馈日志读取失败，列表可能不完整。":
   !known?"这段录音没有保存干预日志，无法回溯。":
   entries.length?"手机本地时间 · 以系统开始输出为准":"本段没有实际干预记录。";
  const pad=n=>String(n).padStart(2,"0");
  const format=date=>date.getFullYear()+"/"+pad(date.getMonth()+1)+"/"+pad(date.getDate())+" "+
   [date.getHours(),date.getMinutes(),date.getSeconds()].map(pad).join(":");
  for(const e of entries.slice(0,interventionLimit)){
   const row=document.createElement("div");row.className="sleep-recorded-feedback-row";
   const info=document.createElement("div"),time=document.createElement("time"),type=document.createElement("small");
   const date=new Date(e.time_ms);
   if(Number.isFinite(e.time_ms)&&e.time_ms>0&&Number.isFinite(date.getTime())){
    time.textContent=format(date);time.dateTime=date.toISOString();
   }else time.textContent="未记录钟表时间";
   const sound=e.sound_enabled===true||e.sound_enabled==null&&e.vibration===false;
   type.textContent=[sound?"提示音":"",e.vibration===true?"振动":""].filter(Boolean).join("＋")||"输出方式未记录";
   info.append(time,type);row.append(info);
   const detectorValid=Number.isFinite(e.detector_offset_ms)&&e.detector_offset_ms>=0&&
    e.detector_offset_ms<current.levels_dbfs.length*1000;
   const focusMs=detectorValid?e.detector_offset_ms:e.offset_ms;
   if(Number.isFinite(focusMs)&&focusMs>=0){
    const locate=document.createElement("button");locate.type="button";locate.className="secondary mini";
    locate.textContent=detectorValid?"定位触发":"定位播报";locate.onclick=()=>window.BodyTraceSleepVisual?.focusActualCue?.(e);
    row.append(locate);
   }
   root.append(row);
  }
  if(entries.length>interventionLimit){
   const more=document.createElement("button");more.type="button";more.className="secondary mini";
   more.textContent="更多（已显示 "+interventionLimit+"/"+entries.length+"）";
   more.onclick=()=>{interventionLimit+=40;renderInterventionTimes();};root.append(more);
  }
 }
 function renderRecordedFeedback(){
  const panel=$("sleepRecordedFeedback"),root=$("sleepRecordedFeedbackList");
  const valid=analysis?.id===selectedId;
  renderReplay();
  // The live journal is a chart projection, not the entire exportable log.
  panel.hidden=!valid||analysis.live;$("sleepFeedbackTimelineLegend").hidden=!valid;
  root.replaceChildren();if(!valid||analysis.live)return;
  const items=Array.isArray(analysis.feedback_events)?analysis.feedback_events:[];
  const cues=items.filter(e=>e.kind==="cue"),sounds=cues.filter(e=>e.sound_enabled??!e.vibration),vibrations=cues.filter(e=>e.vibration);
  const previews=items.filter(e=>e.kind==="preview").length,manual=items.filter(e=>e.kind==="manual").length;
  $("sleepRecordedFeedbackSummary").textContent=analysis.feedback_journal_error?"日志读取失败："+analysis.feedback_journal_error:!analysis.feedback_journal_version?"旧录音或导入文件：未记录反馈事件，无法追溯是否播放。":`自动反馈 ${cues.length} 次 · 声音 ${sounds.length} · 震动 ${vibrations.length} · 试听 ${previews} · 标记 ${manual}`;
  $("sleepFeedbackSessionExport").disabled=!analysis.feedback_journal_version||!bridge()?.sleepFeedbackExportSession;
  const filter=$("sleepRecordedFeedbackFilter").value;
  const filtered=items.filter(e=>e.kind!=="phone_flip"&&e.kind!=="phone_flip_monitor").filter(e=>filter==="all"||filter===e.kind||filter==="sound"&&e.kind==="cue"&&(e.sound_enabled??!e.vibration)||filter==="vibrate"&&e.kind==="cue"&&e.vibration||filter==="switch"&&["feedback_on","feedback_off"].includes(e.kind)).sort((a,b)=>Number(a.offset_ms)-Number(b.offset_ms));
  for(const e of filtered.slice(0,feedbackEventLimit)){
   const sec=Math.max(0,Number(e.offset_ms)||0)/1000;
   const label=window.BodyTraceSleepVisual?.formatTime?.(sec,analysis.id)||clock(analysis.started_ms+sec*1000);
   const selfLabels={gain_hold:"保持强度",gain_too_strong:"太强",sound_too_loud:"声音太吵",false_alarm:"误报",gain_too_weak:"太弱",felt_vibration:"感到振动",heard_snoring:"听到自己的鼾声",aware_snoring:"意识到自己在打鼾",turned_side:"已翻身侧睡",awake_unsure:"醒来原因不确定"};
   const name=e.kind==="trial_outcome"?({stopped:e.observation_schema>=2?"观察期未检出":"旧口径低鼾",reduced:"鼾声候选减少",continued:e.observation_schema>=3?"播报后仍有鼾声":"未明显减少",incomplete:"观察不完整"}[e.result]||"试验结果"):e.kind==="self_report"?(selfLabels[e.report]||"夜间自报"):e.kind==="feedback_on"?"开启反馈":e.kind==="feedback_off"?"关闭反馈":e.kind==="manual"?"手动标记":e.kind==="preview"?"手动试听":e.kind==="control"?"无刺激对照":e.kind==="planned"?"计划反馈":e.kind==="execution_completed"?"输出完成":e.kind==="execution_failed"?"输出失败":e.kind==="gain_adjustment"?"强度调整":e.kind==="snore_detected"?"检测到鼾声":e.kind==="quiet_rearmed"?"安静后保留音量":"自动"+(e.vibration&&e.sound_enabled?"声音＋震动":e.vibration?"震动":"提示音");
   const sound=[...$("sleepFeedbackSound").options].find(o=>o.value===e.sound)?.textContent.split(" · ")[0]||e.sound||"";
   const meta=[];if(e.kind==="snore_detected"&&Number.isFinite(e.score))meta.push("AI确认候选");if(e.kind==="self_report"){if(e.source==="phone_flip")meta.push("锁屏翻手机自报");meta.push(e.linked?"关联近期刺激":"未关联刺激");}if(e.kind==="trial_outcome")meta.push(`${e.snore_seconds||0}/${e.valid_seconds||0}s 鼾声候选`);if(e.kind!=="control"&&e.kind!=="self_report"&&e.kind!=="trial_outcome"){if(e.sound_enabled??!e.vibration){if(e.sound)meta.push(sound+" · "+e.volume+"%");}if(e.vibration)meta.push((e.parameters?.vibrationPattern||"震动")+" · "+(e.parameters?.vibrationAmplitude??"系统默认")+"%");}if(Number.isFinite(e.score))meta.push("AI "+e.score.toFixed(3));if(Number(e.planned_duration_ms)>0)meta.push((e.planned_duration_ms/1000).toFixed(2)+"s");
   if(Number.isFinite(e.detector_offset_ms))meta.push("检测 "+(window.BodyTraceSleepVisual?.formatTime?.(e.detector_offset_ms/1000,analysis.id)||duration(e.detector_offset_ms/1000)));
   const row=document.createElement("div");row.className="sleep-recorded-feedback-row";const info=document.createElement("div"),title=document.createElement("strong"),detail=document.createElement("small");title.textContent=label+" · "+name;detail.textContent=meta.join(" · ");info.append(title,detail);
   const controls=document.createElement("div");controls.className="actions";const focus=document.createElement("button"),play=document.createElement("button");focus.type=play.type="button";focus.className=play.className="secondary mini";focus.textContent="定位";play.textContent="回听";const from=Math.max(0,Math.floor(sec)-3),end=Math.min(analysis.levels_dbfs.length,Math.ceil(sec+Math.max(3,(Number(e.planned_duration_ms)||0)/1000+3)));
   const locate=()=>e.kind==="cue"?window.BodyTraceSleepVisual?.focusActualCue?.(e):window.BodyTraceSleepVisual?.focusFeedback?.(sec);focus.onclick=locate;play.onclick=()=>{locate();window.BodyTraceSleepVisual?.prepareExternalPlayback?.();bridge()?.sleepPlay?.(analysis.id,from,Math.max(1,end-from));};play.disabled=recording||cleanupRunning||current()?.audio_pruned===true||current()?.recovery_pending||end<=from;controls.append(focus,play);row.append(info,controls);root.append(row);
  }
  if(filtered.length>feedbackEventLimit){const more=document.createElement("button");more.type="button";more.className="secondary mini";more.textContent="更多 "+feedbackEventLimit+"/"+filtered.length;more.onclick=()=>{feedbackEventLimit+=40;renderRecordedFeedback();};root.append(more);}
  if(!filtered.length&&analysis.feedback_journal_version&&!analysis.feedback_journal_error)root.textContent="当前筛选没有记录";
 }
 $("sleepRecordedFeedbackFilter").onchange=()=>{feedbackEventLimit=40;renderRecordedFeedback();};
 $("sleepFeedbackSessionExport").onclick=()=>{if(analysis?.id===selectedId)bridge()?.sleepFeedbackExportSession?.(selectedId);};
 function renderEvents(){
  renderInterventionTimes();
  renderRecordedFeedback();
  const root=$("sleepAnalysis");root.replaceChildren();
  if(!analysis||analysis.id!==selectedId){
   $("sleepQuickSummary").textContent="暂无候选片段";return;
  }
  const head=document.createElement("p");head.className="sleep-analysis-summary";
  const events=Array.isArray(analysis.events)?analysis.events:[];
  $("sleepQuickSummary").textContent=events.length+" 段候选";
  const total=events.reduce((sum,e)=>sum+(Number(e.active_sec)||0),0);
  const mode=analysis.detection_mode==="speech"?"疑似梦话（人声候选）":
   analysis.detection_mode==="ai"?"AI 鼾声候选":"响度候选";
  head.textContent=mode+"：符合规则 "+events.length+" 段 · 有效累计 "+
   duration(total)+" · 最短 "+analysis.minimum_seconds+" 秒，允许空隙 "+
   analysis.gap_seconds+" 秒（仅为声音候选，需人工回听确认）";
  root.append(head);
  $("sleepEventCount").textContent=events.length+" 段";
  if(!events.length){
   const p=document.createElement("p");p.className="sub";
   p.textContent="没有符合阈值和持续时间的候选片段；可调整筛选参数重新分析。";
   root.append(p);return;
  }
  events.slice(0,eventLimit).forEach((event,i)=>{
   const row=document.createElement("div");row.className="sleep-event";
   const info=document.createElement("div");
   const name=document.createElement("strong");
   const label=offset=>window.BodyTraceSleepVisual?.formatTime?.(offset,analysis.id)||
    (analysis.date_basis==="imported_at"?
     "+"+duration(offset):clock(analysis.started_ms+offset*1000));
   name.textContent="声音片段 "+(i+1)+" · "+
    label(event.start_sec)+"—"+label(event.end_sec);
   const meta=document.createElement("small");
   meta.textContent=["ai","speech"].includes(analysis.detection_mode)?
    "模型命中 "+event.active_sec+" 秒 · 最高得分 "+
      Number(event.ai_score).toFixed(3)+"（非概率）":
    "超阈值 "+event.active_sec+" 秒 · 峰值 "+
      Number(event.peak_dbfs).toFixed(1)+" dBFS";
   info.append(name,meta);
   const play=document.createElement("button");
   play.type="button";play.className="mini secondary";
   play.textContent="回听";
   play.disabled=recording||cleanupRunning||current()?.audio_pruned===true||!!current()?.recovery_pending;
   play.onclick=()=>window.BodyTraceSleepVisual?.playEvent?.(i);
   const focus=document.createElement("button");
   focus.type="button";focus.className="mini secondary sleep-event-focus";
   focus.textContent="查看波形";
   focus.onclick=()=>window.BodyTraceSleepVisual?.focus(event.start_sec,event.end_sec);
   const controls=document.createElement("div");controls.className="sleep-event-actions";
   controls.append(play,focus);
   row.append(info,controls);root.append(row);
  });
  if(events.length>eventLimit){
   const more=document.createElement("button");more.type="button";
   more.className="secondary mini sleep-event-more";
   more.textContent="再显示后续 80 段（"+eventLimit+"/"+events.length+"）";
   more.onclick=()=>{eventLimit+=80;renderEvents();};
   root.append(more);
  }
 }
 window.BodyTraceSleepRenderEvents=renderEvents;
 function analyze(forceNative=false){
  forceNative=forceNative===true;
  if(startTimer||busy||!!loadingCachedId||!current()||recording)return;
  const threshold=Number($("sleepThreshold").value);
  const seconds=Number($("sleepMinSeconds").value);
  const gap=Number($("sleepGapSeconds").value);
  if(!Number.isInteger(seconds)||seconds<1||seconds>120||
    !Number.isInteger(gap)||gap<0||gap>5){
   toast("最短持续时间限制1–120秒，间断时间限制0–5秒",true);return;
  }
  const ready=analysis?.id===selectedId&&aiAvailable();
  if(!forceNative&&current()?.levels_cached&&ready&&bridge()?.sleepReadCached){
    // Enhanced cache already exists: only a quick rescan is needed.
   requestCache(selectedId);
   return;
  }
  if(!bridge()?.sleepAnalyze){toast("当前 APK 不支持睡眠分析",true);return;}
  busy=true;
  autoAnalysisAttemptedIds.add(selectedId);
  analysisStarting=true;
  completedAnalysisId="";
  runningAnalysisId=selectedId;
  $("sleepAnalyze").disabled=true;
  updateAnalysisProgress(0,Date.now());
  render();
  bridge().sleepAnalyze(selectedId,threshold,seconds,gap);
 }
 // Filtering is immediate: no second native decode or long-running task.
 $("sleepThreshold").addEventListener("input",()=>{
  setThreshold(Number($("sleepThreshold").value));
 });
 $("sleepDetectionMode").addEventListener("change",()=>{
  const mode=$("sleepDetectionMode").value;
  if(selectedId)detectorModeBySession.set(selectedId,mode);
  const val=mode==="speech"?
   speechThresholdBySession.get(selectedId)??SPEECH_DEFAULT_SCORE:
   snoreThresholdBySession.get(selectedId)??AI_DEFAULT_SCORE;
  $("sleepSnoreThreshold").value=val.toFixed(2);
  $("sleepSnoreThresholdText").textContent=val.toFixed(2);
  onFilterChanged();
 });
 $("sleepSpeechUpgrade").onclick=()=>{
  if(!bridge()?.sleepAnalyzeSpeech||!analysis?.id||busy||recording||startTimer)return;
  const seconds=Number($("sleepMinSeconds").value),gap=Number($("sleepGapSeconds").value);
  if(!Number.isInteger(seconds)||seconds<1||seconds>120||
     !Number.isInteger(gap)||gap<0||gap>5){toast("持续/空隙参数不合法",true);return;}
  busy=true;loadingCachedId="";analysisStarting=true;completedAnalysisId="";
  runningAnalysisId=selectedId;updateAnalysisProgress(0,Date.now());render();
  bridge().sleepAnalyzeSpeech(selectedId,Number($("sleepThreshold").value),seconds,gap);
 };
 // Presets only refilter cached AI scores; they never restart native decoding.
 function setAiPreset(score,minimum){
  const mode=$("sleepDetectionMode").value==="speech"?"speech":"ai";
  $("sleepDetectionMode").value=mode;
  const chosen=mode==="speech"&&score===AI_DEFAULT_SCORE?SPEECH_DEFAULT_SCORE:score;
  $("sleepSnoreThreshold").value=chosen.toFixed(2);
  $("sleepSnoreThresholdText").textContent=chosen.toFixed(2);
  $("sleepMinSeconds").value=String(minimum);
  $("sleepGapSeconds").value="3";
  if(selectedId)(mode==="speech"?speechThresholdBySession:snoreThresholdBySession)
   .set(selectedId,Number($("sleepSnoreThreshold").value));
  onFilterChanged();
 }
 $("sleepAiStandard").onclick=()=>setAiPreset(AI_DEFAULT_SCORE,2);
 $("sleepAiHighRecall").onclick=()=>setAiPreset(AI_HIGH_RECALL_SCORE,1);
 $("sleepSnoreThreshold").addEventListener("input",()=>{
  $("sleepSnoreThresholdText").textContent=Number($("sleepSnoreThreshold").value).toFixed(2);
  if(selectedId)($("sleepDetectionMode").value==="speech"?
   speechThresholdBySession:snoreThresholdBySession).set(selectedId,
   Number($("sleepSnoreThreshold").value));
  onFilterChanged();
 });
 for(const field of ["sleepMinSeconds","sleepGapSeconds"]){
  $(field).addEventListener("input",onFilterChanged);
 }
 $("sleepThresholdDown").onclick=()=>setThreshold(Number($("sleepThreshold").value)-.1);
 $("sleepThresholdUp").onclick=()=>setThreshold(Number($("sleepThreshold").value)+.1);
 $("sleepThresholdReset").onclick=restoreBaseline;
 $("sleepSessionSelect").addEventListener("change",()=>{
  const id=$("sleepSessionSelect").value;
  if(id)selectSession(id);
 });
 $("sleepImport").onclick=()=>{
  if(recording||startTimer||busy||importing){toast("请先完成录音或分析",true);return;}
  if(!bridge()?.sleepImport){toast("请安装支持导入录音的新版 APK",true);return;}
  importing=true;
  $("sleepImportStatus").textContent="等待选择本机音频…";
  render();
  bridge().sleepImport($("sleepImportStarted").value||"");
 };
 $("sleepStart").onclick=()=>{
  if(recording){
   if(stopTimer||!bridge()?.sleepStop)return;
   stopTimer=setTimeout(()=>{
    finishStop();render();bridge()?.sleepStatus?.();
    toast("尚未确认录音停止，请检查录音通知",true);
   },15000);
   render();
   try{bridge().sleepStop();}
   catch(e){finishStop();render();toast("未能请求停止录音，请重试",true);}
  }else{
   if(startBlocked())return;
   if(!bridge()?.sleepStart){toast("请安装含睡眠录音功能的 APK",true);return;}
   startMessage="正在请求麦克风权限／启动录音…";
   startTimer=setTimeout(()=>{
    finishStart("尚未确认录音启动，请检查权限和录音通知后重试");render();
    bridge()?.sleepStatus?.();
   },15000);
   render();
   try{bridge().sleepStart();}
   catch(e){finishStart("录音启动失败，请重试");render();}
  }
 };
 function refreshNightMetrics(){
  if(!bridge()?.sleepStatus){toast("请在 Android APP 内查看本机录音",true);return;}
  bridge().sleepStatus();
  toast("正在刷新录音及实验指标");
 }
 $("sleepRefresh").onclick=refreshNightMetrics;
 $("sleepCollectionDetails")?.addEventListener("toggle",()=>{
  if($("sleepCollectionDetails").open)bridge()?.sleepCleanupStatus?.();
 });
 if($("sleepCleanOldAudio"))$("sleepCleanOldAudio").onclick=()=>{
  if(recording||busy||cleanupRunning||startTimer)return;
  if(!bridge()?.sleepCleanOldAudio){toast("请更新完整 APK 后使用旧音频清理",true);return;}
  if(!confirm("清理已结束超过 30 天的 App 自录音频？缺曲线会先补分析，曲线和事件核验已传私有库后才删音频。删除后不能回听；曲线、事件及外部文件保留。"))return;
  cleanupRunning=true;
  const status=$("sleepCleanupStatus");status.hidden=false;status.textContent="正在准备…";
  render();bridge().sleepCleanOldAudio();
 };
 $("sleepNightRefresh")?.addEventListener("click",refreshNightMetrics);
 $("sleepNightRefreshPanel")?.addEventListener("click",refreshNightMetrics);
 $("sleepNightCompare")?.addEventListener("click",()=>{
  if(!bridge()?.sleepCompareMetrics){toast("请升级完整 APK 后使用统一回算",true);return;}
  bridge().sleepCompareMetrics(comparisonThreshold===null);
  toast(comparisonThreshold===null?"正在按当前反馈阈值统一回算":"正在恢复原始指标");
 });
 $("sleepNightRebuild")?.addEventListener("click",()=>analyze(true));
 $("sleepWearableEdit")?.addEventListener("click",()=>{$("sleepWearableEditor").open=!$("sleepWearableEditor").open;});
 $("sleepWearableExport")?.addEventListener("click",()=>{if(current())bridge()?.sleepFeedbackExportSession?.(current().id);});
 $("sleepExperimentUpload")?.addEventListener("click",()=>{
  const chosen=current();if(!chosen||recording||busy||experimentUploading||!bridge()?.sleepUploadExperiment)return;
  if(!confirm("将本晚逐秒分析、鼾声指标、反馈日志、主观及手环标记上传到私有 GitHub 数据仓库？不上传原始音频或截图。"))return;
  experimentUploading=chosen.id;experimentUploadResults.set(chosen.id,"正在上传本晚 JSON…");renderWearable(chosen);
  bridge().sleepUploadExperiment(chosen.id);
 });
 $("sleepWearableTemplate")?.addEventListener("click",()=>{if(current()&&(!$("sleepWearableJson").value.trim()||confirm("替换编辑框内容？未保存的修改会丢失。")))$("sleepWearableJson").value=JSON.stringify(wearableTemplate(current()),null,2);});
 function saveWearable(clear=false){
  const chosen=current();if(!chosen||busy||recording||wearableSaving||!bridge()?.sleepSaveWearableReview)return;
  const raw=$("sleepWearableJson").value.trim();
  if(clear){if(!confirm("仅删除所选录音的手环数据？原始录音和反馈不变。"))return;}
  else {try{if(!raw||!JSON.parse(raw))throw Error();}catch(e){$("sleepWearableStatus").textContent="请输入有效 JSON";return;}}
  wearableSaving=true;renderWearable(chosen);
  $("sleepWearableStatus").textContent="正在保存…";
  bridge().sleepSaveWearableReview(chosen.id,clear?"":raw);
 }
 $("sleepWearableSave")?.addEventListener("click",()=>saveWearable());
 $("sleepWearableClear")?.addEventListener("click",()=>saveWearable(true));
 $("sleepNightHistoryMetric")?.addEventListener("change",renderNightHistory);
 $("sleepAnalyze").onclick=()=>analyze(missingLiveScores().unknown>0);
 $("sleepSaveStart").onclick=()=>{
  const value=$("sleepEditStart").value;
  if(!current()?.external_file||!value){
   toast("请先选择外部录音并填写准确的录制开始时间",true);return;
  }
  if(!bridge()?.sleepSetStartTime){
   toast("当前 APK 不支持修改录音起始时间，请安装完整版",true);return;
  }
  $("sleepTimeSourceHint").textContent="正在保存录制起点，不重新分析音频…";
  bridge().sleepSetStartTime(selectedId,value);
 };
 // Android UsageStatsManager retains events for a system-defined period.
 // A long inactivity interval is not measured sleep.
 const phoneStamp=ms=>new Date(Number(ms)).toLocaleString("zh-CN",{
  timeZone:"Asia/Shanghai",month:"2-digit",day:"2-digit",
  hour:"2-digit",minute:"2-digit",hour12:false
 });
 const phoneDuration=ms=>{
  const m=Math.floor(Math.max(0,Number(ms)||0)/60000);
  return Math.floor(m/60)+"小时"+String(m%60).padStart(2,"0")+"分";
 };
 const phoneLabels={auto_sleep:"睡眠（自动）",suspected:"睡眠（自动）",unknown:"未知",
  confirmed_sleep:"睡眠（已确认）",not_sleep:"不是睡眠"};
 let phoneReviewBusy=false;
 const phoneExpanded=new Map();
 function phoneReview(id,decision){
  if(phoneReviewBusy)return;
  if(!bridge()?.reviewPhoneSleep){
   toast("请更新完整 APK 才能保存人工确认",true);return;
  }
  phoneReviewBusy=true;
  $("phoneSleepStatus").textContent="正在保存人工确认…";
  bridge().reviewPhoneSleep(id,decision);
 }
 function renderPhoneSleep(evt){
  phoneReviewBusy=false;
  $("phoneSleepRefresh").disabled=false;
  const state=evt.state||"error";
  $("phoneSleepStatus").textContent=evt.message||"无法获取系统使用记录";
  $("phoneSleepGrant").hidden=state!=="permission_required";
  const history=$("phoneSleepHistory");history.replaceChildren();
  const hasSaved=Array.isArray(evt.history)&&evt.history.length>0;
  if(state!=="ready"&&!(state==="no_events"&&hasSaved)){
   $("phoneSleepCoverage").hidden=true;
   return;
  }
  const reports=Array.isArray(evt.history)?evt.history:[];
  $("phoneSleepCoverage").hidden=false;
  $("phoneSleepCoverage").textContent=
   (state==="no_events"?"仅显示本机已存历史":
    "可读："+phoneStamp(evt.first_event_ms)+"—"+phoneStamp(evt.last_event_ms))+
   " · 扫描 "+(Number(evt.events_scanned)||0)+" 条"+
   " · 睡眠 "+reports.filter(r=>["auto_sleep","confirmed_sleep"].includes(r.sleep_status)).length+
   " · 未知 "+reports.filter(r=>r.sleep_status==="unknown").length+
   " · 人工修正 "+reports.filter(r=>!!r.reviewed).length+
   " · 本次新增 "+(Number(evt.created_count)||0)+
   (evt.truncated?" · ! 历史读取被截断":"");
  for(const [index,report] of reports.entries()){
   const status=report.sleep_status||"unknown";
   const wrapper=document.createElement("details");
   wrapper.className="phone-sleep-night phone-sleep-"+status;
   wrapper.open=phoneExpanded.has(report.id)?phoneExpanded.get(report.id):index===0;
   wrapper.addEventListener("toggle",()=>phoneExpanded.set(report.id,wrapper.open));
   const title=document.createElement("summary");
   title.textContent=report.day+" · "+phoneDuration(report.inactive_window_ms)+
    " · "+(phoneLabels[status]||"未知");
   const times=document.createElement("div");
   times.className="phone-sleep-interval";
   times.textContent="未明显使用："+phoneStamp(report.screen_off_ms)+
    " → "+phoneStamp(report.next_screen_on_ms);
   const evidence=document.createElement("p");
   evidence.className="sub";
   const count=Number(report.short_use_count)||0;
   evidence.textContent=(status==="auto_sleep"?"按规则自动识别为睡眠，并非实测睡眠时长。":
    status==="confirmed_sleep"?"已由你确认睡眠；时长是手机无明显使用的时间窗口。":
    "手机未使用不等于真实睡眠。")+
    (count?" 已容忍短暂亮屏 "+count+" 次，共 "+
     phoneDuration(report.short_use_ms)+"。":"")+
    (report.note?" "+report.note:"");
   const actions=document.createElement("div");
   actions.className="phone-sleep-actions";
   for(const [value,label] of [
    ["confirmed_sleep","✓ 睡了"],["not_sleep","× 没睡"],
    ["unknown","? 未知"]]){
    const btn=document.createElement("button");
    btn.type="button";btn.className="secondary mini";btn.textContent=label;
    btn.setAttribute("aria-pressed",String(!!report.reviewed&&status===value));
    btn.onclick=()=>phoneReview(report.id,value);
    actions.appendChild(btn);
   }
   wrapper.append(title,times,evidence,actions);history.appendChild(wrapper);
  }
  const pending=Array.isArray(evt.insufficient)?evt.insufficient:[];
  if(pending.length){
   const details=document.createElement("details");
   details.className="phone-sleep-unresolved";
   const label=document.createElement("summary");
   label.textContent="! "+pending.length+" 段尚未结束（不推算时长）";
   details.appendChild(label);
   for(const item of pending){
    const line=document.createElement("p");
    line.textContent=item.day+" · "+item.message;
    details.appendChild(line);
   }
   history.appendChild(details);
  }
  if(!reports.length&&!pending.length){
   const note=document.createElement("p");
   note.className="sub";
   note.textContent="系统可读事件中没有完整的 4 小时以上区间；不能据此认定空白日期未睡觉。";
   history.appendChild(note);
  }
  // No daily interruption. Unusual intervals remain editable in the list.
 }
 $("phoneSleepRefresh").onclick=()=>{
  if(!bridge()?.phoneSleepReports){
   $("phoneSleepStatus").textContent="请完整安装支持手机行为报告的新版 APK";
   return;
  }
  $("phoneSleepRefresh").disabled=true;
  $("phoneSleepStatus").textContent="正在扫描 Android 当前保留的全部历史事件…";
  bridge().phoneSleepReports();
 };
 $("phoneSleepGrant").onclick=()=>{
  if(!bridge()?.requestPhoneUsageAccess){
   toast("请安装新版 APK 才能打开权限设置",true);return;
  }
  bridge().requestPhoneUsageAccess();
 };
 if($("phoneUsageDailySync")){
  $("phoneUsageDailyCutoff").onchange=e=>bridge()?.phoneUsageCutoff?.(Number(e.target.value));
  $("phoneUsageDailyEnabled").onchange=e=>bridge()?.phoneUsageEnabled?.(!!e.target.checked);
  $("phoneUsageDailyGrant").onclick=()=>bridge()?.requestPhoneUsageAccess?.();
  $("phoneUsageDailySync").onclick=()=>{
   if(!bridge()?.phoneUsageSync)return;
   $("phoneUsageDailySync").disabled=true;
   $("phoneUsageDailyStatus").textContent="正在同步…";
   bridge().phoneUsageSync();
  };
  $("phoneUsageDailyPanel").addEventListener("toggle",()=>bridge()?.phoneUsageStatus?.());
  $("phoneUsageDailyPanel").querySelector?.("summary")?.addEventListener("click",event=>{
   if(event.isTrusted&&!$("phoneUsageDailyPanel").open)bridge()?.featureUsageOpened?.("phone_report_open");
  });
  document.querySelector('.tabs button[data-page="voice"]')?.addEventListener("click",()=>bridge()?.phoneUsageStatus?.());
 }
 document.querySelector('.tabs button[data-page="sleep"]')?.addEventListener("click",()=>{
  bridge()?.sleepStatus?.();
  if(bridge()?.phoneSleepReports)$("phoneSleepRefresh").onclick();
 });
 $("vivoSleepRead").onclick=()=>{
  if(!bridge()?.vivoSleepProbe){
   $("vivoSleepResult").textContent="需要安装支持 vivo 健康读取测试的新版 APK。";
   return;
  }
  $("vivoSleepRead").disabled=true;
  $("vivoSleepBadge").textContent="读取中";
  $("vivoSleepResult").textContent="正在检测手机上的 vivo 健康接口与读取权限…";
  $("vivoSleepValues").hidden=true;
  bridge().vivoSleepProbe();
 };
 const vivoTime=ms=>new Date(Number(ms)).toLocaleString("zh-CN",{
  timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",
  day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false
 });
 const vivoLength=ms=>{
  const mins=Math.floor(Math.max(0,Number(ms)||0)/60000);
  return Math.floor(mins/60)+"小时"+String(mins%60).padStart(2,"0")+"分";
 };
 function renderVivoSleep(evt){
  $("vivoSleepRead").disabled=false;
  const pass=evt.capability==="PASS";
  $("vivoSleepBadge").textContent=pass?"✓ 已读取":
   evt.capability==="NOT_GRANTED"?"缺少权限":
   evt.capability==="UNSUPPORTED"?"不支持":
   evt.capability==="NO_DATA"?"暂无数据":"读取失败";
  $("vivoSleepResult").textContent=evt.message||"没有返回诊断结果";
  const list=$("vivoSleepValues");
  list.replaceChildren();list.hidden=!pass;
  if(!pass)return;
  const rows=[
   ["开始",vivoTime(evt.start_ms)],
   ["结束",vivoTime(evt.end_ms)],
   ["睡眠时长",vivoLength(evt.duration_ms)]
  ];
  for(const [label,key] of [
   ["浅睡","light_ms"],["深睡","deep_ms"],["REM","rem_ms"],["清醒","awake_ms"]]){
   if(Number.isFinite(Number(evt[key]))&&evt[key]!==undefined&&evt[key]!==null)
    rows.push([label,vivoLength(evt[key])]);
  }
  if(Number.isFinite(Number(evt.score))&&evt.score!==undefined)
   rows.push(["睡眠评分",String(evt.score)]);
  for(const [name,value] of rows){
   const item=document.createElement("div");
   const caption=document.createElement("span");caption.textContent=name;
   const number=document.createElement("strong");number.textContent=value;
   item.append(caption,number);list.appendChild(item);
  }
 }
 // Read only the recorder's in-memory numeric trace. This never starts, stops,
 // replays or runs a second analysis of the current recording.
 // Read the durable Android setting; the web UI never starts a microphone.
 let autoRecoveryState=null,autoRecoveryLimit=8,autoRecoveryLastRead=0,autoRecoveryKey="";
 const recoveryKinds={
  ok:"服务在线",fault:"心跳异常",resumed:"已续录",started:"开始录音",
  stopped:"已停止",blocked:"未能续录",interrupted:"录音中断"
 };
 const recoveryCapture={audio:"有录音",silent:"采到静音",no_audio:"无录音",waiting:"等待麦克风"};
 function autoRecoveryDate(ms){
  const date=new Date(ms),pad=n=>String(n).padStart(2,"0");
  return date.getFullYear()+"-"+pad(date.getMonth()+1)+"-"+pad(date.getDate())+" "+
   pad(date.getHours())+":"+pad(date.getMinutes())+":"+pad(date.getSeconds());
 }
 function applyAutoRecovery(raw,notice=""){
  const next=typeof raw==="string"?JSON.parse(raw):raw;
  if(typeof next?.enabled!=="boolean")throw new Error("invalid auto-recovery status");
  autoRecoveryState=next;
  const toggle=$("sleepAutoRecoveryEnabled");
  toggle.checked=next.enabled;toggle.disabled=false;
  $("sleepAutoRecoveryState").textContent=notice||(next.enabled?"已开启":"已关闭");
  const entries=(Array.isArray(next.entries)?next.entries:[])
   .filter(entry=>Number.isFinite(entry?.time_ms)&&entry.time_ms>0&&entry.time_ms<=8.64e15)
   .slice(-256).reverse();
  const summary=entries[0],interval=Number(next.interval_minutes);
  $("sleepAutoRecoveryLog").querySelector("summary").textContent=summary?
   "录音心跳日志 · "+(recoveryKinds[summary.kind]||"记录")+" "+autoRecoveryDate(summary.time_ms):
   "录音心跳日志";
  $("sleepAutoRecoveryLogHint").textContent=(Number.isFinite(interval)&&interval>0?
   "每 "+interval+" 分钟记一次服务心跳；通话占用麦克风时，服务可能在线但没有录音。":"")+
   (entries.length?"中断期间的空白不算成功。":"暂无心跳日志。");
  const list=$("sleepAutoRecoveryEntries"),selected=entries.slice(0,autoRecoveryLimit);
  const key=JSON.stringify(selected);
  if(autoRecoveryKey!==key){
   autoRecoveryKey=key;
   const rows=selected.map(entry=>{
    const row=document.createElement("li"),when=document.createElement("time");
    const kind=document.createElement("strong"),detail=document.createElement("span");
    when.dateTime=new Date(entry.time_ms).toISOString();when.textContent=autoRecoveryDate(entry.time_ms);
    kind.textContent=recoveryKinds[entry.kind]||"记录";kind.dataset.kind=String(entry.kind??"");
    const capture=entry.kind==="ok"?recoveryCapture[entry.capture]:"";
    detail.textContent=(capture?" · "+capture:"")+(typeof entry.detail==="string"&&entry.detail?" · "+entry.detail:"");
    row.append(when,kind,detail);return row;
   });
   list.replaceChildren(...rows);
  }
  $("sleepAutoRecoveryMore").hidden=entries.length<=autoRecoveryLimit;
 }
 function refreshAutoRecovery(force=false){
  if(!$("sleepAutoRecoveryEnabled")||document.hidden||sleepView!=="browser"||
     !$("page-sleep")?.classList?.contains?.("active"))return;
  const now=Date.now();
  if(!force&&now-autoRecoveryLastRead<30000)return;
  autoRecoveryLastRead=now;
  const native=bridge();
  if(typeof native?.sleepAutoRecoveryStatus!=="function"||typeof native.sleepSetAutoRecovery!=="function"){
   $("sleepAutoRecoveryEnabled").disabled=true;
   $("sleepAutoRecoveryState").textContent="此版本不支持，请安装完整新版 APK。";
   return;
  }
  try{applyAutoRecovery(native.sleepAutoRecoveryStatus());}
  catch(_){
   $("sleepAutoRecoveryEnabled").disabled=true;
   $("sleepAutoRecoveryState").textContent="未能读取本机设置。";
  }
 }
 $("sleepAutoRecoveryEnabled")?.addEventListener("change",()=>{
  const toggle=$("sleepAutoRecoveryEnabled"),native=bridge(),requested=toggle.checked;
  try{
   applyAutoRecovery(native.sleepSetAutoRecovery(requested));
   if(autoRecoveryState.enabled!==requested)throw new Error("setting not applied");
  }catch(_){
   toggle.checked=!!autoRecoveryState?.enabled;
   try{applyAutoRecovery(native.sleepAutoRecoveryStatus(),"未能保存，以上是本机当前设置。");}
   catch(_){toggle.disabled=true;$("sleepAutoRecoveryState").textContent="未能确认设置，请刷新后重试。";}
  }
  autoRecoveryLastRead=Date.now();
 });
 $("sleepAutoRecoveryLog")?.addEventListener("toggle",()=>{
  if($("sleepAutoRecoveryLog").open)refreshAutoRecovery(true);
 });
 $("sleepAutoRecoveryMore")?.addEventListener("click",()=>{
  autoRecoveryLimit=Math.min(256,autoRecoveryLimit+24);
  if(autoRecoveryState)applyAutoRecovery(autoRecoveryState);
 });
 setInterval(()=>{
  if($("sleepAutoRecoveryLog")?.open)refreshAutoRecovery();
 },30000);
 let activeNightId="",nightFrame=null,nightSeq=0,nightGeneration=0,nightWarning="";
 const nightColumns=["levels_dbfs","peak_levels_dbfs","short_levels_dbfs","ai_snore_scores","ai_speech_scores","live_loudness_limit_dbfs"];
 let nightData=null,nightCursor=0,nightRevision=0,nightNoiseAt=0;
 let nightAcceptedSeq=0,nightLastResponseAt=0;
 const viewingLive=()=>!!activeNightId&&selectedId===activeNightId;
 const liveLabel=ms=>"● 录音中"+(ms>0?" · "+time(ms):"");
 const nightPending=new Map(),nightMaxPending=2,nightRetryMs=5000,nightExpireMs=15000;
 function nightVisible(){
  return !!activeNightId&&sleepView==="browser"&&!document.hidden&&
   $("page-sleep").classList.contains("active");
 }
 function requestNight(force=false){
  if(!nightVisible()||!bridge()?.sleepLiveTimeline)return;
  updateNightHealth();
  const now=Date.now();
  for(const [seq,req] of nightPending){
   if(now-req.sentAt>=nightExpireMs)nightPending.delete(seq);
  }
  if(nightPending.size>=nightMaxPending)return;
  // Retry without discarding an older reply that can still advance this view.
  if(!force&&[...nightPending.values()].some(req=>
   req.generation===nightGeneration&&now-req.sentAt<nightRetryMs))return;
  const seq=++nightSeq,from=viewingLive()?nightCursor:-1,events=nightData?.feedback_events.length||0;
  nightPending.set(seq,{generation:nightGeneration,id:activeNightId,sentAt:now,from,events,revision:nightRevision});
  try{bridge().sleepLiveTimeline(activeNightId,from,nightRevision,events,seq);}
  catch(_){nightPending.delete(seq);}
 }
 function updateNightHealth(){
  const staleReply=nightLastResponseAt>0&&Date.now()-nightLastResponseAt>=10000;
  const stalledPcm=Number.isFinite(nightFrame?.pcm_idle_ms)&&nightFrame.pcm_idle_ms>=10000;
  nightWarning=staleReply?"实时图暂未更新，不能判断录音是否仍在继续":
    stalledPcm?"录音已至少 10 秒未写入新音频":"";
  renderRecorderStatus();
 }
 function nightLoading(){
  return nightFrame&&(nightCursor<nightFrame.sample_count||
   (nightData?.feedback_events.length||0)<nightFrame.feedback_total);
 }
 function showNightFrame(changed=false){
  updateNightHealth();
  if(!viewingLive())return;
  renderQuickSnore(current());
  const status=$("sleepOvernightStatus");
  status.textContent=!nightFrame?.sample_count?"等待首秒声音数据…":
   nightLoading()?"正在读取录音时间线…":nightFrame.limited?"已达到图表记录上限":"";
  status.hidden=!status.textContent;
  if(!nightData||!nightCursor||nightLoading())return;
  if(analysis!==nightData){
   analysis=nightData;
   initAnalysis(analysis);
   nightNoiseAt=nightCursor;
  }else if(changed){
   // Avoid re-sorting a whole night every two seconds.
   if(nightCursor-nightNoiseAt>=30){
    const floor=estimateNoiseFloor(analysis.levels_dbfs,analysis.peak_levels_dbfs,analysis.short_levels_dbfs,true);
    if(floor!==null){analysis.background_dbfs=floor;noiseBySession.set(selectedId,floor);updateThreshold();}
    nightNoiseAt=nightCursor;
   }
   applyLiveFilters(false);
  }else return;
  renderEvents();
  window.BodyTraceSleepVisual?.updateLive?.(analysis);
 }
 function mergeNightPage(evt,req){
  const from=evt.from_second,end=evt.to_second,marks=evt.feedback_events;
  // A slow retry may overlap a just-applied page. Accept its newer tail
  // without duplicating events or letting an older reply roll the view back.
  const have=nightData?.feedback_events.length||0;
  if(req.from>nightCursor||req.events>have||req.revision>nightRevision||
     (req.from!==nightCursor&&end<nightCursor)||
     !Number.isInteger(from)||from<0||from>req.from||!Number.isInteger(end)||
     end<from||end>evt.sample_count||!Number.isInteger(evt.revision)||evt.revision<nightRevision||
     !nightColumns.every(k=>Array.isArray(evt[k])&&evt[k].length===end-from)||
     evt.feedback_from!==req.events||!Array.isArray(marks)||
     !Number.isInteger(evt.feedback_total)||req.events+marks.length>evt.feedback_total)return false;
  if(!nightData){
   nightData={id:evt.id,live:true,captured_in_app:true,analysis_source:"live_pcm",date_basis:"recorded_at",
    started_ms:evt.started_ms,feedback_journal_version:evt.feedback_journal_version,feedback_events:[]};
   for(const key of nightColumns)nightData[key]=[];
  }
  // Break metadata is a full snapshot, not a one-time property of the first page.
  // An ongoing gap is display-only; the real break is persisted on the next PCM.
  nightData.recording_breaks_v1=Array.isArray(evt.recording_breaks_v1)?evt.recording_breaks_v1:[];
  nightData.live_gap_ms=Number.isFinite(evt.pcm_idle_ms)&&evt.pcm_idle_ms>=5000?evt.pcm_idle_ms:0;
  for(const key of nightColumns){
   const target=nightData[key],values=evt[key];
   for(let i=0;i<values.length;i++)target[from+i]=values[i];
  }
  if(req.events+marks.length>have)nightData.feedback_events=nightData.feedback_events.concat(marks.slice(have-req.events));
  if(evt.feedback_journal_incomplete)nightData.feedback_journal_error="实时提醒记录可能不完整";
  // Rewind on *any* late inference correction. Continue at the returned
  // cursor, not the old array length, or further corrected pages can be lost.
  nightCursor=end;nightRevision=evt.revision;
  return true;
 }
 function acceptNightFrame(evt){
  const req=nightPending.get(evt.request);
  if(!req||evt.id!==req.id)return;
  nightPending.delete(evt.request);
  const now=Date.now();
  if(req.generation!==nightGeneration||evt.request<=nightAcceptedSeq||now-req.sentAt>=nightExpireMs){
   if(!nightFrame||nightLoading())requestNight();
   return;
  }
  if(!Number.isInteger(evt.sample_count)||evt.sample_count<0||evt.sample_count>43200||
     evt.sample_count<(nightFrame?.sample_count||0))return;
  const priorGap=JSON.stringify([nightData?.recording_breaks_v1,nightData?.live_gap_ms]);
  if(req.from>=0&&!mergeNightPage(evt,req))return;
  const gapChanged=priorGap!==JSON.stringify([nightData?.recording_breaks_v1,nightData?.live_gap_ms]);
  nightAcceptedSeq=evt.request;
  nightLastResponseAt=now;
  nightFrame=evt;
  const active=sessions.find(s=>s.id===activeNightId);
  if(active&&!active.started_ms&&evt.started_ms>0){
   active.started_ms=evt.started_ms;
   const option=$("sleepSessionSelect").options[0];
   if(option?.value===active.id)option.textContent=liveLabel(evt.started_ms);
  }
  if(!nightVisible())return;
  showNightFrame(gapChanged||evt.to_second>evt.from_second||evt.feedback_events?.length>0||evt.feedback_journal_incomplete);
  // Catch up after a locked screen in bounded pages, painting once complete.
  if(viewingLive()&&nightLoading()&&(nightCursor!==req.from||evt.feedback_events?.length))
   setTimeout(()=>requestNight(),0);
 }
 function syncTimelinePanels(){
  const metrics=sleepView!=="browser",live=viewingLive();
  $("sleepAnalysisArea").hidden=metrics;
  $("sleepOvernightMark").hidden=!live;
  if(!live)$("sleepOvernightStatus").hidden=true;
  $("sleepReadOnlyHint").hidden=!recording||live||!selectedId;
  $("sleepSelected").hidden=!metrics&&live;
  $("sleepSelectedFile").hidden=!metrics&&live;
 }
 function applyNightStatus(evt){
  recording=!!evt.recording;
  if(recording)finishStart();
  const previous=activeNightId,next=recording?String(evt.active_id||""):"";
  // The recorder broadcast can beat the disk listing. Always merge one real
  // recording row, even if the listing was sampled just before capture opened.
  if(next){
   const row=sessions.find(s=>s.id===next);
   const started=row?.started_ms||evt.active_started_ms||(previous===next?nightFrame?.started_ms:0);
   sessions=[{...row,id:next,status:"recording",recovery_pending:false,started_ms:started||undefined},
    ...sessions.filter(s=>s.id!==next)];
  }
  if(previous===next)return;
  if(stopTimer)finishStop();
  activeNightId=next;
  nightData=null;nightCursor=nightRevision=nightNoiseAt=0;pendingReplay=null;
  nightFrame=null;nightWarning="";nightGeneration++;nightLastResponseAt=Date.now();
  for(const row of sessions){
   if(row.id!==next&&row.status==="recording")row.status="saving";
  }
  if(next){
   // A pending cache reply and the resumed recorder have the same ID but
   // different data lifetimes. Retire the old request before accepting live data.
   if(selectedId===next)changeSelection("");
   pendingFinalizedId="";
   $("sleepRecordingResult").textContent="";
   if(!explicitSelection||selectedId===previous||!current()){
    explicitSelection="";
    changeSelection(next);
   }
  }else{
   $("sleepRecordingFeedback").hidden=true;
   if(explicitSelection===previous)explicitSelection="";
  }
  syncTimelinePanels();
  if(next){showNightFrame();requestNight(true);}
 }
 $("sleepOvernightMark").onclick=()=>bridge()?.sleepFeedbackMark?.();
 setInterval(requestNight,2000);
 document.addEventListener("visibilitychange",()=>{requestNight(true);refreshAutoRecovery(true);});
 document.querySelector('.tabs button[data-page="sleep"]').addEventListener("click",()=>requestAnimationFrame(()=>{requestNight(true);refreshAutoRecovery(true);}));

 // The visualization wraps this receiver. Only pass through the exact object
 // accepted here; a delayed callback must not repaint the cleared canvas.
 window.BodyTraceSleepAcceptsAnalysis=evt=>analysis===evt;
 function cacheReplyMatches(evt){
  return evt.id===selectedId&&!viewingLive()&&
   (evt.cache_request===undefined||(loadingCachedId===evt.id&&evt.cache_request===cacheRequest));
 }
 window.bodyTraceReceive=function(evt){
  if(typeof receiver==="function")receiver(evt);
  if(!evt||!evt.type)return;
  if(evt.type==="phone_usage_status"){
   const enabled=$("phoneUsageDailyEnabled"); if(!enabled)return;
   enabled.checked=!!evt.enabled;
   $("phoneUsageDailyCutoff").value=String(evt.cutoff??5);
   $("phoneUsageDailyGrant").hidden=!!evt.permission;
   $("phoneUsageDailySync").disabled=!evt.enabled||!evt.permission;
   $("phoneUsageDailyDate").textContent=evt.last_date||"";
   $("phoneUsageDailyStatus").textContent=evt.last_date?"最近已同步的日报："+evt.last_date:
    (evt.permission?"暂无已同步日报":"需要使用情况访问权限");
   return;
  }
  if(evt.type==="phone_sleep"){renderPhoneSleep(evt);return;}
  if(evt.type==="vivo_sleep"){renderVivoSleep(evt);return;}
  if(evt.type==="sleep_live_timeline"){acceptNightFrame(evt);return;}
  if(evt.type==="sleep_live_replay"){acceptLiveReplay(evt);return;}
  if(evt.type==="sleep_resuming"){
   // This explicit action selects the pending night, not an unrelated history row.
   pendingImportId="";explicitSelection="";
   changeSelection("");
   startMessage="正在检查断点并续录…";
   clearTimeout(startTimer);
   startTimer=setTimeout(()=>{finishStart("续录尚未确认，请检查通知");render();bridge()?.sleepStatus?.();},30000);
   document.querySelector('.tabs button[data-page="sleep"]')?.click();
   $("sleepBrowserTab")?.click();
   render();return;
  }
  if(evt.type==="sleep_status"){
   applyCaptureNotice(evt);
   refreshAutoRecovery();
   comparisonThreshold=nightNumber(evt.comparison_threshold);
   const previous=current();
   sessions=Array.isArray(evt.sessions)?evt.sessions:[];
   applyNightStatus(evt);
   // A very short session can finish before an older disk scan returns.
   // Hold its place only while the user is still following that session.
   if(!recording&&pendingFinalizedId){
    const done=sessions.find(s=>s.id===pendingFinalizedId);
    if(done){
     changeSelection(done.id);
     if(["completed","interrupted","failed"].includes(done.status))pendingFinalizedId="";
    }else if(previous?.id===pendingFinalizedId){
     sessions=[{...previous,status:"saving"},...sessions];
    }
   }
   const updated=current();
   if(previous&&updated&&previous.id===updated.id&&
     (previous.started_ms!==updated.started_ms||previous.date_basis!==updated.date_basis))
    startEditorSessionId="";
   // Status responses may have been queued BEFORE the user pressed Analyze.
   // Never unlock the button while startup, cache-read, or background decode is pending.
   const running=!!evt.analysis_running&&!!evt.analysis_id;
   if(running&&!(evt.analysis_id===completedAnalysisId&&analysis?.id===evt.analysis_id)){
    if(!recording&&!explicitSelection)changeSelection(evt.analysis_id);
    runningAnalysisId=evt.analysis_id;
    analysisStarting=false;
    busy=true;
    updateAnalysisProgress(evt.analysis_percent,Date.now());
   }else if(!analysisStarting&&!loadingCachedId){
    if(runningAnalysisId&&!analysis){
     // The process may have finished while the Activity was not listening.
     // If its cache exists, load that result rather than restarting decode.
     const finished=sessions.find(x=>x.id===runningAnalysisId);
     if(!hasCache(finished))
      toast("音频分析已中断，未产生缓存；可以重新尝试",true);
    }
    busy=false;
    clearAnalysisProgress();
   }
   if(pendingImportId&&sessions.some(x=>x.id===pendingImportId)){
    explicitSelection="";
    changeSelection(pendingImportId);
   }else if(!current()){
    explicitSelection="";
    changeSelection(activeNightId||sessions.find(x=>x.status==="completed"||x.status==="interrupted")?.id||sessions[0]?.id||"");
   }
   render();
   if(pendingImportId&&selectedId===pendingImportId&&!busy){
    pendingImportId="";
    selectSession(selectedId,false);
   }else if(!busy&&(!analysis||analysis.live)&&selectedId&&!viewingLive())readCachedIfAvailable(selectedId);
  }else if(evt.type==="sleep_cache_error"){
   if(!cacheReplyMatches(evt))return;
   busy=false;loadingCachedId="";render();toast(evt.message,true);
  }else if(evt.type==="sleep_analysis"){
   if(!cacheReplyMatches(evt))return;
   busy=false;analysisStarting=false;loadingCachedId="";
   completedAnalysisId=evt.id;
   clearAnalysisProgress();
   analysis=evt;eventLimit=80;
   const hasAi=aiAvailable();
   initAnalysis(evt);
   render();
   // Only imports may upgrade a legacy RMS-only cache automatically.
   if(!hasAi&&isImported(current())&&!recording&&!startTimer&&!autoAnalysisAttemptedIds.has(selectedId)){
    autoAnalysisAttemptedIds.add(selectedId);
    analyze();
   }
  }else if(evt.type==="sleep_experiment_uploaded"){
   experimentUploading="";
   experimentUploadResults.set(evt.id,evt.ok?"✓ 已同步本晚 JSON":"同步失败（本地仍保留）："+(evt.message||"未知错误"));
   if(current())renderWearable(current());
   toast(evt.ok?"本晚实验已同步":(evt.message||"同步失败"),!evt.ok);
  }else if(evt.type==="sleep_wearable_saved"){
   wearableSaving=false;
   if(evt.id===selectedId){
    if(evt.ok){wearableEditorId="";$("sleepWearableStatus").textContent="已保存本晚手环数据";toast("手环数据已保存");}
    else{$("sleepWearableStatus").textContent=evt.message||"保存失败";renderWearable(current());}
   }
  }else if(evt.type==="sleep_start_updated"){
   const target=sessions.find(x=>x.id===evt.id);
   if(target){
    target.started_ms=evt.started_ms;
    target.ended_ms=recordedWall(target,Number(target.duration_ms||0));
    target.date_basis="user_supplied";
   }
   if(analysis?.id===evt.id){
    analysis.started_ms=evt.started_ms;
    analysis.date_basis="user_supplied";
    window.BodyTraceSleepVisual?.setTimeMode?.("clock");
    renderEvents();
   }
   startEditorSessionId="";
   render();
   toast("已保存真实时间轴，不需要重新分析 AI");
  }else if(evt.type==="sleep_cleanup"){
   cleanupRunning=evt.state==="running";
   const status=$("sleepCleanupStatus"),total=Number(evt.total)||0,deleted=Number(evt.removed)||0;
   status.hidden=false;
   status.textContent=cleanupRunning?(evt.message||"归档中…"):
    evt.state==="error"?(evt.message||"清理未完成，未核验的音频已保留"):
    !total?"刷新完成：没有超过 30 天的可清理自录音频":
    "已清理 "+deleted+" 条 · 保留 "+Math.max(0,total-deleted)+" 条"+
     (deleted?" · 释放 "+(Number(evt.bytes)/1048576).toFixed(1)+" MB":"")+
     (evt.message?" · "+evt.message:"");
   render();
  }else if(evt.type==="sleep_recording_finished"){
   // Recording file and metadata have been finalized on the service side.
   // The session keeps its ID across finalization. Don't select a different
   // night behind the user's back; the refreshed list resolves its cache.
   if(activeNightId&&evt.id!==activeNightId)return;
   if(evt.saved&&evt.id===selectedId&&current()?.recovery_pending){
    changeSelection("");changeSelection(evt.id);
   }
   if(evt.saved&&evt.id&&(!explicitSelection||selectedId===evt.id)&&
     !sessions.some(s=>s.id===evt.id&&s.status==="completed"))pendingFinalizedId=evt.id;
   $("sleepRecordingResult").textContent=evt.saved?
    "✓ 已保存在 APP 本机存储 · "+((Number(evt.bytes)||0)/1048576).toFixed(2)+
      " MB · "+duration((Number(evt.duration_ms)||0)/1000):
    "录音未正常结束："+(evt.message||"请查看录音诊断");
   bridge()?.sleepStatus?.();
  }else if(evt.type==="sleep_exported"){
   $("sleepRecordingResult").textContent="✓ 已导出 M4A 至所选手机文件夹，APP 内原件保留";
   toast("导出成功 · "+((Number(evt.bytes)||0)/1048576).toFixed(2)+" MB");
  }else if(evt.type==="sleep_imported"){
   importing=false;
   pendingImportId=evt.id||"";
   $("sleepImportStatus").textContent=evt.already_exists?
    "这个音频已经关联过，正在打开已有波形，不会创建重复记录。":
    "已授权引用原文件（不复制音频）。自动生成波形；以后可直接查看和回听。";
   render();
  }else if(evt.type==="sleep_import_cancelled"){
   importing=false;
   $("sleepImportStatus").textContent="已取消选择；没有复制、删除或修改音频。";
   render();
  }else if(evt.type==="sleep_removed"){
   pendingRemoveId="";pendingDelete="";
   if(evt.id===selectedId){explicitSelection="";changeSelection("");}
   toast(evt.original_preserved?"已移出列表，手机原文件未改变":"已移除 APP 内文件和分析数据");
   render();
  }else if(evt.type==="sleep_import_progress"){
   // Backward compatibility with a pending old-version import.
   $("sleepImportStatus").textContent="正在处理旧版音频："+evt.percent+"%";
  }else if(evt.type==="sleep_playback"){
   if(evt.id!==selectedId)return;
   playbackActive=!!(evt.playing||evt.paused||evt.preparing);
   if(evt.paused)$("sleepPlaybackStatus").textContent=Number.isFinite(evt.position_ms)?
    "已暂停 · "+duration(evt.position_ms/1000):"已暂停 · 等待定位";
   else if(evt.preparing)$("sleepPlaybackStatus").textContent="正在定位播放位置…";
   else if(evt.playing){
    $("sleepPlaybackStatus").textContent=
     (evt.skip?"跳过安静段 · ":"连续播放 · ")+
     "第 "+evt.segment_index+"/"+evt.total_segments+" 段 · "+
     duration(evt.start_sec||0);
   }else $("sleepPlaybackStatus").textContent="播放已结束或停止";
  }else if(evt.type==="sleep_playback_position"){
   if(evt.id!==selectedId||!evt.playing)return;
   playbackActive=true;
   const played=Math.max(0,Number(evt.position_ms)||0)/1000;
   const hh=pad(Math.floor(played/3600));
   const mm=pad(Math.floor(played%3600/60));
   const ss=pad(Math.floor(played%60));
   $("sleepPlaybackStatus").textContent=
    (evt.skip?"跳过安静段":"连续播放")+" · "+hh+":"+mm+":"+ss+
    " · 第 "+evt.segment_index+"/"+evt.total_segments+" 段";
  }else if(evt.type==="sleep_analysis_progress"){
   if(evt.id&&runningAnalysisId&&evt.id!==runningAnalysisId)return;
   analysisStarting=false;
   completedAnalysisId="";
   busy=true;
   runningAnalysisId=evt.id||selectedId;
   updateAnalysisProgress(evt.percent,evt.updated_ms);
   $("sleepAnalyze").disabled=true;
  }else if(evt.type==="sleep_start_cancelled"&&startTimer){
   finishStart("已取消启动录音");render();
  }else if(evt.type==="sleep_start_failed"&&!recording){
   finishStart(evt.message);render();toast(evt.message,true);
  }else if(evt.type==="error"&&/睡眠|录音|片段/.test(evt.message||"")){
   busy=false;analysisStarting=false;loadingCachedId="";
   importing=false;pendingRemoveId="";
   clearAnalysisProgress();render();
  }
 };
 updateThreshold();
 render();

 // The input and output graphs are independent: PCM monitoring works without cues,
 // and synthesized cue previews work without microphone permission.
 (function initSnoreFeedback(){
  const ids=["sleepFeedbackSound","sleepFeedbackVolume","sleepFeedbackThreshold","sleepFeedbackDecaySeconds","sleepFeedbackDirectGain","sleepFeedbackDirectExtend",
   "sleepFeedbackStartGain","sleepFeedbackSpeechBoost","sleepFeedbackMinimum","sleepFeedbackTriggerWindow","sleepFeedbackTriggerRise","sleepFeedbackRepeat","sleepFeedbackVibrate","sleepFeedbackSoundEnabled","sleepFeedbackSoundPool","sleepFeedbackVibrationPool","sleepFeedbackVibrationCompatibility","sleepFeedbackSoundRhythm","sleepFeedbackSoundMs","sleepFeedbackSoundMax","sleepFeedbackVibrationPattern","sleepFeedbackVibrationAmplitude","sleepFeedbackVibrationMs","sleepFeedbackVibrationMax","sleepFeedbackMode","sleepFeedbackDelayMinutes","sleepFeedbackMaxCues","sleepFeedbackSoundMin","sleepFeedbackVibrationMin","sleepFeedbackSoundMsMax","sleepFeedbackVibrationMsMax","sleepFeedbackSoundRhythmPool","sleepFeedbackPauseOnScreen"];
  let micActive=false,recordActive=false,feedbackActive=false;
  let selfState={},selfPending=false,selfTimer=0;
  const selfButtons=[...$("sleepSelfReport").querySelectorAll("[data-report]")];
  function renderSelfReport(state){
   selfState=state||{};
   $("sleepSelfReport").hidden=false;
   const cue=selfState.cue||{},checked=selfState.checked||{};
   $("sleepSelfCue").textContent=selfState.trial_id?"最近刺激 "+clock(cue.started_ms||cue.time_ms)+" · "+(cue.direct_gain_percent?"强度 "+cue.direct_gain_percent+"% · ":"")+(cue.soundEnabled?"声音 "+cue.volume+"% ":"")+(cue.vibrate?"振动 "+cue.vibrationAmplitude+"%":"")+(Number(cue.direct_repeats)>1?" · 连播 "+cue.direct_repeats+" 次":""):(recordActive?"当前感受 · 无可关联的近期刺激":"等待反馈；有刺激后可确认强度");
   for(const button of selfButtons){
    const kind=button.dataset.report,adjust=kind.startsWith("gain_")||kind==="false_alarm"||kind==="sound_too_loud",repeatable=kind==="gain_too_strong"||kind==="gain_too_weak"||kind==="sound_too_loud";const done=!repeatable&&!!checked[kind];button.classList.toggle("checked",done);
    button.setAttribute("aria-pressed",String(done));button.disabled=selfPending||done||(adjust?!selfState.gain_adjustable:!recordActive&&!selfState.gain_adjustable)||(kind==="sound_too_loud"&&!cue.soundEnabled);
   }
  }
  for(const button of selfButtons)button.onclick=()=>{
   if(selfPending||button.disabled)return;
   if(!bridge()?.sleepExperimentSelfReport){$("sleepSelfStatus").textContent="请更新完整 APK";return;}
   selfPending=true;renderSelfReport(selfState);
   selfTimer=setTimeout(()=>{selfPending=false;renderSelfReport(selfState);$("sleepSelfStatus").textContent="未收到保存确认，刷新后查看";},10000);
   bridge().sleepExperimentSelfReport(button.dataset.report,selfState.trial_id||"");
  };
  $("sleepSelfRefresh").onclick=()=>bridge()?.sleepFeedbackStatus?.();
  let consoleTab="night",lastExperiment={},reportExpiryRequested="";
  let soundMaterials=[],vibMaterials=[],nextDirectGain=30,nextDirectRepeats=1,directLocked=false,directCanExtend=false;
  const consoleTabs=[...$("sleepFeedbackPanel").querySelectorAll("[data-console]")];
  function setConsoleTab(tab){
   if(consoleTab==="materials"&&tab!=="materials")stopPad();
   consoleTab=tab;
   for(const b of consoleTabs){const active=b.dataset.console===tab;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));}
   for(const [id,key] of [["sleepConsoleNight","night"],["sleepConsoleTest","test"],["sleepConsoleMaterials","materials"],["sleepConsoleSettings","settings"]])$(id).hidden=tab!==key;
   if(tab==="test"){requestAnimationFrame(()=>{speakerGraph();micGraph();});bridge()?.sleepFlipStatus?.();}
   if(tab==="materials"){renderMaterials();bridge()?.sleepFeedbackStatus?.();}
  }
  consoleTabs.forEach(b=>b.onclick=()=>setConsoleTab(b.dataset.console));
  if($("sleepOpenTests"))$("sleepOpenTests").onclick=()=>{
   const controls=$("sleepFeedbackControls");controls.open=true;
   setConsoleTab("test");bridge()?.sleepFeedbackStatus?.();
   controls.scrollIntoView?.({behavior:"smooth",block:"start"});
  };
  function renderFlipStatus(evt){
   const status=$("sleepFlipStatus"),start=$("sleepFlipStart"),cancel=$("sleepFlipCancel");
   if(!status||!start||!cancel)return;
   const pending=evt.state==="waiting"||evt.state==="armed";
   const clockLabel=Number.isFinite(evt.time_ms)&&evt.time_ms>0?" · "+clock(evt.time_ms):"";
   const defaultText={idle:"尚未测试",waiting:"等手机放稳",armed:"可以翻了，亮屏或熄屏都行",
    detected:"检测到手机翻转",expired:"测试超时，未检测到翻转",cancelled:"已取消",error:"翻转测试失败"};
   status.textContent=((evt.state==="detected"?"":evt.message)||defaultText[evt.state]||"尚未测试")+
    (evt.state==="detected"?clockLabel+" · "+phoneFlipLabel(evt.direction)+(evt.screen_off?" · 熄屏时":" · 亮屏时"):"");
   start.disabled=pending;cancel.disabled=!pending;
  }
  if($("sleepFlipStart"))$("sleepFlipStart").onclick=()=>{
   if(!bridge()?.sleepFlipStart){renderFlipStatus({state:"error",message:"请安装支持翻转测试的完整新版 APK"});return;}
   renderFlipStatus({state:"waiting"});bridge().sleepFlipStart();
  };
  if($("sleepFlipCancel"))$("sleepFlipCancel").onclick=()=>bridge()?.sleepFlipCancel?.();
  document.addEventListener("visibilitychange",()=>{
   if(!document.hidden&&consoleTab==="test")bridge()?.sleepFlipStatus?.();
  });
  $("sleepConsoleRefresh").onclick=()=>bridge()?.sleepFeedbackStatus?.();
  $("sleepConsoleRecord").onclick=()=>{if(recordActive){$("sleepFeedbackInfo").textContent="正在录音；如需结束请到录音页停止并保存。";switchPage("browser");}else if(bridge()?.sleepStart){$("sleepFeedbackInfo").textContent="正在启动录音…";bridge().sleepStart();}};
  $("sleepConsoleArm").onclick=()=>{
   if(!recordActive){$("sleepFeedbackInfo").textContent="请先开始录音，录音会自动开启反馈";return;}
   $("sleepFeedbackEnabled").checked=!feedbackActive;$("sleepFeedbackEnabled").onchange();
  };
  const reportLabels={gain_hold:"保持强度",gain_too_strong:"太强",sound_too_loud:"声音太吵",false_alarm:"误报",gain_too_weak:"太弱",felt_vibration:"感到振动",heard_snoring:"听到鼾声",aware_snoring:"意识到打鼾",turned_side:"翻身",awake_unsure:"醒来原因未知"};
  function renderTrialBoard(e){
   const root=$("sleepConsoleTrials");root.replaceChildren();
   const trials=Array.isArray(e.recent_trials)?e.recent_trials:[];
   if(!trials.length){root.textContent="暂无试验；开始后自动更新。";return;}
   for(const t of [...trials].reverse()){
    const row=document.createElement("div");row.className="sleep-trial-row";
    const head=document.createElement("div");head.className="sleep-trial-head";
    const stimulus=t.control?"无刺激对照":[t.vibrate?"振动 "+t.vibrationAmplitude+"% / "+(t.actualVibrationMs||t.vibrationMs)+"ms":"",t.soundEnabled?"声音 "+t.volume+"%":""].filter(Boolean).join(" ＋ ");
    const left=document.createElement("strong");left.textContent=clock(t.time_ms)+" · "+stimulus;
    const result=document.createElement("span");result.className="sleep-trial-result "+t.result;result.textContent=({pending:"待观察",stopped:t.observation_schema>=2?"未检出":"旧口径低鼾",reduced:"减少",continued:t.observation_schema>=3?"仍有鼾声":"未明显减少",incomplete:"不完整"}[t.result]||"未知");head.append(left,result);row.append(head);
    const info=document.createElement("small");info.textContent=t.result==="pending"?"监听后续鼾声":(t.snore_seconds||0)+"/"+(t.valid_seconds||0)+"秒鼾声候选"+(t.screen_on?" · 亮屏":"");row.append(info);
    const tags=document.createElement("div");tags.className="sleep-trial-tags";
    for(const [key,name] of Object.entries(reportLabels)){const tag=document.createElement("span");tag.className=t.reports?.[key]?"confirmed":"unknown";tag.textContent=(t.reports?.[key]?"✓ ":"? ")+name;tags.append(tag);}row.append(tags);root.append(row);
   }
  }
  function renderPlan(e=lastExperiment){
   const c=cfg();
   $("sleepConsoleState").textContent=feedbackActive?"自动反馈已开启":recordActive?"录音中 · 反馈关闭":micActive?"检测测试中":"等待开始录音";
   $("sleepConsoleRecord").textContent=recordActive?"录音中 · 管理录音":"开始录音并自动反馈";
   $("sleepConsoleArm").textContent=feedbackActive?"关闭反馈":"开启反馈";
   $("sleepConsoleArm").disabled=!recordActive;
   $("sleepDirectGainRow").hidden=true;$("sleepDirectExtendRow").hidden=true;$("sleepDirectMaterials").hidden=false;
   $("sleepLadderLegend").textContent="反馈后仍持续打鼾才提高一档；100% 后增加连续播放次数（受时长上限限制）；连续60秒有效未检出则结束本轮。";
   $("sleepConsoleConfig").textContent="录音自动开启 · 持续鼾声 · 最短间隔"+c.repeat+"秒 · "+(c.maxCues===0?"无整晚次数上限":"本晚最多"+c.maxCues+"次");
   const sound=$("sleepFeedbackSound").selectedOptions[0]?.textContent||c.sound;
   const soundCap=Math.min(c.volume,e.soundLimit??100),vibCap=Math.min(c.vibrationAmplitude,c.vibrationMax,e.vibrationLimit??100);
   const gain=feedbackActive?nextDirectGain:c.startGain;
   $("sleepDirectMaterials").textContent="播报素材："+(c.soundEnabled?sound+"（音量上限 "+soundCap+"%）":"未启用声音")+"；振动："+(c.vibrate?"分档 · 上限 "+vibCap+"%":"关闭");
   $("sleepConsoleNext").textContent=!c.soundEnabled&&!c.vibrate?"请至少开启一种反馈":gain===0||(c.soundEnabled&&soundCap===0)||(c.vibrate&&vibCap===0)?"该配置已被人工拒绝":"下次反馈"+(c.soundEnabled?" · 声音 "+Math.max(1,Math.round(soundCap*gain/100))+"%":"")+(c.vibrate?" · 振动 "+Math.max(1,Math.round(vibCap*gain/100))+"%":"")+(c.soundEnabled&&feedbackActive&&nextDirectRepeats>1?" · 计划连播 "+nextDirectRepeats+" 次":"")+(directLocked?" · 手动锁定":"");
   const root=$("sleepThresholdLadder");root.replaceChildren();
   for(const n of [...new Set([10,20,30,40,50,60,70,80,90,100,gain])].sort((a,b)=>a-b)){
    const cell=document.createElement("div");cell.className="sleep-ladder-cell "+(n===gain?"next":"untested");const title=document.createElement("strong");title.textContent=(n===gain?"▶ ":"")+n+"%";cell.append(title);root.append(cell);
   }
  }
  const micHistory=[];
  let latestSecond=-1,liveSpan=60,captureStart=0;
  const sensitivity={high:{threshold:.35,minimum:4},normal:{threshold:.50,minimum:4},low:{threshold:.65,minimum:4}};
  let outputWave=[],outputStarted=0,outputDuration=300,animation=0;
  const cfg=()=>({
   sound:$("sleepFeedbackSound").value,
   volume:Number($("sleepFeedbackVolume").value),
   ai_curve_version:1,threshold:Number($("sleepFeedbackThreshold").value),
   minimum:Math.min(Number($("sleepFeedbackMinimum").value),Number($("sleepFeedbackTriggerWindow").value)),trigger_episodes:Math.min(Number($("sleepFeedbackMinimum").value),Number($("sleepFeedbackTriggerWindow").value)),trigger_rule_version:6,trigger_window_seconds:Number($("sleepFeedbackTriggerWindow").value),trigger_rise_db:Number($("sleepFeedbackTriggerRise").value),
   repeat:Number($("sleepFeedbackRepeat").value),decaySeconds:Number($("sleepFeedbackDecaySeconds").value),
   vibrate:$("sleepFeedbackVibrate").checked,
   soundEnabled:$("sleepFeedbackSoundEnabled").checked,
   soundPool:[...$("sleepFeedbackSoundPool").selectedOptions].map(o=>o.value).join(",")||"__none__",
   vibrationPool:[...$("sleepFeedbackVibrationPool").selectedOptions].map(o=>o.value).join(",")||"__none__",
   soundRhythm:$("sleepFeedbackSoundRhythm").value,soundMs:Number($("sleepFeedbackSoundMs").value),
   soundRhythmPool:[...$("sleepFeedbackSoundRhythmPool").selectedOptions].map(o=>o.value).join(",")||"__none__",
   soundMin:Number($("sleepFeedbackSoundMin").value),vibrationMin:Number($("sleepFeedbackVibrationMin").value),soundMsMax:Number($("sleepFeedbackSoundMsMax").value),vibrationMsMax:Number($("sleepFeedbackVibrationMsMax").value),pauseOnScreen:false,
   soundMax:Number($("sleepFeedbackSoundMax").value),vibrationMax:Number($("sleepFeedbackVibrationMax").value),
   vibrationCompatibility:$("sleepFeedbackVibrationCompatibility").checked,
   vibrationPattern:$("sleepFeedbackVibrationPattern").value,vibrationAmplitude:Number($("sleepFeedbackVibrationAmplitude").value),vibrationMs:Number($("sleepFeedbackVibrationMs").value),
   directGain:true,directExtend:true,mode:"direct",delayMinutes:0,feedback_policy_version:4,startGain:Number($("sleepFeedbackStartGain").value),speechBoost:$("sleepFeedbackSpeechBoost").checked,maxCues:Number($("sleepFeedbackMaxCues").value)
  });
  function labels(){
   renderPlan();
   $("sleepFeedbackVolumeText").textContent=cfg().volume+"%";
   $("sleepDreamHint").hidden=!cfg().sound.startsWith("dream_");
   $("sleepFeedbackThresholdText").textContent=cfg().threshold.toFixed(2);
   $("sleepFeedbackMinimumText").textContent=cfg().minimum+" 次";
   $("sleepFeedbackRepeatText").textContent=cfg().repeat+" 秒";
   $("sleepFeedbackDecaySecondsText").textContent="60 秒有效未检出";
   $("sleepLiveSensitivity").value=Object.keys(sensitivity).find(k=>Math.abs(sensitivity[k].threshold-cfg().threshold)<.0001&&sensitivity[k].minimum===cfg().minimum)||"custom";
   $("sleepLivePresets").querySelectorAll("[data-sound]").forEach(b=>{const active=b.dataset.sound===cfg().sound;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));});
  }
  function save(){
   if(!bridge()?.sleepFeedbackSave){
    $("sleepFeedbackInfo").textContent="需完整安装支持实时声音控制台的新版 APK";
    return false;
   }
   if(bridge().sleepFeedbackSave(JSON.stringify(cfg()))!==true){
    $("sleepFeedbackInfo").textContent="保存设置失败";return false;
   }
   return true;
  }
  function graph(id,values,color,progress=1,autoScale=false){
   if($("sleepFeedbackPanel").hidden||consoleTab!=="test")return;
   const canvas=$(id);
   if(!canvas||typeof canvas.getContext!=="function")return;
   const ctx=canvas.getContext("2d");if(!ctx)return;
   const w=canvas.width,h=canvas.height,mid=h/2;
   ctx.fillStyle="#0b171b";ctx.fillRect(0,0,w,h);
   ctx.strokeStyle="#264147";ctx.lineWidth=1;
   for(const y of [h*.2,mid,h*.8]){
    ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();
   }
   for(let x=w/8;x<w;x+=w/8){
    ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();
   }
   const gain=autoScale?Math.max(.005,...values):1;
   const dx=w/Math.max(1,values.length);
   ctx.lineWidth=Math.max(1.4,Math.min(3,dx*.68));
   for(let i=0;i<values.length;i++){
    const v=Math.max(0,Math.min(1,(Number(values[i])||0)/gain));
    const amp=Math.max(.6,v*(mid-13));
    const x=(i+.5)*dx;
    ctx.strokeStyle=color;
    ctx.globalAlpha=(i/values.length<=progress)?(.38+v*.55):.12;
    ctx.beginPath();ctx.moveTo(x,mid-amp);ctx.lineTo(x,mid+amp);ctx.stroke();
   }
   ctx.globalAlpha=1;
   if(progress>0&&progress<1){
    ctx.strokeStyle="#ffffff";ctx.lineWidth=1.4;
    ctx.beginPath();ctx.moveTo(w*progress,4);ctx.lineTo(w*progress,h-4);ctx.stroke();
   }
  }
  function micGraph(){
   if(consoleTab!=="test"||!$("sleepFeedbackControls").open||$("sleepFeedbackPanel").hidden)return;
   const rows=micHistory.slice(-liveSpan),threshold=cfg().threshold;
   window.BodyTraceLiveEnvelope?.($("sleepMicCanvas"),rows,threshold,liveSpan);
   window.BodyTraceLiveAiScore?.($("sleepAiScoreCanvas"),rows,threshold,liveSpan);
  }
  function micSecond(evt){
   const sec=Number(evt.second);if(!Number.isFinite(sec))return;
   if(sec<latestSecond)return;
   if(sec>latestSecond){
    if(latestSecond>=0){
     const gap=Math.min(59,sec-latestSecond-1);
     for(let i=gap;i>0;i--)micHistory.push({second:sec-i,rms_dbfs:-96,peak_dbfs:-96,short_rms_dbfs:-96});
    }
    micHistory.push({...evt});if(micHistory.length>60)micHistory.splice(0,micHistory.length-60);latestSecond=sec;
   }
   const db=Number(evt.rms_dbfs);
   $("sleepMicDbfs").textContent=Number.isFinite(db)?db.toFixed(1)+" dBFS":"—";
   const peak=Number(evt.peak_dbfs);$("sleepLivePeak").textContent=Number.isFinite(peak)?"峰值 "+peak.toFixed(1):"峰值 —";
   $("sleepLiveMark").disabled=!micActive||!bridge()?.sleepFeedbackMark;
   micGraph();
  }
  function speakerGraph(progress=1){
   graph("sleepSpeakerCanvas",outputWave,"#f2c27e",progress,true);
  }
  function animateOutput(){
   cancelAnimationFrame(animation);
   function frame(){
    const p=Math.min(1,(performance.now()-outputStarted)/outputDuration);
    speakerGraph(p);
    if(p<1)animation=requestAnimationFrame(frame);
    else {if(outputWave.length)$("sleepSpeakerNow").textContent="声音输出结束 · 保留波形";if($("sleepVibrationTrack").classList.contains("running")){$("sleepVibrationTrack").classList.remove("running");$("sleepVibrationNow").textContent="振动输出时段结束";}}
   }
   animation=requestAnimationFrame(frame);
  }
  function switchPage(page){
   stopPad();
   const metrics=page==="metrics";
   sleepView=page;
   $("sleepBrowserPanel").classList.toggle("sleep-metrics-active",metrics);
   $("sleepDeviceReports").hidden=metrics;
   $("sleepFeedbackControls").hidden=metrics;
   syncTimelinePanels();
   for(const [id,pressed] of [["sleepBrowserTab",!metrics],["sleepMetricsTab",metrics]]){
    $(id).classList.toggle("active",pressed);
    $(id).setAttribute("aria-pressed",String(pressed));
   }
   renderNightExperiment(current());
   if(metrics)bridge()?.sleepStatus?.();
   else {
    requestNight(true);
    requestAnimationFrame(()=>{refreshAutoRecovery(true);window.BodyTraceSleepVisual?.refreshFilters?.();});
   }
  }
  function paintTriggerCount(evt){
   if($("sleepFeedbackPanel").hidden)return;
   if(evt.trigger_reason!==undefined)$("sleepTriggerReason").textContent=evt.trigger_reason;
   if(evt.ai_enter!==undefined)$("sleepPulseScores").textContent="AI "+Number(evt.score||0).toFixed(3)+" / "+Number(evt.ai_enter).toFixed(2)+(evt.background_dbfs!==undefined?" · 背景 "+Number(evt.background_dbfs).toFixed(1)+" · 峰值RMS "+Number(evt.short_rms_dbfs).toFixed(1)+" dBFS":"")+(evt.qualified!==undefined?(evt.qualified?" · 已确认":" · 未确认"):"");
   if(evt.direct_next_gain!==undefined){const n=Number(evt.direct_next_gain),repeats=Number(evt.direct_next_repeats)||1,locked=!!evt.direct_gain_locked,extend=!!evt.direct_can_extend;if(nextDirectGain!==n||nextDirectRepeats!==repeats||directLocked!==locked||directCanExtend!==extend){nextDirectGain=n;nextDirectRepeats=repeats;directLocked=locked;directCanExtend=extend;renderPlan();}}
   const hits=Number(evt.trigger_count)||0,sustained=Number(evt.sustained_seconds)||0;
   const required=Number(evt.trigger_required)||cfg().minimum,window=Number(evt.trigger_window_seconds)||cfg().trigger_window_seconds;
   const value="最近"+window+"秒 "+hits+"/"+required+"次";
   const node=$("sleepTriggerCount");
   if(node.textContent!==value){node.textContent=value;const root=$("sleepTriggerProgress"),need=10,count=Math.min(10,Math.floor(hits/required*10));root.replaceChildren();for(let i=0;i<need;i++){const cell=document.createElement("i");cell.className=i<count?"hit":"";root.append(cell);}}
  }
  function status(evt){
   const oldMic=micActive;
   const session=Number(evt.capture_started_ms)||0;
   if(session&&session!==captureStart){captureStart=session;micHistory.length=0;latestSecond=-1;}
   micActive=!!evt.microphone_active;
   recordActive=!!evt.recording;
   feedbackActive=!!evt.active;
   const media=evt.media_volume,mediaLabel=$("sleepMediaVolume");
   if(mediaLabel){const n=Number(media?.percent);mediaLabel.hidden=false;mediaLabel.textContent=!media||!Number.isFinite(n)||n<0?"系统媒体音量：未读取，请用音量键确认":`系统媒体音量 ${n}% (${media.current}/${media.max})${media.at_max?" · 已达100%":" · 手机外放可调到100%，先试听"}`;mediaLabel.style.color=media?.at_max?"":"var(--danger,#d97706)";}
   renderSelfReport(evt.experiment?.self_report);
   const strip=$("sleepRecordingFeedback");strip.hidden=!recordActive;
   strip.textContent=(feedbackActive?"● 自动反馈开启":"○ 自动反馈关闭")+" · 本段声音 "+(evt.recording_sound_cues||0)+" · 震动 "+(evt.recording_vibration_cues||0)+(evt.journal_error?" · "+evt.journal_error:"");
   if(evt.journal_error)$("sleepFeedbackInfo").textContent=evt.journal_error;
   $("sleepMicBadge").textContent=recordActive?"● 录音共享中":
    micActive?"● 监听测试中":"未连接";
   $("sleepMicBadge").classList.toggle("active",micActive);
   $("sleepMicStart").disabled=micActive;
   $("sleepMicStop").disabled=!micActive||recordActive;
   $("sleepMicMode").textContent=recordActive?"共享录音 · 回录音页停止":micActive?"独立监听 · 不保存音频":"独立监听不保存音频";
   $("sleepLiveMark").disabled=!micActive||!bridge()?.sleepFeedbackMark;
   $("sleepOvernightMark").disabled=!recordActive||!micActive||!bridge()?.sleepFeedbackMark;
   $("sleepLiveExport").disabled=!bridge()?.sleepFeedbackExportLog;
   renderEvents(evt.recent_events);
   $("sleepSpeakerBadge").textContent=feedbackActive?"● 自动反馈中":"自动反馈关闭";
   $("sleepSpeakerBadge").classList.toggle("active",feedbackActive);
   $("sleepFeedbackEnabled").checked=feedbackActive;$("sleepFeedbackEnabled").disabled=!recordActive;
   if(feedbackActive&&!evt.journal_error&&$("sleepFeedbackInfo").textContent.startsWith("正在"))$("sleepFeedbackInfo").textContent="反馈已开启 · 与录音同步";
   $("sleepFeedbackCount").textContent=String(evt.cues||0);
   const count=Number(evt.inferred_windows)||0;
   $("sleepFeedbackScore").textContent=micActive&&count>0?Number(evt.last_score||0).toFixed(3):"—";
   paintTriggerCount(evt);
   $("sleepLiveAnalyzed").textContent=micActive?count+"s":"—";
   $("sleepInferenceStatus").textContent=evt.inference_state==="error"?"AI 错误："+evt.inference_error:
    evt.inference_state==="loading"?"AI 加载中":
    evt.inference_state==="running"?"AI 正常 · 丢弃 "+(evt.dropped_windows||0)+" 窗":"AI 未运行";
   if(evt.latest_mic&&micActive)micSecond(evt.latest_mic);
   if(!micActive&&oldMic){
    micHistory.length=0;latestSecond=-1;$("sleepMicDbfs").textContent="—";$("sleepLivePeak").textContent="峰值 —";micGraph();
   }
   if(Array.isArray(evt.clips)){
    soundMaterials=evt.clips;
    const main=$("sleepFeedbackSound");
    const existingIds=new Set(soundMaterials.map(c=>c.id));
    for(const select of [main,$("sleepFeedbackSoundPool")])for(const o of [...select.options])if(o.value.startsWith("clip_")&&!existingIds.has(o.value))o.remove();
    evt.clips.forEach(c=>{if(![...main.options].some(o=>o.value===c.id)){const o=document.createElement("option");o.value=c.id;o.textContent=c.name;main.append(o);}});
    const pool=$("sleepFeedbackSoundPool");[...main.options].forEach(o=>{if(![...pool.options].some(p=>p.value===o.value)){const n=o.cloneNode(true);n.selected=false;pool.append(n);}});
   }
   if(Array.isArray(evt.vibration_clips)){
    vibMaterials=evt.vibration_clips;
    for(const id of ["sleepFeedbackVibrationPattern","sleepFeedbackVibrationPool"]){const select=$(id),existingIds=new Set(vibMaterials.map(c=>c.id));for(const o of [...select.options])if(o.value.startsWith("vib_")&&!existingIds.has(o.value))o.remove();for(const c of vibMaterials){if(![...select.options].some(o=>o.value===c.id)){const o=document.createElement("option");o.value=c.id;o.textContent=c.name;select.append(o);}}}
   }
   if(evt.vibration_hardware){const v=evt.vibration_hardware;vibrationAvailable=!!v.available;vibrationAmplitudeControl=!!v.amplitude;$("sleepVibrationHardware").textContent=(v.model?v.model+" · ":"")+(!v.available?"未发现振动马达":v.amplitude?"支持振幅控制":"仅占空比")+(v.permission===false?" · VIBRATE 权限缺失":"")+(v.interruption_filter===2||v.interruption_filter===3||v.interruption_filter===4?" · 勿扰限制可能生效":"");if(!previewPending)previewBusy(false);}
   if(evt.experiment){lastExperiment=evt.experiment;renderTrialBoard(lastExperiment);const e=evt.experiment,l=e.last||{};const stats=e.channels||{};$("sleepExperimentChannels").textContent=[["纯声音","sound"],["纯震动","vib"],["混合","mix"]].map(([name,k])=>name+" "+(stats[k]?.stopped||0)+"/"+(stats[k]?.observed||0)).join(" · ");const restore=$("sleepExperimentRestoreKey");restore.replaceChildren();for(const key of [...(e.excluded||[]),...(e.soundLimit<100?["soundLimit"]:[]),...(e.vibrationLimit<100?["vibrationLimit"]:[]),...(e.soundDurationLimit<15000?["soundDurationLimit"]:[]),...(e.vibrationDurationLimit<2000?["vibrationDurationLimit"]:[])]){const o=document.createElement("option");o.value=key;o.textContent=key==="soundLimit"?"恢复声音上限":key==="vibrationLimit"?"恢复震动上限":key==="soundDurationLimit"?"恢复声音时长上限":key==="vibrationDurationLimit"?"恢复震动时长上限":key.replace("deny_sound_","声音：").replace("deny_vib_","震动：").replace("deny_pair_","搭配：").replace("deny_rhythm_","声音节奏：");restore.append(o);} $("sleepExperimentRestore").disabled=!restore.options.length;for(const o of $("sleepFeedbackSoundPool").options){o.disabled=(e.excluded||[]).includes("deny_sound_"+o.value);if(o.disabled)o.selected=false;}for(const o of $("sleepFeedbackVibrationPool").options){o.disabled=(e.excluded||[]).includes("deny_vib_"+o.value);if(o.disabled)o.selected=false;}
     for(const o of $("sleepFeedbackSoundRhythmPool").options){o.disabled=(e.excluded||[]).includes("deny_rhythm_"+o.value);if(o.disabled)o.selected=false;}
     const typeRoot=$("sleepExperimentTypes");typeRoot.replaceChildren();
     for(const [title,id,prefix,suffix] of [["声音","sleepFeedbackSoundPool","deny_sound_","|off"],["震动","sleepFeedbackVibrationPool","deny_vib_",""]]){
      const label=document.createElement("strong");label.textContent=title;typeRoot.append(label);
      const grid=document.createElement("div");grid.className="sleep-feedback-type-grid";typeRoot.append(grid);
      for(const o of $(id).options){
       const k=title==="声音"?o.value+suffix:"off|"+o.value,t=e.types?.[k],row=document.createElement("button");
       row.type="button";row.className="secondary mini sleep-feedback-type-chip";row.classList.toggle("excluded",o.disabled);row.classList.toggle("observed",!!t?.stopped&&!o.disabled);
       row.textContent=o.textContent.split(" · ")[0]+" · "+(o.disabled?"排除":t?t.stopped+"/"+t.observed:"待测");
       row.title=o.disabled?"恢复此类型":"排除此类型";
       row.onclick=()=>o.disabled?bridge()?.sleepExperimentRestore?.(prefix+o.value):bridge()?.sleepExperimentExclude?.(title==="声音"?"sound":"vibration",o.value);
       grid.append(row);
      }
     }
     const candidateRoot=$("sleepExperimentCandidates");candidateRoot.replaceChildren();
     const heading=document.createElement("strong");heading.textContent="候选方案（非已证实疗效）";candidateRoot.append(heading);
     for(const p of e.candidates||[]){const row=document.createElement("div");row.className="sleep-live-event";row.textContent=(p.soundEnabled?p.sound+" "+p.volume+"% "+p.soundRhythm:"静音")+" / "+(p.vibrate?p.vibrationPattern+" "+p.vibrationAmplitude+"%":"无震动")+" · "+p.stopped+"/"+p.observed;candidateRoot.append(row);}
     $("sleepExperimentSummary").textContent=`今晚计划 ${e.nightCount||0} 次 · 累计计划 ${e.planned??e.trials} · 新记录输出完成 ${e.outputExecuted||0} / 失败 ${e.outputFailed||0} · 当前流程：安静 ${e.directStopped||0}、续鼾 ${e.directContinued||0}、无效 ${e.directIncomplete||0} · 人工上限 声${e.soundLimit}%/${e.soundDurationLimit}ms 震${e.vibrationLimit}%/${e.vibrationDurationLimit}ms · 最近 ${l.sound||"—"} ${l.volume||0}% / ${l.vibrationPattern||"—"} ${l.vibrationAmplitude||0}%`;}
   if(evt.settings&&typeof evt.settings==="object"&&
       !ids.includes(document.activeElement?.id)){
    for(const k of ["sound","volume","threshold","minimum","triggerWindow","triggerRise","repeat","decaySeconds","soundRhythm","soundMs","soundMax","vibrationMax","vibrationPattern","vibrationAmplitude","vibrationMs","mode","delayMinutes","maxCues","startGain","soundMin","vibrationMin","soundMsMax","vibrationMsMax"]){
     const id="sleepFeedback"+k[0].toUpperCase()+k.slice(1);
     if(evt.settings[k]!==undefined)$(id).value=String(evt.settings[k]);
    }
    $("sleepFeedbackVibrate").checked=!!evt.settings.vibrate;
    $("sleepFeedbackVibrationCompatibility").checked=!!evt.settings.vibrationCompatibility;
    $("sleepFeedbackSoundEnabled").checked=evt.settings.soundEnabled!==false;
    $("sleepFeedbackPauseOnScreen").checked=evt.settings.pauseOnScreen!==false;
    $("sleepFeedbackDirectGain").checked=evt.settings.directGain!==false;
    $("sleepFeedbackSpeechBoost").checked=evt.settings.speechBoost!==false;
    $("sleepFeedbackDirectExtend").checked=evt.settings.directExtend!==false;
    for(const k of ["SoundPool","VibrationPool","SoundRhythmPool"]){const key=k[0].toLowerCase()+k.slice(1), set=new Set(String(evt.settings[key]||(k==="SoundPool"?evt.settings.sound:"")).split(","));for(const o of $("sleepFeedback"+k).options)o.selected=!o.disabled&&set.has(o.value); }
    labels();renderVibrationPattern();
   }
   renderPlan();
   if(consoleTab==="materials")renderMaterials();
   if(recordActive!==recording)bridge()?.sleepStatus?.();
  }
  function renderEvents(events){
   if(!Array.isArray(events))return;
   const root=$("sleepLiveEvents");root.replaceChildren();
   if(!events.length){root.textContent="暂无自动反馈或手动标记";return;}
   events.slice(-3).reverse().forEach(e=>{
    const row=document.createElement("div");row.className="sleep-live-event";
    const time=document.createElement("span");time.textContent=new Date(Number(e.time_ms)).toLocaleTimeString("zh-CN",{hour12:false});
    const label=document.createElement("span");label.textContent=e.kind==="manual"?"手动标记":e.vibration?"自动震动":("自动反馈 · "+([...$("sleepFeedbackSound").options].find(o=>o.value===e.sound)?.textContent.split(" · ")[0]||e.sound));
    const score=document.createElement("span");score.textContent=Number(e.score).toFixed(3);row.append(time,label,score);root.append(row);
   });
  }
  $("sleepLiveSpan").onchange=()=>{liveSpan=Number($("sleepLiveSpan").value)||60;micGraph();};
  $("sleepLiveSensitivity").onchange=()=>{const p=sensitivity[$("sleepLiveSensitivity").value];if(!p)return;$("sleepFeedbackThreshold").value=p.threshold;$("sleepFeedbackMinimum").value=p.minimum;labels();micGraph();save();};
  $("sleepLivePresets").querySelectorAll("[data-sound]").forEach(b=>b.onclick=()=>{$("sleepFeedbackSound").value=b.dataset.sound;labels();save();});
  $("sleepLiveMark").onclick=()=>{bridge()?.sleepFeedbackMark?.();};
  $("sleepLiveExport").onclick=()=>{bridge()?.sleepFeedbackExportLog?.();};
  $("sleepLiveDim").onclick=()=>{const dim=$("sleepFeedbackPanel").classList.toggle("sleep-live-dim");$("sleepLiveDim").setAttribute("aria-pressed",String(dim));$("sleepLiveDim").textContent=dim?"☀ 恢复":"☾ 夜间";};
  ids.forEach(id=>{
   $(id).addEventListener("input",()=>{labels();micGraph();});
   $(id).addEventListener("change",save);
  });
  $("sleepBrowserTab").onclick=()=>switchPage("browser");
  $("sleepMetricsTab").onclick=()=>{
   if(sleepView!=="metrics")bridge()?.featureUsageOpened?.("sleep_trends");
   switchPage("metrics");
  };
  $("sleepFeedbackControls").addEventListener("toggle",()=>{
   if($("sleepFeedbackControls").open)bridge()?.sleepFeedbackStatus?.();
   else stopPad();
  });
  $("sleepMicStart").onclick=()=>{
   if(!bridge()?.sleepMicMonitorStart){
    $("sleepMicMode").textContent="请安装含实时麦克风监测的新版 APK";return;
   }
   $("sleepMicMode").textContent="正在开启测试监听…";
   bridge().sleepMicMonitorStart();
  };
  $("sleepMicStop").onclick=()=>{
   $("sleepMicMode").textContent="正在停止测试监听…";
   bridge()?.sleepMicMonitorStop?.();
  };
  $("sleepThresholdPreset").onclick=()=>{
   if(feedbackActive){$("sleepFeedbackInfo").textContent="请先关闭反馈再修改配置";return;}
   $("sleepFeedbackMode").value="direct";
   labels();if(save()){$("sleepFeedbackInfo").textContent="直接反馈已配置 · 当前声音和振动保持不变";bridge()?.sleepFeedbackStatus?.();}
  };
  $("sleepFeedbackEnabled").onchange=()=>{
   if($("sleepFeedbackEnabled").checked){
    
    if(!cfg().soundEnabled){$("sleepFeedbackEnabled").checked=false;$("sleepFeedbackInfo").textContent="请先在素材库选择播报声音";return;}
   }
   if(!save()){
    $("sleepFeedbackEnabled").checked=feedbackActive;return;
   }
   if($("sleepFeedbackEnabled").checked){
    $("sleepFeedbackInfo").textContent="正在开启鼾声反馈…";
    bridge()?.sleepFeedbackStart?.(JSON.stringify(cfg()));
   }else{
    $("sleepFeedbackInfo").textContent="反馈关闭；录音和麦克风将继续。";
    bridge()?.sleepFeedbackStop?.();
   }
  };
  let previewPending=false,previewTimeout=0,vibrationAvailable=null,vibrationAmplitudeControl=null;
  function previewBusy(value){
   previewPending=value;
   for(const id of ["sleepFeedbackPreview","sleepFeedbackVibratePreview","sleepFeedbackMixedPreview","sleepVibrationMotorTest","sleepVibrationNightTest"]){
    $(id).disabled=value||(id!=="sleepFeedbackPreview"&&vibrationAvailable===false);
   }
   if(!value){clearTimeout(previewTimeout);previewTimeout=0;}
  }
  function preview(mode,overrides={}){
   if(previewPending)return;
   if(!bridge()?.sleepFeedbackPreview){$("sleepFeedbackInfo").textContent="请安装完整新版 APK";return;}
   if(mode!=="sound"&&vibrationAvailable===false){$("sleepFeedbackInfo").textContent="设备没有可用振动马达";return;}
   const c={...cfg(),...overrides},v=mode!=="sound",a=mode==="sound"||mode==="mixed";
   $("sleepFeedbackInfo").textContent=mode==="motor"?"正在测试系统默认振幅 800ms":mode==="night"?"正在测试夜间通知振动通道":mode==="sound"?"正在测试声音（无振动）":mode==="vibration"?"正在测试振动（无声音）":"正在测试声音＋振动";
   if(v)$("sleepVibrationNow").textContent=mode==="motor"?"系统默认强度 · 800ms":"请求 "+c.vibrationAmplitude+"% · "+c.vibrationMs+"ms";
   previewBusy(true);
   previewTimeout=setTimeout(()=>{previewBusy(false);$("sleepFeedbackInfo").textContent="未收到测试结果，请重试";},10000);
   bridge().sleepFeedbackPreview(JSON.stringify({...c,soundEnabled:a,vibrate:v,defaultMotorTest:mode==="motor",nightChannelTest:mode==="night"}));
  }
  $("sleepFeedbackPreview").onclick=()=>preview("sound");
  $("sleepFeedbackVibratePreview").onclick=()=>preview("vibration");
  $("sleepFeedbackMixedPreview").onclick=()=>preview("mixed");
  $("sleepVibrationMotorTest").onclick=()=>preview("motor");
  $("sleepVibrationNightTest").onclick=()=>preview("night");
  function renderVibrationPattern(){
   const root=$("sleepVibrationTrack");root.replaceChildren();
   const c=cfg(),continuous=c.vibrationPattern==="continuous",dutyMode=c.vibrationCompatibility||vibrationAmplitudeControl===false;
   const custom=vibMaterials.find(v=>v.id===c.vibrationPattern);
   if(custom&&Array.isArray(custom.samples)){for(const a of custom.samples){const seg=document.createElement("div"),pulse=document.createElement("i");seg.style.flex="1";pulse.style.width=(dutyMode?a*c.vibrationAmplitude/100:100)+"%";pulse.style.opacity=String(dutyMode?(a?1:0):a*c.vibrationAmplitude/10000);seg.append(pulse);root.append(seg);}root.title="自录请求曲线，非实测马达输出";return;}
   const n=continuous?1:3;
   for(let i=0;i<n;i++){
    const ratio=c.vibrationPattern==="rising"?(i+1)/3:c.vibrationPattern==="falling"?(3-i)/3:1;
    const duty=continuous?1:c.vibrationPattern==="shortlong"&&i<2?.35:.7;
    const seg=document.createElement("div"),pulse=document.createElement("i");
    seg.style.flex="1";pulse.style.width=(100*duty*(dutyMode?c.vibrationAmplitude/100*ratio:1))+"%";
    pulse.style.opacity=String(Math.max(.15,dutyMode?1:c.vibrationAmplitude/100*ratio));seg.append(pulse);root.append(seg);
   }
   root.title="请求节奏示意，非实测振动";
  }
  for(const id of ["sleepFeedbackVibrationPattern","sleepFeedbackVibrationAmplitude","sleepFeedbackVibrationMs","sleepFeedbackVibrationCompatibility"])$(id).addEventListener("input",renderVibrationPattern);
  function materialMessage(msg){$("sleepMaterialSoundStatus").textContent=msg;}
  function useMaterial(kind,c,action){
   if(action==="preview"){
    if(padActive||padArmed){materialMessage("请先结束振动录制");return;}
    if(feedbackActive){materialMessage("请先关闭自动反馈再试听");return;}
    preview(kind==="sound"?"sound":"vibration",kind==="sound"?{sound:c.id,soundRhythm:"single",soundMs:0}:{vibrationPattern:c.id,vibrationAmplitude:100,vibrationMs:c.duration_ms});
    return;
   }
   if(feedbackActive){materialMessage("先关闭自动反馈，再修改素材");return;}
   const isSound=kind==="sound",main=$(isSound?"sleepFeedbackSound":"sleepFeedbackVibrationPattern"),pool=$(isSound?"sleepFeedbackSoundPool":"sleepFeedbackVibrationPool");
   const option=[...pool.options].find(o=>o.value===c.id);
   if(!option||option.disabled){materialMessage("此素材已排除或尚未加载，请先刷新或恢复限制");return;}
   if(action==="pool"){option.selected=!option.selected;}
   else{
    main.value=c.id;
    if(isSound){$("sleepFeedbackSoundEnabled").checked=true;$("sleepFeedbackSoundRhythm").value="single";$("sleepFeedbackSoundMs").value="0";}
    else{$("sleepFeedbackVibrate").checked=true;$("sleepFeedbackVibrationAmplitude").value="100";$("sleepFeedbackVibrationMs").value=String(c.duration_ms);}
    $("sleepFeedbackMode").value="direct";
   }
   labels();renderVibrationPattern();
   if(save()){materialMessage(c.name+(action==="pool"?(option.selected?" · 已加入候选池":" · 已移出候选池"):" · 已设为反馈素材（不开启反馈）"));renderMaterials();}
  }
  let materialPending=false;
  function manageMaterial(kind,c,action){
   if(materialPending)return;
   if(!bridge()?.sleepMaterialAction){materialMessage("请安装支持素材管理的完整 APK");return;}
   if(action==="delete"){
    if(feedbackActive||previewPending||padActive||padArmed){materialMessage("请先关闭自动反馈、试听和振动录制");return;}
    const current=$(kind==="sound"?"sleepFeedbackSound":"sleepFeedbackVibrationPattern").value===c.id;
    const fallback=current?(kind==="sound"?" 当前声音将切换为轻柔短音。":" 当前振动将关闭，类型恢复为三连。"):"";
    if(!confirm("删除本机 "+c.name+"？已上传的 GitHub 备份和历史记录保留。"+fallback))return;
   }else if(!confirm("将 "+c.name+" 的原始"+(kind==="sound"?"短录音":"振动曲线")+"上传到私有 GitHub 数据仓库？"))return;
   materialPending=true;materialMessage(action==="upload"?"正在上传…":"正在删除…");renderMaterials();
   bridge().sleepMaterialAction(kind,c.id,action);
  }
  function renderMaterials(){
   for(const [kind,items,id] of [["sound",soundMaterials,"sleepMaterialSoundList"],["vibration",vibMaterials,"sleepMaterialVibList"]]){
    const root=$(id);root.replaceChildren();
    if(!items.length){root.textContent=kind==="sound"?"尚无自录提示音":"尚无自定义振动";continue;}
    const pool=$(kind==="sound"?"sleepFeedbackSoundPool":"sleepFeedbackVibrationPool"),main=$(kind==="sound"?"sleepFeedbackSound":"sleepFeedbackVibrationPattern");
    for(const c of items){
     const row=document.createElement("div");row.className="sleep-material-row";
     const info=document.createElement("div"),name=document.createElement("strong"),meta=document.createElement("small");name.textContent=c.name;meta.textContent=(Number(c.duration_ms)/1000).toFixed(2)+"s"+(main.value===c.id?" · 当前选中":"");info.append(name,meta);row.append(info);
     if(kind==="vibration"&&Array.isArray(c.samples)){const wave=document.createElement("div");wave.className="sleep-pad-wave small";for(const value of c.samples){const bar=document.createElement("i");bar.style.height=value+"%";wave.append(bar);}info.append(wave);}
     const actions=document.createElement("div");actions.className="sleep-material-actions";
     const o=[...pool.options].find(o=>o.value===c.id);
     for(const [action,label] of [["preview","试听"],["select","设为反馈"],["pool",o?.selected?"✓ 候选池":"＋候选池"]]){
      const button=document.createElement("button");button.type="button";button.className="secondary mini";button.textContent=label;button.disabled=action!=="preview"&&!!o?.disabled;button.onclick=()=>useMaterial(kind,c,action);actions.append(button);
     }
     for(const [action,label] of [["upload","上传 GitHub"],["delete","删除"]]){
      const button=document.createElement("button");button.type="button";button.className="secondary mini";button.textContent=label;button.disabled=materialPending||(action==="delete"&&(feedbackActive||previewPending));button.onclick=()=>manageMaterial(kind,c,action);actions.append(button);
     }
     row.append(actions);root.append(row);
    }
   }
   $("sleepCueRecord").disabled=micActive||feedbackActive;
   if(micActive&&!feedbackActive)materialMessage("麦克风正在采集；停止监听或录音后可录制自己的声音");
  }
  $("sleepMaterialRefresh").onclick=()=>bridge()?.sleepFeedbackStatus?.();
  $("sleepCueRecord").onclick=()=>{if(!micActive&&!feedbackActive)bridge()?.sleepCueImport?.(true);};
  $("sleepCueImport").onclick=()=>{if(feedbackActive)materialMessage("先关闭自动反馈再导入");else bridge()?.sleepCueImport?.(false);};
  const pad=$("sleepVibrationPad"),padCursor=$("sleepPadCursor");
  let padArmed=false,padActive=false,padPointer=null,padLevel=0,padStart=0,padTimer=0,padSamples=[],padSaving=false,padSaved=false,padLastMotor=0;
  function drawPad(){
   $("sleepPadTime").textContent=(padSamples.length*.05).toFixed(2)+" / 2.00s";
   $("sleepPadLevel").textContent=padLevel+"%";
   $("sleepPadRecord").textContent=padActive?"■ 结束录制":padArmed?"取消准备":"准备录制";
   $("sleepPadSave").disabled=padArmed||padActive||padSaving||padSaved||padSamples.length<2||!padSamples.some(v=>v>0);
   const root=$("sleepPadWave");root.replaceChildren();
   for(let i=0;i<40;i++){const bar=document.createElement("i");bar.style.height=(padSamples[i]||0)+"%";if(i<padSamples.length)bar.className="sampled";root.append(bar);}
  }
  function padMotor(value){bridge()?.sleepVibrationTouch?.(value);}
  function samplePad(now){
   if(!padActive)return;
   const target=Math.min(40,Math.floor((now-padStart)/50));
   while(padSamples.length<target)padSamples.push(padLevel);
  }
  function stopPad(){
   if(!padArmed&&!padActive)return;
   if(padActive)samplePad(performance.now());
   clearInterval(padTimer);padTimer=0;padArmed=padActive=false;padPointer=null;padLevel=0;padCursor.hidden=true;padMotor(0);
   $("sleepPadStatus").textContent=padSamples.some(v=>v>0)?"录制完成 · 保存后可试听":"未录到有效振动";
   drawPad();
  }
  function updatePad(evt){
   if(evt.pointerId!==padPointer)return;
   samplePad(performance.now());
   const rect=pad.getBoundingClientRect(),y=Math.max(0,Math.min(1,(evt.clientY-rect.top)/Math.max(1,rect.height)));
   padLevel=Math.round(5+95*y);padCursor.hidden=false;padCursor.style.top=(y*100)+"%";padCursor.textContent=padLevel+"%";
   const now=performance.now();if(now-padLastMotor>=90){padMotor(padLevel);padLastMotor=now;}drawPad();
  }
  pad.onpointerdown=evt=>{
   if(!padArmed&&!padActive)return;
   if(padPointer!==null)return;
   if(feedbackActive||previewPending){stopPad();$("sleepPadStatus").textContent="请先关闭反馈及试听";return;}
   evt.preventDefault();padPointer=evt.pointerId;try{pad.setPointerCapture(evt.pointerId);}catch(_){}
   if(padArmed){padArmed=false;padActive=true;padStart=performance.now();padLastMotor=-Infinity;$("sleepPadStatus").textContent="录制中 · 松手保留间隔";
    padTimer=setInterval(()=>{const now=performance.now();samplePad(now);if(padSamples.length>=40){stopPad();return;}if(padLevel&&now-padLastMotor>=90){padMotor(padLevel);padLastMotor=now;}drawPad();},50);}
   padLastMotor=-Infinity;updatePad(evt);
  };
  pad.onpointermove=evt=>{if(evt.pointerId===padPointer){evt.preventDefault();updatePad(evt);}};
  function releasePad(evt){if(evt.pointerId!==padPointer)return;samplePad(performance.now());padPointer=null;padLevel=0;padCursor.hidden=true;padMotor(0);drawPad();}
  pad.onpointerup=releasePad;pad.onpointercancel=releasePad;pad.onlostpointercapture=releasePad;
  $("sleepPadRecord").onclick=()=>{
   if(padActive||padArmed){stopPad();return;}
   if(feedbackActive||previewPending||padSaving){$("sleepPadStatus").textContent="请先关闭自动反馈和试听";return;}
   if(!bridge()?.sleepVibrationSave||!bridge()?.sleepVibrationTouch){$("sleepPadStatus").textContent="请安装含自定义振动功能的新版 APK";return;}
   if(vibrationAvailable===false){$("sleepPadStatus").textContent="未检测到振动马达";return;}
   padSamples=[];padSaved=false;padArmed=true;$("sleepPadStatus").textContent="已准备 · 触摸板开始计时";drawPad();
  };
  $("sleepPadClear").onclick=()=>{if(padSaving)return;stopPad();padSamples=[];padSaved=false;$("sleepPadStatus").textContent="已清空 · 可重新录制";drawPad();};
  $("sleepPadSave").onclick=()=>{
   if(padSaving||padSaved||padSamples.length<2||!padSamples.some(v=>v>0))return;
   if(feedbackActive){$("sleepPadStatus").textContent="先关闭自动反馈再保存";return;}
   padSaving=true;drawPad();$("sleepPadStatus").textContent="正在保存…";
   bridge()?.sleepVibrationSave?.(JSON.stringify({name:$("sleepPadName").value,samples:padSamples}));
   setTimeout(()=>{if(padSaving){padSaving=false;drawPad();$("sleepPadStatus").textContent="保存未确认，请刷新素材库";}},10000);
  };
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stopPad();});
  window.addEventListener("blur",stopPad);
  drawPad();
  $("sleepExcludeSound").onclick=()=>bridge()?.sleepExperimentExclude?.("sound",$("sleepFeedbackSound").value);
  $("sleepExcludeRhythm").onclick=()=>bridge()?.sleepExperimentExclude?.("rhythm",$("sleepFeedbackSoundRhythm").value);
  $("sleepExcludeVibration").onclick=()=>bridge()?.sleepExperimentExclude?.("vibration",$("sleepFeedbackVibrationPattern").value);
  $("sleepExperimentApply").onclick=()=>bridge()?.sleepExperimentReview?.($("sleepExperimentReview").value);
  $("sleepExperimentRestore").onclick=()=>{const k=$("sleepExperimentRestoreKey").value;if(k)bridge()?.sleepExperimentRestore?.(k);};
  $("sleepExperimentExport").onclick=()=>bridge()?.sleepExperimentExport?.();
  window.bodyTraceReceiveFeedback=function(evt){
   if(!evt?.type)return;
   if(evt.type==="sleep_feedback_status"){
    applyCaptureNotice(evt);
    renderRecorderStatus();
    // Recorder broadcasts arrive directly, ahead of any queued history or sync work.
    if(typeof evt.active_id==="string"&&(!!evt.recording!==recording||evt.active_id!==activeNightId)){
     applyNightStatus(evt);
     render();
     bridge()?.sleepStatus?.();
    }
    status(evt);
   }else if(evt.type==="sleep_feedback_self_report"){
    clearTimeout(selfTimer);selfPending=false;
    if(evt.ok){renderSelfReport(evt.state);if(Number(evt.state?.next_gain)>0){nextDirectGain=Number(evt.state.next_gain);nextDirectRepeats=1;directLocked=true;directCanExtend=false;renderPlan();}$("sleepSelfStatus").textContent="✓ 已记录 "+clock(Date.now())+(evt.state?.next_gain?" · 下次 "+evt.state.next_gain+"%":"")+" · 可以锁屏继续睡";bridge()?.sleepFeedbackStatus?.();}
    else {renderSelfReport(selfState);$("sleepSelfStatus").textContent=evt.message||"保存失败";bridge()?.sleepFeedbackStatus?.();}
   }else if(evt.type==="sleep_feedback_material_action"){
    materialPending=false;materialMessage(evt.message||(evt.ok?"操作成功":"操作失败"));toast(evt.message||(evt.ok?"操作成功":"操作失败"),!evt.ok);renderMaterials();
   }else if(evt.type==="sleep_feedback_material_saved"){
    if(evt.kind==="vibration"){padSaving=false;padSaved=true;drawPad();$("sleepPadStatus").textContent="✓ 已保存 · 在下方试听或加入候选池";}
    else materialMessage("✓ 自录声音已保存 · 在下方试听或设为反馈");
    renderMaterials();bridge()?.sleepFeedbackStatus?.();
   }else if(evt.type==="sleep_feedback_clip_recording"){
    $("sleepCueRecord").textContent=evt.active?"■ 停止录音":"● 录制我的声音";$("sleepFeedbackInfo").textContent=evt.message||"";materialMessage(evt.message||"");
   }else if(evt.type==="sleep_feedback_mic"){
    if(!micActive){micActive=true;bridge()?.sleepFeedbackStatus?.();}
    micSecond(evt);
   }else if(evt.type==="sleep_feedback_score"){
    const row=micHistory.find(r=>Number(r.second)===Number(evt.second));
    if(row){row.score=Number(evt.context_snore??evt.score);row.muted=!!evt.muted;row.confirmed=Number(evt.confirmed_pulses)||0;}
    $("sleepFeedbackScore").textContent=Number(evt.context_snore??evt.score).toFixed(3);
    paintTriggerCount(evt);
    if(selfState.trial_id&&!selfState.gain_adjustable&&selfState.trial_id!==reportExpiryRequested&&Date.now()-Number(selfState.cue?.started_ms||selfState.cue?.time_ms)>120000){reportExpiryRequested=selfState.trial_id;bridge()?.sleepFeedbackStatus?.();}
    $("sleepLiveAnalyzed").textContent=evt.inferred_windows+"s";
    $("sleepInferenceStatus").textContent="AI 正常 · 丢弃 "+evt.dropped_windows+" 窗"+(evt.muted?" · 抑制":"");
    micGraph();
   }else if(evt.type==="sleep_feedback_output"){
    outputWave=Array.isArray(evt.wave)?evt.wave.map(Number):[];
    outputDuration=Math.max(120,Number(evt.duration_ms)||300);
    outputStarted=performance.now();
    const sound=evt.sound===true||(evt.sound===undefined&&outputWave.some(v=>v!==0));
    if(!sound)outputWave=[];
    $("sleepSpeakerNow").textContent=sound?(evt.reason||"提示音")+" · 正在播放":"本次无声音输出";
    if(evt.vibration){$("sleepVibrationNow").textContent="系统已启动振动 · "+outputDuration+"ms 内";$("sleepVibrationTrack").classList.add("running");}
    animateOutput();
   }else if(evt.type==="sleep_feedback_session_exported"){
    toast(evt.message||"反馈日志已复制");
   }else if(evt.type==="sleep_feedback_preview"){
    previewBusy(false);
    if(consoleTab==="materials")materialMessage(evt.message||"试听结束");
    $("sleepFeedbackInfo").textContent=evt.message||(evt.ok?"测试完成":"测试失败");
    if(evt.channel==="vibration"||evt.channel==="mixed")$("sleepVibrationNow").textContent=evt.ok?"请求已执行 · 请确认体感":"振动请求失败";
   }else if(evt.type==="sleep_feedback_error"||
      (evt.type==="error"&&/麦克风|鼾声|反馈/.test(evt.message||""))){
    if(startTimer&&/麦克风|录音/.test(evt.message||"")){finishStart(evt.message);render();}
    $("sleepFeedbackInfo").textContent=evt.message||"反馈操作失败";
    if(consoleTab==="materials"){materialMessage(evt.message||"素材操作失败");if(padSaving){padSaving=false;drawPad();$("sleepPadStatus").textContent=evt.message||"保存失败";}}
    bridge()?.sleepFeedbackStatus?.();
   }
  };
  const prior=window.bodyTraceReceive;
  window.bodyTraceReceive=function(evt){
   if(evt?.type==="sleep_flip_status")renderFlipStatus(evt);
   else if(evt?.type?.startsWith("sleep_feedback_"))window.bodyTraceReceiveFeedback(evt);
   else if(typeof prior==="function")prior(evt);
  };
  labels();renderVibrationPattern();setConsoleTab("night");renderSelfReport({});
 })();
})();
