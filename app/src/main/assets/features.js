/* BodyTrace offline features: editable nutrition, workout trends, regional body map.
 * Only derived chart state is recalculated. Raw JSON is never replaced here.
 */
(function() {
"use strict";
const FIXED_HEIGHT_CM = 173.5;
const mealLabels = {breakfast:"早餐",lunch:"午餐",dinner:"晚餐",snack:"加餐",other:"其他"};
const foodPresets = {
  rice:{name:"熟白米饭",kcal:116,protein:2.6,carbs:25.9,fat:0.3},
  egg:{name:"鸡蛋",kcal:145,protein:12.6,carbs:1.1,fat:10.5},
  soy:{name:"无糖豆浆",kcal:32,protein:3,carbs:1.8,fat:1.2},
  chicken:{name:"熟鸡胸肉",kcal:165,protein:31,carbs:0,fat:3.6},
  soup:{name:"肉骨茶/排骨汤",kcal:null}
};
const regions = ["胸","肩","背","腿"];
const regionCodes = {胸:"chest",肩:"shoulders",背:"back",腿:"legs",手臂:"arms",核心:"core"};
const exRegion = {
  chest_press:"胸",smith_bench:"胸",pec_deck:"胸",incline_chest_press:"胸",
  horizontal_bench:"胸",assisted_dip:"胸",
  lateral_raise:"肩",reverse_fly:"肩",shoulder_press:"肩",
  row:"背",assisted_pullup:"背",vertical_traction:"背",
  leg_press:"腿",adductor:"腿",abductor:"腿",leg_extension:"腿",
  prone_leg_curl:"腿",hip_thrust:"腿"
};
let selectedRegion = "髋内收肌群";
const round1 = v => Math.round(v*10)/10;
const validNum = x => x !== "" && x !== null && x !== undefined && Number.isFinite(Number(x));
const safeNum = x => Number(x);
function foodEnergy(item) {
  if (validNum(item.grams) && validNum(item.kcal_per_100g)) {
    return safeNum(item.grams)*safeNum(item.kcal_per_100g)/100;
  }
  if (validNum(item.kcal_total)) return safeNum(item.kcal_total);
  return null;
}
function foodMacro(item, key) {
  if (!validNum(item.grams) || !validNum(item[key+"_per_100g"])) return null;
  return safeNum(item.grams)*safeNum(item[key+"_per_100g"])/100;
}
function energyEntries() {
  return state.nutrition.filter(item => item && item.date && foodEnergy(item)!==null);
}
function foodDailySummary(date) {
  const rows = energyEntries().filter(r => r.date===date);
  let sum=0,protein=0,carbs=0,fat=0,pc=0,cc=0,fc=0;
  for (const row of rows) {
    sum += foodEnergy(row);
    const p=foodMacro(row,"protein"),c=foodMacro(row,"carbs"),f=foodMacro(row,"fat");
    if(p!==null){protein+=p;pc++}if(c!==null){carbs+=c;cc++}if(f!==null){fat+=f;fc++}
  }
  return {rows,total:sum,protein:pc?round1(protein):null,carbs:cc?round1(carbs):null,
    fat:fc?round1(fat):null,partialMacros:pc<rows.length||cc<rows.length||fc<rows.length};
}
// Subjective four-flag DAILY CHECK-IN. One immutable snapshot per save,
// latest created_at wins for that date, including after offline/GitHub merge.
// Deliberately separate from measured food calories/macros and meal entries.
const intakeKeys=["intake_creatine","intake_protein_powder","intake_carbs","intake_sugar_oil"];
const intakeLabels=["肌酸","蛋白粉","碳水","劣质糖油"];
const intakeInputs=["intakeCreatine","intakeProtein","intakeCarbs","intakeSugarOil"];
let intakeDraftDirty=false,intakeLoadedDate="";
function isIntakeCheckin(row){
 return row && row.entry_kind==="daily_checkin" &&
  /^\d{4}-\d{2}-\d{2}$/.test(row.date||"");
}
function latestIntakeByDate(rows){
 const found=new Map();
 for(const [index,row] of rows.entries()){
  if(!isIntakeCheckin(row))continue;
  const created=String(row.created_at||"");
  const previous=found.get(row.date);
  if(!previous || created>previous.created ||
    (created===previous.created&&index>previous.index)){
   found.set(row.date,{row,created,index});
  }
 }
 return new Map([...found.entries()].map(([date,rec])=>[date,rec.row]));
}
function renderIntakeCalendar(byDate){
 const root=$("intakeCalendar"),months=$("intakeMonths");
 root.replaceChildren();months.replaceChildren();
 const selected=$("intakeDate").value||today;
 const dateEnd=selected>today?selected:today;
 const monday=plus(dateEnd,-((parse(dateEnd).getUTCDay()+6)%7));
 const start=plus(monday,-51*7);
 let lastMonth="";
 for(let week=0;week<52;week++){
  const first=plus(start,week*7),month=first.slice(0,7);
  if(month!==lastMonth){
   const title=document.createElement("span");title.className="intake-month";
   title.style.left=(week*23)+"px";title.textContent=Number(first.slice(5,7))+"月";
   months.append(title);lastMonth=month;
  }
  for(let dayOffset=0;dayOffset<7;dayOffset++){
   const date=plus(first,dayOffset),row=byDate.get(date);
   const button=document.createElement("button");button.type="button";
   button.className="intake-cell"+(date===selected?" selected":"")+
    (date>today?" future":"");
   if(row)button.dataset.saved="true";
   const checked=intakeKeys.map(k=>row?.[k]===true);
   button.title=date+" · "+(row?
    (checked.some(Boolean)?intakeLabels.filter((_,i)=>checked[i]).join("、"):"已保存：未勾选任何项"):
    "尚未记录");
   button.setAttribute("aria-label",button.title);
   for(let k=0;k<4;k++){
    const square=document.createElement("span");
    square.className="intake-quadrant"+(checked[k]?" active":"");
    square.dataset.kind=intakeKeys[k];square.setAttribute("aria-hidden","true");
    button.append(square);
   }
   button.onclick=()=>{
    $("intakeDate").value=date;
    renderIntakeCheckin(true);
   };
   root.append(button);
  }
 }
}
function renderIntakeCheckin(force=false){
 const date=$("intakeDate").value||today;
 const byDate=latestIntakeByDate(state.nutrition);
 if(intakeDraftDirty&&!force&&intakeLoadedDate===date){
  renderIntakeCalendar(byDate);return;
 }
 intakeDraftDirty=false;intakeLoadedDate=date;
 const saved=byDate.get(date);
 for(let i=0;i<4;i++)$(intakeInputs[i]).checked=saved?.[intakeKeys[i]]===true;
 $("intakeCheckStatus").textContent=saved?
  "已保存："+(intakeKeys.map((k,i)=>saved[k]===true?intakeLabels[i]:null)
   .filter(Boolean).join("、")||"未勾选任何项"):
  "该日期尚无体感摄入记录";
 renderIntakeCalendar(byDate);
}
$("intakeDate").value=today;
$("intakeDate").addEventListener("change",()=>renderIntakeCheckin(true));
$("intakeToday").onclick=()=>{
 dateManuallyChosen.delete("intakeDate");
 $("intakeDate").value=today;renderIntakeCheckin(true);
 $("intakeCalendarScroll").scrollLeft=$("intakeCalendarScroll").scrollWidth;
};
for(const id of intakeInputs){
 $(id).addEventListener("change",()=>{
  intakeDraftDirty=true;
  $("intakeCheckStatus").textContent="勾选已变更，点击保存后写入当天 JSON";
 });
}
// The calendar spans 52 weeks; show the recent weeks on first tab opening.
document.querySelector('.tabs button[data-page="body"]')?.addEventListener("click",()=>{
 requestAnimationFrame(()=>{
  const scroll=$("intakeCalendarScroll");
  if(scroll&&!scroll.dataset.opened){
   scroll.scrollLeft=Math.max(0,scroll.scrollWidth-scroll.clientWidth);
   scroll.dataset.opened="true";
  }
 });
});
$("saveIntakeCheck").onclick=()=>{
 const date=$("intakeDate").value;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date||"")||date>plus(today,1)){
  toast("请选择有效的摄入日期（北京时间）",true);return;
 }
 if(!window.BodyTraceNative||typeof BodyTraceNative.saveNutrition!=="function"){
  toast("请安装支持饮食保存的 App 版本",true);return;
 }
 const event={date,entry_kind:"daily_checkin"};
 for(let i=0;i<4;i++)event[intakeKeys[i]]=$(intakeInputs[i]).checked;
 BodyTraceNative.saveNutrition(JSON.stringify(event));
 $("intakeCheckStatus").textContent="正在保存本机 JSON，连接后会同步 GitHub…";
 $("saveIntakeCheck").disabled=true;
 setTimeout(()=>$("saveIntakeCheck").disabled=false,1000);
};
function nutritionRender() {
  const date=$("foodDate").value||today;
  const daily=foodDailySummary(date);
  $("foodDateLabel").textContent=date+" · 饮食";
  $("foodDayTotals").textContent=daily.rows.length
    ? round1(daily.total)+" kcal（已录入项） · 蛋白质"+(daily.protein===null?"未知":daily.protein+"g")+
      " · 碳水"+(daily.carbs===null?"未知":daily.carbs+"g")+" · 脂肪"+
      (daily.fat===null?"未知":daily.fat+"g")+
      (daily.partialMacros?" · 部分营养素未填写":"")
    : "没有记录；不代表这一天没有摄入热量";
  $("foodRecordCount").textContent=daily.rows.length+"条";
  const list=$("foodList");list.replaceChildren();
  if(!daily.rows.length) {
    const empty=document.createElement("p");empty.className="empty";empty.textContent="尚无该日饮食条目";list.append(empty);
  } else for(const row of daily.rows) {
    const card=document.createElement("div");card.className="food-card";
    const left=document.createElement("div");const food=document.createElement("strong");
    food.textContent=row.food||"未命名食物";const note=document.createElement("small");
    note.textContent=(mealLabels[row.meal]||"饮食")+" · "+
      (validNum(row.grams)?row.grams+"g":"重量未知")+
      (validNum(row.kcal_per_100g)?" · "+row.kcal_per_100g+"kcal/100g":"");
    left.append(food,note);const k=document.createElement("span");k.className="kcal";
    k.textContent=round1(foodEnergy(row))+" kcal";card.append(left,k);list.append(card);
  }
  const chart=$("nutritionBars");chart.replaceChildren();
  const days=Array.from({length:14},(_,i)=>plus(date,-(13-i)));
  const values=days.map(d=>({date:d,info:foodDailySummary(d)}));
  const max=Math.max(1,...values.map(v=>v.info.total));
  const bar=document.createElement("div");bar.className="nutrition-bar";
  for(const v of values) {
    const day=document.createElement("div");day.className="day";
    const pole=document.createElement("div");pole.className="bar";
    pole.style.height=Math.max(2,Math.round((v.info.total/max)*65))+"px";
    pole.title=v.date+" 已记录 "+round1(v.info.total)+" kcal";
    const lbl=document.createElement("small");lbl.textContent=v.date.slice(8);
    day.append(pole,lbl);bar.append(day);
  }
  chart.append(bar);
  const note=document.createElement("p");note.className="sub";
  note.textContent="最近14天已记录热量；未录入的日期显示0高度，不代表实际没吃东西。";
  chart.append(note);
}
function choosePreset() {
  const p=foodPresets[$("foodPreset").value];
  if(!p)return;
  $("foodName").value=p.name;
  $("foodKcal").value=p.kcal===null?"":String(p.kcal);
  for(const [field,key] of [["foodProtein","protein"],["foodCarbs","carbs"],["foodFat","fat"]]) {
    $(field).value=p[key]===undefined?"":String(p[key]);
  }
  updateFoodPreview();
}
function updateFoodPreview() {
  const g=$("foodGrams").value,k=$("foodKcal").value;
  const valid=g!==""&&k!==""&&Number(g)>0&&Number.isFinite(Number(k));
  $("foodPreviewKcal").textContent=valid?round1(Number(g)*Number(k)/100)+" kcal":"— kcal";
  const parts=[];
  for(const [id,label] of [["foodProtein","蛋白质"],["foodCarbs","碳水"],["foodFat","脂肪"]]) {
    if($(id).value!=="")parts.push(label+" "+round1(Number($(id).value)*Number(g||0)/100)+"g");
  }
  $("foodPreviewMacros").textContent=parts.length?parts.join(" · "):"营养素未知可留空；不会按0g记录";
}
$("foodDate").value=today;
$("foodMeal").value="lunch";
$("foodPreset").onchange=choosePreset;
$("foodDate").onchange=nutritionRender;
for(const id of ["foodGrams","foodKcal","foodProtein","foodCarbs","foodFat"]) {
  $(id).addEventListener("input",updateFoodPreview);
}
$("saveNutrition").onclick=()=>{
  const date=$("foodDate").value,food=$("foodName").value.trim();
  const gramsText=$("foodGrams").value,kcalText=$("foodKcal").value;
  if(!date||!food||!gramsText||!kcalText) {
    toast("请填写日期、食物名称、重量以及每100g热量；未知的营养素可以留空",true);return;
  }
  const grams=Number(gramsText),kcal=Number(kcalText);
  if(!Number.isFinite(grams)||grams<=0||grams>5000||
      !Number.isFinite(kcal)||kcal<0||kcal>1200){
    toast("请检查重量和热量数值",true);return;
  }
  const event={date,meal:$("foodMeal").value,food,grams,kcal_per_100g:kcal};
  for(const [id,key] of [["foodProtein","protein_per_100g"],["foodCarbs","carbs_per_100g"],["foodFat","fat_per_100g"]]){
    if($(id).value!==""){
      const val=Number($(id).value);
      if(!Number.isFinite(val)||val<0||val>100){toast("营养素每100g数值须介于0和100",true);return}
      event[key]=val;
    }
  }
  if(!window.BodyTraceNative||typeof BodyTraceNative.saveNutrition!=="function"){
    toast("当前 App 版本没有饮食保存接口，请更新 APK",true);return;
  }
  BodyTraceNative.saveNutrition(JSON.stringify(event));
  $("saveNutrition").disabled=true;
  setTimeout(()=>$("saveNutrition").disabled=false,900);
};

function categoryForRow(row) {
  return primaryRegionForRow(row);
}
function regionalCounts() {
  const counts=Object.fromEntries(regions.map(r=>[r,0]));
  const end=today,start=plus(end,-27);
  for(const r of state.rows) {
    const key=categoryForRow(r);
    if(!isFailedAttempt(r) && r.session_date>=start && r.session_date<=end){
      if(Object.hasOwn(counts,key))counts[key]++;
    }
  }
  return counts;
}
// Four comparable trend cards: charted metric is workout-set count, never total kg.
const dashboardRegions=["胸","肩","背","腿"];
const dashboardNames={胸:"CHEST",肩:"SHOULDERS",背:"BACK",腿:"LEGS"};
const dashboardColors=regionThemeColors;
const dashboardClasses={胸:"region-chest",肩:"region-shoulder",背:"region-back",腿:"region-leg"};
function computeRegionDashboard(rows,anchorDate=today){
 const first=plus(anchorDate,-55),prevEnd=plus(anchorDate,-28),currentStart=plus(anchorDate,-27);
 const stats=dashboardRegions.map(region=>({
  region,weeks:Array(8).fill(0),total28:0,previous28:0,latest:null,frequency:new Map()
 }));
 const byRegion=new Map(stats.map(item=>[item.region,item]));
 const activeDays=new Set();
 let currentTotal=0;
 for(const [index,row] of rows.entries()){
  if(isFailedAttempt(row))continue;
  const date=row.session_date,card=byRegion.get(categoryForRow(row));
  if(!card||!(/^\d{4}-\d{2}-\d{2}$/.test(date||""))||date<first||date>anchorDate)continue;
  // Relative 7-day blocks, oldest to newest; includes the current date.
  const diffDays=Math.round((parse(date)-parse(first))/86400000);
  const week=Math.floor(diffDays/7);
  if(week>=0&&week<8)card.weeks[week]++;
  if(date<=prevEnd){card.previous28++;continue}
  if(date<currentStart)continue;
  card.total28++;currentTotal++;activeDays.add(date);
  const name=exerciseLabels[row.exercise_id]||row.exercise||row.exercise_id||"未知动作";
  card.frequency.set(name,(card.frequency.get(name)||0)+1);
  const created=String(row.created_at||"");
  if(!card.latest||date>card.latest.date||
   date===card.latest.date&&(created>card.latest.created||
    created===card.latest.created&&index>card.latest.index)){
   card.latest={date,created,index,name};
  }
 }
 for(const card of stats){
  card.last7=card.weeks[7];
  card.topAction=[...card.frequency].sort((a,b)=>b[1]-a[1])[0]?.[0]||"尚无训练";
 }
 return {cards:stats,total28:currentTotal,activeDays:activeDays.size};
}
// Shared-date, shared-value multi-exercise e1RM chart. One series is one
// exercise plus one load basis, never a sum of muscle strengths or machines.
const trendColorShades={
 胸:["#FF9C95","#E77776","#FFC0B0","#D96772","#FFA5AC","#CF8589"],
 肩:["#F9D07C","#E7AD51","#FFE5A2","#CF994B","#F2BD68","#DEC789"],
 背:["#83C7FF","#50A7E9","#B0DEFF","#6B94DC","#6FBBD6","#9BA9F0"],
 腿:["#C7A6FF","#A78CE2","#E0C4FF","#9270D0","#D9A0E5","#B59ACD","#AE80EF","#E1B5D6"]
};
let trendSelectedPeriod="30",trendStart="",trendEnd="",trendAssistBase=null;
let trendFocusKey=null,trendFocusSet=null;
// Curve highlight and card order are separate: only an explicit main-plot selection promotes a card.
let trendPinnedExerciseId=null;
let trendLegendExpanded=false;
try{trendLegendExpanded=localStorage.getItem("bodytrace.trendLegendExpanded")==="true";}catch(_){}
// All exercises use the SAME y-axis in the SAME plot, without per-region lanes.
const trendDashStyles=["","10 6","3 6","15 5 3 5","2 3","11 4 2 4"];
const trendMarkerStyles=["circle","square","diamond","triangle","cross","hexagon"];
// Editable per-exercise training milestones, stored on this device.
// They are NOT normative adult percentiles. No third-party strength-standard
// tables or unlicensed proprietary benchmarks are embedded in the APK.
const strengthGoalStorageKey="bodytrace.strengthGoals.v1";
const strengthGoalStore=(()=>{
 try{
  const native=window.BodyTraceNative;
  const raw=typeof native?.loadStrengthGoals==="function"?
   native.loadStrengthGoals():localStorage.getItem(strengthGoalStorageKey);
  const saved=JSON.parse(raw||"{}");
  return saved&&typeof saved==="object"&&!Array.isArray(saved)?saved:{};
 }catch(_){return {};}
})();
function strengthGoalBasis(row){
 if(row.exercise_id==="assisted_pullup"||row.exercise_id==="assisted_dip")return "assisted";
 if(row.load_basis==="per_side")return "per_side";
 if(row.load_basis==="bodyweight")return "bodyweight";
 return "machine";
}
const strengthGoalKey=(id,basis)=>id+"|"+basis;
function saveStrengthGoals(){
 try{
  const json=JSON.stringify(strengthGoalStore);
  const native=window.BodyTraceNative;
  if(typeof native?.saveStrengthGoals==="function"){
   if(native.saveStrengthGoals(json)!==true)
    toast("参考设置暂未保存到本机，请检查日志",true);
  }else localStorage.setItem(strengthGoalStorageKey,json);
 }catch(_){/* Still editable in-memory if storage is not available. */}
}
function strengthGoalFor(exerciseId,basis="machine"){
 const key=strengthGoalKey(exerciseId,basis);
 const existing=strengthGoalStore[key];
 if(existing){
  const kg=Number(existing.kg),reps=Number(existing.reps);
  return {kg:Number.isFinite(kg)&&kg>0&&kg<=1000?kg:null,
   reps:Number.isInteger(reps)&&reps>=1&&reps<=15?reps:8,
   hidden:existing.hidden===true,origin:existing.origin||"manual"};
 }
 // A deliberate personal milestone from the user's hip-thrust discussion:
 // 60 kg x 8 is an editable *working-set* target, NOT a normal-adult statistic.
 if(exerciseId==="hip_thrust"){
  const goal={kg:60,reps:8,hidden:false,origin:"personal"};
  strengthGoalStore[key]=goal;saveStrengthGoals();return goal;
 }
 // Pulley assistance is not comparable between machine models.
 if(basis==="assisted"||basis==="bodyweight"){
  const goal={kg:null,reps:8,hidden:true,origin:"device"};
  strengthGoalStore[key]=goal;saveStrengthGoals();return goal;
 }
 // Seed each other exercise with a personal NEXT-stage target, 10% beyond
 // its own best valid 1-15-rep e1RM. Freeze the seed on the device; it will
 // not drift upward as new workouts arrive, and users can always edit it.
 const candidates=state.rows.filter(row=>(row.exercise_id||row.exercise)===exerciseId&&
  strengthGoalBasis(row)===basis&&!isFailedAttempt(row)&&
  validNum(row.reps)&&Number(row.reps)>=1&&Number(row.reps)<=15&&
  validNum(row.load_kg)&&Number(row.load_kg)>0).map(row=>
   Number(row.load_kg)*(1+Number(row.reps)/30));
 if(!candidates.length)return {kg:null,reps:8,hidden:true,origin:"none"};
 const best=Math.max(...candidates);
 const kg=Math.ceil(best*1.1/(1+8/30)/2.5)*2.5;
 const goal={kg:Math.max(2.5,kg),reps:8,hidden:false,origin:"generated"};
 strengthGoalStore[key]=goal;saveStrengthGoals();return goal;
}
function strengthGoalEstimate(goal,basis,bodyWeight=null){
 if(!goal||!Number.isFinite(goal.kg)||goal.kg<=0)return null;
 if(basis==="assisted"){
  if(!Number.isFinite(bodyWeight)||bodyWeight<=0)return null;
  const resistance=Math.max(0,bodyWeight-goal.kg);
  return resistance>0?resistance*(1+goal.reps/30):null;
 }
 if(basis==="bodyweight")return null;
 return goal.kg*(1+goal.reps/30);
}
function trendRelativeIndex(value,reference,assisted,exerciseId="",goalEstimate=null){
 if(assisted){
  const anchor=Number.isFinite(goalEstimate)?goalEstimate:reference;
  return 100+100*(value-anchor)/Math.max(20,Math.abs(anchor));
 }
 // With a personal milestone, index 100 is its e1RM. Power > 1 compresses
 // the novice range without suppressing later small improvements.
 if(Number.isFinite(goalEstimate)&&goalEstimate>0)
  return 100*Math.pow(Math.max(0,value)/goalEstimate,1.35);
 // Uncalibrated load curves retain their own historical series.
 const denominator=Math.max(10,reference*.6);
 return 100+100*(value-reference)/denominator;
}
function trendRecordedRange(series){
 const dates=series.flatMap(s=>s.points.map(p=>p.date)).sort();
 return {first:dates[0]||"",last:dates[dates.length-1]||""};
}
const trendMillis=x=>Date.parse(x+"T12:00:00Z");
const validTrendDate=x=>/^\d{4}-\d{2}-\d{2}$/.test(x||"")&&
 Number.isFinite(trendMillis(x))&&new Date(trendMillis(x)).toISOString().slice(0,10)===x;
function latestTrendWeight(){
 const valid=state.measurements.map((row,index)=>({row,index}))
  .filter(({row})=>validTrendDate(row.reported_date)&&
   row.reported_date<=today&&validNum(row.weight_kg)&&Number(row.weight_kg)>0)
  .sort((a,b)=>a.row.reported_date.localeCompare(b.row.reported_date)||a.index-b.index);
 return valid.length?Number(valid[valid.length-1].row.weight_kg):null;
}
function trendRange(){
 const end=validTrendDate(trendEnd)?trendEnd:today;
 const from=validTrendDate(trendStart)?trendStart:plus(end,-29);
 return {from,end,valid:trendMillis(from)<=trendMillis(end)};
}
function trendInitialDates(period){
 const known=state.rows.map(r=>r.session_date).filter(validTrendDate).sort();
 const end=today;
 return {from:period==="all"?(known[0]||plus(end,-29)):
  plus(end,-(Number(period)||90)+1),end};
}
function trendSetKey(row,index){
 return row.session_date+"|"+(row.id?"id:"+row.id:"slot:"+index+":"+row.load_kg+":"+row.assistance_kg+":"+row.reps);
}
function trendDateX(day,first,last,left,right){
 const span=trendMillis(last)-trendMillis(first);
 return span>0?left+(trendMillis(day)-trendMillis(first))/span*(right-left):(left+right)/2;
}
// Preserve the elapsed-day scale within active periods; compress only long gaps.
const TREND_GAP_THRESHOLD=21,TREND_GAP_DISPLAY_DAYS=7,TREND_DAY_MS=86400000;
function createTrendCalendarAxis(dates,left,right){
 const days=[...new Set(dates.filter(validTrendDate))].sort();
 const first=days[0],last=days.at(-1),gaps=[];
 const elapsed=day=>(trendMillis(day)-trendMillis(first))/TREND_DAY_MS;
 let removed=0;
 for(let i=1;i<days.length;i++){
  const start=elapsed(days[i-1]),end=elapsed(days[i]),duration=end-start;
  if(duration<=TREND_GAP_THRESHOLD)continue;
  gaps.push({from:days[i-1],to:days[i],start,end,duration,blankDays:duration-1,
   displayStart:start-removed,displayEnd:start-removed+TREND_GAP_DISPLAY_DAYS});
  removed+=duration-TREND_GAP_DISPLAY_DAYS;
 }
 const span=elapsed(last)-removed;
 const offset=day=>{
  const actual=elapsed(day);let reduction=0;
  for(const gap of gaps){
   if(actual<=gap.start)break;
   reduction+=Math.min(actual-gap.start,gap.duration)*(1-TREND_GAP_DISPLAY_DAYS/gap.duration);
   if(actual<gap.end)break;
  }
  return actual-reduction;
 };
 const x=day=>!gaps.length?trendDateX(day,first,last,left,right):
  left+offset(day)/span*(right-left);
 // A tick in a compressed gap snaps to a real boundary, never a fictitious even date.
 const dayAt=display=>{
  let expansion=0;
  for(const gap of gaps){
   if(display<=gap.displayStart)break;
   if(display<gap.displayEnd)
    return display-gap.displayStart<=gap.displayEnd-display?gap.from:gap.to;
   expansion+=gap.duration-TREND_GAP_DISPLAY_DAYS;
  }
  return plus(first,Math.round(display+expansion));
 };
 return {first,last,x,gaps,span,dayAt,
  crossesFold:(from,to)=>gaps.some(g=>from<=g.from&&to>=g.to)};
}
function splitTrendSegments(items,date,axis){
 const segments=[];
 for(const item of items){
  const previous=segments.at(-1);
  if(!previous||axis.crossesFold(date(previous.at(-1)),date(item)))segments.push([item]);
  else previous.push(item);
 }
 return segments;
}
function trendFoldSummary(axis){
 return axis.gaps.length?" · 折叠 "+axis.gaps.length+" 段空白期（共 "+
  axis.gaps.reduce((sum,g)=>sum+g.blankDays,0)+" 天，无图中记录）":"";
}
function drawTrendFolds(svg,el,axis,{top,bottom,fontSize}){
 svg.setAttribute("data-fold-count",axis.gaps.length);
 for(const gap of axis.gaps){
  const left=axis.x(gap.from),right=axis.x(gap.to),mid=(left+right)/2;
  const mark=el("g",{class:"trend-axis-fold","data-from":gap.from,"data-to":gap.to,
   "data-days":gap.blankDays,"pointer-events":"none"});
  const title=el("title");title.textContent=gap.from+" 至 "+gap.to+"：中间 "+gap.blankDays+" 天无图中记录，时间已压缩";
  mark.append(title);
  const width=Math.min(right-left,12*fontSize);
  mark.append(el("rect",{x:mid-width/2,y:top,width,height:bottom-top,
   fill:"#aecabb",opacity:".045"}));
  for(const dx of [-.28,.28])mark.append(el("line",{x1:mid+dx*fontSize-fontSize*.21,
   y1:bottom+fontSize*.35,x2:mid+dx*fontSize+fontSize*.21,y2:bottom-fontSize*.35,
   stroke:"#d9be84","stroke-width":1.6}));
  const caption=gap.blankDays+"天";
  if(right-left>=fontSize*(caption.length*.7+1)){
   const label=el("text",{x:mid,y:bottom-fontSize*.8,fill:"#d9be84",
    "font-size":fontSize,"text-anchor":"middle"});
   label.textContent=caption;mark.append(label);
  }
  svg.append(mark);
 }
}
// Ticks, points, lines and event markers all share the same segmented calendar axis.
function drawTrendDateTicks(svg,el,{first,last,x,axis,top,bottom,labelY,fontSize,fill}){
 const dateSpan=Math.round((trendMillis(last)-trendMillis(first))/86400000);
 const intervals=Math.min(4,dateSpan);
 const crossYear=first.slice(0,4)!==last.slice(0,4);
 let ticks=Array.from({length:intervals+1},(_,i)=>intervals?plus(first,Math.round(dateSpan*i/intervals)):first);
 if(axis?.gaps.length){
  const minSpacing=fontSize*(crossYear?6.3:3.6);
  const candidates=[...new Set([first,...Array.from({length:3},(_,i)=>axis.dayAt(axis.span*(i+1)/4)),last])].sort();
  ticks=[first];
  for(const day of candidates.slice(1,-1)){
   if(x(day)-x(ticks.at(-1))>=minSpacing&&x(last)-x(day)>=minSpacing)ticks.push(day);
  }
  ticks.push(last);
 }
 for(let i=0;i<ticks.length;i++){
  const day=ticks[i],px=x(day);
  svg.append(el("line",{class:"trend-date-grid","data-date":day,
   x1:px,y1:top,x2:px,y2:bottom,stroke:"#304d44",
   "stroke-width":1,"stroke-dasharray":"2 9","pointer-events":"none"}));
  const label=el("text",{class:"trend-date-tick","data-date":day,x:px,y:labelY,
   "text-anchor":ticks.length===1?"middle":i===0?"start":i===ticks.length-1?"end":"middle",
   fill,"font-size":fontSize});
  label.textContent=crossYear?day:day.slice(5);
  svg.append(label);
 }
}
function trendData(rows,from,end){
 const groups=new Map(),ignored={failed:0,missing:0,highReps:0,other:0};
 for(const [index,row] of rows.entries()){
  const day=row.session_date,region=categoryForRow(row);
  if(!validTrendDate(day)||day<from||day>end)continue;
  if(!dashboardRegions.includes(region)){ignored.other++;continue}
  if(isFailedAttempt(row)){ignored.failed++;continue}
  const reps=Number(row.reps);
  if(!validNum(row.reps)||!Number.isInteger(reps)||reps<1||reps>15){
   ignored.highReps++;continue;
  }
  const assisted=row.exercise_id==="assisted_pullup"||
   row.exercise_id==="assisted_dip";
  const basis=assisted?"assisted":row.load_basis==="per_side"?"per_side":
   row.load_basis==="bodyweight"?"bodyweight":"machine";
  // A raw 'bodyweight' field is typically EXTRA kg, not the total weight.
  // Exclude it from the shared estimate unless its meaning is known.
  if(basis==="bodyweight"){ignored.missing++;continue}
  const raw=assisted?row.assistance_kg:row.load_kg;
  const load=Number(raw);
  if(!validNum(raw)||!Number.isFinite(load)||load<0||(!assisted&&load===0)){
   ignored.missing++;continue;
  }
  const estimate=assisted?-load:load*(1+reps/30);
  if(!Number.isFinite(estimate)){ignored.missing++;continue}
  const id=row.exercise_id||row.exercise;
  if(!id){ignored.missing++;continue}
  const key=id+"|"+basis;
  if(!groups.has(key)){
   const target=targetForExercise(id);
   groups.set(key,{key,id,region,muscle:target||"",name:exerciseLabels[id]||
    row.exercise||id,basis,assisted,days:new Map()});
  }
  const group=groups.get(key),prev=group.days.get(day);
  if(!prev||estimate>prev.value)group.days.set(day,{
   date:day,value:estimate,load,reps,setKey:trendSetKey(row,index),
   note:row.note||"",unit:basis==="per_side"?"每侧":"标称"
  });
 }
 const series=[...groups.values()].map(group=>({...group,
  points:[...group.days.values()].sort((a,b)=>a.date.localeCompare(b.date))
 })).sort((a,b)=>dashboardRegions.indexOf(a.region)-dashboardRegions.indexOf(b.region)||
   a.muscle.localeCompare(b.muscle,"zh-CN")||a.name.localeCompare(b.name,"zh-CN")||
   a.key.localeCompare(b.key));
 const counts={胸:0,肩:0,背:0,腿:0};
 for(const group of series){
  const index=counts[group.region]++;
  const palette=trendColorShades[group.region];
  group.color=palette[index%palette.length];
  group.dash=trendDashStyles[index%trendDashStyles.length];
  group.marker=trendMarkerStyles[index%trendMarkerStyles.length];
  group.styleIndex=index;
 }
 return {series,ignored};
}
function trendLegendColumns(series){
 // The columns are fixed; sort each one by its most recent recorded workout.
 const latest=group=>group.points[group.points.length-1]?.date||"";
 return dashboardRegions.map(region=>series.filter(group=>group.region===region)
  .sort((a,b)=>latest(b).localeCompare(latest(a))||
   a.name.localeCompare(b.name,"zh-CN")||a.key.localeCompare(b.key)));
}
// Both plots place days and markers on an elapsed-calendar-time axis.
// Always use the host graph's coordinates. Never add a day or change its range.
function drawGymChanges(svg,el,{first,last,x,top,bottom,left,right,scale=1}){
 const dates=state.gymChanges.filter(day=>first<day&&day<=last);
 if(!dates.length)return;
 const color="#ffda91",half=54*scale;
 const info=dates.join("、")+" 换健身房，前后器械不同";
 svg.setAttribute("aria-label",svg.getAttribute("aria-label")+"；"+info);
 let labelEnd=left;
 for(const day of dates){
  const px=x(day);
  const line=el("line",{class:"gym-change-line","data-date":day,
   x1:px,x2:px,y1:top,y2:bottom,stroke:color,"stroke-width":1.5*scale,
   "stroke-dasharray":4*scale+" "+4*scale,"pointer-events":"none"});
  svg.append(line);
  // Use the empty band above the grid; avoid clipping or overlapping nearby labels.
  const center=Math.max(left+half,Math.min(px,right-half));
  if(center-half<labelEnd)continue;
  const label=el("text",{class:"gym-change-label",x:center,y:top-6*scale,
   "text-anchor":"middle",fill:color,"font-size":14*scale,"font-weight":"600"});
  label.textContent=day.slice(5)+" 换健身房";
  const title=el("title");title.textContent=info;label.append(title);
  svg.append(label);
  labelEnd=center+half;
 }
}
function renderRegionDashboard(){
 const dashboard=$("trainingOverview"),root=$("regionTrendGrid");
 const legendHost=$("trendLegendArea");
 dashboard.replaceChildren();root.replaceChildren();legendHost.replaceChildren();
 trendAssistBase=latestTrendWeight();
 const summary=computeRegionDashboard(state.rows);
 const main=document.createElement("div");main.className="training-overview-main";
 const label=document.createElement("span");label.textContent="近28天";
 const number=document.createElement("strong");number.textContent=summary.total28+"组";
 main.append(number,label);
 const aside=document.createElement("div");aside.className="training-overview-stat";
 const active=document.createElement("strong");active.textContent=summary.activeDays;
 const activeLabel=document.createElement("span");activeLabel.textContent="活跃天数";
 aside.append(active,activeLabel);
 const family=document.createElement("div");family.className="trend-region-pulse";
 for(const card of summary.cards){
  const metric=document.createElement("span");metric.className="trend-region-pulse-item";
  metric.style.setProperty("--pulse-color",regionThemeColors[card.region]);
  metric.textContent=card.region+" "+card.total28;
  metric.title="最近28天 "+card.region+" "+card.total28+"组";
  family.append(metric);
 }
 dashboard.append(main,aside,family);
 const caption=$("trendPeriodCaption");
 caption.textContent=(trendSelectedPeriod==="custom"?"自定义":
  trendSelectedPeriod==="30"?"近30天":
  trendSelectedPeriod==="90"?"近90天":
  trendSelectedPeriod==="365"?"近1年":"全部历史")+" · 全部动作";
 for(const button of document.querySelectorAll("#sharedTrendPanel .trend-period")){
  button.classList.toggle("active",button.dataset.period===trendSelectedPeriod);
  button.setAttribute("aria-pressed",String(button.dataset.period===trendSelectedPeriod));
 }
 const {from,end,valid}=trendRange();
 if(!valid){root.textContent="起始日期不能晚于结束日期";trendFocusKey=null;trendFocusSet=null;trendPinnedExerciseId=null;syncFocusedStrengthCard();return}
 const dataset=trendData(state.rows,from,end);
 const all=dataset.series;
 const focusedForCaption=all.find(group=>group.key===trendFocusKey);
 if(focusedForCaption)caption.textContent=caption.textContent.replace("全部动作",
  focusedForCaption.name);
 const actionCount=document.createElement("span");actionCount.className="trend-overview-curves";
 actionCount.textContent=all.length+" 条曲线";
 aside.append(actionCount);
 const weightJump=document.createElement("button");weightJump.type="button";
 weightJump.className="trend-weight-jump";
 weightJump.textContent=trendAssistBase===null?"体重 未记录 ↗":"体重 "+round1(trendAssistBase)+" kg ↗";
 weightJump.title="读取「身体」最新体重；点击查看或更新身体指标";
 weightJump.setAttribute("aria-label","当前体重 "+(trendAssistBase===null?"未记录":round1(trendAssistBase)+" 千克")+"，查看身体指标");
 weightJump.onclick=()=>window.BodyTraceEditBodyMetric?.("weight_kg");
 aside.append(weightJump);
 // A reference is established from the first recorded session for THIS
 // exercise, regardless of the currently selected viewing window.
 const history=trendData(state.rows,"1900-01-01",end).series;
 const reference=new Map(history.map(group=>[group.key,group.points[0]?.value??0]));
 if(trendFocusKey&&!all.some(group=>group.key===trendFocusKey)){
  trendFocusKey=null;trendFocusSet=null;
 }
 if(trendPinnedExerciseId&&!all.some(group=>group.id===trendPinnedExerciseId))trendPinnedExerciseId=null;
 const ns="http://www.w3.org/2000/svg";
 const el=(tag,attrs={})=>{
  const node=document.createElementNS(ns,tag);
  for(const [key,val] of Object.entries(attrs))node.setAttribute(key,String(val));
  return node;
 };
 const svgMarker=(kind,cx,cy,color,size=6)=>{
  let node;
  if(kind==="square"){
   node=el("rect",{x:cx-size,y:cy-size,width:size*2,height:size*2,rx:1.4});
  }else if(kind==="diamond"){
   node=el("polygon",{points:[cx,cy-size*1.25,cx+size*1.1,cy,
    cx,cy+size*1.25,cx-size*1.1,cy].join(",")});
  }else if(kind==="triangle"){
   node=el("polygon",{points:[cx,cy-size*1.35,cx+size*1.25,cy+size,
    cx-size*1.25,cy+size].join(",")});
  }else if(kind==="cross"){
   node=el("path",{d:"M "+(cx-size)+" "+cy+" L "+(cx+size)+" "+cy+
    " M "+cx+" "+(cy-size)+" L "+cx+" "+(cy+size),fill:"none",
    stroke:color,"stroke-width":"3.8","stroke-linecap":"round"});
  }else if(kind==="hexagon"){
   node=el("polygon",{points:Array.from({length:6},(_,i)=>{
    const a=(i/3)*Math.PI;
    return (cx+Math.cos(a)*size)+","+(cy+Math.sin(a)*size);
   }).join(" ")});
  }else node=el("circle",{cx,cy,r:size});
  if(kind!=="cross"){
   node.setAttribute("fill",color);
   node.setAttribute("stroke","#14241e");
   node.setAttribute("stroke-width","1.5");
  }
  node.setAttribute("class","combined-trend-marker");
  node.setAttribute("pointer-events","none");
  node.setAttribute("data-marker",kind);
  return node;
 };
 const recorded=trendRecordedRange(all);
 const status=document.createElement("div");status.className="combined-trend-status";
 status.textContent=from+" — "+end+" · "+all.length+" 条动作曲线"+
  (recorded.last?" · 最新记录 "+recorded.last:" · 当前没有有效记录");
 root.append(status);
 if(!all.length){
  const empty=document.createElement("p");empty.className="note";
  empty.textContent="所选日期内没有可用的力量表现记录，可尝试「全部」查看历史。";
  root.append(empty);syncFocusedStrengthCard();return;
 }
 const section=document.createElement("div");section.className="combined-trend-scroll";
 // SVG aspect ratio gives the full plot roughly one phone-screen width of height.
 // There is a single shared y-domain, never a fixed region-per-row lane.
 const W=800,H=560,plotTop=40,plotBottom=486;
 const svg=el("svg",{viewBox:"0 0 "+W+" "+H,role:"img",
  "aria-label":"所有胸肩背腿动作共用完整高度与一个表现指数纵轴的折线图"});
 svg.append(el("rect",{x:0,y:0,width:W,height:H,
  fill:"transparent","pointer-events":"all"}));
 const clip=el("clipPath",{id:"trend-shared-plot-clip"});
 clip.append(el("rect",{x:70,y:plotTop,width:718,
  height:plotBottom-plotTop}));
 const defs=el("defs");defs.append(clip);svg.append(defs);
 // Only recorded dates set chart extents. No left-only blank 90-day viewport.
 const axis=createTrendCalendarAxis(all.flatMap(s=>s.points.map(p=>p.date)),73,775);
 const x=axis.x;
 status.textContent+=trendFoldSummary(axis);
 const curveValues=all.map(group=>{
  const base=reference.get(group.key)??group.points[0].value;
  const goal=strengthGoalFor(group.id,group.basis);
  const milestone=group.assisted?(goal?.kg>0?-goal.kg:null):strengthGoalEstimate(goal,group.basis,trendAssistBase);
  return {group,base,points:group.points.map(point=>({
   point,index:trendRelativeIndex(point.value,base,group.assisted,group.id,milestone)
  }))};
 });
 // The shared y axis is based on every curve, even when one is selected.
 // Selection changes styling only; no jump, zoom, or partial closeup.
 const samples=curveValues.flatMap(v=>v.points.map(p=>p.index));
 const minIndex=Math.min(...samples,100),maxIndex=Math.max(...samples,100);
 const delta=Math.max(12,maxIndex-minIndex);
 const midpoint=(maxIndex+minIndex)/2;
 const low=midpoint-delta*.64,high=midpoint+delta*.64;
 const y=value=>plotBottom-(value-low)/(high-low)*(plotBottom-plotTop);
 svg.setAttribute("data-ymin",low.toFixed(3));
 svg.setAttribute("data-ymax",high.toFixed(3));
 svg.setAttribute("data-axis-mode","all");
 for(let i=0;i<=5;i++){
  const value=low+(high-low)*i/5,py=y(value);
  svg.append(el("line",{x1:70,y1:py,x2:788,y2:py,
   stroke:"#3a554c","stroke-width":1,opacity:".8"}));
  const label=el("text",{x:63,y:py+5,
   "text-anchor":"end",fill:"#a9c8b8","font-size":15});
  label.textContent=round1(value);svg.append(label);
 }
 const title=el("text",{x:15,y:22,fill:"#a9c8b8","font-size":16});
 title.textContent="表现指数";svg.append(title);
 const baseline=y(100);
 if(baseline>=plotTop&&baseline<=plotBottom){
  svg.append(el("line",{x1:70,y1:baseline,x2:788,y2:baseline,
   stroke:"#b1c7bd","stroke-width":1.4,opacity:".68",
   "stroke-dasharray":"5 6"}));
 }
 drawTrendFolds(svg,el,axis,{top:plotTop,bottom:plotBottom,fontSize:17});
 drawTrendDateTicks(svg,el,{...recorded,x,axis,top:plotTop,bottom:plotBottom,
  labelY:530,fontSize:17,fill:"#aecabb"});
 drawGymChanges(svg,el,{...recorded,x,top:plotTop,bottom:plotBottom,
  left:100,right:792,scale:2});
 const details=document.createElement("div");details.className="combined-trend-selection";
 details.setAttribute("role","status");
 const curves=curveValues.map(v=>({
  group:v.group,base:v.base,
  pts:v.points.map(p=>({x:x(p.point.date),y:y(p.index),
   point:p.point,index:p.index}))
 }));
 const showPoint=(curve,pt)=>{
  const {group,base}=curve,point=pt.point;
  const difference=point.value-base;
  const change=difference>0.05?"较起点提高":difference<-.05?"较起点下降":"与起点接近";
  details.textContent=group.name+" · "+point.date+" · "+
   round1(point.load)+" kg"+(group.assisted?"辅助":"")+
   " × "+point.reps+"次 · 指数 "+round1(pt.index)+" · "+
   (group.assisted?"趋势值 ":"估算 1RM ")+round1(point.value)+" kg"+
   "（"+change+" "+round1(Math.abs(difference))+" kg）";
 };
 const setFocus=(key,pt)=>{
  const alreadyPinned=key&&trendPinnedExerciseId===key.split("|")[0];
  trendFocusKey=trendFocusKey===key&&!pt&&alreadyPinned?null:key;
  trendFocusSet=trendFocusKey&&pt?.setKey?{key:trendFocusKey,setKey:pt.setKey}:null;
  trendPinnedExerciseId=trendFocusKey?trendFocusKey.split("|")[0]:null;
  renderRegionDashboard();
 };
 const selection=trendFocusKey?all.find(s=>s.key===trendFocusKey):null;
 const focusCurve=curves.find(c=>c.group.key===trendFocusKey);
 const focusPoint=focusCurve&&trendFocusSet?.key===trendFocusKey?
  focusCurve.pts.find(pt=>pt.point.setKey===trendFocusSet.setKey):null;
 if(focusPoint)showPoint(focusCurve,focusPoint);
 else if(selection){
  const latest=selection.points[selection.points.length-1];
  const old=reference.get(selection.key)??latest.value;
  const delta=latest.value-old;
  details.textContent="已选 "+selection.name+" · 最近 "+latest.date+" · "+
   (delta>0.05?"进步":delta<-.05?"下降":"基本持平")+" "+
   round1(Math.abs(delta))+" kg（相对历史首条记录）";
 }else details.textContent="";
 for(const curve of curves){
  const {group,pts}=curve;
  const focused=trendFocusKey===group.key;
  const dimmed=!!trendFocusKey&&!focused;
  for(const segment of splitTrendSegments(pts,p=>p.point.date,axis)){
  const line=el("polyline",{
   class:"combined-trend-line"+(focused?" selected":"")+(dimmed?" muted":""),
   "data-key":group.key,"data-region":group.region,
   points:segment.map(p=>p.x+","+p.y).join(" "),
   fill:"none",stroke:group.color,
   "stroke-width":focused?5.2:3.1,
   "stroke-linejoin":"round","stroke-linecap":"round",
   opacity:dimmed?".16":"1",
   "clip-path":"url(#trend-shared-plot-clip)"});
  if(group.dash)line.setAttribute("stroke-dasharray",group.dash);
  line.setAttribute("pointer-events","none");
  svg.append(line);
  }
  for(const pt of pts){
   const marker=svgMarker(group.marker,pt.x,pt.y,group.color,focused?8:6);
   if(pt===focusPoint){
    marker.classList.add("combined-trend-selected-point");
    marker.setAttribute("stroke","#ffffff");marker.setAttribute("stroke-width","3");
   }
   if(dimmed)marker.setAttribute("opacity",".16");
   marker.setAttribute("clip-path","url(#trend-shared-plot-clip)");
   svg.append(marker);
   // Accessible named points; pointer activation is handled on SVG itself
   // so that overlapping touch targets never steal clicks.
   const hit=el("circle",{class:"combined-trend-point","data-date":pt.point.date,cx:pt.x,cy:pt.y,
    r:11,fill:"transparent","pointer-events":"none",tabindex:0,
    role:"button","aria-label":group.name+" "+pt.point.date+
    (group.assisted?" 趋势值 ":" 估算1RM ")+round1(pt.point.value)+"公斤"});
   hit.addEventListener("keydown",e=>{
    if(e.key==="Enter"||e.key===" "){e.preventDefault();setFocus(group.key,pt.point);}
   });
   svg.append(hit);
  }
 }
 // Select the NEAREST VISIBLE CURVE SEGMENT, rather than toggling/hiding lines.
 svg.addEventListener("click",e=>{
  const rect=svg.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  const px=(e.clientX-rect.left)/rect.width*W;
  const py=(e.clientY-rect.top)/rect.height*H;
  let chosen=null,best=Infinity;
  for(const curve of curves){
   for(let i=0;i<curve.pts.length;i++){
    const p=curve.pts[i];
    const dx=p.x-px,dy=p.y-py;
    const pointDistance=dx*dx+dy*dy;
    if(pointDistance<best){best=pointDistance;chosen={curve,pt:p};}
    if(i===0||axis.crossesFold(curve.pts[i-1].point.date,p.point.date))continue;
    const a=curve.pts[i-1],vx=p.x-a.x,vy=p.y-a.y;
    const t=Math.max(0,Math.min(1,
     ((px-a.x)*vx+(py-a.y)*vy)/Math.max(1e-8,vx*vx+vy*vy)));
    const cx=a.x+t*vx,cy=a.y+t*vy;
    const dist=(px-cx)**2+(py-cy)**2;
    if(dist<best){
     best=dist;
     chosen={curve,pt:t<.5?a:p};
    }
   }
  }
  if(chosen&&best<35*35)
   setFocus(chosen.curve.group.key,chosen.pt.point);
  else if(trendFocusKey||trendPinnedExerciseId)
   setFocus(null,null); // Empty plot = show all curves again.
 });
 section.append(svg);
 root.append(section);
 const columns=trendLegendColumns(all);
 const legend=document.createElement("div");legend.className="combined-trend-legend";
 legend.setAttribute("role","group");
 legend.setAttribute("aria-label","胸、肩、背、腿四列动作曲线图例");
 for(const region of dashboardRegions){
  const title=document.createElement("strong");
  title.className="combined-trend-legend-heading";
  title.textContent=region;
  title.style.color=regionThemeColors[region];
  legend.append(title);
 }
 // Row-major DOM order preserves four fixed region columns as a table.
 const maxRows=Math.max(...columns.map(items=>items.length));
 for(let row=0;row<maxRows;row++){
  for(const part of columns){
   const group=part[row];
   if(!group){
    const empty=document.createElement("span");
    empty.className="combined-trend-legend-empty";
    empty.setAttribute("aria-hidden","true");
    legend.append(empty);continue;
   }
   const button=document.createElement("button");
   button.type="button";button.className="combined-trend-legend-item";
   const chosen=trendFocusKey===group.key;
   button.classList.toggle("selected",chosen);
   button.classList.toggle("muted",!!trendFocusKey&&!chosen);
   button.setAttribute("aria-pressed",String(chosen));
   const fullName=group.name+(group.basis==="per_side"?"（每侧）":"");
   button.setAttribute("title",fullName);
   button.setAttribute("aria-label","查看 "+fullName+" 趋势，再次点击恢复全部");
   const name=document.createElement("span");
   name.className="combined-trend-legend-name";
   name.textContent=fullName;
   const key=el("svg",{viewBox:"0 0 72 16",width:68,height:16,
    "aria-hidden":"true",class:"combined-trend-legend-symbol"});
   const sample=el("line",{x1:3,y1:8,x2:69,y2:8,
    stroke:group.color,"stroke-width":3});
   if(group.dash)sample.setAttribute("stroke-dasharray",group.dash);
   key.append(sample,svgMarker(group.marker,36,8,group.color,4.2));
   button.append(name,key); // Name above its exact chart line and marker.
   button.onclick=()=>setFocus(group.key,null);
   legend.append(button);
  }
 }
 const legendPanel=document.createElement("details");
 legendPanel.className="trend-legend-expander";
 legendPanel.open=trendLegendExpanded;
 const summaryLine=document.createElement("summary");
 summaryLine.textContent="曲线名称与线型 · "+all.length+"项";
 legendPanel.append(summaryLine,legend);
 legendPanel.addEventListener("toggle",()=>{
  if(!legendHost.contains(legendPanel))return;
  trendLegendExpanded=legendPanel.open;
  try{localStorage.setItem("bodytrace.trendLegendExpanded",
   String(trendLegendExpanded));}catch(_){}
 });
 root.append(details);
 legendHost.append(legendPanel);
 const help=document.createElement("details");
 help.className="combined-trend-help";
 const heading=document.createElement("summary");
 heading.textContent="ⓘ 表现指数说明";
 const note=document.createElement("p");
 note.textContent="全部动作共用一个纵轴：已设个人目标的动作以目标为指数100，"+
  "使用非线性映射，让低重量起步阶段不过度放大，接近目标时仍能看见小幅进步。"+
  "没设目标的动作继续以首条有效记录为100。"+
  "总图点选曲线会高亮并将对应单动作图表置顶；详情选点只联动高亮、保持图表位置。总图点击空白恢复最近训练排序，纵轴不变。"+
  "这些是自定训练目标，不是普通成年人的平均力量或人口百分位；"+
  "器械刻度受滑轮倍率和不同型号影响，不适宜跨机器比较。"+
  "总图每天只连最佳组，动作详情显示每组。相邻记录日相隔超过21天时压缩为7天宽度，断开折线并标注空白天数；其他间隔仍按自然日比例。未训练日不补点；辅助引体和辅助双杠以负辅助量计算指数，辅助越少，指数越高，不依赖体重。";
 help.append(heading,note);legendHost.append(help);
 syncFocusedStrengthCard();
}
function updateTrendPreference(){
 const from=$("trendStartDate").value,to=$("trendEndDate").value;
 if(!validTrendDate(from)||!validTrendDate(to))return;
 trendStart=from;trendEnd=to;
 renderRegionDashboard();
}
for(const button of document.querySelectorAll("#sharedTrendPanel .trend-period")){
 button.onclick=()=>{
  trendSelectedPeriod=button.dataset.period;
  if(trendSelectedPeriod!=="custom"){
   const range=trendInitialDates(trendSelectedPeriod);
   trendStart=range.from;trendEnd=range.end;
   $("trendStartDate").value=trendStart;
   $("trendEndDate").value=trendEnd;
   $("trendAdvancedSettings").open=false;
  }else{
   $("trendAdvancedSettings").open=true;
  }
  updateTrendPreference();
 };
}
for(const name of ["trendStartDate","trendEndDate"])
 $(name).onchange=()=>{
  trendSelectedPeriod="custom";$("trendAdvancedSettings").open=true;
  updateTrendPreference();
 };
$("trendLegendShortcut").onclick=()=>{
 const panel=$("trendLegendArea").querySelector(".trend-legend-expander");
 if(!panel)return;
 panel.open=!panel.open;
 trendLegendExpanded=panel.open;
 try{localStorage.setItem("bodytrace.trendLegendExpanded",String(panel.open));}catch(_){}
 if(panel.open)window.BodyTraceJumpTo?.($("sharedTrendPanel").closest(".page").id.slice(5),()=>panel);
 };
({from:trendStart,end:trendEnd}=trendInitialDates("30"));
$("trendStartDate").value=trendStart;
$("trendEndDate").value=trendEnd;
function renderRegionSummary(){
  const node=$("regionSummary");node.replaceChildren();
  const counts=regionalCounts(),max=Math.max(1,...Object.values(counts));
  for(const key of regions){
    const row=document.createElement("div");row.className="zone-bar";row.dataset.region=key;
    const label=document.createElement("span");label.textContent=key;
    const track=document.createElement("div");track.className="track";
    const fill=document.createElement("div");fill.className="fill";
    fill.style.width=(counts[key]/max*100)+"%";fill.style.background=regionThemeColors[key]||"#91a9a8";track.append(fill);
    const amount=document.createElement("b");amount.textContent=counts[key]+"组";
    row.append(label,track,amount);node.append(row);
  }
}
// Exercise-to-primary-target classification. One set is assigned ONE target for
// visualization only; this is not measured EMG or precise activation of a muscle.
const muscleTargets={
 adductor:"髋内收肌群",abductor:"髋外展肌群",
 leg_extension:"股四头肌",leg_press:"股四头肌",leg_press_45:"股四头肌",
 single_leg_press:"股四头肌",prone_leg_curl:"腘绳肌群",seated_leg_curl:"腘绳肌群",
 hip_thrust:"臀大肌",
 lateral_raise:"三角肌中束",front_raise:"三角肌前束",
 rear_delt_fly:"三角肌后束",reverse_fly:"三角肌后束",
 shoulder_press:"三角肌前束",dumbbell_shoulder_press:"三角肌前束",
 overhead_press:"三角肌前束",face_pull:"三角肌后束",
 row:"上背肌群",assisted_pullup:"背阔肌",vertical_traction:"背阔肌",
 custom_shoulderpullpending:"背阔肌",custom_bodyweightpullup:"背阔肌",
 custom_hacksquat:"股四头肌",custom_bothwaysquat:"股四头肌",
 chest_press:"胸大肌",smith_bench:"胸大肌",pec_deck:"胸大肌",
 custom_pectoralmachine:"胸大肌",
 incline_chest_press:"胸大肌",horizontal_bench:"胸大肌",assisted_dip:"胸大肌",
 barbell_bench:"胸大肌",dumbbell_bench:"胸大肌",
 incline_dumbbell_bench:"胸大肌",decline_bench:"胸大肌"
};
const muscleLabels=[
 "胸大肌","三角肌前束","三角肌中束","三角肌后束",
 "背阔肌","上背肌群","肱二头肌","肱三头肌","腹部肌群",
 "髋外展肌群","髋内收肌群","臀大肌","股四头肌","腘绳肌群","小腿后群"
];
function targetForExercise(id){
 return muscleTargets[id]||null;
}
function muscleCounts(){
 const start=plus(today,-27),count=Object.fromEntries(muscleLabels.map(label=>[label,0]));
 for(const row of state.rows){
  const label=targetForExercise(row.exercise_id);
  if(label&&!isFailedAttempt(row)&&row.session_date>=start&&row.session_date<=today)count[label]++;
 }
 return count;
}
// Original, offline vector artwork. The highlighted shapes retain the existing
// primary-target taxonomy; finer anatomical contours are neutral decoration.
const musclePaths=(()=>{
 const pair=(label,d)=>[[label,d,""],[label,d,"translate(150 0) scale(-1 1)"]];
 return {
 front:[
  ...pair("三角肌前束","M49 43 Q58 43 59 47 Q53 55 46 65 Q41 62 42 55 Q44 47 49 43Z"),
  ...pair("三角肌中束","M45 44 Q36 47 31 58 Q31 65 36 71 L45 65 Q39 59 40 54 Q42 47 45 44Z"),
  ...pair("胸大肌","M60 47 Q68 50 73.5 48 L73.5 72 Q64 76 53 73 L46 67 Q52 55 60 47Z"),
  ...pair("肱二头肌","M35 72 Q42 67 44 71 Q43 81 38 91 Q32 98 28 95 Q27 87 30 80Z"),
  ...pair("腹部肌群","M65 76 L73.5 75 L73.5 87 Q68 89 64 86Z"),
  ...pair("腹部肌群","M64 90 Q69 92 73.5 90 L73.5 101 Q69 103 64 100Z"),
  ...pair("腹部肌群","M64 104 Q69 106 73.5 104 L73.5 116 Q71 124 66 122 Q64 113 64 104Z"),
  ...pair("腹部肌群","M51 80 Q58 82 61 90 L61 111 Q58 116 53 117 Q53 101 48 91Z"),
  ...pair("髋外展肌群","M52 119 Q57 117 61 121 L60 135 Q55 145 49 148 Q46 136 52 119Z"),
  ...pair("髋内收肌群","M63 132 Q68 136 73 139 L70 165 Q68 174 64 176 Q61 154 63 132Z"),
  ...pair("股四头肌","M49 150 Q56 146 59 138 Q62 153 59 168 Q57 181 52 187 Q47 176 49 150Z"),
  ...pair("股四头肌","M60 144 Q64 158 63 175 Q63 185 59 188 Q55 184 57 177 Q60 163 60 144Z"),
  ...pair("股四头肌","M67 169 Q69 179 65 187 Q63 191 60 189 Q63 181 67 169Z")
 ],
 back:[
  ...pair("三角肌后束","M48 43 Q38 44 33 54 Q30 63 35 70 Q42 69 48 62 Q56 52 58 48Z"),
  ...pair("三角肌中束","M32 56 Q30 63 32 70 L38 73 L34 65Z"),
  ...pair("上背肌群","M65 36 L73.5 43 L73.5 82 Q69 75 63 64 L54 49 Q60 46 65 36Z"),
  ...pair("上背肌群","M58 58 Q63 64 67 73 L63 83 Q54 79 47 70 Q52 66 58 58Z"),
  ...pair("背阔肌","M46 74 Q54 84 63 86 Q66 97 72 114 L63 109 Q54 103 52 93 Q48 82 46 74Z"),
  ...pair("肱三头肌","M36 73 Q42 69 45 67 Q45 80 40 91 Q35 98 31 95 Q29 88 36 73Z"),
  ...pair("肱三头肌","M29 77 Q26 86 24 94 L28 101 Q31 92 32 81Z"),
  ...pair("髋外展肌群","M53 119 Q62 117 67 120 L61 130 Q55 135 49 137 Q48 129 53 119Z"),
  ...pair("臀大肌","M50 139 Q62 136 69 125 L73.5 133 L73.5 146 Q66 157 56 150 Q50 148 50 139Z"),
  ...pair("腘绳肌群","M51 151 Q56 153 59 155 Q61 168 57 183 Q54 189 52 181 Q49 166 51 151Z"),
  ...pair("腘绳肌群","M61 157 Q65 157 70 151 L69 171 Q66 185 60 189 Q59 176 61 157Z"),
  ...pair("小腿后群","M53 194 Q59 191 60 199 Q60 216 55 223 Q50 215 51 205Z"),
  ...pair("小腿后群","M62 195 Q68 194 67 202 Q65 217 59 224 Q60 208 62 195Z")
 ]};
})();
const muscleSilhouette="M64 35 Q57 41 48 42 Q35 43 30 57 Q27 68 24 78 L18 99 Q15 107 12 116 L9 124 Q5 133 7 138 Q9 140 13 133 L12 142 Q13 145 15 142 L19 134 L18 145 Q20 148 22 144 L25 133 Q28 137 30 134 L28 124 Q36 111 42 93 L47 78 Q53 91 53 105 L48 127 Q45 140 46 155 L48 180 L51 191 Q47 203 49 215 L53 231 L50 235 Q43 240 44 244 Q49 247 63 244 Q68 242 65 235 L66 221 Q70 209 71 193 L73 157 L75 147 L77 157 L79 193 Q80 209 84 221 L85 235 Q82 242 87 244 Q101 247 106 244 Q107 240 100 235 L97 231 L101 215 Q103 203 99 191 L102 180 L104 155 Q105 140 102 127 L97 105 Q97 91 103 78 L108 93 Q114 111 122 124 L120 134 Q122 137 125 133 L128 144 Q130 148 132 145 L131 134 L135 142 Q137 145 138 142 L137 133 Q141 140 143 138 Q145 133 141 124 L138 116 Q135 107 132 99 L126 78 Q123 68 120 57 Q115 43 102 42 Q93 41 86 35 L85 29 L65 29Z";
const muscleHead="M61 14 Q61 5 70 3 Q84 1 89 11 L90 23 L87 33 L80 38 L70 38 L63 33 L60 23Z";
const muscleNeutral={
 front:[
  "M61 12 Q62 5 70 4 Q80 2 88 8 L90 16 Q86 14 84 10 Q73 15 64 12 L61 20Z",
  "M64 37 Q71 40 74 45 L65 47 L58 43Z",
  "M86 37 Q79 40 76 45 L85 47 L92 43Z",
  "M22 100 Q30 100 34 95 Q31 111 24 120 L18 117Z",
  "M128 100 Q120 100 116 95 Q119 111 126 120 L132 117Z",
  "M52 193 Q55 190 58 193 L59 206 Q58 221 55 229 L52 214Z",
  "M98 193 Q95 190 92 193 L91 206 Q92 221 95 229 L98 214Z",
  "M62 193 Q66 190 68 193 L66 214 L61 229 L60 209Z",
  "M88 193 Q84 190 82 193 L84 214 L89 229 L90 209Z"
 ],
 back:[
  "M61 17 Q59 7 66 4 Q76 0 85 5 Q90 9 89 19 L86 27 Q81 31 75 31 Q68 31 64 26Z",
  "M69 84 L73.5 87 L73.5 119 Q69 117 65 112 Q66 96 69 84Z",
  "M81 84 L76.5 87 L76.5 119 Q81 117 85 112 Q84 96 81 84Z",
  "M22 101 Q26 98 32 99 Q31 110 25 119 L18 117Z",
  "M128 101 Q124 98 118 99 Q119 110 125 119 L132 117Z",
  "M57 224 L62 223 L61 235 L56 234Z",
  "M93 224 L88 223 L89 235 L94 234Z"
 ]
};
function muscleMacroRegion(label){
 if(label==="胸大肌")return "胸";
 if(label.startsWith("三角肌"))return "肩";
 if(label==="背阔肌"||label==="上背肌群")return "背";
 if(["髋外展肌群","髋内收肌群","臀大肌","股四头肌","腘绳肌群","小腿后群"].includes(label))return "腿";
 return "";
}
// Blend into a neutral slate base instead of dimming the entire shape.
// Nonzero valid sets remain clearly visible even beside a much higher count.
const muscleIdle="#48525e";
function muscleShade(label,n,max=1){
 if(!n)return muscleIdle;
 const color=regionThemeColors[muscleMacroRegion(label)]||"#d8b78c";
 const alpha=.55+.45*Math.sqrt(Math.min(1,n/max));
 return "#"+[1,3,5].map(i=>Math.round(
  parseInt(muscleIdle.slice(i,i+2),16)*(1-alpha)+parseInt(color.slice(i,i+2),16)*alpha
 ).toString(16).padStart(2,"0")).join("");
}
function buildMuscleFigure(orientation,{labelFor,fillFor,isSelected,activeCount,onSelect}={}){
 const el=(tag,attrs={})=>{
  const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value));
  return node;
 };
 const svg=el("svg",{viewBox:"0 0 150 250",role:onSelect?"group":"img",
  "aria-label":(orientation==="front"?"正面":"背面")+"肌群示意",class:"anatomy-figure"});
 svg.append(el("path",{d:muscleSilhouette,fill:"#242a33",stroke:"#69717d","stroke-width":"1.1","stroke-linejoin":"round","aria-hidden":"true"}));
 svg.append(el("path",{d:muscleHead,fill:"#353d49",stroke:"#69717d","stroke-width":".8","aria-hidden":"true"}));
 for(const d of muscleNeutral[orientation]){
  svg.append(el("path",{d,fill:"#404956",stroke:"#262c34","stroke-width":".8","aria-hidden":"true"}));
 }
 for(const [label,d,transform] of musclePaths[orientation]){
  const selected=isSelected?.(label);
  const path=el("path",{d,transform,fill:fillFor?.(label)||muscleIdle,
   class:"anatomy-muscle"+(onSelect?" muscle-path":"")+(selected?" selected":""),
   "data-muscle":label,"data-active":String(!!activeCount?.(label))});
  if(onSelect){
   path.setAttribute("tabindex","0");
   path.setAttribute("role","button");
   path.setAttribute("aria-pressed",String(!!selected));
   path.setAttribute("aria-label",labelFor(label));
   const title=el("title");title.textContent=labelFor(label);path.append(title);
   path.addEventListener("click",()=>onSelect(label));
   path.addEventListener("keydown",e=>{
    if(e.key==="Enter"||e.key===" "){e.preventDefault();onSelect(label,true)}
   });
  }else path.setAttribute("aria-hidden","true");
  svg.append(path);
 }
 return svg;
}
function drawMuscleMap(){
 const root=$("bodyMuscleView"),legend=$("muscleLegend");
 root.replaceChildren();legend.replaceChildren();
 const counts=muscleCounts(),max=Math.max(1,...Object.values(counts));
 const select=(label,keyboard=false)=>{
  selectedRegion=label;drawMuscleMap();$("bodyMuscleDetail").open=true;
  if(keyboard)Array.from(root.querySelectorAll("[data-muscle]")).find(n=>n.dataset.muscle===label)?.focus();
 };
 const summary=$("muscleMapSummary");
 if(summary){
  const total=Object.values(counts).reduce((a,b)=>a+b,0);
  summary.textContent=total+" 组有效训练 · "+Object.values(counts).filter(n=>n>0).length+" 个主要肌群";
 }
 for(const orientation of ["front","back"]){
  const group=document.createElement("div");group.className="muscle-person";
  const title=document.createElement("small");title.textContent=orientation==="front"?"正面 · FRONT":"背面 · BACK";
  const svg=buildMuscleFigure(orientation,{
   fillFor:label=>muscleShade(label,counts[label],max),
   labelFor:label=>label+"：最近28天"+counts[label]+"组",
   isSelected:label=>selectedRegion===label,
   activeCount:label=>counts[label],
   onSelect:select
  });
  group.append(svg,title);root.append(group);
 }
 for(const label of muscleLabels){
  const chip=document.createElement("button");
  chip.type="button";chip.className="muscle-legend-btn"+(selectedRegion===label?" selected":"");
  const macro=muscleMacroRegion(label);
  chip.dataset.region=macro||"其他";
  chip.style.setProperty("--muscle-color",regionThemeColors[macro]||"#97b1bd");
  const name=document.createElement("span");name.textContent=label;
  const qty=document.createElement("strong");qty.textContent=counts[label];
  chip.append(name,qty);
  chip.addEventListener("click",()=>{selectedRegion=label;drawMuscleMap();$("bodyMuscleDetail").open=true});
  legend.append(chip);
 }
 const key=selectedRegion,n=counts[key]||0;
 const exercises=[...new Set(state.rows.filter(r=>targetForExercise(r.exercise_id)===key).map(r=>r.exercise))];
 $("muscleDetail").textContent=key+" · 最近28天 "+n+" 组。主要归类动作："+(exercises.join("、")||"暂无对应记录")+
  "。一个动作只计入一个主要目标，不表示其他协同肌不参与；未映射的自定义动作不会被猜测分配。";
}
function latestMetric(key) {
  const r=state.measurements.filter(m=>m.reported_date && validNum(m[key]))
    .sort((a,b)=>a.reported_date.localeCompare(b.reported_date)).at(-1);
  return r?Number(r[key]):null;
}
function renderProfile(){
 const list=$("profileStats");list.replaceChildren();
 const weight=latestMetric("weight_kg"),waist=latestMetric("waist_cm");
 const entries=[
  ["体重",weight===null?"—":round1(weight)+"kg"],
  ["BMI",weight===null?"—":round1(weight/(FIXED_HEIGHT_CM/100)**2)],
  ["腰高比",waist===null?"—":(waist/FIXED_HEIGHT_CM).toFixed(3)]
 ];
 for(const [label,value] of entries){
  const card=document.createElement(label==="体重"?"button":"div");
  card.className="profile-stat"+(label==="体重"?" profile-stat-link":"");
  if(label==="体重"){card.type="button";card.title="快速编辑体重";card.onclick=()=>window.BodyTraceEditBodyMetric?.("weight_kg");}
  const main=document.createElement("strong");main.textContent=value;
  const caption=document.createElement("small");caption.textContent=label+(label==="体重"?" ↗":"");
  card.append(main,caption);list.append(card);
 }
}
// Recent means latest workout date per exercise; within the same day, use
// source created_at if available, then stable input insertion order.
function orderedExerciseGroups(rows){
 const byId=new Map();
 rows.forEach((row,index)=>{
  const id=row.exercise_id;
  if(!id)return;
  if(!byId.has(id)){
   byId.set(id,{id,records:[],latestDate:"",lastIndex:-1,latestRow:null});
  }
  const group=byId.get(id);
  group.records.push({row,index});
  const date=/^\d{4}-\d{2}-\d{2}$/.test(row.session_date||"")?row.session_date:"";
  // Append position wins within a date: ChatGPT/GitHub entries may lack
  // created_at, and comparing "" to a native timestamp made new rows stale.
  // A position here is an ordering of saved records, NOT an inferred workout time.
  if(date>group.latestDate||(date===group.latestDate&&index>group.lastIndex)){
   group.latestDate=date;group.lastIndex=index;group.latestRow=row;
  }
 });
 return [...byId.values()].sort((a,b)=>
  b.latestDate.localeCompare(a.latestDate)||
  b.lastIndex-a.lastIndex||a.id.localeCompare(b.id));
}
function compactStrengthSet(row,exerciseId){
 const assisted=exerciseId==="assisted_pullup"||exerciseId==="assisted_dip";
 const raw=assisted?row.assistance_kg:row.load_kg;
 const prefix=assisted?"辅助 ":row.load_basis==="per_side"?"每侧 ":
  row.load_basis==="bodyweight"?"外加 ":"";
 const weight=validNum(raw)?prefix+(row.pulley_ratio===2&&validNum(row.nominal_load_kg)?Number(row.nominal_load_kg)+" kg ÷2 = ":"")+Number(raw)+" kg":"负重未录入";
 const rep=validNum(row.reps)?Number(row.reps)+" 次":"次数未录入";
 return weight+" × "+rep+(isFailedAttempt(row)?"（0次失败）":"");
}
function syncFocusedStrengthCard(){
 const list=$("strengthList");
 if(!list)return;
 const exerciseId=trendFocusKey?trendFocusKey.split("|")[0]:null;
 const cards=[...list.querySelectorAll(".strength-exercise-card")];
 for(const card of cards){
  const selected=!!exerciseId&&card.dataset.exerciseId===exerciseId;
  card.classList.toggle("selected-trend-exercise",selected);
  card.dataset.trendSelected=String(selected);
  if(selected&&trendFocusSet?.key===trendFocusKey)card.selectTrendSet?.(trendFocusSet.setKey);
 }
 // Only the main plot/legend pins an exercise to the first slot. Detail selection
 // can highlight a different curve without moving any card. Main-plot clear restores recent order.
 // Move existing DOM nodes, not regenerated charts: no navigation or scroll.
 const ordered=cards.slice().sort((a,b)=>{
  const aFocused=!!trendPinnedExerciseId&&a.dataset.exerciseId===trendPinnedExerciseId;
  const bFocused=!!trendPinnedExerciseId&&b.dataset.exerciseId===trendPinnedExerciseId;
  if(aFocused!==bFocused)return aFocused?-1:1;
  return Number(a.dataset.recentRank)-Number(b.dataset.recentRank);
 });
 ordered.forEach((card,index)=>{
  if(list.children[index]!==card)
   list.insertBefore(card,list.children[index]||null);
 });
}
function focusTrendFromStrengthCard(exerciseId,loadBasis=null,setKey=null,promote=false){
 if(!exerciseId)return false;
 const basis=exerciseId==="assisted_pullup"||exerciseId==="assisted_dip"?
  "assisted":loadBasis==="per_side"?"per_side":
  loadBasis==="bodyweight"?"bodyweight":"machine";
 const findMatches=()=>{const {from,end,valid}=trendRange();
  return valid?trendData(state.rows,from,end).series
   .filter(group=>group.id===exerciseId):[];};
 let matches=findMatches();
 if(!matches.some(group=>group.basis===basis)){
  // Prefer the SAME movement and load basis, including older observations.
  trendSelectedPeriod="all";
  ({from:trendStart,end:trendEnd}=trendInitialDates("all"));
  $("trendStartDate").value=trendStart;
  $("trendEndDate").value=trendEnd;
  matches=findMatches();
 }
 const matching=matches.filter(group=>group.basis===basis);
 if(!matching.length){
  toast("该动作或记录方式暂无可比较曲线，原始训练记录仍可编辑",true);
  return false;
 }
 matching.sort((a,b)=>(b.points.at(-1)?.date||"").localeCompare(
  a.points.at(-1)?.date||"")||b.points.length-a.points.length);
 trendFocusKey=matching[0].key;
 trendFocusSet=setKey&&matching[0].points.some(pt=>pt.setKey===setKey)?{key:trendFocusKey,setKey}:null;
 // A tap on a detail card may change the upper plot's legend/period height.
 // Preserve the chart's screen position rather than moving the selected card.
 const card=promote?null:[...($("strengthList")?.querySelectorAll(".strength-exercise-card")||[])]
  .find(item=>item.dataset.exerciseId===exerciseId);
 const anchor=card?.querySelector?.(".feature-chart svg")||card;
 const top=anchor?.getBoundingClientRect?.().top;
 if(promote)trendPinnedExerciseId=exerciseId;
 renderRegionDashboard();
 if(anchor&&Number.isFinite(top)){
  const delta=anchor.getBoundingClientRect().top-top;
  if(Math.abs(delta)>0.5)window.scrollBy(0,delta);
 }
 return true;
}
function renderStrength(){
 const root=$("strengthList");root.replaceChildren();
 const groups=orderedExerciseGroups(state.rows);
 if(!groups.length){
  const empty=document.createElement("p");
  empty.className="note";
  empty.textContent="还没有训练动作。录入或同步 GitHub 后，这里自动显示全部动作的趋势。";
  root.append(empty);return;
 }
 for(const [recentRank,group] of groups.entries()){
  const region=categoryForRow(group.records.at(-1).row)||"";
  const card=document.createElement("article");card.className="strength-exercise-card";
  card.dataset.region=region;
  card.style.setProperty("--region-accent",regionThemeColors[region]||"#8bb6ad");
  card.dataset.exerciseId=group.id;
  card.dataset.recentRank=String(recentRank);
  const heading=document.createElement("div");heading.className="strength-exercise-heading";
  const header=document.createElement("div");header.className="strength-exercise-info";
  const title=document.createElement("h3");
  title.textContent=(region?"【"+region+"】":"")+(exerciseLabels[group.id]||group.records.at(-1)?.row.exercise||group.id);
  const date=document.createElement("small");
  date.textContent="最近记录 "+(group.latestDate||"未知日期")+
   (group.latestRow?" · "+compactStrengthSet(group.latestRow,group.id):"");
  header.append(title,date);
  const count=document.createElement("span");count.className="tag";
  const finished=group.records.filter(x=>!isFailedAttempt(x.row)).length;
  const failed=group.records.length-finished;
  count.textContent=finished+"组"+(failed?" · "+failed+"次失败":"");
  heading.append(header,count);
  heading.classList.add("strength-focus-shortcut");
  heading.tabIndex=0;
  heading.setAttribute("role","button");
  heading.setAttribute("aria-label","在上方总图高亮 "+(exerciseLabels[group.id]||group.id));
  const focusCard=()=>focusTrendFromStrengthCard(group.id,group.latestRow?.load_basis);
  heading.addEventListener("keydown",event=>{
   if(event.key==="Enter"||event.key===" "){
    event.preventDefault();focusCard();
   }
  });
  card.addEventListener("click",event=>{
   if(event.target.closest("button,.strength-point-hit,.strength-benchmark"))return;
   focusCard();
  });
  const range=document.createElement("div");range.className="strength-exercise-range";
  const chart=document.createElement("div");chart.className="feature-chart";
  const disclaimer=document.createElement("p");disclaimer.className="note strength-exercise-note";
  const benchmark=document.createElement("div");
  benchmark.className="strength-benchmark";
  card.append(heading,range,benchmark,chart,disclaimer);
  root.append(card);
  renderStrengthPlot(group,chart,range,disclaimer,region,benchmark);
 }
 syncFocusedStrengthCard();
}
// Same machine, same recorded units and strictly later date; avoid fabricating
// intra-day ordering when a workout entry has no actual completion timestamp.
function findFailureMilestone(values,attempt){
 if(!isFailedAttempt(attempt))return null;
 const basis=v=>v.load_basis||"machine";
 const next=values.filter(v=>!isFailedAttempt(v)&&v.reps>=1&&
   v.load===attempt.load&&basis(v)===basis(attempt)&&
   v.session_date>attempt.session_date)
   .sort((a,b)=>a.session_date.localeCompare(b.session_date))[0];
 if(!next)return null;
 return {date:next.session_date,days:Math.round(
  (Date.parse(next.session_date+"T12:00:00Z")-
   Date.parse(attempt.session_date+"T12:00:00Z"))/86400000)};
}
function renderStrengthPlot(group,chart,range,disclaimer,region,benchmark){
 const plotColor=regionThemeColors[region]||"#8bb6ad";
 const ex=group.id, isAssist=ex==="assisted_pullup"||ex==="assisted_dip";
 const basis=strengthGoalBasis(group.latestRow||group.records.at(-1).row);
 const goalKey=strengthGoalKey(ex,basis);
 let goal=strengthGoalFor(ex,basis);
 const goalEstimate=strengthGoalEstimate(goal,basis,latestTrendWeight());
 // Update all charts without jumping the scrolled action card.
 const refreshGoalView=()=>{
  const previous=chart.closest(".strength-exercise-card");
  const top=previous?.getBoundingClientRect().top??0;
  renderRegionDashboard();
  renderStrength();
  const replacement=[...$("strengthList").querySelectorAll(".strength-exercise-card")]
   .find(card=>card.dataset.exerciseId===ex);
  if(replacement&&previous)window.scrollBy(0,replacement.getBoundingClientRect().top-top);
 };
 benchmark.replaceChildren();
 const status=document.createElement("span");status.className="strength-benchmark-status";
 const edit=document.createElement("button");edit.type="button";
 edit.className="mini secondary";edit.textContent=goal.kg?"修改目标":"设定目标";
 const toggle=document.createElement("button");toggle.type="button";
 toggle.className="mini secondary";toggle.textContent=goal.hidden?"显示参考":"隐藏参考";
 toggle.setAttribute("aria-label",(goal.hidden?"显示":"隐藏")+" "+(exerciseLabels[ex]||ex)+" 参考虚线");
 const editor=document.createElement("div");editor.className="strength-benchmark-editor";
 editor.hidden=true;
 const target=document.createElement("input");target.type="number";target.min="0.5";
 target.max="1000";target.step="0.5";target.inputMode="decimal";
 target.value=goal.kg??"";target.placeholder="目标kg";
 target.setAttribute("aria-label",isAssist?"目标辅助量（kg）":"目标工作重量（kg）");
 const reps=document.createElement("input");reps.type="number";reps.min="1";
 reps.max="15";reps.step="1";reps.value=String(goal.reps||8);
 reps.setAttribute("aria-label","目标次数");
 if(isAssist)reps.hidden=true;
 const save=document.createElement("button");save.type="button";
 save.className="mini";save.textContent="保存目标";
 const cancel=document.createElement("button");cancel.type="button";
 cancel.className="mini secondary";cancel.textContent="取消";
 const explanation=document.createElement("small");
 explanation.textContent="个人目标，不是成年人平均值。器械请仅与同一机器比较；目标会保存在本机。";
 editor.append(target,reps,save,cancel,explanation);
 const label=isAssist?"辅助量":basis==="per_side"?"每侧":"负重";
 if(goal.hidden){
  status.textContent=isAssist?"辅助器械参考已隐藏":"参考虚线已隐藏";
  edit.hidden=true;
 }else if(goal.kg){
  status.textContent=(goal.origin==="generated"?"个人阶段目标":"自设目标")+
   " "+label+" "+goal.kg+"kg"+(isAssist?"":" × "+goal.reps+"次");
 }else status.textContent="此动作暂无可靠的成年群体标准 · 可自设目标";
 edit.onclick=()=>{editor.hidden=false;target.focus();};
 cancel.onclick=()=>{editor.hidden=true;};
 toggle.onclick=()=>{
  strengthGoalStore[goalKey]={...goal,hidden:!goal.hidden};
  saveStrengthGoals();refreshGoalView();
 };
 save.onclick=()=>{
  const kg=Number(target.value),count=isAssist?8:Number(reps.value);
  if(!target.value.trim()||!Number.isFinite(kg)||kg<.5||kg>1000||
     !Number.isInteger(count)||count<1||count>15){
   toast("请填写有效目标：0.5～1000kg，1～15次",true);return;
  }
  strengthGoalStore[goalKey]={kg,reps:count,hidden:false,origin:"manual"};
  saveStrengthGoals();refreshGoalView();
 };
 const matchSlugs={hip_thrust:"hip-thrust",chest_press:"chest-press",
  smith_bench:"smith-machine-bench-press",barbell_bench:"bench-press",
  overhead_press:"shoulder-press",leg_extension:"leg-extension",
  leg_press:"horizontal-leg-press",adductor:"hip-adduction",
  abductor:"hip-abduction",seated_leg_curl:"seated-leg-curl",
  prone_leg_curl:"lying-leg-curl",vertical_traction:"lat-pulldown"};
 if(matchSlugs[ex]){
  const link=document.createElement("button");link.type="button";
  link.className="mini secondary";
  link.textContent="查看外部训练者标准 ↗";
  link.title="在系统浏览器打开；并非成年平均值，机器型号可能不同";
  link.onclick=()=>{
   if(typeof window.BodyTraceNative?.openStrengthGuide==="function")
    window.BodyTraceNative.openStrengthGuide(matchSlugs[ex]);
   else window.open("https://strengthlevel.com/strength-standards/"+
    matchSlugs[ex]+"/kg","_blank","noopener");
  };
  editor.append(link);
 }
 benchmark.append(status,edit,toggle,editor);
 const list=group.records.map(({row,index})=>({...row,sequence:index}))
   .filter(r=>validTrendDate(r.session_date)&&
     validNum(r.reps)&&safeNum(r.reps)>=0&&
     validNum(isAssist?r.assistance_kg:r.load_kg))
   .sort((a,b)=>a.session_date.localeCompare(b.session_date)||a.sequence-b.sequence);
 chart.replaceChildren();
 if(!list.length){
  range.textContent="可比较数据 0 组";
  chart.textContent="该动作暂缺重量和次数记录";
  disclaimer.textContent="记录保存不受影响；缺失值不会被自动填补。";
  return;
 }
 const values=list.map(r=>{
  const load=Number(isAssist?r.assistance_kg:r.load_kg);
  const reps=Number(r.reps);
  return {...r,load,reps,
   estimated:!isFailedAttempt(r)&&!isAssist&&reps>0&&reps<=15?
      load*(1+reps/30):null};
 });
 const completed=values.filter(v=>!isFailedAttempt(v));
 const failures=values.filter(isFailedAttempt);
 // A red 0-rep marker is at its actual ATTEMPTED load in the same plot
 // coordinates, NOT at zero kg and NOT treated as a measured e1RM.
 const plotValue=(v,failed=false)=>isAssist?-v.load:failed?v.load:(v.estimated??v.load);
 const tracked=completed.map(v=>plotValue(v));
 const attempts=failures.map(v=>plotValue(v,true));
 const referenceLine=goal.hidden||!goal.kg?null:
  isAssist?-goal.kg:goalEstimate;
 const domain=tracked.concat(attempts);
 if(referenceLine!==null&&Number.isFinite(referenceLine))domain.push(referenceLine);
 const maximum=Math.max(...domain),minimum=Math.min(...domain);
 const spread=Math.max(1,maximum-minimum,(isAssist?-minimum:maximum)*.05);
 const lo=isAssist?minimum-spread*.25:Math.max(0,minimum-spread*.25);
 const hi=isAssist?Math.min(0,maximum+spread*.25):maximum+spread*.25;
 range.textContent=(completed.length?
  round1(isAssist?-maximum:minimum)+"–"+round1(isAssist?-minimum:maximum)+(isAssist?" kg 辅助量":" kg 参考值")+
   " · "+completed.length+"组成功记录":"尚无成功完成组")+
  (failures.length?" · "+failures.length+"次失败尝试":"");
 const NS="http://www.w3.org/2000/svg";
 const el=(tag,attrs={})=>{
  const item=document.createElementNS(NS,tag);
  for(const [key,val] of Object.entries(attrs))item.setAttribute(key,String(val));
  return item;
 };
 const svg=el("svg",{viewBox:"0 0 400 225",role:"img",
   "aria-label":(exerciseLabels[ex]||ex)+(isAssist?"负辅助量趋势（越高越强）":"训练重量与失败尝试趋势")});
 if(isAssist){
  const unit=el("text",{x:32,y:16,fill:"#9eafa7","font-size":10});
  unit.textContent="−辅助量 (kg)";svg.append(unit);
 }
 const days=[...new Set(values.map(v=>v.session_date))].sort();
 const axis=createTrendCalendarAxis(days,32,370);
 const xVal=axis.x;
 // Every set on the same calendar day has exactly the same x coordinate.
 // Overlapping sets are selectable via the selected-day buttons below.
 const yVal=num=>199-(num-lo)/(hi-lo)*160;
 if(referenceLine!==null&&Number.isFinite(referenceLine)){
  const rule=el("line",{x1:31,y1:yVal(referenceLine),x2:378,y2:yVal(referenceLine),
   stroke:"#e3ded0","stroke-width":1.7,"stroke-dasharray":"7 6",
   opacity:".8",class:"strength-reference-line",
   "aria-label":"个人参考目标 "+round1(isAssist?-referenceLine:referenceLine)+" kg"+(isAssist?" 辅助":"")});
  svg.append(rule);
 }
 for(let i=0;i<5;i++){
  const y=28+i*42;
  svg.append(el("line",{x1:31,y1:y,x2:378,y2:y,stroke:"#365249","stroke-width":.8}));
 }
 drawTrendFolds(svg,el,axis,{top:28,bottom:199,fontSize:10});
 drawTrendDateTicks(svg,el,{first:days[0],last:days.at(-1),x:xVal,axis,
  top:28,bottom:199,labelY:217,fontSize:10,fill:"#9eafa7"});
 drawGymChanges(svg,el,{first:days[0],last:days.at(-1),top:28,bottom:199,
  left:8,right:392,x:xVal});
 const byDate=new Map(),points=[],pointSelectors=[],recentButtons=[],dayButtons=[];
 const selectedDay=document.createElement("div");
 selectedDay.className="strength-recent-sets strength-day-sets";
 selectedDay.hidden=true;
 let visibleDay=null,selectedValue=null;
 const updateDayButtons=value=>{
  if(visibleDay!==value.session_date){
   visibleDay=value.session_date;
   selectedDay.replaceChildren();dayButtons.length=0;
   const entries=pointSelectors.filter(entry=>entry.value.session_date===visibleDay);
   selectedDay.hidden=entries.length<2;
   selectedDay.setAttribute("aria-label",visibleDay+" 全部训练组");
   if(entries.length>1)entries.forEach((entry,i)=>{
    const button=document.createElement("button");
    button.type="button";button.className="strength-recent-set strength-day-set";
    button.textContent=(i+1)+"组 · "+compactStrengthSet(entry.value,ex);
    button.setAttribute("aria-label",visibleDay+" 第"+(i+1)+"组 "+compactStrengthSet(entry.value,ex));
    button.onclick=()=>entry.select(true);
    dayButtons.push({button,value:entry.value});selectedDay.append(button);
   });
  }
  for(const entry of dayButtons){
   entry.button.classList.toggle("active",entry.value===value);
   entry.button.setAttribute("aria-pressed",String(entry.value===value));
  }
 };
 const editAction=document.createElement("button");
 editAction.type="button";
 editAction.className="secondary mini strength-edit-action";
 editAction.textContent="编辑所选训练点";
 editAction.disabled=true;
 const detail=document.createElement("div");
 detail.className="strength-point-detail";
 detail.setAttribute("role","status");
 detail.setAttribute("aria-live","polite");
 detail.textContent="点击图中圆点查看日期、重量和次数；红点表示该重量尝试0次（不代表1RM）";
 // The colored trend line must never interpolate through a failed attempt.
 for(const v of completed){
  const numeric=plotValue(v);
  const old=byDate.get(v.session_date);
  if(old===undefined||numeric>old)byDate.set(v.session_date,numeric);
 }
 for(const lineDays of splitTrendSegments([...byDate.keys()].sort(),d=>d,axis)){
  if(lineDays.length<2)continue;
  const poly=el("polyline",{
    points:lineDays.map(d=>xVal(d)+","+yVal(byDate.get(d))).join(" "),
    fill:"none",stroke:plotColor,"stroke-width":2,"stroke-opacity":0.7,
    "stroke-linejoin":"round"
  });
  svg.append(poly);
 }
 for(const v of values){
  const failure=isFailedAttempt(v);
  const cx=xVal(v.session_date),cy=yVal(plotValue(v,failure));
  const point=el("circle",{cx,cy,"data-date":v.session_date,r:failure?6:4.5,
    fill:failure?"#F07780":plotColor,
    stroke:failure?"#ffcbcb":"#0a2419","stroke-width":1});
  point.setAttribute("class","strength-visible-point"+(failure?" failed-point":""));
  point.dataset.normalRadius=failure?"6":"4.5";
  points.push(point);
  const units=v.load_basis==="per_side"?"（每侧）":
   v.load_basis==="bodyweight"?"（仅外加重量；自重另计）":"";
  const dateLabel=v.date_basis==="report_date"?"（对话报告日期，非确认训练日）":"";
  const hint=v.session_date+dateLabel+" · "+v.load+" kg"+units+" × "+v.reps+" 次"+
    (failure?" · 未完成":isAssist?"（辅助量）":"");
  const milestone=findFailureMilestone(values,v);
  const extra=(milestone?"\n同重量首次完成至少1次："+milestone.date+
    "（相隔"+milestone.days+"天"+(v.date_basis==="report_date"?
     "；起点为报告日，非实测训练间隔":"")+"）":"")+
   (failure&&!milestone?"\n尚无此重量后续成功记录":"")+
   (v.note?"\n备注："+v.note:"");
  const tooltip=el("title");tooltip.textContent=hint+extra;point.append(tooltip);
  const hit=el("circle",{cx,cy,"data-date":v.session_date,r:17,fill:"transparent",
    "pointer-events":"all",tabindex:0,role:"button",
    "aria-label":"查看 "+hint});
  hit.setAttribute("class","strength-point-hit");
  hit.style.cursor="pointer";
  const selectPoint=(syncUpper=false)=>{
   selectedValue=v;
   for(const other of points){
    other.setAttribute("r",other.dataset.normalRadius);
    other.setAttribute("stroke",other.classList.contains("failed-point")?"#ffcbcb":"#0a2419");
    other.setAttribute("stroke-width","1");
   }
   point.setAttribute("r","8");
   point.setAttribute("stroke","#ffffff");
   point.setAttribute("stroke-width","2");
   detail.textContent="已选："+hint+extra;
   detail.classList.toggle("failed",failure);
   editAction.disabled=!v.id;
   editAction.onclick=()=>window.BodyTraceWorkoutEditor?.open(v);
   for(const entry of recentButtons)entry.button.classList.toggle("active",entry.value===v);
   updateDayButtons(v);
   if(syncUpper)focusTrendFromStrengthCard(ex,v.load_basis,trendSetKey(v,v.sequence));
  };
  hit.addEventListener("keydown",event=>{
   if(event.key==="Enter"||event.key===" "){
    event.preventDefault();selectPoint(true);
   }
  });
  svg.append(point,hit);
  pointSelectors.push({value:v,select:selectPoint,cx,cy});
 }
 // Large touch targets can overlap nearby dates. Select by the nearest visual
 // center, not whichever transparent circle happened to be painted last.
 svg.addEventListener("click",event=>{
  const matrix=svg.getScreenCTM();
  if(!matrix)return;
  const tap=svg.createSVGPoint();tap.x=event.clientX;tap.y=event.clientY;
  const p=tap.matrixTransform(matrix.inverse());
  let closest=null,best=17**2;
  for(const entry of pointSelectors){
   const distance=(entry.cx-p.x)**2+(entry.cy-p.y)**2;
   if(distance<best||(distance===best&&entry.value===selectedValue)){
    closest=entry;best=distance;
   }
  }
  if(closest){
   event.stopPropagation();
   closest.select(true);
  }
 });
 const recent=document.createElement("div");
 recent.className="strength-recent-sets";
 recent.setAttribute("aria-label","最近六次记录（可点击查看）");
 for(const entry of pointSelectors.slice(-6).reverse()){
  const button=document.createElement("button");
  button.type="button";button.className="strength-recent-set";
  button.textContent=entry.value.session_date.slice(5)+" · "+
   compactStrengthSet(entry.value,ex);
  button.setAttribute("aria-label","查看 "+entry.value.session_date+" "+
   compactStrengthSet(entry.value,ex));
  button.onclick=()=>entry.select(true);
  recentButtons.push({button,value:entry.value});
  recent.append(button);
 }
 chart.append(svg,detail,selectedDay,recent);
 chart.append(editAction);
 if(!goal.hidden&&referenceLine!==null&&Number.isFinite(referenceLine)&&completed.length){
  const strongest=Math.max(...tracked);
  const delta=referenceLine-strongest;
  const note=document.createElement("span");note.className="strength-benchmark-progress";
  if(isAssist)note.textContent=delta>0?
   " · 还需减少辅助 "+round1(delta)+"kg":" · 已达到辅助量目标";
  else{
   const percent=Math.round(strongest/referenceLine*100);
   note.textContent=" · 达成 "+percent+"%"+
    (delta>0?"（还差 "+round1(delta)+"kg）":"（阶段目标达成）");
  }
  status.append(note);
 }
 // On each sync, preserve an exact shared point; otherwise show the most recent set.
 const card=chart.closest(".strength-exercise-card");
 card.selectTrendSet=setKey=>{
  const selected=pointSelectors.find(entry=>trendSetKey(entry.value,entry.value.sequence)===setKey);
  if(selected)selected.select();
  return !!selected;
 };
 if(!(trendFocusSet?.key===trendFocusKey&&trendFocusKey?.split("|")[0]===ex&&card.selectTrendSet(trendFocusSet.setKey)))
  pointSelectors.at(-1)?.select();
 disclaimer.textContent=isAssist?
  "纵轴按负辅助量绘制，辅助越少越靠上；点开仍显示器械标称辅助量。红点表示0次失败，不参与连线。":
  "部位色点按负重/简化Epley e1RM展示（仅1–15次）；红点按尝试重量定位，表示0次失败，不是测得的1RM、不参与连线。";
 disclaimer.textContent+=trendFoldSummary(axis);
}

// Basic body diagram is a training-zone schematic, never inferred anatomy.
// Actual body measurements are read directly from the daily JSON records.
let selectedAvatarDate = "";
let selectedAvatarMetric = "chest_cm";
const avatarMetrics = [
  {key:"chest_cm",label:"胸围",unit:"cm",column:"left"},
  {key:"waist_cm",label:"腰围",unit:"cm",column:"left"},
  {key:"thigh_cm",label:"大腿围",unit:"cm",column:"left"},
  {key:"shoulder_cm",label:"肩围",unit:"cm",column:"right"},
  {key:"upper_arm_cm",label:"手臂围",unit:"cm",column:"right"},
  {key:"hip_cm",label:"臀围",unit:"cm",column:"right"},
  {key:"calf_cm",label:"小腿围",unit:"cm",column:"right"}
];
function measuredDates(){
 return [...new Set(state.measurements.map(x=>x.reported_date).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)))]
  .sort((a,b)=>b.localeCompare(a));
}
function mostRecentMetric(key,cutoff,strictBefore){
 const matched=state.measurements.map((m,index)=>({m,index})).filter(({m})=>
   m.reported_date&&validNum(m[key])&&
   (strictBefore?m.reported_date<cutoff:m.reported_date<=cutoff));
 matched.sort((a,b)=>a.m.reported_date.localeCompare(b.m.reported_date)||
   String(a.m.created_at||"").localeCompare(String(b.m.created_at||""))||a.index-b.index);
 const result=matched.at(-1);
 return result?{date:result.m.reported_date,value:Number(result.m[key])}:null;
}
function metricAt(key,date){return mostRecentMetric(key,date,false)}
function metricPrevious(key,date){return mostRecentMetric(key,date,true)}
function metricText(value){
 if(value===null)return "—";
 return (Math.round(value*10)/10).toFixed(1);
}
function avatarShowDetail(){
 const def=avatarMetrics.find(x=>x.key===selectedAvatarMetric);
 const label=def?def.label:"体重",unit=def?def.unit:"kg";
 const current=metricAt(selectedAvatarMetric,selectedAvatarDate);
 const previous=current?metricPrevious(selectedAvatarMetric,current.date):null;
 let message=label+": ";
 if(!current)message+="此日期之前无有效数据";
 else {
  message+=metricText(current.value)+unit+"（"+current.date+"）";
  if(previous){
   const diff=Math.round((current.value-previous.value)*10)/10;
   message+="，相比 "+previous.date+" "+(diff>0?"增加":diff<0?"减少":"不变")+
     (diff===0?"":Math.abs(diff).toFixed(1)+unit);
  }
 }
 $("avatarSelectedDetail").textContent=message+"。";
}
function renderAvatar(){
 const dates=measuredDates();
 const dateSelect=$("avatarMeasureDate");
 const oldSelected=selectedAvatarDate;
 dateSelect.replaceChildren();
 if(!dates.length){
  const option=document.createElement("option");option.value="";option.textContent="暂无身体测量";
  dateSelect.append(option);
  selectedAvatarDate="";
 }else{
  for(const day of dates){
   const option=document.createElement("option");
   option.value=day;option.textContent=day;
   dateSelect.append(option);
  }
  selectedAvatarDate=dates.includes(oldSelected)?oldSelected:dates[0];
  dateSelect.value=selectedAvatarDate;
 }
 for(const side of ["left","right"]){
  const root=$("avatarStat"+(side==="left"?"Left":"Right"));
  root.replaceChildren();
  for(const def of avatarMetrics.filter(x=>x.column===side)){
   const now=selectedAvatarDate?metricAt(def.key,selectedAvatarDate):null;
   const previous=now?metricPrevious(def.key,now.date):null;
   const button=document.createElement("button");button.type="button";button.className="avatar-metric";
   button.classList.toggle("selected",selectedAvatarMetric===def.key);
   const label=document.createElement("small");label.textContent=def.label;
   const value=document.createElement("strong");
   value.textContent=now?metricText(now.value)+def.unit:"—";
   const delta=document.createElement("span");delta.className="delta";
   if(!now)delta.textContent="未测量";
   else if(!previous)delta.textContent=now.date===selectedAvatarDate?"首次记录":"截至 "+now.date;
   else {
    const difference=Math.round((now.value-previous.value)*10)/10;
    delta.classList.add(difference>0?"up":difference<0?"down":"same");
    delta.textContent=difference>0?"↑ "+difference.toFixed(1):
      difference<0?"↓ "+Math.abs(difference).toFixed(1):"→ 0.0";
    if(now.date!==selectedAvatarDate)delta.textContent+=" · "+now.date.slice(5);
   }
   button.append(label,value,delta);
   button.onclick=()=>{selectedAvatarMetric=def.key;renderAvatar();$("bodyMeasureDetail").open=true};
   root.append(button);
  }
 }
 avatarShowDetail();
 
}

// Only measurements explicitly confirmed on the ruler are appended to JSON.
// Values shown from earlier dates are recommendations, NOT new observations.
const bodyEntryFields=[
 {key:"weight_kg",label:"体重",unit:"kg",min:20,max:300,step:0.1},
 {key:"body_fat_pct",label:"体脂率",unit:"%",min:1,max:75,step:0.1},
 {key:"shoulder_cm",label:"肩围",unit:"cm",min:30,max:200,step:0.1},
 {key:"chest_cm",label:"胸围",unit:"cm",min:30,max:200,step:0.1},
 {key:"waist_cm",label:"腰围",unit:"cm",min:30,max:200,step:0.1},
 {key:"upper_arm_cm",label:"手臂围",unit:"cm",min:10,max:90,step:0.1},
 {key:"abdomen_cm",label:"腹围",unit:"cm",min:30,max:200,step:0.1},
 {key:"hip_cm",label:"臀围",unit:"cm",min:30,max:200,step:0.1},
 {key:"thigh_cm",label:"大腿围",unit:"cm",min:20,max:120,step:0.1},
 {key:"calf_cm",label:"小腿围",unit:"cm",min:10,max:100,step:0.1},
 {key:"muscle_mass_kg",label:"肌肉量",unit:"kg",min:5,max:200,step:0.1},
 {key:"skeletal_muscle_kg",label:"骨骼肌",unit:"kg",min:5,max:200,step:0.1},
 {key:"body_age_years",label:"身体年龄（估算）",unit:"岁",min:1,max:150,step:1}
];
let bodyEdited=new Map();
$("bodyEntryDate").value=today;
function bodyEntryDisplay(def,value){
 if(value===null||value===undefined)return "—";
 if(def.key==="weight_kg"&&$("bodyWeightUnit").value==="jin")
  return (value*2).toFixed(1)+" 斤";
 return Number(value).toFixed(def.step===1?0:1)+" "+def.unit;
}
function renderBodyEntry(){
 const grid=$("bodyEntryGrid");grid.replaceChildren();
 const date=$("bodyEntryDate").value||today;
 for(const def of bodyEntryFields){
  const reported=metricAt(def.key,date);
  const edited=bodyEdited.has(def.key),value=edited?bodyEdited.get(def.key):reported?.value;
  const button=document.createElement("button");
  button.type="button";button.className="body-entry-metric";button.dataset.metric=def.key;
  button.classList.toggle("changed",edited);
  const label=document.createElement("small");label.textContent=def.label;
  const current=document.createElement("strong");current.textContent=bodyEntryDisplay(def,value);
  const state=document.createElement("span");
  state.textContent=edited?"✓ 本次录入 · 待保存":
    reported?"上次记录 "+reported.date+" · 仅参考":"尚无历史数据 · 点此记录";
  button.append(label,current,state);
  button.onclick=()=>{
   if(!window.BodyTraceWheel){toast("滚轮尚未初始化",true);return}
   const jin=def.key==="weight_kg"&&$("bodyWeightUnit").value==="jin";
   const defaults={weight_kg:70,body_fat_pct:20,muscle_mass_kg:35,
    shoulder_cm:100,chest_cm:90,waist_cm:85,upper_arm_cm:30,
    abdomen_cm:85,hip_cm:95,thigh_cm:50,calf_cm:35};
   const start=Number.isFinite(Number(value))&&value!==null&&value!==undefined?
    Number(value):(defaults[def.key]??def.min);
   const startValue=jin?start*2:start;
   BodyTraceWheel.open({
    title:"记录"+def.label,min:jin?40:def.min,max:jin?600:def.max,
    step:jin?0.2:def.step,unit:jin?"斤":def.unit,value:startValue,
    onConfirm:chosen=>{
     const canonical=jin?Math.round(chosen*5)/10:Math.round(chosen*10)/10;
     bodyEdited.set(def.key,canonical);
     renderBodyEntry();
    }
   });
  };
  grid.append(button);
 }
 const count=bodyEdited.size;
 $("bodyChangedCount").textContent=count?count+" 项待保存":"尚未选择本次测量项目";
}
window.BodyTraceOpenBodyMetric=function(key){
 const tile=[...$("bodyEntryGrid").querySelectorAll(".body-entry-metric")]
  .find(node=>node.dataset.metric===key);
 if(tile)tile.click();
};
$("bodyEntryDate").addEventListener("change",()=>{
 bodyEdited.clear();renderBodyEntry();
});
$("bodyWeightUnit").addEventListener("change",renderBodyEntry);
$("bodyClearChanges").onclick=()=>{bodyEdited.clear();renderBodyEntry()};
$("bodySaveMeasurement").onclick=()=>{
 const date=$("bodyEntryDate").value;
 if(!date){toast("请选择测量日期",true);return}
 if(!bodyEdited.size){toast("先点选至少一项本次实际测量的数据",true);return}
 if(!window.BodyTraceNative||typeof BodyTraceNative.saveMeasurement!=="function"){
  toast("请升级 App 才能保存身体测量数据",true);return;
 }
 const input={date};
 for(const [key,value] of bodyEdited)input[key]=value;
 BodyTraceNative.saveMeasurement(JSON.stringify(input));
 $("bodySaveMeasurement").disabled=true;
 setTimeout(()=>$("bodySaveMeasurement").disabled=false,1500);
};
$("avatarMeasureDate").addEventListener("change",e=>{
 selectedAvatarDate=e.target.value;
 renderAvatar();
});
function renderAllFeatures(){
 renderIntakeCheckin();nutritionRender();renderRegionDashboard();renderStrength();renderRegionSummary();drawMuscleMap();renderProfile();renderAvatar();renderBodyEntry();
}
// Expose a narrow redraw callback after catalog updates; the function itself
// remains inside this module, and rendering never changes source JSON.
window.BodyTraceRenderFeatures=renderAllFeatures;
// Overview action names jump to the matching exercise's focused combined
// trend. If the current period has no points, widen the range to all history;
// never silently focus a different exercise.
window.BodyTraceFocusExerciseTrend=function(exerciseId){
 if(!exerciseId)return;
 if(focusTrendFromStrengthCard(exerciseId,null,null,true)){
  window.BodyTraceJumpTo?.("analytics",()=> $("regionTrendGrid"));
 }else{
  $("strengthDetailExpander").open=true;
  window.BodyTraceJumpTo?.("analytics",()=>
   [...document.querySelectorAll("#strengthList .strength-exercise-card")]
    .find(card=>card.dataset.exerciseId===exerciseId)||$("strengthDetailExpander"));
 }
};
// Build an honest, offline target-muscle diagram from the SAME anatomical
// paths as the existing body page. This is not a machine/exercise photo.
window.BodyTraceDrawExerciseTarget=function(exerciseId,container){
 if(!container)return;
 container.replaceChildren();
 const target=targetForExercise(exerciseId);
 const region=exerciseRegionById[exerciseId]||"其他";
 const color=regionThemeColors[region]||"#8fb0a5";
 const isTarget=label=>target?label===target:muscleMacroRegion(label)===region;
 for(const side of ["front","back"]){
  const frame=document.createElement("div");frame.className="overview-muscle-person";
  const svg=buildMuscleFigure(side,{
   fillFor:label=>isTarget(label)?color:muscleIdle,
   activeCount:isTarget
  });
  const caption=document.createElement("small");
  caption.textContent=side==="front"?"正面":"背面";
  frame.append(svg,caption);container.append(frame);
 }
 return target||region;
};
// One equally spaced column per dated sample, including repeated values on other days.
const labColors={"L":"#b392ff","H":"#c4df50","TEST C":"#73aaff","TG3":"#42d9be"};
let labSamples=[],labIndex=0,labFocus="";
function setLabTrends(rows){
 // Follow new results when viewing latest; preserve a historical selection.
 const grouped=new Map(),previous=labIndex<labSamples.length-1?labSamples[labIndex]?.key:null;
 for(const row of rows){
  if(!Object.prototype.hasOwnProperty.call(labColors,row.metric)||!Number.isFinite(row.value))continue;
  const key=row.date+"/"+row.source;
  if(!grouped.has(key))grouped.set(key,{key,date:row.date,source:row.source,values:{}});
  grouped.get(key).values[row.metric]=row.value;
 }
 labSamples=[...grouped.values()].sort((a,b)=>a.date.localeCompare(b.date));
 const retained=labSamples.findIndex(sample=>sample.key===previous);
 labIndex=retained<0?labSamples.length-1:retained;
 $("labEmpty").hidden=!!labSamples.length;
 $("labDetail").hidden=!labSamples.length;
 $("labCount").textContent=labSamples.length?"共 "+labSamples.length+" 次 · 按次排列":"";
 $("labLegend").replaceChildren();
 $("labPlot").replaceChildren();
 if(!labSamples.length)return;
 for(const [metric,color] of Object.entries(labColors)){
  const button=document.createElement("button");
  button.type="button";button.dataset.metric=metric;button.style.setProperty("--metric",color);
  button.append(metric,document.createElement("strong"));
  button.onclick=()=>{labFocus=labFocus===metric?"":metric;drawLabTrends()};
  $("labLegend").append(button);
 }
 drawLabTrends();
}
function drawLabTrends(){
 const sample=labSamples[labIndex],last=labSamples.length-1;
 if(!sample)return;
 $("labPrev").disabled=labIndex===0;
 $("labNext").disabled=labIndex===last;
 $("labDate").textContent=sample.date+" · "+sample.source;
 for(const button of $("labLegend").children){
  const metric=button.dataset.metric;
  button.setAttribute("aria-pressed",String(labFocus===metric));
  button.firstElementChild.textContent=sample.values[metric]?.toFixed(2)??"—";
 }
 const svg=$("labPlot");
 svg.replaceChildren();
 function add(tag,attrs,text){
  const element=document.createElementNS("http://www.w3.org/2000/svg",tag);
  for(const [k,v] of Object.entries(attrs))element.setAttribute(k,v);
  if(text!=null)element.textContent=text;
  svg.append(element);
 }
 const peak=labSamples.reduce((max,s)=>Math.max(max,...Object.values(s.values)),0);
 const step=Math.max(1,Math.ceil(peak/4));
 const x=i=>last?28+300*i/last:178,y=v=>180-42*v/step;
 const label={fill:"#9fbcb4","font-size":12};
 for(let i=0;i<=4;i++){
  const h=y(i*step);
  add("line",{x1:28,x2:328,y1:h,y2:h,stroke:"#344e49"});
  add("text",{...label,x:20,y:h+4,"text-anchor":"end"},i*step);
 }
 const ticks=last>2?[0,Math.round(last/2),last]:last?[0,last]:[0];
 for(const i of ticks){
  const anchor=!last?"middle":i===0?"start":i===last?"end":"middle";
  add("text",{...label,x:x(i),y:202,"text-anchor":anchor},labSamples[i].date);
 }
 add("line",{x1:x(labIndex),x2:x(labIndex),y1:6,y2:180,stroke:"#cbe5d8","stroke-dasharray":"3 3"});
 for(const [metric,color] of Object.entries(labColors)){
  const opacity=labFocus&&labFocus!==metric ? .18 : 1;
  let d="",move=true;
  labSamples.forEach(({values},i)=>{
   const value=values[metric];
   if(value==null){move=true;return}
   d+=(move?"M":"L")+x(i)+" "+y(value);move=false;
  });
  add("path",{d,stroke:color,opacity,"stroke-width":labFocus===metric?3:2,fill:"none","stroke-linejoin":"round"});
  labSamples.forEach(({values},i)=>{
   if(values[metric]!=null)add("circle",{cx:x(i),cy:y(values[metric]),r:i===labIndex?4.6:2.3,
    opacity,fill:color,stroke:i===labIndex?"#11201d":"none","stroke-width":1.5});
  });
 }
}
$("labPrev").onclick=()=>{if(labIndex>0){labIndex--;drawLabTrends()}};
$("labNext").onclick=()=>{if(labIndex<labSamples.length-1){labIndex++;drawLabTrends()}};
$("labPlot").onclick=e=>{
 const box=$("labPlot").getBoundingClientRect();
 const fraction=((e.clientX-box.left)*340/box.width-28)/300;
 labIndex=Math.round(Math.max(0,Math.min(1,fraction))*(labSamples.length-1));
 drawLabTrends();
};

const originalReceive = window.bodyTraceReceive;
window.bodyTraceReceive=function(evt){
  if(typeof originalReceive==="function") originalReceive(evt);
  if(evt.type==="lab_trends")setLabTrends(evt.rows);
  if(evt.type==="measurement_local_saved"){
    if(evt.view_model?.view_schema_version===1||Array.isArray(evt.days)){
      applyDataSnapshot(evt);
      indexData();renderBody();
    }
    state.pending=evt.count||state.pending;renderStatus();
    bodyEdited.clear();
    selectedAvatarDate=evt.event?.date||selectedAvatarDate;
    renderAllFeatures();
    navigate("body");
    toast("身体测量已保存本机；已连接时正在上传 GitHub");
  }
  if(evt.type==="saved"&&evt.category==="measurements"){
    toast("身体测量已同步 GitHub");
  }
  if(evt.type==="nutrition_local_saved"){
    if(evt.view_model?.view_schema_version===1||Array.isArray(evt.days)){
      applyDataSnapshot(evt);
      indexData();renderBody();
    }
    state.pending=evt.count||state.pending;renderStatus();
    if(evt.event?.entry_kind!=="daily_checkin"){
      $("foodName").value="";$("foodPreset").value="";$("foodKcal").value="";
      $("foodProtein").value="";$("foodCarbs").value="";$("foodFat").value="";
      updateFoodPreview();
    }
    if(evt.event?.entry_kind==="daily_checkin")intakeDraftDirty=false;
    renderIntakeCheckin();navigate("body");
    toast(evt.event?.entry_kind==="daily_checkin"?
      "每日四色摄入勾选已保存本机；连接后同步 GitHub":
      "饮食已经存入本机 JSON；已连接时将尝试上传 GitHub");
  }
  if(evt.type==="saved"&&evt.category==="nutrition"){
    toast("饮食记录已同步 GitHub");
  }
  if(evt.type==="data"||evt.type==="local_saved"||evt.type==="nutrition_local_saved"){
    renderAllFeatures();
    if(evt.type==="local_saved"&&
       window.BodyTraceRestTimer?.shouldStayOnRecord?.(evt)){
      // Live-session save + rest stays on the one-hand recording workbench.
      // "Only save" continues to open the exercise's trend as before.
      refreshPageScrollShortcuts();
    }else if(evt.type==="local_saved"&&evt.event?.exercise_id){
      // After a new workout is saved, open this exercise's own historical
      // chart rather than returning to Overview or the combined trend plot.
      const exerciseId=evt.event.exercise_id;
      const findCard=()=>[...document.querySelectorAll("#strengthList .strength-exercise-card")]
        .find(card=>card.dataset.exerciseId===exerciseId);
      if(findCard()){
        $("strengthDetailExpander").open=true;
        navigate("analytics");
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
          if(currentMainPage!=="analytics")return;
          const target=findCard();
          if(!target)return;
          window.scrollTo(0,Math.max(0,Math.round(
            target.getBoundingClientRect().top+window.scrollY-14)));
          rememberPageScroll("analytics");
          refreshPageScrollShortcuts();
          target.classList.add("strength-exercise-jump-target");
          setTimeout(()=>target.classList.remove("strength-exercise-jump-target"),1800);
        }));
      }else{
        navigate("analytics");
        toast("训练已保存，但尚未找到该动作的独立趋势图",true);
      }
    }else if(evt.type==="local_saved"){
      navigate("analytics");
    }else{
      // Redraw may change page height without a corresponding scroll event.
      refreshPageScrollShortcuts();
    }
  }
};
renderAllFeatures();
updateFoodPreview();
})();
