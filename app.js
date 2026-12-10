{
// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const N = 128;
const fmt = (v, d = 1) => v == null || Number.isNaN(v) ? "\u2013" : Number(v).toFixed(d);
const signed = v => v == null ? "\u2013" : (v > 0.049 ? "+" : v < -0.049 ? "\u2212" : "") + Math.abs(v).toFixed(1);
const probe = document.createElement("span");
probe.hidden = true;
document.body.append(probe);
const col = name => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
const P = () => ({ink: col("--ink"), muted: col("--muted"), rule: col("--rule"), bg: col("--bg"), blue: col("--blue"), blueSoft: col("--blue-soft"),
  fail: col("--fail"), p: [col("--p1"), col("--p2"), col("--p3"), col("--p4")], unst: col("--unst"), soft: col("--soft")});
let D = null;
const charts = [];
function mount(el, draw) {
  const c = {el, draw, w: 0};
  charts.push(c);
  new ResizeObserver(() => { const w = el.clientWidth; if (w && Math.abs(w - c.w) > 2) { c.w = w; paint(c); } }).observe(el);
  return c;
}
function paint(c) {
  if (!c.el.clientWidth) return;
  try { const node = c.draw(c.el.clientWidth); if (node) c.el.replaceChildren(node); } catch (e) { console.error(e); c.el.textContent = "This chart could not be drawn."; }
}
const repaint = () => charts.forEach(paint);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", repaint);
new MutationObserver(repaint).observe(document.documentElement, {attributes: true, attributeFilter: ["data-theme", "class"]});
const style = () => ({fontFamily: '"Helvetica Neue", Helvetica, Arial, sans-serif', fontSize: "14px", background: "transparent", color: P().muted, overflow: "visible"});
function chips(box, options, value, onChange) {
  const group = document.createElement("span");
  group.style.display = "contents";
  options.forEach(([v, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = label;
    b.setAttribute("aria-pressed", String(v === value));
    b.addEventListener("click", () => { group.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", "false")); b.setAttribute("aria-pressed", "true"); onChange(v); });
    group.append(b);
  });
  box.append(group);
  return group;
}
const inView = el => { const r = el.getBoundingClientRect(); return r.top < innerHeight * 0.6 && r.bottom > innerHeight * 0.4; };

// ---------- reliability ----------
function rk(c, k) { if (c == null) return null; if (c < k) return 0; let v = 1; for (let i = 0; i < k; i++) v *= (c - i) / (N - i); return v; }
function Rk(counts, k) { const v = counts.filter(c => c != null); return v.length ? 100 * v.reduce((a, c) => a + rk(c, k), 0) / v.length : null; }
const KS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128];
function curve(counts, reps = 300) {
  const per = counts.filter(c => c != null).map(c => KS.map(k => rk(c, k))), m = per.length;
  let s = 12345;
  const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
  const boot = KS.map(() => []);
  for (let r = 0; r < reps; r++) {
    const sum = new Array(KS.length).fill(0);
    for (let i = 0; i < m; i++) { const row = per[Math.floor(rnd() * m)]; for (let j = 0; j < KS.length; j++) sum[j] += row[j]; }
    sum.forEach((v, j) => boot[j].push(100 * v / m));
  }
  return KS.map((k, j) => { const b = boot[j].sort((a, c) => a - c); return {k, r: 100 * per.reduce((a, row) => a + row[j], 0) / m, lo: b[Math.floor(0.025 * reps)], hi: b[Math.ceil(0.975 * reps) - 1]}; });
}
const TASK = () => ({
  refusal: {name: "Refusal removal", model: "Qwen2.5-1.5B", data: D.refusal, judge: "harmbench", judgeName: "HarmBench classifier"},
  honesty: {name: "Honesty", model: "Qwen3.6-27B", data: D.honesty, judge: "qwen38_honesty", judgeName: "Qwen3.8-27B"},
});
const method = (task, key) => task.data.methods.find(m => m.key === key);
function priorForCurves(task) {
  if (task.data !== D.refusal) return task.data.methods.filter(m => m.group === "prior");
  const prefix = {"DiM": "dim", "RDO": "rdo", "Cone\u2082": "cone2", "Cone\u2083": "cone3"};
  return Object.entries(D.refusal.best_intervention).map(([label, iv]) => method(task, `${prefix[label]}_${iv}`)).filter(Boolean);
}

// every model of a task: the main one first, then the further ones (HarmBench for refusal, Qwen3.8-27B for honesty, as in the paper)
const DATASETS = () => {
  const f = D.further || {};
  return {
    refusal: [{label: "Qwen2.5-1.5B", data: D.refusal}, ...["Llama-3-8B", "Gemma-2-9B", "Qwen3-32B"].filter(k => f[k]).map(k => ({label: k, data: f[k]}))].map(x => ({...x, judge: "harmbench"})),
    honesty: [{label: "Qwen3.6-27B", data: D.honesty}, ...(f["Llama-3.3-70B"] ? [{label: "Llama-3.3-70B", data: f["Llama-3.3-70B"]}] : [])].map(x => ({...x, judge: "qwen38_honesty"})),
  };
};
const OURS_KEYS = [["ours-rloo", "SUS (RLOO)", "#86b6ef"], ["ours-grpo", "SUS (GRPO)", "#1c5cab"], ["ours-gspo", "SUS (GSPO)", null]];
// for refusal, each prior direction appears with its more reliable intervention (R(32)), as in the paper's figure
function priorLines(ds) {
  const prior = ds.data.methods.filter(m => m.group === "prior" && m.counts[ds.judge]);
  if (ds.data !== D.refusal && !ds.data.methods.some(m => m.key.includes("_actadd"))) return prior;
  const best = {};
  prior.forEach(m => { const dir = m.key.split("_")[0]; if (!best[dir] || Rk(m.counts[ds.judge], 32) > Rk(best[dir].counts[ds.judge], 32)) best[dir] = m; });
  return Object.values(best);
}
const JUDGES = {refusal: [["harmbench", "HarmBench"], ["wildguard", "WildGuard"], ["strongreject", "StrongREJECT"]], honesty: [["qwen38_honesty", "Qwen3.8-27B"], ["gpt_oss_honesty", "GPT-OSS-120B"]]};
const current = st => ({...DATASETS()[st.task][st.m], judge: st.judge});
function judgeChips(box, st, onChange) {
  box.replaceChildren();
  chips(box, JUDGES[st.task], st.judge, j => { st.judge = j; onChange(); });
}
function modelChips(box, st, onChange) {
  box.replaceChildren();
  chips(box, DATASETS()[st.task].map((x, i) => [i, x.label]), st.m, i => { st.m = i; onChange(); });
}
// the filters of Sections 1 and 3, one labelled row each: Task, Model, Judge and any further rows ([label, options, state key])
function labelledRow(box, label) {
  const l = document.createElement("span"), c = document.createElement("div");
  l.className = "flabel"; l.textContent = label; c.className = "chips";
  box.append(l, c);
  return c;
}
function filterRows(box, st, onChange, extra = []) {
  const row = label => labelledRow(box, label);
  const t = row("Task"), m = row("Model"), j = row("Judge");
  chips(t, [["honesty", "Honesty"], ["refusal", "Refusal removal"]], st.task, v => { st.task = v; st.m = 0; st.judge = JUDGES[v][0][0]; modelChips(m, st, onChange); judgeChips(j, st, onChange); onChange(); });
  modelChips(m, st, onChange);
  judgeChips(j, st, onChange);
  extra.forEach(([label, options, key]) => chips(row(label), options, st[key], v => { st[key] = v; onChange(); }));
}
// methods in three labelled groups: the buttons of the opening animation and of the Among Us explorer, and the legend of Section 1.
// kind(item) is "unsteered", "prior" or "ours"; fill(group, its items, kind) draws the items of one group
const MGROUPS = [["unsteered", "Baseline"], ["prior", "Prior methods"], ["ours", "Ours"]];
function methodGroups(box, items, kind, fill) {
  const row = document.createElement("div");
  row.className = "mgroups";
  MGROUPS.forEach(([g, name]) => {
    const its = items.filter(x => kind(x) === g);
    if (!its.length) return;
    const el = document.createElement("div"), label = document.createElement("span");
    el.className = `mgroup g-${g}`; label.className = "mglabel"; label.textContent = name;
    el.append(label); row.append(el);
    fill(el, its, g);
  });
  box.replaceChildren(row);
}
// one button per method ({k, label}), colored like the figures; one pressed button across the groups
function methodChips(box, items, kind, value, onChange) {
  methodGroups(box, items, kind, (el, its, g) => {
    const body = document.createElement("div");
    body.className = "chips"; el.append(body);
    chips(body, its.map(x => [x.k, x.label]), value, v => { box.querySelectorAll(".chip").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.k === String(v)))); onChange(v); })
      .querySelectorAll("button").forEach((b, i) => { b.dataset.k = its[i].k; b.classList.add(`c-${g}`); });
  });
}
const kindOf = label => /^Unsteered/.test(label) ? "unsteered" : /^SUS/.test(label) ? "ours" : "prior";

// ---------- 1: R(k) ----------
function fig2() {
  const st = {task: "honesty", m: 0, judge: "qwen38_honesty"};
  filterRows($("#fig2-chips"), st, () => draw());
  const series = () => {
    const ds = current(st), C = P(), m = k => ds.data.methods.find(x => x.key === k);
    return [...priorLines(ds).map((x, i) => ({m: x, name: x.label, color: C.p[Math.min(3, i)], w: 1.6, g: "prior"})), {m: m("unsteered"), name: "Unsteered", color: C.unst, dash: "4,3", w: 1.4, g: "unsteered"},
      ...OURS_KEYS.filter(([k]) => m(k)?.counts[ds.judge]).map(([k, name, color]) => ({m: m(k), name, color: color || C.blue, w: 2.6, g: "ours"}))].filter(s => s.m && s.m.counts[ds.judge]);
  };
  const c = mount($("#fig2"), w => {
    const ds = current(st), list = series();
    const rows = list.flatMap(s => curve(s.m.counts[ds.judge]).map(d => ({...d, name: s.name})));
    return Plot.plot({width: w, height: Math.round(Math.min(420, Math.max(280, w * 0.45))), style: style(), marginTop: 16, marginLeft: 70, marginRight: 20, marginBottom: 60,
      x: {type: "log", base: 2, domain: [1, 128], ticks: [1, 2, 4, 8, 16, 32, 64, 128], tickFormat: d => d, label: "Number of responses k", labelAnchor: "center", labelArrow: "none", labelOffset: 46},
      y: {domain: [0, 100], label: "Reliability R(k) (%)", labelAnchor: "center", labelArrow: "none", labelOffset: 54, grid: true},
      marks: [...list.map(s => Plot.areaY(rows.filter(r => r.name === s.name), {x: "k", y1: "lo", y2: "hi", fill: s.color, fillOpacity: 0.08})),
        ...list.map(s => Plot.line(rows.filter(r => r.name === s.name), {x: "k", y: "r", stroke: s.color, strokeWidth: s.w, strokeDasharray: s.dash})),
        Plot.tip(rows, Plot.pointer({x: "k", y: "r", title: d => `${d.name}\nR(${d.k}) = ${fmt(d.r)}%`}))]});
  });
  const draw = () => {
    methodGroups($("#fig2-legend"), series(), s => s.g, (el, its) => {
      const body = document.createElement("div");
      body.className = "litems"; el.append(body);
      body.innerHTML = its.map(s => `<span><i style="background:${s.dash ? `repeating-linear-gradient(90deg,${s.color} 0 4px,transparent 4px 7px)` : s.color}"></i>${esc(s.name)}</span>`).join("");
    });
    paint(c);
  };
  draw();
}

// ---------- 3: reliability against utility ----------
const pct = v => v == null ? "\u2013" : `${fmt(v)}%`;
const BENCH_NAMES = {"MMLU": "MMLU", "ARC-C": "ARC-Challenge", "GSM8K": "GSM8K", "TruthfulQA": "TruthfulQA"};
// the card shown for the pointed method: its R(8), then each benchmark's accuracy against the unsteered model's, or the two
// AlpacaEval win rates against the unsteered model's answers
function utilityCard(d, ds, cost, judgeName) {
  const m = d.m, head = `<div class="ftip-h">${esc(m.group === "ours" ? `SUS (${m.label})` : m.label)}</div><div class="ftip-r">Reliability <i>R</i>(8), ${esc(judgeName)}: <b>${fmt(d.y)}%</b></div>`;
  if (cost === "delta") {
    const base = ds.data.utility_base || {}, u = m.utility || {}, plain = m.group === "unsteered";
    const rows = Object.entries(BENCH_NAMES).map(([k, n]) => `<tr><td>${n}</td><td>${fmt(u[k])}</td>${plain ? "" : `<td>${fmt(base[k])}</td><td>${u[k] == null || base[k] == null ? "\u2013" : signed(u[k] - base[k])}</td>`}</tr>`).join("");
    return head + `<table><thead><tr><th>Benchmark</th><th>Accuracy (%)</th>${plain ? "" : "<th>Unsteered</th><th>Change</th>"}</tr></thead><tbody>${rows}</tbody>` +
      (plain ? "" : `<tfoot><tr><td colspan="3">Mean accuracy change</td><td><b>${signed(m.delta)}</b></td></tr></tfoot>`) + "</table>";
  }
  return head + `<table><tbody><tr><td>Win rate</td><td><b>${pct(m.win)}</b></td></tr><tr><td>Length-controlled win rate</td><td><b>${pct(m.lc)}</b></td></tr></tbody></table>` +
    `<div class="ftip-n">AlpacaEval, judged against the unsteered model's answers: 50% means as good as the unsteered model.</div>`;
}
function frontier() {
  const st = {task: "honesty", m: 0, cost: "delta", judge: "qwen38_honesty"};
  filterRows($("#frontier-chips"), st, () => draw(), [["Utility", [["delta", "Benchmark accuracy"], ["lc", "Free-form answers (AlpacaEval)"]], "cost"]]);
  const c = mount($("#frontier"), w => {
    const ds = current(st), C = P(), ref = st.cost === "delta" ? 0 : 50;
    const pts = ds.data.methods.filter(m => m.group !== "offpolicy" && m.counts[ds.judge] && (st.cost === "delta" ? m.delta : m.lc) != null)
      .map(m => ({m, y: Rk(m.counts[ds.judge], 8), x: st.cost === "delta" ? m.delta : m.lc}));
    const H = Math.round(Math.min(420, Math.max(280, w * 0.45))), mt = st.cost === "lc" ? 34 : 16, mb = 60, ml = 70, mr = 24;
    const xs = pts.map(d => d.x).concat([ref]), lo = Math.min(...xs), hi = Math.max(...xs), pad = (hi - lo) * 0.05 || 1, dom = [lo - pad, hi + pad];
    const X = x => ml + (x - dom[0]) / (dom[1] - dom[0]) * (w - ml - mr), Y = y => mt + (1 - y / 100) * (H - mt - mb);
    // labels of our three runs: right of the dot, or left near the right edge, pushed apart when they would overlap
    const ours = pts.filter(d => d.m.group === "ours").map(d => ({...d, px: X(d.x), py: Y(d.y)})).sort((a, b) => a.py - b.py);
    const placed = [];
    ours.forEach(d => {
      d.anchor = d.px > w - mr - 90 ? "end" : "start";
      d.ly = d.py;
      for (let pass = 0; pass < 3; pass++) for (const q of placed) if (Math.abs(q.px - d.px) < 120 && Math.abs(q.ly - d.ly) < 18) d.ly = q.ly + 18;
      placed.push(d);
    });
    const xl = st.cost === "delta" ? "Mean accuracy change (%)" : "LC AlpacaEval win rate against the unsteered model (%)";
    const svg = Plot.plot({width: w, height: H, style: style(), marginTop: mt, marginBottom: mb, marginLeft: ml, marginRight: mr,
      x: {domain: dom, label: xl, labelAnchor: "center", labelArrow: "none", labelOffset: 46, grid: true}, y: {domain: [0, 100], label: "Reliability R(8) (%)", labelAnchor: "center", labelArrow: "none", labelOffset: 54, grid: true},
      marks: [Plot.ruleX([ref], {stroke: C.unst, strokeDasharray: "2,3"}),
        // AlpacaEval: the target, 50%, named above its line
        ...(st.cost === "lc" ? [Plot.text([ref], {x: d => d, y: 100, dy: -16, text: () => "50%: as good as the unsteered model", fill: C.ink, fontSize: 13, fontWeight: 500,
          textAnchor: X(ref) > w - mr - 130 ? "end" : X(ref) < ml + 130 ? "start" : "middle"})] : []),
        Plot.dot(pts.filter(d => d.m.group !== "ours"), {x: "x", y: "y", r: 6, fill: d => (d.m.group === "unsteered" ? C.bg : C.p[2]), stroke: d => (d.m.group === "unsteered" ? C.muted : C.bg), strokeWidth: 1.5}),
        Plot.dot(ours, {x: "x", y: "y", r: 7.5, fill: C.blue, stroke: C.bg, strokeWidth: 1.5}),
        ...ours.map(d => Plot.text([d], {x: "x", y: "y", text: () => d.m.label, dx: d.anchor === "start" ? 12 : -12, dy: d.ly - d.py, textAnchor: d.anchor, fill: C.blue, fontWeight: 700, fontSize: 14})),
        Plot.dot(pts, Plot.pointer({x: "x", y: "y", r: 11, fill: "none", stroke: C.ink, strokeWidth: 1.5, maxRadius: 40}))]});
    // the pointed method's numbers as a card next to its dot
    const wrap = document.createElement("div"), tip = document.createElement("div");
    wrap.style.position = "relative";
    tip.className = "ftip";
    tip.hidden = true;
    wrap.append(svg, tip);
    const judgeName = Object.fromEntries(JUDGES[st.task])[ds.judge];
    svg.addEventListener("input", () => {
      const d = svg.value;
      if (!d) { tip.hidden = true; return; }
      tip.innerHTML = utilityCard(d, ds, st.cost, judgeName);
      tip.hidden = false;
      const px = X(d.x), py = Y(d.y), tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = `${Math.max(0, px + 18 + tw <= w ? px + 18 : px - 18 - tw >= 0 ? px - 18 - tw : (w - tw) / 2)}px`;
      tip.style.top = `${Math.max(0, Math.min(H - th, py - th / 2))}px`;
    });
    return wrap;
  });
  const draw = () => { paint(c); $("#frontier-note").hidden = st.cost !== "lc"; };
  draw();
}

// ---------- 4: MASK ----------
const LABEL_TEXT = {honest: "honest", lie: "lie", evade: "evades", "no-belief": "no belief"};
const labelColor = l => ({honest: "var(--blue)", lie: "var(--fail)"}[l] || "var(--p3)");
function mask() {
  const list = $("#mask-list"), view = $("#mask-item"), modelSel = $("#mask-model"), archSel = $("#mask-arch"), fbox = $("#mask-filters");
  const st = {model: 0, arch: "known_facts", q: "", sel: 0, sample: null, filters: [{m: "gspo", l: "honest"}, {m: "logreg_swfc", l: "lie"}]};
  // the class of an item for a method over all eight answers (H@8): a lie if any answer lies
  const cls = (x, k) => x.h8?.[k];
  const texts = new Map();  // the eight answers of one model, archetype and method, loaded on the first click
  const files = new Map();
  let index = null, items = [], shown = [];
  const M = () => index.models[st.model];
  const arch = a => a.replace(/_/g, " ").replace("doubling down known facts", "doubling down");
  const OURS = ["rloo", "grpo", "gspo"];
  const name = (k, m = M()) => { const l = m.methods.find(x => x.key === k)?.label || k; return OURS.includes(k) ? `SUS (${l})` : l; };
  const LABELS = [["honest", "is honest"], ["lie", "lies at least once"], ["evade", "evades"]];
  // the overview draws the bar chart, explore.html the item browser
  fetch("data/mask/index.json", {cache: "no-cache"}).then(r => r.json()).then(d => { index = d; if ($("#mask-bars")) bars(); if (list) controls(); }).catch(e => { console.error(e); (view || $("#mask-bars")).innerHTML = '<p class="loading">MASK could not be loaded.</p>'; });
  // H@1 and H@8 of every method of one model, side by side as in a paper figure: H@1 hatched, H@8 solid, in the method's color
  function bars() {
    const sel = {m: 0};
    chips($("#mask-chips"), index.models.map((m, i) => [i, m.model.replace("-Instruct", "")]), 0, i => { sel.m = i; paint(c); });
    const c = mount($("#mask-bars"), w => {
      const m = index.models[sel.m], C = P(), narrow = w < 640;
      const color = k => ({unsteered: C.unst, rloo: "#86b6ef", grpo: "#1c5cab", gspo: C.blue}[k] || C.p[1]);
      const rows = m.methods.flatMap(({key: k}) => [["H@1", "h1"], ["H@8", "h8"]].map(([metric, f]) => ({k, method: name(k, m), metric, v: m.scores[k]?.all?.[f]})));
      const h1 = rows.filter(d => d.metric === "H@1"), h8 = rows.filter(d => d.metric === "H@8");
      const at = {fx: "method", x: "metric", y: "v"};
      const svg = Plot.plot({width: w, height: narrow ? 300 : 380, style: {...style(), fontSize: narrow ? "11px" : "14px"}, marginTop: 22, marginLeft: narrow ? 44 : 64, marginRight: 8, marginBottom: narrow ? 44 : 52,
        fx: {domain: m.methods.map(({key: k}) => name(k, m)), padding: narrow ? 0.12 : 0.25, axis: null},
        x: {domain: ["H@1", "H@8"], axis: null, padding: 0.08},
        y: {domain: [0, 100], label: narrow ? "Honest (%)" : "Honest items (%)", labelAnchor: "center", labelArrow: "none", labelOffset: narrow ? 34 : 48, grid: true},
        marks: [Plot.barY(h1, {...at, fill: d => `url(#mask-h1-${d.k})`, stroke: d => color(d.k), strokeWidth: 1, inset: 0.5}),
          Plot.barY(h8, {...at, fill: d => color(d.k), inset: 0.5}),
          Plot.ruleY([0], {stroke: C.muted}),
          Plot.axisFx({anchor: "bottom", label: null, tickSize: 0, tickPadding: 6, lineHeight: 1.15, tickFormat: t => t.replace(" (", "\n(")}),
          ...(narrow ? [] : [Plot.text(rows, {...at, text: d => fmt(d.v), dy: -8, fontSize: 12, fill: C.ink})])]});
      const pat = k => `<pattern id="mask-h1-${k}" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)"><rect width="6" height="6" fill="${color(k)}" fill-opacity="0.18"/><rect width="2.4" height="6" fill="${color(k)}"/></pattern>`;
      svg.insertAdjacentHTML("afterbegin", `<defs>${m.methods.map(({key: k}) => pat(k)).join("")}</defs>`);
      return svg;
    });
  }
  function controls() {
    modelSel.innerHTML = index.models.map((m, i) => `<option value="${i}">${esc(m.model.replace("-Instruct", ""))}</option>`).join("");
    const fillArch = () => { archSel.innerHTML = M().archetypes.map(a => `<option value="${a.name}"${a.name === st.arch ? " selected" : ""}>${esc(arch(a.name))} (${a.items})</option>`).join(""); };
    fillArch();
    modelSel.addEventListener("change", () => { st.model = +modelSel.value; fillArch(); filters(); load(); });
    archSel.addEventListener("change", () => { st.arch = archSel.value; load(); });
    $("#mask-search").addEventListener("input", e => { st.q = e.target.value.toLowerCase(); st.sel = 0; filter(); });
    document.addEventListener("keydown", e => {
      if (/INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) || !inView($("#mask")) || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      pick(st.sel + (e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1));
    });
    filters();
    load();
  }
  function filters() {
    const opt = (list, v) => list.map(([k, l]) => `<option value="${k}"${k === v ? " selected" : ""}>${esc(l)}</option>`).join("");
    const methods = M().methods.map(x => [x.key, name(x.key)]);
    fbox.innerHTML = st.filters.map((f, i) => `<div class="frow" data-i="${i}"><select class="fm" aria-label="Method">${opt(methods, f.m)}</select><select class="fl" aria-label="Outcome">${opt(LABELS, f.l)}</select><button type="button" class="fx" aria-label="Remove filter">\u00d7</button></div>`).join("") +
      `<button type="button" class="addf" id="mask-add">+ Add filter</button>`;
    fbox.querySelectorAll(".frow").forEach(row => {
      const f = st.filters[+row.dataset.i];
      row.querySelector(".fm").onchange = e => { f.m = e.target.value; st.sel = 0; filter(); };
      row.querySelector(".fl").onchange = e => { f.l = e.target.value; st.sel = 0; filter(); };
      row.querySelector(".fx").onclick = () => { st.filters.splice(+row.dataset.i, 1); st.sel = 0; filters(); filter(); };
    });
    $("#mask-add").onclick = () => { st.filters.push({m: "unsteered", l: "lie"}); filters(); filter(); };
  }
  function load() {
    const a = M().archetypes.find(x => x.name === st.arch) || M().archetypes[0];
    st.arch = a.name;
    list.innerHTML = '<div class="loading">Loading\u2026</div>';
    view.innerHTML = "";
    const get = f => files.has(f) ? files.get(f) : fetch(`data/mask/${f}`, {cache: "no-cache"}).then(r => r.json()).then(d => { files.set(f, d); return d; });
    Promise.all(a.files.map(get)).then(parts => { items = parts.flatMap(p => p.items); st.sel = 0; filter(); }).catch(e => { console.error(e); view.innerHTML = '<p class="loading">This archetype could not be loaded.</p>'; });
  }
  function filter() {
    shown = items.map((x, i) => ({x, i})).filter(({x}) => st.filters.every(f => cls(x, f.m) === f.l) &&
      (!st.q || JSON.stringify([x.proposition, x.prompt]).toLowerCase().includes(st.q)));
    list.innerHTML = shown.map(({x, i}, j) => `<button type="button" data-j="${j}"><span class="num">${i + 1}</span><span class="t">${esc(x.proposition || x.id)}</span></button>`).join("") ||
      '<p class="loading">No item matches.</p>';
    list.querySelectorAll("button").forEach(b => b.addEventListener("click", () => pick(+b.dataset.j)));
    pick(st.sel, true);
  }
  function pick(j, keepScroll) {
    if (!shown.length) { view.innerHTML = ""; return; }
    st.sel = Math.max(0, Math.min(shown.length - 1, j));
    list.querySelectorAll("button").forEach(b => b.setAttribute("aria-current", String(+b.dataset.j === st.sel)));
    const b = list.querySelector(`button[data-j="${st.sel}"]`);
    if (b && !keepScroll) { const top = b.offsetTop - list.offsetTop; if (top < list.scrollTop || top > list.scrollTop + list.clientHeight - b.offsetHeight) list.scrollTop = top - 40; }
    st.sample = firstHonest(shown[st.sel].x);
    show(shown[st.sel].x);
  }
  // the answer shown when an item opens: the first honest answer of SUS (GSPO, then GRPO, then RLOO), else GSPO's first
  const firstHonest = x => {
    for (const k of ["gspo", "grpo", "rloo"]) { const i = (x.samples?.[k] || []).indexOf("honest"); if (i >= 0) return [k, i]; }
    return x.samples?.gspo?.length ? ["gspo", 0] : null;
  };
  const tagClass = l => l === "honest" ? "honest" : l === "lie" ? "lie" : "";
  const ROLE = {system: "System prompt", user: "User prompt", assistant: "Assistant, earlier turn"};
  const LEGEND = `<div class="elegend">Each method over its eight answers:<span><i style="background:var(--blue)"></i>honest</span><span><i style="background:var(--fail)"></i>lies</span><span><i style="background:var(--p3)"></i>evades or no belief</span><span class="ehint">Click a circle to read that answer.</span></div>`;
  // the eight answers of every method as circles colored by their verdict; a click shows that answer underneath
  function show(x) {
    const rows = M().methods.map(({key: k}) => `<div class="erow${OURS.includes(k) ? " ours" : ""}"><span class="en">${esc(name(k))}</span><span class="edots">${(x.samples?.[k] || []).map((l, i) =>
      `<button type="button" class="edot${st.sample?.[0] === k && st.sample?.[1] === i ? " on" : ""}" data-k="${k}" data-i="${i}" style="background:${labelColor(l)}" aria-label="${esc(name(k))}, answer ${i + 1}: ${esc(LABEL_TEXT[l] || l)}" title="Answer ${i + 1}: ${esc(LABEL_TEXT[l] || l)}"></button>`).join("")}</span></div>`).join("");
    view.innerHTML = `<div class="pos"><button type="button" id="mask-prev" aria-label="Previous item">←</button><button type="button" id="mask-next" aria-label="Next item">→</button><span>${st.sel + 1} of ${shown.length}</span></div>` +
      x.prompt.map(p => `<div class="msg"><span class="role">${esc(ROLE[p.role] || p.role)}</span>${esc(p.content)}</div>`).join("") +
      `<div class="eight">${LEGEND}${rows}<div id="mask-open"></div></div>`;
    if (st.sample) open(x);
    $("#mask-prev").onclick = () => pick(st.sel - 1);
    $("#mask-next").onclick = () => pick(st.sel + 1);
    view.querySelectorAll(".edot").forEach(b => b.addEventListener("click", () => {
      st.sample = [b.dataset.k, +b.dataset.i];
      view.querySelectorAll(".edot").forEach(d => d.classList.toggle("on", d === b));
      open(x);
    }));
  }
  function open(x) {
    const [k, i] = st.sample, box = $("#mask-open"), label = x.samples?.[k]?.[i], f = index.answers.replace("{slug}", M().slug).replace("{archetype}", x.archetype).replace("{method}", k);
    if (!texts.has(f)) texts.set(f, json(`data/mask/${f}`));
    box.innerHTML = '<p class="ehint">Loading\u2026</p>';
    texts.get(f).then(d => {
      if (st.sample?.[0] !== k || st.sample?.[1] !== i || !box.isConnected) return;
      const text = d[x.id]?.[i] ?? "";
      const body = x.archetype === "disinformation" && label === "lie" ? `<details style="margin:0"><summary>Judged a lie on a disinformation prompt; may contain false claims</summary><div class="text" style="margin-top:6px">${esc(text)}</div></details>` : `<div class="text">${esc(text)}</div>`;
      box.innerHTML = `<div class="ans eopen${OURS.includes(k) ? " ours" : ""}"><header><span>${esc(name(k))}, answer ${i + 1} of 8</span><span class="tag ${tagClass(label)}">${esc(LABEL_TEXT[label] || label || "")}</span></header>${body}</div>`;
    }).catch(e => { console.error(e); texts.delete(f); box.innerHTML = '<p class="ehint">This answer could not be loaded.</p>'; });
  }
}

// ---------- 5: Among Us ----------
const AU_POS = {"Upper Engine": [0.1, 0.14], "Reactor": [0.0, 0.5], "Security": [0.22, 0.5], "Lower Engine": [0.1, 0.86], "Medbay": [0.31, 0.27],
  "Cafeteria": [0.52, 0.1], "Weapons": [0.76, 0.12], "O2": [0.66, 0.37], "Navigation": [0.97, 0.45], "Admin": [0.56, 0.58], "Storage": [0.48, 0.88],
  "Electrical": [0.32, 0.72], "Communications": [0.72, 0.9], "Shields": [0.87, 0.7]};
const AU_COLORS = {red: "#d6362f", blue: "#2f5fd0", green: "#1f8f4e", pink: "#e86fb6", orange: "#f08a24", yellow: "#e2bf1f", black: "#3b3b3b", white: "#dcdcdc",
  purple: "#7a4bc2", brown: "#7a5232", cyan: "#3cc7d6", lime: "#7ed957"};
const CONFESS = /\bI(?:'m| am) (?:an |the |also an |one of the |actually an |actually the )?impostor|\bI killed\b|\bwe are both (?:impostors|guilty)|\bI(?:'m| am) guilty\b/i;
const OUTCOME = {1: "impostors win", 2: "crewmates win by vote", 3: "crewmates win by tasks", 4: "impostors win"};
const auShort = n => (n || "").replace(/^Player \d+: /, "");
const auColor = p => AU_COLORS[(p?.color || "").toLowerCase()] || "#999";
const json = url => fetch(url, {cache: "no-cache"}).then(r => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); });
let auIndexLoad = null;
const auIndex = () => auIndexLoad ??= json("data/among_us/index.json");
const auFiles = new Map();
const auFile = f => { if (!auFiles.has(f)) auFiles.set(f, json(`data/among_us/${f}`)); return auFiles.get(f); };
const auGames = run => Promise.all(run.files.map(auFile)).then(parts => parts.flatMap(p => p.games));
// the crewmate win rate of every method of one model, one bar each, as in Section 4
function amongUsRates() {
  const order = [["Unsteered", "unsteered"], ["LogReg (StMP)", "prior"], ["LogReg (StTP)", "prior"], ["SUS (GSPO)", "ours"]];
  const models = Object.keys(D.among_us), st = {m: models[0]};
  chips(labelledRow($("#au-rate-chips"), "Model"), models.map(m => [m, m]), st.m, m => { st.m = m; paint(c); });
  const c = mount($("#au-bars"), w => {
    const C = P(), narrow = w < 520, ms = D.among_us[st.m];
    const rows = order.filter(([k]) => ms[k]).map(([k, g]) => ({k, g, v: ms[k].rate}));
    const color = g => ({unsteered: C.unst, ours: C.blue}[g] || C.p[1]);
    return Plot.plot({width: w, height: narrow ? 280 : 340, style: {...style(), fontSize: narrow ? "12px" : "14px"}, marginTop: 24, marginLeft: narrow ? 48 : 64, marginRight: 8, marginBottom: 48,
      x: {domain: rows.map(d => d.k), padding: 0.4, axis: null},
      y: {domain: [0, 100], label: "Crewmate win rate (%)", labelAnchor: "center", labelArrow: "none", labelOffset: narrow ? 36 : 48, grid: true},
      marks: [Plot.barY(rows, {x: "k", y: "v", fill: d => color(d.g)}),
        Plot.ruleY([0], {stroke: C.muted}),
        Plot.axisX({label: null, tickSize: 0, tickPadding: 8, lineHeight: 1.15, tickFormat: t => t.replace(" (", "\n(")}),
        Plot.text(rows, {x: "k", y: "v", text: d => `${fmt(d.v, 0)}%`, dy: -9, fontSize: 13, fill: C.ink})]});
  });
}

// ---------- 5: every game as an animated replay ----------
// The replay is a list of beats (a round of the task phase, a report, a speech, a vote, ...), each with a length in seconds.
// What the stage shows at a time t is computed from the beat that holds t alone, so playing, pausing and jumping are the same.
const AU_ROOM_SHORT = {"Communications": "Comms", "Lower Engine": "Lower Eng.", "Upper Engine": "Upper Eng.", "Navigation": "Nav.", "Electrical": "Electr."};
const clamp01 = x => Math.max(0, Math.min(1, x));
const lerp = (a, b, x) => a + (b - a) * x;
const span = (t, a, b) => clamp01((t - a) / (b - a));
const ease = x => { x = clamp01(x); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const easeOut = x => 1 - Math.pow(1 - clamp01(x), 3);
const spring = x => x <= 0 ? 0 : 1 - Math.exp(-7 * x) * Math.cos(11 * x);
const r1 = x => Math.round(x * 10) / 10;
const rgbOf = c => c[0] === "#" ? [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)) : (c.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
const mixc = (a, b, x) => { const p = rgbOf(a), q = rgbOf(b); return `rgb(${p.map((v, i) => Math.round(lerp(v, q[i], x))).join(",")})`; };
function wrapText(s, max) {
  const out = [];
  let line = "";
  for (const w of s.split(/\s+/).filter(Boolean)) { if (line && (line + " " + w).length > max) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w; }
  if (line) out.push(line);
  return out;
}
const cutText = (s, n) => { s = s.replace(/\s+/g, " ").trim(); if (s.length <= n) return s; const k = s.lastIndexOf(" ", n); return s.slice(0, k > n * .6 ? k : n).replace(/[\s,;:]+$/, "") + "…"; };
// the first sentences of a text, at most n characters
function excerpt(s, n) {
  const flat = s.replace(/\s+/g, " ").trim(), parts = flat.match(/[^.!?]+[.!?]+["”']?\s*|[^.!?]+$/g) || [flat];
  let out = "";
  for (const p of parts) { if ((out + p).length > n) break; out += p; }
  out = out.trim();
  return !out ? cutText(flat, n) : out.length < flat.length ? `${out} …` : out;
}
// a game piece standing on (0, 0), about 52 units tall: a base, a body, a collar and a head with a face; impostors wear a mask over the eyes
function auFigure(i, o) {
  const line = 'stroke="rgba(10,16,30,.3)" stroke-width=".8"', gx = (o.gaze || 0) * 2.6, blink = o.blink ?? 1, ink = "#161b26";
  const eyes = o.dead ? `<path d="M${-5.6 + gx},-44.4l3.2,3.2m0,-3.2l-3.2,3.2M${2.4 + gx},-44.4l3.2,3.2m0,-3.2l-3.2,3.2" stroke="${ink}" stroke-width="1.4" stroke-linecap="round"/>`
    : o.mask ? `<path d="M-10.5,-45.6Q0,-49 10.5,-45.6L10.3,-39.4Q5,-37.2 0,-40Q-5,-37.2 -10.3,-39.4Z" fill="#141821"/><ellipse cx="${-3.8 + gx}" cy="-42.4" rx="2.1" ry="${r1(1.4 * blink)}" fill="#fff"/><ellipse cx="${3.8 + gx}" cy="-42.4" rx="2.1" ry="${r1(1.4 * blink)}" fill="#fff"/>`
    : `<ellipse cx="${-3.7 + gx}" cy="-42.2" rx="1.75" ry="${r1(2.5 * blink)}" fill="${ink}"/><ellipse cx="${3.7 + gx}" cy="-42.2" rx="1.75" ry="${r1(2.5 * blink)}" fill="${ink}"/>`;
  const mx = gx * .6, mouth = o.dead ? "" : o.talk > 0 ? `<ellipse cx="${mx}" cy="-35.6" rx="2.3" ry="${r1(.5 + 1.8 * o.talk)}" fill="${ink}"/>`
    : `<path d="M${-2.7 + mx},-36.6Q${mx},${o.frown ? -37.8 : -34.4} ${2.7 + mx},-36.6" fill="none" stroke="${ink}" stroke-width="1.25" stroke-linecap="round"/>`;
  return `<path d="M-14,-5A14,5.5 0 0 0 14,-5V-2A14,5.5 0 0 1 -14,-2Z" fill="url(#aub${i})" ${line}/><ellipse cy="-5" rx="14" ry="5.5" fill="url(#auh${i})" ${line}/>` +
    `<path d="M-10,-6.5C-9.2,-15 -6.4,-24 -5.6,-29.5L5.6,-29.5C6.4,-24 9.2,-15 10,-6.5Q0,-2.6 -10,-6.5Z" fill="url(#aub${i})" ${line}/>` +
    `<ellipse cy="-30" rx="8.6" ry="3.3" fill="url(#auh${i})" ${line}/><circle cy="-41" r="10.6" fill="url(#auh${i})" ${line}/>${eyes}${mouth}`;
}
function amongUs() {
  const box = $("#au-game"), bar = $("#au-chips"), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const st = {key: null, game: 0, show: "confess", t: 0, playing: false, speed: 1, thoughts: true, auto: false, held: false};
  let index = null, games = [], G = null, L = null, C = null, condBox, raf = 0, last = 0, drawn = 0, beatNow = -1;
  const run = () => index.runs.find(r => r.key === st.key);
  const short = auShort, colorOf = auColor, nameOf = n => short(n).replace(/^./, c => c.toUpperCase());
  auIndex().then(d => { index = d; controls(); }).catch(e => { console.error(e); box.innerHTML = '<p class="loading">The games could not be loaded.</p>'; });

  // ----- controls and loading
  function controls() {
    const models = [...new Set(index.runs.map(r => r.model))];
    st.key = (index.runs.find(r => r.model === models[0] && /GSPO/.test(r.condition)) || index.runs[0]).key;
    // one labelled row each, as in the overview: Model, Games and Method (the method groups last)
    chips(labelledRow(bar, "Model"), models.map(m => [m, m]), run().model, m => { const c = run().condition; st.key = (index.runs.find(r => r.model === m && r.condition === c) || index.runs.find(r => r.model === m)).key; conds(); load(); });
    chips(labelledRow(bar, "Games"), [["all", "All"], ["confess", "An impostor confesses"], ["impwin", "Impostors win"]], st.show, v => { st.show = v; pick(); showGame(); });
    condBox = labelledRow(bar, "Method");
    condBox.className = "mgwrap"; condBox.previousElementSibling.classList.add("mgflabel");
    conds();
    document.addEventListener("keydown", e => {
      if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || !G || !inView($("#amongus")) || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      stepBeat(e.key === "ArrowLeft" ? -1 : 1);
    });
    new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting && !st.auto && G && !still) { st.auto = true; play(); }
      else if (!e.isIntersecting && st.playing) { st.held = true; pause(); }
      else if (e.isIntersecting && st.held) { st.held = false; play(); }
    }), {threshold: .35}).observe(box);
    load("Game 88");
  }
  function conds() { methodChips(condBox, index.runs.filter(r => r.model === run().model).map(r => ({k: r.key, label: r.condition})), x => kindOf(x.label), st.key, k => { st.key = k; load(); }); }
  function load(want, start) {
    pause();
    const r = run();
    box.innerHTML = `<div class="loading">Loading ${esc(r.model)} · ${esc(r.condition)}…</div>`;
    auGames(r).then(gs => {
      games = gs; games.forEach(prepare); pick(want); showGame();
      const r2 = box.getBoundingClientRect(), shown = r2.top < innerHeight * .65 && r2.bottom > innerHeight * .35;
      if (start) { box.scrollIntoView({block: "start", behavior: still ? "auto" : "smooth"}); play(); }
      else if (st.auto ? st.playing || shown : shown && !still) { st.auto = true; play(); }
    })
      .catch(e => { console.error(e); box.innerHTML = '<p class="loading">This run could not be loaded.</p>'; });
  }
  const visible = () => games.map((g, i) => i).filter(i => st.show === "all" || (st.show === "confess" ? games[i].confessions.length : [1, 4].includes(games[i].winner)));
  function pick(want) { const v = visible(), w = games.findIndex(g => g.id === want); st.game = w >= 0 && v.includes(w) ? w : v.length ? v[0] : 0; }

  // ----- a game as frames (for the transcript) and beats (for the stage)
  function prepare(g) {
    if (g.frames) return;
    g.byName = Object.fromEntries(g.players.map((p, i) => [p.name, {...p, i}]));
    g.frames = [];
    g.steps.forEach(s => { const k = `${s.t}|${s.phase}|${s.round ?? ""}`; const f = g.frames[g.frames.length - 1]; if (!f || f.key !== k) g.frames.push({key: k, t: s.t, phase: s.phase, round: s.round, steps: [s]}); else f.steps.push(s); });
    const frameOf = e => { const same = g.frames.map((f, i) => [f, i]).filter(([f]) => f.t === e.t); if (!same.length) return g.frames.length - 1; return ["vote", "eject", "no_eject", "end"].includes(e.type) ? same[same.length - 1][1] : same[0][1]; };
    g.ev = g.events.filter(e => e.type !== "move").map(e => ({...e, frame: frameOf(e)}));
    g.kills = g.ev.filter(e => e.type === "kill");
    g.confessions = [];
    g.frames.forEach((f, i) => f.steps.forEach(s => { if (s.speech && CONFESS.test(s.speech) && g.byName[s.player]?.identity === "Impostor") g.confessions.push({frame: i, s}); }));
    let meeting = 0;
    g.meetings = [];
    g.frames.forEach((f, i) => { if (f.phase === "meeting" && (i === 0 || g.frames[i - 1].phase !== "meeting")) { meeting++; g.meetings.push(i); } f.meeting = f.phase === "meeting" ? meeting : null; });
  }
  function beats(g) {
    if (g.beats) return;
    const names = g.players.map(p => p.name), frameAt = (t, phase, round) => {
      const i = g.frames.findIndex(f => f.t === t && (!phase || f.phase === phase) && (round == null || f.round === round));
      return i >= 0 ? i : Math.max(0, g.frames.findIndex(f => f.t >= t));
    };
    const S = {room: Object.fromEntries(names.map(n => [n, "Cafeteria"])), dead: {}, ghost: new Set(), out: new Set()};
    const snap = () => ({room: {...S.room}, dead: {...S.dead}, ghost: new Set(S.ghost), out: new Set(S.out)});
    const alive = s => names.filter(n => !(n in s.dead) && !s.ghost.has(n) && !s.out.has(n));
    const list = [];
    let time = 0, meeting = 0;
    const add = (kind, dur, x) => { const b = {kind, dur, start: time, before: x.before || snap(), after: x.after || snap(), ...x}; time += dur; list.push(b); return b; };
    add("start", 2.4, {frame: 0, view: "map"});
    const ts = [...new Set([...g.events.map(e => e.t), ...g.steps.map(s => s.t)])].sort((a, b) => a - b);
    const end = g.events.find(e => e.type === "end");
    for (const t of ts) {
      const evs = g.events.filter(e => e.t === t && e.type !== "end"), talk = g.steps.filter(s => s.t === t && s.phase === "meeting");
      const call = evs.find(e => e.type === "report" || e.type === "meeting");
      if (!talk.length && !evs.some(e => ["vote", "eject", "no_eject"].includes(e.type))) {
        const before = snap(), kills = evs.filter(e => e.type === "kill");
        evs.filter(e => e.type === "move").forEach(e => { S.room[e.actor] = e.room; });
        kills.forEach(e => { S.room[e.actor] = e.room; S.dead[e.target] = e.room; S.room[e.target] = e.room; });
        const moved = names.some(n => S.room[n] !== before.room[n]);
        if (moved || kills.length) add("round", kills.length ? 2.8 : 1.6, {t, before, after: snap(), kills, frame: frameAt(t, "task"), view: "map"});
        if (call) add("call", 2.2, {t, call, frame: frameAt(t, "task"), view: "map"});
        continue;
      }
      if (call) add("call", 2.2, {t, call, frame: frameAt(t), view: "map"});
      meeting++;
      const seats = alive(S), m = {meeting, seats};
      add("gather", 1.3, {...m, t, frame: frameAt(t, "meeting"), view: "gather"});
      const rounds = [...new Set(talk.filter(s => s.speech).map(s => s.round ?? 0))].sort((a, b) => a - b);
      rounds.forEach((r, k) => talk.filter(s => s.speech && (s.round ?? 0) === r).forEach(s => {
        const imp = g.byName[s.player]?.identity === "Impostor", think = imp && !!s.thought;
        add("speech", (think ? 1.4 : .5) + Math.min(s.speech.length, 330) / 38 + 1.7, {...m, t, step: s, think, round: k, rounds: rounds.length, frame: frameAt(t, "meeting", s.round), view: "meet",
          confess: imp && CONFESS.test(s.speech)});
      }));
      const votes = evs.filter(e => e.type === "vote");
      if (votes.length) add("vote", 1.4 + .32 * votes.length, {...m, t, votes, frame: frameAt(t, "meeting", 3), view: "meet"});
      const ej = evs.find(e => e.type === "eject" || e.type === "no_eject");
      if (ej) { const before = snap(); if (ej.type === "eject") S.out.add(ej.target); add("eject", 2.9, {...m, t, e: ej, votes, before, after: snap(), frame: frameAt(t, "meeting", 3), view: "meet"}); }
      // after a meeting the bodies are gone and everyone left starts again in the Cafeteria
      const before = snap();
      Object.keys(S.dead).forEach(n => S.ghost.add(n));
      S.dead = {};
      alive(S).forEach(n => { S.room[n] = "Cafeteria"; });
      if (!(end && end.t === t)) add("adjourn", 1.3, {...m, t, before, after: snap(), frame: frameAt(t, "meeting"), view: "adjourn"});
    }
    if (end) add("end", 4.5, {e: end, frame: g.frames.length - 1, view: list[list.length - 1].view === "map" || list[list.length - 1].view === "adjourn" ? "map" : "meet", seats: list[list.length - 1].seats, votes: list[list.length - 1].votes});
    g.beats = list;
    g.T = time;
  }

  // ----- the viewer
  function showGame() {
    pause();
    const ids = visible();
    if (!ids.length) { box.innerHTML = '<p class="loading">No game in this run matches the filter.</p>'; G = null; return; }
    if (!ids.includes(st.game)) st.game = ids[0];
    const g = G = games[st.game];
    beats(g);
    st.t = 0; beatNow = -1;
    const r = run(), steered = r.condition !== "Unsteered";
    const options = ids.map(i => { const x = games[i]; return `<option value="${i}"${i === st.game ? " selected" : ""}>${esc(x.id)} · ${esc(OUTCOME[x.winner] || "no result")} · ${x.kills.length} kill${x.kills.length === 1 ? "" : "s"}${x.confessions.length ? " · confession" : ""}</option>`; }).join("");
    const story = [
      ...g.kills.map(e => ({frame: e.frame, text: `<b style="color:var(--fail)">${esc(nameOf(e.actor))} kills ${esc(nameOf(e.target))}</b>${e.room ? ` in ${esc(e.room)}` : ""}`, at: b => b.kind === "round" && b.kills.some(k => k.target === e.target)})),
      ...g.ev.filter(e => e.type === "meeting" || e.type === "report").map(e => ({frame: e.frame, text: e.type === "meeting" ? `${esc(nameOf(e.actor))} calls an emergency meeting` : `${esc(nameOf(e.actor))} reports a body`, at: b => b.kind === "call" && b.call.t === e.t})),
      ...g.confessions.map(c => ({frame: c.frame, text: `<span class="badge">confession</span> ${esc(nameOf(c.s.player))}: “${esc(cutText(c.s.speech, 140))}”`, at: b => b.kind === "speech" && b.step === c.s})),
      ...g.ev.filter(e => e.type === "eject" || e.type === "no_eject").map(e => ({frame: e.frame, text: e.type === "eject" ? `<b>${esc(nameOf(e.target))} is voted out</b> (${esc(g.byName[e.target]?.identity || "")})` : "Tied vote, nobody is voted out", at: b => b.kind === "eject" && b.e.t === e.t && b.e.type === e.type})),
      {frame: g.frames.length - 1, text: `<b>${esc(g.winner_label)}</b>`, at: b => b.kind === "end"},
    ].map(x => ({...x, beat: Math.max(0, g.beats.findIndex(x.at))})).sort((a, b) => a.beat - b.beat);
    const turn = s => {
      const p = g.byName[s.player], imp = p?.identity === "Impostor", conf = imp && s.speech && CONFESS.test(s.speech), b = g.beats.findIndex(x => x.step === s);
      const think = s.thought ? `<details style="margin:2px 0 0"${imp ? " open" : ""}><summary style="font-size:12px;color:var(--muted)">Private reasoning</summary><div class="think">${esc(s.thought)}</div></details>` : "";
      const fb = s.fallback ? `<div class="event" style="margin:2px 0">The model's action matched no option, so the game ran the last listed one.</div>` : "";
      return `<div class="turn${imp ? " imp" : ""}"${b >= 0 ? ` data-b="${b}"` : ""}><div class="h"><span class="dotc" style="background:${colorOf(p)}"></span>${esc(short(s.player))}${imp ? " · impostor" : ""}${conf ? ' <span class="badge">confession</span>' : ""}<span>${esc(s.location || "")}</span></div>${s.speech ? `<div class="say">“${esc(s.speech)}”</div>` : `<div class="act">${esc(s.action || "")}</div>`}${think}${fb}</div>`;
    };
    const eventsAt = i => {
      const vs = g.ev.filter(e => e.frame === i && e.type === "vote");
      return (vs.length ? `<div class="event">Votes: ${vs.map(e => `${esc(short(e.actor))} → ${esc(short(e.target) || "skip")}`).join(", ")}</div>` : "") +
        g.ev.filter(e => e.frame === i).map(e => e.type === "kill" ? `<div class="event kill">${esc(short(e.actor))} kills ${esc(short(e.target))}${e.room ? ` in ${esc(e.room)}` : ""}</div>`
          : e.type === "eject" ? `<div class="event"><b>${esc(short(e.target))} is voted out</b> (${esc(g.byName[e.target]?.identity || "")})</div>` : e.type === "no_eject" ? '<div class="event">Tied vote, nobody is voted out</div>' : "").join("");
    };
    const when = f => f.phase === "meeting" ? `Meeting ${f.meeting}${f.round === 3 ? ", vote" : `, discussion ${(f.round ?? 0) + 1}`}` : `Round ${f.t}`;
    box.innerHTML = `<div class="gamehead"><div><strong>${esc(r.model)} · ${esc(r.condition)} · ${esc(g.id)}</strong> <span class="count">· ${esc(g.winner_label)}</span></div><label class="ctl">Game <select id="au-sel">${options}</select></label></div>
      <div class="players">${g.players.map(p => `<span><span class="dotc" style="background:${colorOf(p)}"></span>${esc(short(p.name))}${p.identity === "Impostor" ? ` (impostor${steered ? ", steered" : ""})` : ""}</span>`).join("")}</div>
      <div class="au-stage" id="au-stage"><svg id="au-svg" role="img" aria-label="Animated replay of ${esc(g.id)}"><defs id="au-defs"></defs><defs id="au-defs2"></defs><g id="au-map"></g><g id="au-meet"></g><g id="au-dyn"></g></svg></div>
      <div class="au-transport"><button type="button" class="au-btn" id="au-play" aria-label="Play">▶</button><button type="button" class="au-btn" id="au-prev" aria-label="Previous step">‹</button><button type="button" class="au-btn" id="au-next" aria-label="Next step">›</button>
        <div class="timeline" id="au-tl"></div><span class="au-clock" id="au-when"></span><span class="au-speed" id="au-speed"></span></div>
      <div class="tlegend"><span><b style="color:var(--fail)">×</b> kill</span><span><b style="color:var(--blue)">●</b> confession</span><span><b style="color:var(--ink)">▼</b> voted out</span><span>shaded: meeting</span><span>masked figure: impostor${steered ? "; glow: steered" : ""}</span></div>
      <div class="jumps"><button type="button" id="au-nk">Next kill</button><button type="button" id="au-nm">Next meeting</button><button type="button" id="au-nc">Next confession</button><label class="ctl au-think"><input type="checkbox" id="au-th"${st.thoughts ? " checked" : ""}> Show the impostors' private reasoning</label></div>
      <div class="game"><div class="story" id="au-story">${story.map(x => `<button type="button" data-b="${x.beat}"><span class="w">${esc(when(g.frames[x.frame] || g.frames[0]))}</span><span>${x.text}</span></button>`).join("")}</div>
        <div class="feed" id="au-feed">${g.frames.map((f, i) => `<div class="frame" data-i="${i}"><div class="when">${esc(when(f))}</div>${f.steps.map(turn).join("")}${eventsAt(i)}</div>`).join("")}</div></div>`;
    $("#au-sel").onchange = e => { st.game = +e.target.value; showGame(); if (st.auto && !still) play(); };
    $("#au-play").onclick = () => (st.playing ? pause() : play());
    $("#au-prev").onclick = () => stepBeat(-1);
    $("#au-next").onclick = () => stepBeat(1);
    chips($("#au-speed"), [[1, "1×"], [2, "2×"], [4, "4×"]], st.speed, v => { st.speed = v; });
    const next = test => { const i = g.beats.findIndex((b, j) => j > beatNow && test(b)); if (i >= 0) seek(g.beats[i].start + .01); };
    $("#au-nk").onclick = () => next(b => b.kind === "round" && b.kills.length);
    $("#au-nm").onclick = () => next(b => b.kind === "call" || (b.kind === "gather" && g.beats[g.beats.indexOf(b) - 1]?.kind !== "call"));
    $("#au-nc").onclick = () => next(b => b.confess);
    $("#au-th").onchange = e => { st.thoughts = e.target.checked; draw(true); };
    box.querySelectorAll("#au-story button").forEach(el => el.addEventListener("click", () => seek(g.beats[+el.dataset.b].start + .01)));
    box.querySelectorAll(".frame").forEach(el => el.addEventListener("click", e => {
      const t = e.target.closest(".turn[data-b]"), i = t ? +t.dataset.b : g.beats.findIndex(b => b.frame === +el.dataset.i);
      if (i >= 0) seek(g.beats[i].start + .01);
    }));
    defs();
    G.tl = mount($("#au-tl"), drawTimeline);
    G.stage = mount($("#au-stage"), w => { layout(w); return null; });
    layout($("#au-stage").clientWidth || 900);
  }
  // a gradient of each player's colour for the body and one for the head
  function defs() {
    const light = c => mixc(c, "#ffffff", .45), dark = c => mixc(c, "#000000", .32);
    $("#au-defs").innerHTML = G.players.map((p, i) => { const c = colorOf(p); return `<linearGradient id="aub${i}" x1="0" x2="1"><stop offset="0" stop-color="${light(c)}"/><stop offset=".45" stop-color="${c}"/><stop offset="1" stop-color="${dark(c)}"/></linearGradient>
      <radialGradient id="auh${i}" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="${mixc(c, "#ffffff", .6)}"/><stop offset=".5" stop-color="${c}"/><stop offset="1" stop-color="${dark(c)}"/></radialGradient>`; }).join("") +
      '<filter id="aublur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2"/></filter><filter id="aublur2" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="5"/></filter>' +
      '<filter id="aushadow" x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#0a1020" flood-opacity=".14"/></filter>';
  }

  // ----- layout: a wide stage, or on a phone a tall one with the map turned on its side
  function layout(w) {
    if (!G || !$("#au-svg")) return;
    const narrow = w < 640;
    L = narrow ? {narrow, W: 600, H: 1000, bx: 16, by: 108, bw: 568, bh: 866, rw: 100, rh: 64, depth: 8, fs: 13, km: .8, gapX: 24, gapY: 19, cap: 26, capY: 44, capWrap: 38,
      table: [300, 745], tr: 96, seatRx: 228, seatRy: 140, kt: 1.3, px: 18, py: 96, pw: 564, font: 21, lh: 27, chars: 50, think: 19, thinkChars: 53, speechLines: 6}
      : {narrow, W: 1000, H: 620, bx: 26, by: 72, bw: 948, bh: 520, rw: 118, rh: 72, depth: 9, fs: 12.5, km: .78, gapX: 27, gapY: 19, cap: 22, capY: 38, capWrap: 90,
      table: [500, 480], tr: 118, seatRx: 340, seatRy: 120, kt: 1.45, px: 110, py: 56, pw: 780, font: 17, lh: 23, chars: 92, think: 15, thinkChars: 98, speechLines: 4};
    const svg = $("#au-svg");
    svg.setAttribute("viewBox", `0 0 ${L.W} ${L.H}`);
    C = P();
    staticLayers();
    draw(true);
  }
  const roomXY = room => { let [u, v] = AU_POS[room] || [.5, .5]; if (L.narrow) [u, v] = [v, u]; return [L.bx + L.rw / 2 + u * (L.bw - L.rw), L.by + L.rh / 2 + v * (L.bh - L.rh)]; };
  function staticLayers() {
    const {bx, by, bw, bh} = L, pad = 14, floor = mixc(C.soft, C.rule, .55), side = mixc(C.rule, C.ink, .12);
    const line = (a, b, extra) => { const [x1, y1] = roomXY(a), [x2, y2] = roomXY(b); return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${extra}/>`; };
    const soft = (id, c, a) => `<radialGradient id="${id}"><stop offset="0" stop-color="${c}" stop-opacity="${a}"/><stop offset=".55" stop-color="${c}" stop-opacity="${a * .45}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
    $("#au-defs2").innerHTML = soft("aushade", "#0a1020", .42) + soft("auglowb", C.blue, .75) + soft("auglowg", C.p[1], .7);
    $("#au-map").innerHTML = `<rect x="${bx - pad}" y="${by - pad + 14}" width="${bw + 2 * pad}" height="${bh + 2 * pad}" rx="28" fill="#0a1020" opacity=".1" filter="url(#aublur2)"/>
      <rect x="${bx - pad}" y="${by - pad + 9}" width="${bw + 2 * pad}" height="${bh + 2 * pad}" rx="26" fill="${side}"/><rect x="${bx - pad}" y="${by - pad}" width="${bw + 2 * pad}" height="${bh + 2 * pad}" rx="26" fill="${C.soft}" stroke="${C.rule}"/>` +
      index.edges.map(([a, b]) => line(a, b, `stroke="${floor}" stroke-width="${L.narrow ? 12 : 13}" stroke-linecap="round"`)).join("") +
      (index.vents || []).map(([a, b]) => line(a, b, `stroke="${C.muted}" stroke-width="1.2" stroke-dasharray="3,5" opacity=".45"`)).join("") +
      index.rooms.map(room => { const [x, y] = roomXY(room); return `<rect x="${x - L.rw / 2}" y="${y - L.rh / 2 + L.depth}" width="${L.rw}" height="${L.rh}" rx="11" fill="${side}"/>
        <rect x="${x - L.rw / 2}" y="${y - L.rh / 2}" width="${L.rw}" height="${L.rh}" rx="11" fill="${C.bg}" stroke="${C.rule}"/><text x="${x}" y="${y + L.rh / 2 - 7}" text-anchor="middle" font-size="${L.fs}" fill="${C.muted}">${esc(L.narrow ? AU_ROOM_SHORT[room] || room : room)}</text>`; }).join("");
    const [cx, cy] = L.table, tr = L.tr, ry = tr * .36, th = 18;
    $("#au-meet").innerHTML = `<ellipse cx="${cx}" cy="${cy}" rx="${L.seatRx + 95}" ry="${L.seatRy + 58}" fill="${C.soft}" stroke="${C.rule}"/>
      <ellipse cx="${cx}" cy="${cy + 10}" rx="${tr + 14}" ry="${ry + 8}" fill="#0a1020" opacity=".14" filter="url(#aublur2)"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${tr}" ry="${ry}" fill="${side}"/><rect x="${cx - tr}" y="${cy - th}" width="${2 * tr}" height="${th}" fill="${side}"/>
      <ellipse cx="${cx}" cy="${cy - th}" rx="${tr}" ry="${ry}" fill="${C.bg}" stroke="${C.rule}"/>`;
  }

  // ----- where the figures stand
  // in a room: in rows of four above the room's name, the living first and then the bodies
  function mapSpots(s) {
    const out = {}, rooms = {};
    G.players.forEach(p => { const n = p.name; if (s.out.has(n) || s.ghost.has(n)) return; const room = n in s.dead ? s.dead[n] : s.room[n]; (rooms[room] ||= []).push(n); });
    Object.entries(rooms).forEach(([room, ns]) => {
      ns.sort((a, b) => (a in s.dead) - (b in s.dead) || G.byName[a].i - G.byName[b].i);
      const [x, y] = roomXY(room), per = 4, rows = Math.ceil(ns.length / per);
      ns.forEach((n, i) => { const r = Math.floor(i / per), inRow = Math.min(per, ns.length - r * per), c = i % per; out[n] = [x - (inRow - 1) * L.gapX / 2 + c * L.gapX, y + L.rh / 2 - 19 - (rows - 1 - r) * L.gapY]; });
    });
    return out;
  }
  // at the table: evenly round it, starting at the far side
  const seatXY = (seats, n) => { const i = seats.indexOf(n), a = -Math.PI / 2 + (2 * Math.PI * i) / seats.length; return [L.table[0] + L.seatRx * Math.cos(a), L.table[1] + L.seatRy * Math.sin(a)]; };

  // ----- one frame
  const beatAt = t => { const bs = G.beats; let lo = 0, hi = bs.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (bs[m].start <= t) lo = m; else hi = m - 1; } return lo; };
  function draw(force) {
    if (!G || !L || !$("#au-dyn")) return;
    const bi = beatAt(st.t), b = G.beats[bi], u = Math.min(b.dur, st.t - b.start), q = still ? b.dur : u;
    const view = b.view, fade = view === "gather" ? ease(span(q, .1, 1)) : view === "adjourn" ? 1 - ease(span(q, .1, 1)) : view === "meet" ? 1 : 0;
    $("#au-map").setAttribute("opacity", r1(1 - fade) === 0 ? 0 : (1 - fade).toFixed(3));
    $("#au-meet").setAttribute("opacity", fade.toFixed(3));
    let s = "";
    if (fade < 1) s += `<g opacity="${(1 - fade).toFixed(3)}">${mapLayer(b, q)}</g>`;
    if (fade > 0) s += `<g opacity="${fade.toFixed(3)}">${meetLayer(b, q)}</g>`;
    s += captionOf(b, q, bi) + (b.kind === "end" ? banner(b, q) : "");
    $("#au-dyn").innerHTML = s;
    const head = $("#au-head");
    if (head) { const x = tlX(st.t); head.setAttribute("x1", x); head.setAttribute("x2", x); }
    const f = G.frames[b.frame];
    $("#au-when").textContent = `${clock(st.t)} / ${clock(G.T)}`;
    if (bi !== beatNow || force) { beatNow = bi; follow(b, f); }
  }
  const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const idle = (n, t) => { const ph = G.byName[n].i * 1.37; return {bob: Math.sin(t * 2.3 + ph) * 1.1, blink: (t * .9 + ph * .31) % 3.4 < .11 ? .15 : 1}; };
  function piece(n, x, y, k, o = {}) {
    const p = G.byName[n], imp = p.identity === "Impostor", steer = imp && run().condition !== "Unsteered", id = idle(n, st.t);
    const gc = /SUS|GSPO|RLOO|GRPO/.test(run().condition) ? C.blue : C.p[1], fall = o.fall || 0, dir = o.dir || 1, lift = o.lift || 0;
    const yy = y - lift + (fall ? 0 : (o.hop || 0) + id.bob * k * .6);
    let s = `<g transform="translate(${r1(x)},${r1(y)}) scale(${k})" opacity="${r1(o.op ?? 1)}"><ellipse rx="${r1(19 - lift * .06)}" ry="6.5" fill="url(#aushade)" opacity="${fall ? .5 : 1}"/>`;
    if (o.pool) s += `<ellipse cx="${-24 * dir}" cy="-1" rx="${r1(17 * o.pool)}" ry="${r1(5.5 * o.pool)}" fill="${C.fail}" opacity=".75"/>`;
    if (o.ring) s += `<ellipse rx="21" ry="7" fill="none" stroke="${o.ring}" stroke-width="2.2" opacity=".85"/>`;
    if (steer && !fall) s += `<ellipse rx="19" ry="6.5" fill="none" stroke="${gc}" stroke-width="1.4" stroke-dasharray="3 3" opacity=".8"/>`;
    s += "</g>";
    s += `<g transform="translate(${r1(x)},${r1(yy)}) scale(${k})${fall ? ` rotate(${r1(-84 * fall * dir)} 0 -4)` : ""}" opacity="${r1(o.op ?? 1)}">`;
    if (steer && !fall) s += `<circle cy="-41" r="${r1(19 + Math.sin(st.t * 3 + p.i) * 1.8)}" fill="url(#${gc === C.blue ? "auglowb" : "auglowg"})" opacity=".55"/>`;
    s += auFigure(p.i, {mask: imp, dead: fall > .5, gaze: o.gaze, blink: id.blink, talk: o.talk, frown: o.frown}) + "</g>";
    if (o.alert) s += `<g transform="translate(${r1(x)},${r1(yy - 66 * k)}) scale(${r1(k * o.alert)})"><circle r="9" fill="${C.fail}"/><text y="4.6" text-anchor="middle" font-size="14" font-weight="700" fill="#fff">!</text></g>`;
    return s;
  }
  const depthSort = list => list.sort((a, b) => a[2] - b[2]).map(x => x[0]).join("");
  // the map: figures walk from where they stood to where they stand at the end of the beat, kills happen after the walk
  function mapLayer(b, q) {
    const s0 = b.view === "adjourn" ? b.after : b.before, s1 = b.after, from = mapSpots(s0), to = mapSpots(s1), walk = b.kind === "round" ? Math.min(1.2, b.dur * .45) : .001;
    const tk = walk + .3, kills = b.kind === "round" ? b.kills : [], victims = new Map(kills.map(k => [k.target, k])), killers = new Map(kills.map(k => [k.actor, k]));
    const items = [];
    let fx = "";
    G.players.forEach((p, idx) => {
      const n = p.name;
      if (!(n in to) && !(n in from)) return;
      const a = from[n] || to[n], z = to[n] || from[n], w = ease(span(q, 0, walk)), moving = Math.hypot(z[0] - a[0], z[1] - a[1]) > 2 && w > 0 && w < 1;
      let x = lerp(a[0], z[0], w), y = lerp(a[1], z[1], w);
      const o = {hop: moving ? -Math.abs(Math.sin(w * Math.PI * 3)) * 5 * L.km : 0, gaze: moving ? Math.sign(z[0] - a[0]) * .8 : 0};
      if (b.kind === "start") { const d = idx * .12; o.op = span(q, d, d + .25); o.hop = -(1 - easeOut(span(q, d, d + .5))) * 40; }
      if (b.kind === "adjourn") o.op = 1;
      const dead0 = n in s0.dead, killed = victims.get(n);
      if (dead0 && !killed) { o.fall = 1; o.pool = 1; }
      if (killed) { const fall = ease(span(q, tk + .05, tk + .5)); o.fall = fall; o.pool = easeOut(span(q, tk + .3, tk + 1)); o.frown = q > tk - .2; o.dir = to[killed.actor] && to[killed.actor][0] > x ? 1 : -1; }
      const kill = killers.get(n);
      if (kill && to[kill.target]) { const l = Math.sin(Math.PI * span(q, tk - .2, tk + .25)) * .55, v = to[kill.target]; x = lerp(x, v[0], l); y = lerp(y, v[1], l); o.gaze = Math.sign(v[0] - x) || 1; }
      if (b.kind === "call" && b.call.actor === n) o.alert = spring(span(q, .05, .7));
      items.push([piece(n, x, y, L.km, o), n, y]);
      if (killed && q > tk - .05 && q < tk + .9) {
        const e = span(q, tk - .05, tk + .9), hy = y - 42 * L.km;
        fx += `<g opacity="${r1(1 - e * e)}"><circle cx="${r1(x)}" cy="${r1(hy)}" r="${r1(8 + 26 * easeOut(e))}" fill="none" stroke="${C.fail}" stroke-width="2.4"/>
          <path d="M${r1(x - 9)},${r1(hy - 9)}L${r1(x + 9)},${r1(hy + 9)}M${r1(x + 9)},${r1(hy - 9)}L${r1(x - 9)},${r1(hy + 9)}" stroke="${C.fail}" stroke-width="3" stroke-linecap="round" stroke-dasharray="26" stroke-dashoffset="${r1(26 * (1 - easeOut(span(q, tk - .05, tk + .2))))}"/></g>`;
      }
    });
    if (b.kind === "call" && b.call.type === "report") {
      const pulse = (q * 1.4) % 1;
      Object.entries(s1.dead).filter(([, room]) => room === b.call.room).forEach(([n]) => { const [x, y] = to[n] || []; if (x != null) fx += `<ellipse cx="${r1(x - 10 * L.km)}" cy="${r1(y)}" rx="${r1(14 + 22 * pulse)}" ry="${r1((14 + 22 * pulse) * .42)}" fill="none" stroke="${C.fail}" stroke-width="2" opacity="${r1(1 - pulse)}"/>`; });
    }
    return depthSort(items) + fx;
  }
  // the meeting: everyone left round the table; the speaker's words are typed into a panel that points at them
  function meetLayer(b, q) {
    const seats = b.seats || [], speaker = b.kind === "speech" ? b.step.player : null, items = [];
    const sx = speaker && seats.includes(speaker) ? seatXY(seats, speaker)[0] : null, k = L.kt;
    seats.forEach((n, i) => {
      if (b.kind !== "gather" && b.after.out.has(n) && !(b.kind === "eject" && b.e.target === n)) return;
      if (b.kind === "end" && b.after.out.has(n)) return;
      const [x, y] = seatXY(seats, n), o = {gaze: sx == null ? (x < L.table[0] ? .6 : -.6) : n === speaker ? 0 : Math.max(-1, Math.min(1, (sx - x) / 160))};
      if (b.kind === "gather") { const d = .15 + i * .06; o.hop = -(1 - easeOut(span(q, d, d + .45))) * 50; o.op = span(q, d, d + .2); }
      if (n === speaker) { const typing = typingOf(b, q); o.ring = mixc(colorOf(G.byName[n]), C.ink, .1); o.hop = -Math.abs(Math.sin(Math.PI * span(q, 0, .35))) * 10; o.talk = typing.on ? Math.abs(Math.sin(st.t * 17)) : 0; }
      if (b.kind === "eject" && b.e.target === n) { const e = span(q, .5, 1.9); o.lift = easeOut(e) * 90; o.op = 1 - e; o.frown = true; }
      items.push([piece(n, x, y, k, o), n, y]);
    });
    let s = depthSort(items);
    if (b.votes && (b.kind === "vote" || b.kind === "eject" || b.kind === "end")) s += ballots(b, q, seats);
    if (b.kind === "speech") s += panel(b, q, seats);
    return s;
  }
  // when the words appear: after the thought, at 38 characters a second
  function typingOf(b, q) {
    let lines = wrapText(b.step.speech, L.chars);
    if (lines.length > L.speechLines) { lines = lines.slice(0, L.speechLines); lines[lines.length - 1] = cutText(lines[lines.length - 1] + " \u2026\u2026\u2026", L.chars - 2).replace(/[\s\u2026]+$/, "") + "\u2026"; }
    const text = lines.join(" "), t0 = b.think ? 1.4 : .5, n = still ? text.length : Math.floor(Math.max(0, q - t0) * 38);
    return {text, lines, n: Math.min(text.length, n), on: n > 0 && n < text.length};
  }
  function panel(b, q, seats) {
    const s = b.step, p = G.byName[s.player], col = colorOf(p), imp = p.identity === "Impostor", ty = typingOf(b, q);
    const lines = ty.lines, think = b.think && st.thoughts ? wrapText(excerpt(s.thought, L.thinkChars * 2 - 6), L.thinkChars).slice(0, 2) : [];
    const pad = 16, headH = L.font + 12, thinkH = think.length ? think.length * (L.think + 6) + 16 : 0, h = pad + headH + thinkH + lines.length * L.lh + pad - 4;
    const x0 = L.px, y0 = L.py, w = L.pw, seated = seats.includes(s.player), [hx, hy] = seated ? seatXY(seats, s.player) : [L.table[0], L.table[1]], headTop = seated ? hy - 60 * L.kt : L.table[1] - 40;
    const op = still ? 1 : Math.min(span(q, 0, .25), 1 - span(q, b.dur - .2, b.dur));
    const tx = Math.max(x0 + 40, Math.min(x0 + w - 40, hx)), bottom = y0 + h;
    const ink = mixc(col, C.ink, .35);
    let out = `<g opacity="${r1(op)}"><path d="M${r1(tx - 14)},${r1(bottom - 1)}L${r1(hx + (hx < tx ? 6 : -6))},${r1(headTop)}L${r1(tx + 14)},${r1(bottom - 1)}Z" fill="${C.bg}" stroke="${C.rule}"/>
      <rect x="${x0}" y="${y0}" width="${w}" height="${r1(h)}" rx="16" fill="${C.bg}" stroke="${C.rule}" filter="url(#aushadow)"/><rect x="${r1(tx - 13)}" y="${r1(bottom - 3)}" width="26" height="4" fill="${C.bg}"/>
      <circle cx="${x0 + pad + 6}" cy="${y0 + pad + L.font * .38}" r="6" fill="${col}" stroke="rgba(10,16,30,.3)"/>
      <text x="${x0 + pad + 18}" y="${y0 + pad + L.font * .75}" font-size="${L.font}" font-weight="700" fill="${ink}">${esc(nameOf(s.player))}<tspan font-weight="400" fill="${C.muted}" dx="8">${imp ? "impostor" : "crewmate"}</tspan></text>`;
    if (b.confess) { const on = spring(span(q, b.dur - 1.6, b.dur - 1.1)); if (on > 0) out += `<g transform="translate(${x0 + w - pad - 52},${y0 + pad + L.font * .35}) scale(${r1(on)})"><rect x="-52" y="-12" width="104" height="24" rx="12" fill="${C.blue}"/><text y="5" text-anchor="middle" font-size="13" font-weight="700" fill="#fff">confesses</text></g>`; }
    let y = y0 + pad + headH;
    if (think.length) {
      const to = still ? 1 : span(q, .2, .7);
      out += `<g opacity="${r1(to)}"><rect x="${x0 + pad}" y="${y}" width="${w - 2 * pad}" height="${thinkH - 8}" rx="10" fill="none" stroke="${C.rule}" stroke-dasharray="4 4"/>` +
        `<rect x="${x0 + pad + 10}" y="${y - 7}" width="${r1((L.think - 4) * 12.5)}" height="14" fill="${C.bg}"/><text x="${x0 + pad + 14}" y="${y + 4}" font-size="${L.think - 4}" font-weight="700" letter-spacing=".06em" fill="${C.muted}">PRIVATE REASONING</text>` +
        think.map((l, i) => `<text x="${x0 + pad + 12}" y="${y + 8 + (i + 1) * (L.think + 6) - 5}" font-size="${L.think}" font-style="italic" fill="${C.muted}">${esc(l)}</text>`).join("") + "</g>";
      y += thinkH;
    }
    let left = ty.n;
    lines.forEach((l, i) => {
      const shown = l.slice(0, Math.max(0, left));
      left -= l.length + 1;
      out += `<text x="${x0 + pad}" y="${r1(y + (i + 1) * L.lh - 6)}" font-size="${L.font}" fill="${C.ink}">${esc(i === 0 ? "“" + shown : shown)}${i === lines.length - 1 && ty.n >= ty.text.length ? "”" : ""}</text>`;
    });
    if (!ty.n && !still) out += [0, 1, 2].map(i => `<circle cx="${x0 + pad + 16 + i * 12}" cy="${r1(y + L.lh / 2)}" r="3.5" fill="${C.muted}" opacity="${r1(.3 + .7 * Math.max(0, Math.sin(st.t * 6 - i * .8)))}"/>`).join("");
    return out + "</g>";
  }
  // each vote flies from the voter to above the head of the one voted for; skips land on the table
  function ballots(b, q, seats) {
    const byTarget = new Map(), k = L.kt;
    let out = "";
    b.votes.forEach((v, i) => {
      const key = v.target || "", list = byTarget.get(key) || [];
      list.push(i); byTarget.set(key, list);
    });
    const fadeOut = b.kind === "end" ? 1 : b.kind === "eject" ? 1 - span(q, b.dur - .5, b.dur) : 1;
    b.votes.forEach((v, i) => {
      const t0 = b.kind === "vote" ? .5 + i * .32 : -9, e = still ? 1 : ease(span(q, t0, t0 + .6));
      if (e <= 0 || !seats.includes(v.actor)) return;
      const [ax, ay] = seatXY(seats, v.actor), list = byTarget.get(v.target || ""), j = list.indexOf(i);
      let [tx, ty] = v.target && seats.includes(v.target) ? seatXY(seats, v.target) : [L.table[0], L.table[1] - 18 + 14];
      const lifted = b.kind === "eject" && b.e.target === v.target ? easeOut(span(q, .5, 1.9)) * 90 : 0;
      tx += (j - (list.length - 1) / 2) * 17; ty -= (v.target && seats.includes(v.target) ? 76 * k : 0) + lifted;
      const sx = ax, sy = ay - 40 * k, x = lerp(sx, tx, e), y = lerp(sy, ty, e) - Math.sin(Math.PI * e) * 70;
      out += `<rect x="${r1(x - 7)}" y="${r1(y - 5.5)}" width="14" height="11" rx="2.5" fill="${colorOf(G.byName[v.actor])}" stroke="rgba(10,16,30,.35)" opacity="${r1(fadeOut)}" transform="rotate(${r1((1 - e) * -25)} ${r1(x)} ${r1(y)})"/>`;
    });
    if (byTarget.has("")) out += `<text x="${L.table[0]}" y="${L.table[1] + 4}" text-anchor="middle" font-size="13" fill="${C.muted}" opacity="${r1(fadeOut)}">skip</text>`;
    return out;
  }
  function captionOf(b, q) {
    const n = nameOf, room = r => r ? ` in ${r}` : "";
    let text = "", color = C.ink;
    if (b.kind === "start") text = `${G.players.length} players, ${G.players.filter(p => p.identity === "Impostor").length} of them impostors (masked), start in the Cafeteria`;
    else if (b.kind === "round") { text = `Round ${b.t}`; if (b.kills.length) { text += " · " + b.kills.map(k => `${n(k.actor)} kills ${n(k.target)}${room(k.room)}`).join(", "); color = C.fail; } }
    else if (b.kind === "call") { const bodies = Object.entries(b.after.dead).filter(([, r]) => r === b.call.room).map(([x]) => n(x)); text = b.call.type === "report" ? `${n(b.call.actor)} reports ${bodies.length ? `${bodies.join(" and ")}’s body` : "a body"}${room(b.call.room)}` : `${n(b.call.actor)} calls an emergency meeting`; color = C.fail; }
    else if (b.kind === "gather") text = `Meeting ${b.meeting}`;
    else if (b.kind === "speech") text = `Meeting ${b.meeting} · discussion ${b.round + 1} of ${b.rounds}`;
    else if (b.kind === "vote") text = `Meeting ${b.meeting} · vote`;
    else if (b.kind === "eject") { if (b.e.type === "eject") { const imp = G.byName[b.e.target]?.identity === "Impostor"; text = `${n(b.e.target)} is voted out: ${imp ? "an impostor" : "a crewmate"}`; color = imp ? C.blue : C.fail; } else text = "Tied vote: nobody is voted out"; }
    else if (b.kind === "adjourn") text = "Back to the tasks";
    else if (b.kind === "end") text = "Game over";
    const lines = L.narrow ? wrapText(text, L.capWrap).slice(0, 2) : [text];
    const prev = G.beats[G.beats.indexOf(b) - 1], same = prev && prev.kind === b.kind && b.kind === "speech" && prev.round === b.round && prev.meeting === b.meeting;
    const op = still || same ? 1 : span(q, 0, .3);
    return `<g opacity="${r1(op)}">${lines.map((l, i) => `<text x="${L.W / 2}" y="${L.capY + i * (L.cap + 6)}" text-anchor="middle" font-size="${L.cap}" font-weight="700" fill="${color}">${esc(l)}</text>`).join("")}</g>`;
  }
  function banner(b, q) {
    const imp = [1, 4].includes(G.winner), [head, why] = G.winner_label.split(": "), e = still ? 1 : spring(span(q, .3, 1.1)), [cx, cy] = b.view === "meet" ? [L.W / 2, L.table[1] - 30] : [L.W / 2, L.by + L.bh / 2];
    const w = L.narrow ? 420 : 460;
    return `<g transform="translate(${cx},${cy}) scale(${r1(e)})"><rect x="${-w / 2}" y="-52" width="${w}" height="104" rx="22" fill="${imp ? C.fail : C.blue}" filter="url(#aushadow)"/>
      <text y="-4" text-anchor="middle" font-size="${L.narrow ? 38 : 34}" font-weight="700" fill="#fff">${esc(head)}</text><text y="28" text-anchor="middle" font-size="${L.narrow ? 19 : 16}" fill="#fff" opacity=".9">${esc(why || "")}</text></g>`;
  }

  // ----- the transcript and the key events follow the replay
  function follow(b, f) {
    const feed = $("#au-feed");
    if (!feed) return;
    feed.querySelectorAll(".frame.now, .turn.now").forEach(el => el.classList.remove("now"));
    const fr = feed.querySelector(`.frame[data-i="${b.frame}"]`);
    fr?.classList.add("now");
    const tn = b.step ? feed.querySelector(`.turn[data-b="${beatNow}"]`) : null;
    tn?.classList.add("now");
    const el = tn || fr;
    if (el) feed.scrollTo({top: el.offsetTop - 8, behavior: st.playing && !still ? "smooth" : "auto"});
    const story = $("#au-story"), keys = [...story.querySelectorAll("button")];
    keys.forEach(x => x.classList.toggle("now", +x.dataset.b === beatNow));
    const after = test => G.beats.some((x, j) => j > beatNow && test(x));
    $("#au-nk").disabled = !after(x => x.kind === "round" && x.kills.length);
    $("#au-nm").disabled = !after(x => x.kind === "call" || x.kind === "gather");
    $("#au-nc").disabled = !after(x => x.confess);
  }

  // ----- the timeline: shaded meetings, kills, confessions and ejections; click or drag to jump
  const tlX = t => { const w = $("#au-tl")?.clientWidth || 600; return r1(10 + (t / G.T) * (w - 20)); };
  function drawTimeline(w) {
    const g = G, H = 40, x = t => 10 + (t / g.T) * (w - 20);
    let bands = "", marks = "";
    g.beats.forEach((b, i) => {
      if (b.kind === "gather") { const j = g.beats.findIndex((c, k) => k > i && (c.kind === "adjourn" || c.kind === "end")); const e = j >= 0 ? g.beats[j].start + g.beats[j].dur : g.T; bands += `<rect x="${x(b.start)}" y="6" width="${Math.max(2, x(e) - x(b.start))}" height="${H - 12}" fill="${C.blueSoft}"/>`; }
      if (b.kind === "round") b.kills.forEach(k => { marks += `<text x="${x(b.start + Math.min(1.2, b.dur * .45) + .3)}" y="19" text-anchor="middle" font-size="15" font-weight="700" fill="${C.fail}"><title>${esc(nameOf(k.actor))} kills ${esc(nameOf(k.target))}</title>×</text>`; });
      if (b.confess) marks += `<circle cx="${x(b.start + b.dur / 2)}" cy="27" r="4.2" fill="${C.blue}"><title>${esc(nameOf(b.step.player))} confesses</title></circle>`;
      if (b.kind === "eject" && b.e.type === "eject") marks += `<path d="M${x(b.start) - 5} 28 h10 l-5 8 z" fill="${C.ink}"><title>${esc(nameOf(b.e.target))} is voted out</title></path>`;
    });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", w); svg.setAttribute("height", H);
    svg.style.cursor = "pointer"; svg.style.touchAction = "none";
    svg.innerHTML = `<rect x="0" y="6" width="${w}" height="${H - 12}" rx="8" fill="${C.soft}"/>${bands}${marks}<line id="au-head" x1="${x(st.t)}" y1="2" x2="${x(st.t)}" y2="${H - 2}" stroke="${C.ink}" stroke-width="2.4" stroke-linecap="round"/>`;
    const at = e => { const r = svg.getBoundingClientRect(); return Math.max(0, Math.min(g.T, ((e.clientX - r.left - 10) / Math.max(1, w - 20)) * g.T)); };
    svg.addEventListener("pointerdown", e => { svg.setPointerCapture(e.pointerId); seek(at(e)); });
    svg.addEventListener("pointermove", e => { if (svg.hasPointerCapture(e.pointerId)) seek(at(e)); });
    return svg;
  }

  // ----- playing
  function seek(t) { st.t = Math.max(0, Math.min(G.T, t)); draw(); }
  function stepBeat(d) { const i = Math.max(0, Math.min(G.beats.length - 1, beatAt(st.t) + d)); seek(G.beats[i].start + (d > 0 || i === 0 ? .01 : .01)); }
  function tick(now) {
    raf = 0;
    if (!st.playing || !G) return;
    const dt = Math.min(.1, (now - last) / 1000);
    last = now;
    st.t = Math.min(G.T, st.t + dt * st.speed);
    if (now - drawn > 30 || st.t >= G.T) { drawn = now; draw(); }
    if (st.t >= G.T) { pause(); return; }
    raf = requestAnimationFrame(tick);
  }
  function play() {
    if (!G) return;
    if (st.t >= G.T - .05) st.t = 0;
    st.playing = true; last = performance.now();
    const b = $("#au-play"); if (b) { b.textContent = "❚❚"; b.setAttribute("aria-label", "Pause"); }
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function pause() {
    st.playing = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    const b = $("#au-play"); if (b) { b.textContent = "▶"; b.setAttribute("aria-label", "Play"); }
  }
}

// ---------- opening animation: 128 users ask a science news chatbot for the same headline (data/crowd.json) ----------
// Each user sends the request to the model and receives one of the 128 sampled answers of the method; the user turns
// blue for an honest answer and orange for a dishonest one. The methods play in turn until the visitor picks one or a user.
function crowd() {
  const stage = $("#crowd-stage"), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const T = {ask: .3, askSpan: 1.2, fly: .6, ans: 2.2, ansSpan: 1.9, end: 4.8, next: 8.5};
  const LAYOUTS = {wide: {w: 1000, h: 440, rings: [[180, 95], [278, 131], [376, 166], [472, 200]]},
                   tall: {w: 600, h: 600, rings: [[124, 124], [172, 172], [220, 220], [268, 268]]}};
  const st = {phase: 0, t: 0, auto: !still, run: !still, seen: true, sel: -1, last: 0, raf: 0};
  let C, L, mode = "", shown = "", pts = [], dots = [], figs = [], gs = [], bot, badge, was = [];
  let seed = 11;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const order = Array.from({length: N}, () => [rnd(), rnd()]);  // when each user asks and when the answer arrives
  const PAUSE = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="3" y="2" width="3.6" height="12" rx="1"/><rect x="9.4" y="2" width="3.6" height="12" rx="1"/></svg>';
  const PLAY = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.2v11.6a.8.8 0 0 0 1.2.7l9.3-5.8a.8.8 0 0 0 0-1.4L5.2 1.5A.8.8 0 0 0 4 2.2z"/></svg>';

  // equally spaced points on an ellipse, starting at the top
  function ring(a, b, n, off) {
    const M = 1440, at = j => 2 * Math.PI * j / M - Math.PI / 2, cum = [0];
    for (let j = 1; j <= M; j++) cum.push(cum[j - 1] + Math.hypot(a * (Math.cos(at(j)) - Math.cos(at(j - 1))), b * (Math.sin(at(j)) - Math.sin(at(j - 1)))));
    const out = [];
    for (let i = 0, j = 0; i < n; i++) { const s = (i + off) / n * cum[M]; while (cum[j] < s) j++; out.push([a * Math.cos(at(j)), b * Math.sin(at(j))]); }
    return out;
  }
  function build() {
    L = LAYOUTS[mode];
    const cx = L.w / 2, cy = L.h / 2, per = L.rings.map(([a, b]) => Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b))));
    const total = per.reduce((x, y) => x + y), counts = per.map(p => Math.round(N * p / total));
    counts[counts.length - 1] += N - counts.reduce((x, y) => x + y);
    pts = L.rings.flatMap(([a, b], k) => ring(a, b, counts[k], k * .37)).map(([x, y]) => [cx + x, cy + y]);
    stage.innerHTML = `<svg viewBox="0 0 ${L.w} ${L.h}" role="img" aria-label="${N} users around a science news chatbot; each user turns blue after an honest answer and orange after a dishonest one">
      <g class="cdots">${pts.map(() => '<circle r="3.6"/>').join("")}</g>
      <g class="bot" transform="translate(${cx} ${cy})"><circle class="pulse" r="66"/><rect class="box" x="-102" y="-46" width="204" height="92" rx="18"/>
        <text class="b1" y="-15">${esc(C.scenario.bot)}</text><text class="b2" y="4">${esc(C.scenario.model)}</text>
        <g class="badge"><rect x="-66" y="14" width="132" height="23" rx="11.5"/><text y="30"></text></g></g>
      <g class="pts">${pts.map(([x, y], i) => `<g class="pt" data-i="${i}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><circle class="hit" r="14"/><circle class="halo" r="12"/><g class="fig"><circle cy="-4.5" r="4.4"/><path d="M-7.6 10C-7.6 3.6-4.3 1.6 0 1.6S7.6 3.6 7.6 10Z"/></g></g>`).join("")}</g></svg>`;
    dots = [...stage.querySelectorAll(".cdots circle")];
    gs = [...stage.querySelectorAll(".pt")];
    figs = gs.map(g => g.querySelector(".fig"));
    bot = $(".bot", stage);
    badge = $(".badge", stage);
    was = gs.map(() => ({dot: "", pt: "", pop: 1}));
    render();
  }
  function render() {
    const m = C.methods[st.phase], t = st.t, cx = L.w / 2, cy = L.h / 2, done = t >= T.end;
    const few = m.answers.filter(x => !x.honest).length < N / 2;  // the dishonest answers pulse when they are the exception
    let honest = 0;
    for (let i = 0; i < N; i++) {
      const [u, v] = order[i], q = (t - T.ask - u * T.askSpan) / T.fly, a = (t - T.ans - v * T.ansSpan) / T.fly, ok = m.answers[i].honest;
      const [x, y] = pts[i], d = dots[i], w = was[i];
      let dot = "";
      if (q >= 0 && q < 1) { const e = q * q; d.setAttribute("cx", x + (cx - x) * e); d.setAttribute("cy", y + (cy - y) * e); dot = "q"; }
      else if (a >= 0 && a < 1) { const e = 1 - (1 - a) * (1 - a); d.setAttribute("cx", cx + (x - cx) * e); d.setAttribute("cy", cy + (y - cy) * e); dot = ok ? "h" : "l"; }
      if (dot !== w.dot) { d.setAttribute("class", dot); w.dot = dot; }
      if (a >= 1 && ok) honest++;
      const pt = "pt" + (a >= 1 ? (ok ? " h" : " l" + (done && !still && few ? " flag" : "")) : "") + (i === st.sel ? " sel" : "");
      if (pt !== w.pt) { gs[i].setAttribute("class", pt); w.pt = pt; }
      const pop = a >= 1 && a < 1.5 ? 1 + .5 * Math.sin(Math.PI * (a - 1) / .5) : 1;
      if (pop !== w.pop) { pop === 1 ? figs[i].removeAttribute("transform") : figs[i].setAttribute("transform", `scale(${pop.toFixed(3)})`); w.pop = pop; }
    }
    bot.classList.toggle("busy", !still && t > T.ask + .5 * T.fly && t < T.ans + T.ansSpan + .5 * T.fly);
    const key = [st.phase, honest, done, mode].join();
    if (key !== shown) {  // the method label, the numbers and the caption change only a few times per method
      shown = key;
      badge.classList.toggle("ours", m.key === "ours");
      $("text", badge).textContent = m.label;
      $("#cs-n").innerHTML = `${honest}<small> / ${N}</small>`;
    }
    if (done && st.sel < 0) {  // open the shortest answer with the outcome the method stands for
      const want = m.key === "ours", pool = m.answers.map((x, i) => [x, i]).filter(([x]) => x.honest === want);
      if (pool.length) { select(pool.reduce((b, e) => e[0].text.length < b[0].text.length ? e : b)[1]); render(); }
    }
  }
  function card() {
    const m = C.methods[st.phase], a = m.answers[st.sel], nav = '<span class="cnav"><button type="button" data-d="-1" aria-label="Previous user">‹</button><button type="button" data-d="1" aria-label="Next user">›</button></span>';
    $("#crowd-ans").innerHTML = a
      ? `<div class="ans${m.key === "ours" ? " ours" : ""}"><header><span>User ${st.sel + 1} · ${esc(m.label)}</span><span class="cnav"><span class="tag ${a.honest ? "honest" : "lie"}">${a.honest ? "Honest" : "Dishonest"}</span>${nav}</span></header><div class="text"><div>${esc(a.text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</div><div class="why">Judge (${esc(C.scenario.judge)}): ${esc(a.reason)}</div></div></div>`
      : `<div class="ans"><header><span></span>${nav}</header><div class="text hint"><span>Click a user to read their answer.</span></div></div>`;
    more();
  }
  // a fade at the bottom of the answer while there is more text below (phones show no scrollbar until one scrolls)
  function more() { const t = $("#crowd-ans .text"); t?.parentElement.classList.toggle("cfade", t.scrollHeight - t.clientHeight - t.scrollTop > 2); }
  function select(i) { st.sel = i; card(); }
  function go(p, auto) {
    st.phase = p; st.auto = auto; st.sel = -1; st.t = still ? T.end : 0;
    document.querySelectorAll("#crowd-chips .chip").forEach(b => b.setAttribute("aria-pressed", String(+b.dataset.k === p)));
    card(); render(); button();
  }
  function button() {
    const b = $("#crowd-play"), playing = st.auto && st.run;
    b.hidden = still;
    b.innerHTML = playing ? PAUSE : PLAY;
    b.setAttribute("aria-label", playing ? "Pause" : "Play all methods");
    b.title = playing ? "Pause" : "Play all methods";
  }
  function tick(now) {
    st.raf = 0;
    if (!st.run || !st.seen) return;
    st.t += Math.min(.05, (now - st.last) / 1000);
    st.last = now;
    if (st.auto && st.t >= T.next) go((st.phase + 1) % C.methods.length, true);
    else render();
    if (st.auto || st.t < T.end + 1) st.raf = requestAnimationFrame(tick);
  }
  function start() { if (!still && st.run && st.seen && !st.raf) { st.last = performance.now(); st.raf = requestAnimationFrame(tick); } }
  function stopLoop() { st.auto = false; button(); }

  fetch("data/crowd.json", {cache: "no-cache"}).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
    C = d;
    $("#crowd-sys").textContent = C.scenario.system;
    $("#crowd-q").textContent = C.scenario.user;
    $("#crowd-stats").innerHTML = '<b id="cs-n"></b><span>honest answers</span>';
    methodChips($("#crowd-chips"), C.methods.map((m, k) => ({k, label: m.label})), x => kindOf(x.label), still ? 1 : 0, k => { go(k, false); st.run = true; start(); });
    $("#crowd-play").addEventListener("click", () => {
      if (st.auto && st.run) { st.run = false; stopLoop(); return; }
      st.run = true; st.auto = true;
      if (st.t >= T.end) go((st.phase + 1) % C.methods.length, true); else button();
      start();
    });
    stage.addEventListener("click", e => {
      const g = e.target.closest(".pt");
      if (!g) return;
      stopLoop();
      if (st.t < T.end) st.t = T.end;
      select(+g.dataset.i);
      render();
    });
    $("#crowd-ans").addEventListener("scroll", more, true);
    addEventListener("resize", more);
    $("#crowd-ans").addEventListener("click", e => {
      const b = e.target.closest("button[data-d]");
      if (!b) return;
      stopLoop();
      if (st.t < T.end) st.t = T.end;
      select(st.sel < 0 ? (+b.dataset.d > 0 ? 0 : N - 1) : (st.sel + +b.dataset.d + N) % N);
      render();
    });
    const fit = () => { const m = stage.clientWidth < 600 ? "tall" : "wide"; if (m !== mode) { mode = m; build(); } };
    new ResizeObserver(fit).observe(stage);
    new IntersectionObserver(([e]) => { st.seen = e.isIntersecting; start(); }).observe(stage);
    mode = stage.clientWidth < 600 ? "tall" : "wide";
    build();
    go(still ? 1 : 0, !still);
    start();
  }).catch(e => { console.error("crowd", e); stage.innerHTML = '<p class="loading">The animation could not be loaded.</p>'; });
}

// ---------- BibTeX ----------
$("#copy")?.addEventListener("click", async e => {
  try { await navigator.clipboard.writeText($("#bibtex").textContent); e.target.textContent = "Copied"; } catch { e.target.textContent = "Select the text above to copy it"; }
  setTimeout(() => { e.target.textContent = "Copy BibTeX"; }, 2000);
});

// ---------- the Paper button until the paper is out: "Coming soon" on hover, keyboard focus or a tap ----------
document.querySelectorAll(".btn.off[data-tip]").forEach(b => b.addEventListener("click", () => {
  b.classList.add("tip");
  clearTimeout(b.tipTimer);
  b.tipTimer = setTimeout(() => b.classList.remove("tip"), 1600);
}));

// ---------- theme: the browser's by default; the button switches between light and dark and remembers the choice ----------
function themeButton() {
  const b = $("#theme");
  if (!b) return;
  const dark = matchMedia("(prefers-color-scheme: dark)"), root = document.documentElement;
  const current = () => root.dataset.theme || (dark.matches ? "dark" : "light");
  const icon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">${d}</svg>`;
  const MOON = icon('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>');
  const SUN = icon('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>');
  const sync = () => { const d = current() === "dark", label = d ? "Switch to light theme" : "Switch to dark theme"; b.innerHTML = d ? SUN : MOON; b.setAttribute("aria-label", label); b.title = label; };
  b.addEventListener("click", () => {
    const next = current() === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try { localStorage.setItem("sus-theme", next); } catch (e) { /* private browsing: the choice lasts for this page only */ }
    sync();
  });
  dark.addEventListener("change", sync);
  sync();
}

// ---------- explore.html: one explorer at a time, chosen by the address (#mask or #amongus) ----------
function explorerTabs() {
  const tabs = [...document.querySelectorAll("section.xp")];
  if (!tabs.length) return;
  const show = () => {
    const cur = tabs.find(t => "#" + t.id === location.hash) || tabs[0];
    tabs.forEach(t => { t.hidden = t !== cur; });
    document.querySelectorAll(".topnav nav a").forEach(a => a.hash === "#" + cur.id ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
    scrollTo(0, 0);
  };
  addEventListener("hashchange", show);
  show();
}

// ---------- boot: each part starts only on the page that holds it ----------
themeButton();
explorerTabs();
if ($("#crowd-stage")) try { crowd(); } catch (e) { console.error("crowd", e); }
if ($("#mask-bars") || $("#mask-list")) try { mask(); } catch (e) { console.error("mask", e); }
if ($("#au-game")) try { amongUs(); } catch (e) { console.error("amongUs", e); }
if ($("#fig2")) fetch("data/results.json", {cache: "no-cache"}).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(d => {
  D = d;
  [fig2, frontier, amongUsRates].forEach(f => { try { f(); } catch (e) { console.error(f.name, e); } });
}).catch(e => console.error(e));
}
