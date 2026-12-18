# 未来客服

抖音客服自动回复 Chrome 插件（Manifest V3）。在抖音飞鸽工作台里识别顾客发来的商品链接和常见问题，用已核实商品资料生成回复；有把握的基础问题可以自动发送，风险问题转人工。

默认只用本地规则，不调用模型、不花钱。可选开启 Google Gemini 做语义理解（需自己填 API Key）。

## 这个仓库包含什么

- 插件本体（`manifest.json`、`content.js`、`core/`、`brain-worker.js`、`brain.html`、`popup.html`）：商品识别、意图分类、回复生成、发送门禁、人工接管队列、数据中心、Gemini 智能大脑与模拟训练台。
- `core/sensitive-filter.js`：红线关键词检测引擎（Trie + 规避检测：规范化去噪、拼音变体、繁简扩展、最长匹配），用于 8 条话术红线的关键词检测。
- `scripts/`：离线回复生成、链接解析、意图分类，以及本地规则回归测试（Node.js）。`scripts/build-templates.mjs` 把 `docs/templates/` 构建为 `docs/data/templates.json`，构建时逐条过红线审查。
- `tests/`：意图分类与合规动作的测试用例。
- `skills/douyin-customer-service/SKILL.md`：客服操作规范（给 AI 助手用的工作流说明）。
- `assets/merchant-config.example.json`：店铺配置示例（含 `redlines` 段：价格表、底价、违规词、站外联系开关）；`assets/knowledge.example.md`：知识库模板（通用核心 + 渠道适配）；`assets/product-catalog.psv`：3 件示例商品的演示目录；`assets/service-score-strategy.md`：首响与转人工策略。
- `PRIVACY.md`、`DATA_CENTER_V0.1.md`：隐私说明与数据中心设计。
- `THIRD_PARTY_NOTICES.md`：第三方开源内容声明（来源、License、并入位置）。

## 文档与方法论（`docs/`，均为脱敏示例）

`docs/` 里的文件都经过脱敏：店铺名称、具体商品、具体价格与店铺专属规则的具体数值已改为占位符，**请按自家店铺规则填写占位符后再使用**。完整内部资料不公开。

- `通用客服回复模板（示例）.md`：客服回复模板的通用框架。保留 8 条抖音合规红线（带法规依据）、心理学话术 TOP 10、5 条销售原则、先操作再确认原则、等待话术纪律与真人语气要求；店铺规则（定制范围、补偿、证书门槛等）均为占位符。
- `回复库-定稿（脱敏示例）.md`：13 条定稿回复的措辞模式：不知道的不猜、规则能答的先给已知信息、再说正在做的事。
- `训练用例样本（脱敏示例）.md`：35 个代表性模拟对话用例（原库 453 个用例中的样本，覆盖售前、售中、售后与完整顾客旅程），每个用例含主线对话 + 压力分支（改口、催单、情绪升级、重复追问），并附复测方法说明。
- `平台机器人vs未来客服-能力对照.html`：平台智能客服与本插件的能力对照（通用问答、店铺规则、谈价、定制、维修投诉、情绪处理、表达、价格、数据训练）。
- `复制粘贴一键发送-设计说明.md` + `一键发送脚本-未来客服.applescript`：草稿模式下“看一眼、按一下快捷键、复制粘贴发送”的 Mac 本地方案与 AppleScript（含两道护栏：Chrome 前置检查、剪贴板前后比对）。
- `通用客服方法论.md`：通用客服方法论（事实四分法、15 条全局硬规则、边界路由、产物类型），吸收第三方方法论 customer-service Skill（MIT）。
- `templates/`：脱敏话术库（平台/售前-售中-售后 + `[变量]`），`docs/data/templates.json` 由 `scripts/build-templates.mjs` 构建生成，构建时逐条过红线审查。
- `插件核查报告-0.7.3-2026-12-13.md`：0.7.3 架构核查结论与试点前必须改的配置清单。

## 这个仓库不包含什么

- 真实店铺的商品目录、回复模板和知识库（需自行配置，见下）。
- 任何 API Key、账号或密钥。密钥只保存在使用者自己的浏览器里（扩展来源的 IndexedDB），不进仓库、不随安装包分发。
- 真实顾客聊天记录。

## 快速开始

### 1. 加载扩展

1. 打开 `chrome://extensions/`（Edge 用 `edge://extensions/`），开启开发者模式。
2. 点击“加载已解压的扩展程序”，选择本仓库根目录（含 `manifest.json` 的那一级）。
3. 登录飞鸽工作台（`im.jinritemai.com`），右下角出现“未来客服”。

### 2. 接入自家店铺（必须做的三件事）

1. **商品目录**：用自家商品目录替换 `assets/product-catalog.psv`，格式为 `|` 分隔的 6 列：`product_id | sku | price_cny | stock_snapshot | sales_snapshot | name`。价格、库存只是快照，插件优先读页面实时值。不要把真实目录提交到公开仓库。
2. **店铺配置**：复制 `assets/merchant-config.example.json` 为 `assets/merchant-config.json`，按自家店铺填写店铺名称、语气、发货与售后规则、常见问题。`merchant-config.json` 已在 `.gitignore` 里，不会进仓库。
3. **店铺限制**：在 `core/shop-store.js` 里把 `ORIGINAL_ACCOUNT` 改成自家店铺的飞鸽 `selfId`，示例目录只为该店铺加载。

### 3. 可选：开启 Gemini

点击扩展菜单里的“智能大脑与训练台”（`brain.html`），填入自己的 Google Gemini API Key（在 [Google AI Studio](https://aistudio.google.com/apikey) 创建）、模型和每日请求上限，勾选启用后保存。再到飞鸽“店铺规则 → 智能大脑”里，给该店铺单独开启试运行或接待。

默认模型 `gemini-3.5-flash-lite`，默认每日上限 100 次。密钥保存在本机浏览器，不回传、不写日志、不打包。共用电脑请勿保存。

## 接待模式

- **建议模式**：只显示回复建议，商家复制使用，插件不点击发送。
- **基础自动**（默认）：有可靠资料的基础问题直接回复；缺信息或有风险的会话进入人工处理。
- **托管模式**：在基础自动上增加一次自然承接语；遇到需核实的问题，发送承接语后暂停该会话，等待人工。

以下情况一律转人工：退款或金额争议、投诉、差评威胁、破损、质量、少件、错发、真伪争议、超时发货。插件不会猜测尺寸、库存、改款和订单物流，没有事实依据时不回复、不承诺。

## 本地测试

```bash
node scripts/test_core.js
node scripts/test_service.js
node scripts/test_brain.js
node scripts/test_brain_worker.js
node scripts/test_analytics.js
node scripts/test_customer_service_cases.js
node scripts/test_detail_guidance.js
node scripts/test_purchase_concern_dialogues.js
node scripts/test_shopping_simulator.js
node scripts/test_merged_gates.js
```

离线回复生成（不调用模型）：

```bash
python3 scripts/generate_reply.py '这款多少钱' 'https://example.com/product?id=1000000000000000001'
```

需要浏览器与 Playwright 的界面冒烟测试在 `scripts/smoke_service_ui.js`、`scripts/smoke_brain_ui.js`，默认不跑。

打包 Chrome 安装包：

```bash
bash scripts/build_chrome_package.sh
```

产物在 `dist/`，包含扩展文件、示例配置与本 README。

## 隐私

- 默认本地模式不调用模型；开启 Gemini 后，脱敏后的问题、最近最多 8 条对话和选定商品/店铺知识会发送至 Google API。
- 不向开发者服务器上传聊天内容、订单信息或商品链接；统计数据只保存在浏览器本地，默认 30 天。
- 数据中心不保存顾客消息原文、真实姓名、手机号、地址、身份证号或完整订单号。
- 详见 `PRIVACY.md`。

## 适用范围

当前适配抖音飞鸽网页。拼多多、淘宝/天猫、京东尚未接入。浏览器和客服页面需要保持运行；建议只开一个自动接待工作台。

## License

MIT，见 `LICENSE`。
