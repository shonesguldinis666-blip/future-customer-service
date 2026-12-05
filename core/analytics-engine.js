(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};

  function hashText(value = "") {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function sessionIdFor(conversationKey) {
    return `session_${hashText(`dcsa:${conversationKey || "unknown"}`)}`;
  }

  function riskFlags(message = "", intent = "", event = {}) {
    const text = message.replace(/\s+/g, "");
    return {
      level: intent === "risk" || intent === "authenticity_dispute" ? "high"
        : intent === "return_policy" ? "medium" : "low",
      complaint: /投诉|差评|起诉|法律/.test(text),
      refund: /退款|退钱|退货|退换|售后/.test(text) || intent === "return_policy",
      platformDispute: /平台介入/.test(text) || event.platformType === "platform_intervention",
      quality: /破损|坏了|断了|质量|瑕疵|少件|漏发|错发/.test(text),
      overdueDispatch: /超时|还没发货/.test(text)
    };
  }

  function aftersaleType(intent, risk) {
    if (risk.complaint) return "complaint";
    if (risk.platformDispute) return "platform_dispute";
    if (risk.quality) return "quality_or_fulfillment";
    if (risk.refund || intent === "return_policy") return "refund_or_return";
    return null;
  }

  function eventIdFor({ conversationKey, event, message, productId, timestamp }) {
    const bucket = Math.floor(timestamp / 10000);
    const fingerprint = [conversationKey, event?.sender, event?.kind, message, productId, bucket].join("|");
    return `event_${hashText(fingerprint)}`;
  }

  function normalizeEvent(input, now = Date.now()) {
    const event = input.event || {};
    const intent = input.intent || null;
    const decision = input.decision || { action: "block", reason: event.reason || "unclassified" };
    const context = input.context || null;
    const product = context?.product || input.product || null;
    const timestamp = Number(input.timestamp || now);
    const message = String(input.message || "").slice(0, 500);
    const risk = riskFlags(message, intent || "", event);
    const handoffReason = input.handoffReason || (decision.action === "human" ? decision.reason : null);
    const id = input.id || eventIdFor({
      conversationKey: input.conversationKey,
      event,
      message: message.replace(/\s+/g, "").slice(0, 160),
      productId: product?.id || null,
      timestamp
    });

    return {
      id,
      shopId: "local_shop",
      sessionId: sessionIdFor(input.conversationKey),
      customerId: null,
      timestamp,
      eventType: event.kind || "unknown",
      sender: event.sender || "unknown",
      messageText: null,
      messageHash: message ? hashText(message) : null,
      intent,
      intentConfidence: intent === "unknown" || !intent ? 0.5 : Math.min(1, event.confidence || 0.9),
      product: {
        id: product?.id || null,
        title: product?.name || null,
        sku: product?.code || null
      },
      order: { id: null, status: null },
      aftersale: { type: aftersaleType(intent, risk), status: null },
      handling: {
        policyAction: decision.action || "block",
        autoReplied: false,
        humanRequired: Boolean(handoffReason),
        blocked: !decision.allowed,
        replyEdited: false,
        reason: handoffReason || decision.reason || null,
        sendFailure: null
      },
      risk,
      dataQuality: {
        domHealthy: Boolean(input.domHealth?.healthy),
        productKnown: Boolean(product?.id),
        orderAvailable: false,
        logisticsAvailable: Boolean(context?.shipping || context?.courier)
      }
    };
  }

  class AnalyticsEngine {
    constructor(store) {
      this.store = store;
      this.listeners = new Set();
    }

    subscribe(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }

    notify() {
      for (const listener of this.listeners) {
        try { listener(); } catch (_) {}
      }
    }

    async capture(input) {
      const record = normalizeEvent(input);
      const result = await this.store.append(record);
      if (result.stored) this.notify();
      return result.event;
    }

    async markSent(eventId) {
      const result = await this.store.update(eventId, {
        handling: { autoReplied: true, blocked: false, sendFailure: null },
        repliedAt: Date.now()
      });
      if (result) this.notify();
      return result;
    }

    async markSendFailure(eventId, reason) {
      const result = await this.store.update(eventId, {
        handling: { autoReplied: false, blocked: true, sendFailure: reason || "send_failed" }
      });
      if (result) this.notify();
      return result;
    }

    async recordDomHealth(health) {
      const result = await this.store.setDomHealth(health);
      this.notify();
      return result;
    }
  }

  core.analyticsEngine = {
    AnalyticsEngine, hashText, sessionIdFor, riskFlags, normalizeEvent, eventIdFor
  };
})();
