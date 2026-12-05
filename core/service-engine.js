(() => {
  "use strict";
  const core = globalThis.__DCSA_CORE__ ||= {};
  const FACT_TTL = 10 * 60 * 1000;
  const LABELS = { product_link: "商品介绍", material: "材质", size: "尺寸", wrist: "手围",
    shipping: "发货时效", dispatch_today: "当天发货", courier: "快递", inventory: "库存",
    price: "价格", price_promotion: "优惠", customization: "改款加珠", risk: "退款、投诉或异常售后",
    human_request: "要求人工", unknown: "问题未识别", return_policy: "售后规则", authenticity_dispute: "真伪核实" };
  const SAFETY_HOLD = /intent_risk|customer_requested_human|intent_return_policy|intent_authenticity|shop_human_topic/;
  function reasonLabel(reason) {
    return ({ missing_live_inventory: "缺少实时库存", missing_fact_size: "缺少商品尺寸",
      missing_fact_shipping: "缺少商品发货时效", missing_shipping_promise: "缺少发货承诺",
      missing_courier: "缺少快递信息", missing_order_logistics: "尚未读取订单物流",
      missing_fact_detail: "缺少该商品细节的核实资料", verified_knowledge: "已匹配已核实问答",
      customization_requires_check: "改款需要核实", shop_human_topic: "命中店铺指定的人工处理问题",
      shop_forbidden_phrase: "回复包含店铺禁用措辞", intent_risk: "退款、投诉或异常售后需要人工核实",
      customer_requested_human: "顾客要求人工", repeated_unresolved: "连续两次未能回答",
      intent_return_policy: "售后规则需要核实", intent_authenticity_dispute: "真伪争议需要人工处理",
      safe_basic_question: "已匹配可回答的基础问题", intent_unknown: "暂未识别顾客问题",
      unsafe_promise: "回复包含未获准的承诺", internal_language: "回复包含内部工作术语",
      missing_product_context: "尚未确认商品", invalid_reply: "回复长度或内容不符合要求" })[reason] || "需要人工检查当前信息";
  }
  function buildEvidence(context, rules, now = Date.now()) {
    const p = context?.product;
    const item = rules.productRules?.[p?.id] || {};
    const live = Boolean(context?.updatedAt && now - context.updatedAt < FACT_TTL);
    const facts = [];
    function select(field, page, productRule, shopRule) {
      const value = live && page || productRule || shopRule || null;
      if (value) facts.push({ field, value, source: live && page ? "当前商品卡" : productRule ? "商品规则" : "店铺规则" });
      return value;
    }
    const enriched = { ...context };
    enriched.shipping = select("发货时效", context?.shipping, item.shipping, rules.shippingAppliesToAll ? rules.shipping : null);
    enriched.courier = select("快递", context?.courier, item.courier, rules.courier);
    enriched.size = select("尺寸", null, item.size, null);
    enriched.promotion = select("优惠", null, item.promotion, rules.promotion);
    enriched.material = select("材质", null, item.material, null);
    if (p) {
      facts.push({ field: "商品", value: p.name, source: "本店商品目录" });
      if (Number.isFinite(p.price)) facts.push({ field: "参考价", value: `${p.price}元`, source: "2026-08-08目录快照，非实时成交价" });
    }
    return { context: enriched, facts, unknown: ["实时库存", "当前订单状态", "具体到货日期",
      ...(!enriched.shipping ? ["商品发货时效"] : []), ...(!enriched.size ? ["商品尺寸"] : []), ...(!enriched.courier ? ["快递公司"] : [])],
      prohibited: ["保证今天发货", "保证到货日期", "承诺退款结果", "将快照库存当成实时库存"], capturedAt: now };
  }
  function knowledgeAllowed(entry, productId, now) {
    if (!entry || entry.approved !== true || !entry.answer) return false;
    if (entry.productId && entry.productId !== productId) return false;
    if (entry.expiresAt && entry.expiresAt < now) return false;
    return core.policy.inspectReply(entry.answer).safe;
  }
  function knowledgeCovers(entry, focus) {
    return core.policy.coversFocus(`${entry.question || ""}\n${entry.answer || ""}`, focus);
  }
  function relevantKnowledge(message, rules, productId, now = Date.now(), history) {
    const focus = core.policy.effectiveFocus(message, history);
    return (rules.knowledge || []).filter(entry => knowledgeAllowed(entry, productId, now) && knowledgeCovers(entry, focus));
  }
  class Dialogue {
    constructor() { this.states = new Map(); }
    get(key) {
      const row = this.states.get(key);
      return row && Date.now() - row.at < 4 * 3600000 ? row : null;
    }
    intent(message, kind, key, productId) {
      let intent = core.policy.classifyIntent(message, kind);
      const previous = this.get(key);
      // Follow-ups inherit intent only when the product is unchanged; numbers do not imply stock/fit.
      if (intent === "unknown" && previous?.productId === productId &&
          /^(?:那|这个|这款|它)?(?:呢|多大呢|多久呢|多少钱呢)[？?！!。\s]*$/.test(message)) {
        intent = previous.intent;
      }
      return intent;
    }
    remember(key, intent, productId) {
      const previous = this.get(key);
      this.states.set(key, { ...previous, intent, productId, at: Date.now() });
    }
    style(text, key, productId, rules) {
      const previous = this.get(key);
      if (previous?.sentProductId === productId) text = text.replace(/^【[^】]+】(?:这款)?\s*/, "");
      if (rules.tone === "concise") text = text.replace(/哈|啦|哦|呀|～/g, "");
      if (!previous?.greeted && rules.greeting !== false) text = core.reply.withBeijingGreeting(text);
      return text;
    }
    sent(key, productId) {
      this.states.set(key, { ...this.get(key), greeted: true, sentProductId: productId, at: Date.now() });
    }
  }
  function assess(message, context, rules, event, health, intent, history) {
    const evidence = buildEvidence(context, rules);
    const decision = core.policy.evaluate({ event, intent, context: evidence.context, domHealth: health });
    const topics = rules.humanTopics.split(/[\n，,、]/).map(s => s.trim()).filter(Boolean);
    if (event?.sender === "customer" && !event.blocked && topics.some(s => message.includes(s))) {
      Object.assign(decision, { action: "human", allowed: false, reason: "shop_human_topic" });
    }
    const riskHold = SAFETY_HOLD.test(decision.reason);
    const focus = core.policy.effectiveFocus(message, history);
    const specific = focus.parts.length + focus.claims.length > 0;
    let text = null;
    if (!riskHold && event?.sender === "customer" && !event.blocked && specific) {
      const hits = relevantKnowledge(message, rules, evidence.context?.product?.id, Date.now(), history);
      if (hits.length) {
        Object.assign(decision, { action: "allow", allowed: true, reason: "verified_knowledge" });
        text = hits[0].answer;
      } else {
        Object.assign(decision, { action: "human", allowed: false, reason: "missing_fact_detail" });
      }
    }
    if (decision.allowed && !text) {
      const ctx = evidence.context;
      if (intent === "inventory") {
        Object.assign(decision, { action: "human", allowed: false, reason: "missing_live_inventory" });
      } else if (intent === "wrist" && ctx.size) text = `这款标注的尺寸是：${ctx.size}。是否适合您的手围还需要结合成品内圈和松紧偏好确认。`;
      else if (intent === "size" && ctx.size) text = `这款的尺寸是：${ctx.size}`;
      else if (intent === "material" && ctx.material) text = `这款的材质是：${ctx.material}`;
      else if (intent === "material") {
        const titled = ctx.product ? core.catalog.materialsOf(ctx.product.name) : [];
        if (titled.length) text = `【${core.catalog.aliasOf(ctx.product.name)}】商品标题标注的材质是${titled.join("、")}。`;
        else {
          Object.assign(decision, { action: "human", allowed: false, reason: "missing_fact_detail" });
        }
      }
      else if (intent === "price_promotion" && ctx.promotion) text = ctx.promotion;
      else if (intent === "courier" && ctx.courier) text = `这款发${ctx.courier}，发出后可以在订单里查看物流。`;
      else if (intent === "shipping" && ctx.shipping) text = `这款的发货时效是${ctx.shipping}，这是发出时间，到货还要看收货地区和快递运输。`;
      else if (intent === "dispatch_today") text = `这款的发货时效是${ctx.shipping}，目前不能直接保证今天发出。`;
      else if (intent === "product_link") {
        const alias = core.catalog.aliasOf(ctx.product.name);
        const materials = ctx.material || core.catalog.materialsOf(ctx.product.name).join("、");
        text = `这款是【${alias}】${materials ? `，主要搭配${materials}` : ""}。目录参考价${ctx.product.price.toFixed(2)}元，当前价格请看商品页面。`;
        if (ctx.shipping) text += `发货时效是${ctx.shipping}。`;
      }
      else text = core.reply.answer(message, ctx, intent);
    }
    const missing = { shipping: "shipping", size: "size", wrist: "size", courier: "courier" }[intent];
    if (decision.allowed && missing && !evidence.context[missing] && decision.reason !== "verified_knowledge") {
      Object.assign(decision, { action: "human", allowed: false, reason: `missing_fact_${missing}` });
      text = null;
    }
    if (decision.allowed && intent === "customization") {
      Object.assign(decision, { action: "human", allowed: false, reason: "customization_requires_check" });
      text = null;
    }
    if (decision.allowed && /多久到|什么时候到|到哪了|查.*物流|物流.*进度/.test(message)) {
      Object.assign(decision, { action: "human", allowed: false, reason: "missing_order_logistics" });
      text = null;
    }
    if (text) {
      const blockedPhrases = rules.forbidden.split(/[\n，,、]/).map(s => s.trim()).filter(Boolean);
      const safety = core.policy.inspectReply(text);
      if (!safety.safe || blockedPhrases.some(s => text.includes(s))) {
        Object.assign(decision, { action: "human", allowed: false, reason: safety.safe ? "shop_forbidden_phrase" : safety.reason });
        text = null;
      }
    }
    evidence.decision = decision.reason;
    return { decision, evidence, text, intent };
  }
  function automation(mode, decision) {
    if (!decision.allowed) return "human";
    return mode === "draft" ? "draft" : "send";
  }
  function acknowledgement(intent) {
    if (intent === "human_request") return "收到您的消息了，您可以继续说下具体情况。";
    if (intent === "inventory") return "您想要哪个规格呢？库存还需要核实一下。";
    if (intent === "customization") return "看到您想调整规格了，能否加珠还需要核实，暂时不能直接答应。";
    return "收到，这个问题还需要核实一下具体情况。";
  }
  core.service = { buildEvidence, relevantKnowledge, Dialogue, assess, automation, acknowledgement, LABELS, reasonLabel };
})();
