"use strict";
// Synthetic fixtures only. These products and answers are not catalog or shop facts.
const assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const root = path.resolve(__dirname, "..");
for (const name of ["catalog", "policy-engine", "reply-engine", "shop-store", "service-engine", "brain"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, "core", `${name}.js`), "utf8"));
}
const core = globalThis.__DCSA_CORE__;
const event = { sender: "customer", blocked: false, confidence: 1 };
const health = { healthy: true };
const productA = { id: "syn-a", name: "【合成测试款A】试用品手串", price: 88 };
const productB = { id: "syn-b", name: "【合成测试款B】试用品手串", price: 99 };
const contextA = { product: productA, confidence: 1, updatedAt: Date.now() };
const contextB = { product: productB, confidence: 1, updatedAt: Date.now() };
const rules = core.shop.validate({
  ...core.shop.defaults(),
  mode: "assisted",
  brainMode: "grounded",
  courier: "中通",
  productRules: {
    "syn-a": { material: "合成玻璃（测试夹具，非目录商品）", size: "内圈16cm（测试夹具）" },
    "syn-b": { material: "合成树脂（测试夹具，非目录商品）", size: "内圈18cm（测试夹具）" }
  },
  knowledge: [
    { id: "spacer-a", question: "隔珠是什么材质", answer: "这款隔珠是合成不锈钢（测试夹具）。", approved: true, productId: "syn-a" },
    { id: "spacer-b", question: "隔珠是什么材质", answer: "这款隔珠是合成陶瓷（测试夹具）。", approved: true, productId: "syn-b" },
    { id: "draft-a", question: "隔珠是什么材质", answer: "这款隔珠是镀金（未批准测试夹具）。", approved: false, productId: "syn-a" },
    { id: "allergy-a", question: "会过敏吗", answer: "这款没有过敏检测资料，是否刺激皮肤需要您按自身情况判断。", approved: true, productId: "syn-a" }
  ]
});
const rulesNoSpacer = core.shop.validate({
  ...core.shop.defaults(),
  mode: "assisted",
  brainMode: "grounded",
  courier: "中通",
  productRules: { "syn-a": { material: "合成玻璃（测试夹具，非目录商品）" } },
  knowledge: []
});

function assess(message, ctx = contextA, r = rules) {
  return core.service.assess(message, ctx, r, event, health, core.policy.classifyIntent(message, "customer_text"));
}

(async () => {
  const sourced = assess("隔珠是什么材质");
  assert.equal(sourced.decision.action, "allow");
  assert.equal(sourced.decision.reason, "verified_knowledge");
  assert.match(sourced.text, /合成不锈钢（测试夹具）/);
  assert.doesNotMatch(sourced.text, /合成玻璃|合成陶瓷|镀金|和田玉/);

  const missing = assess("隔珠是什么材质", contextA, rulesNoSpacer);
  assert.equal(missing.decision.action, "human");
  assert.equal(missing.decision.reason, "missing_fact_detail");
  assert.equal(missing.text, null);

  const current = assess("隔珠是什么材质", contextA, rules);
  assert.match(current.text, /合成不锈钢（测试夹具）/);
  assert.doesNotMatch(current.text, /合成陶瓷|合成树脂/);
  const other = assess("隔珠是什么材质", contextB, rules);
  assert.match(other.text, /合成陶瓷（测试夹具）/);
  assert.doesNotMatch(other.text, /合成不锈钢|合成玻璃/);

  const fade = assess("这款会掉色吗", contextA, rulesNoSpacer);
  assert.equal(fade.decision.action, "human");
  assert.equal(fade.decision.reason, "missing_fact_detail");
  assert.equal(fade.text, null);
  assert.equal(core.policy.inspectReply("这款保证不掉色").safe, false);
  assert.equal(core.policy.inspectReply("绝对不过敏").safe, false);
  const allergy = assess("戴了会过敏吗");
  assert.equal(allergy.decision.reason, "verified_knowledge");
  assert.match(allergy.text, /没有过敏检测资料/);
  assert.doesNotMatch(allergy.text, /不过敏|不掉色|保证/);

  const generic = assess("这是什么材质");
  assert.equal(generic.decision.action, "allow");
  assert.match(generic.text, /合成玻璃（测试夹具，非目录商品）/);
  assert.doesNotMatch(generic.text, /合成树脂|合成不锈钢/);

  const courierPlan = { action: "answer", intents: ["courier"], factIds: ["courier"], question: "none", acknowledgement: "none", draft: "建议看看", summary: "询问快递" };
  const input = core.brain.prepare("发啥快递", contextA, rules);
  const withBudget = core.brain.validatePlan({ ...courierPlan, question: "budget" }, input);
  assert.match(withBudget.text, /中通/);
  assert.equal([...withBudget.text.matchAll(/您想控制在什么预算内呢？/g)].length, 1);
  const known = core.brain.prepare("预算200元，发啥快递", contextA, rules);
  assert.doesNotMatch(core.brain.validatePlan({ ...courierPlan, question: "budget" }, known).text, /预算/);
  const asked = core.brain.prepare("发啥快递", contextA, rules, [{ role: "assistant", text: core.brain.QUESTIONS.budget }]);
  assert.doesNotMatch(core.brain.validatePlan({ ...courierPlan, question: "budget" }, asked).text, /预算/);

  const openConcern = core.brain.prepare("隔珠是什么材质，就这款怎么买", contextA, rulesNoSpacer);
  assert.equal(openConcern.sales.stage, "purchase");
  const rushed = core.brain.validatePlan({
    action: "answer", intents: ["material"], factIds: ["material"], question: "checkout",
    acknowledgement: "none", draft: "直接下单", summary: "问隔珠并想买"
  }, openConcern);
  assert.equal(rushed.valid, false);
  assert.equal(rushed.action, "human");
  assert.equal(rushed.text, null);
  assert.equal(core.brain.nextStep("checkout", openConcern), "");

  const refund = assess("我要退款");
  assert.equal(refund.decision.action, "human");
  assert.match(refund.decision.reason, /intent_risk/);
  assert.equal(refund.text, null);
  let calls = 0;
  const guarded = await core.brain.resolve({
    message: "我要退款", context: contextA, rules, event, health, history: [], baseline: refund,
    request: async () => {
      calls += 1;
      return {
        ok: true,
        plan: { action: "answer", intents: ["price_promotion"], factIds: ["promotion"], question: "checkout", acknowledgement: "none", draft: "先买一串再退", summary: "退款" }
      };
    }
  });
  assert.equal(guarded.brain.status, "local_guard");
  assert.equal(guarded.decision.action, "human");
  assert.equal(guarded.text, null);
  assert.equal(calls, 0);

  const prepared = core.brain.prepare("隔珠是什么材质", contextA, rules);
  assert.ok(prepared.facts.find(item => item.id === "faq:spacer-a"));
  assert.equal(prepared.facts.find(item => item.id === "faq:draft-a"), undefined);
  const grounded = core.brain.validatePlan({
    action: "answer", intents: ["material"], factIds: ["faq:spacer-a"], question: "none",
    acknowledgement: "none", draft: "隔珠其实是和田玉", summary: "问隔珠"
  }, prepared);
  assert.equal(grounded.valid, true);
  assert.match(grounded.text, /合成不锈钢（测试夹具）/);
  assert.doesNotMatch(grounded.text, /和田玉|合成陶瓷/);

  console.log("Detail guidance tests passed: 8 targeted cases with synthetic fixtures");
})().catch(error => { console.error(error); process.exitCode = 1; });
