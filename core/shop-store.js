(() => {
  "use strict";
  const core = globalThis.__DCSA_CORE__ ||= {};
  const MODES = { draft: "建议模式", assisted: "基础自动", managed: "托管模式" };
  const ORIGINAL_ACCOUNT = ""; // 接入自家店铺时，填入该店铺的飞鸽 selfId；留空则示例目录不做店铺限制（仅用于演示）。
  function scope(url) {
    const u = new URL(url);
    const account = u.searchParams.get("selfId");
    return u.hostname === "im.jinritemai.com" && account ? `douyin:${account}` : null;
  }
  function defaults() {
    return { version: 1, name: "", mode: "assisted", tone: "natural", greeting: true,
      shipping: "", shippingAppliesToAll: false, courier: "", promotion: "", postage: "",
      aftersales: "", forbidden: "", humanTopics: "", productRules: {}, brainMode: "off", knowledge: [], updatedAt: 0 };
  }
  function validate(input) {
    const out = defaults();
    if (!MODES[input?.mode]) throw new Error("请选择有效的接待模式");
    out.mode = input.mode;
    out.tone = input.tone === "concise" ? "concise" : "natural";
    out.greeting = input.greeting !== false;
    out.brainMode = ["off", "shadow", "grounded"].includes(input.brainMode) ? input.brainMode : "off";
    if (input.knowledge && (!Array.isArray(input.knowledge) || input.knowledge.length > 60)) throw new Error("知识库最多60条问答");
    out.knowledge = (input.knowledge || []).map((entry, index) => {
      if (typeof entry.question !== "string" || typeof entry.answer !== "string" || !entry.question.trim() || !entry.answer.trim() || entry.question.length > 200 || entry.answer.length > 500) throw new Error("问答需要有效问题和答案，问题最多200字、答案最多500字");
      const id = String(entry.id || `faq${index}`);
      if (!/^[\w-]{1,64}$/.test(id)) throw new Error("知识编号无效");
      return { id, question: entry.question.trim(), answer: entry.answer.trim(), productId: String(entry.productId || ""),
        approved: entry.approved === true, expiresAt: Number(entry.expiresAt) || 0 };
    });
    if (new Set(out.knowledge.map(e => e.id)).size !== out.knowledge.length) throw new Error("知识编号不能重复");
    out.shippingAppliesToAll = input.shippingAppliesToAll === true;
    for (const key of ["name", "shipping", "courier", "promotion", "postage", "aftersales", "forbidden", "humanTopics"]) {
      if (input[key] != null && typeof input[key] !== "string") throw new Error(`${key} 必须为文字`);
      out[key] = (input[key] || "").trim();
      if (out[key].length > 500) throw new Error("每项规则最多500字");
    }
    for (const [id, rule] of Object.entries(input.productRules || {}).slice(0, 1000)) {
      if (!/^[\w-]{1,64}$/.test(id)) throw new Error("商品编号格式无效");
      out.productRules[id] = {};
      for (const field of ["shipping", "courier", "size", "promotion", "material"]) {
        const value = String(rule[field] || "").trim();
        if (value.length > 500) throw new Error("商品规则最多500字");
        out.productRules[id][field] = value;
      }
    }
    out.updatedAt = Date.now();
    return out;
  }
  async function digest(value) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes)).map(x => x.toString(16).padStart(2, "0")).join("");
  }
  class ShopStore {
    constructor(shopScope, storage = chrome.storage.local) {
      this.scope = shopScope;
      this.storage = storage;
      this.rulesKey = `yushu.rules.v1:${shopScope}`;
      this.queuePrefix = `yushu.handoff.v1:${shopScope}:`;
      this.rules = defaults();
      this.pending = Promise.resolve();
    }
    async load() {
      if (!this.scope) return this.rules;
      const data = await this.storage.get(this.rulesKey);
      this.rules = data[this.rulesKey] ? validate(data[this.rulesKey]) : defaults();
      return this.rules;
    }
    async save(input) {
      if (!this.scope) throw new Error("未识别店铺，请从飞鸽工作台进入");
      const value = validate(input);
      await this.storage.set({ [this.rulesKey]: value });
      this.rules = value;
      return value;
    }
    async token(conversationKey) { return (await digest(`${this.scope}|${conversationKey}`)).slice(0, 32); }
    async getHandoff(conversationKey) {
      const key = this.queuePrefix + await this.token(conversationKey);
      const data = await this.storage.get(key);
      return data[key] || null;
    }
    enqueue(conversationKey, details) {
      // Serialize read/merge/write for successive messages in the same page.
      const operation = this.pending.then(async () => {
        const token = await this.token(conversationKey);
        const key = this.queuePrefix + token;
        const data = await this.storage.get(key);
        const old = data[key];
        const row = { token, status: "pending", intent: details.intent, reason: details.reason,
          productName: details.productName || "商品未确认", suggestion: details.suggestion || "请打开原会话核实顾客诉求",
          orderStatus: "未读取订单", createdAt: old?.status !== "resolved" && old?.createdAt || Date.now(),
          updatedAt: Date.now(), count: (old?.status !== "resolved" && old?.count || 0) + 1 };
        await this.storage.set({ [key]: row });
        return row;
      });
      this.pending = operation.catch(() => {});
      return operation;
    }
    async resolve(conversationKey) {
      await this.pending;
      const token = await this.token(conversationKey);
      const key = this.queuePrefix + token;
      const data = await this.storage.get(key);
      if (data[key]) await this.storage.set({ [key]: { ...data[key], status: "resolved", updatedAt: Date.now() } });
    }
    async queue() {
      const data = await this.storage.get(null);
      const cutoff = Date.now() - 7 * 86400000;
      const entries = Object.entries(data).filter(([key]) => key.startsWith(this.queuePrefix));
      const expired = entries.filter(([, row]) => row.updatedAt < cutoff).map(([key]) => key);
      if (expired.length) await this.storage.remove(expired);
      return entries.filter(([, row]) => row.updatedAt >= cutoff && row.status !== "resolved")
        .map(([, row]) => row).sort((a, b) => a.createdAt - b.createdAt);
    }
  }
  core.shop = { ShopStore, defaults, validate, scope, MODES, ORIGINAL_ACCOUNT };
})();
