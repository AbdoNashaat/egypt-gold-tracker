/* Egypt & Global Gold Terminal — Interactive Frontend (Apache ECharts 5) */
(function () {
  "use strict";

  const state = {
    data: null,
    karat: "24",       // "24" | "21" | "18" | "pound"
    chartMode: "egp",  // "egp" | "dual" | "usd" | "candle"
    timeframe: "366",  // "7" | "30" | "90" | "180" | "ytd" | "366"
    showSma: true,
    productFilter: "popular",
    calcMode: "weight",
    theme: localStorage.getItem("egt_theme") || "dark",
    charts: {},
  };

  const KARAT_META = {
    "24": { label: "24K", factor: 1.0, askKey: "k24_ask", bidKey: "k24_bid", fairKey: "fair_egp_24k_g", localSeriesKey: "local_24k_ask", usdKey: "xau_usd_24k_g", unit: "EGP/g" },
    "21": { label: "21K", factor: 21 / 24, askKey: "k21_ask", bidKey: "k21_bid", fairKey: "fair_egp_21k_g", localSeriesKey: "local_21k_ask", usdKey: "xau_usd_21k_g", unit: "EGP/g" },
    "18": { label: "18K", factor: 18 / 24, askKey: "k18_ask", bidKey: "k18_bid", fairKey: "fair_egp_18k_g", localSeriesKey: "local_18k_ask", usdKey: "xau_usd_18k_g", unit: "EGP/g" },
    pound: { label: "Gold Pound (8g 21K)", factor: 7.0, askKey: "pound_ask", bidKey: "pound_bid", fairKey: "fair_egp_pound", localSeriesKey: "local_pound_ask", usdKey: null, unit: "EGP" },
  };

  const fmt = (n, decimals = 2) =>
    n === null || n === undefined || Number.isNaN(Number(n))
      ? "—"
      : Number(n).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

  const fmtInt = (n) => fmt(n, 0);

  const fmtPct = (n) => {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
    const sign = n > 0 ? "+" : "";
    return `${sign}${Number(n).toFixed(2)}%`;
  };

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("egt_theme", theme);
    const icon = document.getElementById("theme-icon");
    if (icon) icon.textContent = theme === "dark" ? "☀" : "☾";
    if (state.data) renderAllCharts();
  }

  async function init() {
    applyTheme(state.theme);
    bindControls();

    try {
      const resp = await fetch(`data/dashboard.json?v=${Date.now()}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status} loading data/dashboard.json`);
      state.data = await resp.json();
      renderAll();
    } catch (err) {
      const banner = document.getElementById("error-banner");
      banner.textContent = `Could not load live dashboard data (${err.message}). If opening locally, serve docs/ via a local HTTP server (e.g., python3 -m http.server --directory docs 8080).`;
      banner.classList.remove("hidden");
    }
  }

  function bindControls() {
    document.getElementById("theme-toggle").addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });

    document.querySelectorAll("#karat-selector .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#karat-selector .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.karat = btn.dataset.karat;
        renderKpis();
        renderMainChart();
      });
    });

    document.querySelectorAll("#chart-mode-selector .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#chart-mode-selector .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.chartMode = btn.dataset.mode;
        renderMainChart();
      });
    });

    document.querySelectorAll("#timeframe-selector .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#timeframe-selector .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.timeframe = btn.dataset.tf;
        renderMainChart();
      });
    });

    document.getElementById("toggle-sma").addEventListener("change", (e) => {
      state.showSma = e.target.checked;
      renderMainChart();
    });

    document.querySelectorAll("#product-filter .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#product-filter .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.productFilter = btn.dataset.pfilter;
        renderProductsTable();
      });
    });

    document.querySelectorAll("#calc-mode .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#calc-mode .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.calcMode = btn.dataset.cmode;
        document.getElementById("calc-weight-group").classList.toggle("hidden", state.calcMode !== "weight");
        document.getElementById("calc-budget-group").classList.toggle("hidden", state.calcMode !== "budget");
        renderCalculator();
      });
    });

    document.getElementById("calc-weight").addEventListener("change", (e) => {
      const parts = e.target.value.split("|");
      document.getElementById("calc-fee").value = parts[2];
      document.getElementById("calc-cashback").value = parts[3];
      renderCalculator();
    });

    ["calc-budget", "calc-fee", "calc-cashback", "calc-vat"].forEach((id) => {
      document.getElementById(id).addEventListener("input", renderCalculator);
      document.getElementById(id).addEventListener("change", renderCalculator);
    });

    window.addEventListener("resize", () => {
      Object.values(state.charts).forEach((ch) => ch && ch.resize());
    });
  }

  function renderAll() {
    const { meta, consensus } = state.data;
    document.getElementById("sync-status").innerHTML = `
      <span class="pulse-dot"></span>
      <span>Synced ${meta.generated_at_cairo} • ${consensus.live_store_count}/${consensus.total_store_count} Egyptian sources live</span>
    `;
    document.getElementById("footer-disclaimer").textContent = meta.data_disclaimer;
    document.getElementById("footer-coverage").textContent =
      `Global: ${meta.global_history_days}d archive • Local El-Sagha: ${meta.local_actual_days}d archived`;

    renderKpis();
    renderAllCharts();
    renderStoresTable();
    renderProductsTable();
    renderCalculator();
    renderMonthlyTable();
  }

  function deltaBadge(label, pct) {
    if (pct === null || pct === undefined) return "";
    const cls = pct > 0 ? "up" : pct < 0 ? "down" : "";
    return `<span class="delta-pill mono ${cls}">${label} ${fmtPct(pct)}</span>`;
  }

  function renderKpis() {
    const { global_live: g, consensus: c, analytics: a } = state.data;
    const km = KARAT_META[state.karat];
    const ask = c[km.askKey];
    const bid = c[km.bidKey];
    const usdEquiv = ask ? ask / g.official_usd_egp : null;
    const fairVal = g[km.fairKey];

    // 1. Local Consensus
    document.getElementById("kpi-local-label").textContent = `EGYPT LOCAL ${km.label} (MEDIAN)`;
    document.getElementById("kpi-store-count").textContent = `Scraped (${c.raw_spot_store_count} spot)`;
    document.getElementById("kpi-local-ask").textContent = `${fmt(ask, 0)} ${km.unit}`;
    const usdLabel = state.karat === "pound" ? `$${fmt(usdEquiv, 0)}` : `$${fmt(usdEquiv, 2)}/g`;
    document.getElementById("kpi-local-sub").textContent = `Bid ${fmt(bid, 0)} • ${usdLabel}`;
    const pc = a.period_changes || {};
    document.getElementById("kpi-local-deltas").innerHTML =
      deltaBadge("1D", pc["1D"]?.local_egp_pct) +
      deltaBadge("1W", pc["1W"]?.local_egp_pct) +
      deltaBadge("1M", pc["1M"]?.local_egp_pct);

    // 2. Global Spot
    document.getElementById("kpi-global-oz").textContent = `$${fmt(g.xau_usd_oz, 2)}/oz`;
    const gsr = g.gold_silver_ratio ? ` • Au/Ag ${fmt(g.gold_silver_ratio, 1)}x` : "";
    document.getElementById("kpi-global-sub").textContent = `Fair ${km.label}: ${fmt(fairVal, 0)} EGP${gsr}`;
    document.getElementById("kpi-global-deltas").innerHTML =
      deltaBadge("1D", pc["1D"]?.global_usd_pct) +
      deltaBadge("1M", pc["1M"]?.global_usd_pct) +
      deltaBadge("1Y", pc["1Y"]?.global_usd_pct);

    // 3. FX Comparison
    document.getElementById("kpi-official-fx").textContent = `${fmt(g.official_usd_egp, 2)}`;
    document.getElementById("kpi-sagha-fx").textContent = `${fmt(c.implied_sagha_usd, 2)}`;
    const fxDiff = c.sagha_vs_official_egp;
    const sign = fxDiff > 0 ? "+" : "";
    document.getElementById("kpi-fx-gap").textContent =
      `Sagha spread: ${sign}${fmt(fxDiff, 2)} EGP/$1 • 1Y FX ${fmtPct(pc["1Y"]?.official_fx_pct)}`;

    // 4. Local Premium & Temperature
    const premPct = c.local_premium_pct;
    document.getElementById("kpi-premium-pct").textContent = fmtPct(premPct);
    const premEgpKarat = ask && fairVal ? ask - fairVal : c.local_premium_egp_24k;
    document.getElementById("kpi-premium-egp").textContent =
      `${premEgpKarat >= 0 ? "+" : ""}${fmt(premEgpKarat, 0)} ${km.unit} vs. global parity`;

    const tempBadge = document.getElementById("kpi-temp-badge");
    tempBadge.textContent = c.entry_temperature;
    tempBadge.className = "badge " + (
      c.entry_level === "excellent" || c.entry_level === "good"
        ? "badge-good"
        : c.entry_level === "moderate"
        ? "badge-moderate"
        : "badge-heated"
    );

    // Map premium [-1%, +8%] -> [0%, 100%]
    const markerPct = Math.max(4, Math.min(96, ((premPct + 1) / 9) * 100));
    document.getElementById("temp-marker").style.left = `${markerPct}%`;

    // 5. 52-Week Range & Technicals (scales cleanly by Karat for EGP)
    const tEgp = a.technicals_egp;
    const scale = km.factor;
    document.getElementById("kpi-52w-low").textContent = fmtInt(tEgp.low_52w * scale);
    document.getElementById("kpi-52w-high").textContent = fmtInt(tEgp.high_52w * scale);
    document.getElementById("kpi-52w-dd").textContent = `DD ${fmt(tEgp.drawdown_from_high_pct, 1)}%`;
    document.getElementById("range-fill").style.width = `${tEgp.range_position_pct}%`;
    document.getElementById("range-dot").style.left = `${tEgp.range_position_pct}%`;
    document.getElementById("kpi-rsi-badge").textContent = `RSI ${fmt(tEgp.rsi_14, 1)}`;
    document.getElementById("kpi-tech-sub").textContent =
      `SMA30 ${fmtInt(tEgp.sma_30 * scale)} • 30D Vol ${fmt(tEgp.volatility_30d_pct, 1)}%`;
  }

  function getFilteredSeries() {
    const all = state.data.analytics.series || [];
    if (!all.length) return [];
    if (state.timeframe === "ytd") {
      const year = all[all.length - 1].date.slice(0, 4);
      return all.filter((r) => r.date.startsWith(year));
    }
    const n = parseInt(state.timeframe, 10);
    return all.slice(-Math.min(n, all.length));
  }

  function ensureChart(id) {
    const el = document.getElementById(id);
    if (!state.charts[id]) {
      state.charts[id] = echarts.init(el);
    }
    return state.charts[id];
  }

  function renderAllCharts() {
    renderMainChart();
    renderFxChart();
    renderAttributionChart();
    renderStoresSpreadChart();
  }

  function renderMainChart() {
    const ch = ensureChart("chart-main");
    const rows = getFilteredSeries();
    const dates = rows.map((r) => r.date);
    const km = KARAT_META[state.karat];
    const scale = km.factor;

    const textSoft = cssVar("--text-soft");
    const gridColor = cssVar("--border");
    const goldColor = cssVar("--gold");
    const blueColor = cssVar("--blue");
    const greenColor = cssVar("--green");
    const redColor = cssVar("--red");
    const bgSurface = cssVar("--surface");

    const fairSeries = rows.map((r) => +(r.fair_egp_24k_g * scale).toFixed(2));
    const localSeries = rows.map((r) => (r[km.localSeriesKey] !== null ? r[km.localSeriesKey] : null));
    const usdOzSeries = rows.map((r) => r.xau_usd_oz);
    const sma30Egp = rows.map((r) => (r.sma30_egp_24k ? +(r.sma30_egp_24k * scale).toFixed(2) : null));
    const sma90Egp = rows.map((r) => (r.sma90_egp_24k ? +(r.sma90_egp_24k * scale).toFixed(2) : null));
    const sma30Usd = rows.map((r) => r.sma30_usd_oz);
    const sma90Usd = rows.map((r) => r.sma90_usd_oz);

    // Update range stats ribbon
    const activeNums = state.chartMode === "usd" || state.chartMode === "candle" ? usdOzSeries : fairSeries;
    const unitLabel = state.chartMode === "usd" || state.chartMode === "candle" ? "USD/oz" : km.unit;
    const firstV = activeNums[0];
    const lastV = activeNums[activeNums.length - 1];
    const chgPct = firstV ? ((lastV - firstV) / firstV) * 100 : 0;
    const hiV = Math.max(...activeNums);
    const loV = Math.min(...activeNums);
    const avgV = activeNums.reduce((s, v) => s + v, 0) / activeNums.length;
    const cls = chgPct >= 0 ? "text-green" : "text-red";

    document.getElementById("hero-range-stats").innerHTML = `
      <div class="stat-pair"><span>Period Change</span><strong class="${cls}">${fmtPct(chgPct)}</strong></div>
      <div class="stat-pair"><span>High</span><strong>${fmt(hiV, 2)} ${unitLabel}</strong></div>
      <div class="stat-pair"><span>Low</span><strong>${fmt(loV, 2)} ${unitLabel}</strong></div>
      <div class="stat-pair"><span>Average</span><strong>${fmt(avgV, 2)} ${unitLabel}</strong></div>
      <div class="stat-pair"><span>Points</span><strong>${rows.length}d</strong></div>
    `;

    let series = [];
    let yAxis = [];

    if (state.chartMode === "egp") {
      document.getElementById("hero-chart-note").textContent =
        `Egypt ${km.label}: Global Fair-Value EGP (365d API) vs. Actual Scraped El-Sagha Local Closes (${state.data.meta.local_actual_days}d archived)`;
      yAxis = [{ type: "value", scale: true, axisLabel: { color: textSoft, formatter: (v) => fmtInt(v) }, splitLine: { lineStyle: { color: gridColor, type: "dashed" } } }];
      series = [
        {
          name: `Global Fair-Value ${km.label} (EGP)`,
          type: "line",
          data: fairSeries,
          smooth: 0.15,
          showSymbol: false,
          lineStyle: { width: 2.2, color: blueColor },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(56, 189, 248, 0.22)" },
              { offset: 1, color: "rgba(56, 189, 248, 0.01)" },
            ]),
          },
        },
        {
          name: `Actual Local El-Sagha ${km.label} (EGP)`,
          type: "line",
          data: localSeries,
          smooth: 0.15,
          showSymbol: rows.length <= 45,
          symbolSize: 5,
          lineStyle: { width: 3, color: goldColor },
          itemStyle: { color: goldColor },
        },
      ];
      if (state.showSma) {
        series.push(
          { name: "SMA 30", type: "line", data: sma30Egp, showSymbol: false, lineStyle: { width: 1.4, type: "dashed", color: "#a78bfa" } },
          { name: "SMA 90", type: "line", data: sma90Egp, showSymbol: false, lineStyle: { width: 1.4, type: "dotted", color: "#fb7185" } }
        );
      }
    } else if (state.chartMode === "dual") {
      document.getElementById("hero-chart-note").textContent =
        `Dual-Axis Overlay: Global Spot Gold (Left: USD/oz) vs. Egypt ${km.label} Fair-Value & Local El-Sagha (Right: EGP)`;
      yAxis = [
        { type: "value", name: "USD/oz", nameTextStyle: { color: blueColor }, scale: true, axisLabel: { color: blueColor, formatter: (v) => `$${fmtInt(v)}` }, splitLine: { lineStyle: { color: gridColor, type: "dashed" } } },
        { type: "value", name: km.unit, nameTextStyle: { color: goldColor }, scale: true, axisLabel: { color: goldColor, formatter: (v) => fmtInt(v) }, splitLine: { show: false } },
      ];
      series = [
        { name: "Global Spot (USD/oz)", type: "line", yAxisIndex: 0, data: usdOzSeries, showSymbol: false, lineStyle: { width: 2.2, color: blueColor } },
        { name: `Egypt Fair ${km.label} (EGP)`, type: "line", yAxisIndex: 1, data: fairSeries, showSymbol: false, lineStyle: { width: 2.2, color: goldColor } },
        { name: `Local El-Sagha ${km.label} (EGP)`, type: "line", yAxisIndex: 1, data: localSeries, showSymbol: false, lineStyle: { width: 2.8, color: greenColor } },
      ];
    } else if (state.chartMode === "usd") {
      document.getElementById("hero-chart-note").textContent =
        "Global Gold Spot (XAU/USD per Troy Ounce) — 365-Day Trend & Moving Averages";
      yAxis = [{ type: "value", scale: true, axisLabel: { color: textSoft, formatter: (v) => `$${fmtInt(v)}` }, splitLine: { lineStyle: { color: gridColor, type: "dashed" } } }];
      series = [
        {
          name: "Global Gold (USD/oz)",
          type: "line",
          data: usdOzSeries,
          smooth: 0.15,
          showSymbol: false,
          lineStyle: { width: 2.5, color: goldColor },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(226, 180, 90, 0.28)" },
              { offset: 1, color: "rgba(226, 180, 90, 0.01)" },
            ]),
          },
        },
      ];
      if (state.showSma) {
        series.push(
          { name: "SMA 30", type: "line", data: sma30Usd, showSymbol: false, lineStyle: { width: 1.4, type: "dashed", color: blueColor } },
          { name: "SMA 90", type: "line", data: sma90Usd, showSymbol: false, lineStyle: { width: 1.4, type: "dotted", color: "#fb7185" } }
        );
      }
    } else {
      document.getElementById("hero-chart-note").textContent =
        "Global Gold Daily OHLC Candlesticks (PAXG/USDT — 1:1 LBMA Physical Gold) + SMA Overlays";
      const ohlcData = rows.map((r) => {
        const c = r.ohlc_usd_oz;
        return c ? [c.open, c.close, c.low, c.high] : [r.xau_usd_oz, r.xau_usd_oz, r.xau_usd_oz, r.xau_usd_oz];
      });
      yAxis = [{ type: "value", scale: true, axisLabel: { color: textSoft, formatter: (v) => `$${fmtInt(v)}` }, splitLine: { lineStyle: { color: gridColor, type: "dashed" } } }];
      series = [
        {
          name: "Gold OHLC (USD/oz)",
          type: "candlestick",
          data: ohlcData,
          itemStyle: { color: greenColor, color0: redColor, borderColor: greenColor, borderColor0: redColor },
        },
      ];
      if (state.showSma) {
        series.push({ name: "SMA 30", type: "line", data: sma30Usd, showSymbol: false, lineStyle: { width: 1.5, color: goldColor } });
      }
    }

    ch.setOption(
      {
        backgroundColor: "transparent",
        animationDuration: 350,
        tooltip: {
          trigger: "axis",
          backgroundColor: bgSurface,
          borderColor: gridColor,
          textStyle: { color: cssVar("--text"), fontFamily: "JetBrains Mono, monospace", fontSize: 12 },
        },
        legend: { type: "scroll", top: 0, textStyle: { color: textSoft, fontSize: 11 }, pageTextStyle: { color: textSoft } },
        grid: { left: 56, right: state.chartMode === "dual" ? 60 : 18, top: 44, bottom: 54 },
        xAxis: { type: "category", data: dates, axisLine: { lineStyle: { color: gridColor } }, axisLabel: { color: textSoft, fontSize: 11 } },
        yAxis,
        dataZoom: [
          { type: "inside" },
          { type: "slider", height: 20, bottom: 8, borderColor: gridColor, fillerColor: "rgba(226,180,90,0.16)", textStyle: { color: textSoft } },
        ],
        series,
      },
      true
    );
  }

  function renderFxChart() {
    const ch = ensureChart("chart-fx");
    const rows = state.data.analytics.series;
    const dates = rows.map((r) => r.date);
    const officialFx = rows.map((r) => r.official_usd_egp);
    const saghaFx = rows.map((r) => r.implied_sagha_usd);
    const premPct = rows.map((r) => r.local_premium_pct);

    const textSoft = cssVar("--text-soft");
    const gridColor = cssVar("--border");
    const goldColor = cssVar("--gold");
    const blueColor = cssVar("--blue");

    ch.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          backgroundColor: cssVar("--surface"),
          borderColor: gridColor,
          textStyle: { color: cssVar("--text"), fontFamily: "JetBrains Mono, monospace", fontSize: 11.5 },
        },
        legend: { type: "scroll", top: 0, textStyle: { color: textSoft, fontSize: 11 }, pageTextStyle: { color: textSoft } },
        grid: { left: 46, right: 46, top: 44, bottom: 28 },
        xAxis: { type: "category", data: dates, axisLabel: { color: textSoft, fontSize: 10.5 }, axisLine: { lineStyle: { color: gridColor } } },
        yAxis: [
          { type: "value", name: "EGP/$", nameTextStyle: { color: textSoft, fontSize: 10 }, scale: true, axisLabel: { color: textSoft, fontSize: 10.5 }, splitLine: { lineStyle: { color: gridColor, type: "dashed" } } },
          { type: "value", name: "Prem %", nameTextStyle: { color: textSoft, fontSize: 10 }, axisLabel: { color: textSoft, fontSize: 10.5, formatter: "{value}%" }, splitLine: { show: false } },
        ],
        series: [
          { name: "Official USD/EGP", type: "line", yAxisIndex: 0, data: officialFx, showSymbol: false, lineStyle: { width: 2.2, color: blueColor } },
          { name: "Implied Sagha USD", type: "line", yAxisIndex: 0, data: saghaFx, showSymbol: false, lineStyle: { width: 2.6, color: goldColor } },
          { name: "Local Premium %", type: "bar", yAxisIndex: 1, data: premPct, itemStyle: { color: "rgba(245, 158, 11, 0.35)", borderRadius: [2, 2, 0, 0] } },
        ],
      },
      true
    );
  }

  function renderAttributionChart() {
    const ch = ensureChart("chart-attribution");
    const attr = state.data.analytics.return_attribution || [];
    const textSoft = cssVar("--text-soft");
    const gridColor = cssVar("--border");

    ch.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: cssVar("--surface"),
          borderColor: gridColor,
          textStyle: { color: cssVar("--text"), fontFamily: "JetBrains Mono, monospace", fontSize: 11.5 },
          valueFormatter: (v) => fmtPct(v),
        },
        legend: { type: "scroll", top: 0, textStyle: { color: textSoft, fontSize: 11 }, pageTextStyle: { color: textSoft } },
        grid: { left: 46, right: 16, top: 44, bottom: 28 },
        xAxis: { type: "category", data: attr.map((x) => x.period), axisLabel: { color: textSoft, fontWeight: 700 }, axisLine: { lineStyle: { color: gridColor } } },
        yAxis: { type: "value", axisLabel: { color: textSoft, formatter: "{value}%" }, splitLine: { lineStyle: { color: gridColor, type: "dashed" } } },
        series: [
          { name: "Global Gold (USD)", type: "bar", data: attr.map((x) => x.gold_usd_impact_pct), itemStyle: { color: cssVar("--blue"), borderRadius: [4, 4, 0, 0] } },
          { name: "USD/EGP FX Impact", type: "bar", data: attr.map((x) => x.fx_usdegp_impact_pct), itemStyle: { color: "#a78bfa", borderRadius: [4, 4, 0, 0] } },
          { name: "Total EGP Return", type: "bar", data: attr.map((x) => x.total_egp_return_pct), itemStyle: { color: cssVar("--gold"), borderRadius: [4, 4, 0, 0] } },
        ],
      },
      true
    );
  }

  function renderStoresSpreadChart() {
    const ch = ensureChart("chart-stores");
    const live = (state.data.stores || []).filter((s) => s.status === "live" && s.k24_ask);
    const names = live.map((s) => s.name.replace(" (Retail Bars)", " *").replace(" (El-Sagha)", ""));
    const asks = live.map((s) => s.k24_ask);
    const bids = live.map((s) => s.k24_bid || s.k24_ask);

    const minVal = Math.floor((Math.min(...bids, ...asks) - 40) / 10) * 10;
    const maxVal = Math.ceil((Math.max(...asks) + 30) / 10) * 10;
    const textSoft = cssVar("--text-soft");
    const gridColor = cssVar("--border");

    ch.setOption(
      {
        backgroundColor: "transparent",
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: cssVar("--surface"),
          borderColor: gridColor,
          textStyle: { color: cssVar("--text"), fontFamily: "JetBrains Mono, monospace", fontSize: 11.5 },
        },
        legend: { type: "scroll", top: 0, textStyle: { color: textSoft, fontSize: 11 }, pageTextStyle: { color: textSoft } },
        grid: { left: 138, right: 20, top: 34, bottom: 24 },
        xAxis: { type: "value", min: minVal, max: maxVal, axisLabel: { color: textSoft, fontSize: 10 }, splitLine: { lineStyle: { color: gridColor, type: "dashed" } } },
        yAxis: { type: "category", data: names, axisLabel: { color: textSoft, fontSize: 10.5 }, axisLine: { lineStyle: { color: gridColor } } },
        series: [
          { name: "24K Ask (Buy)", type: "bar", data: asks, barGap: "10%", itemStyle: { color: cssVar("--gold"), borderRadius: [0, 3, 3, 0] } },
          { name: "24K Bid (Sell)", type: "bar", data: live.map((s) => s.k24_bid), itemStyle: { color: cssVar("--blue"), borderRadius: [0, 3, 3, 0] } },
        ],
      },
      true
    );
  }

  function renderStoresTable() {
    const { stores, consensus: c } = state.data;
    const hl = [];
    if (c.best_buy_store) hl.push(`<span class="hl-chip">Lowest 24K Ask: <strong>${c.best_buy_store.name} (${fmt(c.best_buy_store.k24_ask, 0)})</strong></span>`);
    if (c.best_sell_store) hl.push(`<span class="hl-chip">Highest 24K Bid: <strong>${c.best_sell_store.name} (${fmt(c.best_sell_store.k24_bid, 0)})</strong></span>`);
    if (c.tightest_spread_store) hl.push(`<span class="hl-chip">Tightest Spread: <strong>${c.tightest_spread_store.name} (${fmt(c.tightest_spread_store.spread_egp, 0)} EGP)</strong></span>`);
    document.getElementById("store-highlights").innerHTML = hl.join("");

    const tbody = document.getElementById("stores-tbody");
    tbody.innerHTML = stores
      .map((s) => {
        if (s.status !== "live") {
          return `<tr>
            <td><a class="store-link" href="${s.url}" target="_blank" rel="noopener">${s.name}</a><span class="store-meta">${s.category}</span></td>
            <td colspan="7" class="text-muted">Unavailable (${s.status})</td>
          </tr>`;
        }
        const badges = [
          s.is_lowest_ask ? `<span class="tag-inline tag-best">Lowest Ask</span>` : "",
          s.is_highest_bid ? `<span class="tag-inline tag-gold">Best Sell</span>` : "",
          s.is_tightest_spread ? `<span class="tag-inline tag-best">Tightest</span>` : "",
        ].join("");
        const spreadTxt = s.spread_24k_egp !== null ? `${fmt(s.spread_24k_egp, 0)} (${fmt(s.spread_24k_pct, 2)}%)` : "—";
        const vsMed = s.vs_consensus_egp !== null ? `${s.vs_consensus_egp >= 0 ? "+" : ""}${fmt(s.vs_consensus_egp, 1)}` : "—";
        const vsCls = s.vs_consensus_egp < 0 ? "text-green" : s.vs_consensus_egp > 25 ? "text-red" : "";
        return `<tr>
          <td>
            <a class="store-link" href="${s.url}" target="_blank" rel="noopener">${s.name}</a>${badges}
            <span class="store-meta">${s.category}${s.note ? " • " + s.note : ""}</span>
          </td>
          <td class="num mono"><strong>${fmt(s.k24_ask, 2)}</strong></td>
          <td class="num mono">${fmt(s.k24_bid, 2)}</td>
          <td class="num mono text-gold">$${fmt(s.k24_ask_usd_g, 2)}</td>
          <td class="num mono">${fmt(s.k21_ask, 2)}</td>
          <td class="num mono">${fmt(s.k18_ask, 2)}</td>
          <td class="num mono">${spreadTxt}</td>
          <td class="num mono ${vsCls}">${vsMed}</td>
        </tr>`;
      })
      .join("");
  }

  function renderProductsTable() {
    const all = state.data.products || [];
    const filtered = all.filter((p) => {
      if (state.productFilter === "popular") return p.type === "bar" && p.weight_g >= 1 && p.weight_g <= 10;
      if (state.productFilter === "heavy") return p.type === "bar" && p.weight_g > 10;
      if (state.productFilter === "coin") return p.type === "coin";
      return true;
    });

    // Find lowest checkout price per canonical label so the cheapest dealer stands out
    const bestByLabel = {};
    filtered.forEach((p) => {
      if (!bestByLabel[p.label] || p.price_egp < bestByLabel[p.label]) {
        bestByLabel[p.label] = p.price_egp;
      }
    });

    const tbody = document.getElementById("products-tbody");
    tbody.innerHTML = filtered
      .map((p) => {
        const isBest = Math.abs(p.price_egp - bestByLabel[p.label]) < 0.01 &&
          filtered.filter((x) => x.label === p.label).length > 1;
        const fee = p.implied_workmanship_egp_g;
        const feeCls = fee <= 80 ? "text-green" : fee >= 140 ? "text-red" : "text-gold";
        return `<tr>
          <td><strong>${p.label}</strong> <span class="text-muted">(${p.karat}K)</span>${isBest ? '<span class="tag-inline tag-best">Lowest</span>' : ""}</td>
          <td><a class="store-link" href="${p.url}" target="_blank" rel="noopener">${p.store}</a> <span class="text-muted">(${p.brand})</span></td>
          <td class="num mono">${p.weight_g}g</td>
          <td class="num mono"><strong>${fmt(p.price_egp, 2)}</strong></td>
          <td class="num mono text-muted">$${fmt(p.price_usd, 2)}</td>
          <td class="num mono">${fmt(p.price_per_g_egp, 2)}</td>
          <td class="num mono ${feeCls}">${fee >= 0 ? "+" : ""}${fmt(fee, 2)} (${fmt(p.implied_workmanship_pct, 2)}%)</td>
        </tr>`;
      })
      .join("");
  }

  function renderCalculator() {
    const { consensus: c, global_live: g } = state.data;
    const feeInput = Math.max(0, parseFloat(document.getElementById("calc-fee").value) || 0);
    const cashback = Math.max(0, parseFloat(document.getElementById("calc-cashback").value) || 0);
    const addVat = document.getElementById("calc-vat").value === "yes";
    const totalFeePerG = addVat ? feeInput * 1.14 : feeInput;

    const resultsEl = document.getElementById("calc-results");

    if (state.calcMode === "weight") {
      const [wStr, kStr] = document.getElementById("calc-weight").value.split("|");
      const weight = parseFloat(wStr);
      const karat = parseInt(kStr, 10);
      const rawAsk = karat === 24 ? c.k24_ask : c.k21_ask;
      const rawBid = karat === 24 ? c.k24_bid : c.k21_bid;

      const goldCost = weight * rawAsk;
      const totalFee = weight * totalFeePerG;
      const totalCheckout = goldCost + totalFee;
      const effectivePerG = totalCheckout / weight;

      // Break-even: price at which selling back gives you totalCheckout back
      // Sealed: you receive (future_bid + cashback) * weight => future_bid = effectivePerG - cashback
      const beSealed = effectivePerG - cashback;
      const beOpened = effectivePerG;
      const pctSealed = ((beSealed - rawBid) / rawBid) * 100;
      const pctOpened = ((beOpened - rawBid) / rawBid) * 100;

      resultsEl.innerHTML = `
        <div class="calc-stat highlight">
          <div class="lbl">Estimated Checkout Total</div>
          <div class="val mono">${fmt(totalCheckout, 0)} EGP</div>
          <div class="hint mono">≈ $${fmt(totalCheckout / g.official_usd_egp, 2)} • Gold ${fmt(goldCost, 0)} + Fee ${fmt(totalFee, 0)}</div>
        </div>
        <div class="calc-stat">
          <div class="lbl">Effective Cost / Gram</div>
          <div class="val mono">${fmt(effectivePerG, 2)} EGP</div>
          <div class="hint mono">Raw ${karat}K ${fmt(rawAsk, 0)} + ${fmt(totalFeePerG, 1)} fee/g</div>
        </div>
        <div class="calc-stat">
          <div class="lbl">Break-Even (Sealed + Cashback)</div>
          <div class="val mono text-green">${fmt(beSealed, 0)} EGP/g</div>
          <div class="hint mono">Needs ${fmtPct(pctSealed)} rise in Bid (${fmt(rawBid, 0)})</div>
        </div>
        <div class="calc-stat">
          <div class="lbl">Break-Even (Opened / Scrap)</div>
          <div class="val mono text-gold">${fmt(beOpened, 0)} EGP/g</div>
          <div class="hint mono">Needs ${fmtPct(pctOpened)} rise (cashback lost)</div>
        </div>
      `;
    } else {
      const budget = Math.max(1000, parseFloat(document.getElementById("calc-budget").value) || 0);
      const rawAsk24 = c.k24_ask;
      const unitCost = rawAsk24 + totalFeePerG;
      const maxGrams = budget / unitCost;

      // Greedy optimal standard Egyptian 24K bar combination
      const barSizes = [100, 50, 31.1, 20, 10, 5, 2.5, 1, 0.5, 0.25];
      let rem = budget;
      const picked = [];
      let totalGrams = 0;
      for (const sz of barSizes) {
        const barCost = sz * unitCost;
        const count = Math.floor(rem / barCost);
        if (count > 0) {
          picked.push(`${count}× ${sz}g`);
          rem -= count * barCost;
          totalGrams += count * sz;
        }
      }
      const spent = budget - rem;

      resultsEl.innerHTML = `
        <div class="calc-stat highlight">
          <div class="lbl">Suggested 24K Bar Mix</div>
          <div class="val mono" style="font-size:15px;">${picked.length ? picked.join(" + ") : "Below 0.25g bar"}</div>
          <div class="hint mono">Total weight: ${fmt(totalGrams, 2)}g pure 24K gold</div>
        </div>
        <div class="calc-stat">
          <div class="lbl">Estimated Spend &amp; Change</div>
          <div class="val mono">${fmt(spent, 0)} EGP</div>
          <div class="hint mono">Leftover cash: ${fmt(rem, 0)} EGP</div>
        </div>
        <div class="calc-stat">
          <div class="lbl">Max Theoretical 24K Grams</div>
          <div class="val mono">${fmt(maxGrams, 2)} g</div>
          <div class="hint mono">At ${fmt(unitCost, 2)} EGP/g incl. fee</div>
        </div>
        <div class="calc-stat">
          <div class="lbl">USD Value of Budget</div>
          <div class="val mono">$${fmt(budget / g.official_usd_egp, 2)}</div>
          <div class="hint mono">At Official ${fmt(g.official_usd_egp, 2)} EGP/$</div>
        </div>
      `;
    }
  }

  function renderMonthlyTable() {
    const rows = [...(state.data.analytics.monthly_summary || [])].reverse();
    const tbody = document.getElementById("monthly-tbody");
    tbody.innerHTML = rows
      .map((m) => {
        const uCls = m.usd_mom_pct > 0 ? "text-green" : m.usd_mom_pct < 0 ? "text-red" : "";
        const eCls = m.egp_mom_pct > 0 ? "text-green" : m.egp_mom_pct < 0 ? "text-red" : "";
        const locTxt = m.local_24k_close !== null ? `${fmtInt(m.local_24k_close)} <span class="text-muted">(${m.local_days_recorded}d)</span>` : `<span class="text-muted">—</span>`;
        return `<tr>
          <td class="mono"><strong>${m.month}</strong></td>
          <td class="num mono">$${fmt(m.usd_oz_close, 1)}</td>
          <td class="num mono ${uCls}">${fmtPct(m.usd_mom_pct)}</td>
          <td class="num mono">${fmt(m.fx_avg, 2)}</td>
          <td class="num mono">${fmtInt(m.fair_egp_24k_close)}</td>
          <td class="num mono ${eCls}">${fmtPct(m.egp_mom_pct)}</td>
          <td class="num mono text-gold">${locTxt}</td>
        </tr>`;
      })
      .join("");
  }

  document.addEventListener("DOMContentLoaded", init);
})();
