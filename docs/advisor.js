/* My Money & Smart Advisor — Live Market Advice + 100% Private Local Portfolio Manager */
(function () {
  "use strict";

  const STORAGE_HOLDINGS = "egt_private_holdings_v1";
  const STORAGE_SETTINGS = "egt_private_settings_v1";

  const DEFAULT_SETTINGS = {
    monthlyExpenses: 10000,
    runwayMonths: 6,
    monthlySurplus: 25000,
    monthlyCoreDca: 5000,
    goalName: "Primary Goal",
    goalTarget: 500000,
  };

  const ASSET_META = {
    gold_24k:    { label: "24K Gold Bar",      group: "Gold",          color: "#e2b45a", qtyUnit: "g",   priceLabel: "Paid / Gram (EGP)" },
    gold_21k:    { label: "21K Gold / Coin",   group: "Gold",          color: "#f59e0b", qtyUnit: "g",   priceLabel: "Paid / Gram (EGP)" },
    shariah_mmf: { label: "Shariah EGP MMF",   group: "Shariah MMF",   color: "#38bdf8", qtyUnit: "EGP", priceLabel: "Current Value (EGP)" },
    egp_cash:    { label: "EGP Cash / Bank",   group: "EGP Cash",      color: "#64748b", qtyUnit: "EGP", priceLabel: "Current Value (EGP)" },
    usd:         { label: "USD Cash / Wakala", group: "USD",           color: "#10b981", qtyUnit: "USD", priceLabel: "FX Rate Paid (EGP/$)" },
    egx33:       { label: "EGX33 Shariah",     group: "Shariah Stocks",color: "#a78bfa", qtyUnit: "EGP", priceLabel: "Current Value (EGP)" },
    global_etf:  { label: "Global Shariah ETF",group: "Global ETFs",   color: "#f472b6", qtyUnit: "USD", priceLabel: "FX Rate Paid (EGP/$)" },
  };

  const BUCKET_LABELS = {
    runway: "Runway",
    marriage: "Primary Goal",
    core: "Plan B Core",
    certs: "Certs",
    general: "General",
  };

  const state = {
    market: null,
    holdings: loadJSON(STORAGE_HOLDINGS, []),
    settings: Object.assign({}, DEFAULT_SETTINGS, loadJSON(STORAGE_SETTINGS, {})),
    bucketFilter: "all",
    theme: localStorage.getItem("egt_theme") || "dark",
    allocChart: null,
  };

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_HOLDINGS, JSON.stringify(state.holdings));
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(state.settings));
  }

  const fmt = (n, d = 2) =>
    n === null || n === undefined || Number.isNaN(Number(n))
      ? "—"
      : Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtInt = (n) => fmt(n, 0);
  const fmtPct = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? "—" : `${n > 0 ? "+" : ""}${Number(n).toFixed(2)}%`);

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("egt_theme", theme);
    const icon = document.getElementById("theme-icon");
    if (icon) icon.textContent = theme === "dark" ? "☀" : "☾";
    if (state.market) renderAllocationChart();
  }

  async function init() {
    applyTheme(state.theme);
    syncSettingsInputs();
    document.getElementById("entry-date").value = new Date().toISOString().slice(0, 10);
    bindEvents();
    updateFormFields();

    try {
      const resp = await fetch(`data/dashboard.json?v=${Date.now()}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.market = await resp.json();
      renderAll();
    } catch (err) {
      const box = document.getElementById("adv-error");
      box.textContent = `Could not load live market prices (${err.message}). Your private portfolio still works offline.`;
      box.classList.remove("hidden");
      renderPortfolio();
    }
  }

  function syncSettingsInputs() {
    const s = state.settings;
    document.getElementById("cfg-surplus").value = s.monthlySurplus;
    document.getElementById("cfg-expenses").value = s.monthlyExpenses;
    document.getElementById("cfg-runway-target").value = s.runwayMonths;
    document.getElementById("cfg-goal-name").value = s.goalName;
    document.getElementById("cfg-goal-target").value = s.goalTarget;
    document.getElementById("cfg-core-monthly").value = s.monthlyCoreDca;
  }

  function bindEvents() {
    document.getElementById("theme-toggle").addEventListener("click", () => {
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });

    document.getElementById("btn-settings").addEventListener("click", () => {
      document.getElementById("settings-panel").classList.toggle("hidden");
    });

    document.getElementById("btn-save-settings").addEventListener("click", () => {
      state.settings.monthlyExpenses = Math.max(500, parseFloat(document.getElementById("cfg-expenses").value) || 10000);
      state.settings.runwayMonths = Math.max(1, parseInt(document.getElementById("cfg-runway-target").value, 10) || 6);
      state.settings.goalName = (document.getElementById("cfg-goal-name").value || "Primary Goal").trim();
      state.settings.goalTarget = Math.max(0, parseFloat(document.getElementById("cfg-goal-target").value) || 0);
      state.settings.monthlyCoreDca = Math.max(0, parseFloat(document.getElementById("cfg-core-monthly").value) || 0);
      saveState();
      document.getElementById("settings-panel").classList.add("hidden");
      renderAll();
    });

    document.getElementById("cfg-surplus").addEventListener("input", (e) => {
      state.settings.monthlySurplus = Math.max(0, parseFloat(e.target.value) || 0);
      saveState();
      if (state.market) renderPaydayHelper();
    });

    document.getElementById("entry-type").addEventListener("change", () => {
      updateFormFields();
      updateEntryPreview();
    });

    document.querySelectorAll("#gold-chips .chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qty = parseFloat(btn.dataset.qty);
        document.getElementById("entry-qty").value = qty;
        if (qty === 8) {
          document.getElementById("entry-type").value = "gold_21k";
          updateFormFields();
        }
        fillLivePrice();
        updateEntryPreview();
      });
    });

    document.getElementById("btn-fill-live").addEventListener("click", () => {
      fillLivePrice();
      updateEntryPreview();
    });

    ["entry-qty", "entry-unit-price", "entry-current-val"].forEach((id) => {
      document.getElementById(id).addEventListener("input", updateEntryPreview);
    });

    document.getElementById("holding-form").addEventListener("submit", handleSaveEntry);
    document.getElementById("btn-cancel-edit").addEventListener("click", resetForm);

    document.querySelectorAll("#ledger-filter .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#ledger-filter .seg-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.bucketFilter = btn.dataset.bfilter;
        renderLedger();
      });
    });

    // Export / Import JSON Backup
    document.getElementById("btn-export").addEventListener("click", () => {
      const payload = {
        exported_at: new Date().toISOString(),
        settings: state.settings,
        holdings: state.holdings,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `my-money-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

    document.getElementById("import-file").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (Array.isArray(parsed.holdings)) state.holdings = parsed.holdings;
          if (parsed.settings && typeof parsed.settings === "object") {
            state.settings = Object.assign({}, DEFAULT_SETTINGS, parsed.settings);
          }
          saveState();
          syncSettingsInputs();
          renderAll();
        } catch {
          alert("Invalid backup JSON file.");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    window.addEventListener("resize", () => {
      if (state.allocChart) state.allocChart.resize();
    });
  }

  function updateFormFields() {
    const type = document.getElementById("entry-type").value;
    const isGold = type === "gold_24k" || type === "gold_21k";
    const isUsd = type === "usd" || type === "global_etf";
    const isEgpCash = type === "egp_cash";
    const isEgpTracked = type === "shariah_mmf" || type === "egx33";

    document.getElementById("gold-chips").classList.toggle("hidden", !isGold);

    const lblQty = document.getElementById("lbl-qty");
    const unitField = document.getElementById("field-unit-price");
    const unitInput = document.getElementById("entry-unit-price");
    const unitLblSpan = document.querySelector("#lbl-unit-price span");
    const curField = document.getElementById("field-current-val");
    const curLbl = document.getElementById("lbl-current-val");

    if (isGold) {
      lblQty.textContent = "Weight (Grams)";
      unitField.classList.remove("hidden");
      unitInput.required = true;
      unitLblSpan.textContent = type === "gold_24k" ? "Price Paid / Gram 24K (EGP)" : "Price Paid / Gram 21K (EGP)";
      curField.classList.add("hidden");
    } else if (isUsd) {
      lblQty.textContent = type === "usd" ? "Amount ($ USD)" : "Cost Basis ($ USD)";
      unitField.classList.remove("hidden");
      unitInput.required = true;
      unitLblSpan.textContent = "USD/EGP Rate When Bought";
      curField.classList.toggle("hidden", type === "usd");
      curLbl.textContent = "Current Value ($ USD, optional)";
    } else if (isEgpTracked) {
      lblQty.textContent = "Amount Invested (EGP)";
      unitField.classList.add("hidden");
      unitInput.required = false;
      curField.classList.remove("hidden");
      curLbl.textContent = "Current Market Value (EGP, optional)";
    } else if (isEgpCash) {
      lblQty.textContent = "Cash / Bank Amount (EGP)";
      unitField.classList.add("hidden");
      unitInput.required = false;
      curField.classList.add("hidden");
    }
  }

  function fillLivePrice() {
    if (!state.market) return;
    const type = document.getElementById("entry-type").value;
    const c = state.market.consensus;
    const g = state.market.global_live;
    const input = document.getElementById("entry-unit-price");
    if (type === "gold_24k" && c.k24_ask) input.value = c.k24_ask;
    else if (type === "gold_21k" && c.k21_ask) input.value = c.k21_ask;
    else if ((type === "usd" || type === "global_etf") && g.official_usd_egp) input.value = g.official_usd_egp.toFixed(2);
  }

  function updateEntryPreview() {
    const type = document.getElementById("entry-type").value;
    const qty = parseFloat(document.getElementById("entry-qty").value) || 0;
    const unit = parseFloat(document.getElementById("entry-unit-price").value) || 0;
    const el = document.getElementById("entry-preview");

    if (!qty) {
      el.textContent = "Total Paid: —";
      return;
    }
    if (type === "gold_24k" || type === "gold_21k" || type === "usd" || type === "global_etf") {
      el.textContent = unit ? `Total Paid: ${fmtInt(qty * unit)} EGP` : "Enter price/rate paid (or click Use Live)";
    } else {
      el.textContent = `Total Logged: ${fmtInt(qty)} EGP`;
    }
  }

  function handleSaveEntry(e) {
    e.preventDefault();
    const editId = document.getElementById("entry-id").value;
    const type = document.getElementById("entry-type").value;
    const bucket = document.getElementById("entry-bucket").value;
    const qty = parseFloat(document.getElementById("entry-qty").value);
    const unitPrice = parseFloat(document.getElementById("entry-unit-price").value) || 1;
    const curValRaw = document.getElementById("entry-current-val").value;
    const currentValue = curValRaw !== "" ? parseFloat(curValRaw) : null;
    const date = document.getElementById("entry-date").value || new Date().toISOString().slice(0, 10);
    const note = (document.getElementById("entry-note").value || "").trim();

    if (!qty || qty <= 0) return;

    const record = {
      id: editId || `h_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      bucket,
      qty,
      unitPrice: (type === "egp_cash" || type === "shariah_mmf" || type === "egx33") ? 1 : unitPrice,
      currentValue,
      date,
      note,
    };

    if (editId) {
      const idx = state.holdings.findIndex((x) => x.id === editId);
      if (idx !== -1) state.holdings[idx] = record;
    } else {
      state.holdings.unshift(record);
    }

    saveState();
    resetForm();
    renderPortfolio();
  }

  function resetForm() {
    document.getElementById("holding-form").reset();
    document.getElementById("entry-id").value = "";
    document.getElementById("entry-date").value = new Date().toISOString().slice(0, 10);
    document.getElementById("form-title").textContent = "Log Money / Purchase";
    document.getElementById("btn-submit").textContent = "+ Add Entry";
    document.getElementById("btn-cancel-edit").classList.add("hidden");
    updateFormFields();
    updateEntryPreview();
  }

  function startEdit(id) {
    const item = state.holdings.find((x) => x.id === id);
    if (!item) return;
    document.getElementById("entry-id").value = item.id;
    document.getElementById("entry-type").value = item.type;
    updateFormFields();
    document.getElementById("entry-bucket").value = item.bucket;
    document.getElementById("entry-qty").value = item.qty;
    document.getElementById("entry-unit-price").value = item.unitPrice;
    document.getElementById("entry-current-val").value = item.currentValue !== null ? item.currentValue : "";
    document.getElementById("entry-date").value = item.date;
    document.getElementById("entry-note").value = item.note || "";
    document.getElementById("form-title").textContent = "Edit Entry";
    document.getElementById("btn-submit").textContent = "Save Changes";
    document.getElementById("btn-cancel-edit").classList.remove("hidden");
    updateEntryPreview();
    document.getElementById("holding-form").scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function deleteEntry(id) {
    if (!confirm("Delete this entry from your local portfolio?")) return;
    state.holdings = state.holdings.filter((x) => x.id !== id);
    saveState();
    renderPortfolio();
  }

  function renderAll() {
    if (state.market) {
      const { meta, consensus } = state.market;
      document.getElementById("adv-sync-status").innerHTML = `
        <span class="pulse-dot"></span>
        <span>Live prices synced ${meta.generated_at_cairo} • ${consensus.live_store_count}/${consensus.total_store_count} dealers</span>
      `;
      renderAdvice();
      renderPaydayHelper();
    }
    renderPortfolio();
  }

  /* ================= 1. LIVE SMART ADVICE ENGINE ================= */
  function renderAdvice() {
    const { global_live: g, consensus: c, analytics: a, products } = state.market;
    const prem = c.local_premium_pct;
    const pc = a.period_changes || {};
    const tUsd = a.technicals_usd || {};
    const tEgp = a.technicals_egp || {};

    const card = document.getElementById("verdict-card");
    const pill = document.getElementById("verdict-pill");
    const head = document.getElementById("verdict-headline");
    const sum = document.getElementById("verdict-summary");

    card.classList.remove("verdict-green", "verdict-amber", "verdict-red");
    if (prem < 2.0) {
      card.classList.add("verdict-green");
      pill.textContent = "GREEN • GOOD GOLD ENTRY";
      pill.className = "verdict-pill vp-green";
      head.textContent = "Good Window to Buy Physical 24K Gold Bars";
      sum.textContent = `Egypt's local gold premium is only ${fmtPct(prem)} (${fmt(c.local_premium_egp_24k, 0)} EGP/g) above global fair parity — an attractive, low-markup time to execute your scheduled 5g/10g bar buy.`;
    } else if (prem <= 4.0) {
      card.classList.add("verdict-amber");
      pill.textContent = "AMBER • NORMAL DCA SPLIT";
      pill.className = "verdict-pill vp-amber";
      head.textContent = "Split Normally: ~55% Gold Bars + ~45% Shariah EGP MMF";
      sum.textContent = `Local gold sits at a normal ${fmtPct(prem)} premium over global spot (Sagha USD ${fmt(c.implied_sagha_usd, 2)} vs Official ${fmt(g.official_usd_egp, 2)}). Stick to regular monthly DCA without rushing lump sums.`;
    } else {
      card.classList.add("verdict-red");
      pill.textContent = "RED • LOCAL GOLD HEATED";
      pill.className = "verdict-pill vp-red";
      head.textContent = "Hold Off on Lump-Sum Gold — Park in Shariah EGP MMF";
      sum.textContent = `Egypt's local 24K gold is trading ${fmtPct(prem)} (+${fmtInt(c.local_premium_egp_24k)} EGP/g) above global fair value (Sagha USD ${fmt(c.implied_sagha_usd, 2)} vs Official ${fmt(g.official_usd_egp, 2)}). Park this month's gold slice in a daily Shariah EGP MMF and wait for the local premium to cool below 2.5%.`;
    }

    document.getElementById("verdict-rates").textContent =
      `24K ${fmtInt(c.k24_ask)} EGP/g • Global $${fmtInt(g.xau_usd_oz)}/oz • USD ${fmt(g.official_usd_egp, 2)}`;

    // Find cheapest live 5g and 10g 24K bars
    const bars5 = (products || []).filter((p) => p.type === "bar" && p.weight_g === 5);
    const bars10 = (products || []).filter((p) => p.type === "bar" && p.weight_g === 10);
    const best5 = bars5.length ? bars5.reduce((m, x) => (x.price_egp < m.price_egp ? x : m)) : null;
    const best10 = bars10.length ? bars10.reduce((m, x) => (x.price_egp < m.price_egp ? x : m)) : null;

    // 4 crisp decision cards
    const fx1y = pc["1Y"]?.official_fx_pct;
    const usd1y = pc["1Y"]?.global_usd_pct;
    const rsi = tUsd.rsi_14;
    const rsiNote = rsi < 35 ? "Oversold globally (strong value)" : rsi > 68 ? "Overbought globally (expect pullback)" : "Neutral momentum";

    document.getElementById("signal-grid").innerHTML = `
      <div class="sig-card">
        <div class="sig-head"><span>1. Local Gold Markup</span><strong class="${prem > 4 ? "text-red" : prem < 2 ? "text-green" : "text-gold"}">${fmtPct(prem)}</strong></div>
        <p>Implied Sagha Dollar is <strong>${fmt(c.implied_sagha_usd, 2)} EGP</strong> vs. Official <strong>${fmt(g.official_usd_egp, 2)} EGP</strong> (${c.sagha_vs_official_egp >= 0 ? "+" : ""}${fmt(c.sagha_vs_official_egp, 2)} EGP/$). ${prem > 4 ? "Avoid overpaying; wait for <2.5%." : "Reasonable markup to buy."}</p>
      </div>

      <div class="sig-card">
        <div class="sig-head"><span>2. USD/EGP &amp; Global Trend</span><strong class="mono">${fmtPct(fx1y)} FX (1Y)</strong></div>
        <p>Global gold is <strong>${fmt(tUsd.drawdown_from_high_pct, 1)}%</strong> off its 52W high ($${fmtInt(tUsd.high_52w)}) with 1Y USD return ${fmtPct(usd1y)} &amp; RSI ${fmt(rsi, 0)} (${rsiNote}). EGP depreciation cushioned local gold.</p>
      </div>

      <div class="sig-card">
        <div class="sig-head"><span>3. Shariah EGP MMF &amp; Stocks</span><strong class="text-green">Always Active</strong></div>
        <p>Use <strong>Shariah EGP MMF</strong> (AZN / MTF / El Naharda) for short-term liquidity &amp; waiting out heated gold weeks. Keep <strong>EGX33 Shariah</strong> on fixed monthly DCA — never try to time stocks.</p>
      </div>

      <div class="sig-card">
        <div class="sig-head"><span>4. Cheapest Bars Today</span><strong class="text-gold">Live Scraped</strong></div>
        <p>
          ${best5 ? `<strong>5g 24K:</strong> <a class="store-link" href="${best5.url}" target="_blank" rel="noopener">${best5.store}</a> — <strong>${fmtInt(best5.price_egp)} EGP</strong> (+${fmt(best5.implied_workmanship_egp_g, 0)}/g)<br>` : ""}
          ${best10 ? `<strong>10g 24K:</strong> <a class="store-link" href="${best10.url}" target="_blank" rel="noopener">${best10.store}</a> — <strong>${fmtInt(best10.price_egp)} EGP</strong> (+${fmt(best10.implied_workmanship_egp_g, 0)}/g)` : "Check Market Terminal for full bar prices."}
        </p>
      </div>
    `;
  }

  function renderPaydayHelper() {
    const prem = state.market.consensus.local_premium_pct;
    const surplus = state.settings.monthlySurplus;
    const core = Math.min(surplus, state.settings.monthlyCoreDca);
    const goalPool = Math.max(0, surplus - core);

    let goldSlice = 0;
    let mmfSlice = 0;
    let goldNote = "";

    if (prem < 2.0) {
      goldSlice = Math.round(goalPool * 0.6);
      mmfSlice = goalPool - goldSlice;
      goldNote = "Green gauge (<2%) — buy 5g/10g bar now!";
    } else if (prem <= 4.0) {
      goldSlice = Math.round(goalPool * 0.55);
      mmfSlice = goalPool - goldSlice;
      goldNote = "Amber gauge (2–4%) — normal 55/45 split.";
    } else {
      goldSlice = 0;
      mmfSlice = goalPool;
      goldNote = "Red gauge (>4%) — park 100% in Shariah MMF until premium drops <2.5%!";
    }

    document.getElementById("payday-steps").innerHTML = `
      <div class="ps-item">
        <span class="ps-lbl">1. Shariah EGP MMF (Goal + Parked Gold)</span>
        <strong class="mono text-gold">${fmtInt(mmfSlice)} EGP</strong>
        <span class="ps-note">${goldNote}</span>
      </div>
      <div class="ps-item">
        <span class="ps-lbl">2. Physical 24K Gold Bars Today</span>
        <strong class="mono">${fmtInt(goldSlice)} EGP</strong>
        <span class="ps-note">${goldSlice > 0 ? `≈ ${fmt(goldSlice / (state.market.consensus.k24_ask + 85), 2)}g incl. bar fee` : "Waiting for cooler local premium"}</span>
      </div>
      <div class="ps-item">
        <span class="ps-lbl">3. EGX33 Shariah Core (Fixed DCA)</span>
        <strong class="mono text-green">${fmtInt(core)} EGP</strong>
        <span class="ps-note">Always invest on payday (CMS / ASO on Thndr)</span>
      </div>
    `;
  }

  /* ================= 2. PRIVATE PORTFOLIO VALUATION ENGINE ================= */
  function valueHolding(h) {
    const c = state.market?.consensus;
    const g = state.market?.global_live;
    const fx = g?.official_usd_egp || 54.25;
    const bid24 = c?.k24_bid || c?.k24_ask || 0;
    const bid21 = c?.k21_bid || c?.k21_ask || 0;

    let costEgp = 0;
    let liveEgp = 0;
    let liveUnitText = "";

    if (h.type === "gold_24k") {
      costEgp = h.qty * h.unitPrice;
      liveEgp = bid24 ? h.qty * bid24 : costEgp;
      liveUnitText = bid24 ? `Bid ${fmtInt(bid24)}/g` : "Offline";
    } else if (h.type === "gold_21k") {
      costEgp = h.qty * h.unitPrice;
      liveEgp = bid21 ? h.qty * bid21 : costEgp;
      liveUnitText = bid21 ? `Bid ${fmtInt(bid21)}/g` : "Offline";
    } else if (h.type === "usd") {
      costEgp = h.qty * h.unitPrice;
      liveEgp = h.qty * fx;
      liveUnitText = `FX ${fmt(fx, 2)}`;
    } else if (h.type === "global_etf") {
      costEgp = h.qty * h.unitPrice;
      const curUsd = h.currentValue !== null ? h.currentValue : h.qty;
      liveEgp = curUsd * fx;
      liveUnitText = `$${fmt(curUsd, 0)} @ ${fmt(fx, 2)}`;
    } else if (h.type === "shariah_mmf" || h.type === "egx33") {
      costEgp = h.qty;
      liveEgp = h.currentValue !== null ? h.currentValue : h.qty;
      liveUnitText = h.currentValue !== null ? "Manual val" : "At cost";
    } else {
      costEgp = h.qty;
      liveEgp = h.qty;
      liveUnitText = "1:1 EGP";
    }

    const pnlEgp = liveEgp - costEgp;
    const pnlPct = costEgp > 0 ? (pnlEgp / costEgp) * 100 : 0;
    return { costEgp, liveEgp, pnlEgp, pnlPct, liveUnitText };
  }

  function renderPortfolio() {
    const fx = state.market?.global_live?.official_usd_egp || 54.25;
    let totalCost = 0;
    let totalLive = 0;
    let runwayLive = 0;
    let goalLive = 0;
    const byGroup = {};

    state.holdings.forEach((h) => {
      const v = valueHolding(h);
      totalCost += v.costEgp;
      totalLive += v.liveEgp;
      if (h.bucket === "runway") runwayLive += v.liveEgp;
      if (h.bucket === "marriage") goalLive += v.liveEgp;

      const meta = ASSET_META[h.type] || { group: "Other", color: "#94a3b8" };
      if (!byGroup[meta.group]) byGroup[meta.group] = { name: meta.group, color: meta.color, live: 0, cost: 0 };
      byGroup[meta.group].live += v.liveEgp;
      byGroup[meta.group].cost += v.costEgp;
    });

    const totalPnl = totalLive - totalCost;
    const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;

    // 1. Total Net Worth
    document.getElementById("pf-total-egp").textContent = `${fmtInt(totalLive)} EGP`;
    document.getElementById("pf-total-usd").textContent = `≈ $${fmt(totalLive / fx, 0)} • Cost ${fmtInt(totalCost)} EGP`;

    // 2. Total P&L
    const pnlEl = document.getElementById("pf-pnl-egp");
    pnlEl.textContent = `${totalPnl >= 0 ? "+" : ""}${fmtInt(totalPnl)} EGP`;
    pnlEl.className = `kpi-main mono ${totalPnl > 0 ? "text-green" : totalPnl < 0 ? "text-red" : ""}`;
    document.getElementById("pf-pnl-pct").textContent = `${fmtPct(totalPnlPct)} unrealized return`;

    // 3. Runway Progress
    const exp = state.settings.monthlyExpenses || 10000;
    const rTarget = state.settings.runwayMonths || 6;
    const rMonths = runwayLive / exp;
    const rPct = Math.min(100, (rMonths / rTarget) * 100);
    document.getElementById("pf-runway-months").textContent = `${fmt(rMonths, 1)} mo`;
    document.getElementById("pf-runway-badge").textContent = `${fmt(rMonths, 1)} / ${rTarget} mo`;
    document.getElementById("pf-runway-bar").style.width = `${rPct}%`;
    document.getElementById("pf-runway-sub").textContent = `${fmtInt(runwayLive)} / ${fmtInt(exp * rTarget)} EGP (${fmtInt(exp)}/mo)`;

    // 4. Primary Goal Progress
    const gName = state.settings.goalName || "Primary Goal";
    const gTarget = state.settings.goalTarget || 0;
    const gPct = gTarget > 0 ? Math.min(100, (goalLive / gTarget) * 100) : 0;
    document.getElementById("pf-goal-label").textContent = gName.toUpperCase();
    document.getElementById("pf-goal-egp").textContent = `${fmtInt(goalLive)} EGP`;
    document.getElementById("pf-goal-pct").textContent = `${fmt(gPct, 0)}%`;
    document.getElementById("pf-goal-bar").style.width = `${gPct}%`;
    document.getElementById("pf-goal-sub").textContent = gTarget > 0 ? `Target: ${fmtInt(gTarget)} EGP` : "Set target in Goals & Budget";

    // Sync goal name into filter & select labels
    const marriageBtn = document.querySelector('#ledger-filter [data-bfilter="marriage"]');
    if (marriageBtn) marriageBtn.textContent = gName;

    renderAllocationChart(Object.values(byGroup), totalLive);
    renderLedger();
  }

  function renderAllocationChart(groups, totalLive) {
    if (!groups) {
      // Called on theme toggle — recompute cleanly
      renderPortfolio();
      return;
    }
    const el = document.getElementById("chart-allocation");
    if (!state.allocChart && typeof echarts !== "undefined") {
      state.allocChart = echarts.init(el);
    }

    const listEl = document.getElementById("alloc-list");
    if (!groups.length || totalLive <= 0) {
      if (state.allocChart) {
        state.allocChart.setOption(
          {
            title: { text: "Add an entry to see allocation", left: "center", top: "center", textStyle: { color: cssVar("--text-muted"), fontSize: 13, fontWeight: 500 } },
            series: [],
          },
          true
        );
      }
      listEl.innerHTML = `<div class="text-muted" style="text-align:center;font-size:12px;">Your live asset breakdown will appear here automatically.</div>`;
      return;
    }

    groups.sort((a, b) => b.live - a.live);

    if (state.allocChart) {
      state.allocChart.setOption(
        {
          backgroundColor: "transparent",
          tooltip: {
            trigger: "item",
            backgroundColor: cssVar("--surface"),
            borderColor: cssVar("--border"),
            textStyle: { color: cssVar("--text"), fontFamily: "JetBrains Mono, monospace", fontSize: 12 },
            formatter: (p) => `${p.name}<br/><strong>${fmtInt(p.value)} EGP</strong> (${p.percent}%)`,
          },
          series: [
            {
              type: "pie",
              radius: ["54%", "80%"],
              center: ["50%", "50%"],
              itemStyle: { borderRadius: 5, borderColor: cssVar("--surface"), borderWidth: 2 },
              label: { show: false },
              data: groups.map((g) => ({ name: g.name, value: Math.round(g.live), itemStyle: { color: g.color } })),
            },
          ],
        },
        true
      );
    }

    listEl.innerHTML = groups
      .map((g) => {
        const share = (g.live / totalLive) * 100;
        const pnl = g.live - g.cost;
        const pnlCls = pnl > 0 ? "text-green" : pnl < 0 ? "text-red" : "text-muted";
        return `<div class="alloc-row">
          <div class="alloc-left">
            <span class="alloc-dot" style="background:${g.color}"></span>
            <span><strong>${g.name}</strong> <span class="text-muted">(${fmt(share, 1)}%)</span></span>
          </div>
          <div class="alloc-right mono">
            <strong>${fmtInt(g.live)} EGP</strong>
            <span class="${pnlCls}" style="font-size:11px;margin-left:6px;">${pnl >= 0 ? "+" : ""}${fmtInt(pnl)}</span>
          </div>
        </div>`;
      })
      .join("");
  }

  function renderLedger() {
    const filtered = state.holdings.filter((h) => state.bucketFilter === "all" || h.bucket === state.bucketFilter);
    const emptyEl = document.getElementById("ledger-empty");
    const wrapEl = document.getElementById("ledger-table-wrap");
    const tbody = document.getElementById("ledger-tbody");

    if (!filtered.length) {
      emptyEl.classList.remove("hidden");
      wrapEl.classList.add("hidden");
      return;
    }

    emptyEl.classList.add("hidden");
    wrapEl.classList.remove("hidden");

    const goalName = state.settings.goalName || "Primary Goal";

    tbody.innerHTML = filtered
      .map((h) => {
        const meta = ASSET_META[h.type] || { label: h.type, qtyUnit: "" };
        const v = valueHolding(h);
        const pnlCls = v.pnlEgp > 0 ? "text-green" : v.pnlEgp < 0 ? "text-red" : "text-muted";
        const qtyTxt =
          h.type === "gold_24k" || h.type === "gold_21k"
            ? `${fmt(h.qty, 2)} g`
            : h.type === "usd" || h.type === "global_etf"
            ? `$${fmt(h.qty, 2)}`
            : `${fmtInt(h.qty)} EGP`;
        const buyPriceTxt =
          h.type === "gold_24k" || h.type === "gold_21k"
            ? `${fmt(h.unitPrice, 0)}/g`
            : h.type === "usd" || h.type === "global_etf"
            ? `${fmt(h.unitPrice, 2)} EGP/$`
            : "1:1 EGP";
        const bucketLabel = h.bucket === "marriage" ? goalName : (BUCKET_LABELS[h.bucket] || h.bucket);

        return `<tr>
          <td class="mono">${h.date}</td>
          <td><strong>${meta.label}</strong>${h.note ? `<span class="store-meta">${escapeHtml(h.note)}</span>` : ""}</td>
          <td><span class="badge badge-fx">${escapeHtml(bucketLabel)}</span></td>
          <td class="num mono">${qtyTxt}</td>
          <td class="num mono text-muted">${buyPriceTxt}</td>
          <td class="num mono">${fmtInt(v.costEgp)}</td>
          <td class="num mono"><strong>${fmtInt(v.liveEgp)}</strong><span class="store-meta">${v.liveUnitText}</span></td>
          <td class="num mono ${pnlCls}"><strong>${v.pnlEgp >= 0 ? "+" : ""}${fmtInt(v.pnlEgp)}</strong><span class="store-meta">${fmtPct(v.pnlPct)}</span></td>
          <td class="num">
            <button type="button" class="action-btn" data-edit="${h.id}">Edit</button>
            <button type="button" class="action-btn danger" data-del="${h.id}">Del</button>
          </td>
        </tr>`;
      })
      .join("");

    tbody.querySelectorAll("[data-edit]").forEach((b) => b.addEventListener("click", () => startEdit(b.dataset.edit)));
    tbody.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => deleteEntry(b.dataset.del)));
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  document.addEventListener("DOMContentLoaded", init);
})();
