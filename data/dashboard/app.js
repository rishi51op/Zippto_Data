/* Zippto Night Owl — static decision-room dashboard.
   All analytics run client-side against the cleaned order extract. */

"use strict";

const state = {
  tab: "overview",
  filters: { city: "all", band: "all", week: "all", group: "all" },
  page: 1,
  pageSize: 25,
  sort: { key: "ts_ist", dir: "desc" },
  search: "",
};

let orders = [];
let analysis = null;

const CITIES = ["Bengaluru", "Gurugram", "Hyderabad", "Mumbai"];
const NUMERIC = new Set([
  "week", "hour", "gmv", "discount", "delivery_fee", "refund_gmv", "net_gmv",
  "net_revenue", "rider_cost", "packaging_cost", "fixed_cost", "variable_cm",
  "contribution_margin", "promised_minutes", "delivered_minutes", "on_time",
  "since_launch",
]);
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function finite(x) { return typeof x === "number" && Number.isFinite(x); }
function fmtInt(n) { return finite(n) ? new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(n) : "—"; }
function fmtINR(n, decimals = 0, explicitSign = false) {
  if (!finite(n)) return "—";
  const abs = Math.abs(n);
  const s = new Intl.NumberFormat("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(abs);
  if (n < 0) return "−₹" + s;
  return (explicitSign && n > 0 ? "+" : "") + "₹" + s;
}
function fmtCompactINR(n) {
  if (!finite(n)) return "—";
  const sign = n < 0 ? "−" : "";
  const a = Math.abs(n);
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(1)} L`;
  return fmtINR(n, 0);
}
function fmtPct(n, decimals = 1, explicitSign = false) {
  if (!finite(n)) return "—";
  const sign = explicitSign && n > 0 ? "+" : "";
  return sign + n.toFixed(decimals) + "%";
}
function fmtNumber(n, decimals = 2, explicitSign = false) {
  if (!finite(n)) return "—";
  const sign = explicitSign && n > 0 ? "+" : "";
  return sign + n.toFixed(decimals);
}
function fmtP(p) {
  if (!finite(p)) return "—";
  if (p < 0.001) return "<0.001";
  return p.toFixed(3);
}
function fmtSignedINR(n, decimals = 2) {
  if (!finite(n)) return "—";
  if (n < 0) return fmtINR(n, decimals);
  return "+" + fmtINR(n, decimals);
}
function weekLabel(w) {
  w = Number(w);
  const start = new Date(Date.UTC(2026, 7, 3 + 7 * (w - 1)));
  const end = new Date(start.getTime() + 6 * 86400000);
  const m1 = start.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  const m2 = end.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });
  return `Week ${w} · ${start.getUTCDate()} ${m1}${m1 === m2 ? "–" : "–"}${m1 === m2 ? "" : " "}${end.getUTCDate()} ${m2}`;
}
function shortWeek(w) { return "Week " + w; }
function fmtGap(x, decimals = 4) {
  if (!finite(x)) return "—";
  if (Math.abs(x) < 0.5 * Math.pow(10, -decimals)) return "≈0." + "0".repeat(decimals);
  return (x >= 0 ? "+" : "−") + Math.abs(x).toFixed(decimals);
}
function groupLabel(g) {
  return g === "free_delivery" ? "Free delivery" : g === "control" ? "Control" : g === "unassigned" ? "Unassigned" : g;
}
function toast(message) {
  const t = $("#toast");
  t.textContent = message;
  t.classList.add("show");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => t.classList.remove("show"), 2400);
}

/* ---------------------------------------------------------------- load data */
async function init() {
  try {
    setBoot(12, "Loading the answer table and experiment readout…");
    const [aRes, oRes] = await Promise.all([
      fetch("data/analysis.json"),
      fetch("data/orders.csv.gz"),
    ]);
    if (!aRes.ok) throw new Error(`analysis.json returned HTTP ${aRes.status}`);
    if (!oRes.ok) throw new Error(`orders.csv.gz returned HTTP ${oRes.status}`);
    analysis = await aRes.json();
    setBoot(38, "Decompressing the cleaned order table…");
    const packed = new Uint8Array(await oRes.arrayBuffer());
    let text;
    if (packed[0] === 0x1f && packed[1] === 0x8b) {
      if (!("DecompressionStream" in window)) {
        throw new Error("This browser cannot decompress the dashboard data (DecompressionStream unavailable). Use a current Chrome, Edge, Firefox or Safari.");
      }
      const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
      text = new TextDecoder().decode(await new Response(stream).arrayBuffer());
    } else {
      text = new TextDecoder().decode(packed);
    }
    setBoot(72, "Parsing 316,981 delivered orders and cost bridges…");
    orders = parseOrders(text);
    if (orders.length !== 316981) throw new Error(`Expected 316,981 orders, got ${orders.length}`);
    setBoot(90, "Drawing charts and wiring filters…");
    setupControls();
    renderStaticTabs();
    renderOverview();
    setBoot(100, "Ready.");
    $("#boot").hidden = true;
    $("#app").hidden = false;
    const initialTab = ["overview", "experiment", "answers", "method"].includes(location.hash.slice(1))
      ? location.hash.slice(1) : "overview";
    switchTab(initialTab, false);
  } catch (error) {
    console.error(error);
    $("#boot").hidden = true;
    $("#boot-error").hidden = false;
    $("#boot-error-text").textContent = String(error.message || error);
  }
}
function setBoot(pct, status) {
  const bar = $("#boot-bar"); if (bar) bar.style.width = pct + "%";
  const s = $("#boot-status"); if (s && status) s.textContent = status;
}
function parseOrders(text) {
  const lines = text.trimEnd().split("\n");
  const header = lines[0].split(",").map(s => s.trim());
  const out = new Array(lines.length - 1);
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(",");
    if (cells.length !== header.length) throw new Error(`Malformed CSV at line ${i + 1}: expected ${header.length} fields, got ${cells.length}`);
    const row = {};
    for (let j = 0; j < header.length; j++) {
      const key = header[j];
      row[key] = NUMERIC.has(key) ? Number(cells[j]) : cells[j];
    }
    out[i - 1] = row;
  }
  return out;
}

/* --------------------------------------------------------------- controls */
function setupControls() {
  const citySel = $("#filter-city");
  CITIES.forEach(c => {
    const o = document.createElement("option"); o.value = c; o.textContent = c; citySel.appendChild(o);
  });
  const weekSel = $("#filter-week");
  for (let w = 1; w <= 16; w++) {
    const o = document.createElement("option"); o.value = String(w); o.textContent = weekLabel(w); weekSel.appendChild(o);
  }
  citySel.addEventListener("change", () => setFilter("city", citySel.value));
  $("#filter-band").addEventListener("change", e => setFilter("band", e.target.value));
  weekSel.addEventListener("change", () => setFilter("week", weekSel.value));
  $("#filter-group").addEventListener("change", e => setFilter("group", e.target.value));
  $("#reset-filters").addEventListener("click", resetFilters);

  $$(".tab-btn").forEach(b => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  $$("[data-jump]").forEach(b => b.addEventListener("click", e => {
    e.preventDefault(); switchTab(b.dataset.jump);
  }));

  let timer = null;
  $("#order-search").addEventListener("input", e => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.search = e.target.value.trim().toLowerCase();
      state.page = 1;
      renderOrders();
    }, 140);
  });
  $$(".sort-btn").forEach(b => b.addEventListener("click", () => {
    const key = b.dataset.sort;
    if (state.sort.key === key) state.sort.dir = state.sort.dir === "asc" ? "desc" : "asc";
    else state.sort = { key, dir: key === "ts_ist" ? "desc" : "asc" };
    state.page = 1;
    renderOrders();
  }));
  $("#prev-page").addEventListener("click", () => { state.page = Math.max(1, state.page - 1); renderOrders(); });
  $("#next-page").addEventListener("click", () => { state.page += 1; renderOrders(); });
  $("#export-csv").addEventListener("click", exportFilteredCSV);

  $("#orders-body").addEventListener("click", e => {
    const tr = e.target.closest("tr[data-order-id]");
    if (tr) openDrawer(tr.dataset.orderId);
  });
  $("#close-drawer").addEventListener("click", closeDrawer);
  $("#drawer-overlay").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") closeDrawer();
  });

  $("#chart-weekly").addEventListener("click", e => {
    const g = e.target.closest("[data-week]"); if (!g) return;
    const w = g.dataset.week;
    setFilter("week", state.filters.week === w ? "all" : w, true);
  });
  $("#chart-weekly").addEventListener("keydown", e => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const g = e.target.closest("[data-week]"); if (!g) return;
    e.preventDefault(); g.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  $("#chart-city").addEventListener("click", e => {
    const g = e.target.closest("[data-city]"); if (!g) return;
    const c = g.dataset.city;
    setFilter("city", state.filters.city === c ? "all" : c, true);
  });
  $("#chart-city").addEventListener("keydown", e => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const g = e.target.closest("[data-city]"); if (!g) return;
    e.preventDefault(); g.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}
function setFilter(name, value, scrollToOrders = false) {
  state.filters[name] = value;
  const map = { city: "#filter-city", band: "#filter-band", week: "#filter-week", group: "#filter-group" };
  const el = $(map[name]); if (el) el.value = value;
  state.page = 1;
  renderOverview();
  if (scrollToOrders) {
    const target = $("#orders");
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    target.classList.remove("flash"); void target.offsetWidth; target.classList.add("flash");
  }
}
function resetFilters() {
  state.filters = { city: "all", band: "all", week: "all", group: "all" };
  ["#filter-city", "#filter-band", "#filter-week", "#filter-group"].forEach(s => { $(s).value = "all"; });
  state.search = ""; $("#order-search").value = "";
  state.page = 1;
  renderOverview();
  toast("Filters reset");
}
function switchTab(tab, scroll = true) {
  if (!["overview", "experiment", "answers", "method"].includes(tab)) tab = "overview";
  state.tab = tab;
  $$(".tab-btn").forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle("active", on); b.setAttribute("aria-selected", on ? "true" : "false");
  });
  $$(".tab-panel").forEach(p => { p.hidden = p.id !== "tab-" + tab; });
  if (history.replaceState) history.replaceState(null, "", tab === "overview" ? location.pathname + location.search : "#" + tab);
  if (scroll) window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ------------------------------------------------------------ aggregations */
function matches(row, filters, ignore = null) {
  if (ignore !== "city" && filters.city !== "all" && row.city !== filters.city) return false;
  if (ignore !== "band" && filters.band !== "all" && row.hour_band !== filters.band) return false;
  if (ignore !== "week" && filters.week !== "all" && String(row.week) !== String(filters.week)) return false;
  if (ignore !== "group" && filters.group !== "all" && row.experiment_group !== filters.group) return false;
  return true;
}
function getFiltered(ignore = null) {
  const f = state.filters;
  return orders.filter(r => matches(r, f, ignore));
}
function aggregate(rows) {
  const a = {
    orders: rows.length, gmv: 0, netGmv: 0, discount: 0, deliveryFee: 0, refundGmv: 0,
    netRevenue: 0, rider: 0, packaging: 0, fixed: 0, variableCm: 0, cm: 0,
    onTime: 0, nightOrders: 0, buyers: 0, repeatBuyers: 0,
  };
  const buyers = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    a.gmv += r.gmv; a.netGmv += r.net_gmv; a.discount += r.discount; a.deliveryFee += r.delivery_fee;
    a.refundGmv += r.refund_gmv; a.netRevenue += r.net_revenue; a.rider += r.rider_cost;
    a.packaging += r.packaging_cost; a.fixed += r.fixed_cost; a.variableCm += r.variable_cm;
    a.cm += r.contribution_margin; a.onTime += r.on_time; a.nightOrders += r.hour_band === "night" ? 1 : 0;
    buyers.set(r.customer_id, (buyers.get(r.customer_id) || 0) + 1);
  }
  a.buyers = buyers.size;
  for (const n of buyers.values()) if (n >= 2) a.repeatBuyers++;
  a.aov = a.orders ? a.gmv / a.orders : NaN;
  a.cmPerOrder = a.orders ? a.cm / a.orders : NaN;
  a.netGmvPerOrder = a.orders ? a.netGmv / a.orders : NaN;
  a.onTimePct = a.orders ? 100 * a.onTime / a.orders : NaN;
  a.repeatRate = a.buyers ? 100 * a.repeatBuyers / a.buyers : NaN;
  a.refundRate = a.gmv ? 100 * -a.refundGmv / a.gmv : NaN;
  return a;
}
function sliceLabel() {
  const f = state.filters;
  const parts = [];
  if (f.city !== "all") parts.push(f.city);
  if (f.band === "night") parts.push("Night · 00:00–04:00 IST");
  else if (f.band === "day") parts.push("Day · 04:00–24:00 IST");
  if (f.week !== "all") parts.push(shortWeek(f.week));
  if (f.group !== "all") parts.push(groupLabel(f.group) + (f.group === "unassigned" ? " · pre-launch" : " group"));
  return parts.length ? parts.join(" · ") : "All cleaned delivered orders";
}

/* ---------------------------------------------------------------- overview */
function renderOverview() {
  if (!orders.length) return;
  const rows = getFiltered();
  const a = aggregate(rows);
  $("#slice-label").textContent = sliceLabel();
  $("#slice-count").textContent = `${fmtInt(a.orders)} delivered orders${a.buyers ? " · " + fmtInt(a.buyers) + " customers" : ""}`;

  $("#kpi-orders").textContent = fmtInt(a.orders);
  $("#kpi-orders-foot").textContent = a.orders ? `${fmtPct(100 * a.nightOrders / a.orders, 1)} night · ${fmtInt(a.nightOrders)} night orders` : "No orders in this slice";
  $("#kpi-gmv").textContent = fmtCompactINR(a.gmv);
  $("#kpi-gmv").title = fmtINR(a.gmv, 2);
  $("#kpi-gmv-foot").textContent = a.orders ? `Net of refunds ${fmtCompactINR(a.netGmv)} · refund rate ${fmtPct(a.refundRate, 2)}` : "—";
  $("#kpi-aov").textContent = fmtINR(a.aov, 2);
  $("#kpi-aov-foot").textContent = a.orders ? `Per order · net AOV ${fmtINR(a.netGmvPerOrder, 2)}` : "—";
  const cmEl = $("#kpi-cm");
  cmEl.textContent = fmtINR(a.cmPerOrder, 2);
  cmEl.classList.toggle("negative", finite(a.cmPerOrder) && a.cmPerOrder < 0);
  cmEl.classList.toggle("positive", finite(a.cmPerOrder) && a.cmPerOrder >= 0);
  $("#kpi-cm-foot").textContent = a.orders ? `Total ${fmtCompactINR(a.cm)} · after refunds, rider, packaging & store fixed cost` : "—";
  $("#kpi-repeat").textContent = fmtPct(a.repeatRate, 1);
  $("#kpi-repeat-foot").textContent = a.buyers ? `${fmtInt(a.repeatBuyers)} of ${fmtInt(a.buyers)} customers placed ≥2 orders` : "—";
  $("#kpi-ontime").textContent = fmtPct(a.onTimePct, 1);
  $("#kpi-ontime-foot").textContent = a.orders ? `${fmtInt(a.onTime)} orders delivered within promise` : "—";

  renderBridge(a);
  renderWeeklyChart();
  renderCityChart();
  renderExperimentSnapshot();
  renderOrders();
  renderSortState();
}
function renderBridge(a) {
  const target = $("#bridge");
  if (!a.orders) { target.innerHTML = `<div class="chart-empty">No delivered orders in this slice.</div>`; return; }
  const grossMargin = 0.22 * (a.gmv - a.discount + a.refundGmv);
  const items = [
    ["GMV", "", a.gmv, ""],
    ["Less discounts", "promo discounts on delivered orders", -a.discount, "negative"],
    ["Less refunded GMV", "negative refund rows linked to the original order", a.refundGmv, "negative"],
    ["Gross margin on goods", "22% of (GMV − discounts + refunds)", grossMargin, "positive"],
    ["Plus delivery fees", "fees retained after supplier-funded discounts", a.deliveryFee, "positive"],
    ["Net revenue", "the revenue base for contribution", a.netRevenue, "subtotal"],
    ["Less rider cost", "hour-of-order rate card", -a.rider, "negative"],
    ["Less packaging", "₹7 per delivered order", -a.packaging, "negative"],
    ["Less night-store fixed cost", "₹2,300 per enabled store-night", -a.fixed, "negative"],
    ["Contribution margin", "per delivered order", a.cm, "total"],
  ];
  const maxAbs = Math.max(...items.map(x => Math.abs(x[2])), 1);
  target.innerHTML = items.map(([label, sub, value, cls]) => `
    <div class="bridge-row ${cls}">
      <div class="bridge-label">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ""}</div>
      <div class="bridge-value">${fmtINR(cls === "total" ? value / a.orders : value, cls === "total" ? 2 : 0, false)}</div>
      <div class="bridge-track"><div class="bridge-fill" style="width:${Math.min(100, Math.abs(value) / maxAbs * 100).toFixed(2)}%"></div></div>
    </div>`).join("");
}
function renderExperimentSnapshot() {
  const e = analysis.experiment.effects;
  const get = m => e.find(x => x.metric === m);
  const tiles = [
    { label: "Night orders / assigned user", e: get("orders_per_assigned_user"), kind: "orders", deltaText: "+0.0966 · +14.9%", class: "up", ci: "[0.0675, +0.1250]" },
    { label: "Night conversion", e: get("conversion"), kind: "pct", deltaText: "+0.35 pp · n.s.", class: "", ci: "[−0.41, +1.11] pp" },
    { label: "AOV · GMV / night order", e: get("aov_gmv"), kind: "inr", deltaText: "+₹0.99 · n.s.", class: "", ci: "[−₹4.10, +₹6.26]" },
    { label: "Variable CM / assigned user", e: get("variable_cm_per_assigned_user"), kind: "inr", deltaText: "−₹12.73 · −33.1%", class: "down", ci: "[−₹14.39, −₹11.17]" },
  ];
  $("#exp-snapshot").innerHTML = tiles.map(t => `
    <div class="exp-tile">
      <p class="label">${esc(t.label)}</p>
      <div class="vals"><span>${fmtControl(t)}</span><span>→</span><strong>${fmtTreatment(t)}</strong></div>
      <div class="delta ${t.class}">${esc(t.deltaText)}</div>
      <div class="ci">95% CI ${esc(t.ci)} · p ${fmtP(t.e.p_value)}</div>
    </div>`).join("");
}
function fmtControl(t) {
  if (t.kind === "pct") return fmtPct(t.e.control, 2);
  if (t.kind === "orders") return t.e.control.toFixed(3);
  return fmtINR(t.e.control, 2);
}
function fmtTreatment(t) {
  if (t.kind === "pct") return fmtPct(t.e.free_delivery, 2);
  if (t.kind === "orders") return t.e.free_delivery.toFixed(3);
  return fmtINR(t.e.free_delivery, 2);
}

/* ------------------------------------------------------------------ charts */
function renderWeeklyChart() {
  const rows = getFiltered("week");
  const byWeek = new Map();
  for (const r of rows) {
    let x = byWeek.get(r.week);
    if (!x) { x = { orders: 0, cm: 0 }; byWeek.set(r.week, x); }
    x.orders++; x.cm += r.contribution_margin;
  }
  const data = [];
  for (let w = 1; w <= 16; w++) {
    const x = byWeek.get(w);
    data.push({ week: w, orders: x ? x.orders : 0, cmPerOrder: x && x.orders ? x.cm / x.orders : null });
  }
  const target = $("#chart-weekly");
  const W = 820, H = 310, m = { l: 57, r: 61, t: 23, b: 42 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const maxOrders = Math.max(1, ...data.map(d => d.orders));
  const cmVals = data.filter(d => d.cmPerOrder !== null).map(d => d.cmPerOrder);
  const cmin = cmVals.length ? Math.min(...cmVals) : 0, cmax = cmVals.length ? Math.max(...cmVals) : 100;
  const pad = Math.max(5, (cmax - cmin) * 0.18);
  const lo = cmin < 0 ? cmin - pad : 0;
  const hi = Math.max(cmax + pad, 20);
  const y = v => m.t + ih - (v / maxOrders) * ih;
  const y2 = v => m.t + ih - ((v - lo) / (hi - lo)) * ih;
  const slot = iw / 16;
  const barW = slot * 0.54;
  const selected = state.filters.week;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly delivered orders and contribution margin per order">`;
  svg += `<text x="4" y="14" class="axis-label">ORDERS</text><text x="${W - 3}" y="14" text-anchor="end" class="axis-label">CM / ORDER (₹)</text>`;
  for (let k = 0; k <= 4; k++) {
    const v = maxOrders * k / 4, yy = y(v);
    svg += `<line x1="${m.l}" y1="${yy}" x2="${W - m.r}" y2="${yy}" class="grid-line"/>`;
    svg += `<text x="${m.l - 8}" y="${yy + 4}" text-anchor="end">${k === 0 ? "0" : fmtInt(v)}</text>`;
  }
  for (let k = 0; k <= 2; k++) {
    const v = lo + (hi - lo) * k / 2, yy = y2(v);
    svg += `<text x="${W - m.r + 8}" y="${yy + 4}">${fmtINR(v, 0)}</text>`;
  }
  if (lo < 0) svg += `<line x1="${m.l}" y1="${y2(0)}" x2="${W - m.r}" y2="${y2(0)}" class="zero-line"/>`;
  data.forEach((d, i) => {
    const x = m.l + slot * i + (slot - barW) / 2;
    const yy = y(d.orders), h = m.t + ih - yy;
    const sel = String(d.week) === selected;
    svg += `<g class="bar" data-week="${d.week}" tabindex="0" role="button" aria-label="Filter to ${esc(weekLabel(d.week))}">`;
    svg += `<title>${esc(weekLabel(d.week))}\nOrders: ${fmtInt(d.orders)}\nFully-loaded CM/order: ${d.cmPerOrder === null ? "—" : fmtINR(d.cmPerOrder, 2)}</title>`;
    if (sel) svg += `<rect x="${x - 4}" y="${m.t - 5}" width="${barW + 8}" height="${ih + 9}" rx="6" fill="rgba(231,154,26,.13)" class="selected-week"/>`;
    svg += `<rect x="${x}" y="${yy}" width="${barW}" height="${Math.max(h, 0.5)}" rx="3.2" fill="${sel ? "#c9810e" : "#e79a1a"}" opacity="${d.orders ? 0.93 : 0.28}"/>`;
    svg += `<text x="${m.l + slot * i + slot / 2}" y="${H - 18}" text-anchor="middle">W${d.week}</text></g>`;
  });
  // Margin-per-order path, broken where a week has no orders.
  const segments = []; let seg = [];
  for (const d of data) {
    if (d.cmPerOrder === null) { if (seg.length) segments.push(seg); seg = []; }
    else seg.push(d);
  }
  if (seg.length) segments.push(seg);
  segments.forEach((s, si) => {
    const pts = s.map(d => `${(m.l + slot * (d.week - 1) + slot / 2).toFixed(2)},${y2(d.cmPerOrder).toFixed(2)}`).join(" ");
    svg += `<polyline points="${pts}" fill="none" stroke="#1d425f" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`;
    s.forEach(d => {
      const cx = m.l + slot * (d.week - 1) + slot / 2, cy = y2(d.cmPerOrder);
      svg += `<circle cx="${cx}" cy="${cy}" r="3.7" fill="#fffdf9" stroke="#1d425f" stroke-width="2"><title>${esc(weekLabel(d.week))}: ${fmtINR(d.cmPerOrder, 2)} per order</title></circle>`;
    });
  });
  svg += "</svg>";
  target.innerHTML = rows.length ? svg : `<div class="chart-empty">No delivered orders in this slice.</div>`;
}
function renderCityChart() {
  const rows = getFiltered("city");
  const data = {};
  CITIES.forEach(c => { data[c] = { day: { orders: 0, cm: 0 }, night: { orders: 0, cm: 0 } }; });
  for (const r of rows) {
    if (data[r.city] && data[r.city][r.hour_band]) {
      data[r.city][r.hour_band].orders++; data[r.city][r.hour_band].cm += r.contribution_margin;
    }
  }
  const bands = state.filters.band === "all" ? ["day", "night"] : [state.filters.band];
  const target = $("#chart-city");
  if (!rows.length) { target.innerHTML = `<div class="chart-empty">No delivered orders in this slice.</div>`; return; }
  const W = 820, H = 310, m = { l: 56, r: 15, t: 24, b: 45 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const yMin = -80, yMax = 120;
  const y = v => m.t + ih - ((v - yMin) / (yMax - yMin)) * ih;
  const gw = iw / CITIES.length;
  const bw = bands.length === 2 ? 44 : 64;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Contribution margin per order by city and hour band">`;
  [-80, -40, 0, 40, 80, 120].forEach(v => {
    const yy = y(v);
    svg += `<line x1="${m.l}" y1="${yy}" x2="${W - m.r}" y2="${yy}" class="${v === 0 ? "zero-line" : "grid-line"}"/>`;
    svg += `<text x="${m.l - 8}" y="${yy + 4}" text-anchor="end">${fmtINR(v, 0)}</text>`;
  });
  CITIES.forEach((city, i) => {
    const selected = state.filters.city === city;
    const cx = m.l + gw * i + gw / 2;
    svg += `<g class="clickable-city" data-city="${esc(city)}" tabindex="0" role="button" aria-label="Filter to ${esc(city)}">`;
    svg += `<title>${esc(city)} — click to filter. Night CM/order ${data[city].night.orders ? fmtINR(data[city].night.cm / data[city].night.orders, 2) : "no orders"}; day ${data[city].day.orders ? fmtINR(data[city].day.cm / data[city].day.orders, 2) : "no orders"}.</title>`;
    if (selected) svg += `<rect x="${cx - gw / 2 + 3}" y="${m.t - 5}" width="${gw - 6}" height="${ih + 9}" rx="8" fill="rgba(231,154,26,.12)" stroke="#c9810e" stroke-width="1.4" stroke-dasharray="4 4"/>`;
    const startX = cx - (bands.length * bw + (bands.length - 1) * 8) / 2;
    bands.forEach((band, j) => {
      const x = startX + j * (bw + 8);
      const xdata = data[city][band];
      const v = xdata.orders ? xdata.cm / xdata.orders : 0;
      const y0 = y(0), yv = y(v);
      const top = Math.min(y0, yv), h = Math.abs(yv - y0);
      const fill = band === "night" ? "#c9554a" : "#8ea4b4";
      if (!xdata.orders) {
        svg += `<rect x="${x}" y="${y0 - 2}" width="${bw}" height="2" fill="#d9d1c3"/>`;
        svg += `<text x="${x + bw / 2}" y="${y0 - 8}" text-anchor="middle" class="value-label">—</text>`;
      } else {
        svg += `<rect x="${x}" y="${top}" width="${bw}" height="${Math.max(h, 2)}" rx="4" fill="${fill}" opacity=".94"/>`;
        const labelY = v >= 0 ? top - 7 : top + h + 13;
        svg += `<text x="${x + bw / 2}" y="${labelY}" text-anchor="middle" class="value-label">${fmtINR(v, 0)}</text>`;
      }
    });
    svg += `<text x="${cx}" y="${H - 19}" text-anchor="middle" style="font-size:12px;font-weight:${selected ? 800 : 600};fill:${selected ? "#122131" : "#68717e"}">${esc(city)}</text>`;
    svg += "</g>";
  });
  svg += "</svg>";
  target.innerHTML = svg;
}

/* ----------------------------------------------------------- order explorer */
function sortValue(v) { return typeof v === "string" ? v.toLowerCase() : v; }
function tableRows(includeSearch = true) {
  const base = getFiltered();
  let rows = base;
  if (includeSearch && state.search) {
    const s = state.search;
    rows = rows.filter(r => r.order_id.toLowerCase().includes(s) || r.customer_id.toLowerCase().includes(s)
      || r.store_id.toLowerCase().includes(s) || r.rider_id.toLowerCase().includes(s));
  }
  const { key, dir } = state.sort;
  const mult = dir === "asc" ? 1 : -1;
  rows = rows.slice().sort((a, b) => {
    const av = sortValue(a[key]), bv = sortValue(b[key]);
    if (av < bv) return -1 * mult;
    if (av > bv) return 1 * mult;
    return a.order_id < b.order_id ? -1 : a.order_id > b.order_id ? 1 : 0;
  });
  return rows;
}
function renderOrders() {
  const rows = tableRows();
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  state.page = Math.min(Math.max(1, state.page), pages);
  const start = (state.page - 1) * state.pageSize;
  const pageRows = rows.slice(start, start + state.pageSize);
  $("#order-count-badge").textContent = fmtInt(total) + " orders";
  $("#page-info").textContent = total ? `Showing ${fmtInt(start + 1)}–${fmtInt(Math.min(start + state.pageSize, total))} of ${fmtInt(total)} matching orders` : "No matching orders";
  $("#prev-page").disabled = state.page <= 1;
  $("#next-page").disabled = state.page >= pages;
  const tbody = $("#orders-body");
  if (!pageRows.length) {
    tbody.innerHTML = `<tr><td colspan="10" class="empty-row">No delivered orders match these filters and search.</td></tr>`;
    return;
  }
  tbody.innerHTML = pageRows.map(r => `
    <tr data-order-id="${esc(r.order_id)}">
      <td><button type="button" class="order-link">${esc(r.order_id)}</button><br><span style="font-size:10px;color:#9299a1">${esc(r.customer_id)}</span></td>
      <td>${esc(r.ts_ist.slice(0, 16).replace("T", " "))}</td>
      <td>${esc(r.city)}</td>
      <td>W${esc(r.week)}</td>
      <td><span class="pill pill-${r.hour_band}">${r.hour_band === "night" ? "Night" : "Day"}</span></td>
      <td><span class="pill pill-group-${r.experiment_group === "free_delivery" ? "free" : r.experiment_group === "control" ? "control" : "unassigned"}">${esc(groupLabel(r.experiment_group))}</span></td>
      <td class="num">${fmtINR(r.gmv, 0)}</td>
      <td class="num ${r.contribution_margin < 0 ? "negative" : "positive"}">${fmtINR(r.contribution_margin, 0)}</td>
      <td><span class="pill ${r.on_time ? "pill-on" : "pill-late"}">${r.on_time ? "On time" : "Late"}</span></td>
      <td><button type="button" class="order-link" tabindex="-1">View →</button></td>
    </tr>`).join("");
}
function renderSortState() {
  $$(".sort-btn").forEach(b => {
    const on = b.dataset.sort === state.sort.key;
    b.classList.toggle("active", on); b.classList.toggle("asc", on && state.sort.dir === "asc");
  });
}
function exportFilteredCSV() {
  const rows = tableRows();
  if (!rows.length) { toast("No rows to export"); return; }
  const cols = Object.keys(rows[0]);
  const csvCell = v => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
  };
  const text = cols.join(",") + "\n" + rows.map(r => cols.map(c => csvCell(r[c])).join(",")).join("\n");
  const blob = new Blob(["\ufeff", text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const bits = [state.filters.city, state.filters.band, state.filters.week === "all" ? "all-weeks" : "week" + state.filters.week, state.filters.group];
  a.href = url; a.download = `zippto_orders_${bits.join("_")}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`Exported ${fmtInt(rows.length)} filtered orders`);
}

/* ----------------------------------------------------------- order drawer */
function openDrawer(orderId) {
  const r = orders.find(x => x.order_id === orderId);
  if (!r) return;
  $("#drawer-title").textContent = r.order_id;
  $("#drawer-tags").innerHTML = `
    <span class="pill pill-${r.hour_band}">${r.hour_band === "night" ? "Night · 00:00–04:00" : "Day"}</span>
    <span class="pill" style="background:#f0ece5;color:#5c5344">${esc(r.city)}</span>
    <span class="pill" style="background:#e8eef3;color:#456078">Week ${esc(r.week)}</span>
    <span class="pill pill-group-${r.experiment_group === "free_delivery" ? "free" : r.experiment_group === "control" ? "control" : "unassigned"}">${esc(groupLabel(r.experiment_group))}</span>
    <span class="pill ${r.on_time ? "pill-on" : "pill-late"}">${r.on_time ? "On time" : "Late"}</span>`;
  const grossMargin = 0.22 * (r.gmv - r.discount + r.refund_gmv);
  const bridge = [
    ["GMV", r.gmv, ""],
    ["Less discount", -r.discount, "negative"],
    ["Less refunded GMV", r.refund_gmv, "negative"],
    ["Gross margin on goods", grossMargin, "positive"],
    ["Plus delivery fee", r.delivery_fee, "positive"],
    ["Net revenue", r.net_revenue, "subtotal"],
    ["Less rider cost", -r.rider_cost, "negative"],
    ["Less packaging", -r.packaging_cost, "negative"],
    ["Less night-store fixed cost", -r.fixed_cost, "negative"],
    ["Contribution margin", r.contribution_margin, "total"],
  ];
  $("#drawer-content").innerHTML = `
    <div class="drawer-kpis">
      <div class="drawer-kpi"><span>GMV</span><strong>${fmtINR(r.gmv, 2)}</strong></div>
      <div class="drawer-kpi"><span>Net revenue</span><strong>${fmtINR(r.net_revenue, 2)}</strong></div>
      <div class="drawer-kpi"><span>Contribution margin</span><strong style="color:${r.contribution_margin < 0 ? "#c9554a" : "#167c69"}">${fmtINR(r.contribution_margin, 2)}</strong></div>
    </div>
    <h4>Order P&amp;L bridge</h4>
    <div class="bridge">
      ${bridge.map(([label, value, cls]) => `<div class="bridge-row ${cls}"><div class="bridge-label">${esc(label)}</div><div class="bridge-value">${fmtINR(value, 2)}</div></div>`).join("")}
    </div>
    <h4>Fulfilment &amp; identity</h4>
    <div class="drawer-meta">
      <div><span>Created (IST)</span><b>${esc(r.ts_ist.replace("T", " "))}</b></div>
      <div><span>Order week</span><b>${esc(weekLabel(r.week))}</b></div>
      <div><span>Customer</span><b>${esc(r.customer_id)}</b></div>
      <div><span>Store</span><b>${esc(r.store_id)}</b></div>
      <div><span>Rider</span><b>${esc(r.rider_id)}</b></div>
      <div><span>Delivered / promised</span><b>${r.delivered_minutes} / ${r.promised_minutes} min</b></div>
      <div><span>Delivery fee charged</span><b>${fmtINR(r.delivery_fee, 2)}</b></div>
      <div><span>Promo / discount</span><b>${fmtINR(r.discount, 2)}</b></div>
    </div>`;
  $("#drawer-overlay").hidden = false;
  const d = $("#order-drawer"); d.classList.add("open"); d.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  $("#close-drawer").focus();
}
function closeDrawer() {
  const d = $("#order-drawer");
  if (!d.classList.contains("open")) return;
  d.classList.remove("open"); d.setAttribute("aria-hidden", "true");
  $("#drawer-overlay").hidden = true;
  document.body.style.overflow = "";
  const first = $(".order-link"); if (first) first.focus({ preventScroll: true });
}

/* --------------------------------------------------------- experiment tab */
const METRIC_LABELS = {
  conversion: "Night conversion · any night order",
  orders_per_assigned_user: "Night orders per assigned user",
  aov_gmv: "AOV · gross GMV per night order",
  net_aov: "Net AOV · after refunds",
  variable_cm_per_order: "Variable CM per night order",
  variable_cm_per_assigned_user: "Variable CM per assigned user",
  contribution_margin_per_order: "Fully-loaded CM per night order",
  contribution_margin_per_assigned_user: "Fully-loaded CM per assigned user",
};
function fmtEffectValue(e, value) {
  if (e.unit === "%") return fmtPct(value, 2);
  if (e.unit === "orders") return value.toFixed(4);
  return fmtINR(value, 2);
}
function fmtEffectDiff(e) {
  if (e.unit === "%") return fmtNumber(e.difference, 2, true) + " pp";
  if (e.unit === "orders") return fmtNumber(e.difference, 4, true);
  return fmtSignedINR(e.difference, 2);
}
function fmtCILoop(e, which) {
  const v = which === "low" ? e.ci_low : e.ci_high;
  if (e.unit === "%") return fmtNumber(v, 2, true);
  if (e.unit === "orders") return fmtNumber(v, 4, true);
  return fmtSignedINR(v, 2);
}
function verdict(e) {
  if (!(e.p_value < 0.05)) return ["ns", "Not significant"];
  return ["sig", e.difference >= 0 ? "Significant increase" : "Significant decline"];
}
function experimentTable(effects) {
  const primary = [
    "conversion", "orders_per_assigned_user", "aov_gmv", "net_aov",
    "variable_cm_per_order", "variable_cm_per_assigned_user",
    "contribution_margin_per_order",
  ];
  const highlighted = new Set(["orders_per_assigned_user", "variable_cm_per_assigned_user", "conversion"]);
  const rows = primary.map(m => effects.find(e => e.metric === m)).filter(Boolean);
  return `<div class="table-scroll"><table class="readout-table">
    <thead><tr><th>Outcome</th><th class="num">Control</th><th class="num">Free delivery</th><th class="num">Effect (free − control)</th><th class="num">95% CI</th><th class="num">p-value</th><th>Read</th></tr></thead>
    <tbody>${rows.map(e => {
      const [cls, text] = verdict(e);
      return `<tr class="${highlighted.has(e.metric) ? "highlight" : ""}">
        <td><span class="metric-name">${esc(METRIC_LABELS[e.metric])}</span><br><span style="font-size:10px;color:#8b8f94">${esc(e.definition)}</span></td>
        <td class="num">${fmtEffectValue(e, e.control)}</td>
        <td class="num">${fmtEffectValue(e, e.free_delivery)}</td>
        <td class="num effect ${e.difference < 0 ? "neg" : "pos"}">${fmtEffectDiff(e)}${e.unit !== "%" && e.relative_lift_pct != null && e.relative_lift_pct !== 0 && finite(e.relative_lift_pct) ? `<br><span style="font-size:10px;font-weight:600">${e.relative_lift_pct > 0 ? "+" : ""}${e.relative_lift_pct.toFixed(1)}%</span>` : ""}</td>
        <td class="num">[${fmtCILoop(e, "low")}, ${fmtCILoop(e, "high")}]</td>
        <td class="num">${fmtP(e.p_value)}</td>
        <td class="${cls === "sig" ? "sig" : "ns"}">${text}</td>
      </tr>`;
    }).join("")}</tbody></table></div>`;
}
function renderNoveltyChart(weekly) {
  const wk = Array.from({ length: 8 }, (_, i) => i + 9).map(w => {
    const c = weekly.find(x => x.week === w && x.experiment_group === "control");
    const t = weekly.find(x => x.week === w && x.experiment_group === "free_delivery");
    return { week: w, control: c.orders_per_assigned_user, free: t.orders_per_assigned_user, diff: t.orders_per_assigned_user - c.orders_per_assigned_user };
  });
  const W = 840, H = 330, m = { l: 57, r: 22, t: 36, b: 54 };
  const topH = 178, gapTop = 225, gapH = 55;
  const maxY = 0.12, minY = 0;
  const slot = (W - m.l - m.r) / wk.length;
  const x = i => m.l + slot * i + slot / 2;
  const y = v => m.t + topH - ((v - minY) / (maxY - minY)) * topH;
  const zeroGap = gapTop + gapH / 2;
  const gapMax = 0.032;
  const yg = v => zeroGap - (v / gapMax) * (gapH / 2);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly night orders per assigned user for control and free delivery, plus treatment-control gap">`;
  [0, 0.04, 0.08, 0.12].forEach(v => {
    svg += `<line x1="${m.l}" y1="${y(v)}" x2="${W - m.r}" y2="${y(v)}" class="grid-line"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v.toFixed(2)}</text>`;
  });
  svg += `<text x="${m.l - 50}" y="${m.t - 12}" class="axis-label">ORDERS / ASSIGNED USER</text>`;
  svg += `<line x1="${m.l}" y1="${zeroGap}" x2="${W - m.r}" y2="${zeroGap}" class="grid-line"/>`;
  svg += `<text x="${m.l - 50}" y="${gapTop - 11}" class="axis-label">GAP (FREE − CONTROL)</text>`;
  // Lines
  const line = key => wk.map((d, i) => `${x(i).toFixed(2)},${y(d[key]).toFixed(2)}`).join(" ");
  svg += `<polyline points="${line("control")}" fill="none" stroke="#456078" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  svg += `<polyline points="${line("free")}" fill="none" stroke="#e79a1a" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>`;
  wk.forEach((d, i) => {
    svg += `<circle cx="${x(i)}" cy="${y(d.control)}" r="4" fill="#fffdf9" stroke="#456078" stroke-width="2"><title>Week ${d.week} · Control ${d.control.toFixed(4)} orders/user</title></circle>`;
    svg += `<circle cx="${x(i)}" cy="${y(d.free)}" r="4" fill="#fffdf9" stroke="#e79a1a" stroke-width="2"><title>Week ${d.week} · Free delivery ${d.free.toFixed(4)} orders/user</title></circle>`;
  });
  // End labels
  const last = wk[wk.length - 1];
  svg += `<text x="${x(7) + 9}" y="${y(last.control) + 4}" style="fill:#456078;font-weight:700">${last.control.toFixed(3)}</text>`;
  svg += `<text x="${x(7) + 9}" y="${y(last.free) - 7}" style="fill:#9a6414;font-weight:700">${last.free.toFixed(3)}</text>`;
  // Gap bars and week labels
  wk.forEach((d, i) => {
    const yy = yg(d.diff), barTop = Math.min(yy, zeroGap), bh = Math.max(1.3, Math.abs(yy - zeroGap));
    svg += `<rect x="${x(i) - 13}" y="${barTop}" width="26" height="${bh}" rx="3" fill="${d.diff >= 0 ? "#e79a1a" : "#c9554a"}" opacity=".86"><title>Week ${d.week} · gap ${d.diff >= 0 ? "+" : ""}${d.diff.toFixed(4)} orders/user</title></rect>`;
    svg += `<text x="${x(i)}" y="${H - 20}" text-anchor="middle">W${d.week}</text>`;
  });
  svg += `<line x1="${m.l}" y1="${zeroGap}" x2="${W - m.r}" y2="${zeroGap}" stroke="#9e9586" stroke-width="1"/>`;
  svg += "</svg>";
  return svg;
}
function renderExperimentTab() {
  const exp = analysis.experiment;
  const effects = exp.effects;
  const get = m => effects.find(e => e.metric === m);
  const freq = get("orders_per_assigned_user");
  const profit = get("variable_cm_per_assigned_user");
  const novelty = exp.novelty;
  const nf = novelty.find(n => n.outcome === "weekly_night_orders_per_assigned_user");
  const nb = novelty.find(n => n.outcome === "weekly_night_buyer_rate");
  const naov = novelty.find(n => n.outcome === "night_aov_gmv");
  const nprofit = novelty.find(n => n.outcome === "weekly_night_variable_cm_per_assigned_user_inr");
  const decay = exp.novelty_decay;
  const placebo = exp.placebo;
  const dayFreq = placebo.find(e => e.metric === "orders_per_assigned_user");
  const dayConv = placebo.find(e => e.metric === "conversion");
  const dayAov = placebo.find(e => e.metric === "aov_gmv");
  const balance = exp.balance;
  const preOrders = balance.find(b => b.covariate === "pre_orders");
  const preGmv = balance.find(b => b.covariate === "pre_gmv");
  const tenure = balance.find(b => b.covariate === "tenure_days");
  const cityChi = balance.find(b => b.covariate && b.covariate.startsWith("city share:"));
  const adj = exp.adjusted;
  const adjFreq = adj.find(a => a.outcome === "night_orders_per_assigned_user");
  const adjConv = adj.find(a => a.outcome === "night_any_order_conversion");
  const adjProfit = adj.find(a => a.outcome === "night_variable_cm_per_assigned_user");
  const pct = x => fmtPct(100 * x, 1);
  const weeks = exp.weekly;
  const w9c = weeks.find(w => w.week === 9 && w.experiment_group === "control");
  const w9t = weeks.find(w => w.week === 9 && w.experiment_group === "free_delivery");
  const w16c = weeks.find(w => w.week === 16 && w.experiment_group === "control");
  const w16t = weeks.find(w => w.week === 16 && w.experiment_group === "free_delivery");

  const eOrders = decay.orders_per_assigned_user;
  const eConv = decay.conversion_pp;
  const eAov = decay.aov_gmv_inr;
  const eProfit = decay.variable_cm_per_assigned_user_inr;
  $("#experiment-content").innerHTML = `
    <div class="verdict-banner">
      <div class="verdict-main">
        <p class="eyebrow">The decision in one line</p>
        <h3>Frequency is real. Profit is not.</h3>
        <p>The free-delivery arm placed more night orders, but each was heavily loss-making. The volume response was concentrated in the first two weeks and disappeared by week 16. Do not roll it out.</p>
      </div>
      <div class="verdict-stat"><span>Orders / assigned user</span><strong class="good">+${freq.difference.toFixed(3)}</strong><small>${freq.relative_lift_pct.toFixed(1)}% lift · 95% CI [${freq.ci_low.toFixed(3)}, ${freq.ci_high.toFixed(3)}] · p ${fmtP(freq.p_value)}</small></div>
      <div class="verdict-stat"><span>Variable CM / assigned user</span><strong class="bad">−${fmtINR(Math.abs(profit.difference), 2).replace("₹", "₹")}</strong><small>95% CI [${fmtSignedINR(profit.ci_low)}, ${fmtSignedINR(profit.ci_high)}] · p ${fmtP(profit.p_value)} · ${profit.relative_lift_pct.toFixed(1)}%</small></div>
      <div class="verdict-stat"><span>Frequency gap at week 16</span><strong>${fmtGap(w16t.orders_per_assigned_user - w16c.orders_per_assigned_user)}</strong><small>vs ${fmtGap(w9t.orders_per_assigned_user - w9c.orders_per_assigned_user)} in week 9 · peak-to-end novelty fade</small></div>
    </div>

    <article class="card table-card">
      <div class="card-head"><div><p class="card-kicker">Primary readout · ITT · since launch</p><h3>What changed?</h3></div></div>
      ${experimentTable(effects)}
      <p class="readout-note">Control n = 20,902; free delivery n = 21,098. CIs and two-sided p-values from 5,000 stratified customer-bootstrap resamples (seed 20261223). Conversion and frequency are per assigned user; AOV and margin per order use delivered night orders. “Fully loaded” subtracts the allocated ₹2,300 store-night cost. Variable CM excludes that fixed cost because it is unchanged by the offer.</p>
    </article>

    <div class="novelty-grid">
      <article class="card">
        <div class="card-head"><div><p class="card-kicker">M4 · Novelty check</p><h3>The lift fades week by week</h3></div><div class="legend"><span><i class="swatch" style="background:#456078"></i>Control</span><span><i class="swatch swatch-orders"></i>Free delivery</span></div></div>
        <div class="novelty-chart">${renderNoveltyChart(weeks)}</div>
        <p class="card-note">Top: night orders per assigned user (all 20,902 / 21,098 assigned users remain in the denominator each week). Bottom: free − control gap. The negative treated × week interaction is significant for frequency (−0.00337 orders/user/week, p ${fmtP(nf.p_value)}) and weekly buyer rate (−${Math.abs(nb.weekly_change_in_effect).toFixed(2)} pp/week, p ${fmtP(nb.p_value)}), but not for AOV (p ${fmtP(naov.p_value)}).</p>
      </article>
      <article class="card">
        <div class="card-head"><div><p class="card-kicker">Early vs later</p><h3>How much was novelty?</h3></div></div>
        <div class="decay-list">
          <div class="decay-item"><p class="d-label">Night orders per assigned user</p><div class="decay-flow"><strong>+${eOrders.week_9_10_mean.toFixed(4)}</strong><span>W9–10 →</span><b>+${eOrders.week_11_16_mean.toFixed(4)}</b><span>W11–16</span></div><p>${Math.abs(eOrders.fade_pct_of_early).toFixed(0)}% of the early gap faded. By W16 the gap is ${fmtGap(w16t.orders_per_assigned_user - w16c.orders_per_assigned_user)} orders/user.</p></div>
          <div class="decay-item"><p class="d-label">Weekly night buyer rate</p><div class="decay-flow"><strong>+${eConv.week_9_10_mean.toFixed(2)} pp</strong><span>→</span><b>+${eConv.week_11_16_mean.toFixed(2)} pp</b></div><p>${Math.abs(eConv.fade_pct_of_early).toFixed(0)}% fade. W9 gap +${(w9t.conversion_pct - w9c.conversion_pct).toFixed(2)} pp; W16 ${(w16t.conversion_pct - w16c.conversion_pct) >= 0 ? "+" : "−"}${Math.abs(w16t.conversion_pct - w16c.conversion_pct).toFixed(2)} pp.</p></div>
          <div class="decay-item"><p class="d-label">AOV · GMV / order</p><div class="decay-flow"><strong>${fmtSignedINR(eAov.week_9_10_mean, 2)}</strong><span>→</span><b>${fmtSignedINR(eAov.week_11_16_mean, 2)}</b></div><p>No meaningful basket response and no trend (weekly interaction p ${fmtP(naov.p_value)}).</p></div>
          <div class="decay-item"><p class="d-label">Variable CM per assigned user</p><div class="decay-flow"><strong>${fmtSignedINR(eProfit.week_9_10_mean)}</strong><span>→</span><b>${fmtSignedINR(eProfit.week_11_16_mean)}</b></div><p>The profit gap worsens as the frequency lift fades: weekly interaction ${fmtSignedINR(nprofit.weekly_change_in_effect, 3)}/week, p ${fmtP(nprofit.p_value)}.</p></div>
        </div>
      </article>
    </div>

    <article class="card">
      <div class="card-head"><div><p class="card-kicker">M4 · Randomisation & validity</p><h3>Can we believe the comparison?</h3></div></div>
      <div class="check-grid">
        <div class="check-item"><h4><span class="check-ok">✓</span>Randomisation is credible</h4><p>42,000 customers were assigned on 28-Sep: 20,902 control and 21,098 free delivery (50/50 split test p ${fmtP(balance[0].p_value)}). City mix is balanced (2×4 χ² p ${fmtP(cityChi.p_value)}).</p></div>
        <div class="check-item"><h4><span class="check-ok">✓</span>Pre-launch outcomes are balanced</h4><p>Pre-period delivered orders ${preOrders.free_delivery_mean.toFixed(3)} vs ${preOrders.control_mean.toFixed(3)} per user (SMD ${preOrders.smd.toFixed(3)}, p ${fmtP(preOrders.p_value)}); pre-period GMV ${fmtINR(preGmv.free_delivery_mean, 0)} vs ${fmtINR(preGmv.control_mean, 0)} (SMD ${preGmv.smd.toFixed(3)}). There were no night orders before launch.</p></div>
        <div class="check-item"><h4><span class="check-warn">△</span>One small, immaterial imbalance</h4><p>Tenure differs by 3.0 days (SMD ${tenure.smd.toFixed(3)}; p ${fmtP(tenure.p_value)} — significant only because n = 42,000). Adjusting for tenure, pre-period orders, pre-period GMV and city leaves the frequency effect at +${adjFreq.effect.toFixed(4)} (95% CI [${adjFreq.ci_low.toFixed(4)}, ${adjFreq.ci_high.toFixed(4)}]) and profit at ${fmtSignedINR(adjProfit.effect)}/user; conversion remains insignificant (p ${fmtP(adjConv.p_value)}).</p></div>
        <div class="check-item"><h4><span class="check-ok">✓</span>The offer was delivered as intended</h4><p>All 15,754 treated night orders paid ₹0 delivery, versus ₹25 on all 13,589 control night orders. Day orders paid ₹15 in both arms. So the contrast isolates the night delivery-fee waiver, not a broader discount or a delivery-cost change.</p></div>
        <div class="check-item"><h4><span class="check-ok">✓</span>Day outcomes are an unchanged placebo</h4><p>Day orders per assigned user 3.454 vs 3.421 (difference +${dayFreq.difference.toFixed(3)}, 95% CI [${dayFreq.ci_low.toFixed(3)}, ${dayFreq.ci_high.toFixed(3)}]); day conversion difference +${dayConv.difference.toFixed(2)} pp (p ${fmtP(dayConv.p_value)}); day AOV difference ${fmtSignedINR(dayAov.difference)} (p ${fmtP(dayAov.p_value)}). No evidence of night-to-day spillover.</p></div>
        <div class="check-item"><h4><span class="check-ok">✓</span>Denominators resist the common traps</h4><p>All 42,000 assigned users stay in the ITT denominator, including zero-order users. Refunds are linked to the original order, not the refund timestamp. AOV and per-order margin use delivered night orders only; no pre-launch night orders exist.</p></div>
      </div>
    </article>

    <article class="card table-card">
      <div class="card-head"><div><p class="card-kicker">Robustness</p><h3>Adjusted estimates tell the same story</h3></div></div>
      <div class="table-scroll"><table class="readout-table">
        <thead><tr><th>Outcome</th><th>Level</th><th class="num">Adjusted effect</th><th class="num">95% CI</th><th class="num">p-value</th><th>Controls / covariance</th></tr></thead>
        <tbody>
          <tr><td><span class="metric-name">Night orders / assigned user</span></td><td>user</td><td class="num effect pos">+${adjFreq.effect.toFixed(4)}</td><td class="num">[${adjFreq.ci_low.toFixed(4)}, ${adjFreq.ci_high.toFixed(4)}]</td><td class="num">${fmtP(adjFreq.p_value)}</td><td>${esc(adjFreq.controls)}; ${esc(adjFreq.covariance)}</td></tr>
          <tr><td><span class="metric-name">Night conversion</span></td><td>user</td><td class="num">+${adjConv.effect.toFixed(4)}</td><td class="num">[${adjConv.ci_low.toFixed(4)}, ${adjConv.ci_high.toFixed(4)}]</td><td class="num">${fmtP(adjConv.p_value)}</td><td>${esc(adjConv.controls)}; ${esc(adjConv.covariance)}</td></tr>
          <tr><td><span class="metric-name">Variable CM / assigned user</span></td><td>user</td><td class="num effect neg">${fmtSignedINR(adjProfit.effect)}</td><td class="num">[${fmtSignedINR(adjProfit.ci_low)}, ${fmtSignedINR(adjProfit.ci_high)}]</td><td class="num">${fmtP(adjProfit.p_value)}</td><td>${esc(adjProfit.controls)}; ${esc(adjProfit.covariance)}</td></tr>
        </tbody>
      </table></div>
      <p class="readout-note">Adjusted regressions control for pre-period delivered orders, pre-period GMV, customer tenure (days since sign-up) and city dummies. The unadjusted ITT remains the pre-specified primary readout.</p>
    </article>`;
}

/* ------------------------------------------------------------- answers tab */
function renderAnswersTab() {
  $("#answers-list").innerHTML = analysis.answers.map(a => `
    <details class="answer-card">
      <summary>
        <span class="answer-num">${a.q}</span>
        <span><span class="answer-q">${esc(a.question)}</span><span class="answer-text">${esc(a.answer)}</span></span>
      </summary>
      <div class="answer-body">
        <p>DuckDB query · run from the repository root after <code>python src/pipeline.py</code>.</p>
        <pre><code>${esc(a.sql)}</code></pre>
      </div>
    </details>`).join("");
}

/* -------------------------------------------------------------- method tab */
function renderMethodTab() {
  const q = analysis.quality;
  const map = analysis.city_mapping;
  const tz = analysis.timezone_impact;
  const fmtRange = (r) => `${fmtInt(r.before_count)} → ${fmtInt(r.after_count)}`;
  $("#method-content").innerHTML = `
    <article class="card">
      <div class="card-head"><div><p class="card-kicker">Definitions used everywhere</p><h3>One set of rules, applied before any cut</h3></div></div>
      <div class="def-grid">
        <div class="def-card"><h4>Night vs day</h4><p>Night = order placed at <b>00:00:00–03:59:59 IST</b> (hours 0–3). Everything else is day. Band, week and launch are derived after timezone conversion, never before.</p></div>
        <div class="def-card"><h4>Launch &amp; weeks</h4><p>Since launch = <b>28-Sep-2026 00:00 IST</b>. Weeks start Monday: W1 = 3-Aug, W9 = 28-Sep, W16 = 16–22 Nov. All 316,981 delivered rows fall in W1–W16.</p></div>
        <div class="def-card"><h4>Unit of analysis</h4><p>Delivered orders only; duplicates, tests and cancellations excluded. <b>Refunds are not deleted</b>: the negative row is linked to its delivered original and attributed to that order’s city, band, week and group.</p></div>
        <div class="def-card"><h4>GMV, discounts, refunds</h4><p>GMV = gross value of delivered orders. <b>Net GMV = GMV + refund_gmv</b> where refund_gmv is negative. AOV = gross GMV / delivered orders. Refund rate = −refund_gmv / GMV.</p></div>
        <div class="def-card"><h4>Net revenue</h4><p><b>22% × (GMV − discount + refund_gmv) + delivery fee.</b> The 22% goods margin is reversed on refunded GMV; the original delivery fee is retained because the refund rows carry ₹0 fee.</p></div>
        <div class="def-card"><h4>Contribution margin</h4><p><b>Net revenue − hourly rider cost − ₹7 packaging − allocated night-store fixed cost.</b> Night-store cost = 16 stores × 56 nights × ₹2,300 = ₹20,60,800, spread over 29,343 night orders. 0 store-nights were empty.</p></div>
      </div>
      <div class="formula" style="margin-top:14px">
        <b>Net revenue / order</b> = 0.22 × (GMV − discount + refund_gmv) + delivery fee<br>
        <b>Variable contribution</b> = net revenue − rider_cost(hour) − ₹7 packaging<br>
        <b>Fully-loaded contribution</b> = variable contribution − allocated ₹2,300 store-night cost<br>
        <b>Experiment ITT</b> = difference in group mean across all assigned customers (free delivery − control); customer bootstrap preserves within-customer clustering.
      </div>
    </article>

    <article class="card table-card">
      <div class="card-head"><div><p class="card-kicker">M1 · Data-quality trail</p><h3>Every issue, rows affected and the fix</h3></div></div>
      <div class="table-scroll"><table class="quality-table">
        <thead><tr><th>Issue</th><th class="num">Rows affected</th><th>Before → after</th><th>Fix</th><th>Validation</th></tr></thead>
        <tbody>${q.map(r => `<tr>
          <td>${esc(r.issue)}</td>
          <td class="num">${fmtInt(r.rows_affected)}</td>
          <td>${esc(fmtRange(r))}<br><span style="font-size:10px;color:#8b8f94">${esc(r.unit)}</span></td>
          <td>${esc(r.fix)}</td>
          <td>${esc(r.validation)}</td>
        </tr>`).join("")}</tbody>
      </table></div>
      <p class="readout-note">Reconciliation: 340,249 raw − 3,702 duplicate − 900 tests = 335,647 valid rows = 316,981 delivered + 10,005 refund rows + 8,661 cancelled. Missing delivered_minutes occurs only outside the delivered population; no imputation was used.</p>
    </article>

    <div class="grid-2">
      <article class="card table-card">
        <div class="card-head"><div><p class="card-kicker">M1 · City map</p><h3>13 raw labels → 4 cities</h3></div></div>
        <div class="table-scroll"><table class="quality-table" style="min-width:520px">
          <thead><tr><th>Raw value</th><th>Canonical</th><th class="num">Raw rows</th><th class="num">Delivered rows (all variants)</th></tr></thead>
          <tbody>${map.map(r => `<tr><td><code>${esc(r.city_raw)}</code></td><td>${esc(r.city_clean)}</td><td class="num">${fmtInt(r.raw_rows)}</td><td class="num">${fmtInt(r.delivered_orders)}</td></tr>`).join("")}</tbody>
        </table></div>
        <p class="readout-note">102,359 raw rows carried a non-canonical spelling, case or padding; 20,665 were padded with trailing whitespace. After cleaning, order city agrees with customer, store and rider dimensions for every delivered row.</p>
      </article>
      <article class="card table-card">
        <div class="card-head"><div><p class="card-kicker">M1 · Timezone and attribution impact</p><h3>What the naive parse would have broken</h3></div></div>
        <div class="table-scroll"><table class="quality-table" style="min-width:460px">
          <thead><tr><th>Impact</th><th class="num">Rows</th></tr></thead>
          <tbody>${tz.map(r => `<tr><td>${esc(r.metric)}</td><td class="num">${fmtInt(r.rows)}</td></tr>`).join("")}</tbody>
        </table></div>
        <p class="readout-note">UTC is +05:30 behind IST. Converting legacy_pos before deriving hour/date prevents 15,602 delivered orders from being placed in the wrong band, 171 from the wrong side of launch and 4,303 refund rows from being attributed to the wrong band. Refund timestamps are always 6 hours after the original order, so refunds use the original order’s time.</p>
      </article>
    </div>

    <article class="card">
      <div class="card-head"><div><p class="card-kicker">M7 · AI judgement</p><h3>Where AI helped, how it was checked, and where it was wrong</h3></div></div>
      <div class="ai-grid">
        <div class="ai-card"><h4>Where AI helped</h4><p>AI profiled 340k raw rows, drafted the reproducible cleaning/cost pipeline, wrote the 12 DuckDB queries, the bootstrap and adjusted regressions, the browser dashboard and the first draft of this narrative. It accelerated implementation and helped spot the operational story: fixed store-night cost is the swing factor. Every number still comes from code in this repository.</p></div>
        <div class="ai-card"><h4>How I checked it</h4><p>Reconciled the raw-to-delivered waterfall; asserted every duplicate group agrees on all business fields after canonicalisation; checked 10,005/10,005 refunds link to delivered originals and sit exactly 6 hours later; tied fixed-cost allocation to 896 store-nights × ₹2,300; validated city against three dimensions; cross-checked SQL answers with pandas; compared bootstrap estimates with adjusted regressions and weekly sums; then exercised the filters, trip hazards and drill-down in a real browser.</p></div>
        <div class="ai-card wrong"><h4>One place it was wrong</h4><p>The first placebo bootstrap compared all day orders, including pre-launch weeks, instead of only post-launch day orders. It reported 6.84 day orders per assigned user and 94.7% day conversion — mathematically inconsistent with the 20,902-user arm and the headline day table. I caught it by reconciling against the group table, added the <code>since_launch</code> filter to both arms of the bootstrap, and reran every output. Correct values: 3.42 vs 3.45 day orders per user and 86.5% day conversion. An earlier city audit also missed whitespace and falsely showed 21,532 mismatches; after trimming, the mismatch count is zero.</p></div>
      </div>
    </article>

    <article class="card">
      <div class="card-head"><div><p class="card-kicker">Reproduce &amp; inspect</p><h3>From raw files to every number on this page</h3></div></div>
      <div class="formula">python -m pip install -r requirements.txt<br>python src/pipeline.py&nbsp;&nbsp;&nbsp;# clean + audit + cost + experiments<br>python src/analysis.py&nbsp;&nbsp;&nbsp;# 12 SQL answers + bootstrap + novelty<br>python src/export_dashboard.py # browser data<br>python src/build_report.py&nbsp;# PDF report and one-page memo</div>
      <div class="repo-links">
        <a href="https://github.com/rishihos/zippto-night-owl" target="_blank" rel="noopener">GitHub repository ↗</a>
        <a href="https://github.com/rishihos/zippto-night-owl/blob/main/sql/queries.sql" target="_blank" rel="noopener">SQL queries ↗</a>
        <a href="../report/Zippto_Night_Owl_Report.pdf">Full report PDF</a>
        <a href="../report/Zippto_CFO_Memo_1page.pdf">One-page CFO memo</a>
      </div>
      <p class="card-note">Caveats: this is one 16-week extract and the experiment covers 8 weeks; the night launch has no pre-period night baseline, so we cannot run a night difference-in-differences. Fixed store cost is allocated per store-night order count, not causal per order. The margin excludes corporate overhead, payment fees and any delivery-cost externality not in the supplied cost sheet. The recommendation is to stop the blanket waiver pending a targeted, capped design with a contribution guardrail.</p>
    </article>`;
}

function renderStaticTabs() {
  renderExperimentTab();
  renderAnswersTab();
  renderMethodTab();
}

document.addEventListener("DOMContentLoaded", init);
