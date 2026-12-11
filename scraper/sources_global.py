"""Global gold (XAU/USD), silver (XAG/USD), OHLC candles, and official USD/EGP sources."""

from __future__ import annotations

import json
import ssl
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from typing import Any

TROY_OUNCE_GRAMS = 31.1034768
CAIRO_TZ = timezone(timedelta(hours=2))

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
}


def _http_json(url: str, timeout: int = 12) -> Any:
    ctx = ssl.create_default_context()
    req = urllib.request.Request(url, headers=DEFAULT_HEADERS)
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_fawaz_day(date_str: str) -> dict[str, Any] | None:
    """Fetch a single day's XAU/USD and XAU/EGP from fawazahmed0 currency-api."""
    urls = [
        f"https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@{date_str}/v1/currencies/xau.json",
        f"https://{date_str}.currency-api.pages.dev/v1/currencies/xau.json",
    ]
    for url in urls:
        try:
            payload = _http_json(url, timeout=10)
            xau = payload.get("xau", {})
            usd_oz = float(xau["usd"])
            egp_oz = float(xau["egp"])
            if usd_oz <= 500 or usd_oz >= 20000 or egp_oz <= 10000:
                continue
            usd_egp = egp_oz / usd_oz
            usd_24k_g = usd_oz / TROY_OUNCE_GRAMS
            egp_24k_g = egp_oz / TROY_OUNCE_GRAMS
            return {
                "date": date_str,
                "xau_usd_oz": round(usd_oz, 2),
                "xau_usd_24k_g": round(usd_24k_g, 2),
                "xau_usd_21k_g": round(usd_24k_g * (21.0 / 24.0), 2),
                "official_usd_egp": round(usd_egp, 4),
                "fair_egp_24k_g": round(egp_24k_g, 2),
                "fair_egp_21k_g": round(egp_24k_g * (21.0 / 24.0), 2),
                "fair_egp_18k_g": round(egp_24k_g * (18.0 / 24.0), 2),
                "source": "fawazahmed0-currency-api",
            }
        except Exception:
            continue
    return None


def fetch_paxg_ohlc(days: int = 365) -> dict[str, dict[str, float]]:
    """Fetch daily OHLC candles for PAXGUSDT (1:1 LBMA physical gold token) from Binance."""
    url = f"https://api.binance.com/api/v3/klines?symbol=PAXGUSDT&interval=1d&limit={min(days + 5, 1000)}"
    try:
        klines = _http_json(url, timeout=15)
        out: dict[str, dict[str, float]] = {}
        for row in klines:
            ts_ms = int(row[0])
            dt_str = datetime.fromtimestamp(ts_ms / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
            out[dt_str] = {
                "open": round(float(row[1]), 2),
                "high": round(float(row[2]), 2),
                "low": round(float(row[3]), 2),
                "close": round(float(row[4]), 2),
            }
        return out
    except Exception:
        return {}


def fetch_live_global() -> dict[str, Any]:
    """Fetch real-time global XAU/USD, XAG/USD, and official USD/EGP exchange rate."""
    now_iso = datetime.now(timezone.utc).isoformat()
    xau_usd: float | None = None
    xag_usd: float | None = None
    official_usd_egp: float | None = None
    xau_source = None
    fx_source = None

    # 1. Live spot XAU/USD
    try:
        d = _http_json("https://api.gold-api.com/price/XAU", timeout=10)
        val = float(d["price"])
        if 500 < val < 20000:
            xau_usd = val
            xau_source = "gold-api.com"
    except Exception:
        pass

    # 2. Live spot XAG/USD (Silver for Gold/Silver ratio)
    try:
        d = _http_json("https://api.gold-api.com/price/XAG", timeout=10)
        val = float(d["price"])
        if 5 < val < 500:
            xag_usd = val
    except Exception:
        pass

    # 3. Live official USD/EGP
    try:
        d = _http_json("https://open.er-api.com/v6/latest/USD", timeout=10)
        val = float(d["rates"]["EGP"])
        if 15 < val < 200:
            official_usd_egp = val
            fx_source = "open.er-api.com"
    except Exception:
        pass

    # 4. Fallback via fawazahmed0 latest if either failed
    if xau_usd is None or official_usd_egp is None:
        try:
            d = _http_json(
                "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/xau.json",
                timeout=10,
            )
            xau = d.get("xau", {})
            if xau_usd is None and "usd" in xau:
                xau_usd = float(xau["usd"])
                xau_source = "fawazahmed0-latest"
            if official_usd_egp is None and "usd" in xau and "egp" in xau:
                official_usd_egp = float(xau["egp"]) / float(xau["usd"])
                fx_source = "fawazahmed0-latest"
        except Exception:
            pass

    if xau_usd is None or official_usd_egp is None:
        raise RuntimeError("Failed to fetch live global gold or USD/EGP exchange rate")

    usd_24k_g = xau_usd / TROY_OUNCE_GRAMS
    fair_egp_24k_g = usd_24k_g * official_usd_egp

    return {
        "fetched_at_utc": now_iso,
        "xau_usd_oz": round(xau_usd, 2),
        "xau_usd_24k_g": round(usd_24k_g, 2),
        "xau_usd_21k_g": round(usd_24k_g * (21.0 / 24.0), 2),
        "xau_usd_18k_g": round(usd_24k_g * (18.0 / 24.0), 2),
        "xag_usd_oz": round(xag_usd, 2) if xag_usd else None,
        "gold_silver_ratio": round(xau_usd / xag_usd, 2) if xag_usd else None,
        "official_usd_egp": round(official_usd_egp, 4),
        "fair_egp_24k_g": round(fair_egp_24k_g, 2),
        "fair_egp_21k_g": round(fair_egp_24k_g * (21.0 / 24.0), 2),
        "fair_egp_18k_g": round(fair_egp_24k_g * (18.0 / 24.0), 2),
        "fair_egp_pound": round(fair_egp_24k_g * (21.0 / 24.0) * 8.0, 2),
        "xau_source": xau_source,
        "fx_source": fx_source,
    }


def backfill_global_history(
    existing_by_date: dict[str, dict[str, Any]],
    days: int = 365,
    today_str: str | None = None,
) -> list[dict[str, Any]]:
    """Backfill missing dates over the last `days` calendar days and merge OHLC candles."""
    today = (
        datetime.strptime(today_str, "%Y-%m-%d").date()
        if today_str
        else datetime.now(CAIRO_TZ).date()
    )
    target_dates = [
        (today - timedelta(days=i)).strftime("%Y-%m-%d")
        for i in range(days, 0, -1)
    ]
    missing = [d for d in target_dates if d not in existing_by_date]

    if missing:
        with ThreadPoolExecutor(max_workers=14) as pool:
            futures = {pool.submit(fetch_fawaz_day, d): d for d in missing}
            for fut in as_completed(futures):
                rec = fut.result()
                if rec:
                    existing_by_date[rec["date"]] = rec

    # Merge real daily OHLC candles from Binance PAXGUSDT
    ohlc_map = fetch_paxg_ohlc(days=days + 10)
    for dt, candle in ohlc_map.items():
        if dt in existing_by_date:
            existing_by_date[dt]["ohlc_usd_oz"] = candle

    # Keep sorted chronologically (retain all historical dates so history grows beyond 1Y!)
    ordered = [existing_by_date[d] for d in sorted(existing_by_date.keys())]
    return ordered
