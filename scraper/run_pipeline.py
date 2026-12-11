"""Main daily ETL pipeline: scrape live Egyptian stores + global APIs, update Git-backed history, export dashboard.json."""

from __future__ import annotations

import csv
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

# Allow running both as `python scraper/run_pipeline.py` and `python -m scraper.run_pipeline`
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scraper.analytics import build_analytics, compute_consensus, enrich_products
from scraper.sources_egypt import (
    scrape_dahab_masr_products,
    scrape_gold_bullion,
    scrape_gold_era,
    scrape_gold_price_live,
    scrape_gold_price_today_history,
    scrape_golden_circle_prices,
    scrape_golden_circle_products,
    scrape_isagha,
)
from scraper.sources_global import backfill_global_history, fetch_live_global

CAIRO_TZ = timezone(timedelta(hours=2))
DATA_DIR = ROOT / "data"
EXPORTS_DIR = DATA_DIR / "exports"
DOCS_DATA_DIR = ROOT / "docs" / "data"

GLOBAL_HIST_PATH = DATA_DIR / "history_global.json"
EGYPT_HIST_PATH = DATA_DIR / "history_egypt_daily.json"
PRODUCTS_HIST_PATH = DATA_DIR / "history_products.json"
DASHBOARD_JSON_PATH = DOCS_DATA_DIR / "dashboard.json"


def _load_json_list(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_json(path: Path, payload: Any, compact: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    else:
        text = json.dumps(payload, ensure_ascii=False, indent=2)
    path.write_text(text + "\n", encoding="utf-8")


def _export_csvs(global_history: list[dict[str, Any]], egypt_history: list[dict[str, Any]]) -> None:
    EXPORTS_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Global history CSV
    g_fields = [
        "date",
        "xau_usd_oz",
        "xau_usd_24k_g",
        "official_usd_egp",
        "fair_egp_24k_g",
        "fair_egp_21k_g",
        "fair_egp_18k_g",
        "source",
    ]
    with (EXPORTS_DIR / "global_history.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=g_fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(global_history)

    # 2. Egypt local daily history CSV
    e_fields = [
        "date",
        "k24_ask",
        "k24_bid",
        "k21_ask",
        "k21_bid",
        "k18_ask",
        "pound_ask",
        "implied_sagha_usd",
        "local_premium_pct",
        "live_store_count",
        "provenance",
    ]
    with (EXPORTS_DIR / "egypt_daily.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=e_fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(egypt_history)


def run_pipeline() -> dict[str, Any]:
    now_cairo = datetime.now(CAIRO_TZ)
    now_utc = datetime.now(timezone.utc)
    today_str = now_cairo.strftime("%Y-%m-%d")

    print(f"[Pipeline] Starting Egypt & Global Gold sync for {today_str} ({now_cairo.strftime('%H:%M')} Cairo)...")

    # 1. Load existing Git-backed historical files
    global_by_date = {r["date"]: r for r in _load_json_list(GLOBAL_HIST_PATH)}
    egypt_by_date = {r["date"]: r for r in _load_json_list(EGYPT_HIST_PATH)}
    products_by_date = {r["date"]: r for r in _load_json_list(PRODUCTS_HIST_PATH)}

    # 2. Fetch live global + run all Egyptian scrapers in parallel
    with ThreadPoolExecutor(max_workers=10) as pool:
        f_global_live = pool.submit(fetch_live_global)
        f_gbs = pool.submit(scrape_gold_bullion)
        f_gc_prices = pool.submit(scrape_golden_circle_prices)
        f_gc_products = pool.submit(scrape_golden_circle_products)
        f_ge = pool.submit(scrape_gold_era)
        f_gpl = pool.submit(scrape_gold_price_live)
        f_isagha = pool.submit(scrape_isagha)
        f_dm = pool.submit(scrape_dahab_masr_products)
        f_gpt_hist = pool.submit(scrape_gold_price_today_history)

        global_live = f_global_live.result()
        s_gbs = f_gbs.result()
        s_gc = f_gc_prices.result()
        gc_products = f_gc_products.result()
        s_ge, ge_products = f_ge.result()
        s_gpl = f_gpl.result()
        s_isagha = f_isagha.result()
        s_dm, dm_products = f_dm.result()
        s_gpt, gpt_hist_rows = f_gpt_hist.result()

    stores = [s_gc, s_gbs, s_ge, s_isagha, s_gpl, s_gpt, s_dm]
    raw_products = gc_products + dm_products + ge_products

    for s in stores:
        if s["status"] == "live":
            print(f"  [OK] {s['name']:26s} | 24K Ask={s['k24_ask']} | Bid={s['k24_bid']} | 21K Ask={s['k21_ask']}")
        else:
            print(f"  [WARN] {s['name']:24s} | {s['status']}: {s.get('error')}")
    print(f"  [OK] Scraped {len(raw_products)} certified retail bullion bars & coins.")

    # 3. Backfill 365-day global history & upsert today's live global snapshot
    global_history = backfill_global_history(global_by_date, days=365, today_str=today_str)
    global_by_date = {r["date"]: r for r in global_history}
    today_global = {
        "date": today_str,
        "xau_usd_oz": global_live["xau_usd_oz"],
        "xau_usd_24k_g": global_live["xau_usd_24k_g"],
        "xau_usd_21k_g": global_live["xau_usd_21k_g"],
        "official_usd_egp": global_live["official_usd_egp"],
        "fair_egp_24k_g": global_live["fair_egp_24k_g"],
        "fair_egp_21k_g": global_live["fair_egp_21k_g"],
        "fair_egp_18k_g": global_live["fair_egp_18k_g"],
        "source": f"{global_live['xau_source']}+{global_live['fx_source']}",
    }
    if today_str in global_by_date and "ohlc_usd_oz" in global_by_date[today_str]:
        today_global["ohlc_usd_oz"] = global_by_date[today_str]["ohlc_usd_oz"]
    global_by_date[today_str] = today_global
    global_history = [global_by_date[d] for d in sorted(global_by_date.keys())]

    # 4. Compute consensus & enriched retail bars/coins
    consensus = compute_consensus(stores, global_live)
    products = enrich_products(raw_products, consensus, global_live["official_usd_egp"])

    # 5. Seed ~30 real recent historical El-Sagha closes (NEVER overwriting existing scraped daily archives!)
    for hrow in gpt_hist_rows:
        dt = hrow["date"]
        if dt != today_str and dt not in egypt_by_date:
            g_match = global_by_date.get(dt)
            implied_usd = None
            prem_pct = None
            if g_match and g_match.get("xau_usd_oz"):
                implied_usd = round((hrow["k24_ask"] * 31.1034768) / g_match["xau_usd_oz"], 2)
            if g_match and g_match.get("fair_egp_24k_g"):
                prem_pct = round(((hrow["k24_ask"] - g_match["fair_egp_24k_g"]) / g_match["fair_egp_24k_g"]) * 100.0, 2)
            egypt_by_date[dt] = {
                "date": dt,
                "k24_ask": hrow["k24_ask"],
                "k24_bid": None,
                "k21_ask": hrow["k21_ask"],
                "k21_bid": None,
                "k18_ask": hrow["k18_ask"],
                "pound_ask": hrow["pound_ask"],
                "implied_sagha_usd": implied_usd,
                "local_premium_pct": prem_pct,
                "live_store_count": 1,
                "provenance": "seeded_historical_local",
                "stores": {},
            }

    # 6. Upsert today's REAL multi-store scraped Egypt record (with per-store daily archive!)
    if consensus.get("k24_ask") is not None:
        per_store_snapshot = {
            s["id"]: {
                "k24_ask": s.get("k24_ask"),
                "k24_bid": s.get("k24_bid"),
                "k21_ask": s.get("k21_ask"),
                "k21_bid": s.get("k21_bid"),
                "k18_ask": s.get("k18_ask"),
                "pound_ask": s.get("pound_ask"),
            }
            for s in stores
            if s.get("status") == "live"
        }
        egypt_by_date[today_str] = {
            "date": today_str,
            "updated_at_utc": now_utc.isoformat(),
            "k24_ask": consensus["k24_ask"],
            "k24_bid": consensus["k24_bid"],
            "k21_ask": consensus["k21_ask"],
            "k21_bid": consensus["k21_bid"],
            "k18_ask": consensus["k18_ask"],
            "pound_ask": consensus["pound_ask"],
            "implied_sagha_usd": consensus["implied_sagha_usd"],
            "local_premium_pct": consensus["local_premium_pct"],
            "live_store_count": consensus["live_store_count"],
            "provenance": "scraped_daily_stores",
            "stores": per_store_snapshot,
        }

    egypt_history = [egypt_by_date[d] for d in sorted(egypt_by_date.keys())]

    # 7. Archive today's certified retail bars/coins snapshot
    if products:
        products_by_date[today_str] = {
            "date": today_str,
            "updated_at_utc": now_utc.isoformat(),
            "count": len(products),
            "items": [
                {
                    "store": p["store"],
                    "brand": p["brand"],
                    "label": p["label"],
                    "type": p["type"],
                    "karat": p["karat"],
                    "weight_g": p["weight_g"],
                    "price_egp": p["price_egp"],
                    "price_per_g_egp": p["price_per_g_egp"],
                    "implied_workmanship_egp_g": p["implied_workmanship_egp_g"],
                }
                for p in products
            ],
        }
    products_history = [products_by_date[d] for d in sorted(products_by_date.keys())]

    # 8. Build complete analytics & dashboard payload
    analytics = build_analytics(global_history, egypt_history, global_live, consensus)

    dashboard_payload = {
        "meta": {
            "generated_at_utc": now_utc.isoformat(),
            "generated_at_cairo": now_cairo.strftime("%Y-%m-%d %I:%M %p Cairo"),
            "as_of_date": today_str,
            "global_history_days": analytics["history_days_global"],
            "local_actual_days": analytics["history_days_local_actual"],
            "data_disclaimer": (
                "Global 365-day gold & USD/EGP come from public currency/gold APIs. "
                "Local Egyptian karat prices & certified bars are 100% live-scraped from Egyptian dealers "
                "and archived daily in GitHub."
            ),
        },
        "global_live": global_live,
        "consensus": consensus,
        "stores": stores,
        "products": products,
        "analytics": analytics,
    }

    # 9. Persist Git-backed archives + CSVs + frontend dashboard.json
    _save_json(GLOBAL_HIST_PATH, global_history)
    _save_json(EGYPT_HIST_PATH, egypt_history)
    _save_json(PRODUCTS_HIST_PATH, products_history)
    _export_csvs(global_history, egypt_history)
    _save_json(DASHBOARD_JSON_PATH, dashboard_payload, compact=True)

    print(
        f"[Pipeline] Done! Global days={len(global_history)}, Local actual days={len(egypt_history)}, "
        f"Consensus 24K={consensus['k24_ask']} EGP (Premium {consensus['local_premium_pct']}%), "
        f"Sagha USD={consensus['implied_sagha_usd']} vs Official {global_live['official_usd_egp']}."
    )
    return dashboard_payload


if __name__ == "__main__":
    run_pipeline()
