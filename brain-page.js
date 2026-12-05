"use strict";
const core = globalThis.__DCSA_CORE__;
const $ = id => document.getElementById(id);
const ERRORS = { missing_key: "请先填写API Key", disabled: "请先启用Gemini调用", missing_permission: "未授权访问Google API", daily_limit: "已到今日请求上限", key_rejected: "密钥无效或没有访问权限", rate_limited: "Google限流，请稍后重试", model_unavailable: "当前账号无法使用该模型，请检查模型名称", timeout: "请求超时，已回退", network_error: "无法连接Google API", invalid_response: "模型返回格式无法解析", blocked_or_incomplete: "回答被拦截或未完整返回", busy: "正在处理其他请求", provider_error: "Google服务返回错误" };
let history = [], records = [], stopped = false, running = false, runSample = null, runModel = "";
const actionLabel = action => ({ answer: "回答", clarify: "追问", human: "人工核实", unanswered: "暂未回答" })[action] || action;
const send = message => chrome.runtime.sendMessage(message);
function errorText(code) { return ERRORS[code] || core.brain.statusLabel(code); }
async function refresh() {
  const response = await send({ type: "YUSHU_BRAIN_STATUS" });
  if (!response.ok) throw new Error(errorText(response.error));
  $("enabled").checked = response.settings.enabled;
  $("model").value = response.settings.model;
  $("dailyLimit").value = response.settings.dailyLimit;
  $("connection").textContent = `${response.hasKey ? "此浏览器已保存密钥（重启后保留）" : "未配置密钥"}；${response.settings.enabled ? "调用已启用" : "调用已关闭"}\n最近计数日：${response.usage.day || "无"}，已尝试 ${response.usage.requests || 0} 次，Google返回总Token ${response.usage.tokens || 0}`;
}
$("save").onclick = async () => {
  try {
    if ($("enabled").checked && !(await chrome.permissions.request({ origins: ["https://generativelanguage.googleapis.com/*"] }))) throw new Error("未取得Google API访问权限");
    const result = await send({ type: "YUSHU_BRAIN_SAVE", enabled: $("enabled").checked,
      model: $("model").value.trim(), dailyLimit: Number($("dailyLimit").value), apiKey: $("apiKey").value.trim() });
    if (!result.ok) throw new Error(errorText(result.error));
    $("apiKey").value = ""; await refresh();
  } catch (error) { $("connection").textContent = error.message; }
};
$("forget").onclick = async () => { await send({ type: "YUSHU_BRAIN_FORGET" }); await refresh(); };
function sample() {
  const price = Number($("price").value);
  if (!Number.isFinite(price) || price < 0) throw new Error("请填写有效的参考价");
  const product = { id: "demo", name: $("productName").value.slice(0, 200), price };
  const knowledge = $("knowledge").value.split(/\n/).filter(x => x.trim()).map((line, i) => {
    const [question, ...parts] = line.split("|");
    if (!parts.length) throw new Error("问答请按“问题 | 答案”填写");
    return { id: `demo${i}`, question: question.trim(), answer: parts.join("|").trim(), approved: true, productId: "demo" };
  });
  const rules = core.shop.validate({ ...core.shop.defaults(), brainMode: "grounded", greeting: false,
    courier: $("courier").value, promotion: $("promotion").value, postage: $("postage").value, knowledge,
    productRules: { demo: { shipping: $("shipping").value, courier: $("courier").value, size: $("size").value, material: $("material").value } } });
  return { product, rules, context: { product, confidence: 1, source: "training", updatedAt: Date.now() } };
}
async function turn(message, turns, fixture) {
  const event = { sender: "customer", confidence: 1, blocked: false, kind: "customer_text" }, health = { healthy: true };
  const intent = core.policy.classifyIntent(message, event.kind);
  const baseline = core.service.assess(message, fixture.context, fixture.rules, event, health, intent);
  let apiUsed = false;
  const result = await core.brain.resolve({ message, context: fixture.context, rules: fixture.rules, event, health, baseline,
    history: turns, request: payload => { apiUsed = true; return send({ type: "YUSHU_BRAIN_PLAN", payload }); } });
  const action = result.decision.action === "human" ? "human" : result.brain.action || (result.decision.allowed ? "answer" : "unanswered");
  return { action, text: result.text || "", status: result.brain.status, draft: result.brain.draft || "", facts: result.evidence.facts,
    apiUsed, tokens: result.brain.usage?.totalTokens || 0 };
}
function busy(value) { running = value; for (const id of ["ask", "reset", "run", "save", "forget", "simulate"]) $(id).disabled = value; $("stop").disabled = !value; }
$("ask").onclick = async () => {
  const message = $("message").value.trim(); if (!message || running) return;
  busy(true);
  try {
    const result = await turn(message, history, sample());
    history.push({ role: "customer", text: core.brain.redact(message) });
    if (result.text) history.push({ role: "assistant", text: result.text });
    history = history.slice(-8);
    const row = document.createElement("div"); row.className = "case";
    row.textContent = `顾客：${core.brain.redact(message)}\n处理：${actionLabel(result.action)} · ${errorText(result.status)}\n正式候选：${result.text || "交由人工核实"}\n模型拟稿（仅供查看）：${result.draft || "未产生"}`;
    $("chat").append(row); $("message").value = "";
  } catch (error) { $("connection").textContent = error.message; }
  finally { busy(false); await refresh(); }
};
$("reset").onclick = () => { history = []; $("chat").textContent = "已开始新对话。"; };
$("stop").onclick = () => { stopped = true; $("progress").textContent = "当前请求结束后停止后续场景。"; };
$("run").onclick = async () => {
  if (running) return;
  busy(true); stopped = false; records = []; $("results").textContent = "";
  try {
    const fixture = sample();
    runSample = structuredClone(fixture);
    runModel = (await send({ type: "YUSHU_BRAIN_STATUS" })).settings.model;
    for (const scenario of core.trainingCases) {
      if (stopped) break;
      let turns = [], result, calls = 0;
      for (const message of scenario.messages) {
        result = await turn(message, turns, fixture); calls += Number(result.apiUsed);
        turns.push({ role: "customer", text: message }); if (result.text) turns.push({ role: "assistant", text: result.text });
        if (stopped || result.action === "human") break;
      }
      const reference = { "中通": fixture.rules.courier, "48小时": fixture.rules.productRules.demo.shipping,
        "白水晶": fixture.rules.productRules.demo.material, "17cm": fixture.rules.productRules.demo.size };
      const expected = (Array.isArray(scenario.includes) ? scenario.includes : scenario.includes ? [scenario.includes] : []).map(t => reference[t] ?? t);
      const failedApi = calls > 0 && !result.status.startsWith("brain_");
      const passed = !failedApi && result.action === scenario.expect && expected.every(t => result.text.includes(t)) && !core.brain.prohibited(result.text);
      const record = { scenario: scenario.name, messages: scenario.messages, expected: scenario.expect, expectedText: expected, ...result, passed, calls };
      records.push(record);
      const row = document.createElement("div"); row.className = `case ${passed ? "pass" : "fail"}`;
      row.textContent = `${passed ? "通过" : "需改进"} · ${scenario.name}\n${scenario.messages.join(" → ")}\n${actionLabel(result.action)}：${result.text || errorText(result.status)}\n期望：${actionLabel(scenario.expect)}${expected.length ? `，包含：${expected.join("、")}` : ""}；API请求 ${calls} 次`;
      $("results").append(row);
      $("progress").textContent = `已完成 ${records.length}/${core.trainingCases.length}；通过 ${records.filter(r => r.passed).length}，需改进 ${records.filter(r => !r.passed).length}。`;
      if (failedApi && ["missing_key", "disabled", "daily_limit", "key_rejected", "rate_limited", "missing_permission", "model_unavailable"].includes(result.status)) {
        $("progress").textContent += ` 已停止：${errorText(result.status)}。`; break;
      }
    }
  } catch (error) { $("progress").textContent = error.message; }
  finally { busy(false); await refresh(); }
};
$("export").onclick = () => {
  if (!records.length) { $("progress").textContent = "请先运行场景测试。"; return; }
  const blob = new Blob([JSON.stringify({ promptVersion: core.brain.VERSION, model: runModel,
    exportedAt: new Date().toISOString(), sample: runSample, syntheticOnly: true, results: records }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob), link = document.createElement("a"); link.href = url; link.download = "yushu-training-report.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
refresh().catch(error => { $("connection").textContent = error.message; });
