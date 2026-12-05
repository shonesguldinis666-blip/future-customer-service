(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};
  const MATERIALS = [
    "海啸千层蓝兔毛", "青海和田白玉", "巴西紫水晶", "南瓜白水晶", "印度老山檀",
    "奇楠沉香", "巴洛克珍珠", "天然珍珠", "淡水珍珠", "阿拉善玛瑙", "南非蓝玛瑙",
    "黑金超七", "利姆利亚", "白幽灵", "柠檬黄水晶", "巴西黄水晶", "紫黄晶",
    "粉水晶", "白水晶", "绿水晶", "紫水晶", "黄水晶", "茶水晶", "石榴石",
    "月光石", "橙月光", "青金石", "虎眼石", "鹰眼石", "孔雀石", "葡萄石",
    "橄榄石", "紫龙晶", "紫锂辉", "白托帕", "黑玛瑙", "蓝玛瑙", "南红",
    "欧泊", "琥珀", "花珀", "萤石", "岫玉", "绿岫玉", "和田玉", "碧玉",
    "糖玉", "红兔毛", "紫马粉", "马粉", "白阿塞", "白蝶贝", "黑碟贝",
    "小叶紫檀", "降真香", "沉香", "黑檀", "白瓷", "陶瓷", "珍珠", "水晶"
  ];

  function parse(text) {
    return text.split(/\r?\n/).filter(line => line && !line.startsWith("#")).map(line => {
      const parts = line.split("|").map(value => value.trim());
      if (parts.length !== 6) return null;
      return {
        id: parts[0], sku: parts[1], price: Number(parts[2]), stock: parts[3],
        sales: parts[4], name: parts[5]
      };
    }).filter(Boolean);
  }

  function aliasOf(name) {
    return name.match(/【([^】]+)】/)?.[1] || name.replace(/[A-Za-z]{1,3}\d{2,3}/g, "").slice(0, 18);
  }

  function typeOf(name) {
    return ["手串", "项链", "戒指", "手链", "耳饰", "耳环", "吊坠", "胸针", "发簪"]
      .find(type => name.includes(type)) || "饰品";
  }

  function materialsOf(name) {
    const found = MATERIALS.filter(item => name.includes(item)).sort((a, b) => b.length - a.length);
    return found
      .filter((item, index) => !found.slice(0, index).some(existing => existing.includes(item) || item.includes(existing)))
      .slice(0, 5);
  }

  function findProduct(products, text) {
    if (!text) return null;
    const ids = text.match(/(?<!\d)\d{18,20}(?!\d)/g) || [];
    for (const id of ids) {
      const exact = products.find(product => product.id === id);
      if (exact) return exact;
    }
    const lowered = text.toLowerCase();
    return products.find(product => {
      const alias = aliasOf(product.name);
      return (alias && text.includes(alias)) || (product.sku && lowered.includes(product.sku.toLowerCase()));
    }) || null;
  }

  core.catalog = { parse, aliasOf, typeOf, materialsOf, findProduct };
})();
