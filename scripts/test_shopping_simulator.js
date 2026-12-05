"use strict";
const fs = require("node:fs"), vm = require("node:vm"), path = require("node:path"), assert = require("node:assert/strict");
for (const file of ["brain", "shopping-simulator"]) vm.runInThisContext(fs.readFileSync(path.join(__dirname,"../core",file+".js"),"utf8"));
const core = globalThis.__DCSA_CORE__, sim = core.shoppingSimulator;
const reply = text => ({action:"answer",text,status:"brain_grounded_answer",apiUsed:true,facts:[{value:text}]});
(async () => {
  const seen = [];
  const adaptive = await sim.run({profileId:"gift",limit:3,respond:async message => {
    seen.push(message); return reply(core.brain.QUESTIONS.budget);
  }});
  assert.equal(seen[1],"预算200元左右"); assert.equal(seen[2],"怎么包装的呀");
  assert.equal(adaptive.rows.length,3); assert.ok(adaptive.issues > 0);
  let calls = 0;
  const human = await sim.run({profileId:"complaint",respond:async()=>{calls++;return {...reply(""),action:"human",status:"local_guard",apiUsed:false};}});
  assert.equal(calls,1); assert.equal(human.calls,0);
  const error = await sim.run({profileId:"gift",respond:async()=>({...reply(""),status:"timeout"})});
  assert.equal(error.rows.length,1); assert.equal(error.issues,1);
  const stop = await sim.run({profileId:"gift",stopped:()=>true,respond:async()=>{throw Error("should not run");}});
  assert.equal(stop.rows.length,0); assert.equal(stop.stopped,true);
  const custom = await sim.run({custom:["多少米","我再看看"],respond:async()=>reply("您的预算是多少？")});
  assert.equal(custom.rows.length,2); assert.ok(custom.rows[1].issues.some(s=>s.includes("暂缓")));
  const bounded = await sim.run({custom:Array(20).fill("你好"),limit:50,respond:async()=>reply("好的")});
  assert.equal(bounded.rows.length,10);
  const privateRun = await sim.run({custom:["电话13800138000"],respond:async message=>{assert.doesNotMatch(message,/13800138000/);return reply("好的");}});
  assert.doesNotMatch(JSON.stringify(privateRun),/13800138000/);
  console.log("Shopping simulator tests passed: adaptive branches, repetition review, handoff, API failure, stop, custom dialogue, max rounds, redaction");
})().catch(error=>{console.error(error);process.exitCode=1;});
