(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};
  const PLATFORM_EVENTS = [
    ["refund_success", /同意退款|退款成功|退款至|退款总价|退回\d*张可用优惠券/],
    ["aftersale_complete", /售后完成/],
    ["order_closed", /订单已取消|订单已关闭/],
    ["platform_intervention", /平台介入/],
    ["browse_event", /用户正在查看商品|直播间浏览|正在浏览商品/],
    ["system_message", /系统消息|系统自动发送/]
  ];

  function platformEventType(text = "") {
    return PLATFORM_EVENTS.find(([, pattern]) => pattern.test(text))?.[0] || null;
  }

  function hasClassMarker(element, pattern, maxDepth = 4) {
    let current = element;
    for (let depth = 0; current && depth <= maxDepth; depth += 1, current = current.parentElement) {
      const classText = typeof current.className === "string" ? current.className : "";
      if (pattern.test(classText)) return true;
    }
    return false;
  }

  function nearestMessageScope(element) {
    let current = element;
    for (let depth = 0; current && depth <= 5; depth += 1, current = current.parentElement) {
      const role = current.getAttribute?.("role") || "";
      const classText = typeof current.className === "string" ? current.className : "";
      if (current.matches?.(core.dom.SELECTORS.incoming)
        || current.matches?.(core.dom.SELECTORS.outgoing)
        || /system[-_\s]?(message|msg)|notice|notification/i.test(classText)
        || role === "status" || role === "alert") return current;
    }
    return element;
  }

  function classify(element, sourceText, product = null) {
    const dom = core.dom;
    const messageScope = nearestMessageScope(element);
    const scopeText = messageScope && messageScope !== element
      ? `${sourceText} ${(messageScope.textContent || "").trim()}` : sourceText;
    const platformType = platformEventType(scopeText);
    const outgoing = Boolean(element?.matches?.(dom.SELECTORS.outgoing) || element?.closest?.(dom.SELECTORS.outgoing));
    const incoming = Boolean(element?.matches?.(dom.SELECTORS.incoming) || element?.closest?.(dom.SELECTORS.incoming));
    const systemMarker = hasClassMarker(element, /system[-_\s]?(message|msg)|notice|notification/i)
      || ["status", "alert"].includes(element?.getAttribute?.("role"));
    const card = element?.matches?.(dom.SELECTORS.productCard)
      ? element : (element?.closest?.(dom.SELECTORS.productCard) || element?.querySelector?.(dom.SELECTORS.productCard));

    let sender = "unknown";
    let confidence = 0;
    if (outgoing) {
      sender = "merchant";
      confidence = 1;
    } else if (platformType || systemMarker) {
      sender = "system";
      confidence = 1;
    } else if (incoming) {
      sender = "customer";
      confidence = 0.99;
    } else if (dom.visible(element)) {
      const rect = element.getBoundingClientRect();
      if (rect.left < window.innerWidth * 0.55) {
        sender = "customer";
        confidence = 0.72;
      }
    }

    let kind = "unknown";
    if (sender === "system") kind = "platform_event";
    else if (sender === "merchant") kind = "merchant_message";
    else if (product && card) kind = "product_card";
    else if (sender === "customer" && incoming) kind = "customer_text";

    const blocked = sender !== "customer" || Boolean(platformType) || kind === "unknown";
    const reason = platformType || (sender !== "customer" ? `sender_${sender}` : (kind === "unknown" ? "unknown_event" : ""));
    return { sender, kind, confidence, blocked, reason, platformType, card, sourceText };
  }

  core.eventParser = { platformEventType, classify };
})();
