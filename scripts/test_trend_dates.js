"use strict";
// Synthetic fixture: verify the real SVG renderer, not just the date formula.
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"../app/src/main/assets/features.js"),"utf8");
const slice=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end));
class Node {
 constructor(tag){
  this.tag=tag;this.children=[];this.attrs={};this.style={};this.dataset={};this.listeners={};
  this.classList={
   contains:name=>this.className.split(" ").includes(name),
   toggle:(name,on)=>{const classes=new Set(this.className.split(" "));on?classes.add(name):classes.delete(name);this.className=[...classes].join(" ");}
  };
  this.className="";
 }
 setAttribute(name,value){this.attrs[name]=String(value);if(name==="class")this.className=String(value);}
 getAttribute(name){return this.attrs[name]??null;}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 addEventListener(name,fn){this.listeners[name]=fn;}
 closest(){return card;}
 getScreenCTM(){return {inverse:()=>({})};}
 createSVGPoint(){return {matrixTransform(){return this;}};}
}
const card=new Node("article");
const create=tag=>new Node(tag);
const chart=create("div"),range=create("span"),disclaimer=create("p"),benchmark=create("div");
const fixtureDay=n=>new Date(Date.UTC(2040,0,1+n)).toISOString().slice(0,10);
const first=fixtureDay(0),before=fixtureDay(19),change=fixtureDay(20),after=fixtureDay(21),last=fixtureDay(79);
let edited=null;
const ctx={
 document:{createElement:create,createElementNS:(_,tag)=>create(tag)},
 window:{BodyTraceWorkoutEditor:{open:r=>{edited=r.id;}}},
 state:{gymChanges:[change]},regionThemeColors:{胸:"#abc"},exerciseLabels:{chest_press:"test"},
 strengthGoalBasis:()=>"machine",strengthGoalKey:()=>"test",strengthGoalFor:()=>({hidden:true}),
 strengthGoalEstimate:()=>null,latestTrendWeight:()=>null,
 validNum:x=>x!==null&&x!==""&&Number.isFinite(Number(x)),safeNum:Number,round1:x=>Math.round(x*10)/10,
 isFailedAttempt:r=>r.reps===0,findFailureMilestone:()=>null,compactStrengthSet:r=>String(r.reps),
 focusTrendFromStrengthCard(){},trendFocusSet:null,trendFocusKey:null,
 plus:(date,n)=>new Date(Date.parse(date+"T12:00:00Z")+n*86400000).toISOString().slice(0,10)
};
const plot=vm.runInNewContext([
 slice("const trendMillis=", "function latestTrendWeight"),
 slice("function trendSetKey(", "function trendData("),
 slice("function drawGymChanges(", "function renderRegionDashboard("),
 slice("function renderStrengthPlot(", "// Basic body diagram"),
 "({renderStrengthPlot,trendDateX,validTrendDate,drawTrendDateTicks})"
].join("\n"),ctx);
const fixture=(session_date,index,reps=3)=>({id:"fixture-"+index,session_date,load_kg:7,reps});
const rows=[fixture(first,0), ...Array.from({length:9},(_,i)=>fixture(before,i+1,i===8?0:3)),
 fixture(change,10),fixture(after,11),...Array.from({length:7},(_,i)=>fixture(last,i+12))];
function render(rows){
 plot.renderStrengthPlot({id:"chest_press",records:rows.map((row,index)=>({row,index}))},chart,range,disclaimer,"胸",benchmark);
 return chart.children[0];
}
function byClass(node,cls){return node.children.filter(n=>n.classList.contains(cls));}
const svg=render(rows),dots=byClass(svg,"strength-visible-point"),hits=byClass(svg,"strength-point-hit");
assert.equal(dots.length,rows.length);
const expected=(day)=>32+338*(Date.parse(day)-Date.parse(first))/(Date.parse(last)-Date.parse(first));
for(let i=0;i<rows.length;i++){
 assert.equal(dots[i].getAttribute("data-date"),rows[i].session_date);
 assert.ok(Math.abs(Number(dots[i].getAttribute("cx"))-expected(rows[i].session_date))<1e-9);
 assert.equal(dots[i].getAttribute("cx"),hits[i].getAttribute("cx"));
}
const marker=byClass(svg,"gym-change-line")[0];
assert.equal(Number(marker.getAttribute("x1")),expected(change));
assert.ok(Number(dots[9].getAttribute("cx"))<Number(marker.getAttribute("x1")));
assert.equal(dots[10].getAttribute("cx"),marker.getAttribute("x1"));
assert.ok(Number(dots[11].getAttribute("cx"))>Number(marker.getAttribute("x1")));
for(const tick of byClass(svg,"trend-date-tick"))
 assert.equal(Number(tick.getAttribute("x")),expected(tick.getAttribute("data-date")));
assert.equal(byClass(svg,"trend-date-tick").length,5);
// The day immediately before the change is not confused with a later overlapping hit.
svg.listeners.click({clientX:Number(dots[1].getAttribute("cx")),clientY:Number(dots[1].getAttribute("cy")),stopPropagation(){}});
assert.match(chart.children[1].textContent,new RegExp(before));
const daySets=chart.children[2];
assert.equal(daySets.hidden,false);
assert.equal(daySets.children.length,9,"older overlapping sets must all be selectable, not only the recent six");
for(let i=0;i<daySets.children.length;i++){
 daySets.children[i].onclick();
 assert.equal(daySets.children[i].getAttribute("aria-pressed"),"true");
 chart.children.at(-1).onclick();
 assert.equal(edited,"fixture-"+(i+1));
}
const single=render([fixture(first,0),fixture(first,1)]);
assert.equal(byClass(single,"trend-date-tick").length,1);
for(const point of byClass(single,"strength-visible-point"))
 assert.equal(point.getAttribute("cx"),byClass(single,"trend-date-tick")[0].getAttribute("x"));
const across=render([fixture("2040-12-30",0),fixture("2041-01-02",1)]);
assert.deepEqual(byClass(across,"trend-date-tick").map(t=>t.textContent),["2040-12-30","2040-12-31","2041-01-01","2041-01-02"]);
assert.equal(plot.validTrendDate("2041-02-29"),false);
assert.equal(plot.validTrendDate("2040-02-29"),true);
assert.equal(plot.trendDateX(fixtureDay(1),first,last,73,775),73+702/79);
console.log("Elapsed-calendar trend axis, event boundary, nearest hit, every same-day set and cross-year ticks passed.");
