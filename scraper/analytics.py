"""Egypt & Global Gold Analytics Engine."""

from __future__ import annotations

import math
from statistics import median
from typing import Any

TROY_OUNCE_GRAMS = 31.1034768


def _safe_median(values: list[float | None]) -> float | None:
    clean = [v for v in values if v is not None]
    return round(median(clean), 2) if clean else None


def _rolling_sma(values: list[float | None], window: int) -> list[float | None]:
    out: list[float | None] = []
    for i in range(len(values)):
        if i + 1 < window:
            out.append(None)
            continue
        chunk = [v for v in values[i + 1 - window : i + 1] if v is not None]
        if len(chunk) < max(1, int(window * 0.7)):
            out.append(None)
        else:
            out.append(round(sum(chunk) / len(chunk), 2))
    return out


def _compute_rsi(values: list[float], period: int = 14) -> float | None:
    if len(values) < period + 2:
        return None
    gains = []
    losses = []
    for i in range(1, len(values)):
        diff = values[i] - values[i - 1]
        gains.append(max(diff, 0.0))
        losses.append(max(-diff, 0.0))
    avg_gain = sum(gains[:period]) / period
    avg_loss = sum(losses[:period]) / period
    for i in range(period, len(gains)):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period
    if avg_loss == 0:
        return 100.0
    rs = avg_gain / avg_loss
    return round(100.0 - (100.0 / (1.0 + rs)), 1)


def _compute_volatility_30d(values: list[float]) -> float | None:
    if len(values) < 31:
        return None
    recent = values[-31:]
    rets = [math.log(recent[i] / recent[i - 1]) for i in range(1, len(recent)) if recent[i - 1] > 0 and recent[i] > 0]
    if len(rets) < 20:
        return None
    mean_r = sum(rets) / len(rets)
    var = sum((r - mean_r) ** 2 for r in rets) / (len(rets) - 1)
    # Annualized volatility (sqrt(365) for calendar-day series)
    return round(math.sqrt(var) * math.sqrt(365) * 100.0, 1)


def _find_value_n_days_ago(rows: list[dict[str, Any]], key: str, days_ago: int) -> tuple[str | None, float | None]:
    if not rows:
        return None, None
    target_idx = max(0, len(rows) - 1 - days_ago)
    # Walk slightly forward if null
    for idx in range(target_idx, len(rows)):
        v = rows[idx].get(key)
        if v is not None:
            return rows[idx]["date"], float(v)
    return None, None


def _pct_change(current: float | None, past: float | None) -> float | None:
    if current is None or past is None or past == 0:
        return None
    return round(((current - past) / past) * 100.0, 2)


def compute_consensus(stores: list[dict[str, Any]], global_live: dict[str, Any]) -> dict[str, Any]:
    """Compute raw El-Sagha consensus across live spot-quoting Egyptian stores."""
    live_stores = [s for s in stores if s.get("status") == "live"]
    # Exclude retail bar-fee-inclusive stores (e.g. DahabMasr derived bars) from raw spot consensus
    raw_spot_stores = [s for s in live_stores if "incl. fee" not in (s.get("category") or "").lower()]
    pool = raw_spot_stores if raw_spot_stores else live_stores

    k24_ask = _safe_median([s.get("k24_ask") for s in pool])
    k24_bid = _safe_median([s.get("k24_bid") for s in pool])
    k21_ask = _safe_median([s.get("k21_ask") for s in pool])
    k21_bid = _safe_median([s.get("k21_bid") for s in pool])
    k18_ask = _safe_median([s.get("k18_ask") for s in pool])
    k18_bid = _safe_median([s.get("k18_bid") for s in pool])
    pound_ask = _safe_median([s.get("pound_ask") for s in pool])
    pound_bid = _safe_median([s.get("pound_bid") for s in pool])

    # Best buy (lowest Ask), best sell (highest Bid), tightest spread across raw spot stores
    ask_candidates = [s for s in pool if s.get("k24_ask") is not None]
    bid_candidates = [s for s in pool if s.get("k24_bid") is not None]
    spread_candidates = [s for s in pool if s.get("spread_24k_egp") is not None]

    best_buy = min(ask_candidates, key=lambda s: s["k24_ask"]) if ask_candidates else None
    best_sell = max(bid_candidates, key=lambda s: s["k24_bid"]) if bid_candidates else None
    tightest = min(spread_candidates, key=lambda s: s["spread_24k_egp"]) if spread_candidates else None

    official_fx = global_live["official_usd_egp"]
    xau_usd_oz = global_live["xau_usd_oz"]
    fair_egp_24k = global_live["fair_egp_24k_g"]

    implied_sagha_usd = (
        round((k24_ask * TROY_OUNCE_GRAMS) / xau_usd_oz, 2) if (k24_ask and xau_usd_oz) else None
    )
    sagha_fx_diff = round(implied_sagha_usd - official_fx, 2) if implied_sagha_usd else None
    premium_egp_24k = round(k24_ask - fair_egp_24k, 2) if k24_ask else None
    premium_pct = round(((k24_ask - fair_egp_24k) / fair_egp_24k) * 100.0, 2) if (k24_ask and fair_egp_24k) else None

    # Entry temperature gauge for Egyptian gold buyers
    if premium_pct is None:
        temp_label, temp_level = "Unavailable", "neutral"
    elif premium_pct < 0.0:
        temp_label, temp_level = "Discount vs. Global", "excellent"
    elif premium_pct <= 1.5:
        temp_label, temp_level = "Fair Entry", "good"
    elif premium_pct <= 4.0:
        temp_label, temp_level = "Normal Local Premium", "moderate"
    else:
        temp_label, temp_level = "Heated / Overpriced", "heated"

    # Enrich each store with its USD/g equivalent and delta vs consensus
    for s in stores:
        if s.get("status") == "live" and s.get("k24_ask"):
            s["k24_ask_usd_g"] = round(s["k24_ask"] / official_fx, 2)
            s["k21_ask_usd_g"] = round(s["k21_ask"] / official_fx, 2) if s.get("k21_ask") else None
            s["vs_consensus_egp"] = round(s["k24_ask"] - k24_ask, 2) if k24_ask else None
            s["is_lowest_ask"] = bool(best_buy and s["id"] == best_buy["id"])
            s["is_highest_bid"] = bool(best_sell and s["id"] == best_sell["id"])
            s["is_tightest_spread"] = bool(tightest and s["id"] == tightest["id"])

    return {
        "live_store_count": len(live_stores),
        "raw_spot_store_count": len(pool),
        "total_store_count": len(stores),
        "k24_ask": k24_ask,
        "k24_bid": k24_bid,
        "k21_ask": k21_ask,
        "k21_bid": k21_bid,
        "k18_ask": k18_ask,
        "k18_bid": k18_bid,
        "pound_ask": pound_ask,
        "pound_bid": pound_bid,
        "k24_ask_usd_g": round(k24_ask / official_fx, 2) if k24_ask else None,
        "k21_ask_usd_g": round(k21_ask / official_fx, 2) if k21_ask else None,
        "median_spread_24k_egp": round(k24_ask - k24_bid, 2) if (k24_ask and k24_bid) else None,
        "median_spread_24k_pct": round(((k24_ask - k24_bid) / k24_ask) * 100.0, 2) if (k24_ask and k24_bid) else None,
        "implied_sagha_usd": implied_sagha_usd,
        "sagha_vs_official_egp": sagha_fx_diff,
        "local_premium_egp_24k": premium_egp_24k,
        "local_premium_pct": premium_pct,
        "entry_temperature": temp_label,
        "entry_level": temp_level,
        "best_buy_store": {"name": best_buy["name"], "k24_ask": best_buy["k24_ask"]} if best_buy else None,
        "best_sell_store": {"name": best_sell["name"], "k24_bid": best_sell["k24_bid"]} if best_sell else None,
        "tightest_spread_store": (
            {"name": tightest["name"], "spread_egp": tightest["spread_24k_egp"]} if tightest else None
        ),
    }


def enrich_products(products: list[dict[str, Any]], consensus: dict[str, Any], official_fx: float) -> list[dict[str, Any]]:
    """Compute implied workmanship fee (Masna'eya) above raw consensus spot for every retail bar & coin."""
    raw_24k = consensus.get("k24_ask")
    raw_21k = consensus.get("k21_ask")
    enriched = []
    for p in products:
        base_gram = raw_24k if p["karat"] == 24 else raw_21k
        workmanship_per_g = round(p["price_per_g_egp"] - base_gram, 2) if base_gram else None
        workmanship_pct = round((workmanship_per_g / base_gram) * 100.0, 2) if (workmanship_per_g is not None and base_gram) else None
        item = dict(p)
        item["price_usd"] = round(p["price_egp"] / official_fx, 2)
        item["implied_workmanship_egp_g"] = workmanship_per_g
        item["implied_workmanship_pct"] = workmanship_pct
        enriched.append(item)

    # Sort cleanly: bars first by weight ascending, then coins by weight ascending, then price ascending
    enriched.sort(key=lambda x: (0 if x["type"] == "bar" else 1, x["weight_g"], x["price_egp"]))
    return enriched


def build_analytics(
    global_history: list[dict[str, Any]],
    egypt_history: list[dict[str, Any]],
    global_live: dict[str, Any],
    consensus: dict[str, Any],
) -> dict[str, Any]:
    """Build combined chart series, technical indicators, period changes, and FX vs commodity attribution."""
    # Map local Egypt history by date
    egypt_by_date = {row["date"]: row for row in egypt_history}

    # Build aligned 1Y+ timeline (keep last 366 days for dashboard chart speed; full archive stays in data/)
    recent_global = global_history[-366:]

    egp_24k_series = [r.get("fair_egp_24k_g") for r in recent_global]
    usd_oz_series = [r.get("xau_usd_oz") for r in recent_global]

    sma30_egp = _rolling_sma(egp_24k_series, 30)
    sma90_egp = _rolling_sma(egp_24k_series, 90)
    sma200_egp = _rolling_sma(egp_24k_series, 200)

    sma30_usd = _rolling_sma(usd_oz_series, 30)
    sma90_usd = _rolling_sma(usd_oz_series, 90)
    sma200_usd = _rolling_sma(usd_oz_series, 200)

    combined_series: list[dict[str, Any]] = []
    for idx, g in enumerate(recent_global):
        dt = g["date"]
        loc = egypt_by_date.get(dt)
        local_24k = loc.get("k24_ask") if loc else None
        local_21k = loc.get("k21_ask") if loc else None
        local_18k = loc.get("k18_ask") if loc else None
        local_pound = loc.get("pound_ask") if loc else None
        local_source = loc.get("provenance") if loc else None

        implied_usd = None
        prem_pct = None
        if local_24k and g.get("xau_usd_oz"):
            implied_usd = round((local_24k * TROY_OUNCE_GRAMS) / g["xau_usd_oz"], 2)
        if local_24k and g.get("fair_egp_24k_g"):
            prem_pct = round(((local_24k - g["fair_egp_24k_g"]) / g["fair_egp_24k_g"]) * 100.0, 2)

        combined_series.append(
            {
                "date": dt,
                "xau_usd_oz": g["xau_usd_oz"],
                "xau_usd_24k_g": g["xau_usd_24k_g"],
                "official_usd_egp": g["official_usd_egp"],
                "fair_egp_24k_g": g["fair_egp_24k_g"],
                "fair_egp_21k_g": g["fair_egp_21k_g"],
                "fair_egp_18k_g": g["fair_egp_18k_g"],
                "ohlc_usd_oz": g.get("ohlc_usd_oz"),
                "sma30_egp_24k": sma30_egp[idx],
                "sma90_egp_24k": sma90_egp[idx],
                "sma200_egp_24k": sma200_egp[idx],
                "sma30_usd_oz": sma30_usd[idx],
                "sma90_usd_oz": sma90_usd[idx],
                "sma200_usd_oz": sma200_usd[idx],
                "local_24k_ask": local_24k,
                "local_21k_ask": local_21k,
                "local_18k_ask": local_18k,
                "local_pound_ask": local_pound,
                "implied_sagha_usd": implied_usd,
                "local_premium_pct": prem_pct,
                "local_source": local_source,
            }
        )

    # Clean numeric lists for technicals
    usd_vals = [float(r["xau_usd_oz"]) for r in recent_global if r.get("xau_usd_oz")]
    egp_vals = [float(r["fair_egp_24k_g"]) for r in recent_global if r.get("fair_egp_24k_g")]
    fx_vals = [float(r["official_usd_egp"]) for r in recent_global if r.get("official_usd_egp")]

    cur_usd = global_live["xau_usd_oz"]
    cur_egp_fair = global_live["fair_egp_24k_g"]
    cur_fx = global_live["official_usd_egp"]

    def _range_stats(vals: list[float], cur: float) -> dict[str, Any]:
        if not vals:
            return {}
        hi = max(vals)
        lo = min(vals)
        pos_pct = round(((cur - lo) / (hi - lo)) * 100.0, 1) if hi > lo else 50.0
        drawdown_pct = round(((cur - hi) / hi) * 100.0, 2) if hi > 0 else 0.0
        return {
            "high_52w": round(hi, 2),
            "low_52w": round(lo, 2),
            "range_position_pct": max(0.0, min(100.0, pos_pct)),
            "drawdown_from_high_pct": drawdown_pct,
            "rsi_14": _compute_rsi(vals, 14),
            "volatility_30d_pct": _compute_volatility_30d(vals),
        }

    # Period changes & FX vs Commodity Return Attribution
    periods = [("1D", 1), ("1W", 7), ("1M", 30), ("3M", 90), ("6M", 180), ("1Y", 364)]
    period_changes: dict[str, dict[str, Any]] = {}
    attribution: list[dict[str, Any]] = []

    # Sort local Egypt rows chronologically for real local period deltas
    egypt_sorted = sorted(egypt_history, key=lambda x: x["date"])
    local_latest_24k = consensus.get("k24_ask")

    for label, d_ago in periods:
        _, past_usd = _find_value_n_days_ago(recent_global, "xau_usd_oz", d_ago)
        _, past_fx = _find_value_n_days_ago(recent_global, "official_usd_egp", d_ago)
        _, past_egp = _find_value_n_days_ago(recent_global, "fair_egp_24k_g", d_ago)

        usd_chg = _pct_change(cur_usd, past_usd)
        fx_chg = _pct_change(cur_fx, past_fx)
        egp_chg = _pct_change(cur_egp_fair, past_egp)

        # Check if we have real local El-Sagha data from >= d_ago days back
        local_chg = None
        if len(egypt_sorted) > d_ago:
            past_loc = egypt_sorted[-(d_ago + 1)].get("k24_ask")
            local_chg = _pct_change(local_latest_24k, past_loc)

        period_changes[label] = {
            "global_usd_pct": usd_chg,
            "official_fx_pct": fx_chg,
            "fair_egp_pct": egp_chg,
            "local_egp_pct": local_chg,
        }

        if label in ("1M", "3M", "6M", "1Y") and usd_chg is not None and fx_chg is not None and egp_chg is not None:
            attribution.append(
                {
                    "period": label,
                    "gold_usd_impact_pct": usd_chg,
                    "fx_usdegp_impact_pct": fx_chg,
                    "total_egp_return_pct": egp_chg,
                }
            )

    # Also compute YTD
    cur_year = recent_global[-1]["date"][:4] if recent_global else "2026"
    ytd_row = next((r for r in recent_global if r["date"].startswith(f"{cur_year}-01-")), None)
    if ytd_row:
        period_changes["YTD"] = {
            "global_usd_pct": _pct_change(cur_usd, ytd_row.get("xau_usd_oz")),
            "official_fx_pct": _pct_change(cur_fx, ytd_row.get("official_usd_egp")),
            "fair_egp_pct": _pct_change(cur_egp_fair, ytd_row.get("fair_egp_24k_g")),
            "local_egp_pct": None,
        }

    # Monthly summary table (Month-by-Month averages & end-of-month closes!)
    monthly_buckets: dict[str, list[dict[str, Any]]] = {}
    for row in combined_series:
        ym = row["date"][:7]
        monthly_buckets.setdefault(ym, []).append(row)

    monthly_summary: list[dict[str, Any]] = []
    prev_eom_egp: float | None = None
    prev_eom_usd: float | None = None
    for ym in sorted(monthly_buckets.keys()):
        items = monthly_buckets[ym]
        usd_avg = round(sum(x["xau_usd_oz"] for x in items) / len(items), 2)
        egp_avg = round(sum(x["fair_egp_24k_g"] for x in items) / len(items), 2)
        fx_avg = round(sum(x["official_usd_egp"] for x in items) / len(items), 2)
        eom_usd = items[-1]["xau_usd_oz"]
        eom_egp = items[-1]["fair_egp_24k_g"]
        local_vals = [x["local_24k_ask"] for x in items if x["local_24k_ask"] is not None]
        local_avg = round(sum(local_vals) / len(local_vals), 2) if local_vals else None
        local_eom = local_vals[-1] if local_vals else None
        monthly_summary.append(
            {
                "month": ym,
                "days": len(items),
                "usd_oz_avg": usd_avg,
                "usd_oz_close": eom_usd,
                "usd_mom_pct": _pct_change(eom_usd, prev_eom_usd),
                "fx_avg": fx_avg,
                "fair_egp_24k_avg": egp_avg,
                "fair_egp_24k_close": eom_egp,
                "egp_mom_pct": _pct_change(eom_egp, prev_eom_egp),
                "local_24k_avg": local_avg,
                "local_24k_close": local_eom,
                "local_days_recorded": len(local_vals),
            }
        )
        prev_eom_egp = eom_egp
        prev_eom_usd = eom_usd

    technicals_usd = _range_stats(usd_vals, cur_usd)
    technicals_usd["sma_30"] = sma30_usd[-1] if sma30_usd else None
    technicals_usd["sma_90"] = sma90_usd[-1] if sma90_usd else None
    technicals_usd["sma_200"] = sma200_usd[-1] if sma200_usd else None

    technicals_egp = _range_stats(egp_vals, cur_egp_fair)
    technicals_egp["sma_30"] = sma30_egp[-1] if sma30_egp else None
    technicals_egp["sma_90"] = sma90_egp[-1] if sma90_egp else None
    technicals_egp["sma_200"] = sma200_egp[-1] if sma200_egp else None

    return {
        "series": combined_series,
        "monthly_summary": monthly_summary,
        "period_changes": period_changes,
        "return_attribution": attribution,
        "technicals_usd": technicals_usd,
        "technicals_egp": technicals_egp,
        "fx_52w_high": round(max(fx_vals), 2) if fx_vals else None,
        "fx_52w_low": round(min(fx_vals), 2) if fx_vals else None,
        "history_days_global": len(global_history),
        "history_days_local_actual": len(egypt_history),
    }
