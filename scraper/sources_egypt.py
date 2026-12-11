"""Scrapers for trusted Egyptian gold price benchmarks and certified bullion stores."""

from __future__ import annotations

import html as html_lib
import json
import re
import ssl
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

CAIRO_TZ = timezone(timedelta(hours=2))

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "ar-EG,ar;q=0.9,en-US;q=0.8,en;q=0.7",
}

ARABIC_MONTHS = {
    "يناير": 1,
    "فبراير": 2,
    "مارس": 3,
    "أبريل": 4,
    "ابريل": 4,
    "مايو": 5,
    "يونيو": 6,
    "يوليو": 7,
    "أغسطس": 8,
    "اغسطس": 8,
    "سبتمبر": 9,
    "أكتوبر": 10,
    "اكتوبر": 10,
    "نوفمبر": 11,
    "ديسمبر": 12,
}


def _http_get(url: str, timeout: int = 15) -> str:
    ctx = ssl.create_default_context()
    req = urllib.request.Request(url, headers=DEFAULT_HEADERS)
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def _to_float(val: Any) -> float | None:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = html_lib.unescape(str(val))
    # Convert Arabic-Indic digits if present
    trans = str.maketrans("٠١٢٣٤٥٦٧٨٩٫٬", "0123456789.,")
    s = s.translate(trans)
    m = re.search(r"(\d[\d,]*(?:\.\d+)?)", s)
    if not m:
        return None
    try:
        return float(m.group(1).replace(",", ""))
    except ValueError:
        return None


def _text_lines(raw_html: str) -> list[str]:
    s = re.sub(r"<script[^>]*>.*?</script>", "", raw_html, flags=re.S | re.I)
    s = re.sub(r"<style[^>]*>.*?</style>", "", s, flags=re.S | re.I)
    s = re.sub(r"</?(?:tr|div|li|p|h[1-6]|td|th|section|article|br|span)[^>]*>", "\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html_lib.unescape(s)
    lines = [" ".join(line.split()) for line in s.splitlines()]
    return [line for line in lines if line]


def _validate_karats(k24_ask: float | None, k21_ask: float | None) -> bool:
    """Sanity guardrail so broken HTML never corrupts stored history."""
    if k24_ask is None or not (1500 <= k24_ask <= 35000):
        return False
    if k21_ask is not None:
        ratio = k21_ask / k24_ask
        if not (0.83 <= ratio <= 0.92):
            return False
    return True


def _build_store_record(
    store_id: str,
    name: str,
    url: str,
    category: str,
    k24_ask: float | None = None,
    k24_bid: float | None = None,
    k21_ask: float | None = None,
    k21_bid: float | None = None,
    k18_ask: float | None = None,
    k18_bid: float | None = None,
    pound_ask: float | None = None,
    pound_bid: float | None = None,
    reported_usd_egp: float | None = None,
    reported_ounce_usd: float | None = None,
    error: str | None = None,
) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat()
    if error:
        return {
            "id": store_id,
            "name": name,
            "url": url,
            "category": category,
            "status": "error",
            "error": error,
            "fetched_at_utc": now_iso,
        }

    # Ensure ask >= bid if swapped by a site's Arabic buy/sell convention
    def _order(a: float | None, b: float | None) -> tuple[float | None, float | None]:
        if a is not None and b is not None and b > a:
            return round(b, 2), round(a, 2)
        return (round(a, 2) if a is not None else None), (round(b, 2) if b is not None else None)

    # Sanity guard for Gold Pound (must be ~8x 21K, never a quarter/half pound)
    if k21_ask and pound_ask and pound_ask < k21_ask * 6.5:
        pound_ask = None
    if k21_ask and pound_bid and pound_bid < k21_ask * 6.5:
        pound_bid = None

    k24_ask, k24_bid = _order(k24_ask, k24_bid)
    k21_ask, k21_bid = _order(k21_ask, k21_bid)
    k18_ask, k18_bid = _order(k18_ask, k18_bid)
    pound_ask, pound_bid = _order(pound_ask, pound_bid)

    if not _validate_karats(k24_ask, k21_ask):
        return {
            "id": store_id,
            "name": name,
            "url": url,
            "category": category,
            "status": "parse_error",
            "error": f"Failed sanity check (k24={k24_ask}, k21={k21_ask})",
            "fetched_at_utc": now_iso,
        }

    spread_24k = round(k24_ask - k24_bid, 2) if (k24_ask and k24_bid) else None
    spread_24k_pct = round((spread_24k / k24_ask) * 100.0, 3) if (spread_24k is not None and k24_ask) else None

    return {
        "id": store_id,
        "name": name,
        "url": url,
        "category": category,
        "status": "live",
        "fetched_at_utc": now_iso,
        "k24_ask": k24_ask,
        "k24_bid": k24_bid,
        "k21_ask": k21_ask,
        "k21_bid": k21_bid,
        "k18_ask": k18_ask,
        "k18_bid": k18_bid,
        "pound_ask": pound_ask,
        "pound_bid": pound_bid,
        "spread_24k_egp": spread_24k,
        "spread_24k_pct": spread_24k_pct,
        "reported_usd_egp": round(reported_usd_egp, 4) if reported_usd_egp else None,
        "reported_ounce_usd": round(reported_ounce_usd, 2) if reported_ounce_usd else None,
    }


# ---------------------------------------------------------------------------
# 1. Gold Bullion Egypt (Direct Public WP JSON API)
# ---------------------------------------------------------------------------
def scrape_gold_bullion() -> dict[str, Any]:
    url = "https://goldbullioneg.com/"
    api_url = "https://goldbullioneg.com/wp-json/gbs/prices"
    try:
        data = json.loads(_http_get(api_url))
        by_desc: dict[str, dict[str, Any]] = {}
        for item in data:
            desc = (item.get("description") or "").strip()
            if desc:
                by_desc[desc] = item

        def _get_pair(key: str) -> tuple[float | None, float | None]:
            row = by_desc.get(key, {})
            return _to_float(row.get("askValue")), _to_float(row.get("bidValue"))

        k24_a, k24_b = _get_pair("عيار 24")
        k21_a, k21_b = _get_pair("عيار 21")
        k18_a, k18_b = _get_pair("عيار 18")
        p_a, p_b = _get_pair("جنيه ذهب")
        usd_a, _ = _get_pair("الدولار")
        oz_a, _ = _get_pair("الأونصة")
        return _build_store_record(
            "goldbullioneg",
            "Gold Bullion Egypt",
            url,
            "Bullion Dealer",
            k24_a, k24_b, k21_a, k21_b, k18_a, k18_b, p_a, p_b,
            reported_usd_egp=usd_a,
            reported_ounce_usd=oz_a,
        )
    except Exception as exc:
        return _build_store_record("goldbullioneg", "Gold Bullion Egypt", url, "Bullion Dealer", error=str(exc))


# ---------------------------------------------------------------------------
# 2. Golden Circle — Live Karat Prices (https://golden-circle.net/ar/prices)
# ---------------------------------------------------------------------------
def scrape_golden_circle_prices() -> dict[str, Any]:
    url = "https://golden-circle.net/ar/prices"
    try:
        raw = _http_get(url)
        lines = _text_lines(raw)

        def _find_pair(label: str) -> tuple[float | None, float | None]:
            for i, line in enumerate(lines):
                if label in line:
                    vals = []
                    for nxt in lines[i + 1 : i + 6]:
                        v = _to_float(nxt)
                        if v is not None and v > 1000:
                            vals.append(v)
                        if len(vals) == 2:
                            return vals[0], vals[1]
            return None, None

        k24_a, k24_b = _find_pair("جرام عيار 24")
        k21_a, k21_b = _find_pair("جرام عيار 21")
        k18_a, k18_b = _find_pair("جرام عيار 18")
        # Golden Circle lists raw gram rates; derive raw 8g 21K pound accurately
        p_a = round(k21_a * 8.0, 2) if k21_a else None
        p_b = round(k21_b * 8.0, 2) if k21_b else None

        usd_rate = None
        m_usd = re.search(r"سعر الدولار[^0-9]{0,30}(\d+(?:\.\d+)?)", " ".join(lines[:30]))
        if m_usd:
            usd_rate = float(m_usd.group(1))

        oz_usd = None
        for i, line in enumerate(lines):
            if "الأونصة" in line:
                for nxt in lines[i + 1 : i + 5]:
                    if "$" in nxt:
                        v = _to_float(nxt)
                        if v and 500 < v < 20000:
                            oz_usd = v
                            break
                if oz_usd:
                    break

        return _build_store_record(
            "golden_circle",
            "Golden Circle (GCT)",
            url,
            "BTC Authorized Dealer",
            k24_a, k24_b, k21_a, k21_b, k18_a, k18_b, p_a, p_b,
            reported_usd_egp=usd_rate,
            reported_ounce_usd=oz_usd,
        )
    except Exception as exc:
        return _build_store_record("golden_circle", "Golden Circle (GCT)", url, "BTC Authorized Dealer", error=str(exc))


# ---------------------------------------------------------------------------
# 3. Gold Era — Live Prices API + Products AJAX
# ---------------------------------------------------------------------------
def scrape_gold_era() -> tuple[dict[str, Any], list[dict[str, Any]]]:
    url = "https://gold-era.eg/gold-price/"
    products: list[dict[str, Any]] = []
    store_rec: dict[str, Any]

    # 3a. Karat prices from Gold Era's live prices API
    try:
        data = json.loads(_http_get("https://prices2.178-16-130-122.sslip.io/v1/prices"))
        by_k = {str(p.get("karat", "")).strip(): p for p in data.get("prices", [])}

        def _get_ge(key: str) -> tuple[float | None, float | None]:
            row = by_k.get(key, {})
            return _to_float(row.get("buy_price")), _to_float(row.get("sell_price"))

        k24_a, k24_b = _get_ge("Local Gold 24")
        k21_a, k21_b = _get_ge("Local Gold 21")
        k18_a, k18_b = _get_ge("Local Gold 18")
        p_a, p_b = _get_ge("Local Gold Pound")
        store_rec = _build_store_record(
            "gold_era",
            "Gold Era Egypt",
            url,
            "Bullion Refinery",
            k24_a, k24_b, k21_a, k21_b, k18_a, k18_b, p_a, p_b,
        )
    except Exception as exc:
        store_rec = _build_store_record("gold_era", "Gold Era Egypt", url, "Bullion Refinery", error=str(exc))

    # 3b. Retail Gold Era bar & coin products
    try:
        prod_resp = json.loads(_http_get("https://gold-era.eg/wp-admin/admin-ajax.php?action=get_gold_products"))
        seen_ge: set[tuple[str, float, int]] = set()
        for item in prod_resp.get("data", []):
            name = html_lib.unescape(str(item.get("name", ""))).strip()
            price = _to_float(item.get("price"))
            if not name or not price or "silver" in name.lower():
                continue
            parsed = _parse_product_weight_karat(name, brand="Gold Era", store="Gold Era", url=url, price=price)
            if parsed:
                key = (parsed["type"], parsed["weight_g"], parsed["karat"])
                if key not in seen_ge:
                    seen_ge.add(key)
                    products.append(parsed)
    except Exception:
        pass

    # Fallback if Gold Era's separate spot IP timed out (e.g., from US GitHub runners):
    # derive from its heavy 250g-1kg bars which carry minimal workmanship (~25 EGP/g)
    if store_rec["status"] != "live" and products:
        heavy_24k = [p for p in products if p["karat"] == 24 and p["weight_g"] >= 250]
        coins_8g = [p for p in products if p["karat"] == 21 and p["weight_g"] == 8.0]
        if heavy_24k:
            k24_est = min(p["price_per_g_egp"] for p in heavy_24k)
            store_rec = _build_store_record(
                "gold_era",
                "Gold Era Egypt",
                url,
                "Bullion Refinery (incl. fee)",
                k24_ask=k24_est,
                k21_ask=round(k24_est * (21.0 / 24.0), 2),
                k18_ask=round(k24_est * (18.0 / 24.0), 2),
                pound_ask=coins_8g[0]["price_egp"] if coins_8g else None,
            )
            if store_rec["status"] == "live":
                store_rec["note"] = "Fallback via Gold Era 250g–1kg bar feed (spot IP unavailable)"

    return store_rec, products


# ---------------------------------------------------------------------------
# 4. Gold Price Live (https://gold-price-live.com/)
# ---------------------------------------------------------------------------
def scrape_gold_price_live() -> dict[str, Any]:
    url = "https://gold-price-live.com/"
    try:
        raw = _http_get(url)
        lines = _text_lines(raw)

        def _find_gpl(label: str) -> tuple[float | None, float | None]:
            for i, line in enumerate(lines):
                if line == label:
                    vals = []
                    for j in range(i + 1, min(i + 8, len(lines))):
                        nxt = lines[j]
                        # Stop if we hit the next karat label
                        if nxt.startswith("ذهب عيار") or nxt == "جنيه الذهب":
                            break
                        v = _to_float(nxt)
                        if v and v > 1000:
                            vals.append(v)
                        if len(vals) == 2:
                            return vals[0], vals[1]
            return None, None

        k24_a, k24_b = _find_gpl("ذهب عيار 24")
        k21_a, k21_b = _find_gpl("ذهب عيار 21")
        k18_a, k18_b = _find_gpl("ذهب عيار 18")
        p_a, p_b = _find_gpl("جنيه الذهب")

        usd_rate = None
        for i, line in enumerate(lines):
            if "الدولار في البنوك" in line:
                for nxt in lines[i + 1 : i + 4]:
                    v = _to_float(nxt)
                    if v and 15 < v < 200:
                        usd_rate = v
                        break
                if usd_rate:
                    break

        return _build_store_record(
            "gold_price_live",
            "Gold Price Live",
            url,
            "Market Aggregator",
            k24_a, k24_b, k21_a, k21_b, k18_a, k18_b, p_a, p_b,
            reported_usd_egp=usd_rate,
        )
    except Exception as exc:
        return _build_store_record("gold_price_live", "Gold Price Live", url, "Market Aggregator", error=str(exc))


# ---------------------------------------------------------------------------
# 5. iSagha (https://market.isagha.com/prices) — Egypt's #1 El-Sagha Benchmark
# ---------------------------------------------------------------------------
def scrape_isagha() -> dict[str, Any]:
    url = "https://market.isagha.com/prices"
    try:
        raw = _http_get(url)
        lines = _text_lines(raw)

        def _find_isagha(karat_label: str) -> tuple[float | None, float | None]:
            # Look inside the comparison table rows: [label, ask, 'ج.م', gap, 'ج.م', bid, 'ج.م']
            for i, line in enumerate(lines):
                if line == karat_label and i + 6 < len(lines):
                    v1 = _to_float(lines[i + 1])
                    if v1 and v1 > 2000 and lines[i + 2] == "ج.م":
                        # Look ahead for bid (the next number > 2000 followed by ج.م)
                        v2 = None
                        for j in range(i + 3, min(i + 10, len(lines) - 1)):
                            cand = _to_float(lines[j])
                            if cand and cand > 2000 and lines[j + 1] == "ج.م":
                                v2 = cand
                                break
                        return v1, v2
            return None, None

        k24_a, k24_b = _find_isagha("عيار 24")
        k21_a, k21_b = _find_isagha("عيار 21")
        k18_a, k18_b = _find_isagha("عيار 18")
        p_a, p_b = _find_isagha("جنيه ذهب")

        oz_usd = None
        for i, line in enumerate(lines):
            if line == "أوقية الذهب" and i + 2 < len(lines):
                v = _to_float(lines[i + 1])
                if v and 500 < v < 20000 and "$" in lines[i + 2]:
                    oz_usd = v
                    break

        return _build_store_record(
            "isagha",
            "iSagha (El-Sagha)",
            url,
            "Official Benchmark",
            k24_a, k24_b, k21_a, k21_b, k18_a, k18_b, p_a, p_b,
            reported_ounce_usd=oz_usd,
        )
    except Exception as exc:
        return _build_store_record("isagha", "iSagha (El-Sagha)", url, "Official Benchmark", error=str(exc))


# ---------------------------------------------------------------------------
# 6. Gold-Price-Today Egypt (Live + ~30 Days Real Historical Local El-Sagha)
# ---------------------------------------------------------------------------
def scrape_gold_price_today_history() -> tuple[dict[str, Any], list[dict[str, Any]]]:
    url = "https://www.gold-price-today.com/egypt/historical/"
    history_rows: list[dict[str, Any]] = []
    latest_store: dict[str, Any]
    today = datetime.now(CAIRO_TZ).date()

    try:
        raw = _http_get(url)
        rows = re.findall(r"<tr[^>]*>(.*?)</tr>", raw, flags=re.S | re.I)

        for r in rows:
            cells = [
                " ".join(html_lib.unescape(re.sub(r"<[^>]+>", " ", c)).split())
                for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", r, flags=re.S | re.I)
            ]
            if len(cells) < 6:
                continue
            date_cell = cells[0]
            # Parse Arabic day + month (e.g., "اليوم 11 ديسمبر" or "الخميس 10 ديسمبر")
            m = re.search(r"(\d{1,2})\s+([\u0600-\u06FF]+)", date_cell)
            if not m:
                continue
            day_num = int(m.group(1))
            month_name = m.group(2)
            month_num = ARABIC_MONTHS.get(month_name)
            if not month_num:
                continue
            # Infer year relative to today
            year = today.year
            if month_num > today.month + 1:
                year -= 1
            try:
                dt = datetime(year, month_num, day_num).strftime("%Y-%m-%d")
            except ValueError:
                continue

            k24 = _to_float(cells[1])
            k21 = _to_float(cells[2])
            k18 = _to_float(cells[3])
            pound = _to_float(cells[5])
            oz_usd = _to_float(cells[6]) if len(cells) > 6 else None
            if _validate_karats(k24, k21):
                history_rows.append(
                    {
                        "date": dt,
                        "k24_ask": round(k24, 2),
                        "k21_ask": round(k21, 2),
                        "k18_ask": round(k18, 2) if k18 else None,
                        "pound_ask": round(pound, 2) if pound else None,
                        "ounce_usd": round(oz_usd, 2) if oz_usd else None,
                        "source": "gold-price-today-historical",
                    }
                )

        if history_rows:
            latest = history_rows[0]
            latest_store = _build_store_record(
                "gold_price_today",
                "Gold Price Today EG",
                "https://egypt.gold-price-today.com/",
                "Market Aggregator",
                k24_ask=latest["k24_ask"],
                k21_ask=latest["k21_ask"],
                k18_ask=latest["k18_ask"],
                pound_ask=latest["pound_ask"],
                reported_ounce_usd=latest["ounce_usd"],
            )
        else:
            latest_store = _build_store_record(
                "gold_price_today",
                "Gold Price Today EG",
                "https://egypt.gold-price-today.com/",
                "Market Aggregator",
                error="No rows parsed",
            )
    except Exception as exc:
        latest_store = _build_store_record(
            "gold_price_today",
            "Gold Price Today EG",
            "https://egypt.gold-price-today.com/",
            "Market Aggregator",
            error=str(exc),
        )

    return latest_store, history_rows


# ---------------------------------------------------------------------------
# 7. Retail Bullion Bars & Coins Scrapers (Golden Circle BTC + Dahab Masr)
# ---------------------------------------------------------------------------
def _parse_product_weight_karat(
    name: str, brand: str, store: str, url: str, price: float
) -> dict[str, Any] | None:
    low = name.lower()
    if "silver" in low or "فضة" in name:
        return None

    karat = 24
    weight_g: float | None = None
    product_type = "bar"

    # Coins (21K)
    if any(k in low for k in ["quarter", "ربع جنيه"]):
        karat, weight_g, product_type = 21, 2.0, "coin"
    elif any(k in low for k in ["half", "نصف جنيه"]):
        karat, weight_g, product_type = 21, 4.0, "coin"
    elif any(k in low for k in ["eighth", "ثمن جنيه"]):
        karat, weight_g, product_type = 21, 1.0, "coin"
    elif any(k in low for k in ["gold pound", "gold coin", "جنيه ذهب"]):
        karat, weight_g, product_type = 21, 8.0, "coin"
    else:
        # Bars (24K)
        if "21" in name and "عيار 21" in name:
            karat = 21
        if "1 kg" in low or "1 كيلو" in name or "كيلو" in name and "ربع" not in name and "نصف" not in name:
            weight_g = 1000.0
        elif "ربع كيلو" in name or "250" in name:
            weight_g = 250.0
        elif "نصف كيلو" in name or "500" in name:
            weight_g = 500.0
        elif "ounce" in low or "أونصة" in name or "31.1" in name:
            weight_g = 31.1
        else:
            m = re.search(r"(\d+(?:\.\d+)?)\s*(?:gram|gm|g\b|جرام)", low)
            if m:
                weight_g = float(m.group(1))

    if not weight_g or weight_g <= 0:
        return None

    price_per_g = price / weight_g
    # Sanity check per-gram price (EGP)
    if not (1500 <= price_per_g <= 35000):
        return None

    # Clean canonical English label
    if product_type == "coin":
        coin_names = {1.0: "Eighth Gold Pound (1g)", 2.0: "Quarter Gold Pound (2g)", 4.0: "Half Gold Pound (4g)", 8.0: "Gold Pound (8g)"}
        label = coin_names.get(weight_g, f"Gold Coin ({weight_g:g}g)")
    else:
        label = "1 Ounce Gold Bar (31.1g)" if weight_g == 31.1 else f"{weight_g:g}g Gold Bar"

    return {
        "store": store,
        "brand": brand,
        "url": url,
        "label": label,
        "raw_name": name,
        "type": product_type,
        "karat": karat,
        "weight_g": weight_g,
        "price_egp": round(price, 2),
        "price_per_g_egp": round(price_per_g, 2),
    }


def scrape_golden_circle_products() -> list[dict[str, Any]]:
    url = "https://golden-circle.net/ar/products"
    products: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, float, int]] = set()
    try:
        lines = _text_lines(_http_get(url))
        for i, line in enumerate(lines):
            if ("سبيكة" in line or "جنيه" in line or "أونصة" in line) and "BTC" in line and len(line) < 90:
                if i + 2 < len(lines) and ("ج.م" in lines[i + 1] or "ج.م" in lines[i + 2]):
                    price = _to_float(lines[i + 1])
                    if price:
                        parsed = _parse_product_weight_karat(
                            line, brand="BTC", store="Golden Circle", url=url, price=price
                        )
                        if parsed:
                            key = (parsed["type"], parsed["weight_g"], parsed["karat"])
                            if key not in seen_keys:
                                seen_keys.add(key)
                                products.append(parsed)
    except Exception:
        pass
    return products


def scrape_dahab_masr_products() -> tuple[dict[str, Any], list[dict[str, Any]]]:
    url_ar = "https://dahabmasr.com/gold-price-today-ar"
    url_en = "https://dahabmasr.com/gold-price-today-en"
    products: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, float, int]] = set()

    try:
        lines = _text_lines(_http_get(url_en))
        for i, line in enumerate(lines):
            if any(k in line for k in ["Gold Bar", "Gold Coin", "Gold Pound"]) and len(line) < 110:
                # Look at next 1-3 lines for "EGP X,XXX.XX"
                for nxt in lines[i + 1 : i + 4]:
                    if "EGP" in nxt:
                        price = _to_float(nxt)
                        if price:
                            brand = "El Galla" if "el galla" in line.lower() else "Dahab Masr"
                            parsed = _parse_product_weight_karat(
                                line, brand=brand, store="Dahab Masr", url=url_ar, price=price
                            )
                            if parsed:
                                key = (parsed["type"], parsed["weight_g"], parsed["karat"])
                                if key not in seen_keys:
                                    seen_keys.add(key)
                                    products.append(parsed)
                            break

        # Also extract an implied retail bar rate from heavy bars (100g/250g) for store visibility
        heavy_24k = [p for p in products if p["karat"] == 24 and p["weight_g"] >= 50]
        coins_8g = [p for p in products if p["karat"] == 21 and p["weight_g"] == 8.0]
        implied_24k = min(p["price_per_g_egp"] for p in heavy_24k) if heavy_24k else None
        implied_21k = round(implied_24k * (21.0 / 24.0), 2) if implied_24k else None
        implied_18k = round(implied_24k * (18.0 / 24.0), 2) if implied_24k else None
        pound_retail = coins_8g[0]["price_egp"] if coins_8g else None

        store_rec = _build_store_record(
            "dahabmasr",
            "Dahab Masr (Retail Bars)",
            url_ar,
            "Bullion Store (incl. fee)",
            k24_ask=implied_24k,
            k21_ask=implied_21k,
            k18_ask=implied_18k,
            pound_ask=pound_retail,
        )
        if store_rec["status"] == "live":
            store_rec["note"] = "Derived from 100g–250g El-Galla retail bar checkout price (includes minimal bar fee)"
    except Exception as exc:
        store_rec = _build_store_record(
            "dahabmasr", "Dahab Masr (Retail Bars)", url_ar, "Bullion Store (incl. fee)", error=str(exc)
        )

    return store_rec, products
