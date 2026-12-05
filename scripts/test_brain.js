"use strict";
const assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const root = path.resolve(__dirname, "..");
for (const name of ["catalog", "policy-engine", "reply-engine", "shop-store", "service-engine", "brain"]) vm.runInThisContext(fs.readFileSync(path.join(root, "core", name + ".js"), "utf8"));
const core = globalThis.__DCSA_CORE__, b = core.brain;
const rules = core.shop.validate({ ...core.shop.defaults(), brainMode: "grounded", courier: "中通", knowledge: [
  { id: "approved", question: "保养", answer: "洗澡建议取下。", approved: true },
  { id: "draft", question: "礼盒", answer: "赠送礼盒。", approved: false },
  { id: "expired", question: "礼盒", answer: "赠送礼盒。", approved: true, expiresAt: 1 },
  { id: "other", question: "礼盒", answer: "赠送礼盒。", approved: true, productId: "other" }
] });
const context = { product: { id: "demo", name: "白水晶手串", price: 199 }, confidence: 1, updatedAt: Date.now() };
const input = b.prepare("发啥快递", context, rules);
assert.ok(input.facts.find(f => f.id === "faq:approved"));
for (const id of ["draft", "expired", "other"]) assert.equal(input.facts.find(f => f.id === `faq:${id}`), undefined);
const plan = { action: "answer", intents: ["courier"], factIds: ["courier"], question: "none", acknowledgement: "none", draft: "保证明天到", summary: "询问快递" };
const result = b.validatePlan(plan, input);
const sale = { ...plan, question: "budget" };
assert.match(b.validatePlan(sale, input).text, /中通。\n.*预算/);
const knownBudget = b.prepare("预算200元", context, rules);
assert.doesNotMatch(b.validatePlan(sale, knownBudget).text, /预算/);
const askedBudget = b.prepare("还没想好", context, rules, [{role:"assistant", text:b.QUESTIONS.budget}]);
assert.doesNotMatch(b.validatePlan(sale, askedBudget).text, /预算/);
const paused = b.prepare("不用推荐，我再看看", context, rules);
assert.doesNotMatch(b.validatePlan(sale, paused).text, /预算/);
assert.equal(b.validatePlan({...plan, action:"clarify", factIds:[], question:"closing"}, paused).text, b.QUESTIONS.closing);
assert.doesNotMatch(b.validatePlan({...plan, question:"checkout"}, input).text, /下单/);
assert.match(b.validatePlan({...plan, question:"checkout"}, b.prepare("就这款，怎么买", context, rules)).text, /确认合适再下单/);
assert.equal(b.salesContext("送朋友，预算200元，手围是18", []).known.usage, true);
assert.equal(b.salesContext("送朋友，预算200元，手围是18", []).known.wrist, true);
assert.equal(b.validatePlan({...plan, question:"invented"}, input).valid, false);
assert.equal(result.text, "这款发中通。");
assert.doesNotMatch(result.text, /保证/);
assert.equal(b.validatePlan({ ...plan, factIds: ["invented"] }, input).valid, false);
assert.equal(b.validatePlan({ ...plan, factIds: [] }, input).valid, false);
assert.equal(b.validatePlan({ ...plan, intents: ["refund"] }, input).valid, false);
assert.equal(b.validatePlan({ ...plan, action: "clarify", question: "inject" }, input).valid, false);
assert.match(b.validatePlan({ ...plan, action: "clarify", question: "specification", factIds: [] }, input).text, /哪个颜色或规格/);
assert.doesNotMatch(b.redact("电话13800138000 邮箱test@example.com 订单123456789012"), /13800138000|test@example|123456789012/);
const memory = new b.Memory(); memory.append("a", "p1", "customer", "多少钱");
assert.equal(memory.history("b", "p1").length, 0); assert.equal(memory.history("a", "p2").length, 0);
for(let i=0;i<12;i++) memory.append("a", "p1", "customer", "问题" + i);
assert.equal(memory.history("a", "p1").length, 8);
const event = { sender: "customer", blocked: false, confidence: 1 }, health = { healthy: true };
function baseline(message) { return core.service.assess(message, context, rules, event, health, core.policy.classifyIntent(message, "customer_text")); }
(async () => {
  let calls = 0;
  const args = { message: "用啥物流", context, rules, event, health, history: [], baseline: baseline("用啥物流"), request: async () => { calls++; return { ok: true, plan }; } };
  assert.equal((await b.resolve({ ...args, rules: { ...rules, brainMode: "off" } })).brain.status, "off"); assert.equal(calls, 0);
  const shadow = await b.resolve({ ...args, rules: { ...rules, brainMode: "shadow" } }); assert.equal(shadow.text, args.baseline.text);
  assert.equal((await b.resolve(args)).text, "这款发中通。");
  const before = calls;
  await b.resolve({ ...args, message: "我要退款", baseline: baseline("我要退款") }); assert.equal(calls, before);
  const failed = await b.resolve({ ...args, request: async () => ({ ok: false, error: "timeout" }) }); assert.equal(failed.text, args.baseline.text);
  console.log("Brain tests passed: scope/expiry/approval, redact, context, off/shadow/grounded, unknown evidence, hallucinated draft, timeout and risk bypass");
})().catch(e => { console.error(e); process.exitCode=1; });
