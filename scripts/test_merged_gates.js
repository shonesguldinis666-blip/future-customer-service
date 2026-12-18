"use strict";

// 并入的第三方闸门与检测能力回归测试（01/02/03/04）。
// 覆盖：checkDraft / codeEscalation（03）、SensitiveFilter / Trie（01）、
// 红线关键词检测与规避检测（01+02）、planReply / validateReply / 发送前复查（04）。
// 不改动任何已有测试；本文件只新增断言。

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
for (const name of ["catalog", "dom", "event-parser", "context-store", "sensitive-filter", "policy-engine", "reply-engine", "send-gate", "escalation-manager", "shop-store", "service-engine", "brain"]) {
  vm.runInThisContext(fs.readFileSync(path.join(root, "core", `${name}.js`), "utf8"), { filename: `${name}.js` });
}

const core = globalThis.__DCSA_CORE__;
const sf = core.sensitiveFilter;
const policy = core.policy;

// ── 01 Trie / SensitiveFilter ──────────────────────────────────────────────
{
  const f = new sf.SensitiveFilter({ keywords: ["微信", "退款"], strategy: "strict" });
  assert.deepEqual(f.detect("加我微信"), ["微信"]);
  assert.deepEqual(f.detect("加我微信，退款怎么退"), ["微信", "退款"]);
  assert.equal(f.filter("加我微信"), "加我**");
  assert.deepEqual(f.detect("这款很好"), []);

  const f2 = new sf.SensitiveFilter({ keywords: ["转运"], whitelist: { "转运": ["转运中"] } });
  assert.deepEqual(f2.detect("包裹转运中"), []);
  assert.deepEqual(f2.detect("转运能招财"), ["转运"]);

  // 严格模式：拉丁词须有单词边界，不误伤英文单词。
  const f3 = new sf.SensitiveFilter({ keywords: ["qq"], strategy: "strict" });
  assert.deepEqual(f3.detect("加qq"), ["qq"]);
  assert.deepEqual(f3.detect("sqq"), []);
}

// ── 02 规避检测：规范化 / 拼音变体 / 繁简 ────────────────────────────────
{
  const norm = sf.normalizeText("微*信");
  assert.equal(norm.normalized, "微信");
  assert.equal(norm.posMap[0], 0);
  assert.equal(norm.posMap[1], 2);

  assert.deepEqual(sf.pinyinVariants("微信"), ["weixin", "wei xin", "wx"]);
  assert.deepEqual(sf.pinyinVariants("微"), []);
  assert.equal(sf.traditionalVariant("销量第一"), "銷量第一");
  assert.equal(sf.toSimplified("銷量第一"), "销量第一");

  // 直接关键词
  let hits = sf.detectRedlineKeywords("这款全网最低");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].keyword, "全网最低");
  assert.equal(hits[0].category, "absolute");

  // 白名单：物流状态“转运中”不拦
  assert.deepEqual(sf.detectRedlineKeywords("包裹转运中"), []);
  hits = sf.detectRedlineKeywords("转运能招财");
  assert.equal(hits.length, 2);

  // 拼音变体（ASCII 词边界）
  hits = sf.detectRedlineKeywords("加我weixin");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].keyword, "微信");
  assert.equal(hits[0].via, "pinyin");
  hits = sf.detectRedlineKeywords("zhaocai");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].keyword, "招财");
  // 短拼音不误报
  assert.deepEqual(sf.detectRedlineKeywords("sg"), []);

  // 符号干扰（拆字）
  hits = sf.detectRedlineKeywords("加我微*信");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].keyword, "微信");
  assert.equal(hits[0].via, "keyword");

  // 繁体
  hits = sf.detectRedlineKeywords("這款銷量第一");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].keyword, "销量第一");

  // 含干扰符的词（100%）
  hits = sf.detectRedlineKeywords("这款100%好");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].keyword, "100%");

  // 合规表述不误拦
  assert.deepEqual(sf.detectRedlineKeywords("这款发中通。"), []);
  assert.deepEqual(sf.detectRedlineKeywords("不能直接保证今天发哈"), []);
  assert.deepEqual(sf.detectRedlineKeywords("我第一时间告诉您"), []);
}

// ── 03 checkDraft / codeEscalation ────────────────────────────────────────
{
  const cfg = { allowedPrices: [9.9, 19, 29.9], floorPrice: 9.9, bannedPhrases: ["最低价", "全网最低", "保证销量"], forbidContact: true };

  assert.deepEqual(policy.checkDraft("这款全网最低，赶紧买", cfg), ["违规词「全网最低」"]);
  assert.deepEqual(policy.checkDraft("这款9.9元试修", cfg), []);
  assert.deepEqual(policy.checkDraft("这款5元", cfg), ["低于底价的金额 ¥5"]);
  // 拒绝语境复述买家出价，不拦截
  assert.deepEqual(policy.checkDraft("5块确实没法答应", cfg), []);
  assert.deepEqual(policy.checkDraft("加我微信详聊", cfg), ["出现站外联系方式"]);
  // 拒绝语境的站外联系，不拦截
  assert.deepEqual(policy.checkDraft("微信不方便加", cfg), []);
  assert.deepEqual(policy.checkDraft("电话13800138000", cfg), ["出现手机号"]);
  assert.deepEqual(policy.checkDraft("详情见 https://example.com", cfg), ["出现链接"]);
  assert.deepEqual(policy.checkDraft("这款很好，价格以页面为准", cfg), []);

  assert.equal(policy.codeEscalation("我要退款", "risk", cfg), "投诉/退款纠纷，必须老板处理");
  assert.equal(policy.codeEscalation("加我微信", "other", cfg), "买家要求站外联系");
  assert.equal(policy.codeEscalation("能开发票吗", "other", cfg), "付款/发票/签约，必须老板处理");
  assert.equal(policy.codeEscalation("便宜点，5块卖不卖", "price_promotion", cfg), "买家出价 ¥5 低于底价 ¥9.9");
  assert.equal(policy.codeEscalation("便宜点吧", "price_promotion", cfg), "砍价（底价不议价，草稿守价，老板知悉）");
  assert.equal(policy.codeEscalation("这款多少钱", "price", cfg), null);
}

// ── 04 validateReply / planReply / 发送前复查 ────────────────────────────
{
  assert.equal(policy.validateReply("这款赔您10元").ok, false);
  assert.equal(policy.validateReply("这款赔您10元").reason, "涉及退款/赔付，必须人工");
  assert.equal(policy.validateReply("十分钟就能好").reason, "不许承诺具体等待时间");
  assert.equal(policy.validateReply("保证不会坏").reason, "绝对化承诺");
  assert.equal(policy.validateReply("加我微信").reason, "引流/私下收款，必须人工");
  assert.equal(policy.validateReply("好评返现").reason, "诱导好评，必须人工");
  assert.equal(policy.validateReply("只剩最后几单").reason, "虚假稀缺，必须人工");
  assert.equal(policy.validateReply("包退").reason, "无法落地的承诺，必须人工");
  assert.equal(policy.validateReply("").reason, "空回复");
  assert.equal(policy.validateReply("x".repeat(401)).ok, false);
  const long = policy.validateReply("这款很好".repeat(60));
  assert.equal(long.ok, true);
  assert.match(long.warn, /偏长/);
  assert.deepEqual(policy.validateReply("这款发中通。"), { ok: true, reason: "", warn: "" });

  const plan = core.sendGate.planReply;
  assert.equal(plan({ globalEnabled: false }).action, "skip");
  assert.equal(plan({ mode: "human" }).action, "skip");
  assert.equal(plan({ messageId: "m1", handledIds: ["m1"] }).action, "skip");
  assert.equal(plan({ aiCountToday: 60, maxPerThreadPerDay: 60 }).action, "skip");
  assert.equal(plan({ now: 1000000, lastInboundAt: 1000000 - 11 * 60 * 1000 }).action, "skip");
  assert.equal(plan({ now: 1000000, humanLastReplyAt: 1000000 - 60000, humanCooldownMs: 300000 }).action, "skip");
  assert.equal(plan({ now: 1000000, lastInboundAt: 1000000 - 1000, silenceMs: 4000 }).action, "defer");
  assert.equal(plan({ now: 1000000, lastInboundAt: 1000000 - 10000, aiLastReplyAt: 1000000 - 1000, minGapMs: 8000 }).action, "defer");
  assert.equal(plan({ now: 1000000, lastInboundAt: 1000000 - 10000 }).action, "reply");

  // 发送前复查（SendGate.check 的 recheck 参数）
  const gate = new core.sendGate.SendGate();
  const gateInput = { enabled: true, armed: true, pageReady: true, decision: { allowed: true }, safety: { safe: true }, dedupeKey: "chat-r|price" };
  assert.equal(gate.check({ ...gateInput, recheck: () => ({ ok: false, reason: "人工已回复" }) }).reason, "recheck_failed:人工已回复");
  assert.equal(gate.check({ ...gateInput, recheck: () => ({ ok: true }) }).allowed, true);
  assert.equal(gate.check(gateInput).allowed, true);

  // inspectReply 接入红线关键词检测
  assert.equal(policy.inspectReply("这款全网最低").safe, false);
  assert.equal(policy.inspectReply("这款发中通。").safe, true);
}

// ── 04 brain.resolve 的 recheck ────────────────────────────────────────────
{
  const rules = core.shop.validate({ ...core.shop.defaults(), brainMode: "grounded", courier: "中通", knowledge: [
    { id: "approved", question: "保养", answer: "洗澡建议取下。", approved: true }
  ] });
  const context = { product: { id: "demo", name: "白水晶手串", price: 199 }, confidence: 1, updatedAt: Date.now() };
  const event = { sender: "customer", blocked: false, confidence: 1 };
  const health = { healthy: true };
  const b = core.brain;
  function baseline(message) { return core.service.assess(message, context, rules, event, health, core.policy.classifyIntent(message, "customer_text")); }
  const plan = { action: "answer", intents: ["courier"], factIds: ["courier"], question: "none", acknowledgement: "none", draft: "保证明天到", summary: "询问快递" };
  const args = { message: "用啥物流", context, rules, event, health, history: [], baseline: baseline("用啥物流"), request: async () => ({ ok: true, plan }) };
  (async () => {
    const okRecheck = await b.resolve({ ...args, recheck: () => ({ ok: true }) });
    assert.equal(okRecheck.text, "这款发中通。");
    const badRecheck = await b.resolve({ ...args, recheck: () => ({ ok: false, reason: "人工已回复" }) });
    assert.equal(badRecheck.text, null);
    assert.equal(badRecheck.decision.reason, "recheck_failed");
    console.log("Merged gates tests passed: checkDraft/codeEscalation, Trie/whitelist, redline keywords + evasion, planReply/validateReply/recheck");
  })().catch(e => { console.error(e); process.exitCode = 1; });
}
