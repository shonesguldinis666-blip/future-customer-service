# 第三方声明

本仓库包含以下第三方开源项目的改编代码与方法论。按各自 License 要求，
此处逐项登记来源、License 与 attribution。未列入此文件的第三方代码不得并入本仓库。

## 1. merchant-cs-agent

- **来源**：https://github.com/g1362469891-art/merchant-cs-agent
- **License**：MIT © 2026 Reaon Guo
- **并入内容**：`check_draft`（红线硬校验，含拒绝语境豁免）与 `code_escalation`
  （代码强制升级，覆盖模型）由 Python 移植为 JS，位于 `core/policy-engine.js`
  的 `checkDraft` / `codeEscalation`；`knowledge.md` + `config.json` 拆分模式
  采纳为 `assets/knowledge.example.md` 与 `assets/merchant-config.example.json`
  的 `redlines` 段。

## 2. sensitive-word-filter-lite

- **来源**：https://github.com/Eleapse/sensitive-word-filter-lite
- **License**：MIT © 2025 Eleapse
- **并入内容**：Trie 树与 SensitiveFilter 类由 CommonJS 改写为本仓库的 IIFE 风格，
  位于 `core/sensitive-filter.js`，作为红线关键词检测引擎；保留白名单与
  严格/普通策略。

## 3. dsh-customer-service（ai.js）

- **来源**：https://github.com/dongdonga11/dsh-customer-service
- **License**：MIT © 2026 dongdonga11
- **并入内容**：`planReply()` 九道回复闸门由 ES 模块改写为 IIFE，位于
  `core/send-gate.js`；`validateReply()` 本地红线校验按电商客服场景改编
  （去掉餐饮店专属项留位/留座、外带烫，换成诱导好评、虚假稀缺、无法落地的承诺），
  位于 `core/policy-engine.js`；“发送前复查”实现为 `SendGate.check()` 的
  `recheck` 参数与 `core/brain.js` 的 `resolve()` 的 `recheck` 选项。

## 4. Sensitive-Word-Filter-CN

- **来源**：https://github.com/PerryLink/Sensitive-Word-Filter-CN
- **License**：Apache License 2.0
- **并入内容**：算法设计移植为 JS（规范化去噪 + 拼音变体 + 繁简扩展 + 最长匹配），
  位于 `core/sensitive-filter.js` 的 `normalizeText` / `pinyinVariants` /
  `RedlineFilter`；拼音表为本仓库内置精简表，仅覆盖红线词表中的高风险字符。
  Python 原文件未直接进入扩展，仅作离线审计参考。修改处已注明（语言移植与精简拼音表）。

## 5. customer-service Skill

- **来源**：https://github.com/yzsp-studio/customer-service
- **License**：MIT © 2026 yzsp-ai
- **并入内容**：方法论吸收（非代码）：15 条全局硬规则、事实/客户主张/待核实/
  争议项四分法、“第一轮必须给可用产物”、路由与产物类型划分，见
  `docs/通用客服方法论.md` 与 `skills/douyin-customer-service/SKILL.md`。

## 6. customer-service-scripts

- **来源**：https://github.com/akakooluo-ai/customer-service-scripts
- **License**：MIT © 2026 快语AI团队 (TalkQ Team)
- **并入内容**：组织法与构建链（`platforms/ + build-kb.mjs → templates.json`）
  改编为 `scripts/build-templates.mjs` 与 `docs/templates/`，用于发布本项目自己的
  脱敏话术库；模板正文为本项目自有脱敏内容，**未照搬**该仓库的模板原文
  （抽查发现其样本含“全网最低”“错过要等很久”等违反本项目红线的表述）。
  构建时逐条过红线审查，命中即失败。

## 未并入的同类项目（仅作参考）

以下项目因 License 限制未并入任何代码，仅作功能与架构参考，详见调研记录：

- 懒人客服（AGPL 3.0）、闲鱼 AutoAgent（GPL 3.0）、shanhui-ai-kefu（无 License）、
  JC0v0（无 License）、BossAI 连接器（仅限非商业用途）、tgo（禁止多租户）。
