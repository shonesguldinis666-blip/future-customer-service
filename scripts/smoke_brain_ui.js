"use strict";
// Isolated fixture UI test. Uses a temporary Chrome profile only; never the user's existing profile.
// All non-local HTTP(S) is aborted. Provider is mocked: no Google traffic and no real customer messages.
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { chromium } = require(process.env.YUSHU_PLAYWRIGHT_MODULE || "playwright");
const root = path.resolve(__dirname, "..");
const chromeRoot = root;
(async () => {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "yushu-brain-smoke-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(profileDir, {
      headless: true,
      channel: "chrome",
      viewport: { width: 1440, height: 1000 },
      acceptDownloads: true,
      downloadsPath: path.join(profileDir, "downloads")
    });
    const page = context.pages()[0] || await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(String(e)));
    await context.route("**/*", route => {
      let parsed;
      try { parsed = new URL(route.request().url()); } catch { return route.abort(); }
      if (parsed.protocol === "about:" || parsed.protocol === "data:" || parsed.protocol === "blob:") return route.continue();
      if (parsed.origin !== "https://fixture.invalid") return route.abort();
      const filename = path.join(chromeRoot, decodeURIComponent(parsed.pathname));
      if (!filename.startsWith(chromeRoot + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) return route.abort();
      const type = filename.endsWith(".html") ? "text/html; charset=utf-8"
        : filename.endsWith(".js") ? "application/javascript; charset=utf-8"
        : "application/octet-stream";
      return route.fulfill({ body: fs.readFileSync(filename), contentType: type });
    });
    await context.addInitScript(() => {
      let config = { enabled: false, model: "gemini-3.5-flash-lite", dailyLimit: 100 }, hasKey = false;
      window.__fixtureCalls = 0;
      window.__fixtureHasKey = () => hasKey;
      window.chrome = { permissions: { request: async () => true }, runtime: { sendMessage: async message => {
        if (message.type === "YUSHU_BRAIN_STATUS") return { ok: true, settings: config, hasKey, usage: { requests: window.__fixtureCalls } };
        if (message.type === "YUSHU_BRAIN_SAVE") {
          config = { ...config, enabled: message.enabled, model: message.model, dailyLimit: message.dailyLimit };
          if (message.apiKey) hasKey = true;
          return { ok: true };
        }
        if (message.type === "YUSHU_BRAIN_FORGET") { hasKey = false; return { ok: true }; }
        if (!config.enabled) return { ok: false, error: "disabled" };
        if (!hasKey) return { ok: false, error: "missing_key" };
        window.__fixtureCalls++;
        return { ok: true, plan: { action: "answer", intents: ["courier"], factIds: ["courier"], question: "none", acknowledgement: "none", draft: "我们走中通呀", summary: "顾客询问快递公司" }, usage: { totalTokens: 80 } };
      } } };
    });
    await page.goto("https://fixture.invalid/brain.html");
    const caseCount = await page.evaluate(() => window.__DCSA_CORE__.trainingCases.length);
    assert.ok(caseCount > 0, "training cases should load from the page");
    await page.getByRole("button", { name: "运行全部场景" }).click();
    await page.waitForFunction(() => document.querySelector("#progress").textContent.includes("已停止"));
    assert.equal(await page.evaluate(() => window.__fixtureCalls), 0);
    await page.locator("#apiKey").fill("fake-test-key");
    await page.locator("#enabled").check();
    await page.getByRole("button", { name: "保存连接设置" }).click();
    await page.waitForFunction(() => document.querySelector("#connection").textContent.includes("已保存密钥"));
    assert.equal(await page.locator("#apiKey").inputValue(), "");
    assert.equal(await page.evaluate(() => window.__fixtureHasKey()), true);
    await page.getByRole("button", { name: "保存连接设置" }).click();
    await page.waitForFunction(() => document.querySelector("#connection").textContent.includes("已保存密钥"));
    assert.equal(await page.locator("#apiKey").inputValue(), "");
    assert.equal(await page.evaluate(() => window.__fixtureHasKey()), true, "空保存不得覆盖已存密钥");
    await page.locator("#message").fill("走啥物流呀");
    await page.getByRole("button", { name: "模拟这一轮" }).click();
    await page.waitForFunction(() => document.querySelector("#chat").textContent.includes("这款发中通"));
    assert.equal(await page.evaluate(() => window.__fixtureCalls), 1);
    await page.locator("#message").fill("我要退款");
    await page.getByRole("button", { name: "模拟这一轮" }).click();
    await page.waitForFunction(() => document.querySelector("#chat").textContent.includes("由本地规则处理"));
    assert.equal(await page.evaluate(() => window.__fixtureCalls), 1, "风险问题无需模型请求");
    await page.getByRole("button", { name: "运行全部场景" }).click();
    await page.waitForFunction(n => document.querySelector("#progress").textContent.includes(`已完成 ${n}/${n}`), caseCount);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "下载本次测试报告" }).click()
    ]);
    assert.equal(download.suggestedFilename(), "yushu-training-report.json");
    await download.saveAs(path.join(profileDir, "yushu-training-report.json"));
    await page.getByRole("button", { name: "清除密钥" }).click();
    await page.waitForFunction(() => document.querySelector("#connection").textContent.includes("未配置密钥"));
    assert.equal(await page.evaluate(() => window.__fixtureHasKey()), false);
    await page.screenshot({ path: path.join(profileDir, "brain-training.png"), fullPage: false });
    assert.deepEqual(errors, []);
    console.log(`Gemini training UI smoke passed (MOCK provider, isolated profile): empty-save keeps key, clear-key works, ${caseCount}-case runner and export`);
  } finally {
    if (context) await context.close();
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
