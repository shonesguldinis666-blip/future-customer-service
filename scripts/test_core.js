"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
for (const name of ["catalog", "dom", "event-parser", "context-store", "policy-engine", "reply-engine", "send-gate", "escalation-manager"]) {
  const source = fs.readFileSync(path.join(root, "core", `${name}.js`), "utf8");
  vm.runInThisContext(source, { filename: `${name}.js` });
}

const core = globalThis.__DCSA_CORE__;
const catalogText = fs.readFileSync(path.join(root, "assets", "product-catalog.psv"), "utf8");
const products = core.catalog.parse(catalogText);
assert.equal(products.length, 3, "示例商品目录应包含 3 件商品");

assert.equal(core.eventParser.platformEventType("同意退款，退款成功，退款至银行卡"), "refund_success");
assert.equal(core.eventParser.platformEventType("来自电商小助手的推荐"), null);
assert.equal(core.eventParser.platformEventType("用户正在查看商品"), "browse_event");

assert.equal(core.policy.classifyIntent("可以便宜一点吗", "customer_text"), "price_promotion");
assert.equal(core.policy.classifyIntent("这款多少钱", "customer_text"), "price");
assert.equal(core.policy.classifyIntent("大概多久发货", "customer_text"), "shipping");
assert.equal(core.policy.classifyIntent("今天能发吗", "customer_text"), "dispatch_today");
assert.equal(core.policy.classifyIntent("发哪个快递", "customer_text"), "courier");
assert.equal(core.policy.classifyIntent("退款什么时候到账", "customer_text"), "risk");
assert.equal(core.policy.classifyIntent("给我转人工客服", "customer_text"), "human_request");

const product = products[0];
const store = new core.context.ConversationStore();
const cardContext = store.setProduct("chat-a", product, { source: "customer_card", confidence: 1 });
const otherProduct = products[1];
assert.equal(store.resolve("chat-a", otherProduct)?.product.id, product.id, "最新顾客商品卡应优先于可能滞后的右侧面板");

const safeEvent = { sender: "customer", blocked: false, confidence: 0.99 };
const healthy = { healthy: true };
assert.equal(core.policy.evaluate({ event: safeEvent, intent: "price", context: cardContext, domHealth: healthy }).allowed, true);
assert.equal(core.policy.evaluate({ event: safeEvent, intent: "courier", context: cardContext, domHealth: healthy }).reason, "missing_courier");
assert.equal(core.policy.evaluate({ event: safeEvent, intent: "dispatch_today", context: cardContext, domHealth: healthy }).reason, "missing_shipping_promise");
assert.equal(core.policy.evaluate({ event: safeEvent, intent: "risk", context: cardContext, domHealth: healthy }).allowed, false);
assert.equal(core.policy.evaluate({ event: safeEvent, intent: "risk", context: cardContext, domHealth: healthy }).action, "human");
assert.equal(core.policy.evaluate({ event: safeEvent, intent: "human_request", context: cardContext, domHealth: healthy }).reason, "customer_requested_human");
assert.equal(core.policy.evaluate({ event: { sender: "system", blocked: true, confidence: 1 }, intent: "product_link", context: cardContext, domHealth: healthy }).allowed, false);
assert.equal(core.policy.evaluate({ event: safeEvent, intent: "price", context: null, domHealth: healthy }).allowed, false);
assert.equal(core.policy.evaluate({ event: safeEvent, intent: "price", context: cardContext, domHealth: { healthy: false, reason: "未找到输入框" } }).allowed, false);

const priceReply = core.reply.answer("多少钱", cardContext, "price");
assert.match(priceReply, /参考价/);
assert.equal(core.reply.beijingGreeting(new Date("2026-08-14T22:00:00Z")), "早呀");
assert.equal(core.reply.beijingGreeting(new Date("2026-08-14T01:30:00Z")), "早上好呀");
assert.equal(core.reply.beijingGreeting(new Date("2026-08-14T04:00:00Z")), "中午好呀");
assert.equal(core.reply.beijingGreeting(new Date("2026-08-14T07:00:00Z")), "下午好呀");
assert.equal(core.reply.beijingGreeting(new Date("2026-08-14T12:00:00Z")), "晚上好呀");
assert.equal(core.reply.beijingGreeting(new Date("2026-08-14T17:00:00Z")), "您好呀");
assert.match(core.reply.withBeijingGreeting("这款有货哦", new Date("2026-08-14T04:00:00Z")), /^中午好呀，/);
assert.doesNotMatch(core.reply.productIntroduction(product), /^亲[，,]/, "商品介绍不应依赖固定亲昵称呼");
const logisticsContext = { ...cardContext, shipping: "15天内发货", courier: "中通" };
assert.match(core.reply.answer("今天能发吗", logisticsContext, "dispatch_today"), /不能直接保证今天发/);
assert.match(core.reply.answer("发哪个快递", logisticsContext, "courier"), /中通/);
assert.equal(core.policy.inspectReply("已经退款，请放心").safe, false);

const gate = new core.sendGate.SendGate();
const gateInput = {
  enabled: true,
  armed: true,
  pageReady: true,
  decision: { allowed: true },
  safety: { safe: true },
  dedupeKey: "chat-a|price"
};
assert.equal(gate.check(gateInput).allowed, true);
gate.reserve(gateInput.dedupeKey);
assert.equal(gate.check(gateInput).reason, "send_pending");
gate.markSent(gateInput.dedupeKey);
assert.equal(gate.check(gateInput).reason, "duplicate");
assert.equal(gate.check({ ...gateInput, dedupeKey: "chat-b|price", conversationAllowed: false }).reason, "conversation_handoff");

const escalation = new core.escalation.EscalationManager();
assert.equal(escalation.record("chat-a", { action: "block", reason: "intent_unknown" }).paused, false);
assert.equal(escalation.record("chat-a", { action: "block", reason: "intent_unknown" }).paused, true);
assert.equal(escalation.isPaused("chat-b"), false, "暂停状态必须限制在当前顾客会话");

const originalDom = core.dom;
core.dom = {
  SELECTORS: { outgoing: ".messageIsMe", incoming: ".messageNotMe", productCard: ".msgItemWrap" },
  visible: () => true
};
function fakeElement({ incoming = false, outgoing = false, card = false, left = 100 } = {}) {
  return {
    parentElement: null,
    className: incoming ? "messageNotMe" : (outgoing ? "messageIsMe" : ""),
    matches(selector) {
      return (selector === ".messageNotMe" && incoming)
        || (selector === ".messageIsMe" && outgoing)
        || (selector === ".msgItemWrap" && card);
    },
    closest(selector) { return this.matches(selector) ? this : null; },
    querySelector() { return null; },
    getAttribute() { return null; },
    getBoundingClientRect() { return { left }; }
  };
}
const incomingProduct = core.eventParser.classify(fakeElement({ incoming: true, card: true }), "商品推荐", product);
assert.equal(incomingProduct.sender, "customer");
assert.equal(incomingProduct.kind, "product_card");
assert.equal(incomingProduct.blocked, false);
const refundCard = core.eventParser.classify(fakeElement({ incoming: true, card: true }), "退款成功，退款至银行卡", product);
assert.equal(refundCard.sender, "system");
assert.equal(refundCard.blocked, true);
const refundParent = fakeElement({ incoming: true });
refundParent.textContent = "同意退款，退款成功，退款至银行卡";
const nestedProductCard = fakeElement({ card: true });
nestedProductCard.parentElement = refundParent;
nestedProductCard.closest = selector => selector === ".messageNotMe" ? refundParent : (nestedProductCard.matches(selector) ? nestedProductCard : null);
const nestedRefund = core.eventParser.classify(nestedProductCard, "【示例】白水晶手串", product);
assert.equal(nestedRefund.sender, "system", "退款容器内的商品子卡片也必须识别为系统事件");
assert.equal(nestedRefund.blocked, true);
core.dom = originalDom;

console.log("0.5.0 core tests passed");
