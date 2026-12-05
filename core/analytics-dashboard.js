(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"]/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
    })[character]);
  }

  function listRows(items, renderer, empty = "暂无数据") {
    if (!items?.length) return `<div class="empty">${empty}</div>`;
    return items.map(renderer).join("");
  }

  class AnalyticsDashboard {
    constructor({ mount, trigger, store, engine }) {
      this.mount = mount;
      this.trigger = trigger;
      this.store = store;
      this.engine = engine;
      this.range = "today";
      this.reportText = "";
      this.refreshTimer = 0;
      this.buildShell();
      this.bind();
    }

    buildShell() {
      this.mount.innerHTML = `
        <style>
          .analyticsOverlay[hidden] { display: none; }
          .analyticsOverlay { position: fixed; inset: 0; z-index: 2147483647; background: rgba(17,24,39,.38); font: 13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; color: #1f2937; }
          .analyticsCard { position: absolute; right: 18px; bottom: 22px; width: min(820px, calc(100vw - 36px)); max-height: min(830px, calc(100vh - 44px)); overflow: auto; border-radius: 16px; background: #f7f8fa; box-shadow: 0 24px 80px rgba(0,0,0,.28); }
          .analyticsHead { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 16px; background: #17181a; color: white; }
          .analyticsHead h2 { margin: 0; font-size: 17px; }
          .analyticsActions { display: flex; align-items: center; gap: 8px; }
          .analyticsActions select, .analyticsActions button { border: 0; border-radius: 8px; padding: 7px 10px; cursor: pointer; }
          .analyticsActions select { background: #fff; color: #202124; }
          .analyticsActions button { background: #34363a; color: #fff; }
          .analyticsClose { font-size: 18px; }
          .analyticsBody { padding: 14px; }
          .qualityWarning { margin-bottom: 12px; padding: 10px 12px; border-radius: 9px; background: #fff1f0; color: #b42318; }
          .limited { margin-bottom: 12px; color: #667085; }
          .metricGrid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
          .metric { padding: 13px; border-radius: 12px; background: white; border: 1px solid #edf0f2; }
          .metricLabel { color: #667085; }
          .metricValue { margin-top: 4px; font-size: 24px; font-weight: 700; color: #111827; }
          .metricNote { color: #98a2b3; font-size: 11px; }
          .sectionGrid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
          .section { padding: 13px; border-radius: 12px; background: white; border: 1px solid #edf0f2; min-width: 0; }
          .section.wide { grid-column: 1 / -1; }
          .section h3 { margin: 0 0 10px; font-size: 14px; }
          .row { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 10px; padding: 6px 0; border-top: 1px solid #f0f2f4; }
          .row:first-child { border-top: 0; }
          .rowName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .rowSub { color: #98a2b3; font-size: 11px; }
          .rowValue { font-weight: 650; }
          .barRow { display: grid; grid-template-columns: 78px 1fr 38px; align-items: center; gap: 8px; margin: 6px 0; }
          .barTrack { height: 8px; border-radius: 8px; background: #edf0f2; overflow: hidden; }
          .barFill { height: 100%; border-radius: 8px; background: #155eef; }
          .qualityGrid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 7px; }
          .qualityItem { padding: 8px; border-radius: 8px; background: #f7f8fa; }
          .qualityItem span { display: block; color: #667085; font-size: 11px; }
          .insight { margin: 7px 0; padding-left: 11px; border-left: 3px solid #155eef; }
          .empty { color: #98a2b3; padding: 8px 0; }
          .dataNote { margin-top: 10px; color: #98a2b3; font-size: 11px; }
          .groupTitle { margin: 14px 2px 0; color: #475467; font-size: 13px; font-weight: 700; }
          @media (max-width: 680px) { .metricGrid { grid-template-columns: 1fr 1fr; } .sectionGrid { grid-template-columns: 1fr; } .section.wide { grid-column: auto; } .qualityGrid { grid-template-columns: 1fr 1fr; } }
        </style>
        <div class="analyticsOverlay" hidden>
          <div class="analyticsCard" role="dialog" aria-label="语枢数据中心">
            <div class="analyticsHead">
              <h2>语枢数据中心 <small>V0.1</small></h2>
              <div class="analyticsActions">
                <select class="analyticsRange" aria-label="日期范围">
                  <option value="today">今日</option>
                  <option value="yesterday">昨日</option>
                  <option value="7d">近7天</option>
                  <option value="30d">近30天</option>
                </select>
                <button class="copyReport">复制日报</button>
                <button class="analyticsClose" aria-label="关闭">×</button>
              </div>
            </div>
            <div class="analyticsBody"><div class="empty">正在读取本地数据…</div></div>
          </div>
        </div>`;
      this.overlay = this.mount.querySelector(".analyticsOverlay");
      this.body = this.mount.querySelector(".analyticsBody");
      this.rangeSelect = this.mount.querySelector(".analyticsRange");
      this.copyButton = this.mount.querySelector(".copyReport");
    }

    bind() {
      this.trigger.addEventListener("click", () => this.open());
      this.mount.querySelector(".analyticsClose").addEventListener("click", () => this.close());
      this.overlay.addEventListener("click", event => { if (event.target === this.overlay) this.close(); });
      this.rangeSelect.addEventListener("change", () => {
        this.range = this.rangeSelect.value;
        this.refresh();
      });
      this.copyButton.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(this.reportText);
          this.copyButton.textContent = "已复制";
          setTimeout(() => { this.copyButton.textContent = "复制日报"; }, 1400);
        } catch (_) {
          this.copyButton.textContent = "复制失败";
        }
      });
      this.engine.subscribe(() => {
        if (this.overlay.hidden) return;
        clearTimeout(this.refreshTimer);
        this.refreshTimer = setTimeout(() => this.refresh(), 200);
      });
    }

    open() {
      this.overlay.hidden = false;
      this.refresh();
    }

    close() {
      this.overlay.hidden = true;
    }

    async refresh() {
      try {
        const dataset = await this.store.snapshot();
        const metrics = core.metrics.buildMetrics(dataset, this.range);
        const insights = core.insights.generate(metrics);
        this.reportText = core.reports.dailyReport(metrics, insights);
        this.render(metrics, insights);
      } catch (_) {
        this.body.innerHTML = '<div class="qualityWarning">本地统计数据暂时无法读取，不影响客服自动回复。</div>';
      }
    }

    render(metrics, insights) {
      const maxDaily = Math.max(1, ...metrics.dailyTrend.map(item => item.count));
      const change = metrics.comparison.consultationChangePercent;
      const comparisonNote = change === null ? "暂无上一周期基准"
        : `较上一周期 ${change > 0 ? "+" : ""}${change}%`;
      const warning = metrics.quality.warning ? `<div class="qualityWarning">${escapeHtml(metrics.quality.warning)}</div>` : "";
      const limited = metrics.limitedData && ["7d", "30d"].includes(metrics.range)
        ? `<div class="limited">当前仅有 ${metrics.availableDays} 天可用数据，不会补全缺失日期。</div>` : "";
      this.body.innerHTML = `${warning}${limited}
        <div class="metricGrid">
          <div class="metric"><div class="metricLabel">${metrics.rangeLabel}咨询</div><div class="metricValue">${metrics.consultations}</div><div class="metricNote">${comparisonNote}</div></div>
          <div class="metric"><div class="metricLabel">客服系统承接</div><div class="metricValue">${metrics.handled}</div><div class="metricNote">成功发送才计入</div></div>
          <div class="metric"><div class="metricLabel">人工介入</div><div class="metricValue">${metrics.human}</div><div class="metricNote">风险或无法处理</div></div>
          <div class="metric"><div class="metricLabel">承接率</div><div class="metricValue">${metrics.handlingRate}%</div><div class="metricNote">不是问题解决率</div></div>
        </div>
        <div class="groupTitle">客服数据</div>
        <div class="sectionGrid">
          <section class="section wide"><h3>咨询趋势（北京时间）</h3>
            ${listRows(metrics.dailyTrend, item => `<div class="barRow"><span>${escapeHtml(item.dateKey.slice(5))}</span><div class="barTrack"><div class="barFill" style="width:${Math.round(item.count / maxDaily * 100)}%"></div></div><strong>${item.count}</strong></div>`)}
          </section>
          <section class="section"><h3>问题分类</h3>
            ${listRows(metrics.categories, item => `<div class="row"><div class="rowName">${escapeHtml(item.name)}<div class="rowSub">占比 ${item.share}%</div></div><div class="rowValue">${item.count}</div></div>`)}
          </section>
          <section class="section"><h3>高频问题 TOP10</h3>
            ${listRows(metrics.faqTop10, item => `<div class="row"><div class="rowName">${escapeHtml(item.name)}</div><div class="rowValue">${item.count}</div></div>`)}
          </section>
          <section class="section"><h3>商品咨询排行</h3>
            ${listRows(metrics.products, item => `<div class="row"><div class="rowName" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}<div class="rowSub">主要：${escapeHtml(item.primaryIntent)} · 售后相关 ${item.aftersales}</div></div><div class="rowValue">${item.total}</div></div>`)}
          </section>
          <section class="section"><h3>人工介入原因</h3>
            ${listRows(metrics.handoffReasons, item => `<div class="row"><div class="rowName">${escapeHtml(item.name)}</div><div class="rowValue">${item.count}</div></div>`)}
          </section>
          <section class="section"><h3>风险问题</h3>
            <div class="row"><span>退款相关咨询</span><strong>${metrics.risks.refundRelated}</strong></div>
            <div class="row"><span>投诉咨询</span><strong>${metrics.risks.complaints}</strong></div>
            <div class="row"><span>平台争议咨询</span><strong>${metrics.risks.platformDisputes}</strong></div>
            <div class="row"><span>质量/履约相关</span><strong>${metrics.risks.qualityOrFulfillment}</strong></div>
            <div class="dataNote">仅代表咨询中出现相关内容，不等同于真实退款订单。</div>
          </section>
          <section class="section"><h3>咨询高峰</h3>
            <div class="row"><span>高峰时段</span><strong>${metrics.peak.count ? escapeHtml(metrics.peak.label) : "暂无"}</strong></div>
            <div class="row"><span>高峰咨询</span><strong>${metrics.peak.count}</strong></div>
            <div class="row"><span>夜间咨询占比</span><strong>${metrics.nightRatio}%</strong></div>
            <div class="row"><span>会话数量</span><strong>${metrics.sessions}（估算）</strong></div>
          </section>
          <section class="section wide"><h3>客户洞察 · 今日语枢洞察</h3>
            ${listRows(insights, insight => `<div class="insight">${escapeHtml(insight)}</div>`)}
          </section>
          <section class="section wide"><h3>数据质量</h3>
            <div class="qualityGrid">
              <div class="qualityItem"><span>消息数据</span>${escapeHtml(metrics.quality.messages)}</div>
              <div class="qualityItem"><span>商品数据</span>${escapeHtml(metrics.quality.products)}</div>
              <div class="qualityItem"><span>订单数据</span>${escapeHtml(metrics.quality.orders)}</div>
              <div class="qualityItem"><span>物流数据</span>${escapeHtml(metrics.quality.logistics)}</div>
              <div class="qualityItem"><span>页面读取</span>${escapeHtml(metrics.quality.dom)}</div>
            </div>
            <div class="dataNote">默认本地保存30天；不保存顾客姓名、手机号、地址、完整订单号或消息原文。</div>
          </section>
        </div>`;
    }
  }

  core.analyticsDashboard = { AnalyticsDashboard, escapeHtml };
})();
