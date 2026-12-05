#!/usr/bin/env python3
"""Small offline helper for routing incoming Chinese customer messages."""
import json
import re
import sys

KEYWORDS = {
    "overdue_dispatch": ["还没发货", "一直不发货", "超时发货", "超过承诺", "过了时间"],
    "shipping": ["发货", "快递", "物流", "多久到", "到货"],
    "refund_dispute": ["退款", "退钱", "赔偿", "金额不对"],
    "damage_or_quality": ["破损", "坏了", "断了", "质量", "瑕疵", "掉色"],
    "return_policy": ["退货", "换货", "七天无理由", "7天无理由", "运费险"],
    "material": ["材质", "什么做的", "什么料"],
    "size": ["尺寸", "多大", "珠径", "长度", "手围"],
    "authenticity": ["保真吗", "是真的吗", "真水晶吗", "有没有证书", "能鉴定吗", "先鉴后发"],
    "product": ["规格", "颜色", "怎么用", "效果", "介绍"],
    "price_promotion": ["价格", "多少钱", "什么价", "优惠", "优惠券", "活动", "便宜", "赠品"],
    "inventory": ["有货", "库存", "缺货", "什么时候补货"],
    "complaint": ["投诉", "差评", "骗人", "生气", "不满意"],
    "authenticity_dispute": ["假的", "假货", "不保真", "鉴定不真"],
    "missing_item": ["少件", "漏发", "错发", "发错"],
}

def classify(text: str):
    has_product_link = bool(re.search(r"https?://|douyin\.com|jinritemai\.com", text, re.I))
    scores = {intent: sum(word in text for word in words) for intent, words in KEYWORDS.items()}
    intent, score = max(scores.items(), key=lambda item: item[1])
    if score == 0:
        if has_product_link:
            return {"intent": "product_link", "confidence": 0.98, "has_product_link": True}
        return {"intent": "unknown", "confidence": 0.0, "has_product_link": False}
    confidence = min(0.99, 0.55 + score * 0.15)
    if has_product_link:
        confidence = max(confidence, 0.9)
    return {"intent": intent, "confidence": round(confidence, 2), "has_product_link": has_product_link}

if __name__ == "__main__":
    message = " ".join(sys.argv[1:]).strip()
    if not message:
        raise SystemExit("Usage: classify_message.py '顾客问题'")
    print(json.dumps(classify(message), ensure_ascii=False))
