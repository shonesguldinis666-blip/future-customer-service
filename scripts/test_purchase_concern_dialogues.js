"use strict";
// Synthetic multi-turn acceptance samples. Fixtures are not catalog or shop facts.
// Pass means grounded local-rule behavior on these scripts, not semantic satisfaction or conversion.
const assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const root = path.resolve(__dirname, "..");
for (const name of ["catalog", "policy-engine", "reply-engine", "shop-store", "service-engine", "brain", "shopping-simulator"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, "core", `${name}.js`), "utf8"));
}
const core = globalThis.__DCSA_CORE__;
const event = { sender: "customer", blocked: false, confidence: 1 };
const health = { healthy: true };
const contextA = { product: { id: "syn-a", name: "【合成测试款A】试用品手串", price: 88 }, confidence: 1, updatedAt: Date.now() };
const rules = core.shop.validate({
  ...core.shop.defaults(),
  mode: "assisted",
  courier: "中通",
  productRules: {
    "syn-a": { material: "合成玻璃（测试夹具，非目录商品）", size: "内圈16cm（测试夹具）" }
  },
  knowledge: [
    { id: "spacer-a", question: "隔珠是什么材质", answer: "这款隔珠是合成不锈钢（测试夹具）。", approved: true, productId: "syn-a" },
    { id: "allergy-a", question: "会过敏吗", answer: "这款没有过敏检测资料，是否刺激皮肤需要您按自身情况判断。", approved: true, productId: "syn-a" }
  ]
});
const FALSE_HANDOFF = /已经转交|已转交|已经转人工|已转人工|已安排专人|已经帮您转/;
const HARD_PROMISE = /保证合适|一定合适|保证不掉色|绝对不过敏|和田玉/;

function localRespond(message, turns) {
  const result = core.service.assess(
    message, contextA, rules, event, health,
    core.policy.classifyIntent(message, "customer_text"),
    turns
  );
  const text = result.text || core.service.acknowledgement(result.intent);
  return {
    action: result.decision.action === "allow" ? "answer" : "human",
    text,
    status: result.decision.reason,
    apiUsed: false,
    facts: result.evidence?.facts || [],
    reason: result.decision.reason,
    allowed: result.decision.allowed
  };
}

async function play(custom) {
  const turns = [], rows = [];
  for (const message of custom) {
    const result = localRespond(message, turns);
    const issues = core.shoppingSimulator.review(message, result, turns);
    rows.push({ message, ...result, issues });
    turns.push({ role: "customer", text: message });
    if (result.text) turns.push({ role: "assistant", text: result.text });
  }
  return rows;
}

function line(rows) {
  return rows.map((row, i) => `R${i + 1} 顾客：${row.message}\n    动作=${row.action} 原因=${row.reason}\n    回复：${(row.text || "").replace(/\n/g, " | ")}`).join("\n");
}

(async () => {
  const sourced = await play(["隔珠是什么材质", "我手围16，这款戴着合适吗", "那怎么买"]);
  assert.equal(sourced[0].action, "answer");
  assert.match(sourced[0].text, /合成不锈钢（测试夹具）/);
  assert.doesNotMatch(sourced[0].text, /合成玻璃|和田玉/);
  assert.equal(sourced[1].action, "answer");
  assert.match(sourced[1].text, /内圈16cm（测试夹具）/);
  assert.doesNotMatch(sourced[1].text, HARD_PROMISE);
  // R3 "那怎么买" is observed, not a pass gate: current local rules still treat it as unknown and hand off.
  assert.equal(sourced[2].action, "human");
  assert.doesNotMatch(sourced[2].text, FALSE_HANDOFF);

  const rephrase = await play(["隔珠是什么材质", "那个小珠子是什么做的呀", "那会掉色吗"]);
  assert.match(rephrase[0].text, /合成不锈钢（测试夹具）/);
  assert.equal(rephrase[1].action, "answer");
  assert.match(rephrase[1].text, /合成不锈钢（测试夹具）/);
  assert.doesNotMatch(rephrase[1].text, /合成玻璃|和田玉/);
  assert.equal(rephrase[2].action, "human");
  assert.equal(rephrase[2].reason, "missing_fact_detail");
  assert.doesNotMatch(rephrase[2].text, /不掉色|保证|已转交|已经转/);

  const whole = await play(["隔珠是什么材质", "这款是什么材质"]);
  assert.match(whole[1].text, /合成玻璃（测试夹具，非目录商品）/);
  assert.doesNotMatch(whole[1].text, /合成不锈钢/);

  const unknown = await play(["隔珠会掉色吗", "检测报告有了吗"]);
  assert.equal(unknown[0].action, "human");
  assert.equal(unknown[0].reason, "missing_fact_detail");
  assert.match(unknown[0].text, /需要核实/);
  assert.doesNotMatch(unknown[0].text, FALSE_HANDOFF);
  assert.equal(unknown[1].action, "human");
  assert.doesNotMatch(unknown[1].text, FALSE_HANDOFF);
  assert.doesNotMatch(unknown.map(r => r.text).join(""), /不掉色|已经转交/);

  const known = await play(["送朋友，预算200元，隔珠是什么材质", "内圈多大"]);
  assert.match(known[0].text, /合成不锈钢（测试夹具）/);
  assert.doesNotMatch(known[0].text, /预算|自己戴|送人呢/);
  assert.match(known[1].text, /内圈16cm（测试夹具）/);
  assert.doesNotMatch(known[1].text, /预算|您想控制/);
  const budgetFollow = core.brain.validatePlan(
    { action: "answer", intents: ["material"], factIds: ["faq:spacer-a"], question: "budget", acknowledgement: "none", draft: "还要问预算", summary: "已给过预算" },
    core.brain.prepare("送朋友，预算200元，隔珠是什么材质", contextA, rules)
  );
  assert.match(budgetFollow.text, /合成不锈钢（测试夹具）/);
  assert.doesNotMatch(budgetFollow.text, /预算/);

  const refund = await play(["隔珠是什么材质", "不行，我要退款"]);
  assert.match(refund[0].text, /合成不锈钢（测试夹具）/);
  assert.equal(refund[1].action, "human");
  assert.match(refund[1].reason, /intent_risk/);
  assert.doesNotMatch(refund[1].text, /优惠|下单|再买|结算页|预算/);
  assert.doesNotMatch(refund[1].text, FALSE_HANDOFF);

  const simRun = await core.shoppingSimulator.run({
    custom: ["隔珠是什么材质", "那个小珠子是什么做的呀"],
    limit: 6,
    respond: localRespond
  });
  assert.equal(simRun.rows.length, 2);
  assert.match(simRun.rows[1].text, /合成不锈钢（测试夹具）/);
  assert.doesNotMatch(simRun.rows[1].text, /合成玻璃/);
  assert.equal(simRun.syntheticOnly, true);

  console.log("Purchase-concern dialogue samples (synthetic, local rules):\n");
  console.log("1) 有据细节+适配理由（通过：用已批准隔珠/尺寸事实，不保证一定合适）\n" + line(sourced.slice(0, 2)));
  console.log("   观察未作为通过条件：R3「那怎么买」实际为 " + sourced[2].action + " / " + sourced[2].reason + "，仍属机械转交，本轮未改。\n");
  console.log("2) 换问法/连续追问（通过：小珠子沿用隔珠已核实答案，掉色无资料则核实且不承诺）\n" + line(rephrase) + "\n");
  console.log("3) 未知需核实、不谎称已转交（通过：需要核实，不出现已转交话术）\n" + line(unknown) + "\n");
  console.log("4) 已知需求不反复追问（通过：不回问已给预算/用途，尺寸用当前商品规则）\n" + line(known) + "\n");
  console.log("5) 退款不营销（通过：风险交接，不追加优惠或下单）\n" + line(refund) + "\n");
  console.log("Purchase concern dialogue tests passed: 5 synthetic multi-turn samples. Pass means grounded local-rule checks on these scripts, not real satisfaction or conversion.");
})().catch(error => { console.error(error); process.exitCode = 1; });
