"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
for (const name of ["catalog", "dom", "event-parser", "context-store", "policy-engine", "reply-engine", "send-gate", "escalation-manager"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, "core", `${name}.js`), "utf8"), { filename: `${name}.js` });
}

const core = globalThis.__DCSA_CORE__;
const products = core.catalog.parse(fs.readFileSync(path.join(root, "assets", "product-catalog.psv"), "utf8"));
const product = products[0];
const contexts = {
  none: null,
  base: { product, source: "customer_card", confidence: 1, shipping: null, courier: null },
  shipping: { product, source: "customer_card", confidence: 1, shipping: "15天内发货", courier: null },
  courier: { product, source: "customer_card", confidence: 1, shipping: null, courier: "中通" }
};
const cases = JSON.parse(fs.readFileSync(path.join(root, "tests", "customer-service-cases.json"), "utf8"));

for (const item of cases) {
  const intent = core.policy.classifyIntent(item.message, "customer_text");
  assert.equal(intent, item.intent, `${item.name}: 意图分类错误`);
  const event = {
    sender: item.sender || "customer",
    blocked: item.eventBlocked || false,
    confidence: 0.99,
    reason: item.sender === "system" ? "system_message" : ""
  };
  const result = core.policy.evaluate({
    event,
    intent,
    context: contexts[item.context],
    domHealth: { healthy: true }
  });
  assert.equal(result.action, item.action, `${item.name}: 合规动作错误`);
  if (item.reason) assert.equal(result.reason, item.reason, `${item.name}: 拦截原因错误`);
}

const escalation = new core.escalation.EscalationManager();
const unknown = { action: "block", allowed: false, reason: "intent_unknown", intent: "unknown" };
assert.equal(escalation.record("chat-a", unknown).failureCount, 1, "第一次未知问题只记录，不暂停");
assert.equal(escalation.isPaused("chat-a"), false);
assert.equal(escalation.record("chat-a", unknown).paused, true, "连续第二次未知问题应暂停当前会话");
assert.equal(escalation.get("chat-a").reason, "repeated_unresolved");
assert.equal(escalation.isPaused("chat-b"), false, "其他顾客会话不应受到影响");

escalation.resume("chat-a");
assert.equal(escalation.isPaused("chat-a"), false, "人工处理后应可恢复自动接待");
escalation.record("chat-a", unknown);
escalation.record("chat-a", { action: "allow", allowed: true, reason: "safe_basic_question", intent: "price" });
assert.equal(escalation.get("chat-a").failureCount, 0, "成功回答应清除之前的失败计数");

const humanState = escalation.record("chat-c", {
  action: "human", allowed: false, reason: "customer_requested_human", intent: "human_request"
});
assert.equal(humanState.paused, true, "顾客找人工应立即暂停当前会话");

console.log(`0.5.0 customer-service cases passed (${cases.length} cases)`);
