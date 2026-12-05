(() => {
  "use strict";
  const core = globalThis.__DCSA_CORE__ ||= {};
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  class ServiceCenter {
    constructor({ mount, store, getCurrentKey, onResume, onRules, getProducts = () => [] }) {
      Object.assign(this, { mount, store, getCurrentKey, onResume, onRules, getProducts });
      this.records = [];
      this.tab = "rules";
      this.visible = false;
      this.mount.addEventListener("change", event => {
        if (event.target.name !== "productId") return;
        const saved = this.store.rules.productRules[event.target.value] || {};
        for (const field of ["shipping", "courier", "size", "material", "promotion"]) {
          this.mount.querySelector(`[name="product_${field}"]`).value = saved[field] || "";
        }
      });
      this.mount.addEventListener("click", async event => {
        const button = event.target.closest("button");
        if (!button) return;
        if (button.dataset.tab) { this.tab = button.dataset.tab; await this.render(); }
        if (button.dataset.action === "close") { this.visible = false; this.mount.innerHTML = ""; }
        if (button.dataset.action === "refresh") await this.render();
        if (button.dataset.action === "brain") {
          const response = await chrome.runtime.sendMessage({ type: "YUSHU_BRAIN_OPEN" });
          if (!response?.ok) this.status("请在扩展管理页点击“扩展程序选项”打开训练台。");
        }
        if (button.dataset.action === "resume") {
          try {
            const currentKey = this.getCurrentKey();
            if (await this.store.token(currentKey) !== button.dataset.token) throw new Error("请先切回这位顾客的原会话");
            await this.store.resolve(currentKey);
            this.onResume(currentKey);
            await this.render();
          } catch (error) { this.status(error.message); }
        }
      });
      this.mount.addEventListener("submit", async event => {
        event.preventDefault();
        try {
          const data = new FormData(event.target);
          const input = { ...this.store.rules, ...Object.fromEntries(data),
            greeting: data.has("greeting"), shippingAppliesToAll: data.has("shippingAppliesToAll"),
            productRules: { ...this.store.rules.productRules } };
          if (data.get("faqQuestion") || data.get("faqAnswer")) {
            if (!data.has("faqApproved")) throw new Error("请先核实新增问答内容并勾选确认");
            input.knowledge = [...(input.knowledge || []), { id: crypto.randomUUID(), question: String(data.get("faqQuestion")),
              answer: String(data.get("faqAnswer")), productId: String(data.get("faqProduct") || ""), approved: true }];
          }
          const removeIds = data.getAll("removeFaq");
          if (removeIds.length) input.knowledge = input.knowledge.filter(entry => !removeIds.includes(entry.id));
          const id = String(data.get("productId") || "").trim();
          if (id) input.productRules[id] = Object.fromEntries(["shipping", "courier", "size", "material", "promotion"].map(k => [k, data.get(`product_${k}`)]));
          await this.store.save(input);
          this.onRules();
          this.status("已保存，后续新消息使用这些规则。");
          for (const name of ["faqQuestion", "faqAnswer"]) { const field = event.target.elements.namedItem(name); if (field) field.value = ""; }
        } catch (error) { this.status(error.message); }
      });
    }
    status(text) { const el = this.mount.querySelector(".ys-status"); if (el) el.textContent = text; }
    add(record) {
      // Only derived labels, approved facts and generated text; no customer message bodies.
      this.records.unshift({ ...record, at: Date.now() });
      this.records = this.records.slice(0, 100);
      if (this.visible && this.tab === "evidence") this.render();
    }
    async open(tab = "rules") { this.visible = true; this.tab = tab; await this.render(); }
    field(name, label, value, hint = "") {
      return `<label>${label}<textarea name="${name}" maxlength="500" rows="2">${escape(value)}</textarea>${hint ? `<small>${hint}</small>` : ""}</label>`;
    }
    async render() {
      if (!this.visible) return;
      const tab = this.tab;
      const rules = this.store.rules;
      const rows = tab === "handoff" ? await this.store.queue() : [];
      const currentToken = await this.store.token(this.getCurrentKey());
      if (!this.visible || tab !== this.tab) return;
      let body = "";
      if (tab === "rules") {
        body = `<form><p>规则按当前飞鸽账号保存。发货、优惠等只填写您已确认的内容。</p>
          <label>店铺名称<input name="name" maxlength="100" value="${escape(rules.name)}"></label>
          <label>接待方式<select name="mode">${Object.entries(core.shop.MODES).map(([v, label]) => `<option value="${v}" ${rules.mode === v ? "selected" : ""}>${label}</option>`).join("")}</select></label>
          <p class="muted">建议模式：只展示回复；基础自动：可靠的基础问题自动发送；托管模式：基础自动＋需核实的问题发送一次承接语并进入人工队列。</p>
          <label>智能大脑<select name="brainMode">${[["off", "关闭：使用原本地规则"], ["shadow", "试运行：模型仅提供建议"], ["grounded", "接待：模型理解＋核实资料应答"]].map(([value, title]) => `<option value="${value}" ${rules.brainMode === value ? "selected" : ""}>${title}</option>`).join("")}</select></label>
          <p class="muted">开启后会将脱敏问题、近期对话及相关资料发送给Google，可能产生API费用。需先在训练台配置连接；模型自由拟稿不会直接自动发送。</p>
          <button type="button" data-action="brain">打开 Gemini 设置与训练台</button>
          <label>语气<select name="tone"><option value="natural">自然亲切</option><option value="concise" ${rules.tone === "concise" ? "selected" : ""}>简洁直接</option></select></label>
          <label class="check"><input type="checkbox" name="greeting" ${rules.greeting ? "checked" : ""}>首次回复按北京时间问候</label>
          ${this.field("shipping", "默认发货时效", rules.shipping, "混合现货、预售店铺请优先填写商品规则。")}
          <label class="check"><input type="checkbox" name="shippingAppliesToAll" ${rules.shippingAppliesToAll ? "checked" : ""}>确认默认时效适用于所有商品（商品卡和商品规则优先）</label>
          ${this.field("courier", "默认快递", rules.courier)}
          ${this.field("promotion", "已核实的优惠说明", rules.promotion)}
          ${this.field("postage", "运费规则（供人工查阅）", rules.postage)}
          ${this.field("aftersales", "售后规则（供人工查阅）", rules.aftersales)}
          ${this.field("forbidden", "禁止出现在回复中的措辞", rules.forbidden, "每行一条，例如：保证明天到。")}
          ${this.field("humanTopics", "额外需要人工的问题关键词", rules.humanTopics, "每行一条，匹配后暂停该会话自动接待。")}
          <details><summary>已核实问答（${rules.knowledge?.length || 0}条）</summary>
          <p>添加保养、包装等可复用知识。退款、改价和订单操作仍需人工。可删除过期问答，再添加修正版。</p>
          <label>适用范围<select name="faqProduct"><option value="">全店通用</option>${this.getProducts().map(p => `<option value="${escape(p.id)}">${escape(p.name)}</option>`).join("")}</select></label>
          ${this.field("faqQuestion", "顾客常见问法", "")}${this.field("faqAnswer", "已核实的回答", "")}
          <label><input type="checkbox" name="faqApproved">确认以上问答准确，可用于接待</label>
          ${(rules.knowledge || []).map(entry => `<article><b>${escape(entry.question)}</b><p>${escape(entry.answer)}</p><small>${entry.productId ? `商品 ${escape(entry.productId)}` : "全店通用"}</small><label><input type="checkbox" name="removeFaq" value="${escape(entry.id)}">保存时删除此条</label></article>`).join("")}</details>
          <details><summary>指定商品规则（已配置 ${Object.keys(rules.productRules).length} 件）</summary>
          <p>填写商品编号及对应事实；留空字段表示清除该商品对应规则。</p>
          <label>选择本店商品<select name="productId"><option value="">暂不修改商品规则</option>${this.getProducts().map(p => `<option value="${escape(p.id)}">${escape(p.name)}</option>`).join("")}</select></label>
          ${["shipping", "courier", "size", "material", "promotion"].map((k, i) => this.field(`product_${k}`, ["发货时效", "快递", "尺寸", "材质", "优惠"][i], "")).join("")}
          ${Object.entries(rules.productRules).map(([id, values]) => `<p><b>${escape(id)}</b> ${escape(Object.values(values).filter(Boolean).join("；"))}</p>`).join("")}</details>
          <button type="submit" class="primary">保存店铺规则</button></form>`;
      } else if (tab === "handoff") {
        body = `<p>待人工 ${rows.length} 条 · 按等待时间排列 · 每条代表一个会话</p><p class="muted">仅本浏览器、当前账号，保留7天。会话编号为匿名标识；当前会话会高亮，可在原页面核实处理后恢复自动接待。</p>` + rows.map(row => `<article class="${row.token === currentToken ? "current" : ""}">
          <b>${row.token === currentToken ? "当前顾客" : `会话 ${escape(row.token.slice(0, 8))}`}</b> · 等待 ${Math.max(0, Math.floor((Date.now() - row.createdAt) / 60000))} 分钟
          <p>诉求：${escape(core.service.LABELS[row.intent] || row.intent)}<br>商品：${escape(row.productName)}<br>状态：${escape(row.orderStatus)}<br>原因：${escape(core.service.reasonLabel(row.reason))}<br>建议：${escape(row.suggestion)}</p>
          <button data-action="resume" data-token="${escape(row.token)}" ${row.token !== currentToken ? "disabled" : ""}>已处理，恢复当前会话</button></article>`).join("") + (!rows.length ? "<article>暂无待人工处理的会话。</article>" : "");
      } else {
        body = `<p>当前页面最近 ${this.records.length} 次处理。规则检查结果不代表事实准确率；订单与实时库存尚未接入。</p>` + this.records.map(row => `<article><b>${escape(core.service.LABELS[row.intent] || row.intent)}</b> · ${escape(row.outcome)}<p>${escape(row.text || "未生成可发送回复")}</p>
          ${row.brain && row.brain.status !== "off" ? `<p>智能大脑：${escape(row.brain.status)}${row.brain.summary ? `<br>诉求：${escape(row.brain.summary)}` : ""}</p><details><summary>查看模型拟稿（未直接自动发送）</summary><p>${escape(row.brain.draft || "未产生拟稿")}</p></details>` : ""}
          <details><summary>查看回答依据</summary>${row.evidence.facts.map(f => `<p>${escape(f.field)}：${escape(f.value)}<br><small>来源：${escape(f.source)}</small></p>`).join("")}
          <p>未知：${escape(row.evidence.unknown.join("、"))}</p><p>处理依据：${escape(core.service.reasonLabel(row.evidence.decision))}</p></details></article>`).join("");
      }
      this.mount.innerHTML = `<style>
        .ys-center { position:fixed; inset:5vh 3vw 5vh auto; width:min(650px,94vw); z-index:2147483647; background:#fff; color:#182230; box-shadow:0 16px 70px #0004; border:1px solid #dde3eb; border-radius:16px; font:14px/1.6 -apple-system,sans-serif; display:flex; flex-direction:column; overflow:hidden }
        .ys-center * { box-sizing:border-box } .ys-center header,.ys-center nav { padding:14px 20px; display:flex; gap:8px; border-bottom:1px solid #edf0f5; align-items:center } .ys-center header b { flex:1; font-size:18px }
        .ys-center main { overflow:auto; padding:16px 22px } .ys-center label { display:block; margin:12px 0 } .ys-center textarea,.ys-center input:not([type=checkbox]),.ys-center select { display:block; width:100%; font:inherit; padding:8px; border:1px solid #cbd3df; border-radius:7px; background:white; color:#182230 }
        .ys-center small,.ys-center .muted { color:#667085 } .ys-center button { padding:8px 12px; border:0; border-radius:7px; background:#edf2fa; color:#25456e; cursor:pointer; font:inherit } .ys-center button:disabled { opacity:.5; cursor:default } .ys-center button.primary,.ys-center button.active { background:#235ae4; color:white }
        .ys-center article { border:1px solid #e3e8ef; border-radius:10px; padding:14px; margin:12px 0; overflow-wrap:anywhere } .ys-center .current { border-color:#235ae4 } .ys-center .ys-status { color:#175cd3; padding:8px 20px } .ys-center summary { cursor:pointer } .ys-center details { margin:12px 0 }
      </style><section class="ys-center" aria-label="语枢客服工作台"><header><b>语枢客服 · 工作台</b><button data-action="close">关闭</button></header>
      <nav>${[["rules", "店铺规则"], ["handoff", "人工接管"], ["evidence", "运行记录"]].map(([id, title]) => `<button data-tab="${id}" class="${tab === id ? "active" : ""}">${title}</button>`).join("")}<button data-action="refresh">刷新</button></nav><div class="ys-status" role="status"></div><main>${body}</main></section>`;
    }
  }
  core.serviceCenter = { ServiceCenter };
})();
