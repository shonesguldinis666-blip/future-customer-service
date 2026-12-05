"use strict";
// Isolated browser fixture: intercept all navigation; never connect to a real shop or send to customers.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.YUSHU_PLAYWRIGHT_MODULE || "playwright");
const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json")));
const catalog = fs.readFileSync(path.join(root, "assets/product-catalog.psv"), "utf8");
const fixture = `<!doctype html><html><head><meta charset="utf-8"><style>
body{font:16px sans-serif}.history{position:fixed;top:30px;left:100px;width:700px;max-height:570px;overflow:auto}
.messageNotMe,.messageIsMe{padding:12px;margin:8px;background:#edf2ff;min-width:250px;min-height:30px}.messageIsMe{margin-left:160px}
textarea{position:fixed;bottom:60px;left:200px;width:700px;height:160px}#send{position:fixed;bottom:20px;left:800px;width:100px;height:40px}
</style></head><body><div class="history"></div><textarea placeholder="发送给 测试顾客，使用Enter发送消息"></textarea><button id="send">发送</button></body></html>`;
(async () => {
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", error => errors.push(String(error)));
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body: fixture }));
    await page.goto("https://im.jinritemai.com/pc_seller_v2/main/workspace?selfId=1000000000000000001");
    async function inject() {
      await page.evaluate(catalogText => {
        const listeners = [];
        const read = () => JSON.parse(localStorage.getItem("fixtureStore") || "{}");
        window.chrome = { runtime: { getURL: p => `https://fixture.invalid/${p}` }, storage: {
          onChanged: { addListener: fn => listeners.push(fn) },
          local: {
            async get(query) { const data = read(); if (query === null) return data; if (typeof query === "string") return { [query]: data[query] }; return { ...query, ...data }; },
            async set(obj) { const data = read(); const changes = {}; for (const [key, value] of Object.entries(obj)) changes[key] = { oldValue: data[key], newValue: value }; localStorage.setItem("fixtureStore", JSON.stringify({ ...data, ...obj })); listeners.forEach(fn => fn(changes, "local")); },
            async remove(keys) { const data = read(); keys.forEach(k => delete data[k]); localStorage.setItem("fixtureStore", JSON.stringify(data)); }
          }
        } };
        window.fetch = async () => new Response(catalogText);
        window.__testSends = [];
        document.querySelector("#send").onclick = () => {
          const editor = document.querySelector("textarea");
          window.__testSends.push(editor.value);
          const row = document.createElement("div"); row.className = "messageIsMe"; row.textContent = editor.value;
          document.querySelector(".history").append(row); editor.value = "";
        };
      }, catalog);
      for (const name of manifest.content_scripts[0].js) await page.addScriptTag({ path: path.join(root, name) });
      await page.waitForFunction(() => window.__DOUYIN_SERVICE_ASSISTANT_AUDIT__?.some(r => r.stage === "ARMED"));
    }
    async function incoming(text, card = false) {
      await page.evaluate(({ text, card }) => {
        const row = document.createElement("div"); row.className = "messageNotMe";
        if (card) { const inner = document.createElement("div"); inner.className = "msgItemWrap"; inner.textContent = text; row.append(inner); }
        else row.textContent = text;
        document.querySelector(".history").append(row);
      }, { text, card });
    }
    const count = () => page.evaluate(() => window.__testSends.length);
    await inject();
    const productLine = catalog.split(/\r?\n/).find(l => l && !l.startsWith("#"));
    const productName = productLine.split("|")[5].trim();
    await incoming(`${productName} 预售15天内发货`, true);
    await page.waitForFunction(() => window.__testSends.length === 1);
    await page.waitForTimeout(1600);
    assert.equal(await count(), 1, "嵌套商品卡只能回复一次");
    await page.getByRole("button", { name: "店铺规则", exact: true }).click();
    await page.getByText("指定商品规则", { exact: false }).click();
    await page.locator('select[name="productId"]').selectOption({ index: 1 });
    await page.locator('textarea[name="product_size"]').fill("成品内圈17cm");
    await page.locator('select[name="mode"]').selectOption("draft");
    await page.locator('textarea[name="courier"]').fill("中通");
    await page.getByRole("button", { name: "保存店铺规则" }).click();
    await page.getByText("已保存，后续新消息使用这些规则。").waitFor();
    await page.getByRole("button", { name: "关闭", exact: true }).click();
    await incoming("发哪个快递");
    await page.getByText("建议已生成，可在运行记录查看并复制；当前模式不发送").waitFor();
    assert.equal(await count(), 1, "建议模式不可自动发送");
    await page.getByRole("button", { name: "店铺规则", exact: true }).click();
    await page.getByText("指定商品规则", { exact: false }).click();
    await page.locator('select[name="productId"]').selectOption({ index: 1 });
    assert.equal(await page.locator('textarea[name="product_size"]').inputValue(), "成品内圈17cm", "重新选择商品应恢复已保存规则");
    await page.locator('select[name="mode"]').selectOption("assisted");
    await page.getByRole("button", { name: "保存店铺规则" }).click();
    await page.getByText("已保存，后续新消息使用这些规则。").waitFor();
    await page.getByRole("button", { name: "关闭", exact: true }).click();
    await incoming("这款多少钱");
    await page.waitForFunction(() => window.__testSends.length === 2);
    const second = await page.evaluate(() => window.__testSends[1]);
    assert.doesNotMatch(second, /早呀|好呀/, "连续对话不重复问候");
    await incoming("有货吗");
    await page.getByText("已加入人工接管队列，当前会话暂停自动回复").waitFor();
    await page.getByRole("button", { name: "人工接管", exact: true }).click();
    await page.getByText("当前顾客", { exact: true }).waitFor();
    assert.equal(await count(), 2, "基础自动遇到库存未知不得猜测");
    await page.screenshot({ path: path.join(root, "output/playwright/handoff.png") });
    await page.reload(); await inject();
    await page.getByRole("button", { name: "人工接管", exact: true }).click();
    await page.getByText("当前顾客", { exact: true }).waitFor();
    await page.getByRole("button", { name: "已处理，恢复当前会话" }).click();
    await page.getByText("暂无待人工处理的会话。").waitFor();
    await page.getByRole("button", { name: "店铺规则", exact: true }).last().click();
    await page.locator('select[name="mode"]').selectOption("managed");
    await page.getByRole("button", { name: "保存店铺规则" }).click();
    await page.getByText("已保存，后续新消息使用这些规则。").waitFor();
    await page.screenshot({ path: path.join(root, "output/playwright/rules.png") });
    await page.getByRole("button", { name: "关闭", exact: true }).click();
    await incoming("我要退款");
    await page.waitForFunction(() => window.__testSends.length === 1);
    assert.match(await page.evaluate(() => window.__testSends[0]), /需要核实/);
    await incoming("我要退款！"); await page.waitForTimeout(1600);
    assert.equal(await count(), 1, "托管承接语只能发送一次");
    await page.evaluate(() => {
      const data = JSON.parse(localStorage.getItem("fixtureStore"));
      for (const [key, row] of Object.entries(data)) {
        if (key.startsWith("yushu.handoff.")) row.status = "resolved";
        if (key.startsWith("yushu.rules.")) { row.brainMode = "grounded"; row.mode = "assisted"; }
      }
      localStorage.setItem("fixtureStore", JSON.stringify(data));
    });
    await page.reload(); await inject();
    await page.evaluate(() => {
      chrome.runtime.sendMessage = () => new Promise(resolve => { window.__resolveBrain = resolve; });
    });
    await incoming(`${productName} 预售15天内发货`, true);
    await page.waitForFunction(() => window.__testSends.length === 1);
    await incoming("走啥快递呀");
    await page.waitForFunction(() => Boolean(window.__resolveBrain));
    await page.evaluate(async () => {
      const key = "yushu.rules.v1:douyin:1000000000000000001";
      const data = await chrome.storage.local.get(key);
      await chrome.storage.local.set({ [key]: { ...data[key], brainMode: "off" } });
      window.__resolveBrain({ ok: true, plan: { action: "answer", intents: ["courier"], factIds: ["courier"], question: "none", acknowledgement: "none", draft: "发中通", summary: "快递" } });
    });
    await page.waitForTimeout(1600);
    assert.equal(await count(), 1, "关闭大脑后，延迟到达的模型回答不得发送");
    assert.deepEqual(errors, []);
    console.log("0.7.0 isolated Chrome UI smoke passed: startup, nested-card dedupe, rule save, three modes, greeting continuity, handoff reload/resume, late model cancellation");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
