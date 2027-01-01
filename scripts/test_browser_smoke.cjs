"use strict";
const {chromium}=require("playwright");
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const root=path.resolve(__dirname,".."),out=path.join(root,"test-results/browser-smoke");
fs.mkdirSync(out,{recursive:true});
const read=n=>fs.readFileSync(path.join(root,"app/src/main/assets",n),"utf8");
const assets=["wheel.js","features.js","exercise_catalog.js","git_log.js","sleep.js","rest_timer.js","sleep_visualization.js","voice_lab.js"];
const html=read("index.html").replace("</head>","<style>"+read("features.css")+"</style><script>"+read("contribution-calendar.js")+"</script></head>")
 .replace("</body>","<script>"+assets.map(read).join("\n")+"</script></body>");
(async()=>{
 const results=[],errors=[];
 let browser,page;
 async function run(name,fn){
  const before=errors.length;
  try{
   await fn();
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   assert.deepEqual(errors.slice(before),[],"Unexpected JavaScript runtime error");
   results.push({page:name,status:"pass"});
  }catch(err){
   results.push({page:name,status:"fail",message:String(err),errors:errors.slice(before)});
   if(page)try{await page.screenshot({path:path.join(out,name+"-failed.png"),fullPage:true,timeout:4000});}catch(_){}
  }
 }
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:["--no-sandbox"]});
  page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
  page.setDefaultTimeout(5000);
  page.on("pageerror",err=>errors.push(err.message));
  await page.route("**/*",route=>route.abort());
  await run("startup",async()=>{
   await page.setContent(html,{waitUntil:"load"});
   assert.equal(await page.title(),"My Body");
   assert.equal(await page.locator(".quick-head-intro").innerText(),"My Body");
   assert.equal(await page.locator(".tabs button").count(),7);
   assert.equal(await page.locator("#page-home").isVisible(),true);
   await page.evaluate(()=>{window.BodyTraceNative={setUiNavigation:n=>window.__savedPage=n};});
  });
  await run("contribution-calendar",async()=>{
   assert.equal(await page.locator("#heat .cell").count(),364);
   const day=await page.evaluate(()=>{
    state.rows=[
     {session_date:today,exercise_id:"chest_press",exercise_region:"胸",reps:10},
     {session_date:today,exercise_id:"lateral_raise",exercise_region:"肩",reps:8},
     {session_date:today,exercise_id:"leg_extension",exercise_region:"腿",reps:0}
    ];
    renderHeat(true);
    return today;
   });
   await page.locator('#heat [data-day="'+day+'"]').click();
   assert.match(await page.locator("#selectedDate").innerText(),/训练详情/);
   const selected=page.locator("#heat .cell.active");
   assert.equal(await selected.getAttribute("data-failed"),"true");
   await page.locator('.region-filter[data-region="胸"]').click();
   assert.equal(await selected.locator(".cell-quadrant.active").count(),1);
   assert.equal(await selected.getAttribute("data-failed"),null);
   await page.locator('.region-filter[data-region="胸"]').click();
   await page.evaluate(()=>{state.rows=[];renderHeat(true);renderDay();});
  });
  for(const id of ["home","analytics","record","body","sleep","voice","settings"])await run(id,async()=>{
   await page.locator('.tabs button[data-page="'+id+'"]').click();
   assert.equal(await page.locator("#page-"+id).isVisible(),true);
   assert.deepEqual(await page.locator(".page.active").evaluateAll(nodes=>nodes.map(n=>n.id)),["page-"+id]);
   assert.equal(await page.evaluate(()=>window.__savedPage),id);
   if(id==="record"){
    const field=page.locator("#recordDate");
    await field.fill("2020-01-02");
    assert.equal(await page.locator("#recordDateStatus").evaluate(n=>n.hidden),false);
    assert.equal(await field.evaluate(n=>n.classList.contains("record-date-historical")),true);
    await field.fill(await page.evaluate(()=>todayShanghai()));
    assert.equal(await page.locator("#recordDateStatus").evaluate(n=>n.hidden),true);
   }
  });
  await run("body-anatomy-map",async()=>{
   await page.locator('.tabs button[data-page="body"]').click();
   await page.evaluate(()=>{
    const row=(id,day,reps)=>({exercise_id:id,session_date:day,exercise:id,reps});
    state.rows=[
     row("lateral_raise",today,12),row("lateral_raise",today,8),
     row("chest_press",today,10),row("prone_leg_curl",today,8),
     row("adductor",today,12),row("abductor",today,8),
     row("chest_press",today,0),row("row",plus(today,-28),8),
     row("unknown_custom",today,8)
    ];window.BodyTraceRenderFeatures();
   });
   const panel=page.locator(".body-schematic-panel");
   assert.equal(await panel.locator(".muscle-person svg").count(),2);
   assert.match(await panel.locator("#muscleMapSummary").innerText(),/6 组有效训练 · 5 个主要肌群/);
   assert.equal(await panel.locator('[data-muscle="三角肌中束"][data-active="true"]').count(),4);
   assert.equal(await panel.locator('[data-muscle="上背肌群"][data-active="true"]').count(),0);
   assert.equal(await panel.locator('[data-muscle="髋内收肌群"][data-active="true"]').count(),2);
   assert.equal(await panel.locator('[data-muscle="髋外展肌群"][data-active="true"]').count(),4);
   await panel.locator(".muscle-legend-btn").filter({hasText:"髋外展肌群"}).click();
   assert.match(await page.locator("#muscleDetail").innerText(),/髋外展肌群 · 最近28天 1 组/);
   assert.equal(await panel.locator('[data-muscle="髋外展肌群"][aria-pressed="true"]').count(),4);
   await panel.locator('[data-muscle="胸大肌"]').first().press("Enter");
   assert.match(await page.locator("#muscleDetail").innerText(),/胸大肌 · 最近28天 1 组/);
   assert.equal(await panel.locator('[data-muscle="胸大肌"][aria-pressed="true"]').count(),2);
   for(const width of [320,390]){
    await page.setViewportSize({width,height:844});
    const boxes=await panel.locator(".muscle-person svg").evaluateAll(nodes=>nodes.map(n=>{
     const r=n.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width};
    }));
    assert.ok(boxes[0].right<boxes[1].left&&boxes[1].right<=width&&boxes.every(b=>b.width>95),
      "Both figures must be legible and side-by-side on a narrow phone");
    if(width===390)await panel.screenshot({path:path.join(out,"body-anatomy-map.png")});
   }
   // The exercise overlay uses the exact same underlying anatomy, not a
   // different simplified silhouette or artificially active unrelated muscles.
   await page.evaluate(()=>openOverviewIllustration("prone_leg_curl","示例动作"));
   const overlay=page.locator("#overviewMuscleOverlay");
   assert.ok(await overlay.isVisible());
   assert.equal(await overlay.locator("svg").count(),2);
   assert.equal(await overlay.locator('[data-active="true"]:not([data-muscle="腘绳肌群"])').count(),0);
   assert.ok(await overlay.locator('[data-muscle="腘绳肌群"][data-active="true"]').count()>0);
   await overlay.locator("#overviewMuscleClose").click();
   assert.ok(await overlay.isHidden());
   await page.evaluate(()=>{state.rows=[];window.BodyTraceRenderFeatures()});
   assert.equal(await panel.locator('[data-active="true"]').count(),0);
   assert.match(await panel.locator("#muscleMapSummary").innerText(),/0 组有效训练/);
  });
  await run("record-history-apply",async()=>{
   await page.setViewportSize({width:320,height:680});
   try{
    await page.locator('.tabs button[data-page="record"]').click();
    await page.evaluate(()=>{
     const id=document.getElementById("recordExercise").value;
     if(!id)throw Error("No default exercise");
     const row=(exercise_id,session_date,load_kg,reps,extra={})=>({exercise_id,session_date,load_kg,reps,
      ...(id==="assisted_pullup"||id==="assisted_dip"?{assistance_kg:load_kg}:{}),...extra});
     state.rows=[row(id,"2026-10-10",32,12),row(id,"2026-10-10",37,6),row(id,"2026-10-09",25,10),
      row(id,"2026-10-10",52,0),row("not-the-selected-exercise","2026-10-11",90,12)];
     document.getElementById("recordKg").value="21";
     document.getElementById("recordReps").value="14";
     window.__historySaves=0;
     window.BodyTraceNative.saveBatch=()=>window.__historySaves++;
    });
    const opener=page.locator("#recordOpenHistory"),r=page.locator("#recordRestoreMax");
    const rb=await r.boundingBox(),ob=await opener.boundingBox();
    assert.ok(ob.x>=rb.x+rb.width&&ob.x+ob.width<=320,"R and O must be next to each other on a narrow phone");
    const dialog=page.locator("#recordHistoryDialog");
    await opener.click();
    assert.ok(await dialog.isVisible());
    assert.equal(await dialog.locator(".record-history-set").count(),3);
    await dialog.getByRole("button",{name:"关闭"}).click();
    assert.equal(await page.locator("#recordKg").inputValue(),"21","closing must not apply a set");
    await opener.click();
    await dialog.getByRole("button",{name:/37 kg × 6 次/}).click();
    assert.equal(await dialog.isVisible(),false);
    assert.equal(await page.locator("#recordKg").inputValue(),"37");
    assert.equal(await page.locator("#recordReps").inputValue(),"6");
    assert.equal(await page.evaluate(()=>window.__historySaves),0);
    await page.evaluate(()=>{state.rows=[];});
    await opener.click();
    assert.match(await dialog.innerText(),/还没有可应用/);
    await dialog.getByRole("button",{name:"关闭"}).click();
   }finally{await page.setViewportSize({width:390,height:844});}
  });
  await run("gym-change-trends",async()=>{
   await page.locator('.tabs button[data-page="home"]').click();
   const [a,b,change,c]=await page.evaluate(()=>[-27,-20,-18,0].map(n=>plus(today,n)));
   const row=(exercise_id,session_date)=>({exercise_id,session_date,reps:6,load_kg:12,
    exercise_region:exercise_id==="chest_press"?"胸":"腿"});
   const workouts=[row("leg_press",a),row("leg_press",b),row("leg_press",c),
    row("chest_press",change),row("chest_press",c),row("leg_extension",a),row("leg_extension",b),row("abductor",c)];
   const load=snapshot=>page.evaluate(s=>window.bodyTraceReceive({type:"data",cached:true,...s}),snapshot);
   const view_model={view_schema_version:1,workouts,gym_changes:[change,change,a,"2031-02-31",null]};
   await load({view_model});
   const shared=page.locator("#regionTrendGrid svg"),card=page.locator('[data-exercise-id="leg_press"].strength-exercise-card');
   const checkLine=async(plot,x)=>{
    const line=plot.locator(".gym-change-line");
    assert.equal(await line.count(),1);
    assert.equal(await line.getAttribute("data-date"),change);
    assert.ok(await line.getAttribute("stroke-dasharray"));
    assert.equal(await line.getAttribute("x1"),await line.getAttribute("x2"));
    assert.ok(Math.abs(Number(await line.getAttribute("x1"))-x)<.01);
    assert.ok(await plot.locator(".gym-change-label").isVisible());
    assert.ok((await plot.locator(".gym-change-label").textContent()).includes(change.slice(5)+" 换健身房"));
   };
   await checkLine(page.locator("#homeTrendSlot"),73+702/3);
   const mounted=await shared.elementHandle();
   await page.locator('.tabs button[data-page="analytics"]').click();
   await checkLine(page.locator("#analyticsTrendSlot"),73+702/3);
   assert.ok(await shared.evaluate((svg,prior)=>svg===prior,mounted));
   await checkLine(card,32+338/3); // same elapsed-time fraction as the overview
   assert.equal(await page.locator("#strengthList .gym-change-line").count(),1);
   for(const [id,count] of [["abductor",1],["chest_press",2],["leg_extension",2]]){
    const item=page.locator('.strength-exercise-card[data-exercise-id="'+id+'"]');
    assert.equal(await item.locator(".strength-visible-point").count(),count);
    assert.equal(await item.locator(".gym-change-line").count(),0);
   }
   assert.equal(await card.locator(".strength-visible-point").count(),3);
   await card.locator(".strength-point-hit").last().click();
   assert.match(await card.locator(".strength-point-detail").textContent(),/12 kg/);
   assert.equal(await shared.locator(".combined-trend-selected-point").count(),1);
   const firstLeg=shared.locator('.combined-trend-point[aria-label^="倒蹬"][aria-label*="'+a+'"]').first();
   await firstLeg.focus();await firstLeg.press("Enter");
   assert.match(await card.locator(".strength-point-detail").textContent(),new RegExp(a));
   assert.match(await page.locator(".combined-trend-selection").textContent(),new RegExp(a+".*指数"));
   await page.locator("#trendAdvancedSettings summary").click();
   await page.locator("#trendStartDate").fill(change);
   assert.equal(await shared.locator(".gym-change-line").count(),0);
   await page.locator('.trend-period[data-period="30"]').click();
   await checkLine(shared,73+702/3);
   await load({view_model:{...view_model,gym_changes:[change,c]}});
   assert.equal(await shared.locator(".gym-change-line").count(),2);
   const days=[{schema_version:2,date:a,workouts:[workouts[0]]},
     {schema_version:2,date:b,gym_change:"true"},{schema_version:2,date:change,gym_change:true},
     {schema_version:2,date:c,workouts:[workouts[2]]}];
   await load({days});
   await checkLine(card,32+338/3);
   await load({days,view_model:{view_schema_version:1,workouts}});
   await checkLine(shared,73+702/3);
   await load({days,view_model:{...view_model,gym_changes:[]}});
   assert.equal(await page.locator(".gym-change-line").count(),0);
   await load({days:[]});
  });
  await run("trend-detail-selection-stays-in-place",async()=>{
   await page.locator('.tabs button[data-page="analytics"]').click();
   const [older,recent]=await page.evaluate(()=>[-8,0].map(n=>plus(today,n)));
   const row=(id,day,kg,region)=>({id:id+"-"+day,exercise_id:id,session_date:day,reps:8,load_kg:kg,exercise_region:region});
   const workouts=[
    row("chest_press",older,8,"胸"),row("leg_press",older,12,"腿"),row("reverse_fly",older,6,"肩"),
    row("reverse_fly",recent,8,"肩"),row("leg_press",recent,16,"腿"),row("chest_press",recent,12,"胸")];
   await page.evaluate(workouts=>{
    window.bodyTraceReceive({type:"data",cached:true,view_model:{view_schema_version:1,workouts}});
    document.getElementById("strengthDetailExpander").open=true;
   },workouts);
   const cards=page.locator("#strengthList .strength-exercise-card");
   const order=()=>cards.evaluateAll(items=>items.map(e=>e.dataset.exerciseId));
   const card=id=>page.locator('#strengthList .strength-exercise-card[data-exercise-id="'+id+'"]');
   // Clearing from the main plot restores recent order before we exercise the lower chart.
   const main=page.locator("#regionTrendGrid svg");
   await main.click({position:{x:2,y:2}});
   const original=await order();
   assert.equal(original.length,3);
   const lower=card(original[2]),plot=lower.locator(".feature-chart svg");
   await plot.scrollIntoViewIfNeeded();
   const viewport=()=>plot.evaluate(e=>({top:e.getBoundingClientRect().top,scrollY:window.scrollY}));
   const before=await viewport();
   await lower.locator(".strength-point-hit").first().click();
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   assert.deepEqual(await order(),original,"A detailed point must not move its exercise card");
   const after=await viewport();
   assert.ok(Math.abs(after.top-before.top)<=3,"Detail chart left the viewport: "+JSON.stringify({before,after}));
   assert.match(await lower.locator(".strength-point-detail").textContent(),new RegExp(older));
   assert.equal(await main.locator(".combined-trend-selected-point").count(),1,"Detail point must still link to the main plot");
   const oldButtons=lower.locator(".strength-recent-set");
   await oldButtons.first().click();
   assert.deepEqual(await order(),original,"Recent history buttons must not promote their exercise");
   // Main graph activation, unlike a detail tap, promotes and selects the associated card.
   const selectedCurve=main.locator('.combined-trend-point[aria-label^="反向蝴蝶机"]').first();
   await selectedCurve.focus();await selectedCurve.press("Enter");
   assert.equal((await order())[0],"reverse_fly","Main graph must promote the chosen action");
   const pinned=await order(),other=card(pinned[2]);
   await other.locator("svg").first().scrollIntoViewIfNeeded();
   await other.locator(".strength-point-hit").first().click();
   assert.deepEqual(await order(),pinned,"Choosing another detail must leave the explicit main pin intact");
   await main.click({position:{x:2,y:2}});
   assert.deepEqual(await order(),original,"Main empty area restores original recent order");
   await page.evaluate(()=>window.bodyTraceReceive({type:"data",cached:true,days:[]}));
  });
  await run("segmented-calendar-trend-axis",async()=>{
   await page.locator('.tabs button[data-page="analytics"]').click();
   const [first,before,change,after,last]=await page.evaluate(()=>[-180,-19,-18,-17,0].map(n=>plus(today,n)));
   const row=(day,i,reps=3)=>({id:"fixture-"+i,exercise_id:"leg_press",session_date:day,reps,load_kg:7,exercise_region:"腿"});
   const workouts=[row(first,0),...Array.from({length:9},(_,i)=>row(before,i+1,i===8?0:3)),row(change,10),row(after,11),...Array.from({length:7},(_,i)=>row(last,12+i))];
   await page.evaluate(snapshot=>window.bodyTraceReceive({type:"data",cached:true,view_model:snapshot}),
    {view_schema_version:1,workouts,gym_changes:[change]});
   const card=page.locator('.strength-exercise-card[data-exercise-id="leg_press"]'),chart=card.locator("svg");
   const dots=chart.locator(".strength-visible-point");
   const actual=await dots.evaluateAll(nodes=>nodes.map(n=>({date:n.dataset.date,x:Number(n.getAttribute("cx"))})));
   await page.locator('.trend-period[data-period="all"]').click();
   const offset=day=>{
    const n=(Date.parse(day)-Date.parse(first))/86400000;
    return n<=161?n*7/161:7+n-161;
   };
   const expected=day=>32+338*offset(day)/26;
   const shared=page.locator("#regionTrendGrid svg");
   for(const plot of [chart,shared]){
    const folds=plot.locator(".trend-axis-fold");
    assert.equal(await folds.count(),1);
    assert.equal(await folds.getAttribute("data-days"),"160");
    assert.equal(await folds.getAttribute("data-from"),first);
    assert.equal(await folds.getAttribute("data-to"),before);
   }
   const overview=await shared.locator(".combined-trend-point").evaluateAll(nodes=>nodes.map(n=>({day:n.dataset.date,x:Number(n.getAttribute("cx"))})));
   for(const point of overview)assert.ok(Math.abs(point.x-(73+702*offset(point.day)/26))<.01);
   for(const point of actual)assert.ok(Math.abs(point.x-expected(point.date))<.01);
   const boundary=Number(await chart.locator(".gym-change-line").getAttribute("x1"));
   assert.ok(actual.filter(p=>p.date===before).every(p=>p.x<boundary));
   assert.ok(actual.filter(p=>p.date===change).every(p=>p.x===boundary));
   assert.ok(actual.find(p=>p.date===before).x-actual[0].x<338/3);
   assert.ok(actual.filter(p=>p.date===after).every(p=>p.x>boundary));
   for(const tick of await chart.locator(".trend-date-tick").evaluateAll(nodes=>nodes.map(n=>({date:n.dataset.date,x:Number(n.getAttribute("x"))}))))
    assert.ok(Math.abs(tick.x-expected(tick.date))<.01);
   const hit=chart.locator('.strength-point-hit[data-date="'+before+'"]').first();
   await hit.focus();await hit.press("Enter");
   assert.match(await card.locator(".strength-point-detail").innerText(),new RegExp(before));
   const groups=card.locator(".strength-day-set");
   assert.equal(await groups.count(),9);
   await groups.nth(8).click();
   assert.match(await card.locator(".strength-point-detail").innerText(),/未完成/);
   assert.equal(await groups.nth(8).getAttribute("aria-pressed"),"true");
   assert.equal(await card.locator(".strength-edit-action").isEnabled(),true);
   await page.locator('.trend-period[data-period="30"]').click();
   await page.evaluate(()=>window.bodyTraceReceive({type:"data",cached:true,days:[]}));
  });
  await run("assisted-trend-direction",async()=>{
   await page.locator('.tabs button[data-page="analytics"]').click();
   await page.evaluate(()=>{
    const workout=(exercise_id,exercise_region,offset,w,reps)=>({exercise_id,exercise_region,
     session_date:plus(today,offset),assistance_kg:w,reps});
    const rows=[...["assisted_dip","assisted_pullup"].flatMap((id,i)=>[
     workout(id,i?"背":"胸",-5,80,5),workout(id,i?"背":"胸",-4,60,8),
     workout(id,i?"背":"胸",-3,90,0),workout(id,i?"背":"胸",-2,40,4)
    ])];
    window.bodyTraceReceive({type:"data",cached:true,view_model:{view_schema_version:1,workouts:rows}});
   });
   for(const id of ["assisted_dip","assisted_pullup"]){
    const card=page.locator('.strength-exercise-card[data-exercise-id="'+id+'"]');
    const chart=card.locator("svg"),points=chart.locator(".strength-visible-point");
    await chart.waitFor();
    assert.match(await chart.getAttribute("aria-label"),/负辅助量/);
    const y=await points.evaluateAll(nodes=>nodes.map(n=>Number(n.getAttribute("cy"))));
    assert.ok(y[2]>y[0]&&y[0]>y[1]&&y[1]>y[3],"failure uses inverted amount and smaller assistance is higher");
    const line=page.locator('.combined-trend-line[data-key="'+id+'|assisted"]');
    const combined=(await line.getAttribute("points")).split(" ").map(p=>Number(p.split(",")[1]));
    assert.equal(combined.length,3,"shared line excludes failed attempt");
    assert.ok(combined[0]>combined[1]&&combined[1]>combined[2],"shared index should rise as assistance drops");
    await card.locator(".strength-point-hit").last().click();
    assert.match(await card.locator(".strength-point-detail").innerText(),/40 kg × 4 次（辅助量）/);
   }
   await page.evaluate(()=>window.bodyTraceReceive({type:"data",cached:true,days:[]}));
  });
  await run("body-lab-trends",async()=>{
   await page.locator('.tabs button[data-page="body"]').click();
   const panel=page.locator("#labPanel"),plot=page.locator("#labPlot");
   assert.equal(await page.locator("#page-body > :last-child").getAttribute("id"),"labPanel");
   assert.equal(await panel.locator("#labEmpty").isVisible(),true);
   const rows=Array.from({length:14},(_,i)=>["L","H","TEST C","TG3"].map((metric,m)=>({
    date:"2031-03-"+String(i+1).padStart(2,"0"),source:"fixture",metric,
    value:[4,1,7,2][m]+(i%4)/5
   }))).flat().reverse();
   const load=data=>page.evaluate(entries=>window.bodyTraceReceive({type:"lab_trends",rows:entries}),data);
   await load(rows.slice(4));
   assert.equal(await panel.locator("#labDate").textContent(),"2031-03-13 · fixture");
   await load(rows);
   assert.equal(await plot.locator("path").count(),4);
   assert.equal(await plot.locator("circle").count(),56);
   assert.equal(await panel.locator("#labDate").textContent(),"2031-03-14 · fixture");
   assert.deepEqual(await panel.locator("#labLegend strong").allTextContents(),["4.20","1.20","7.20","2.20"]);
   for(const width of [320,360,390,430]){
    await page.setViewportSize({width,height:844});
    assert.ok(await panel.evaluate(p=>p.scrollWidth<=p.clientWidth && p.getBoundingClientRect().right<=innerWidth));
   }
   await page.setViewportSize({width:390,height:844});
   await plot.click({position:{x:20,y:78}});
   assert.equal(await panel.locator("#labDate").textContent(),"2031-03-01 · fixture");
   assert.equal(await panel.locator("#labPrev").isDisabled(),true);
   await panel.locator("#labNext").click();
   assert.equal(await panel.locator("#labDate").textContent(),"2031-03-02 · fixture");
   await panel.locator('[data-metric="H"]').click();
   assert.equal(await plot.locator('path[opacity="1"]').count(),1);
   await panel.locator('[data-metric="H"]').click();
   assert.equal(await plot.locator('path[opacity="1"]').count(),4);
   await load(rows);
   assert.equal(await plot.locator("circle").count(),56);
   assert.equal(await panel.locator("#labDate").textContent(),"2031-03-02 · fixture");
   const sync=evt=>page.evaluate(e=>window.bodyTraceReceive({type:"sync_status",...e}),evt);
   const failure="血脂趋势：LAB_VALUE · 第 1 条：目标指标数值格式不合法";
   await sync({state:"partial",last_result:"partial",last_attempt_ms:2000,last_success_ms:1000,
    failure_detail:failure,lab_error:"LAB_VALUE · 第 1 条",lab_last_success_ms:1000});
   assert.match(await panel.locator("#labSyncStatus").textContent(),/LAB_VALUE/);
   assert.match(await page.locator("#lastSyncSettings").textContent(),/血脂趋势：LAB_VALUE/);
   assert.match(await page.locator("#sourceLabel").textContent(),/LAB_VALUE/);
   assert.equal(await plot.locator("circle").count(),56);
   await sync({state:"complete",last_result:"complete",last_attempt_ms:3000,last_success_ms:3000,
    failure_detail:"",lab_error:"",lab_last_success_ms:3000});
   assert.match(await panel.locator("#labSyncStatus").textContent(),/血脂同步成功/);
   assert.ok(!(await page.locator("#lastSyncSettings").textContent()).includes("LAB_VALUE"));
   await load([{...rows[0],source:"<b>fixture</b>"}]);
   assert.equal(await plot.locator("circle").count(),1);
   assert.equal(await panel.locator("#labDate b").count(),0);
   assert.deepEqual(await panel.locator("#labLegend strong").allTextContents(),["—","—","—","2.20"]);
   await load([]);
   assert.equal(await plot.isVisible(),false);
   assert.equal(await panel.locator("#labEmpty").isVisible(),true);
  });
  await run("voice-pitch-live",async()=>{
   await page.locator('.tabs button[data-page="voice"]').click();
   await page.evaluate(()=>{
    window.__emitPitch=(state,extra={})=>window.bodyTraceReceive({type:"voice_lab",mode:"pitch",state,...extra});
    window.BodyTraceNative.voiceLabStart=()=>window.__emitPitch("running");
    window.BodyTraceNative.voiceLabStop=()=>window.__emitPitch("stopped");
   });
   const start=page.locator("#voicePitchStart"),state=page.locator("#voicePitchState");
   const count=()=>page.evaluate(()=>window.BodyTraceVoiceLab.state().pitchPoints);
   await start.click();
   assert.match(await state.innerText(),/采集中/);
   await page.evaluate(()=>window.__emitPitch("pitch_waiting"));
   assert.match(await state.innerText(),/监听中/);
   assert.equal(await count(),0);
   await page.evaluate(()=>window.__emitPitch("pitch_sample",{pitch_hz:440,midi:69}));
   assert.equal(await count(),1);
   assert.equal(await page.locator("#voicePitchHz").innerText(),"440.0 Hz");
   assert.equal(await page.locator("#voicePitchTraces .pitch-sample-label").count(),1);
   await page.evaluate(()=>window.__emitPitch("pitch_waiting"));
   assert.equal(await count(),1);
   assert.equal(await page.locator("#voicePitchStop").isEnabled(),true);
   await page.evaluate(()=>window.__emitPitch("pitch_sample",{pitch_hz:493.9,midi:71}));
   assert.equal(await count(),2);
   assert.equal(await page.locator("#voicePitchHz").innerText(),"493.9 Hz");
   await page.locator("#voicePitchModeStaff").click();
   assert.equal(await page.locator("#voicePitchTraces .pitch-segment-label").count(),2);
   await page.evaluate(()=>window.__emitPitch("error",{message:"麦克风采集已中断（-6）"}));
   assert.match(await page.locator("#voicePitchStatus").innerText(),/采集已中断/);
   assert.equal(await start.isEnabled(),true);
   assert.equal(await count(),2);
   await start.click();
   await page.locator("#voicePitchStop").click();
   assert.equal(await start.isEnabled(),true);
   assert.equal(await count(),2);
  });
  await run("sync-counts",async()=>{
   await page.locator('.tabs button[data-page="sleep"]').click();
   await page.evaluate(()=>{
    window.bodyTraceReceive({type:"pending",count:3,events:[]});
    window.bodyTraceReceive({type:"sleep_sync_counts",pending:5,synced:12});
   });
   assert.equal(await page.locator("#pendingStatus").innerText(),"身体 3");
   assert.equal(await page.locator("#sleepPendingStatus").innerText(),"声音 5");
   await page.evaluate(()=>{
    window.bodyTraceReceive({type:"pending",count:0,events:[]});
    window.bodyTraceReceive({type:"sleep_sync_counts",pending:0,synced:17});
   });
   assert.equal(await page.locator("#pendingStatus").innerText(),"身体 ✓");
   assert.equal(await page.locator("#sleepPendingStatus").innerText(),"声音 ✓");
  });
  await run("sleep-in-progress-overview",async()=>{
   await page.locator('.tabs button[data-page="sleep"]').click();
   await page.evaluate(()=>{
    const native=window.BodyTraceNative;
    window.__recordingMutations=0;
    native.sleepStart=native.sleepStop=native.sleepAnalyze=()=>window.__recordingMutations++;
    window.__liveSeconds=28800;
    window.__timelineReads=[];window.__replays=[];
    window.__refreshTimeline=()=>document.dispatchEvent(new Event("visibilitychange"));
    window.__livePage=(id,from,revision,eventFrom,request)=>{
     const n=id==="short-2"?60:window.__liveSeconds;
     const out={type:"sleep_live_timeline",id,request,sample_count:n,started_ms:1735776000000,
      pcm_idle_ms:window.__pcmIdle??0,snore_metrics:{valid_seconds:28000,snore_seconds:280}};
     if(from<0)return out;
     const start=revision>0&&from>=28800&&n>28800&&revision<2?28799:from,end=Math.min(n,start+1024);
     const scores=Array.from({length:end-start},(_,i)=>{
      const t=start+i;
      if(t===28799)return n>28800?.96:null;
      return t%400>=60&&t%400<80?.8+.08*Math.sin(t):t%11===0?null:0;
     });
     const levels=scores.map((v,i)=>-61+4*Math.sin((start+i)/24)+5*Math.cos((start+i)*3)+v*26);
     const marks=n<100?[]:[
      {kind:"planned",offset_ms:4320000,sound_enabled:true,parameters:{trial_id:"one",direct_repeats:3}},
      {kind:"cue",offset_ms:4321000,detector_offset_ms:4319000,sound_enabled:true,parameters:{trial_id:"one"}},
      ...(n>28800?[{kind:"execution_completed",offset_ms:4325000,parameters:{trial_id:"one",completed_sound_copies:2}}]:[])];
     return {...out,from_second:start,to_second:end,revision:n>28800?2:1,
      levels_dbfs:levels,peak_levels_dbfs:levels.map(v=>v+12),short_levels_dbfs:levels.map(v=>v+5),
      ai_snore_scores:scores,ai_speech_scores:scores.map(()=>0),
      live_loudness_limit_dbfs:levels.map((_,i)=>-50+3*Math.sin((start+i)/25)),
      feedback_from:eventFrom,feedback_total:marks.length,feedback_events:marks.slice(eventFrom),feedback_journal_version:1};
    };
    native.sleepLiveTimeline=(...args)=>{
     window.__timelineReads.push(args);
     if(!window.__dropSleepFrames)window.bodyTraceReceive(window.__livePage(...args));
    };
    native.sleepReplaySettingsForPreview=()=>JSON.stringify({window:20,count:4,ai:.6,rise:6,repeat:60});
    native.sleepReplayPreview=()=>{throw Error("live must not call the synchronous historical simulator");};
    window.__completeReplay=(id,params,n,request)=>{
     for(let from=0;from<n;from+=1024){
      const end=Math.min(n,from+1024);
      window.bodyTraceReceive({type:"sleep_live_replay",id,request,through_second:n,from_second:from,to_second:end,
       limits:Array(end-from).fill(-50),floors:Array(end-from).fill(-56),hits:from===0?[26]:[],
       markers:from===0?[{second:26,planned_sound_copies:1}]:[]});
     }
    };
    native.sleepLiveReplay=(...args)=>{window.__replays.push(args);if(!window.__deferReplay)window.__completeReplay(...args);};
    window.bodyTraceReceive({type:"sleep_status",recording:true,active_id:"ongoing-smoke",sessions:[]});
   });
   const state=()=>page.evaluate(()=>window.BodyTraceSleepVisual.state());
   const zoom=async size=>{
    await page.locator('[data-sleep-zoom="'+size+'"]').click();
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   };
   const poll=()=>page.evaluate(()=>window.__refreshTimeline());
   const chart=page.locator("#sleepWaveCanvas");
   await chart.waitFor({state:"visible"});
   assert.equal(await page.locator("#sleepOvernightGraph,#sleepFeedbackTab").count(),0);
   assert.equal((await state()).span,28800);
   assert.equal((await state()).events,72);
   await expectVisibleText("#sleepStatus",/录音中.*8小时00分00秒/);
   await expectVisibleText("#sleepReplaySummary",/模拟 1次 .*实际 1次 .*1未确认/);
   await expectVisibleText("#sleepDensityLegend",/鼾声密度/);
   await expectVisibleText("#sleepRecordedLoudnessLegend",/当晚实记门槛/);
   assert.equal(await page.evaluate(()=>window.__replays.length),1);
   assert.equal(await page.evaluate(()=>window.__timelineReads[0][1]),0);
   assert.equal(await page.locator("#sleepPlayTop").isDisabled(),true);
   const completeHeight=await chart.evaluate(n=>n.getBoundingClientRect().height);
   await page.locator("#sleepChartLayers summary").click();
   await page.locator("#sleepLayerAi").uncheck();
   await page.waitForFunction(h=>document.getElementById("sleepWaveCanvas").getBoundingClientRect().height<h,completeHeight);
   await page.locator("#sleepAllLayers").click();
   await page.locator("#sleepChartLayers summary").click();
   await page.waitForFunction(h=>Math.abs(document.getElementById("sleepWaveCanvas").getBoundingClientRect().height-h)<.5,completeHeight);
   await zoom(3600);assert.equal((await state()).start,25200);
   await zoom(600);assert.equal((await state()).start,28200);
   await expectVisibleText("#sleepDensityLegend",/\u9f3e\u58f0\u5bc6\u5ea6/);
   await zoom(60);assert.equal((await state()).start,28740);
   await expectVisibleText("#sleepDensityLegend",/\u9f3e\u58f0\u5bc6\u5ea6/);
   assert.equal(await chart.evaluate(n=>n.style.height),"433px","Zoom keeps density layer and chart geometry");
   const densityPixels=()=>chart.evaluate(n=>{const row=n.getContext("2d").getImageData(0,n.height-223,n.width,1).data;
    let hits=0;for(let i=0;i<row.length;i+=4)if(row[i]>150&&row[i+1]<160&&row[i+2]>120)hits++;return hits;});
   await page.evaluate(()=>{window.__liveSeconds+=2;});
   await page.waitForFunction(()=>window.BodyTraceSleepVisual.state().seconds===28802);
   assert.equal((await state()).start,28742,"tail follows the recording on the real two-second poll");
   await expectVisibleText("#sleepReplaySummary",/模拟 .*至 16:00:00/);
   assert.equal(await page.evaluate(()=>window.__replays.length),1,"no replay on a normal page append");
   await page.evaluate(()=>window.BodyTraceSleepVisual.setCursor(28799));
   await expectVisibleText("#sleepWaveSelection",/AI 0.960/);
   assert.ok(await densityPixels()>0,"The actual Canvas renders the newly arrived snore hit in minute detail");
   await chart.screenshot({path:path.join(out,"sleep-density-minute.png")});
   await zoom("all");
   await expectVisibleText("#sleepReplaySummary",/实际 1次 \/ 2遍/);
   await page.locator("#sleepInterventionTimes summary").click();
   await page.locator("#sleepInterventionList button").first().click();
   await expectVisibleText("#sleepCueDetails",/原计划 ×3.*实播 ×2/);
   const held=await state();
   assert.equal(held.span,60);
   await page.evaluate(()=>{window.__liveSeconds+=2;window.__refreshTimeline();});
   assert.equal((await state()).start,held.start,"do not steal a deliberately held view");
   assert.equal((await state()).cursor,held.cursor);
   await zoom("all");
   assert.equal((await state()).span,28804);
   const replayRows=page.locator("#sleepReplayList .sleep-recorded-feedback-row");
   const liveActual=replayRows.filter({hasText:/实际/});
   const liveSimulated=replayRows.filter({hasText:/模拟/});
   assert.equal(await liveActual.count(),1);assert.equal(await liveSimulated.count(),1);
   await page.evaluate(()=>{window.__deferReplay=true;});
   if(!await page.locator("#sleepReplayControls").evaluate(n=>n.open))await page.locator("#sleepReplayControls summary").click();
   await page.locator("#sleepReplayAI").fill("0.68");
   await page.waitForFunction(()=>document.getElementById("sleepReplaySummary").textContent.includes("计算中"));
   await expectVisibleText("#sleepReplaySummary",/模拟 计算中.*实际 1次 \/ 2遍/);
   assert.equal(await page.evaluate(()=>window.__replays.length),2);
   assert.equal(await liveActual.count(),1,"actual intervention stays in the list during live recompute");
   assert.equal(await liveSimulated.count(),0,"old simulated row is dropped while the new parameters are pending");
   assert.ok(await liveActual.getByRole("button",{name:"回听"}).isDisabled(),"live history remains read-only");
   await page.evaluate(()=>window.__completeReplay(...window.__replays[0]));
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   await expectVisibleText("#sleepReplaySummary",/计算中/);
   assert.equal(await liveSimulated.count(),0,"late result for the old request cannot repopulate history");
   await page.evaluate(()=>{const [id,,n,request]=window.__replays.at(-1);
    window.bodyTraceReceive({type:"sleep_live_replay",id,request,through_second:n,error:"fixture failure"});});
   await page.waitForFunction(()=>document.getElementById("sleepReplaySummary").textContent.includes("重算失败"));
   await expectVisibleText("#sleepReplaySummary",/重算失败.*实际 1次 \/ 2遍/);
   assert.equal(await liveActual.count(),1);assert.equal(await liveSimulated.count(),0);
   await page.evaluate(()=>{window.__deferReplay=false;});
   await page.locator("#sleepReplayLoad").click();
   assert.equal(await page.evaluate(()=>window.__replays.length),3);
   await page.waitForFunction(()=>document.getElementById("sleepReplaySummary").textContent.includes("模拟 1次"));
   await expectVisibleText("#sleepReplaySummary",/模拟 1次 .* 实际 1次 \/ 2遍/);
   assert.equal(await liveActual.count(),1);assert.equal(await liveSimulated.count(),1);
   assert.equal(await page.evaluate(()=>window.__recordingMutations),0);
   await page.evaluate(()=>{window.__pcmIdle=15000;});await poll();
   await expectVisibleText("#sleepStatus",/未写入新音频/);
   await page.evaluate(()=>{
    window.__dropSleepFrames=true;
    window.__realSleepNow=Date.now;
    Date.now=()=>window.__realSleepNow()+15000;
   });
   await poll();
   await expectVisibleText("#sleepStatus",/不能判断录音/);
   await page.evaluate(()=>{
    window.__dropSleepFrames=false;window.__pcmIdle=0;Date.now=window.__realSleepNow;
   });
   await poll();
   await expectVisibleText("#sleepStatus",/录音中/);
   await page.locator("#sleepFeedbackControls summary").first().click();
   assert.equal(await page.locator("#sleepFeedbackPanel").isVisible(),true);
   assert.equal(await page.locator("#sleepMicStart").isVisible(),false);
   await page.locator("#sleepMetricsTab").click();
   assert.equal(await chart.isVisible(),false);
   assert.equal(await page.locator("#sleepStart").isVisible(),false);
   await page.locator("#sleepBrowserTab").click();
   assert.equal(await page.locator("#sleepStart").isVisible(),true);
   assert.equal(await page.evaluate(()=>window.__recordingMutations),0);
   assert.equal(await page.locator("#sleepStart").getAttribute("aria-label"),"停止并保存录音");
   assert.equal(await page.locator("#sleepStop").count(),0);
   await page.locator("#sleepStart").click();
   assert.equal(await page.evaluate(()=>window.__recordingMutations),1);
   await page.evaluate(()=>{
    const native=window.BodyTraceNative;
    native.sleepReadCachedForView=(id,t,m,g,request)=>{
     const levels=Array(28805).fill(-60);
     window.bodyTraceReceive({type:"sleep_analysis",id,cache_request:request,started_ms:1735776000000,
      levels_dbfs:levels,peak_levels_dbfs:levels,short_levels_dbfs:levels,ai_snore_scores:levels.map(()=>0),events:[]});
    };
    native.sleepReplayPreview=()=>JSON.stringify({markers:[],hits:[],limits:[],floors:[]});
    window.bodyTraceReceive({type:"sleep_recording_finished",id:"ongoing-smoke",saved:true});
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[{id:"ongoing-smoke",status:"completed",
     started_ms:1735776000000,duration_ms:28805000,levels_cached:true}]});
    delete native.sleepReadCachedForView;
   });
   assert.equal(await chart.isVisible(),true);
   assert.equal((await state()).id,"ongoing-smoke");
   assert.equal((await state()).span,28805,"same visible chart takes the finalized cache");
   assert.equal(await page.locator("#sleepPlayTop").isEnabled(),true);
   assert.equal(await page.evaluate(()=>window.__recordingMutations),1);
   await page.evaluate(()=>window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[]}));
  });
  await run("sleep-interruption-resume",async()=>{
   const button=page.locator("#sleepRecover");
   await page.evaluate(()=>{
    const n=window.BodyTraceNative;
    window.__recActions=[];
    n.sleepRecover=id=>window.__recActions.push(id);
    window.__recoveryReads=[];
    n.sleepReadCachedForView=(id,t,m,g,req)=>window.__recoveryReads.push({id,req});
    n.sleepStart=n.sleepStop=()=>window.__recActions.push("unexpected");
    window.__pendingNight={id:"broken-1",started_ms:1735776000000,status:"interrupted",
     recovery_pending:true,live_cache_available:true,source:"local-microphone",duration_ms:7200000,bytes:1000000};
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[window.__pendingNight]});
   });
   assert.equal(await button.isVisible(),true);
   assert.deepEqual(await page.evaluate(()=>window.__recActions),[],"no automatic microphone restart");
   await button.click();
   assert.deepEqual(await page.evaluate(()=>window.__recActions),["broken-1"],"button opens the matching native choice only");
   await page.evaluate(()=>{
    const n=window.BodyTraceNative;
    window.__oldTimeline=n.sleepLiveTimeline;
    n.sleepLiveTimeline=(...args)=>window.bodyTraceReceive({...window.__livePage(...args),
     recording_breaks_v1:[{offset_ms:7200000,gap_ms:1800000}]});
    window.__liveSeconds=7260;
    window.bodyTraceReceive({type:"sleep_resuming",id:"broken-1"});
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[window.__pendingNight]});
    window.bodyTraceReceive({type:"sleep_status",recording:true,active_id:"broken-1",sessions:[window.__pendingNight]});
    window.bodyTraceReceive({type:"sleep_cache_error",id:"broken-1",cache_request:window.__recoveryReads[0].req});
   });
   await page.waitForFunction(()=>window.BodyTraceSleepVisual.state().span===7260);
   assert.equal(await button.isVisible(),false);
   assert.equal(await page.locator("#sleepSessionSelect option").count(),1);
   assert.match(await page.locator("#sleepTimeModeHint").textContent(),/10:00:00.*10:30:00.*00:30:00/);
   assert.equal(await page.evaluate(()=>window.BodyTraceSleepVisual.formatTime(7200,"broken-1")),"10:30:00");
   assert.equal(await page.evaluate(()=>window.BodyTraceSleepVisual.formatTime(7199,"broken-1")),"09:59:59");
    assert.equal(await page.evaluate(()=>window.BodyTraceSleepVisual.state().wallSpan),9060,"recovered recorder wall axis includes the half-hour gap");
    await page.locator("#sleepWaveCanvas").screenshot({path:path.join(out,"sleep-wall-clock-gap.png")});
   assert.equal(await page.locator("#sleepPlayTop").isDisabled(),true);
   await page.evaluate(()=>{
    window.BodyTraceNative.sleepLiveTimeline=window.__oldTimeline;
    delete window.BodyTraceNative.sleepRecover;
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[{...window.__pendingNight,
     recovery_pending:false,status:"completed"}]});
   });
   assert.equal(await button.isVisible(),false);
   assert.equal(await page.evaluate(()=>window.__recoveryReads.length),2,"request fresh saved chart after same-ID continuation");
   await page.evaluate(()=>{
    delete window.BodyTraceNative.sleepReadCachedForView;
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[]});
   });
  });
  await run("sleep-start-during-history-read",async()=>{
   const button=page.locator("#sleepStart");
   try{
    await page.evaluate(()=>{
     window.__historyReads=window.__starts=window.__stops=0;
     Object.assign(window.BodyTraceNative,{
      sleepReadCached:()=>window.__historyReads++,
      sleepStart:()=>window.__starts++,sleepStop:()=>window.__stops++
     });
     window.__waiting={type:"sleep_status",recording:false,sessions:[
      {id:"cached-night",status:"completed",levels_cached:true,duration_ms:10000,started_ms:1735689600000}]};
     window.bodyTraceReceive(window.__waiting);
    });
    assert.equal(await page.evaluate(()=>window.__historyReads),1);
    assert.equal(await page.locator("#sleepAnalyze").textContent(),"读取结果…");
    assert.equal(await button.isEnabled(),true,"history read must not disable record");
    await button.click();
    await page.evaluate(()=>window.bodyTraceReceive(window.__waiting));
    assert.equal(await page.locator("#sleepStatus").isVisible(),true);
    assert.match(await page.locator("#sleepStatus").textContent(),/启动录音/);
    assert.equal(await button.isDisabled(),true);
    await page.evaluate(()=>window.bodyTraceReceiveFeedback({type:"sleep_feedback_error",message:"麦克风启动失败"}));
    assert.match(await page.locator("#sleepStatus").textContent(),/麦克风启动失败/);
    await button.click();
    await page.evaluate(()=>window.bodyTraceReceive({type:"error",message:"睡眠录音分析结果读取失败：测试"}));
    assert.equal(await button.isDisabled(),true,"cache failure does not cancel a pending start");
    assert.notEqual(await page.locator("#sleepAnalyze").textContent(),"读取结果…");
    await page.evaluate(()=>window.bodyTraceReceive({type:"sleep_start_cancelled"}));
    assert.equal(await button.isEnabled(),true);
    await button.click();
    await page.evaluate(()=>window.bodyTraceReceive({type:"sleep_start_failed",message:"麦克风授权被拒绝，未启动录音"}));
    assert.match(await page.locator("#sleepStatus").textContent(),/授权被拒绝/);
    await page.evaluate(()=>window.bodyTraceReceive(window.__waiting));
    await button.click();
    assert.equal(await page.evaluate(()=>window.__starts),4);
    await page.evaluate(()=>window.bodyTraceReceiveFeedback({type:"sleep_feedback_status",recording:true,active_id:"new-night"}));
    assert.equal(await button.getAttribute("aria-label"),"停止并保存录音");
    await button.click();
    assert.equal(await page.evaluate(()=>window.__stops),1);
    await page.evaluate(()=>window.bodyTraceReceive({...window.__waiting,recording:false,analysis_running:true,analysis_id:"cached-night"}));
    assert.equal(await button.isDisabled(),true,"actual analysis must still block start");
   }finally{
    await page.evaluate(()=>{
     delete window.BodyTraceNative.sleepReadCached;
     window.bodyTraceReceive(window.__waiting);
     window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[]});
    });
   }
  });
  await run("sleep-one-list-while-recording",async()=>{
   const select=page.locator("#sleepSessionSelect"),button=page.locator("#sleepStart");
   const live=page.locator("#sleepOvernightMark"),chart=page.locator("#sleepVisualization");
   const chartState=()=>page.evaluate(()=>window.BodyTraceSleepVisual.state());
   const sendCache=(index,count=7200)=>page.evaluate(([index,count])=>window.__cacheReply(index,count),[index,count]);
   try{
    await page.evaluate(()=>{
     document.getElementById("sleepFeedbackControls").open=false;
     const native=window.BodyTraceNative,actions=window.__recorderActions=[],reads=window.__cacheReads=[];
     window.__priorOverview=native.sleepLiveTimeline;
     for(const name of ["sleepStart","sleepStop","sleepAnalyze","sleepPlay","sleepPlaySequence","sleepMicMonitorStart","sleepMicMonitorStop"])
      native[name]=()=>actions.push(name);
     native.sleepReadCachedForView=(id,threshold,min,gap,request)=>reads.push({id,request});
     native.sleepReplaySettingsForPreview=()=>JSON.stringify({window:20,count:4,ai:.6,rise:6,repeat:60});
     native.sleepReplayPreview=()=>JSON.stringify({markers:[],hits:[],limits:[],floors:[]});
     window.__cacheReply=(index,n)=>{
      const {id,request}=reads[index];
      const scores=Array.from({length:n},(_,i)=>i%400>=60&&i%400<80?.8+.08*Math.sin(i):.02);
      const levels=scores.map((v,i)=>-62+3*Math.sin(i/80)+4*Math.sin(i/7)+23*v);
      window.bodyTraceReceive({type:"sleep_analysis",id,cache_request:request,
       started_ms:1735689600000,date_basis:"recorded_at",analysis_source:"live_pcm",
       levels_dbfs:levels,peak_levels_dbfs:levels,short_levels_dbfs:levels,ai_snore_scores:scores,
       live_loudness_limit_dbfs:levels.map((_,i)=>-52+2*Math.sin(i/130)),events:[]});
     };
     window.__liveSeconds=28800;
     const old={id:"yesterday",status:"completed",levels_cached:true,duration_ms:7200000,started_ms:1735689600000,bytes:24000000,
      snore_metrics:{valid_seconds:7200,snore_seconds:360}};
     window.__oldRows=[old,{...old,id:"older",started_ms:1735603200000},
      {id:"unscored",status:"interrupted",duration_ms:45000,started_ms:1735516800000}];
     window.__today={id:"today",started_ms:1735776000000,status:"recording"};
     window.__list=()=>window.bodyTraceReceive({type:"sleep_status",recording:true,active_id:"today",
      sessions:[window.__today,...window.__oldRows]});
     window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:window.__oldRows});
    });
    await button.click();
    await page.evaluate(()=>window.bodyTraceReceiveFeedback({type:"sleep_feedback_status",recording:true,
     active_id:"today",active_started_ms:1735776000000,microphone_active:true}));
    await live.waitFor({state:"visible"});
    assert.equal(await live.isVisible(),true,"fast recorder broadcast precedes the disk listing");
    await sendCache(0);
    await page.evaluate(()=>window.__list());
    assert.equal(await page.locator("#sleepTimelineLive,#sleepTimelineHistory,#sleepTimelineMode").count(),0);
    assert.equal(await select.inputValue(),"today");
    assert.deepEqual(await select.locator("option").evaluateAll(options=>options.map(o=>o.value)),
      ["today","yesterday","older","unscored"]);
    assert.match(await select.locator('option[value="today"]').textContent(),/录音中.*2025.*08:00/);
    await page.locator("#sleepWaveCanvas").waitFor({state:"visible"});
    assert.equal((await chartState()).id,"today");
    assert.equal((await chartState()).span,28800);
    await expectVisibleText("#sleepStatus",/录音中.*8小时00分00秒/);
    await expectVisibleText("#sleepNightQuickSnore",/04分40秒.*1.0%/);
    await expectVisibleText("#sleepDensityLegend",/鼾声密度/);
    assert.equal((await chartState()).events,72,"AI scored candidate periods on the complete shared renderer");
    await page.locator("#toast").waitFor({state:"hidden"});
    await page.screenshot({path:path.join(out,"sleep-active.png")});
    await select.selectOption("yesterday");
    await sendCache(1);
    await page.evaluate(()=>window.__list());
    assert.equal(await live.isVisible(),false);
    assert.equal(await chart.isVisible(),true);
    assert.equal((await chartState()).id,"yesterday");
    assert.equal((await chartState()).span,7200);
    assert.equal((await chartState()).events,18);
    await expectVisibleText("#sleepNightQuickSnore",/06分00秒.*5.0%/);
    await expectVisibleText("#sleepStatus",/录音中.*8小时/);
    await expectVisibleText("#sleepReadOnlyHint",/避免录入回放声/);
    assert.equal(await button.getAttribute("aria-label"),"停止并保存录音");
    for(const id of ["sleepPlayTop","sleepPlaySelection"]){
     assert.equal(await page.locator("#"+id).isDisabled(),true);
     assert.match(await page.locator("#"+id).innerText(),/不可回听/);
    }
    await page.screenshot({path:path.join(out,"sleep-yesterday.png")});
    await page.locator('[data-sleep-zoom="600"]').click();
    await page.evaluate(()=>{window.__liveSeconds+=2;document.dispatchEvent(new Event("visibilitychange"));});
    await expectVisibleText("#sleepStatus",/8小时00分02秒/);
    assert.equal((await chartState()).span,600,"live heartbeats must not reset the viewed chart");
    await select.selectOption("unscored");
    assert.equal(await chart.isVisible(),false,"no previous waveform under an uncached selection");
    await expectVisibleText("#sleepAnalyzeHint",/没有缓存/);
    await select.selectOption("older");
    await select.selectOption("today");
    await sendCache(2);
    await live.waitFor({state:"visible"});
    assert.equal(await live.isVisible(),true,"the picker works while cache reads are pending");
    assert.equal((await chartState()).id,"today");
    assert.equal((await chartState()).seconds,28802);
    await select.selectOption("yesterday");
    await select.selectOption("older");
    await select.selectOption("yesterday");
    await sendCache(4,240);
    await sendCache(3,300);
    assert.equal(await chart.isVisible(),false,"both wrong-ID and old same-ID replies are rejected");
    await sendCache(5);
    assert.equal((await chartState()).seconds,7200);
    await page.evaluate(()=>{
     window.bodyTraceReceive({type:"sleep_cache_error",id:"yesterday",cache_request:window.__cacheReads[3].request,message:"stale"});
     window.bodyTraceReceiveFeedback({type:"sleep_feedback_status",recording:true,active_id:"today",microphone_active:true});
     window.__list();
    });
    assert.equal(await select.inputValue(),"yesterday");
    assert.deepEqual(await page.evaluate(()=>window.__recorderActions),["sleepStart"]);
    await button.click();
    await page.evaluate(()=>{
     window.bodyTraceReceive({type:"sleep_recording_finished",id:"today",saved:true,duration_ms:28802000});
     window.bodyTraceReceiveFeedback({type:"sleep_feedback_status",recording:false,active_id:""});
     window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[
      {...window.__today,status:"completed",duration_ms:28802000,levels_cached:true},...window.__oldRows]});
    });
    assert.equal(await select.inputValue(),"yesterday","finalization must not steal yesterday's selection");
    assert.equal((await chartState()).id,"yesterday");
    assert.equal(await page.locator("#sleepPlayTop").isEnabled(),true);
    assert.equal(await page.locator("#sleepReadOnlyHint").isVisible(),false);
    assert.deepEqual(await page.evaluate(()=>window.__recorderActions),["sleepStart","sleepStop"]);
    // Start again while intentionally viewing a previous night. Even if the
    // recorder is replaced before an idle broadcast, keep viewing that night.
    await button.click();
    await page.evaluate(()=>{
     for(const active_id of ["short-1","short-2"])window.bodyTraceReceiveFeedback({
      type:"sleep_feedback_status",recording:true,active_id,microphone_active:true});
    });
    assert.equal(await select.inputValue(),"yesterday");
    assert.equal(await select.locator('option[value="short-2"]').count(),1);
    await select.selectOption("short-2");
    await button.click();
    assert.equal(await button.isDisabled(),true);
    await page.evaluate(()=>{
     document.getElementById("sleepStart").click();
     document.dispatchEvent(new Event("visibilitychange"));
    });
    await expectVisibleText("#sleepStatus",/正在停止并保存/);
    assert.deepEqual(await page.evaluate(()=>window.__recorderActions),["sleepStart","sleepStop","sleepStart","sleepStop"]);
    await page.evaluate(()=>{
     window.bodyTraceReceive({type:"sleep_recording_finished",id:"short-2",saved:true});
     window.bodyTraceReceiveFeedback({type:"sleep_feedback_status",recording:false,active_id:""});
     window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:window.__oldRows});
     window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[
      {...window.__today,id:"short-2",status:"completed",duration_ms:60000,levels_cached:true},...window.__oldRows]});
    });
    await sendCache(6,60);
    assert.equal(await select.inputValue(),"short-2","a scan predating a short recording cannot lose the new selection");
    assert.equal((await chartState()).id,"short-2");
   }finally{
    await page.evaluate(()=>{
     const native=window.BodyTraceNative;
     delete native.sleepReadCachedForView;
     delete native.sleepReplaySettingsForPreview;
     delete native.sleepReplayPreview;
     native.sleepLiveTimeline=window.__priorOverview;
     window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[]});
    });
   }
  });
  async function expectVisibleText(selector,pattern){
   const target=page.locator(selector);
   // A visible chart caption can still show the preceding frame. Wait for
   // the expected rendered text, not merely for the element to exist.
   await target.filter({hasText:pattern}).waitFor({state:"visible"});
   assert.match(await target.innerText(),pattern);
  }
  await run("sleep-recording-summary-and-test-shortcut",async()=>{
   await page.locator('.tabs button[data-page="sleep"]').click();
   await page.evaluate(()=>{
    const native=window.BodyTraceNative,calls=window.__sleepTests=[];
    native.sleepMicMonitorStart=()=>calls.push("mic");
    native.sleepFlipStatus=()=>calls.push("status");
    native.sleepFlipStart=()=>calls.push("start");
    native.sleepFlipCancel=()=>calls.push("cancel");
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[
     {id:"summary-fixture",status:"completed",duration_ms:7300000,started_ms:1735689600000,
      snore_metrics:{valid_seconds:7200,snore_seconds:360},comparison_metrics:{valid_seconds:7100,snore_seconds:300},
      recording_end_v1:{v:1,stop_origin:"app_button",reason:"user_stop",pcm_ms:7299000,audio_finalized:true}}
    ],comparison_threshold:.6});
   });
   await expectVisibleText("#sleepNightQuickSnore",/06分00秒.*5.0%/);
   await expectVisibleText("#sleepRecordingDfx",/页面主动停止.*正常结束/);
   await page.evaluate(()=>{
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[
      {id:"summary-fixture",status:"interrupted",duration_ms:4770000,started_ms:1735689600000,
       recording_end_v1:{v:1,stop_origin:"none",reason:"process_exit",pcm_ms:4770000,audio_finalized:false,android_exit_code:3}}
    ]});
   });
   await expectVisibleText("#sleepRecordingDfx",/无主动停止记录.*进程退出.*内存回收.*未正常封装/);
   await page.locator("#sleepOpenTests").click();
   assert.equal(await page.locator("#sleepConsoleTest").isVisible(),true);
   assert.equal(await page.locator("#sleepSpeakerCanvas").isVisible(),true);
   assert.equal(await page.locator("#sleepFeedbackVibratePreview").isVisible(),true);
   assert.equal(await page.locator("#sleepMicStart").isVisible(),true);
   assert.ok(!(await page.evaluate(()=>window.__sleepTests.includes("mic"))),"Opening tests does not activate mic");
   await page.locator("#sleepFlipStart").click();
   assert.ok((await page.evaluate(()=>window.__sleepTests)).includes("start"),"Flip test starts without recording");
   await page.evaluate(()=>window.bodyTraceReceive({type:"sleep_flip_status",state:"armed"}));
   await expectVisibleText("#sleepFlipStatus",/可以翻了/);
   assert.equal(await page.locator("#sleepFlipStart").isDisabled(),true);
   assert.equal(await page.locator("#sleepFlipCancel").isEnabled(),true);
   await page.evaluate(()=>window.bodyTraceReceive({type:"sleep_flip_status",state:"detected",time_ms:1735689600000,screen_off:false,direction:"face_down"}));
   await expectVisibleText("#sleepFlipStatus",/翻到屏幕朝下.*亮屏时/);
   assert.doesNotMatch(await page.locator("#sleepFlipStatus").innerText(),/已侧睡/);
   assert.equal(await page.locator("#sleepFlipCancel").isDisabled(),true);
   await page.evaluate(()=>{
    window.bodyTraceReceive({type:"sleep_feedback_status",recording:false,microphone_active:false,recent_events:[]});
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[]});
    document.getElementById("sleepFeedbackControls").open=false;
   });
  });
  await run("sleep-old-audio-cleanup-opt-in",async()=>{
   await page.locator('.tabs button[data-page="sleep"]').click();
   await page.evaluate(()=>{
    window.__cleanupClicks=0;
    window.BodyTraceNative.sleepCleanOldAudio=()=>window.__cleanupClicks++;
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[]});
    document.getElementById("sleepCollectionDetails").open=true;
   });
   const button=page.locator("#sleepCleanOldAudio");
   page.once("dialog",dialog=>dialog.dismiss());
   await button.click();
   assert.equal(await page.evaluate(()=>window.__cleanupClicks),0,"Cancel never launches cleanup");
   page.once("dialog",dialog=>dialog.accept());
   await button.click();
   assert.equal(await page.evaluate(()=>window.__cleanupClicks),1,"Explicit confirmation launches native workflow");
   assert.ok(await button.isDisabled());
   await page.evaluate(()=>window.bodyTraceReceive({type:"sleep_cleanup",state:"done",total:2,removed:1,bytes:1048576,message:"一条保留"}));
   await expectVisibleText("#sleepCleanupStatus",/已清理 1 条.*保留 1 条/);
   assert.ok(await button.isEnabled());
   await page.evaluate(()=>document.getElementById("sleepCollectionDetails").open=false);
  });
  await run("sleep-phone-flip-history",async()=>{
   await page.evaluate(()=>{
    const id="flip-history-fixture",n=120,levels=Array(n).fill(-42),started=1735689600000;
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[
     {id,status:"completed",started_ms:started,duration_ms:120000}
    ]});
    window.bodyTraceReceive({type:"sleep_analysis",id,started_ms:started,date_basis:"recorded_at",
     threshold_dbfs:-35,levels_dbfs:levels,short_levels_dbfs:levels,events:[],feedback_journal_version:1,
     feedback_events:[
      {kind:"phone_flip",offset_ms:23200,time_ms:started+23200,screen_off:true,direction:"face_up"},
      {kind:"phone_flip",offset_ms:12100,time_ms:started+12100,screen_off:false,direction:"face_down"},
      {kind:"phone_flip_monitor",offset_ms:0,available:true}
     ]});
   });
   await page.locator("#sleepPhoneFlips summary").click();
   const rows=page.locator("#sleepPhoneFlipList .sleep-recorded-feedback-row");
   assert.equal(await rows.count(),2);
   assert.match(await rows.first().innerText(),/翻到屏幕朝下.*亮屏/);
   assert.match(await rows.last().innerText(),/翻到屏幕朝上.*熄屏/);
   await rows.last().getByRole("button",{name:"定位"}).click();
   assert.equal(await page.evaluate(()=>window.BodyTraceSleepVisual.state().cursor),23);
  });
  await run("sleep-snore-review",async()=>{
   await page.evaluate(()=>{
    const id="review-fixture",started=Date.UTC(2001,0,1,17),levels=Array(300).fill(-44);
    const base={type:"sleep_snore_review",status:"ready",started_ms:started,id};
    window.BodyTraceNative.sleepLoadSnoreReview=(session,request)=>{
     window.__testReview={...base,request,events:[
      {kind:"snore_end_before_turn",at_ms:started+90000,turn_at_ms:started+93000,note:"<b>fixture</b>",evidence:"audio_video"},
      {kind:"movement_context",at_ms:started+130000},
      {kind:"snore_end_near_turn",at_ms:started+162000,turn_at_ms:started+160000},
      {kind:"snore_end_uncertain",at_ms:started+179000},
      {kind:"snore_end_without_observed_turn",at_ms:started+222000},
      {kind:"snore_end_uncertain",at_ms:started+40000},
      {kind:"movement_context",at_ms:started+999000}
     ]};
     window.bodyTraceReceive(window.__testReview);
    };
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[
     {id,status:"completed",started_ms:started,duration_ms:300000}
    ]});
    window.bodyTraceReceive({type:"sleep_analysis",id,started_ms:started,date_basis:"recorded_at",
     recording_breaks_v1:[{offset_ms:30000,gap_ms:20000}],threshold_dbfs:-35,
     levels_dbfs:levels,short_levels_dbfs:levels,events:[]});
   });
   const panel=page.locator("#sleepReview");
   assert.ok(await panel.isVisible());
   assert.equal(await panel.locator("#sleepReviewCounts span").count(),5);
   assert.equal(await panel.locator("#sleepReviewNote b").count(),0);
   assert.match(await panel.locator("#sleepReviewNote").textContent(),/3.0 秒后/);
   assert.match(await panel.locator("#sleepReviewFocus").textContent(),/1\/5.*先停鼾后翻身/);
   await panel.locator("#sleepReviewFocus").click();
   const view=()=>page.evaluate(()=>window.BodyTraceSleepVisual.state());
   assert.equal((await view()).cursor,70);
   assert.equal((await view()).span,60);
   await panel.locator("#sleepReviewNext").click();
   assert.equal((await view()).cursor,110);
   assert.match(await panel.locator("#sleepReviewFocus").textContent(),/动作对照/);
   await panel.locator("#sleepReviewNext").click();
   assert.match(await panel.locator("#sleepReviewNote").textContent(),/2.0 秒前/);
   await panel.locator("#sleepReviewRefresh").click();
   await page.evaluate(()=>window.bodyTraceReceive({...window.__testReview,events:[],request:window.__testReview.request-1}));
   assert.match(await panel.locator("#sleepReviewFocus").textContent(),/1\/5/);
   await page.locator("#sleepChartLayers summary").click();
   await page.locator("#sleepLayerReview").uncheck();
   await panel.waitFor({state:"hidden"});
   await page.locator("#sleepAllLayers").click();
   await panel.waitFor({state:"visible"});
   await page.evaluate(()=>{
    document.getElementById("sleepChartLayers").open=false;
    delete window.BodyTraceNative.sleepLoadSnoreReview;
   });
  });
  await run("sleep-shared-playback-transport",async()=>{
   await page.evaluate(()=>{
    const n=120,levels=Array(n).fill(-42),calls=window.__transportCalls=[];
    window.BodyTraceNative.sleepPlaySequence=(id,ranges)=>calls.push(["play",id,JSON.parse(ranges)]);
    window.BodyTraceNative.sleepTogglePlaybackPause=id=>calls.push(["toggle",id]);
    window.BodyTraceNative.sleepStopPlayback=()=>calls.push(["stop"]);
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[{id:"transport-fixture",status:"completed"}]});
    window.bodyTraceReceive({type:"sleep_analysis",id:"transport-fixture",date_basis:"imported_at",
     threshold_dbfs:-35,levels_dbfs:levels,short_levels_dbfs:levels,events:[]});
   });
   const top=page.locator("#sleepPlayTop"),bottom=page.locator("#sleepPlaySelection");
   await top.click();
   assert.deepEqual(await page.evaluate(()=>window.__transportCalls),[["play","transport-fixture",[[0,120]]]]);
   const emit=state=>page.evaluate(state=>window.bodyTraceReceive({type:"sleep_playback",id:"transport-fixture",
    segment_index:1,total_segments:1,position_ms:12345,...state}),state);
   await emit({playing:true});
   assert.match(await top.innerText(),/暂停/);
   assert.match(await bottom.innerText(),/暂停/);
   await bottom.click();
   await emit({playing:false,paused:true});
   assert.match(await top.innerText(),/继续/);
   assert.match(await bottom.innerText(),/继续/);
   assert.equal(await page.evaluate(()=>window.BodyTraceSleepVisual.state().playheadSeconds),12.345);
   await top.click();
   assert.deepEqual(await page.evaluate(()=>window.__transportCalls.slice(1)),[["toggle","transport-fixture"],["toggle","transport-fixture"]]);
   await emit({playing:false,paused:false});
   assert.match(await bottom.innerText(),/播放/);
   const chart=page.locator("#sleepWaveCanvas");
   await emit({playing:true});
   await chart.scrollIntoViewIfNeeded();
   const box=await chart.boundingBox(),px=box.x+120,py=box.y+133;
   const beforeDrag=await page.evaluate(()=>window.__transportCalls.length);
   await page.mouse.move(px,py);await page.mouse.down();
   await page.waitForTimeout(450); // Only an intentional hold activates scrubbing.
   await page.mouse.move(px+40,py,{steps:4});
   const first=await page.evaluate(()=>({cursor:window.BodyTraceSleepVisual.state().cursor,
    label:document.querySelector("#sleepWaveSelection").textContent}));
   await page.mouse.move(px+85,py,{steps:4});
   const dragging=await page.evaluate(()=>({cursor:window.BodyTraceSleepVisual.state().cursor,
    label:document.querySelector("#sleepWaveSelection").textContent}));
   assert.ok(dragging.cursor>first.cursor);
   assert.notEqual(dragging.label,first.label);
   assert.match(dragging.label,/\d{2}:\d{2}:\d{2}/);
   assert.equal(await page.evaluate(()=>window.__transportCalls.length),beforeDrag,
    "Dragging must not seek, restart, pause or stop native audio");
   await page.mouse.up();
   const picked=await page.evaluate(()=>window.BodyTraceSleepVisual.state());
   assert.equal(picked.cursor,dragging.cursor);
   assert.equal(picked.selectionPending,true);
   assert.deepEqual(await page.evaluate(n=>window.__transportCalls.slice(n),beforeDrag),[["stop"]]);
   await emit({playing:true,position_ms:34567}); // Older native update still in flight.
   assert.equal(await page.evaluate(()=>window.BodyTraceSleepVisual.state().playheadSeconds),-1);
   assert.match(await top.innerText(),/从 .* 播放/);
   await top.click();
   assert.deepEqual(await page.evaluate(n=>window.__transportCalls.slice(n),beforeDrag),
    [["stop"],["play","transport-fixture",[[picked.cursor,120]]]]);
   await emit({playing:false,paused:true});
   const beforeTap=await page.evaluate(()=>window.__transportCalls.length);
   await chart.click({position:{x:230,y:133}});
   const pausedPick=await page.evaluate(()=>window.BodyTraceSleepVisual.state());
   assert.equal(pausedPick.selectionPending,true);
   assert.deepEqual(await page.evaluate(n=>window.__transportCalls.slice(n),beforeTap),[["stop"]]);
   await bottom.click();
   assert.deepEqual(await page.evaluate(()=>window.__transportCalls.at(-1)),["play","transport-fixture",[[pausedPick.cursor,120]]]);
   await emit({playing:false,paused:false});
   const idleCalls=await page.evaluate(()=>window.__transportCalls.length);
   await chart.click({position:{x:120,y:133}});
   assert.equal(await page.evaluate(()=>window.__transportCalls.length),idleCalls);
   assert.match(await top.innerText(),/从 .* 播放/);
  });
  await run("sleep-overview-opens-real-cue",async()=>{
   await page.locator('.tabs button[data-page="sleep"]').click();
   await page.evaluate(()=>{
    const n=7200,levels=Array(n).fill(-45),scores=Array(n).fill(.02);
    levels[3598]=-34;scores.fill(.83,3570,3600);
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[{id:"overview-fixture",status:"completed"}]});
    window.bodyTraceReceive({type:"sleep_analysis",id:"overview-fixture",date_basis:"imported_at",
     detection_mode:"ai",ai_score_threshold:.6,threshold_dbfs:-42,levels_dbfs:levels,
     short_levels_dbfs:levels,ai_snore_scores:scores,live_loudness_limit_dbfs:Array(n).fill(-50),events:[],
     feedback_events:[{kind:"cue",offset_ms:3600000,detector_offset_ms:3598000,score:.83,sound_enabled:true,
      parameters:{threshold:.6,trigger_window_seconds:20,trigger_qualified_seconds:4,trigger_episodes:4}}]});
    window.BodyTraceSleepVisual.setReplayPreview("overview-fixture",null);
    document.getElementById("sleepRecordingPanel")?.setAttribute("open","");
   });
   const canvas=page.locator("#sleepWaveCanvas");
   await canvas.waitFor({state:"visible"});
   await expectVisibleText("#sleepReplaySummary",/实际 1次/);
   assert.equal(await page.locator("#sleepAllLayers").getAttribute("aria-pressed"),"true");
   assert.equal(await page.locator("#sleepFeedbackTimelineLegend").isVisible(),true);
   const {width}=await canvas.boundingBox();
   await canvas.click({position:{x:42+(width-54)/2,y:23}});
   await page.waitForFunction(()=>window.BodyTraceSleepVisual.state().span===60);
   assert.equal(await page.evaluate(()=>window.BodyTraceSleepVisual.state().cursor),3598);
   assert.match(await page.locator("#sleepCueDetails").innerText(),/差 \+16.0 dB/);
   assert.match(await page.locator("#sleepCueDetails").innerText(),/20 秒内命中 4 次/);
   await page.locator('[data-sleep-zoom="all"]').click();
   assert.equal(await page.locator("#sleepAllLayers").getAttribute("aria-pressed"),"true");
   assert.equal(await page.locator("#sleepCueDetails").isVisible(),false);
   await page.locator("#sleepChartLayers summary").click();
   await page.locator("#sleepLayerAi").uncheck();
   await page.locator("#sleepLayerThreshold").uncheck();
   assert.equal(await page.locator("#sleepAllLayers").getAttribute("aria-pressed"),"false");
   await page.locator("#sleepRecordedLoudnessLegend").waitFor({state:"hidden"});
   assert.equal(await page.locator("#sleepLayerLoudness").isChecked(),true);
   await page.locator("#sleepAllLayers").click();
   await page.locator("#sleepRecordedLoudnessLegend").waitFor({state:"visible"});
  });
  await run("sleep-replay-keeps-chart",async()=>{
   await page.locator('.tabs button[data-page="sleep"]').click();
   await page.evaluate(()=>{
    const native=window.BodyTraceNative;
    native.sleepReplaySettingsForPreview=()=>JSON.stringify({window:20,count:4,ai:.60,rise:6,repeat:60});
    window.__replayHistoryMutations=[];
    for(const name of ["sleepStart","sleepStop","sleepAnalyze","sleepPlay","sleepPlaySequence","sleepFeedbackSave","sleepFeedbackStart","sleepFeedbackStop","sleepFeedbackPreview"])
     native[name]=()=>window.__replayHistoryMutations.push(name);
    window.__historicalZeroReplay=false;window.__historicalRequests=[];
    native.sleepReplayPreview=raw=>{const p=JSON.parse(raw);window.__historicalRequests.push(p.ai);
     if(p.ai>.70)return JSON.stringify({error:"fixture failure"});
     if(p.ai>.65)return JSON.stringify({markers:[],hits:null});
     return JSON.stringify({markers:window.__historicalZeroReplay?[]:[{second:3590,planned_sound_copies:2}],
      hits:window.__historicalZeroReplay?[]:[3560],limits:p.scores.map(()=>-50),floors:p.scores.map(()=>-56)});
    };
    const n=7200,levels=Array(n).fill(-45),scores=Array(n).fill(.02);
    scores.fill(.83,3560,3580);
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[{id:"replay-fixture",status:"completed"}]});
    window.bodyTraceReceive({type:"sleep_analysis",id:"replay-fixture",date_basis:"imported_at",
     levels_dbfs:levels,peak_levels_dbfs:levels,short_levels_dbfs:levels,ai_snore_scores:scores,
     feedback_events:[{kind:"cue",offset_ms:3560000,sound_enabled:true,parameters:{trial_id:"replay-test"}},
      {kind:"execution_completed",parameters:{trial_id:"replay-test",completed_sound_copies:2}}]});
   });
   assert.equal(await page.locator("#sleepReplaySummary").count(),1);
   await page.locator("#sleepAllLayers").click();
   const summary=page.locator("#sleepReplaySummary"),canvas=page.locator("#sleepWaveCanvas");
   await page.waitForFunction(()=>document.getElementById("sleepReplaySummary").textContent.includes("实际 1次 / 2遍"));
   await canvas.waitFor({state:"visible"});
   const height=await canvas.evaluate(n=>n.style.height);
   const rows=page.locator("#sleepReplayList .sleep-recorded-feedback-row");
   const actual=rows.filter({hasText:/实际/}),simulated=rows.filter({hasText:/模拟/});
   const recorded=page.locator("#sleepRecordedFeedbackList .sleep-recorded-feedback-row");
   const actualInterventions=page.locator("#sleepInterventionList .sleep-recorded-feedback-row");
   const actualPixels=()=>canvas.evaluate(n=>{const row=n.getContext("2d").getImageData(0,40,n.width,39).data;
    let count=0;for(let i=0;i<row.length;i+=4)if(row[i]===249&&row[i+1]===199&&row[i+2]===104)count++;return count;});
   await expectVisibleText("#sleepReplaySummary",/模拟 1次 \/ 2遍/);
   assert.equal(await actual.count(),1);assert.equal(await simulated.count(),1);
   assert.equal(await actual.locator("small").count(),1);
   const actualGold=await actualPixels();assert.ok(actualGold>0,"real output marker on Canvas");
   assert.equal(await recorded.count(),2);assert.equal(await actualInterventions.count(),1);
   if(!await page.locator("#sleepReplayControls").evaluate(n=>n.open))await page.locator("#sleepReplayControls summary").click();
   const input=page.locator("#sleepReplayAI");
   async function assertUnavailable(value,message){
    const callsBefore=await page.evaluate(()=>window.__historicalRequests.length);
    await input.fill(value);
    if(value)await page.waitForFunction(({callsBefore,value})=>window.__historicalRequests.length>callsBefore&&window.__historicalRequests.at(-1)===Number(value),{callsBefore,value});
    await page.waitForFunction(text=>document.getElementById("sleepReplaySummary").textContent.includes(text),message);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    if(!value)assert.equal(await page.evaluate(()=>window.__historicalRequests.length),callsBefore,"empty params never invoke simulator");
    assert.match(await summary.innerText(),/实际 1次 \/ 2遍/);
    assert.equal(await page.locator("#sleepReplayPanel").isVisible(),true);
    assert.equal(await actual.count(),1,"actual cue survives all simulator errors");
    assert.equal(await simulated.count(),0,"no stale simulated entries");
    assert.equal(await actual.locator("small").count(),0,"no stale comparison metrics");
    assert.equal(await actual.getByRole("button",{name:"定位"}).isEnabled(),true);
    assert.equal(await actual.getByRole("button",{name:"回听"}).isEnabled(),true);
    assert.equal(await page.locator("#sleepAllLayers").isVisible(),true);
    assert.equal(await canvas.evaluate(n=>n.style.height),height);
    assert.equal(await actualPixels(),actualGold,"real Canvas lane is unaffected by simulator failure");
    assert.equal(await recorded.count(),2);assert.equal(await actualInterventions.count(),1);
   }
   await assertUnavailable("","参数超出范围");
   await assertUnavailable("0.67","重算失败");
   await assertUnavailable("0.77","重算失败");
   await page.evaluate(()=>{window.__historicalZeroReplay=true;});
   await page.locator("#sleepReplayLoad").click();
   await page.waitForFunction(()=>document.getElementById("sleepReplaySummary").textContent.includes("模拟 0次 / 0遍"));
   await expectVisibleText("#sleepReplaySummary",/模拟 0次 \/ 0遍 .* 实际 1次 \/ 2遍/);
   assert.equal(await actual.count(),1);assert.equal(await simulated.count(),0,"valid zero trigger result not an error");
   assert.equal(await actual.locator("small").count(),1);
   assert.equal(await page.locator("#sleepReplayPanel").isVisible(),true);
   assert.equal(await canvas.evaluate(n=>n.style.height),height);
   assert.deepEqual(await page.evaluate(()=>window.__replayHistoryMutations),[]);
  });
  await run("sleep-historical-evidence-and-independent-gates",async()=>{
   await page.locator('.tabs button[data-page="sleep"]').click();
   await page.evaluate(()=>{
    const native=window.BodyTraceNative,n=7200;
    const levels=Array.from({length:n},(_,i)=>-44+Math.sin(i/10)*4);
    const scores=Array.from({length:n},(_,i)=>i%20===0?.82:.04);
    native.sleepReplaySettingsForPreview=()=>JSON.stringify({window:20,count:4,ai:.6,rise:5,repeat:60});
    native.sleepReplayPreview=()=>JSON.stringify({markers:[],hits:[],limits:Array(n).fill(-39),floors:Array(n).fill(-44)});
    const frame={type:"sleep_analysis",id:"historical-evidence-fixture",date_basis:"imported_at",
     detection_mode:"ai",ai_score_threshold:.6,threshold_dbfs:-37,background_dbfs:-44,
     levels_dbfs:levels,peak_levels_dbfs:levels,short_levels_dbfs:levels,ai_snore_scores:scores,events:[]};
    window.__historicalEvidenceFixture=frame;
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[{id:frame.id,status:"completed"}]});
    window.bodyTraceReceive(frame);
    const proto=CanvasRenderingContext2D.prototype,original=proto.stroke;
    window.__sleepGateStrokes=[];
    proto.stroke=function(...args){
     if(this.canvas.id==="sleepWaveCanvas")window.__sleepGateStrokes.push({color:this.strokeStyle,dash:this.getLineDash()});
     return original.apply(this,args);
    };
    window.__restoreGateStroke=()=>{proto.stroke=original;};
    BodyTraceSleepVisual.setReplayPreview(frame.id,{ai:.6,rise:5,limits:Array(n).fill(-39),floors:Array(n).fill(-44),markers:[]});
   });
   const summary=page.locator("#sleepReplaySummary"),recordedGate=page.locator("#sleepRecordedLoudnessLegend"),
    simGate=page.locator("#sleepSimThresholdLegend");
   const nextPaint=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const clearStrokes=()=>page.evaluate(()=>{window.__sleepGateStrokes=[];});
   const strokes=()=>page.evaluate(()=>window.__sleepGateStrokes);
   const orangeDashed=paths=>paths.filter(p=>p.color==="#efb36d"&&p.dash.length);
   const orangeSolid=paths=>paths.filter(p=>p.color==="#efb36d"&&!p.dash.length);
   try{
    await page.locator("#sleepAllLayers").click();await nextPaint();
    await expectVisibleText("#sleepReplaySummary",/实际 无日志，无法判断/);
    await expectVisibleText("#sleepRecordedLoudnessLegend",/当晚门槛未保存，无法回算/);
    assert.ok(orangeDashed(await strokes()).length>0&&orangeSolid(await strokes()).length>0);
    await page.evaluate(()=>{document.getElementById("sleepChartLayers").open=true;});
    const beforeGate=await page.evaluate(()=>BodyTraceSleepVisual.state());
    await clearStrokes();await page.locator("#sleepLayerThreshold").uncheck();await nextPaint();
    await recordedGate.waitFor({state:"hidden"});await simGate.waitFor({state:"hidden"});
    assert.equal(orangeDashed(await strokes()).length,0,"Actual browser gate OFF removes orange simulated dB threshold");
    assert.ok(orangeSolid(await strokes()).length>0,"Actual browser gate OFF retains the measured dB line");
    const afterGate=await page.evaluate(()=>BodyTraceSleepVisual.state());
    assert.equal(afterGate.span,beforeGate.span);assert.equal(afterGate.start,beforeGate.start);
    await clearStrokes();await page.locator("#sleepLayerThreshold").check();await nextPaint();
    await recordedGate.waitFor({state:"visible"});
    assert.ok(orangeDashed(await strokes()).length>0,"Re-enabling the gate really redraws its threshold");
    await page.locator("#sleepShowFeedbackMarkers").uncheck();await nextPaint();
    assert.doesNotMatch(await summary.innerText(),/实际/,"Opting out of actual-feedback layer hides the missing-history caption");
    await page.locator("#sleepShowFeedbackMarkers").check();await nextPaint();
    await expectVisibleText("#sleepReplaySummary",/无日志/);
    // An explicitly saved empty journal is measured zero, unlike the
    // absent journal above. The caption must change after the next paint.
    await page.evaluate(()=>window.bodyTraceReceive({...window.__historicalEvidenceFixture,feedback_journal_version:1,feedback_events:[]}));
    await expectVisibleText("#sleepReplaySummary",/实际 0次 \/ 0遍/);
    assert.doesNotMatch(await summary.innerText(),/无日志|日志读取失败/);
    await page.evaluate(()=>window.bodyTraceReceive({...window.__historicalEvidenceFixture,feedback_journal_error:true,
     feedback_events:[],feedback_journal_version:undefined}));
    await expectVisibleText("#sleepReplaySummary",/实际 日志读取失败/);
    assert.doesNotMatch(await summary.innerText(),/实际 0次/);
    await page.evaluate(()=>{document.getElementById("sleepChartLayers").open=false;});
   }finally{
    await page.evaluate(()=>{window.__restoreGateStroke?.();});
   }
  });
  await run("sleep-chart-scroll",async()=>{
   await page.locator('.tabs button[data-page="sleep"]').click();
   await page.evaluate(()=>{
    const a=Array.from({length:7200},(_,i)=>-50+Math.sin(i/9)*4);
    window.bodyTraceReceive({type:"sleep_status",recording:false,sessions:[{id:"scroll-fixture",status:"completed"}]});
    window.bodyTraceReceive({type:"sleep_analysis",id:"scroll-fixture",date_basis:"imported_at",levels_dbfs:a,peak_levels_dbfs:a,short_levels_dbfs:a,threshold_dbfs:-30,events:[]});
   });
   const canvas=page.locator("#sleepWaveCanvas");
   await canvas.scrollIntoViewIfNeeded();
   assert.equal(await canvas.evaluate(n=>getComputedStyle(n).touchAction),"pan-y");
   const cdp=await page.context().newCDPSession(page);
   try{
    await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:2});
    const box=await canvas.boundingBox();
    assert.ok(box&&box.height>100);
    const x=Math.round(box.x+box.width*.5),y=Math.round(Math.min(box.y+box.height*.7,700));
    const before=await page.evaluate(()=>({scroll:window.scrollY,chart:window.BodyTraceSleepVisual.state()}));
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y,id:1}]});
    for(let i=1;i<=5;i++)await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+2,y:y-i*14,id:1}]});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    await page.waitForFunction(v=>window.scrollY>v,before.scroll,{timeout:3000});
    const after=await page.evaluate(()=>window.BodyTraceSleepVisual.state());
    assert.equal(after.start,before.chart.start);
    assert.equal(after.cursor,before.chart.cursor);
    await canvas.scrollIntoViewIfNeeded();
    const b=await canvas.boundingBox(),cx=Math.round(b.x+b.width/2),cy=Math.round(b.y+b.height/2);
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:cx-35,y:cy,id:1},{x:cx+35,y:cy,id:2}]});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:cx-65,y:cy,id:1},{x:cx+65,y:cy,id:2}]});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    await page.waitForFunction(v=>window.BodyTraceSleepVisual.state().span<v,after.span,{timeout:3000});
    const afterPinch=await page.evaluate(()=>window.BodyTraceSleepVisual.state());
    const c=await canvas.boundingBox(),sx=Math.round(c.x+c.width*.32),sy=Math.round(c.y+c.height*.6);
    // Ordinary quick tap leaves the selected time and view untouched.
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:sx,y:sy,id:3}]});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    assert.equal((await page.evaluate(()=>window.BodyTraceSleepVisual.state())).cursor,afterPinch.cursor);
    assert.equal((await page.evaluate(()=>window.BodyTraceSleepVisual.state())).start,afterPinch.start);
    // Immediate horizontal drag pans; keeping still later in the same
    // gesture cannot re-arm the hold timer.
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:sx+70,y:sy,id:4}]});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:sx,y:sy,id:4}]});
    await page.waitForTimeout(450);
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    const pre=await page.evaluate(()=>window.BodyTraceSleepVisual.state());
    assert.ok(pre.start>afterPinch.start,"Quick horizontal swipe must advance the time window");
    assert.equal(pre.span,afterPinch.span);
    assert.equal(pre.cursor,afterPinch.cursor,"Quick pan never activates the cursor");
    assert.equal(pre.axisMin,afterPinch.axisMin);
    assert.equal(pre.axisMax,afterPinch.axisMax);
    // Long press then drag scrubs without moving the time axis.
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:sx,y:sy,id:5}]});
    await page.waitForTimeout(150);
    assert.equal((await page.evaluate(()=>window.BodyTraceSleepVisual.state())).cursor,pre.cursor,"Cursor must not appear before the hold delay");
    await page.waitForFunction(v=>window.BodyTraceSleepVisual.state().cursor!==v,pre.cursor);
    const held=await page.evaluate(()=>window.BodyTraceSleepVisual.state().cursor);
    await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:sx+70,y:sy,id:5}]});
    await page.waitForFunction(v=>window.BodyTraceSleepVisual.state().cursor>v,held);
    assert.equal(await page.evaluate(()=>window.BodyTraceSleepVisual.state().start),pre.start);
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
   }finally{
    await cdp.send("Emulation.setTouchEmulationEnabled",{enabled:false});
    await cdp.detach();
   }
  });
  await run("exercise-editor-touch",async()=>{
   await page.locator('.tabs button[data-page="record"]').click();
   await page.evaluate(()=>{
    window.BodyTraceNative.saveCatalog=raw=>window.__catalogSaved=JSON.parse(raw);
    window.BodyTraceExerciseCatalog.apply({schema_version:1,custom:[{id:"custom_legacyfixture",label:"旧动作",region:"其他"}],hidden:[]});
    document.getElementById("recordAdvancedTools").open=true;
   });
   await page.locator("#manageExercises").click();
   const item=page.locator('.exercise-manage-item[data-exercise-id="custom_legacyfixture"]');
   await item.getByRole("button",{name:"编辑",exact:true}).click();
   const form=item.locator(".exercise-edit-form");
   for(const width of [320,360,390]){
    await page.setViewportSize({width,height:844});
    await form.scrollIntoViewIfNeeded();
    const geometry=await item.evaluate(row=>{
     const edit=row.querySelector(".exercise-edit-form"),next=row.nextElementSibling;
     const r=row.getBoundingClientRect(),f=edit.getBoundingClientRect(),n=next.getBoundingClientRect();
     const kids=Array.from(edit.children,x=>{const b=x.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom};});
     return {r:{left:r.left,right:r.right,bottom:r.bottom},f:{left:f.left,right:f.right,bottom:f.bottom},nextTop:n.top,kids};
    });
    assert.ok(geometry.f.bottom<=geometry.nextTop+0.5,"Expanded editor overlaps next action");
    assert.ok(geometry.f.bottom<=geometry.r.bottom+0.5,"Editor exceeds its own row");
    for(const k of geometry.kids)assert.ok(k.left>=geometry.f.left-0.5&&k.right<=geometry.f.right+0.5,"Control exceeds editor width");
    assert.ok(geometry.kids[2].top>=geometry.kids[0].bottom,"Save must occupy its own row");
    await form.getByRole("textbox",{name:"动作名称"}).fill("肱二弯举");
    await form.getByRole("combobox",{name:"训练部位"}).selectOption("肩");
    await page.evaluate(()=>window.BodyTraceExerciseCatalog.refresh(state.rows));
    assert.equal(await form.getByRole("textbox",{name:"动作名称"}).inputValue(),"肱二弯举");
    assert.equal(await form.getByRole("combobox",{name:"训练部位"}).inputValue(),"肩");
   }
   await form.getByRole("button",{name:"保存",exact:true}).click();
   assert.equal(await page.evaluate(()=>window.__catalogSaved.custom.find(a=>a.id==="custom_legacyfixture").region),"肩");
   assert.equal(await item.locator(".exercise-edit-form").count(),0);
   assert.match(await item.locator(".exercise-manage-name").innerText(),/肩.*肱二弯举/);
   await item.getByRole("button",{name:"编辑",exact:true}).click();
   await item.locator(".exercise-edit-form").getByRole("button",{name:"取消",exact:true}).click();
   assert.equal(await item.locator(".exercise-edit-form").count(),0);
   await page.setViewportSize({width:390,height:844});
  });
  await run("feature-usage-explicit-navigation-and-opt-in",async()=>{
   await page.evaluate(()=>{
    window.__usageCalls=[];
    Object.assign(window.BodyTraceNative,{
     featureUsageOpened: key=>window.__usageCalls.push(key),
     featureUsageSnapshot: ()=>window.__usageCalls.push("snapshot"),
     featureUsageCollection: value=>window.__usageCalls.push(["collection",value]),
     featureUsageCloud: value=>window.__usageCalls.push(["cloud",value]),
     featureUsageSync: ()=>window.__usageCalls.push("sync")
    });
    window.bodyTraceReceive({type:"feature_usage_status",enabled:false,cloud:false});
    navigate("analytics",false); // restoring last page isn't a visit
   });
   await page.locator('.tabs button[data-page="analytics"]').click(); // same page, no visit
   await page.locator('.tabs button[data-page="voice"]').click();
   const phone=page.locator('#phoneUsageDailyPanel');
   if(await phone.evaluate(el=>el.open))await phone.locator('summary').click();
   await phone.locator('summary').click();
   await phone.locator('summary').click(); // closing doesn't count
   await page.locator('.tabs button[data-page="sleep"]').click();
   await page.locator('#sleepBrowserTab').click();
   await page.locator('#sleepMetricsTab').click();
   await page.locator('#sleepMetricsTab').click();
   await page.locator('.tabs button[data-page="analytics"]').click();
   await page.locator('.tabs button[data-page="settings"]').click();
   assert.equal(await page.locator('#featureUsagePanel').isVisible(),false);
   assert.match(await page.locator('#page-settings').innerText(),/My Body/);
   await page.locator('#openFeatureUsage').click();
   assert.equal(await page.locator('#page-usage').isVisible(),true);
   assert.match(await page.locator('#page-usage').innerText(),/My Body/);
   await page.evaluate(()=>window.bodyTraceReceive({type:"feature_usage_status",enabled:false,cloud:false,today:"2026-12-09",
    recent:[{date:"2026-12-08",counts:{training_save:2,sleep_recording:0,unknown:99}}]}));
   assert.match(await page.locator('#featureUsageDayRollup').innerText(),/没有本机记录/);
   await page.locator('#featureUsageDay').selectOption("2026-12-08");
   assert.match(await page.locator('#featureUsageDayRollup').innerText(),/^2 次/);
   assert.deepEqual(await page.locator('#featureUsageCounts dd').allTextContents(),["2 次","0 次"]);
   assert.equal(await page.locator('#featureUsageCloud').isDisabled(),true);
   assert.equal(await page.locator('#featureUsageSync').isDisabled(),true);
   await page.locator('#featureUsageCollection').check();
   await page.evaluate(()=>window.bodyTraceReceive({type:"feature_usage_status",enabled:true,cloud:false}));
   await page.locator('#featureUsageCloud').check();
   await page.evaluate(()=>window.bodyTraceReceive({type:"feature_usage_status",enabled:true,cloud:true}));
   await page.locator('#featureUsageSync').click();
   assert.equal(await page.locator('#featureUsageSync').isDisabled(),true);
   await page.evaluate(()=>window.bodyTraceReceive({type:"feature_usage_status",message:"同步失败"}));
   assert.equal(await page.locator('#featureUsageSync').isDisabled(),false);
   await page.evaluate(()=>window.bodyTraceReceive({type:"feature_usage_status",enabled:false,cloud:false}));
   assert.equal(await page.locator('#featureUsageCloud').isDisabled(),true);
   assert.deepEqual(await page.evaluate(()=>window.__usageCalls),[
    "voice_open","phone_report_open","sleep_trends","training_trends","snapshot",["collection",true],["cloud",true],"sync"
   ]);
   await page.locator('#closeFeatureUsage').click();
   assert.equal(await page.locator('#page-settings').isVisible(),true);
  });
  await run("sleep-startup-user-contracts",()=>require("./sleep_startup_behavior.cjs")(browser,html));
 }catch(err){results.push({page:"runner",status:"fail",message:String(err)});}
 finally{
  if(browser)await browser.close();
  fs.writeFileSync(path.join(out,"results.json"),JSON.stringify({results,errors},null,2)+"\n");
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
   "## Chromium WebView smoke\n\n| Page | Result |\n| --- | --- |\n"+results.map(r=>"| "+r.page+" | "+r.status+" |").join("\n")+"\n");
  for(const result of results)console.log(JSON.stringify(result));
  if(results.some(r=>r.status==="fail")||errors.length)process.exitCode=1;
 }
})().catch(err=>{console.error(err);process.exitCode=1;});
