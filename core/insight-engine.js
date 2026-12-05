(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};

  function generate(metrics, limit = 5) {
    const insights = [];
    const shipping = metrics.categoryDaily?.["发货"] || {};
    const recentShipping = metrics.dateKeys.slice(-3).map(key => shipping[key] || 0);
    if (recentShipping.length === 3 && recentShipping[0] < recentShipping[1] && recentShipping[1] < recentShipping[2]) {
      insights.push("近3天发货相关咨询持续增加，建议检查订单发货进度和商品页发货说明。");
    }

    const sizeCategory = metrics.categories.find(item => item.name === "尺码");
    if (sizeCategory?.count >= 3 && sizeCategory.share >= 40) {
      insights.push(`尺码与手围咨询占当前咨询的${sizeCategory.share}%，建议补充更清晰的尺寸说明。`);
    }

    if (metrics.consultations >= 5 && metrics.nightRatio >= 20) {
      insights.push(`22:00至次日08:00的咨询占${metrics.nightRatio}%，夜间咨询值得关注，建议保持相应客服覆盖。`);
    }

    const aftersaleProduct = metrics.products.find(product => product.aftersales >= 3 && product.aftersales / product.total >= 0.25);
    if (aftersaleProduct) {
      insights.push(`【${aftersaleProduct.title}】的售后相关咨询较集中，建议检查商品描述、质量或履约情况。`);
    }

    if (metrics.consultations >= 5 && metrics.human / metrics.consultations >= 0.3) {
      insights.push(`当前有${metrics.human}条咨询需要人工处理，建议优先查看人工介入原因并完善高频问题资料。`);
    }

    if (!insights.length && metrics.consultations > 0) {
      const top = metrics.categories[0];
      insights.push(`当前咨询主要集中在“${top?.name || "其他"}”，建议持续观察该类问题是否增加。`);
    }
    if (!metrics.consultations) insights.push("当前日期范围暂无可用咨询数据。");
    return insights.slice(0, limit);
  }

  core.insights = { generate };
})();
