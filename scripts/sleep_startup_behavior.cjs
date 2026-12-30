"use strict";
const assert=require("node:assert/strict");

// Exercise the actual WebView HTML/JS through visible controls and synthetic
// native bridge replies. These are UI contracts, not Android hardware tests.
module.exports=async function sleepStartupBehavior(browser,html){
 const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 page.setDefaultTimeout(6000);
 const errors=[],dialogs=[];
 page.on("pageerror",e=>errors.push(e.message));
 page.on("dialog",async d=>{dialogs.push({type:d.type(),message:d.message()});await d.dismiss();});
 await page.route("**/*",route=>route.abort());
 try{
  await page.setContent(html,{waitUntil:"load"});
  await page.evaluate(()=>{
   window.__startupCalls=[];
   const call=(...args)=>window.__startupCalls.push(args);
   window.BodyTraceNative={
    reviewPhoneSleep:(id,decision)=>call("review",id,decision),
    phoneSleepReports:()=>call("scan"),
    requestPhoneUsageAccess:()=>call("permission"),
    sleepMicMonitorStart:()=>call("mic-start"),
    sleepMicMonitorStop:()=>call("mic-stop"),
    sleepFeedbackPreview:value=>call("preview",JSON.parse(value)),
    sleepFeedbackStatus:()=>call("feedback-status"),
    sleepFeedbackMark:()=>call("mark"),
    sleepStart:()=>call("record-start"),
    sleepStop:()=>call("record-stop"),
    sleepFeedbackStart:()=>call("feedback-start"),
    sleepFeedbackStop:()=>call("feedback-stop")
   };
  });
  await page.locator('.tabs button[data-page="sleep"]').click();
  await page.locator("#sleepDeviceReports summary").first().click();
  await page.evaluate(()=>window.bodyTraceReceive({type:"phone_sleep",state:"permission_required",message:"需要系统使用情况访问权限"}));
  assert.ok(await page.locator("#phoneSleepGrant").isVisible());
  await page.locator("#phoneSleepGrant").click();
  assert.ok((await page.evaluate(()=>window.__startupCalls)).some(c=>c[0]==="permission"));
  const fixture=[
   {id:"synthetic-auto",day:"2026-01-01",sleep_status:"auto_sleep",inactive_window_ms:8*3600000,screen_off_ms:1767225600000,next_screen_on_ms:1767254400000},
   {id:"synthetic-confirmed",day:"2026-01-02",sleep_status:"confirmed_sleep",reviewed:true,inactive_window_ms:6*3600000,screen_off_ms:1767312000000,next_screen_on_ms:1767333600000},
   {id:"synthetic-unknown",day:"2026-01-03",sleep_status:"unknown",inactive_window_ms:5*3600000,screen_off_ms:1767398400000,next_screen_on_ms:1767416400000}
  ];
  async function sendReports(state,history=fixture,insufficient=[]){
   await page.evaluate(({state,history,insufficient})=>window.bodyTraceReceive({type:"phone_sleep",state,message:"合成记录",history,insufficient,first_event_ms:1767225600000,last_event_ms:1767416400000,events_scanned:6}),{state,history,insufficient});
  }
  await sendReports("ready");
  const summaries=await page.locator("#phoneSleepHistory .phone-sleep-night > summary").allTextContents();
  assert.equal(summaries.length,3);
  assert.match(summaries[0],/睡眠（自动）/);
  assert.match(summaries[1],/睡眠（已确认）/);
  assert.match(summaries[2],/未知/);
  assert.match(await page.locator("#phoneSleepHistory .phone-sleep-auto_sleep").innerText(),/并非实测睡眠时长/);
  assert.equal(dialogs.length,0,"Reading reports must not interrupt the user");
  await page.locator("#phoneSleepHistory .phone-sleep-auto_sleep").getByRole("button",{name:"✓ 睡了"}).click();
  assert.deepEqual((await page.evaluate(()=>window.__startupCalls)).filter(c=>c[0]==="review"),[["review","synthetic-auto","confirmed_sleep"]]);
  // Expired Android history still preserves locally saved reviewed entries.
  await sendReports("no_events",fixture);
  assert.match(await page.locator("#phoneSleepCoverage").innerText(),/仅显示本机已存历史/);
  assert.match(await page.locator("#phoneSleepHistory .phone-sleep-confirmed_sleep > summary").innerText(),/已确认/);
  await sendReports("ready",[],[{day:"2026-01-04",message:"记录尚未结束"}]);
  assert.match(await page.locator("#phoneSleepHistory").innerText(),/尚未结束（不推算时长）/);
  await sendReports("ready",[]);
  assert.match(await page.locator("#phoneSleepHistory").innerText(),/不能据此认定空白日期未睡觉/);
  // Local crash warning is on demand, no report is invented or transmitted.
  assert.ok(await page.locator("#startupDiagnostic").evaluate(n=>n.hidden));
  await page.evaluate(()=>window.bodyTraceReceive({type:"startup_diagnostic",message:"synthetic local renderer failure"}));
  assert.equal(await page.locator("#startupDiagnostic").evaluate(n=>n.hidden),false);
  assert.equal(await page.locator("#startupDiagnosticDetails").textContent(),"synthetic local renderer failure");
  assert.equal(dialogs.length,0);
  await page.locator("#sleepOpenTests").click();
  assert.ok(await page.locator("#sleepMicCanvas").isVisible());
  assert.ok(await page.locator("#sleepSpeakerCanvas").isVisible());
  assert.notEqual(await page.locator("#sleepMicCanvas").getAttribute("id"),await page.locator("#sleepSpeakerCanvas").getAttribute("id"));
  assert.equal((await page.evaluate(()=>window.__startupCalls)).filter(c=>c[0]==="mic-start"||c[0]==="record-start").length,0);
  // Every explicit preview overrides automatic-feedback channel switches;
  // none may start recording, apply persistent feedback or open the mic.
  await page.evaluate(()=>{
   document.getElementById("sleepFeedbackSoundEnabled").checked=false;
   document.getElementById("sleepFeedbackVibrate").checked=false;
  });
  for(const [id,sound,vibrate,channel] of [
   ["sleepFeedbackPreview",true,false,"sound"],
   ["sleepFeedbackVibratePreview",false,true,"vibration"],
   ["sleepFeedbackMixedPreview",true,true,"mixed"]
  ]){
   await page.locator("#"+id).click();
   const got=await page.evaluate(()=>window.__startupCalls.filter(c=>c[0]==="preview").at(-1)[1]);
   assert.deepEqual([got.soundEnabled,got.vibrate],[sound,vibrate]);
   await page.evaluate(channel=>window.bodyTraceReceive({type:"sleep_feedback_preview",ok:true,channel,message:"合成试听结束"}),channel);
  }
  assert.equal((await page.evaluate(()=>window.__startupCalls)).filter(c=>["mic-start","record-start","feedback-start"].includes(c[0])).length,0);
  await page.locator("#sleepMicStart").click();
  assert.equal((await page.evaluate(()=>window.__startupCalls)).filter(c=>c[0]==="mic-start").length,1);
  assert.equal((await page.evaluate(()=>window.__startupCalls)).filter(c=>c[0]==="record-start").length,0);
  assert.deepEqual(errors,[],"Unexpected WebView runtime errors");
 }finally{await page.close();}
};
