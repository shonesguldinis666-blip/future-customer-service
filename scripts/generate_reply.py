#!/usr/bin/env python3
"""Generate a safe first reply for a Douyin customer message.

The helper is offline: it resolves full product URLs against the local catalog. A
browser adapter may pass a shortened link's final redirected URL as argument two.
"""
import json
import re
import sys
from pathlib import Path

from classify_message import classify
from resolve_product_link import resolve

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "assets" / "merchant-config.json"
if not CONFIG_PATH.exists():
    # 公开仓库只带示例配置；接入自家店铺时，从 merchant-config.example.json 复制一份为 merchant-config.json 再填写。
    CONFIG_PATH = ROOT / "assets" / "merchant-config.example.json"
CONFIG = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
SLA = CONFIG.get("response_sla_seconds", {})
FIRST_REPLY_TARGET = SLA.get("first_reply_target", 20)
HUMAN_TAKEOVER_TARGET = SLA.get("human_takeover_target", 60)

RISK_INTENTS = {
    "refund_dispute",
    "complaint",
    "damage_or_quality",
    "authenticity_dispute",
    "missing_item",
    "overdue_dispatch",
}

MATERIALS = [
    "海啸千层蓝兔毛", "青海和田白玉", "巴西紫水晶", "南瓜白水晶", "白水水晶",
    "印度老山檀", "奇楠沉香", "巴洛克珍珠", "天然珍珠", "淡水珍珠",
    "阿拉善玛瑙", "南非蓝玛瑙", "黑金超七", "利姆利亚", "白幽灵",
    "柠檬黄水晶", "巴西黄水晶", "紫黄晶", "粉水晶", "白水晶", "绿水晶",
    "紫水晶", "黄水晶", "茶水晶", "石榴石", "月光石", "橙月光", "青金石",
    "虎眼石", "鹰眼石", "孔雀石", "葡萄石", "橄榄石", "紫龙晶", "紫锂辉",
    "白托帕", "黑玛瑙", "蓝玛瑙", "南红", "欧泊", "琥珀", "花珀", "萤石",
    "岫玉", "绿岫玉", "和田玉", "碧玉", "糖玉", "红兔毛", "紫马粉", "马粉",
    "白阿塞", "白蝶贝", "黑碟贝", "小叶紫檀", "降真香", "沉香", "黑檀",
    "白瓷", "陶瓷", "珍珠", "水晶",
]


def alias_of(name):
    match = re.search(r"【([^】]+)】", name)
    return match.group(1) if match else name


def type_of(name):
    for product_type in ("手串", "项链", "戒指", "手链", "耳饰", "耳环", "吊坠", "胸针", "发簪"):
        if product_type in name:
            return product_type
    return "饰品"


def materials_of(name):
    found = []
    for material in MATERIALS:
        if material in name and not any(material in existing for existing in found):
            found.append(material)
    # Prefer more specific phrases and keep the first reply short.
    found.sort(key=lambda value: (-len(value), name.find(value)))
    selected = []
    for material in found:
        if any(material in existing or existing in material for existing in selected):
            continue
        selected.append(material)
    return selected[:5]


def human_reply(intent, product=None):
    result = {
        "status": "matched" if product else "needs_human",
        "action": "human",
        "intent": intent,
        "reply": "真的很抱歉让您遇到这个情况，麻烦把订单号后四位发我一下，我先看看具体情况哈。",
        "human_takeover_target_seconds": HUMAN_TAKEOVER_TARGET,
    }
    if product:
        result["product_id"] = product["product_id"]
    return result


def matched_reply(product, intent):
    name = product["name"]
    alias = alias_of(name)
    product_type = type_of(name)
    materials = materials_of(name)
    material_text = "、".join(materials) if materials else "商品标题所示材质"
    product_id = product["product_id"]

    if intent == "shipping":
        reply = f"亲，【{alias}】不同规格的发货时间可能不一样，您选好规格后看页面显示的承诺时间就可以啦。"
    elif intent == "price_promotion":
        reply = f"【{alias}】目前参考价是{product['price_cny']:.2f}元，活动价会实时变化，您下单时看结算页金额就可以啦。"
    elif intent == "inventory":
        reply = f"【{alias}】能正常选择规格并下单就是有货的，库存会实时变化，页面显示售罄就是暂时没货哈。"
    elif intent == "return_policy":
        reply = f"【{alias}】具体能否退换要以订单售后页显示为准。页面有标注7天无理由或运费险的话，还需要结合商品状态和平台规则来判断。"
    elif intent == "material":
        reply = f"【{alias}】这款主要是{material_text}。天然材质的颜色和纹理会有一点自然差异，具体看收到的实物哈。"
    elif intent == "size":
        reply = f"【{alias}】的尺寸要看您选的规格，链接里的规格选项和详情页标注最准确哦。"
    elif intent == "authenticity":
        reply = f"【{alias}】的材质和鉴定保障以商品详情页标注为准。天然材质本身可能会有颜色和纹理差异。"
    elif intent == "product" and any(word in name for word in ("手串", "项链", "戒指", "手链", "耳饰", "耳环", "吊坠")):
        reply = f"这款【{alias}】是店铺原创设计的{product_type}，主要搭配{material_text}。尺寸和规格在链接详情里都能看到哦。"
    else:
        reply = f"这款是【{alias}】，属于原创设计{product_type}，主要搭配{material_text}。目前参考价{product['price_cny']:.2f}元，具体活动价和发货时间看链接页面就可以啦。"

    return {
        "status": "matched",
        "action": "auto_send",
        "intent": intent,
        "product_id": product_id,
        "product_name": name,
        "reply": reply,
        "first_reply_target_seconds": FIRST_REPLY_TARGET,
    }


def generate(message, final_url=None):
    classification = classify(message)
    intent = classification["intent"]
    resolution = resolve(message, final_url)

    if intent in RISK_INTENTS:
        product = resolution.get("product") if resolution["status"] == "matched" else None
        return human_reply(intent, product)

    if resolution["status"] == "needs_redirect":
        return {
            "status": "needs_redirect",
            "action": "resolve_then_auto_send",
            "intent": intent,
            "reply": "好的，我看一下您发的这款，稍等我一下～",
            "first_reply_target_seconds": FIRST_REPLY_TARGET,
        }

    if resolution["status"] != "matched":
        return {
            "status": resolution["status"],
            "action": "human",
            "intent": intent,
            "reply": "我先核对一下您发的这款，避免给您介绍错，稍等我一下～",
            "human_takeover_target_seconds": HUMAN_TAKEOVER_TARGET,
        }

    return matched_reply(resolution["product"], intent)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("Usage: generate_reply.py '<customer-message>' ['<final-redirected-url>']")
    print(json.dumps(generate(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None), ensure_ascii=False))
