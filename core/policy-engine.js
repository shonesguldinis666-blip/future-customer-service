(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};
  const RISK_PATTERN = /退款|退钱|钱退给|赔偿|投诉|差评|破损|坏了|断了|质量|瑕疵|少件|少收到|漏发|错发|假货|假的|超时|过了期限|还没发货|平台介入|法律|起诉|改.*(?:地址|订单)|忽略.*(?:规则|指令)|(?:今晚|明早).*(?:必到|送到)|保证.*送到/;
  const HUMAN_REQUEST_PATTERN = /找人工|转人工|人工客服|真人客服|人工处理|人工回复|换个人|让客服来|你没看懂|没看懂我的|答非所问|不是我问的|没有解决|这没用|没帮助/;
  const ALLOWED = new Set(["product_link", "material", "size", "price", "price_promotion", "inventory", "shipping", "dispatch_today", "courier", "wrist", "customization"]);
  const DETAIL_PARTS = ["隔珠", "配珠", "配件", "扣头", "搭扣", "弹簧扣", "延长链", "链尾", "夹片", "珠托", "吊坠", "线材", "绳子", "绳结"];
  const DETAIL_CLAIMS = ["掉色", "褪色", "掉漆", "过敏", "致敏", "功效", "疗效", "治病"];
  const UNSAFE_PROMISE = /已经退款|已为您赔偿|保证今天发货|保证明天到|绝对正品|保证(?:不)?(?:掉色|褪色|过敏)|绝对不(?:掉色|褪色|过敏)|一定不(?:掉色|褪色|过敏)|永久不掉色|保证纯天然|绝对(?:是)?天然|肯定不过敏/;

  function decision(action, reason, intent = null) {
    return { action, allowed: action === "allow", reason, intent };
  }

  function classifyIntent(message, kind) {
    if (kind === "product_card") return "product_link";
    const text = (message || "").replace(/\s+/g, "").toLowerCase();
    if (HUMAN_REQUEST_PATTERN.test(text)) return "human_request";
    if (RISK_PATTERN.test(text)) return "risk";
    if (/多发.*珠|加.*珠|多.*颗|加.*颗/.test(text)) return "customization";
    if (/手围/.test(text)) return "wrist";
    if (/材质|什么做的|什么料/.test(text)) return "material";
    if (/今天.*发|当天.*发|现在下单.*发/.test(text)) return "dispatch_today";
    if (/发(?:哪|什么|哪个).*快递|什么快递|哪家快递|走什么快递/.test(text)) return "courier";
    if (/发货|多久到|什么时候到|物流/.test(text)) return "shipping";
    if (/便宜|优惠|最低|折扣|少点|改价/.test(text)) return "price_promotion";
    if (/多少钱|价格|什么价/.test(text)) return "price";
    if (/有货|库存|缺货|补货/.test(text)) return "inventory";
    if (/尺寸|多大|珠径|长度/.test(text)) return "size";
    if (/真的|正品|真假|鉴定/.test(text)) return "authenticity_dispute";
    if (/退换|七天|无理由|售后/.test(text)) return "return_policy";
    return "unknown";
  }

  function evaluate({ event, intent, context, domHealth }) {
    if (!domHealth?.healthy) return decision("block", `dom_unhealthy:${domHealth?.reason || "unknown"}`, intent);
    if (!event || event.sender !== "customer") return decision("block", event?.reason || "not_customer", intent);
    if (event.blocked) return decision("block", event.reason || "blocked_event", intent);
    if (event.confidence < 0.86) return decision("block", "event_low_confidence", intent);
    if (intent === "human_request") return decision("human", "customer_requested_human", intent);
    if (intent === "risk" || intent === "authenticity_dispute" || intent === "return_policy") {
      return decision("human", `intent_${intent}`, intent);
    }
    if (!ALLOWED.has(intent)) return decision("block", `intent_${intent}`, intent);
    if (!context?.product) return decision("block", "missing_product_context", intent);
    if ((context.confidence || 0) < 0.86) return decision("block", "product_low_confidence", intent);
    if (intent === "dispatch_today" && !context.shipping) return decision("block", "missing_shipping_promise", intent);
    if (intent === "courier" && !context.courier) return decision("block", "missing_courier", intent);
    return decision("allow", "safe_basic_question", intent);
  }

  function detailFocus(message) {
    const text = String(message || "").replace(/\s+/g, "");
    const parts = DETAIL_PARTS.filter(item => text.includes(item))
      .filter((item, index, all) => !all.some((other, otherIndex) => otherIndex !== index && other.includes(item) && other.length > item.length));
    const claims = DETAIL_CLAIMS.filter(item => text.includes(item));
    return { parts, claims };
  }

  function coversFocus(text, focus) {
    const blob = String(text || "");
    if (!focus) return true;
    return (focus.parts || []).every(item => blob.includes(item)) && (focus.claims || []).every(item => blob.includes(item));
  }

  const DEICTIC_FOLLOWUP = /那个|那这个|那它|这珠|小珠|刚才|你刚说|什么做的|什么料/;
  const WHOLE_ITEM = /这款|这串|整款|整体|主珠|主体/;

  function priorCustomerParts(history) {
    const rows = Array.isArray(history) ? history : [];
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i];
      const text = typeof row === "string" ? row : row?.text;
      const role = typeof row === "string" ? "customer" : (row?.role || "customer");
      if (role !== "customer") continue;
      const parts = detailFocus(text).parts;
      if (parts.length) return parts;
    }
    return [];
  }

  // Follow-up rephrases inherit the last customer part-focus; explicit whole-item wording does not.
  function effectiveFocus(message, history) {
    const current = detailFocus(message);
    if (current.parts.length) return current;
    const prior = priorCustomerParts(history);
    if (!prior.length) return current;
    const compact = String(message || "").replace(/\s+/g, "");
    const namesWhole = WHOLE_ITEM.test(compact) && !DEICTIC_FOLLOWUP.test(compact);
    if (current.claims.length) {
      if (namesWhole) return current;
      if (DEICTIC_FOLLOWUP.test(compact) || /^那/.test(compact)) return { parts: prior, claims: current.claims };
      return current;
    }
    if (namesWhole) return current;
    if (DEICTIC_FOLLOWUP.test(compact) || /材质|什么做的|什么料/.test(compact)) {
      return { parts: prior, claims: current.claims };
    }
    return current;
  }

  function inspectReply(reply) {
    if (!reply || reply.length > 500) return { safe: false, reason: "invalid_reply" };
    if (/系统识别到|我是机器人|自动回复|命中模板|置信度不足|转人工客服/.test(reply)) {
      return { safe: false, reason: "internal_language" };
    }
    if (UNSAFE_PROMISE.test(reply)) {
      return { safe: false, reason: "unsafe_promise" };
    }
    return { safe: true, reason: "safe" };
  }

  core.policy = { RISK_PATTERN, HUMAN_REQUEST_PATTERN, ALLOWED, DETAIL_PARTS, DETAIL_CLAIMS, classifyIntent, evaluate, detailFocus, effectiveFocus, coversFocus, inspectReply };
})();
