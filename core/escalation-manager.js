(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};
  const FAILURE_LIMIT = 2;
  const COUNTED_REASONS = /intent_unknown|event_low_confidence|missing_product_context|product_low_confidence|missing_shipping_promise|missing_courier/;

  class EscalationManager {
    constructor() {
      this.states = new Map();
    }

    get(conversationKey) {
      return this.states.get(conversationKey) || {
        paused: false,
        reason: "",
        failureCount: 0,
        updatedAt: 0
      };
    }

    isPaused(conversationKey) {
      return this.get(conversationKey).paused;
    }

    pause(conversationKey, reason) {
      const previous = this.get(conversationKey);
      const state = {
        ...previous,
        paused: true,
        reason,
        updatedAt: Date.now()
      };
      this.states.set(conversationKey, state);
      return state;
    }

    resume(conversationKey) {
      const state = { paused: false, reason: "", failureCount: 0, updatedAt: Date.now() };
      this.states.set(conversationKey, state);
      return state;
    }

    record(conversationKey, decision) {
      const previous = this.get(conversationKey);
      if (previous.paused) return { ...previous, newlyPaused: false };

      if (decision?.action === "allow") {
        const state = { paused: false, reason: "", failureCount: 0, updatedAt: Date.now() };
        this.states.set(conversationKey, state);
        return { ...state, newlyPaused: false };
      }

      if (decision?.action === "human") {
        return { ...this.pause(conversationKey, decision.reason || "human_required"), newlyPaused: true };
      }

      if (COUNTED_REASONS.test(decision?.reason || "")) {
        const failureCount = previous.failureCount + 1;
        if (failureCount >= FAILURE_LIMIT) {
          return {
            ...this.pause(conversationKey, "repeated_unresolved"),
            failureCount,
            newlyPaused: true
          };
        }
        const state = { ...previous, failureCount, updatedAt: Date.now() };
        this.states.set(conversationKey, state);
        return { ...state, newlyPaused: false };
      }

      return { ...previous, newlyPaused: false };
    }
  }

  core.escalation = { EscalationManager, FAILURE_LIMIT };
})();
