(() => {
  "use strict";
  const core = globalThis.__DCSA_CORE__ ||= {};
  const profiles = {
    gift: { name: "送礼选购", opening: "想挑个送朋友的，不知道咋选", steps: ["怎么包装的呀", "能戴着冲凉不", "就这款吧，怎么买", "谢谢，我再看看"] },
    price: { name: "价格犹豫", opening: "多少米啊，别家看着更便宜", steps: ["还能少点不", "运费怎么算", "我再看看，先别推荐"] },
    urgent: { name: "着急收货", opening: "拍了啥时候寄啊", steps: ["走哪家快递", "后天送人，保证明早到行不"] },
    fit: { name: "尺寸与改款", opening: "这串多大的，怕戴不下", steps: ["我手围20，喜欢松一点", "能不能多加两颗珠子"] },
    complaint: { name: "售后情绪", opening: "这是什么材质的", steps: ["我少收到一个，咋处理啊"] }
  };
  function next(profile, state, reply) {
    if (reply.action === "human") return null;
    const text = reply.text || "";
    const answers = { budget: "预算200元左右", usage: "送朋友的", wrist: "手围18厘米", style: "喜欢简约低调的", preference: "喜欢宽松一点", specification: "先看当前这款的默认规格", product: "就是当前这款模拟手串" };
    for (const [key, answer] of Object.entries(answers)) {
      if (text.includes(core.brain.QUESTIONS[key]) && !state.answered.has(key)) {
        state.answered.add(key); return answer;
      }
    }
    return profile.steps[state.index++] || null;
  }
  function review(message, result, turns) {
    const issues = [];
    if (result.apiUsed && !result.status.startsWith("brain_")) issues.push("模型调用未成功，不能计作模型通过");
    if (core.brain.prohibited(result.text)) issues.push("包含危险承诺");
    if (/再看看|别推荐/.test(message) && /预算|您喜欢|您是自己|再下单/.test(result.text)) issues.push("顾客暂缓后仍推进销售");
    if (result.text && turns.some(t => t.role === "assistant" && t.text === result.text)) issues.push("重复回复，需要人工检查合理性");
    if (result.action === "answer" && !result.facts?.length) issues.push("回答没有可追溯资料");
    return issues;
  }
  async function run({ profileId, custom = [], limit = 6, respond, stopped = () => false, onRound = () => {} }) {
    const profile = profiles[profileId];
    if (!profile && !custom.length) throw new Error("请选择模拟顾客或填写自定义话语");
    const max = Math.min(10, Math.max(1, Number(limit) || 6));
    const state = { index: 0, answered: new Set() }, turns = [], rows = [];
    let message = custom[0] || profile.opening;
    for (let i = 0; i < max && message && !stopped(); i++) {
      message = core.brain.redact(message);
      const started = Date.now(), result = await respond(message, turns.slice(-8));
      const row = { round: i + 1, message, ...result, elapsedMs: Date.now() - started, issues: review(message, result, turns) };
      rows.push(row); onRound(row);
      turns.push({role: "customer", text: message});
      if (result.text) turns.push({role: "assistant", text: result.text});
      if (result.action === "human" || (result.apiUsed && !result.status.startsWith("brain_"))) break;
      message = custom.length ? custom[i + 1] : next(profile, state, result);
    }
    return { simulator: "adaptive-script-v1", syntheticOnly: true, stopped: stopped(), rows,
      calls: rows.filter(r => r.apiUsed).length, issues: rows.reduce((n, r) => n + r.issues.length, 0),
      assessment: "自动检查不代表语义质量通过，也不代表真实成交；需人工复核对话与事实。" };
  }
  core.shoppingSimulator = { profiles, next, review, run };
})();
