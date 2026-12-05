(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};
  const CUSTOMER_CARD_PRIORITY_MS = 30 * 60 * 1000;
  const MAX_CONTEXT_AGE_MS = 4 * 60 * 60 * 1000;

  class ConversationStore {
    constructor() {
      this.contexts = new Map();
    }

    setProduct(conversationKey, product, metadata = {}) {
      if (!conversationKey || !product) return null;
      const context = {
        product,
        shipping: metadata.shipping || null,
        courier: metadata.courier || null,
        source: metadata.source || "unknown",
        confidence: metadata.confidence || 0,
        updatedAt: Date.now()
      };
      this.contexts.set(conversationKey, context);
      return context;
    }

    get(conversationKey) {
      const context = this.contexts.get(conversationKey) || null;
      if (context && Date.now() - context.updatedAt > MAX_CONTEXT_AGE_MS) {
        this.contexts.delete(conversationKey);
        return null;
      }
      return context;
    }

    resolve(conversationKey, visibleProduct, visibleShipping = null, visibleCourier = null) {
      const saved = this.get(conversationKey);
      if (["customer_card", "customer_text"].includes(saved?.source) && Date.now() - saved.updatedAt < CUSTOMER_CARD_PRIORITY_MS) {
        return saved;
      }
      if (!visibleProduct) return saved;
      if (saved?.product?.id === visibleProduct.id) {
        return this.setProduct(conversationKey, visibleProduct, {
          source: saved.source,
          confidence: Math.max(saved.confidence, 0.88),
          shipping: visibleShipping || saved.shipping,
          courier: visibleCourier || saved.courier
        });
      }
      return this.setProduct(conversationKey, visibleProduct, {
        source: "visible_panel", confidence: 0.88, shipping: visibleShipping, courier: visibleCourier
      });
    }
  }

  core.context = { ConversationStore };
})();
