#!/usr/bin/env python3
"""Resolve a Douyin product link or card text against the local product catalog.

This helper does not make network requests. For shortened links, pass the browser's
final redirected URL as the second argument.
"""
import json
import re
import sys
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

CATALOG = Path(__file__).resolve().parent.parent / "assets" / "product-catalog.psv"
ID_KEYS = {"id", "product_id", "promotion_id", "commodity_id", "goods_id", "item_id"}


def load_catalog():
    products = {}
    for raw in CATALOG.read_text(encoding="utf-8").splitlines():
        if not raw or raw.startswith("#"):
            continue
        parts = [part.strip() for part in raw.split("|")]
        if len(parts) != 6:
            continue
        product_id, sku, price, stock, sales, name = parts
        products[product_id] = {
            "product_id": product_id,
            "sku": sku or None,
            "price_cny": float(price),
            "stock_snapshot": int(stock) if stock else None,
            "sales_snapshot": int(sales) if sales else None,
            "name": name,
        }
    return products


def decoded_variants(text):
    values = [text]
    for _ in range(3):
        decoded = unquote(values[-1])
        if decoded == values[-1]:
            break
        values.append(decoded)
    return values


def candidate_ids(text):
    found = []
    for variant in decoded_variants(text):
        found.extend(re.findall(r"(?<!\d)(\d{18,20})(?!\d)", variant))
        for url in re.findall(r"https?://[^\s<>\]\[\"']+", variant):
            parsed = urlparse(url.rstrip(".,，。!?！？"))
            query = parse_qs(parsed.query)
            for key, values in query.items():
                if key.lower() in ID_KEYS:
                    for value in values:
                        found.extend(re.findall(r"\d{18,20}", value))
    return list(dict.fromkeys(found))


def match_by_text(text, products):
    lowered = text.lower()
    matches = []
    for product in products.values():
        name = product["name"]
        alias = (re.search(r"【([^】]+)】", name) or [None, None])[1]
        codes = set(re.findall(r"[A-Za-z]{1,3}\d{2,3}", name))
        if product["sku"]:
            codes.add(product["sku"])
        if (alias and alias in text) or any(code.lower() in lowered for code in codes):
            matches.append(product)
    return matches


def resolve(message, final_url=None):
    products = load_catalog()
    combined = " ".join(part for part in (message, final_url) if part)
    ids = candidate_ids(combined)
    for product_id in ids:
        if product_id in products:
            return {"status": "matched", "match_method": "product_id", "product": products[product_id]}

    text_matches = match_by_text(combined, products)
    if len(text_matches) == 1:
        return {"status": "matched", "match_method": "name_or_sku", "product": text_matches[0]}
    if len(text_matches) > 1:
        return {"status": "ambiguous", "matches": text_matches}

    has_link = bool(re.search(r"https?://", message))
    if has_link and not final_url:
        return {
            "status": "needs_redirect",
            "action": "Open the link read-only in the authorized browser and rerun with the final URL.",
        }
    return {"status": "not_found", "candidate_ids": ids}


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("Usage: resolve_product_link.py '<message-or-url>' ['<final-redirected-url>']")
    print(json.dumps(resolve(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None), ensure_ascii=False))
