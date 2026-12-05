(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};

  function list(items, formatter, empty = "暂无数据") {
    if (!items?.length) return empty;
    return items.map((item, index) => `${index + 1}. ${formatter(item)}`).join("\n");
  }

  function dailyReport(metrics, insights) {
    const riskTotal = Object.values(metrics.risks).reduce((sum, value) => sum + value, 0);
    const change = metrics.comparison?.consultationChangePercent;
    const comparison = change === null || change === undefined ? "暂无上一周期基准" : `${change > 0 ? "+" : ""}${change}%`;
    return `《语枢客服日报》\n日期范围：${metrics.rangeLabel}\n数据时区：北京时间\n\n` +
      `咨询量：${metrics.consultations}（较上一周期 ${comparison}）\n` +
      `客服系统承接量：${metrics.handled}\n` +
      `人工介入量：${metrics.human}\n` +
      `客服系统承接率：${metrics.handlingRate}%\n` +
      `会话数量（估算）：${metrics.sessions}\n\n` +
      `问题 TOP5\n${list(metrics.faqTop10.slice(0, 5), item => `${item.name} ${item.count}条`)}\n\n` +
      `商品咨询 TOP5\n${list(metrics.products.slice(0, 5), item => `${item.title} ${item.total}条`)}\n\n` +
      `风险相关记录：${riskTotal}（各风险标签可能重叠）\n` +
      `退款相关咨询：${metrics.risks.refundRelated}\n` +
      `投诉咨询：${metrics.risks.complaints}\n` +
      `平台争议咨询：${metrics.risks.platformDisputes}\n\n` +
      `咨询高峰：${metrics.peak.count ? `${metrics.peak.label}，${metrics.peak.count}条` : "暂无数据"}\n` +
      `夜间咨询占比：${metrics.nightRatio}%\n\n` +
      `今日语枢洞察\n${list(insights, item => item)}\n\n` +
      `数据说明：统计仅覆盖插件实际捕获的数据；插件关闭或页面识别异常期间可能不完整。`;
  }

  function weeklyReport(metrics, insights) {
    return dailyReport(metrics, insights).replace("《语枢客服日报》", "《语枢客服近7天周报》");
  }

  core.reports = { dailyReport, weeklyReport };
})();
