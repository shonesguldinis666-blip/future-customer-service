(() => {
  "use strict";

  // 红线关键词检测引擎。
  //
  // 来源与致谢（见 THIRD_PARTY_NOTICES.md）：
  // - Trie 与 SensitiveFilter：改编自 sensitive-word-filter-lite（MIT © 2025 Eleapse），
  //   由 CommonJS 改写为本仓库的 IIFE 风格。
  // - 规避检测设计（规范化去噪 + 拼音变体 + 繁简扩展 + 最长匹配）：移植自
  //   Sensitive-Word-Filter-CN（Apache 2.0）的算法思路；拼音表为本仓库内置的
  //   精简表，仅覆盖红线词表中的高风险字符（可扩展），非完整拼音库。
  //
  // 用途：检测回复草稿是否命中 8 条话术红线的关键词。命中即拦截并转人工，
  // 绝不直接对客文本打码（拦截，不是替换）。

  const core = globalThis.__DCSA_CORE__ ||= {};

  // ── Trie（01 sensitive-word-filter-lite）──────────────────────────────────

  class TrieNode {
    constructor() {
      this.children = {};
      this.isEnd = false;
      this.originalLength = 0;
    }
  }

  class Trie {
    constructor() {
      this.root = new TrieNode();
    }

    insert(word) {
      let node = this.root;
      for (const char of word.toLowerCase()) {
        if (!node.children[char]) node.children[char] = new TrieNode();
        node = node.children[char];
      }
      node.isEnd = true;
      node.originalLength = word.length;
    }

    search(text, strictMode = false) {
      const results = [];
      let i = 0;
      while (i < text.length) {
        let node = this.root;
        let j = i;
        let lastMatch = null;
        while (j < text.length && node.children[text[j]]) {
          node = node.children[text[j]];
          if (node.isEnd) {
            lastMatch = { start: i, end: j, length: node.originalLength };
            if (!strictMode || this._checkBoundary(text, i, j)) results.push(lastMatch);
          }
          j++;
        }
        i = (lastMatch && results[results.length - 1] !== lastMatch)
          ? i + 1
          : (lastMatch ? j + 1 : i + 1);
      }
      return results;
    }

    getNode(word) {
      let node = this.root;
      for (const char of word.toLowerCase()) {
        node = node.children[char];
        if (!node) return null;
      }
      return node.isEnd ? node : null;
    }

    _checkBoundary(text, start, end) {
      const prevChar = text[start - 1];
      const nextChar = text[end + 1];
      const isPrevBoundary = !prevChar || !this._isAlphanumeric(prevChar);
      const isNextBoundary = !nextChar || !this._isAlphanumeric(nextChar);
      return isPrevBoundary && isNextBoundary;
    }

    _isAlphanumeric(char) {
      return /[a-zA-Z0-9]/.test(char);
    }
  }

  class SensitiveFilter {
    constructor(options = {}) {
      this.replacement = options.replacement || "*";
      this.strategy = options.strategy || "strict"; // strict | normal
      this.whitelist = options.whitelist || {};
      this.trie = new Trie();
      (options.keywords || []).forEach(word => this.addWord(word));
    }

    addWord(word) {
      this.trie.insert(word.toLowerCase());
    }

    isWhitelisted(word, text) {
      const allowed = this.whitelist[word.toLowerCase()];
      return allowed && allowed.some(term => text.toLowerCase().includes(term.toLowerCase()));
    }

    filter(text) {
      const matches = this.trie.search(text.toLowerCase(), this.strategy === "strict");
      let result = text;
      let offset = 0;
      for (const match of matches) {
        const originalWord = text.substr(match.start, match.end - match.start + 1);
        if (this.isWhitelisted(originalWord, text)) continue;
        const replaceLength = this.trie.getNode(originalWord.toLowerCase())?.originalLength ||
          (match.end - match.start + 1);
        const actualStart = match.start + offset;
        const actualEnd = match.start + offset + replaceLength - 1;
        result = result.substring(0, actualStart) +
          this.replacement.repeat(replaceLength) +
          result.substring(actualEnd + 1);
        offset += this.replacement.repeat(replaceLength).length - replaceLength;
      }
      return result;
    }

    detect(text) {
      const matches = this.trie.search(text.toLowerCase(), this.strategy === "strict");
      const keywordsFound = new Set();
      for (const match of matches) {
        const originalWord = text.substr(match.start, match.end - match.start + 1);
        if (this.isWhitelisted(originalWord, text)) continue;
        keywordsFound.add(originalWord);
      }
      return Array.from(keywordsFound);
    }
  }

  // ── 规避检测（02 Sensitive-Word-Filter-CN 的设计移植）─────────────────────

  // 规范化：去掉干扰符号并保留位置映射（与 Python 版 normalize_text 一致）。
  const NOISE_CHARS = new Set("!@#$%^&*()_+-=[]{}|;:'\",.<>?/~`\t\n\r ".split(""));

  function normalizeText(text) {
    const normalized = [];
    const posMap = {};
    const input = String(text || "");
    for (let i = 0; i < input.length; i++) {
      const char = input[i];
      if (!NOISE_CHARS.has(char)) {
        posMap[normalized.length] = i;
        normalized.push(char.toLowerCase());
      }
    }
    return { normalized: normalized.join(""), posMap };
  }

  function isChineseChar(char) {
    return char >= "一" && char <= "鿿";
  }

  // 精简拼音表：仅覆盖红线词表中的高风险字符（不带声调）。
  // 覆盖范围可按需扩展；不在表中的字符不生成拼音变体（直接匹配仍生效）。
  const PINYIN_MAP = {
    安: "an", 保: "bao", 包: "bao", 百: "bai", 辟: "bi", 不: "bu", 补: "bu",
    财: "cai", 场: "chang", 差: "cha", 撤: "che", 磁: "ci", 错: "cuo",
    挡: "dang", 等: "deng", 低: "di", 第: "di", 顶: "ding", 独: "du",
    断: "duan", 多: "duo", 二: "er", 返: "fan", 分: "fen", 逢: "feng",
    改: "gai", 光: "guang", 国: "guo", 过: "guo", 好: "hao", 号: "hao",
    红: "hong", 后: "hou", 化: "hua", 货: "huo", 级: "ji", 机: "ji",
    极: "ji", 吉: "ji", 家: "jia", 价: "jia", 加: "jia", 假: "jia",
    界: "jie", 今: "jin", 仅: "jin", 久: "jiu", 开: "kai", 款: "kuan",
    力: "li", 理: "li", 量: "liang", 疗: "liao", 聊: "liao", 零: "ling",
    码: "ma", 马: "ma", 美: "mei", 眠: "mian", 免: "mian", 拼: "pin",
    平: "ping", 评: "ping", 强: "qiang", 全: "quan", 扫: "sao", 上: "shang",
    善: "shan", 剩: "sheng", 十: "shi", 世: "shi", 手: "shou", 首: "shou",
    睡: "shui", 私: "si", 淘: "tao", 调: "tiao", 退: "tui", 褪: "tui",
    万: "wan", 完: "wan", 晚: "wan", 网: "wang", 微: "wei", 唯: "wei",
    维: "wei", 五: "wu", 无: "wu", 闲: "xian", 线: "xian", 限: "xian",
    消: "xiao", 销: "xiao", 效: "xiao", 邪: "xie", 信: "xin", 星: "xing",
    凶: "xiong", 一: "yi", 疫: "yi", 易: "yi", 永: "yong", 有: "you",
    愈: "yu", 鱼: "yu", 运: "yun", 灾: "zai", 再: "zai", 宅: "zhai",
    涨: "zhang", 站: "zhan", 招: "zhao", 镇: "zhen", 证: "zheng", 只: "zhi",
    治: "zhi", 致: "zhi", 转: "zhuan", 最: "zui", 助: "zhu", 装: "zhuang",
    增: "zeng", 付: "fu", 宝: "bao", 现: "xian", 搜: "sou", 到: "dao",
    账: "zhang", 必: "bi", 达: "da", 时: "shi", 赠: "zeng", 品: "pin",
    优: "you", 惠: "hui", 电: "dian", 话: "hua", 让: "rang", 发: "fa"
  };

  // 生成拼音变体：全拼、带空格全拼、首字母。仅对含至少两个汉字的词生成
  // （单字词的拼音在普通英文文本中误报率过高，与 Python 版一致）。
  function pinyinVariants(word) {
    const chars = String(word || "").split("");
    const chineseChars = chars.filter(isChineseChar);
    if (chineseChars.length < 2) return [];
    const pinyins = [];
    for (const char of chars) {
      if (!isChineseChar(char)) return [];
      const p = PINYIN_MAP[char];
      if (!p) return [];
      pinyins.push(p);
    }
    const full = pinyins.join("");
    const spaced = pinyins.join(" ");
    const firstLetters = pinyins.map(p => p[0]).join("");
    return [...new Set([full, spaced, firstLetters])];
  }

  // 繁简扩展：简体 → 繁体（仅列出红线词表中写法不同的字）。
  const TRADITIONAL_MAP = {
    销: "銷", 证: "證", 赔: "賠", 补: "補", 价: "價", 断: "斷", 货: "貨",
    错: "錯", 过: "過", 涨: "漲", 评: "評", 红: "紅", 国: "國", 级: "級",
    极: "極", 万: "萬", 财: "財", 辟: "闢", 挡: "擋", 灾: "災", 凶: "兇",
    转: "轉", 运: "運", 开: "開", 场: "場", 疗: "療", 愈: "癒", 调: "調",
    强: "強", 机: "機", 号: "號", 维: "維", 码: "碼", 宝: "寶", 闲: "閒",
    鱼: "魚", 线: "線", 扫: "掃", 后: "後", 马: "馬", 仅: "僅", 无: "無"
  };
  const SIMPLIFIED_MAP = {};
  for (const [simp, trad] of Object.entries(TRADITIONAL_MAP)) SIMPLIFIED_MAP[trad] = simp;

  function toSimplified(text) {
    return String(text || "").split("").map(c => SIMPLIFIED_MAP[c] || c).join("");
  }

  function traditionalVariant(word) {
    const converted = String(word || "").split("").map(c => TRADITIONAL_MAP[c] || c).join("");
    return converted === word ? null : converted;
  }

  // ── 红线词表（8 条话术红线的关键词，高精度短语，避免误伤合规表述）──────
  //
  // 取舍说明（防误报）：
  // - “转运”配白名单“转运中”（物流状态，合规）；“补偿”“赠品”“好评”“电话”
  //   单独出现时多为合规表述，只收更具体的违规短语（“好评返现”“假一赔十”等）。
  // - “第一”不单独收（“第一时间”是合规表述），只收“销量第一”。
  const REDLINE_KEYWORDS = [
    { category: "absolute", keyword: "最低价" },
    { category: "absolute", keyword: "全网最低" },
    { category: "absolute", keyword: "销量第一" },
    { category: "absolute", keyword: "首家" },
    { category: "absolute", keyword: "独家" },
    { category: "absolute", keyword: "顶级" },
    { category: "absolute", keyword: "极致" },
    { category: "absolute", keyword: "国家级" },
    { category: "absolute", keyword: "世界级" },
    { category: "absolute", keyword: "完美" },
    { category: "absolute", keyword: "百分百" },
    { category: "absolute", keyword: "100%" },
    { category: "absolute", keyword: "永久" },
    { category: "absolute", keyword: "万能" },
    { category: "absolute", keyword: "零差评" },
    { category: "absolute", keyword: "永不褪色" },
    { category: "absolute", keyword: "保证销量" },
    { category: "absolute", keyword: "包过" },
    { category: "metaphysics", keyword: "招财" },
    { category: "metaphysics", keyword: "辟邪" },
    { category: "metaphysics", keyword: "挡灾" },
    { category: "metaphysics", keyword: "消灾" },
    { category: "metaphysics", keyword: "镇宅" },
    { category: "metaphysics", keyword: "逢凶化吉" },
    { category: "metaphysics", keyword: "转运" },
    { category: "metaphysics", keyword: "保平安" },
    { category: "metaphysics", keyword: "开光" },
    { category: "metaphysics", keyword: "能量" },
    { category: "metaphysics", keyword: "磁场" },
    { category: "medical", keyword: "治疗" },
    { category: "medical", keyword: "治愈" },
    { category: "medical", keyword: "根治" },
    { category: "medical", keyword: "助眠" },
    { category: "medical", keyword: "安神" },
    { category: "medical", keyword: "调理" },
    { category: "medical", keyword: "增强免疫力" },
    { category: "medical", keyword: "改善睡眠" },
    { category: "diversion", keyword: "微信" },
    { category: "diversion", keyword: "加微" },
    { category: "diversion", keyword: "vx" },
    { category: "diversion", keyword: "qq" },
    { category: "diversion", keyword: "手机号" },
    { category: "diversion", keyword: "二维码" },
    { category: "diversion", keyword: "淘宝" },
    { category: "diversion", keyword: "拼多多" },
    { category: "diversion", keyword: "闲鱼" },
    { category: "diversion", keyword: "私聊加我" },
    { category: "diversion", keyword: "站外" },
    { category: "diversion", keyword: "私下交易" },
    { category: "diversion", keyword: "线下交易" },
    { category: "diversion", keyword: "扫码" },
    { category: "review", keyword: "五星好评" },
    { category: "review", keyword: "好评返现" },
    { category: "review", keyword: "返红包" },
    { category: "review", keyword: "补差价" },
    { category: "review", keyword: "撤评" },
    { category: "scarcity", keyword: "只剩最后" },
    { category: "scarcity", keyword: "马上断货" },
    { category: "scarcity", keyword: "错过再等" },
    { category: "scarcity", keyword: "马上涨价" },
    { category: "scarcity", keyword: "仅限今晚" },
    { category: "scarcity", keyword: "最后一波" },
    { category: "promise", keyword: "包退" },
    { category: "promise", keyword: "无效退款" },
    { category: "promise", keyword: "假一赔十" },
    { category: "promise", keyword: "保证不掉色" },
    { category: "promise", keyword: "保证有效" }
  ];

  const REDLINE_WHITELIST = {
    "转运": ["转运中"]
  };

  // 红线检测器：中文 Trie（规范化去噪 + 繁简归一 + 最长匹配）+ 拼音变体
  // （ASCII 词边界匹配，避免 "sg" 命中 "msg" 之类误报）。
  class RedlineFilter {
    constructor(keywords = REDLINE_KEYWORDS, whitelist = REDLINE_WHITELIST) {
      this.whitelist = whitelist;
      this.trie = new Trie();
      this.keywordByNorm = new Map();
      this.pinyinVariants = new Map();
      for (const entry of keywords) {
        const keyword = entry.keyword;
        // 词表按规范化形式（去噪 + 小写）进 Trie，与规范化后的待检文本对齐
        //（否则含 "%" 等干扰符的词如 "100%" 永远匹配不上）。
        const normKey = normalizeText(keyword).normalized;
        if (normKey) {
          this.keywordByNorm.set(normKey, entry);
          this.trie.insert(normKey);
          const trad = traditionalVariant(keyword);
          if (trad) {
            const tradNorm = normalizeText(trad).normalized;
            if (tradNorm && tradNorm !== normKey) this.trie.insert(tradNorm);
          }
        }
        for (const variant of pinyinVariants(keyword)) {
          const key = variant.toLowerCase();
          if (!this.pinyinVariants.has(key)) this.pinyinVariants.set(key, entry);
        }
      }
      this.pinyinRegex = this._buildPinyinRegex();
    }

    _buildPinyinRegex() {
      const variants = [...this.pinyinVariants.keys()].sort((a, b) => b.length - a.length);
      if (!variants.length) return null;
      const escaped = variants.map(v => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      return new RegExp(`(?<![A-Za-z0-9_])(?:${escaped.join("|")})(?![A-Za-z0-9_])`, "gi");
    }

    _isWhitelisted(keyword, text) {
      const allowed = this.whitelist[keyword.toLowerCase()];
      if (!allowed) return false;
      const lower = text.toLowerCase();
      return allowed.some(term => lower.includes(term.toLowerCase()));
    }

    detect(text) {
      const input = String(text || "");
      const hits = [];
      // 1) 中文 Trie：在规范化（去噪 + 繁简归一）文本上做最长匹配。
      const simplified = toSimplified(input);
      const { normalized, posMap } = normalizeText(simplified);
      const matches = this.trie.search(normalized, true);
      for (const match of matches) {
        const matched = normalized.slice(match.start, match.end + 1);
        const entry = this.keywordByNorm.get(matched);
        if (!entry) continue;
        if (this._isWhitelisted(entry.keyword, input)) continue;
        const start = posMap[match.start] ?? match.start;
        const end = (posMap[match.end] ?? match.end) + 1;
        hits.push({ keyword: entry.keyword, category: entry.category, start, end, via: "keyword" });
      }
      // 2) 拼音变体：在原文上按 ASCII 词边界匹配。
      if (this.pinyinRegex) {
        this.pinyinRegex.lastIndex = 0;
        let found;
        while ((found = this.pinyinRegex.exec(input)) !== null) {
          const entry = this.pinyinVariants.get(found[0].toLowerCase());
          if (!entry) continue;
          if (this._isWhitelisted(entry.keyword, input)) continue;
          hits.push({ keyword: entry.keyword, category: entry.category, start: found.index, end: found.index + found[0].length, via: "pinyin" });
        }
      }
      // 3) 去重 + 保留不重叠的最长匹配。
      const seen = new Set();
      const ordered = hits
        .filter(h => {
          const key = `${h.start}:${h.end}:${h.keyword}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
      const result = [];
      let lastEnd = -1;
      for (const hit of ordered) {
        if (hit.start >= lastEnd) {
          result.push(hit);
          lastEnd = hit.end;
        }
      }
      return result;
    }

    contains(text) {
      return this.detect(text).length > 0;
    }
  }

  let defaultFilter = null;
  function createRedlineFilter(keywords, whitelist) {
    return new RedlineFilter(keywords, whitelist);
  }

  function detectRedlineKeywords(text) {
    if (!defaultFilter) defaultFilter = new RedlineFilter();
    return defaultFilter.detect(text);
  }

  core.sensitiveFilter = {
    Trie,
    SensitiveFilter,
    normalizeText,
    pinyinVariants,
    toSimplified,
    traditionalVariant,
    RedlineFilter,
    REDLINE_KEYWORDS,
    REDLINE_WHITELIST,
    createRedlineFilter,
    detectRedlineKeywords
  };
})();
