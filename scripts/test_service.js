"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
globalThis.crypto ||= require("node:crypto").webcrypto;
for (const name of ["catalog", "policy-engine", "reply-engine", "shop-store", "service-engine"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, "core", `${name}.js`), "utf8"));
}
const core = globalThis.__DCSA_CORE__;
const product = { id: "p1", name: "【测试】白水晶手串", price: 99 };
const context = { product, confidence: 1, source: "customer_card", shipping: "预售15天内发货", courier: "中通", updatedAt: Date.now() };
const rules = { ...core.shop.defaults(), shipping: "48小时内发货", courier: "圆通", productRules: { p1: { shipping: "7天内发货", size: "内圈17cm" } } };
const event = { sender: "customer", confidence: 1, blocked: false };
const health = { healthy: true };
const assess = (message, ctx = context, r = rules) => core.service.assess(message, ctx, r, event, health, core.policy.classifyIntent(message, "customer_text"));
assert.equal(core.service.buildEvidence(context, rules).context.shipping, "预售15天内发货");
assert.equal(core.service.buildEvidence({ ...context, updatedAt: 1 }, rules).context.shipping, "7天内发货");
assert.equal(core.service.buildEvidence({ ...context, updatedAt: 1 }, { ...rules, productRules: {} }).context.shipping, null, "全店发货规则必须显式启用");
assert.equal(core.service.buildEvidence({ ...context, updatedAt: 1 }, { ...rules, productRules: {}, shippingAppliesToAll: true }).context.shipping, "48小时内发货");
assert.equal(assess("有货吗").decision.action, "human");
assert.equal(assess("给我退款").decision.action, "human");
assert.equal(assess("今天能发吗").decision.allowed, true);
assert.match(assess("今天能发吗").text, /不能直接保证/);
assert.equal(assess("多久到").decision.action, "human", "发货时效不能当到货日期");
assert.match(assess("多大尺寸").text, /内圈17cm/);
assert.equal(assess("多大尺寸", context, { ...rules, productRules: {} }).decision.action, "human");
assert.equal(assess("可以多发两颗珠子吗").decision.action, "human");
assert.equal(assess("给我刻字", context, { ...rules, humanTopics: "刻字" }).decision.action, "human");
assert.equal(assess("发哪个快递", context, { ...rules, forbidden: "中通" }).decision.action, "human");
assert.doesNotMatch(core.reply.productIntroduction(product), /原创设计/);
assert.doesNotMatch(assess("优惠呢").text, /没有额外改价/);
assert.equal(core.service.automation("draft", { allowed: true }), "draft");
assert.equal(core.service.automation("assisted", { allowed: true }), "send");
assert.equal(core.service.automation("managed", { allowed: false }), "human");
const dialogue = new core.service.Dialogue();
dialogue.remember("a", "shipping", "p1");
assert.equal(dialogue.intent("那多久呢", "customer_text", "a", "p1"), "shipping");
assert.equal(dialogue.intent("那多久呢", "customer_text", "a", "p2"), "unknown");
assert.equal(dialogue.intent("42呢", "customer_text", "a", "p1"), "unknown", "不能凭数字编造尺码/库存");
assert.match(dialogue.style("【测试】发中通。", "a", "p1", rules), /好呀|早呀/);
dialogue.sent("a", "p1");
assert.equal(dialogue.style("【测试】发中通。", "a", "p1", rules), "发中通。");
assert.match(dialogue.style("【测试】发中通。", "b", "p1", rules), /好呀|早呀/);
const data = {};
const storage = {
  async get(key) { if (key === null) return structuredClone(data); return { [key]: structuredClone(data[key]) }; },
  async set(obj) { Object.assign(data, structuredClone(obj)); },
  async remove(keys) { keys.forEach(k => delete data[k]); }
};
(async () => {
  const a = new core.shop.ShopStore("douyin:a", storage), b = new core.shop.ShopStore("douyin:b", storage);
  await a.save({ ...core.shop.defaults(), courier: "中通", mode: "managed" });
  await b.load(); assert.equal(b.rules.courier, "");
  const reload = new core.shop.ShopStore("douyin:a", storage); await reload.load();
  assert.equal(reload.rules.mode, "managed");
  await Promise.all([a.enqueue("customer1", { intent: "risk", reason: "intent_risk" }), a.enqueue("customer1", { intent: "risk", reason: "intent_risk" })]);
  assert.equal((await a.queue()).length, 1);
  assert.equal((await a.getHandoff("customer1")).count, 2);
  assert.equal((await b.queue()).length, 0);
  assert.equal((await reload.getHandoff("customer1")).status, "pending");
  assert.doesNotMatch(JSON.stringify(data), /customer1/, "不得保存顾客原始标识");
  await reload.resolve("customer1"); assert.equal((await a.queue()).length, 0);
  await a.enqueue("expired", { intent: "risk", reason: "intent_risk" });
  const expiredKey = a.queuePrefix + await a.token("expired");
  data[expiredKey].updatedAt = 1;
  await a.queue(); assert.equal(data[expiredKey], undefined);
  assert.equal(core.shop.scope("https://im.jinritemai.com/pc_seller_v2/main/workspace?selfId=123"), "douyin:123");
  assert.equal(core.shop.scope("https://im.jinritemai.com/pc_seller_v2/main/workspace"), null);
  assert.equal(core.shop.scope("https://im.jinritemai.com.evil.test/?selfId=123"), null);
  assert.throws(() => core.shop.validate({ mode: "invalid" }));
  for (const manifestPath of ["manifest.json"]) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, manifestPath)));
    assert.equal(manifest.version, "0.7.3");
    for (const file of manifest.content_scripts[0].js) assert.ok(fs.existsSync(path.join(root, path.dirname(manifestPath), file)), file);
  }
  console.log("0.6.0 service tests passed: evidence, modes, dialogue, store isolation, persistent handoff, retention and manifests");
})().catch(error => { console.error(error); process.exitCode = 1; });
