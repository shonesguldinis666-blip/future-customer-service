// 话术库构建脚本：把 docs/templates/ 下的 Markdown 模板构建为
// docs/data/templates.json（可检索的模板索引）。
//
// 改编自 customer-service-scripts 的 build-kb.mjs（MIT © 2026 快语AI团队），
// 组织法沿用其模式：platforms/<平台>/presales.md | sales.md | aftersales.md
// + industries/ + general/，话术内用 [变量] 占位。
//
// 与原版不同：构建时会用 core/sensitive-filter.js 的红线检测逐条审查模板正文，
// 命中红线关键词即构建失败（模板正文须经红线审查，绝不可照搬含违规表述的样本）。
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inputRoot = path.join(repoRoot, "docs", "templates");
const inputRoots = ["general", "platforms", "industries"];
const outputDir = path.join(repoRoot, "docs", "data");
const outputFile = path.join(outputDir, "templates.json");

// 加载红线检测（与插件同一份实现）。
const core = {};
globalThis.__DCSA_CORE__ = core;
const filterSource = fs.readFileSync(path.join(repoRoot, "core", "sensitive-filter.js"), "utf8");
vm.runInThisContext(filterSource, { filename: "sensitive-filter.js" });
const detectRedlineKeywords = core.sensitiveFilter.detectRedlineKeywords;

function walkMarkdownFiles(dirPath) {
  const result = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      result.push(...walkMarkdownFiles(fullPath));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith(".md")) {
      result.push(fullPath);
    }
  }
  return result;
}

function normalizeSlashes(p) {
  return p.split(path.sep).join("/");
}

function parseTopMeta(relativePath) {
  const parts = relativePath.split("/");
  if (parts[0] === "general") {
    return { group: "general", platform: "general", industry: "general" };
  }
  if (parts[0] === "platforms") {
    return { group: "platform", platform: parts[1] || "unknown", industry: "all" };
  }
  if (parts[0] === "industries") {
    return { group: "industry", platform: "all", industry: parts[1]?.replace(".md", "") || "unknown" };
  }
  return { group: "other", platform: "unknown", industry: "unknown" };
}

function extractVariables(text) {
  const matches = [...text.matchAll(/\[([^\]\n]+)\]/g)];
  const unique = new Set();
  for (const m of matches) {
    unique.add(m[1].trim());
  }
  return [...unique];
}

function parseMarkdown(filePath, relativePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const lines = raw.split(/\r?\n/);
  const pageTitle = (lines.find((line) => line.startsWith("# ")) || "# Untitled").replace(/^# /, "").trim();
  const topMeta = parseTopMeta(relativePath);
  const blocks = [];
  const sectionHeadingPattern = /^#{2,3}\s+(?:(\d+)\.\s+)?(.+)$/;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const sectionMatch = line.match(sectionHeadingPattern);
    if (!sectionMatch) {
      i += 1;
      continue;
    }

    const sectionTitle = sectionMatch[2].trim();
    let scene = "";
    let template = "";
    let j = i + 1;
    while (j < lines.length) {
      const cursor = lines[j];
      if (sectionHeadingPattern.test(cursor)) {
        break;
      }
      const sceneMatch = cursor.match(/\*\*适用场景：\*\*\s*(.+)$/);
      if (sceneMatch) {
        scene = sceneMatch[1].trim();
      }
      if (cursor.trim() === "```") {
        const codeLines = [];
        j += 1;
        while (j < lines.length && lines[j].trim() !== "```") {
          codeLines.push(lines[j]);
          j += 1;
        }
        if (!template) {
          template = codeLines.join("\n").trim();
        }
      }
      j += 1;
    }

    if (template) {
      const idSeed = `${relativePath}:${sectionTitle}`;
      const id = Buffer.from(idSeed).toString("base64").replace(/=+$/g, "");
      blocks.push({
        id,
        pageTitle,
        sectionTitle,
        scene,
        template,
        variables: extractVariables(template),
        sourcePath: relativePath,
        ...topMeta
      });
    }

    i = j;
  }

  return blocks;
}

function buildDataset() {
  const files = [];
  for (const root of inputRoots) {
    const full = path.join(inputRoot, root);
    if (fs.existsSync(full)) {
      files.push(...walkMarkdownFiles(full));
    }
  }

  const items = [];
  for (const file of files) {
    const relative = normalizeSlashes(path.relative(inputRoot, file));
    items.push(...parseMarkdown(file, relative));
  }

  // 红线审查：逐条检查模板正文，命中即构建失败。
  const violations = [];
  for (const item of items) {
    const hits = detectRedlineKeywords(item.template);
    if (hits.length) {
      violations.push(`${item.sourcePath} / ${item.sectionTitle}: ${hits.map(h => `${h.category}:${h.keyword}`).join("，")}`);
    }
  }
  if (violations.length) {
    console.error("红线审查未通过，以下模板命中红线关键词，请修改后重新构建：");
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(1);
  }

  const platforms = [...new Set(items.map((item) => item.platform))].sort();
  const industries = [...new Set(items.map((item) => item.industry))].sort();
  const groups = [...new Set(items.map((item) => item.group))].sort();

  return {
    generatedAt: new Date().toISOString(),
    count: items.length,
    groups,
    platforms,
    industries,
    items
  };
}

const data = buildDataset();
fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(outputFile, JSON.stringify(data, null, 2), "utf8");
console.log(`Generated ${data.count} templates -> ${normalizeSlashes(path.relative(repoRoot, outputFile))} (红线审查通过)`);
