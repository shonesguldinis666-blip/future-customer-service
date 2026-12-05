(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};

  function beijingHour(date = new Date()) {
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      hour: "2-digit",
      hourCycle: "h23"
    }).formatToParts(date);
    return Number(parts.find(part => part.type === "hour")?.value || 0);
  }

  function beijingGreeting(date = new Date()) {
    const hour = beijingHour(date);
    if (hour >= 5 && hour < 8) return "早呀";
    if (hour >= 8 && hour < 11) return "早上好呀";
    if (hour >= 11 && hour < 14) return "中午好呀";
    if (hour >= 14 && hour < 18) return "下午好呀";
    if (hour >= 18 && hour < 23) return "晚上好呀";
    return "您好呀";
  }

  function withBeijingGreeting(text, date = new Date()) {
    if (!text) return text;
    return `${beijingGreeting(date)}，${text}`;
  }

  function productIntroduction(product) {
    const { aliasOf, typeOf, materialsOf } = core.catalog;
    const alias = aliasOf(product.name);
    const materials = materialsOf(product.name);
    const materialText = materials.length ? materials.join("、") : "商品标题中标注的材质";
    const design = product.name.includes("原创") ? "原创设计" : "";
    return `这款是【${alias}】，属于${design}${typeOf(product.name)}，主要搭配${materialText}。目录参考价${product.price.toFixed(2)}元，当前价格请看商品页面。`;
  }

  function answer(message, context, intent) {
    const product = context?.product;
    if (!product) return null;
    const { aliasOf, materialsOf } = core.catalog;
    const alias = aliasOf(product.name);
    const text = (message || "").replace(/\s+/g, "").toLowerCase();
    const wrist = text.match(/手围(?:是|约|大概)?(\d+(?:\.\d+)?)/)?.[1];

    if (intent === "customization" && wrist) {
      return `${wrist}cm手围还要结合成品内圈和珠径看松紧。加珠属于改款，需要看同批次有没有余珠和制作规格，这边暂时不能直接答应随单多发哈。`;
    }
    if (intent === "customization") {
      return "加珠属于改款，需要看同批次有没有余珠和当前制作规格，这边暂时不能直接答应随单多发哈。现有规格可以正常选择下单哦。";
    }
    if (intent === "wrist") {
      const size = wrist ? `${wrist}cm手围` : "您的手围";
      return `${size}还要结合【${alias}】的成品内圈和珠径看松紧。您先看看规格页有没有对应手围，没有标注的话，这边暂时不敢直接保证松紧哈。`;
    }
    if (intent === "price_promotion") {
      return `【${alias}】您可以先看下结算页显示的优惠和金额，是否还有额外活动需要再核实。`;
    }
    if (intent === "material") {
      const materials = materialsOf(product.name);
      return `【${alias}】商品标题标注的材质是${materials.length ? materials.join("、") : "待核实，暂时没有明确资料"}。`;
    }
    if (intent === "shipping") {
      if (context.shipping) return `【${alias}】商品卡显示${context.shipping}。发出后多久到还要看地区和快递，订单物流里会显示预计时间哈。`;
      return `【${alias}】不同规格的发货时间可能不一样，您选好规格后看页面显示的承诺时间就可以啦。`;
    }
    if (intent === "dispatch_today") {
      return `【${alias}】商品卡显示${context.shipping}。今天能不能发出还要看下单时间和备货情况，这边暂时不能直接保证今天发哈。`;
    }
    if (intent === "courier") {
      return `【${alias}】当前页面显示发${context.courier}，实际发出后订单里会同步物流信息哈。`;
    }
    if (intent === "price") {
      return `【${alias}】目前参考价是${product.price.toFixed(2)}元，活动价会实时变化，您下单时看结算页金额就可以啦。`;
    }
    if (intent === "inventory") {
      return `【${alias}】的实时库存还需要核实，您想要哪个规格呢？`;
    }
    if (intent === "size") {
      return `【${alias}】的尺寸要看您选的规格，链接里的规格选项和详情页标注最准确哦。`;
    }
    return null;
  }

  core.reply = { beijingHour, beijingGreeting, withBeijingGreeting, productIntroduction, answer };
})();
