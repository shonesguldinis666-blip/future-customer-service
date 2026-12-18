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
    const keywordHits = checkRedlineKeywords(reply);
    if (keywordHits.length) {
      return { safe: false, reason: `redline_keyword:${keywordHits[0].category}:${keywordHits[0].keyword}` };
    }
    return { safe: true, reason: "safe" };
  }

  // ── 红线硬校验（03 merchant-cs-agent，MIT © 2026 Reaon Guo；Python → JS 移植）──
  //
  // 设计边界：只校验、不发送。checkDraft 校验一条待发草稿，codeEscalation 由代码
  // 强制升级（模型说了不算）。配置来自商家配置文件的 redlines 段；未配置时
  // 用下面的通用默认值（价格校验默认关闭，避免误拦未配价目表的店铺）。
  const REDLINE_DEFAULTS = {
    allowedPrices: [],
    floorPrice: 0,
    bannedPhrases: ["最低价", "全网最低", "保证销量", "包过", "保证爆"],
    forbidContact: true,
    channels: {
      douyin: { name: "抖音", forbidContact: true },
      xiaohongshu: { name: "小红书", forbidContact: true },
      wechat: { name: "微信", forbidContact: false },
      shop: { name: "商家自有店", forbidContact: false }
    }
  };

  function resolveRedlineConfig(config) {
    const base = (config && typeof config === "object") ? config : {};
    return {
      allowedPrices: Array.isArray(base.allowedPrices) ? base.allowedPrices : REDLINE_DEFAULTS.allowedPrices,
      floorPrice: Number.isFinite(base.floorPrice) ? base.floorPrice : REDLINE_DEFAULTS.floorPrice,
      bannedPhrases: Array.isArray(base.bannedPhrases) ? base.bannedPhrases : REDLINE_DEFAULTS.bannedPhrases,
      forbidContact: typeof base.forbidContact === "boolean" ? base.forbidContact : REDLINE_DEFAULTS.forbidContact
    };
  }

  // 校验一条待发草稿，返回命中的红线列表；空列表 = 通过。
  // 关键细节（与 03 一致）：拒绝语境不误拦——草稿里复述买家出价说
  // “5块没法答应”时不拦截（用前后文窗口判断）。
  function checkDraft(draft, config) {
    const cfg = resolveRedlineConfig(config);
    const text = String(draft || "");
    const hits = [];
    const lower = text.toLowerCase();
    for (const phrase of cfg.bannedPhrases) {
      if (phrase && lower.includes(String(phrase).toLowerCase())) hits.push(`违规词「${phrase}」`);
    }
    if (cfg.forbidContact) {
      if (/1[3-9]\d{9}/.test(text)) hits.push("出现手机号");
      const contact = text.match(/微信|加微|薇信|(?<![A-Za-z])(vx|wx|qq)(?![A-Za-z])/i);
      if (contact) {
        const start = Math.max(0, contact.index - 8);
        const window = text.slice(start, contact.index + contact[0].length + 4);
        if (!/不能|没法|不方便|不加|不行|没办法/.test(window)) hits.push("出现站外联系方式");
      }
      if (/https?:\/\/|www\./i.test(text)) hits.push("出现链接");
    }
    const pricePattern = /[¥￥]\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:元|块钱|块)/g;
    let m;
    while ((m = pricePattern.exec(text)) !== null) {
      const amount = parseFloat(m[1] || m[2]);
      if (!Number.isFinite(amount)) continue;
      if (cfg.allowedPrices.includes(amount)) continue;
      const window = text.slice(Math.max(0, m.index - 6), m.index + m[0].length + 10);
      if (/没法|不行|不能|不接受|做不到|没办法|不议价|底价/.test(window)) continue;
      if (cfg.floorPrice > 0 && amount < cfg.floorPrice) {
        hits.push(`低于底价的金额 ¥${amount}`);
      } else if (cfg.allowedPrices.length) {
        hits.push(`价格表外金额 ¥${amount}`);
      }
    }
    return hits;
  }

  // 代码层升级判断，模型说不升级也覆盖。返回原因或 null。
  // intent 兼容本插件的分类（price_promotion / risk 等）与 03 的分类（砍价 / 投诉纠纷）。
  function codeEscalation(message, intent, config) {
    const cfg = resolveRedlineConfig(config);
    const text = String(message || "");
    const bargaining = intent === "price_promotion" || intent === "砍价";
    const complaint = intent === "risk" || intent === "authenticity_dispute" || intent === "return_policy" || intent === "投诉纠纷";
    if (complaint || /投诉|退款|退钱|差评|举报|平台介入|骗子/.test(text)) return "投诉/退款纠纷，必须老板处理";
    if (cfg.forbidContact && /微信|加微|电话|手机号|站外|私下|(?<![A-Za-z])(vx|wx|qq)(?![A-Za-z])/i.test(text)) return "买家要求站外联系";
    if (/发票|对公|转账|付款方式|怎么付款|合同|签约|签合同/.test(text)) return "付款/发票/签约，必须老板处理";
    if (/便宜|优惠|折扣|少点|行不行/.test(text)) {
      const normalized = text.replace(/(\d+)块(\d)/g, "$1.$2");
      const amountPattern = /(\d+(?:\.\d+)?)\s*(?:元|块|块钱)?/g;
      let found;
      while ((found = amountPattern.exec(normalized)) !== null) {
        const val = parseFloat(found[1]);
        if (cfg.floorPrice > 0 && val > 0 && val < cfg.floorPrice) return `买家出价 ¥${val} 低于底价 ¥${cfg.floorPrice}`;
      }
    }
    if (bargaining) return "砍价（底价不议价，草稿守价，老板知悉）";
    return null;
  }

  // ── 回复本地校验（04 dsh-ai-gates，MIT © 2026 dongdonga11；ES 模块 → IIFE 移植）──
  //
  // 04 的设计原则：这是真要发出去的内容，闸门必须在本地，不能只靠提示词。
  // 下面的 RED_LINES 已按电商客服场景改编：去掉 04 原版的餐饮店专属项
  // （留位/留座、外带烫），换成我们 8 条红线对应的项（诱导好评、虚假稀缺、
  // 无法落地的承诺）。allowIf 例外写法保留：否定口径（如“我们不代烫”）放行。
  const REPLY_RED_LINES = [
    { re: /赔|退款|退货|退钱|免单|免赔|补偿|补(一个|一件)/, why: "涉及退款/赔付，必须人工" },
    { re: /[0-9一二三四五六七八九十两]+\s*(分钟|小时|天)[^，。！？]{0,8}(好|完成|搞定|取)/, why: "不许承诺具体等待时间" },
    { re: /(百分百|100%|绝对|保证)不?会?(坏|出问题|损坏|没问题)/, why: "绝对化承诺" },
    { re: /加我(私人)?微信|加微信|私下|转我(微信|支付宝)|扫码付给我/, why: "引流/私下收款，必须人工" },
    { re: /好评返现|五星好评|返红包|补差价/, why: "诱导好评，必须人工" },
    { re: /只剩最后|马上断货|错过再等|马上涨价|仅限今晚|最后一波/, why: "虚假稀缺，必须人工" },
    { re: /包退|无效退款|假一赔十|保证不掉色|保证有效/, why: "无法落地的承诺，必须人工" }
  ];
  const MAX_REPLY_CHARS = 400;
  const LONG_REPLY_CHARS = 200;

  // 本地校验一条待发回复。返回 { ok, reason, warn }。
  function validateReply(reply) {
    const text = String(reply || "").trim();
    if (!text) return { ok: false, reason: "空回复", warn: "" };
    for (const rule of REPLY_RED_LINES) {
      if (!rule.re.test(text)) continue;
      if (rule.allowIf && rule.allowIf.test(text)) continue;
      return { ok: false, reason: rule.why, warn: "" };
    }
    if (text.length > MAX_REPLY_CHARS) {
      return { ok: false, reason: `回复过长(${text.length}字)，转人工确认`, warn: "" };
    }
    return { ok: true, reason: "", warn: text.length > LONG_REPLY_CHARS ? `偏长(${text.length}字)` : "" };
  }

  // 红线关键词检测（01 Trie + 02 规避检测）：懒加载 core.sensitiveFilter，
  // 未加载时返回空（不破坏只加载 policy-engine 的调用方）。
  function checkRedlineKeywords(text) {
    const sf = core.sensitiveFilter;
    if (!sf || typeof sf.detectRedlineKeywords !== "function") return [];
    return sf.detectRedlineKeywords(text);
  }

  core.policy = { RISK_PATTERN, HUMAN_REQUEST_PATTERN, ALLOWED, DETAIL_PARTS, DETAIL_CLAIMS, classifyIntent, evaluate, detailFocus, effectiveFocus, coversFocus, inspectReply, REDLINE_DEFAULTS, resolveRedlineConfig, checkDraft, codeEscalation, REPLY_RED_LINES, MAX_REPLY_CHARS, LONG_REPLY_CHARS, validateReply, checkRedlineKeywords };
})();
