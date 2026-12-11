"""Automated integrity and math tests for Egypt & Global Gold Tracker."""

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DASH = ROOT / "docs" / "data" / "dashboard.json"


class TestGoldTrackerData(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dashboard = json.loads(DASH.read_text(encoding="utf-8"))
        cls.global_hist = json.loads((DATA / "history_global.json").read_text(encoding="utf-8"))
        cls.egypt_hist = json.loads((DATA / "history_egypt_daily.json").read_text(encoding="utf-8"))
        cls.products_hist = json.loads((DATA / "history_products.json").read_text(encoding="utf-8"))

    def test_no_duplicate_dates(self):
        for name, rows in [
            ("history_global", self.global_hist),
            ("history_egypt_daily", self.egypt_hist),
            ("history_products", self.products_hist),
        ]:
            dates = [r["date"] for r in rows]
            self.assertEqual(len(dates), len(set(dates)), f"Duplicate dates found in {name}")
            self.assertEqual(dates, sorted(dates), f"Dates not sorted in {name}")

    def test_full_year_global_coverage(self):
        self.assertGreaterEqual(len(self.global_hist), 360)
        self.assertGreaterEqual(len(self.egypt_hist), 25)

    def test_live_stores_and_products(self):
        live = [s for s in self.dashboard["stores"] if s["status"] == "live"]
        self.assertGreaterEqual(len(live), 5)
        self.assertGreaterEqual(len(self.dashboard["products"]), 20)

    def test_sagha_dollar_and_premium_math(self):
        g = self.dashboard["global_live"]
        c = self.dashboard["consensus"]
        expected_sagha = round((c["k24_ask"] * 31.1034768) / g["xau_usd_oz"], 2)
        self.assertAlmostEqual(c["implied_sagha_usd"], expected_sagha, places=1)
        expected_prem = round(((c["k24_ask"] - g["fair_egp_24k_g"]) / g["fair_egp_24k_g"]) * 100.0, 2)
        self.assertAlmostEqual(c["local_premium_pct"], expected_prem, places=1)

    def test_pound_bid_sanity(self):
        c = self.dashboard["consensus"]
        self.assertGreater(c["pound_ask"], c["k21_ask"] * 7.5)
        if c["pound_bid"]:
            self.assertGreater(c["pound_bid"], c["k21_ask"] * 7.0)

    def test_technicals_bounds(self):
        t = self.dashboard["analytics"]["technicals_egp"]
        self.assertGreater(t["high_52w"], t["low_52w"])
        self.assertTrue(0 <= t["rsi_14"] <= 100)
        self.assertTrue(0 <= t["range_position_pct"] <= 100)


if __name__ == "__main__":
    unittest.main()
