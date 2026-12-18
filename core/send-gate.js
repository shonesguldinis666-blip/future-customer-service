(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};
  const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

  // ── 回复闸门（04 dsh-ai-gates，MIT © 2026 dongdonga11；ES 模块 → IIFE 移植）──
  //
  // planReply 是纯函数闸门决策（离线可测），返回 reply / defer / skip。
  // 设计原则：幂等（同一条客户消息只回一次）、人工优先（人工刚回过 AI 闭嘴）、
  // 静默期（客户连发时等一等合并回复）、消息太旧不回、失败退避。
  // 本插件默认是草稿模式（不自动发），闸门同样适用于一键发送与自动接待路径。
  function planReply(p) {
    const {
      mode = "auto",
      globalEnabled = true,
      now = Date.now(),
      humanLastReplyAt = 0,
      humanCooldownMs = 5 * 60 * 1000,
      lastInboundAt = 0,
      silenceMs = 4000,
      aiLastReplyAt = 0,
      minGapMs = 8000,
      messageId = "",
      handledIds = [],
      aiCountToday = 0,
      maxPerThreadPerDay = 60,
      maxMessageAgeMs = 10 * 60 * 1000,
      lastAttemptAt = 0,
      lastAttemptMessageId = "",
      retryBackoffMs = 60 * 1000
    } = p || {};

    if (!globalEnabled) return { action: "skip", reason: "AI 总开关关闭" };
    if (mode !== "auto") return { action: "skip", reason: `会话模式=${mode}（人工接管/暂停）` };
    if (messageId && handledIds.includes(messageId)) return { action: "skip", reason: "这条消息已处理过（幂等）" };
    if (aiCountToday >= maxPerThreadPerDay) return { action: "skip", reason: "该会话今日 AI 回复已达上限" };
    if (lastInboundAt && now - lastInboundAt > maxMessageAgeMs) {
      const min = Math.round((now - lastInboundAt) / 60000);
      return { action: "skip", reason: `消息已过 ${min} 分钟，不再自动回（避免骚扰）` };
    }
    if (messageId && lastAttemptMessageId === messageId && lastAttemptAt && now - lastAttemptAt < retryBackoffMs) {
      return { action: "skip", reason: `同一条消息刚试过，等待退避（${Math.round((retryBackoffMs - (now - lastAttemptAt)) / 1000)}s）` };
    }
    if (humanLastReplyAt && now - humanLastReplyAt < humanCooldownMs) {
      const left = Math.ceil((humanCooldownMs - (now - humanLastReplyAt)) / 1000);
      return { action: "skip", reason: `人工刚回复过，AI 静默中（还剩 ${left}s）` };
    }
    if (lastInboundAt && now - lastInboundAt < silenceMs) {
      return { action: "defer", reason: "客户可能还在发，稍等合并回复", deferMs: silenceMs - (now - lastInboundAt) };
    }
    if (aiLastReplyAt && now - aiLastReplyAt < minGapMs) {
      return { action: "defer", reason: "距上次 AI 回复太近", deferMs: minGapMs - (now - aiLastReplyAt) };
    }
    return { action: "reply", reason: "ok" };
  }

  class SendGate {
    constructor() {
      this.sentAt = new Map();
      this.pending = new Set();
    }

    // recheck（可选）：发送前复查回调。闸门是在调模型之前判的，模型调用要几秒，
    // 这期间人工完全可能已经回复了（04 的实战教训：人工 17:31:43 回复，
    // AI 17:31:50 才发出去，抢在人工后面说话）。传入 recheck() 后，发送前会
    // 重新核对一次；返回 { ok: false, reason } 即拦截。不传则行为与原来一致。
    check({ enabled, armed, pageReady, conversationAllowed = true, decision, safety, dedupeKey, recheck }) {
      if (!enabled) return { allowed: false, reason: "auto_send_paused" };
      if (!armed) return { allowed: false, reason: "session_not_armed" };
      if (!pageReady) return { allowed: false, reason: "page_not_ready" };
      if (!conversationAllowed) return { allowed: false, reason: "conversation_handoff" };
      if (!decision?.allowed) return { allowed: false, reason: decision?.reason || "policy_blocked" };
      if (!safety?.safe) return { allowed: false, reason: safety?.reason || "unsafe_reply" };
      if (!dedupeKey) return { allowed: false, reason: "missing_dedupe_key" };
      if (this.pending.has(dedupeKey)) return { allowed: false, reason: "send_pending" };
      if (Date.now() - (this.sentAt.get(dedupeKey) || 0) < DEDUPE_WINDOW_MS) {
        return { allowed: false, reason: "duplicate" };
      }
      if (typeof recheck === "function") {
        let rc;
        try { rc = recheck(); } catch (e) { rc = { ok: false, reason: `复查异常：${(e && e.message) || e}` }; }
        if (!rc || rc.ok !== true) {
          return { allowed: false, reason: `recheck_failed:${(rc && rc.reason) || "未知"}` };
        }
      }
      return { allowed: true, reason: "send_allowed" };
    }

    reserve(key) { this.pending.add(key); }
    release(key) { this.pending.delete(key); }
    markSent(key) {
      this.pending.delete(key);
      this.sentAt.set(key, Date.now());
    }
  }

  core.sendGate = { SendGate, planReply };
})();
