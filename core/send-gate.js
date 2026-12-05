(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};
  const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

  class SendGate {
    constructor() {
      this.sentAt = new Map();
      this.pending = new Set();
    }

    check({ enabled, armed, pageReady, conversationAllowed = true, decision, safety, dedupeKey }) {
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
      return { allowed: true, reason: "send_allowed" };
    }

    reserve(key) { this.pending.add(key); }
    release(key) { this.pending.delete(key); }
    markSent(key) {
      this.pending.delete(key);
      this.sentAt.set(key, Date.now());
    }
  }

  core.sendGate = { SendGate };
})();
