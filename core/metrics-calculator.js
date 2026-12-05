(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};
  const RANGE_DAYS = Object.freeze({ today: 1, yesterday: 1, "7d": 7, "30d": 30 });
  const RANGE_LABELS = Object.freeze({ today: "今日", yesterday: "昨日", "7d": "近7天", "30d": "近30天" });

  function beijingParts(timestamp) {
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date(timestamp));
    const value = type => parts.find(part => part.type === type)?.value || "00";
    return {
      dateKey: `${value("year")}-${value("month")}-${value("day")}`,
      hour: Number(value("hour"))
    };
  }

  function shiftDateKey(dateKey, days) {
    const [year, month, day] = dateKey.split("-").map(Number);
    const shifted = new Date(Date.UTC(year, month - 1, day + days));
    return shifted.toISOString().slice(0, 10);
  }

  function dateKeysForRange(range, now = Date.now()) {
    const today = beijingParts(now).dateKey;
    if (range === "yesterday") return [shiftDateKey(today, -1)];
    const days = RANGE_DAYS[range] || 1;
    return Array.from({ length: days }, (_, index) => shiftDateKey(today, index - days + 1));
  }

  function previousDateKeys(dateKeys) {
    const count = dateKeys.length;
    const first = dateKeys[0];
    return Array.from({ length: count }, (_, index) => shiftDateKey(first, index - count));
  }

  function percentChange(current, previous) {
    if (!previous) return null;
    return Math.round((current - previous) / previous * 1000) / 10;
  }

  function isConsultation(event) {
    return event.sender === "customer" && ["customer_text", "product_card"].includes(event.eventType);
  }

  function categoryFor(event) {
    if (event.risk?.platformDispute) return "平台争议";
    if (event.risk?.complaint) return "投诉";
    if (event.risk?.quality) return "售后";
    if (event.risk?.refund) return "退款退货";
    const labels = {
      product_link: "商品咨询", material: "商品咨询", authenticity: "商品咨询",
      inventory: "库存", size: "尺码", wrist: "尺码", price: "价格",
      price_promotion: "优惠", shipping: "发货", dispatch_today: "发货",
      courier: "物流", customization: "改款需求", return_policy: "退款退货",
      human_request: "人工服务", risk: "风险问题", unknown: "其他"
    };
    return labels[event.intent] || "其他";
  }

  function questionLabel(event) {
    const labels = {
      product_link: "商品介绍", material: "商品材质", inventory: "是否有货",
      size: "尺寸规格", wrist: "手围适配", price: "商品价格",
      price_promotion: "优惠改价", shipping: "发货时间", dispatch_today: "当天发货",
      courier: "快递公司", customization: "加珠改款", return_policy: "退换售后",
      human_request: "寻找人工", authenticity_dispute: "真伪争议", risk: "风险售后",
      unknown: "无法识别的问题"
    };
    return labels[event.intent] || categoryFor(event);
  }

  function handoffLabel(reason = "") {
    if (/customer_requested_human/.test(reason)) return "顾客要求人工";
    if (/refund|return_policy/.test(reason)) return "退款退货";
    if (/complaint/.test(reason)) return "投诉";
    if (/authenticity/.test(reason)) return "真伪争议";
    if (/repeated_unresolved|intent_unknown/.test(reason)) return "无法识别";
    if (/low_confidence/.test(reason)) return "低置信度";
    if (/missing_product/.test(reason)) return "商品信息不足";
    if (/missing_shipping|missing_courier/.test(reason)) return "页面数据缺失";
    if (/dom_unhealthy|page_not_ready/.test(reason)) return "页面识别异常";
    if (/risk/.test(reason)) return "高风险规则";
    return reason ? "其他人工原因" : "未标注原因";
  }

  function ranked(map, limit = 10) {
    const total = Array.from(map.values()).reduce((sum, value) => sum + value, 0);
    return Array.from(map, ([name, count]) => ({
      name, count, share: total ? Math.round(count / total * 1000) / 10 : 0
    })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
  }

  function buildMetrics(dataset, range = "today", now = Date.now()) {
    const dateKeys = dateKeysForRange(range, now);
    const wanted = new Set(dateKeys);
    const previousKeys = new Set(previousDateKeys(dateKeys));
    const allEvents = dataset?.events || [];
    const periodEvents = allEvents.filter(event => wanted.has(beijingParts(event.timestamp).dateKey));
    const consultations = periodEvents.filter(isConsultation);
    const previousConsultations = allEvents.filter(event => previousKeys.has(beijingParts(event.timestamp).dateKey) && isConsultation(event));
    const handledEvents = consultations.filter(event => event.handling?.autoReplied);
    const humanEvents = consultations.filter(event => event.handling?.humanRequired);
    const sessions = new Set(consultations.map(event => event.sessionId).filter(Boolean));
    const categoryCounts = new Map();
    const questionCounts = new Map();
    const handoffCounts = new Map();
    const hourCounts = Array.from({ length: 24 }, (_, hour) => ({ hour, count: 0 }));
    const dailyCounts = new Map(dateKeys.map(dateKey => [dateKey, 0]));
    const categoryDaily = {};
    const products = new Map();

    for (const event of consultations) {
      const category = categoryFor(event);
      const question = questionLabel(event);
      const { dateKey, hour } = beijingParts(event.timestamp);
      categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
      questionCounts.set(question, (questionCounts.get(question) || 0) + 1);
      hourCounts[hour].count += 1;
      dailyCounts.set(dateKey, (dailyCounts.get(dateKey) || 0) + 1);
      categoryDaily[category] ||= {};
      categoryDaily[category][dateKey] = (categoryDaily[category][dateKey] || 0) + 1;

      const productId = event.product?.id || "unknown";
      const productEntry = products.get(productId) || {
        id: productId,
        title: event.product?.title || "未知商品",
        total: 0,
        aftersales: 0,
        intents: new Map()
      };
      productEntry.total += 1;
      if (event.risk?.refund || event.risk?.complaint || event.risk?.quality || event.aftersale?.type) {
        productEntry.aftersales += 1;
      }
      productEntry.intents.set(question, (productEntry.intents.get(question) || 0) + 1);
      products.set(productId, productEntry);

      if (event.handling?.humanRequired) {
        const label = handoffLabel(event.handling.reason);
        handoffCounts.set(label, (handoffCounts.get(label) || 0) + 1);
      }
    }

    const productTop10 = Array.from(products.values()).map(product => ({
      id: product.id,
      title: product.title,
      total: product.total,
      aftersales: product.aftersales,
      primaryIntent: ranked(product.intents, 1)[0]?.name || "暂无"
    })).sort((a, b) => b.total - a.total).slice(0, 10);

    const peak = hourCounts.reduce((best, item) => item.count > best.count ? item : best, hourCounts[0]);
    const nightCount = hourCounts.filter(item => item.hour >= 22 || item.hour < 8)
      .reduce((sum, item) => sum + item.count, 0);
    const allAvailableDays = new Set(allEvents.map(event => beijingParts(event.timestamp).dateKey));
    const knownProducts = consultations.filter(event => event.product?.id).length;
    const domHealth = dataset?.meta?.domHealth || { healthy: false, reason: "暂无数据" };

    return {
      range,
      rangeLabel: RANGE_LABELS[range] || "今日",
      dateKeys,
      consultations: consultations.length,
      sessions: sessions.size,
      sessionsEstimated: true,
      handled: handledEvents.length,
      human: humanEvents.length,
      handlingRate: consultations.length ? Math.round(handledEvents.length / consultations.length * 1000) / 10 : 0,
      comparison: {
        consultations: previousConsultations.length,
        consultationChangePercent: percentChange(consultations.length, previousConsultations.length)
      },
      categories: ranked(categoryCounts),
      faqTop10: ranked(questionCounts),
      products: productTop10,
      handoffReasons: ranked(handoffCounts),
      hourly: hourCounts,
      peak: { hour: peak.hour, count: peak.count, label: `${String(peak.hour).padStart(2, "0")}:00—${String((peak.hour + 1) % 24).padStart(2, "0")}:00` },
      nightCount,
      nightRatio: consultations.length ? Math.round(nightCount / consultations.length * 1000) / 10 : 0,
      dailyTrend: dateKeys.map(dateKey => ({ dateKey, count: dailyCounts.get(dateKey) || 0 })),
      categoryDaily,
      risks: {
        refundRelated: consultations.filter(event => event.risk?.refund).length,
        complaints: consultations.filter(event => event.risk?.complaint).length,
        platformDisputes: consultations.filter(event => event.risk?.platformDispute).length,
        qualityOrFulfillment: consultations.filter(event => event.risk?.quality).length,
        highRisk: consultations.filter(event => event.risk?.level === "high").length
      },
      availableDays: allAvailableDays.size,
      limitedData: allAvailableDays.size < (RANGE_DAYS[range] || 1),
      quality: {
        messages: allEvents.length ? "正常" : "暂无数据",
        products: consultations.length === 0 ? "暂无数据" : (knownProducts / consultations.length >= 0.8 ? "正常" : "部分可用"),
        orders: "暂不可用",
        logistics: "部分可用",
        dom: domHealth.healthy ? "正常" : `异常：${domHealth.reason || "未知"}`,
        warning: domHealth.healthy ? "" : "当前页面数据读取异常，统计可能不完整。"
      }
    };
  }

  core.metrics = {
    RANGE_DAYS, RANGE_LABELS, beijingParts, shiftDateKey, dateKeysForRange, previousDateKeys, percentChange,
    isConsultation, categoryFor, questionLabel, handoffLabel, ranked, buildMetrics
  };
})();
