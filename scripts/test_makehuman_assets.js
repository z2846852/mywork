// Archival asset integrity and optional desktop renderer behavior.
// The production Android app uses a schematic, not this historical 3D renderer.
"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs"),crypto=require("node:crypto"),path=require("node:path"),vm=require("node:vm");
const root=path.resolve(__dirname,"..");
const catalog=JSON.parse(fs.readFileSync(path.join(root,"models/free/catalog.json"),"utf8"));
const bodySet=catalog.candidates.find(x=>x.id==="makehuman-parametric");
assert.ok(bodySet&&bodySet.files.length>=5,"missing licensed MakeHuman asset catalog");
const manifest=[];
for(const item of bodySet.files){
 const data=fs.readFileSync(path.join(root,item.path));
 const digest=crypto.createHash("sha1").update("blob "+data.length+"\0").update(data).digest("hex");
 assert.equal(digest,item.git_blob_sha1,"upstream SHA mismatch: "+item.path);
 if(item.size_bytes)assert.equal(data.length,item.size_bytes,"size mismatch: "+item.path);
 if(item.path.endsWith(".glb")){
  assert.equal(data.toString("ascii",0,4),"glTF","not glTF2 binary: "+item.path);
  assert.equal(data.readUInt32LE(4),2,"not glTF v2");
  assert.equal(data.readUInt32LE(8),data.length,"corrupt GLB length");
  assert.equal(data.toString("ascii",16,20),"JSON","GLB JSON chunk absent");
  const json=JSON.parse(data.subarray(20,20+data.readUInt32LE(12)).toString("utf8"));
  assert.ok(json.meshes?.length>0,"GLB has no geometry");
  if(item.path.endsWith("base_body.glb")){
   assert.ok(json.skins?.length>0,"base body needs skeletal skin");
   const count=Math.max(...json.meshes.flatMap(m=>m.primitives.map(p=>p.targets?.length||0)));
   assert.ok(count>=80,"expected morph targets for body shape");
   const names=json.meshes.flatMap(m=>m.extras?.targetNames||[]);
   assert.ok(names.includes("gender_male"),"named gender_male morph required");
   assert.ok(names.includes("weight_max")&&names.includes("weight_min"),
     "weight morph targets required");
   const defaults=json.meshes.flatMap(m=>m.weights||[]);
   if(defaults.some(v=>v!==0)){
     const viewer=fs.readFileSync(path.join(root,"scripts/makehuman_viewer.mjs"),"utf8");
     const start=viewer.indexOf("function setMappedMorphs("),end=viewer.indexOf("function enableLocalDeformation(",start);
     assert.ok(start>=0&&end>start,"Retained preview morph mapper exists");
     // Execute the preview implementation against the actual GLB dictionary,
     // beginning with all channels active just as the upstream model does.
     const apply=vm.runInNewContext(viewer.slice(start,end)+"\nsetMappedMorphs",{
       LIMIT:(v,lo,hi)=>Math.min(hi,Math.max(lo,v)),
       n:(v,fallback)=>Number.isFinite(v)?v:fallback,DEBUG:{}
     });
     const dictionary=Object.fromEntries([...new Set(names)].map((name,i)=>[name,i]));
     const mesh={isMesh:true,morphTargetDictionary:dictionary,
       morphTargetInfluences:Array(Object.keys(dictionary).length).fill(1)};
     const model={traverse:fn=>fn(mesh)};
     const get=name=>mesh.morphTargetInfluences[dictionary[name]];
     apply(model,{weight_kg:90,chest_cm:95});
     assert.equal(get("gender_male"),1);
     assert.equal(get("gender_female"),0);
     assert.ok(get("weight_max")>0);
     assert.equal(get("weight_min"),0);
     assert.equal(get("breast_cup_max"),0,"Unrelated active upstream morph must be cleared");
     assert.equal(get("age_child"),0);
     apply(model,{weight_kg:50,chest_cm:80});
     assert.equal(get("weight_max"),0,"Applying another measurement must not leave prior shape");
     assert.ok(get("weight_min")>0);
     assert.equal(get("breast_cup_max"),0);
   }
   console.log("Body geometry:",json.meshes.length,"meshes,",count,"targets,",json.skins.length,"skin(s)");
   console.log("Morph names:",names.slice(0,14).join(", "));
  }
  manifest.push({file:path.basename(item.path),meshes:json.meshes.length,skins:json.skins?.length||0});
 }
}
// Actual standalone renderer is built by preview-makehuman.yml on demand;
 // no generated bundle, GLBs or live Android wiring are required in app assets.
for(const name of ["base_body.glb","hair_short04.glb","clothing_shorts.glb","clothing_shoes.glb"]){
 assert.ok(bodySet.files.some(item=>path.basename(item.path)===name),"Archive manifest missing "+name);
}
console.log("MakeHuman source integrity and archived preview morph behavior OK:",JSON.stringify(manifest));
