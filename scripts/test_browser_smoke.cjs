"use strict";
const {chromium}=require("playwright");
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const root=path.resolve(__dirname,".."),out=path.join(root,"test-results/browser-smoke");
fs.mkdirSync(out,{recursive:true});
const read=n=>fs.readFileSync(path.join(root,"app/src/main/assets",n),"utf8");
const assets=["wheel.js","features.js","exercise_catalog.js","git_log.js","sleep.js","rest_timer.js","sleep_visualization.js","voice_lab.js"];
const html=read("index.html").replace("</head>","<style>"+read("features.css")+"</style></head>")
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
  browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
  page.setDefaultTimeout(5000);
  page.on("pageerror",err=>errors.push(err.message));
  await page.route("**/*",route=>route.abort());
  await run("startup",async()=>{
   await page.setContent(html,{waitUntil:"load"});
   assert.equal(await page.locator(".tabs button").count(),7);
   assert.equal(await page.locator("#page-home").isVisible(),true);
   await page.evaluate(()=>{window.BodyTraceNative={setUiNavigation:n=>window.__savedPage=n};});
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
