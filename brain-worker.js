"use strict";
importScripts("core/brain.js");
importScripts("core/key-vault.js");
const brain = globalThis.__DCSA_CORE__.brain;
const SETTINGS = "yushu.brain.settings";
const SECRET = "yushu.gemini.key";
const USAGE = "yushu.brain.usage";
const API_ORIGIN = "https://generativelanguage.googleapis.com/*";
const DEFAULTS = { enabled: false, model: "gemini-3.5-flash-lite", dailyLimit: 100, revision: 0 };
const ready = (async () => {
  await chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  const old = (await chrome.storage.session.get(SECRET))[SECRET];
  if (old && !(await yushuKeyVault.access("get"))) await yushuKeyVault.access("set", old);
  if (old) await chrome.storage.session.remove(SECRET);
})();
let budgetQueue = Promise.resolve();
let active = 0;
function dayKey() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date()); }
async function settings() { return { ...DEFAULTS, ...(await chrome.storage.local.get(SETTINGS))[SETTINGS] }; }
function isOptions(sender) { return sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL(chrome.runtime.getManifest().options_page); }
function shopScope(sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return null;
  try { const u = new URL(sender.url); const id = u.searchParams.get("selfId");
    return u.protocol === "https:" && u.hostname === "im.jinritemai.com" && id ? `douyin:${id}` : null;
  } catch { return null; }
}
async function reserve(limit) {
  const next = budgetQueue.then(async () => {
    const previous = (await chrome.storage.local.get(USAGE))[USAGE];
    const current = previous?.day === dayKey() ? previous : { day: dayKey(), requests: 0, tokens: 0 };
    if (current.requests >= limit) throw new Error("daily_limit");
    if (current.cooldownUntil > Date.now()) throw new Error("rate_limited");
    current.requests += 1;
    await chrome.storage.local.set({ [USAGE]: current });
  });
  budgetQueue = next.catch(() => {}); return next;
}
async function recordUsage(tokens, rateLimited = false) {
  const next = budgetQueue.then(async () => {
    const current = (await chrome.storage.local.get(USAGE))[USAGE] || {};
    current.tokens = (current.tokens || 0) + (Number.isFinite(tokens) ? tokens : 0);
    if (rateLimited) current.cooldownUntil = Date.now() + 60000;
    await chrome.storage.local.set({ [USAGE]: current });
  }); budgetQueue = next.catch(() => {}); return next;
}
function cleanInput(payload) {
  if (!payload || typeof payload.message !== "string" || payload.message.length > 800 ||
      !Array.isArray(payload.facts) || payload.facts.length > 70 || !Array.isArray(payload.history) || payload.history.length > 8 ||
      brain.sensitive(payload.message) || JSON.stringify(payload).length > 50000) throw new Error("invalid_input");
  return { message: brain.redact(payload.message), history: payload.history.map(t => ({ role: t.role === "assistant" ? "assistant" : "customer", text: brain.redact(t.text) })),
    facts: payload.facts.map(f => ({ id: String(f.id).slice(0, 80), topic: String(f.topic).slice(0, 40), text: brain.redact(f.text), source: String(f.source || "").slice(0, 150) })),
    unknown: Array.isArray(payload.unknown) ? payload.unknown.slice(0, 20).map(x => String(x).slice(0, 100)) : [],
    sales: brain.salesContext(brain.redact(payload.message), payload.history.map(t => ({role: t.role === "assistant" ? "assistant" : "customer", text: brain.redact(t.text)}))),
    productKnown: payload.productKnown === true, tone: payload.tone === "concise" ? "concise" : "natural" };
}
async function plan(payload, sender) {
  const config = await settings();
  if (!config.enabled) throw new Error("disabled");
  const scope = shopScope(sender);
  if (!isOptions(sender)) {
    if (!scope) throw new Error("unauthorized");
    const key = `yushu.rules.v1:${scope}`;
    const rules = (await chrome.storage.local.get(key))[key];
    if (!["shadow", "grounded"].includes(rules?.brainMode)) throw new Error("shop_disabled");
  }
  const data = cleanInput(payload);
  const apiKey = await yushuKeyVault.access("get");
  if (!apiKey) throw new Error("missing_key");
  if (!(await chrome.permissions.contains({ origins: [API_ORIGIN] }))) throw new Error("missing_permission");
  if (active >= 2) throw new Error("busy");
  active += 1;
  let timeout;
  try {
    await reserve(config.dailyLimit);
    const controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), 20000);
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`, {
      method: "POST", redirect: "error", credentials: "omit", signal: controller.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: brain.SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(data) }] }],
        generationConfig: { responseMimeType: "application/json", responseJsonSchema: brain.SCHEMA, maxOutputTokens: 2048 } })
    });
    if (!response.ok) {
      if (response.status === 429) await recordUsage(0, true);
      throw new Error(response.status === 429 ? "rate_limited" : [401, 403].includes(response.status) ? "key_rejected" : response.status === 404 ? "model_unavailable" : "provider_error");
    }
    const raw = await response.text(); if (raw.length > 128000) throw new Error("invalid_response");
    const json = JSON.parse(raw);
    const usage = { totalTokens: Number(json.usageMetadata?.totalTokenCount || 0) };
    await recordUsage(usage.totalTokens);
    if (json.promptFeedback?.blockReason || json.candidates?.[0]?.finishReason !== "STOP") throw new Error("blocked_or_incomplete");
    const text = json.candidates[0].content?.parts?.filter(p => !p.thought).map(p => p.text || "").join("");
    const result = JSON.parse(text);
    if ((await settings()).revision !== config.revision) throw new Error("settings_changed");
    return { ok: true, plan: result, usage, model: config.model, promptVersion: brain.VERSION };
  } catch (error) {
    if (error.name === "AbortError") throw new Error("timeout");
    if (error instanceof SyntaxError) throw new Error("invalid_response");
    throw error;
  } finally { clearTimeout(timeout); active -= 1; }
}
async function handle(message, sender) {
  await ready;
  if (sender.id !== chrome.runtime.id) throw new Error("unauthorized");
  if (message.type === "YUSHU_BRAIN_PLAN") return plan(message.payload, sender);
  if (message.type === "YUSHU_BRAIN_OPEN" && shopScope(sender)) { await chrome.runtime.openOptionsPage(); return { ok: true }; }
  if (!isOptions(sender)) throw new Error("unauthorized");
  if (message.type === "YUSHU_BRAIN_STATUS") return { ok: true, settings: await settings(),
    hasKey: Boolean(await yushuKeyVault.access("get")), usage: (await chrome.storage.local.get(USAGE))[USAGE] || {} };
  if (message.type === "YUSHU_BRAIN_FORGET") { await yushuKeyVault.access("delete"); await chrome.storage.session.remove(SECRET); return { ok: true }; }
  if (message.type === "YUSHU_BRAIN_SAVE") {
    if (!/^gemini-[a-z0-9.-]{1,80}$/.test(message.model)) throw new Error("invalid_model");
    const limit = Number(message.dailyLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 10000) throw new Error("invalid_limit");
    if (message.apiKey) {
      if (typeof message.apiKey !== "string" || message.apiKey.length > 500 || /\s/.test(message.apiKey)) throw new Error("invalid_key");
      await yushuKeyVault.access("set", message.apiKey);
    }
    const current = await settings();
    await chrome.storage.local.set({ [SETTINGS]: { enabled: message.enabled === true, model: message.model,
      dailyLimit: limit, revision: current.revision + 1 } });
    return { ok: true };
  }
  throw new Error("unsupported_action");
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type?.startsWith("YUSHU_BRAIN_")) return;
  handle(message, sender).then(sendResponse).catch(error => {
    const allowed = ["unauthorized", "daily_limit", "rate_limited", "invalid_input", "disabled", "shop_disabled", "missing_key", "missing_permission", "busy", "timeout", "invalid_response", "blocked_or_incomplete", "key_rejected", "model_unavailable", "provider_error", "settings_changed", "invalid_model", "invalid_limit", "invalid_key", "unsupported_action"];
    sendResponse({ ok: false, error: allowed.includes(error.message) ? error.message : "network_error" });
  });
  return true;
});
