"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
for (const name of ["analytics-store", "analytics-engine", "metrics-calculator", "insight-engine", "report-generator"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, "core", `${name}.js`), "utf8"), { filename: `${name}.js` });
}

const core = globalThis.__DCSA_CORE__;

class MemoryStorage {
  constructor() { this.data = {}; }
  async get(defaults) {
    const result = { ...defaults };
    for (const key of Object.keys(defaults)) {
      if (Object.hasOwn(this.data, key)) result[key] = structuredClone(this.data[key]);
    }
    return result;
  }
  async set(values) {
    Object.assign(this.data, structuredClone(values));
  }
}

function mockEvent(index, timestamp) {
  let intent = "unknown";
  if (index < 40) intent = "product_link";
  else if (index < 60) intent = "shipping";
  else if (index < 75) intent = "courier";
  else if (index < 85) intent = "size";
  else if (index < 90) intent = "return_policy";
  else if (index < 93) intent = "risk";

  const human = index >= 70 && index < 90;
  const autoReplied = index < 70;
  const riskMessage = intent === "return_policy" ? "我想退款退货" : (intent === "risk" ? "我要投诉" : `问题${index}`);
  return core.analyticsEngine.normalizeEvent({
    id: `mock_${index}`,
    timestamp: timestamp + index * 1000,
    conversationKey: `chat-${index % 10}`,
    message: riskMessage,
    event: { sender: "customer", kind: "customer_text", confidence: 0.99 },
    intent,
    decision: {
      action: human ? "human" : (autoReplied ? "allow" : "block"),
      allowed: autoReplied,
      reason: human ? (intent === "return_policy" ? "intent_return_policy" : "repeated_unresolved") : "safe_basic_question",
      intent
    },
    context: {
      product: { id: `p-${index % 5}`, name: `商品${index % 5}`, code: `sku-${index % 5}` },
      confidence: 1,
      shipping: index % 2 ? "15天内发货" : null,
      courier: null
    },
    domHealth: { healthy: true },
    handoffReason: human ? "manual_test" : null
  });
}

(async () => {
  const now = Date.now();
  const today = core.metrics.beijingParts(now).dateKey;
  const middayBeijing = Date.parse(`${today}T04:00:00Z`);
  const events = Array.from({ length: 100 }, (_, index) => mockEvent(index, middayBeijing));
  events.slice(0, 70).forEach(event => { event.handling.autoReplied = true; event.handling.blocked = false; });
  events.slice(70, 90).forEach(event => { event.handling.humanRequired = true; event.handling.autoReplied = false; });
  events.slice(90).forEach(event => { event.handling.autoReplied = false; event.handling.humanRequired = false; });

  const systemEvent = {
    ...mockEvent(101, middayBeijing), id: "system", sender: "system", eventType: "platform_event"
  };
  const merchantEvent = {
    ...mockEvent(102, middayBeijing), id: "merchant", sender: "merchant", eventType: "merchant_message"
  };
  const dataset = {
    events: [...events, systemEvent, merchantEvent],
    meta: { domHealth: { healthy: true, reason: "正常" } }
  };
  const metrics = core.metrics.buildMetrics(dataset, "today", now);
  assert.equal(metrics.consultations, 100, "系统消息和商家回复不能计入咨询量");
  assert.equal(metrics.handled, 70, "只有成功发送才计入承接量");
  assert.equal(metrics.human, 20, "人工介入量计算错误");
  assert.equal(metrics.handlingRate, 70, "承接率应为70%");
  assert.equal(metrics.sessions, 10, "匿名会话去重错误");
  assert.equal(metrics.categories.reduce((sum, item) => sum + item.count, 0), 100);
  assert.equal(metrics.risks.refundRelated, 5);
  assert.equal(metrics.risks.complaints, 3);
  assert.match(core.reports.dailyReport(metrics, core.insights.generate(metrics)), /客服系统承接率：70%/);

  const privacyRecord = events[0];
  assert.equal(privacyRecord.messageText, null, "不得保存顾客消息原文");
  assert.match(privacyRecord.sessionId, /^session_[0-9a-f]{8}$/);
  assert.ok(privacyRecord.messageHash, "应只保存消息哈希用于去重诊断");

  const storage = new MemoryStorage();
  const store = new core.analyticsStore.AnalyticsStore(storage, { retentionDays: 30 });
  assert.equal((await store.append(events[0])).stored, true);
  assert.equal((await store.append(events[0])).stored, false, "重复事件不能重复统计");
  const oldEvent = { ...events[1], id: "old", timestamp: now - 31 * 24 * 60 * 60 * 1000 };
  await store.append(oldEvent);
  const snapshot = await store.snapshot();
  assert.equal(snapshot.events.some(event => event.id === "old"), false, "超过30天的事件必须清理");
  assert.equal(snapshot.events.filter(event => event.id === events[0].id).length, 1);

  console.log("0.5.0 analytics tests passed (100 consultations + privacy/dedupe/retention)");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
