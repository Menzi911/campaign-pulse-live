// =====================================================================
// Campaign Pulse — SVG chart builders
// Specs: 2px lines, bars ≤24px with 4px rounded data-ends (square at
// baseline), hairline solid gridlines, 2px surface gaps between fills,
// crosshair tooltip on lines, per-mark tooltip on bars, legend for ≥2
// series, text in text tokens (never series color).
// =====================================================================

const Charts = (() => {
  const NS = "http://www.w3.org/2000/svg";
  // Validated categorical palette (light mode) — see dataviz reference palette.
  const SERIES = ["#2a78d6", "#1baf7a", "#eda100", "#008300", "#4a3aa7", "#e34948", "#e87ba4", "#eb6834"];
  // Ordinal (funnel) ramp — blue sequential steps 250→650.
  const ORDINAL = ["#86b6ef", "#5598e7", "#3987e5", "#256abf", "#1c5cab", "#104281"];
  const STATUS = { good: "#0ca30c", warning: "#fab219", serious: "#ec835a", critical: "#d03b3b" };
  const INK = { primary: "#0b0b0b", secondary: "#52514e", muted: "#898781", grid: "#e1e0d9", axis: "#c3c2b7", surface: "#ffffff" };

  function el(tag, attrs = {}, parent) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }

  // ---- tooltip singleton ------------------------------------------------
  let tipEl = null;
  function tip() {
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.className = "cp-tooltip";
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }
  function showTip(x, y, rows, title) {
    const t = tip();
    t.replaceChildren();
    if (title) {
      const h = document.createElement("div");
      h.className = "tt-title"; h.textContent = title;
      t.appendChild(h);
    }
    for (const r of rows) {
      const row = document.createElement("div");
      row.className = "tt-row";
      if (r.color) {
        const key = document.createElement("span");
        key.className = "tt-key"; key.style.background = r.color;
        row.appendChild(key);
      }
      const val = document.createElement("span");
      val.className = "tt-val"; val.textContent = r.value;
      const lab = document.createElement("span");
      lab.className = "tt-lab"; lab.textContent = r.label;
      row.appendChild(val); row.appendChild(lab);
      t.appendChild(row);
    }
    t.style.display = "block";
    const bw = t.offsetWidth, bh = t.offsetHeight;
    let px = x + 14, py = y - bh - 10;
    if (px + bw > window.innerWidth - 8) px = x - bw - 14;
    if (py < 8) py = y + 14;
    t.style.left = px + "px"; t.style.top = py + "px";
  }
  function hideTip() { if (tipEl) tipEl.style.display = "none"; }

  function niceTicks(max, n = 4) {
    if (max <= 0) return [0, 1];
    const raw = max / n;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
    const ticks = [];
    for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(v);
    if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
    return ticks;
  }

  function legend(container, items) {
    const lg = document.createElement("div");
    lg.className = "cp-legend";
    for (const it of items) {
      const row = document.createElement("span");
      row.className = "cp-legend-item";
      const sw = document.createElement("span");
      sw.className = it.line ? "cp-legend-line" : "cp-legend-swatch";
      sw.style.background = it.color;
      const lab = document.createElement("span");
      lab.textContent = it.name;
      row.appendChild(sw); row.appendChild(lab);
      lg.appendChild(row);
    }
    container.appendChild(lg);
    return lg;
  }

  // ---- line chart with crosshair tooltip --------------------------------
  // opts: {labels:[], series:[{name, values:[], color?}], height?, fmt?, fmtAxis?}
  function line(container, opts) {
    container.replaceChildren();
    const H = opts.height || 220;
    const W = container.clientWidth || 600;
    const m = { t: 12, r: 16, b: 26, l: 46 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const fmt = opts.fmt || ((v) => FMT.num(v));
    const fmtAxis = opts.fmtAxis || fmt;
    const series = opts.series.map((s, i) => ({ ...s, color: s.color || SERIES[i % SERIES.length] }));
    if (series.length >= 2) legend(container, series.map((s) => ({ name: s.name, color: s.color, line: true })));

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H, role: "img" });
    container.appendChild(svg);
    const n = opts.labels.length;
    const max = Math.max(1, ...series.flatMap((s) => s.values));
    const ticks = niceTicks(max);
    const top = ticks[ticks.length - 1];
    const x = (i) => m.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
    const y = (v) => m.t + ih - (v / top) * ih;

    for (const t of ticks) {
      el("line", { x1: m.l, x2: m.l + iw, y1: y(t), y2: y(t), stroke: INK.grid, "stroke-width": 1 }, svg);
      el("text", { x: m.l - 8, y: y(t) + 3.5, "text-anchor": "end", "font-size": 10.5, fill: INK.muted, style: "font-variant-numeric: tabular-nums" }, svg).textContent = fmtAxis(t);
    }
    el("line", { x1: m.l, x2: m.l + iw, y1: y(0), y2: y(0), stroke: INK.axis, "stroke-width": 1 }, svg);
    // x labels: first, ~quarter marks, last
    const idxs = n <= 6 ? opts.labels.map((_, i) => i) : [0, Math.round(n * 0.25), Math.round(n * 0.5), Math.round(n * 0.75), n - 1];
    for (const i of idxs) {
      el("text", { x: x(i), y: m.t + ih + 17, "text-anchor": i === 0 ? "start" : i === n - 1 ? "end" : "middle", "font-size": 10.5, fill: INK.muted }, svg).textContent = opts.labels[i];
    }

    for (const s of series) {
      const d = s.values.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join(" ");
      if (opts.area) el("path", { d: d + ` L ${x(n - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`, fill: s.color, opacity: 0.1 }, svg);
      el("path", { d, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
      // end marker with surface ring
      el("circle", { cx: x(n - 1), cy: y(s.values[n - 1]), r: 6, fill: INK.surface }, svg);
      el("circle", { cx: x(n - 1), cy: y(s.values[n - 1]), r: 4, fill: s.color }, svg);
    }

    // crosshair + hover layer
    const cross = el("line", { y1: m.t, y2: m.t + ih, stroke: INK.axis, "stroke-width": 1, visibility: "hidden" }, svg);
    const dots = series.map((s) => {
      const g = el("g", { visibility: "hidden" }, svg);
      el("circle", { r: 6, fill: INK.surface }, g);
      el("circle", { r: 4, fill: s.color }, g);
      return g;
    });
    const hit = el("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent" }, svg);
    hit.addEventListener("pointermove", (ev) => {
      const rect = svg.getBoundingClientRect();
      const sx = ((ev.clientX - rect.left) / rect.width) * W;
      const i = Math.max(0, Math.min(n - 1, Math.round(((sx - m.l) / iw) * (n - 1))));
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i));
      cross.setAttribute("visibility", "visible");
      series.forEach((s, k) => {
        dots[k].setAttribute("transform", `translate(${x(i)},${y(s.values[i])})`);
        dots[k].setAttribute("visibility", "visible");
      });
      showTip(ev.clientX, ev.clientY,
        series.map((s) => ({ color: s.color, value: fmt(s.values[i]), label: s.name })),
        opts.labels[i]);
    });
    hit.addEventListener("pointerleave", () => {
      cross.setAttribute("visibility", "hidden");
      dots.forEach((d) => d.setAttribute("visibility", "hidden"));
      hideTip();
    });
    return svg;
  }

  // ---- horizontal bar chart ---------------------------------------------
  // opts: {items:[{label, value, color?, sub?, onClick?}], fmt?, height?, max?}
  // One series → one color (slot 1). Value at bar tip.
  function barsH(container, opts) {
    container.replaceChildren();
    const items = opts.items;
    const W = container.clientWidth || 600;
    const rowH = opts.rowH || 34, barH = Math.min(22, rowH - 12);
    const labW = opts.labW || Math.min(190, W * 0.32);
    const valW = 66;
    const H = items.length * rowH + 6;
    const iw = W - labW - valW - 12;
    const fmt = opts.fmt || ((v) => FMT.num(v));
    const max = opts.max || Math.max(1, ...items.map((i) => Math.abs(i.value)));
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H, role: "img" }, );
    container.appendChild(svg);

    items.forEach((it, i) => {
      const cy = i * rowH + rowH / 2 + 3;
      const w = Math.max(2, (Math.abs(it.value) / max) * iw);
      const color = it.color || SERIES[0];
      const g = el("g", { style: it.onClick ? "cursor:pointer" : "" }, svg);
      const lab = el("text", { x: labW - 10, y: cy + 4, "text-anchor": "end", "font-size": 12, fill: INK.secondary }, g);
      lab.textContent = it.label.length > 26 ? it.label.slice(0, 25) + "…" : it.label;
      // 4px rounded data-end, square baseline: path with right-side radius only
      const x0 = labW, r = Math.min(4, w / 2);
      el("path", {
        d: `M ${x0} ${cy - barH / 2} L ${x0 + w - r} ${cy - barH / 2} Q ${x0 + w} ${cy - barH / 2} ${x0 + w} ${cy - barH / 2 + r} L ${x0 + w} ${cy + barH / 2 - r} Q ${x0 + w} ${cy + barH / 2} ${x0 + w - r} ${cy + barH / 2} L ${x0} ${cy + barH / 2} Z`,
        fill: color,
      }, g);
      el("text", { x: x0 + w + 8, y: cy + 4, "font-size": 12, fill: INK.primary, "font-weight": 600, style: "font-variant-numeric: tabular-nums" }, g).textContent = fmt(it.value);
      // hit target: whole row
      const hit = el("rect", { x: 0, y: i * rowH, width: W, height: rowH, fill: "transparent" }, g);
      hit.addEventListener("pointermove", (ev) => showTip(ev.clientX, ev.clientY,
        [{ color, value: fmt(it.value), label: it.label }, ...(it.tipExtra || [])]));
      hit.addEventListener("pointerleave", hideTip);
      if (it.onClick) hit.addEventListener("click", it.onClick);
      hit.addEventListener("pointerenter", () => g.setAttribute("opacity", "0.85"));
      hit.addEventListener("pointerout", () => g.setAttribute("opacity", "1"));
    });
    return svg;
  }

  // ---- stacked horizontal 2-series bar (e.g. digital vs call-centre) -----
  // opts: {items:[{label, a, b}], names:[nameA,nameB], colors?, fmt?}
  function stackedH(container, opts) {
    container.replaceChildren();
    const colors = opts.colors || [SERIES[0], SERIES[2]];
    legend(container, opts.names.map((n, i) => ({ name: n, color: colors[i] })));
    const items = opts.items;
    const W = container.clientWidth || 600;
    const rowH = 34, barH = 20;
    const labW = Math.min(190, W * 0.32), valW = 70;
    const H = items.length * rowH + 6;
    const iw = W - labW - valW - 12;
    const fmt = opts.fmt || ((v) => FMT.num(v));
    const max = Math.max(1, ...items.map((i) => i.a + i.b));
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H }, );
    container.appendChild(svg);

    items.forEach((it, i) => {
      const cy = i * rowH + rowH / 2 + 3;
      const total = it.a + it.b;
      const wA = (it.a / max) * iw, wB = (it.b / max) * iw;
      const g = el("g", {}, svg);
      const lab = el("text", { x: labW - 10, y: cy + 4, "text-anchor": "end", "font-size": 12, fill: INK.secondary }, g);
      lab.textContent = it.label.length > 26 ? it.label.slice(0, 25) + "…" : it.label;
      const x0 = labW;
      el("rect", { x: x0, y: cy - barH / 2, width: Math.max(1, wA), height: barH, fill: colors[0] }, g);
      // 2px surface gap between segments; rounded end on final segment
      const rB = Math.min(4, wB / 2);
      if (wB > 1) el("path", {
        d: `M ${x0 + wA + 2} ${cy - barH / 2} L ${x0 + wA + 2 + wB - rB} ${cy - barH / 2} Q ${x0 + wA + 2 + wB} ${cy - barH / 2} ${x0 + wA + 2 + wB} ${cy - barH / 2 + rB} L ${x0 + wA + 2 + wB} ${cy + barH / 2 - rB} Q ${x0 + wA + 2 + wB} ${cy + barH / 2} ${x0 + wA + 2 + wB - rB} ${cy + barH / 2} L ${x0 + wA + 2} ${cy + barH / 2} Z`,
        fill: colors[1],
      }, g);
      el("text", { x: x0 + wA + wB + 10, y: cy + 4, "font-size": 12, fill: INK.primary, "font-weight": 600, style: "font-variant-numeric: tabular-nums" }, g).textContent = fmt(total);
      const hit = el("rect", { x: 0, y: i * rowH, width: W, height: rowH, fill: "transparent" }, g);
      hit.addEventListener("pointermove", (ev) => showTip(ev.clientX, ev.clientY, [
        { color: colors[0], value: fmt(it.a), label: opts.names[0] },
        { color: colors[1], value: fmt(it.b), label: opts.names[1] },
        { value: it.a + it.b ? FMT.pct(it.b / (it.a + it.b), 0) : "0%", label: opts.names[1] + " share" },
      ], it.label));
      hit.addEventListener("pointerleave", hideTip);
    });
    return svg;
  }

  // ---- funnel (ordinal ramp, clickable stages) ---------------------------
  // opts: {stages:[{key,label,value}], onStage?, lostFmt?}
  function funnel(container, opts) {
    container.replaceChildren();
    const stages = opts.stages;
    const W = container.clientWidth || 600;
    const rowH = 52, barH = 24;
    const labW = Math.min(200, W * 0.3);
    const H = stages.length * rowH + 4;
    const iw = W - labW - 90;
    const max = Math.max(1, stages[0].value);
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: "100%", height: H }, );
    container.appendChild(svg);

    stages.forEach((s, i) => {
      const cy = i * rowH + rowH / 2;
      const w = Math.max(3, (s.value / max) * iw);
      const color = ORDINAL[Math.min(i, ORDINAL.length - 1)];
      const g = el("g", { style: opts.onStage ? "cursor:pointer" : "" }, svg);
      el("text", { x: labW - 12, y: cy, "text-anchor": "end", "font-size": 12.5, fill: INK.secondary, "dominant-baseline": "middle" }, g).textContent = s.label;
      const r = Math.min(4, w / 2);
      el("path", {
        d: `M ${labW} ${cy - barH / 2} L ${labW + w - r} ${cy - barH / 2} Q ${labW + w} ${cy - barH / 2} ${labW + w} ${cy - barH / 2 + r} L ${labW + w} ${cy + barH / 2 - r} Q ${labW + w} ${cy + barH / 2} ${labW + w - r} ${cy + barH / 2} L ${labW} ${cy + barH / 2} Z`,
        fill: color,
      }, g);
      el("text", { x: labW + w + 10, y: cy, "font-size": 12.5, "font-weight": 600, fill: INK.primary, "dominant-baseline": "middle", style: "font-variant-numeric: tabular-nums" }, g).textContent = FMT.num(s.value);
      if (i > 0) {
        const prev = stages[i - 1].value;
        const keep = prev ? s.value / prev : 0;
        el("text", { x: labW, y: cy - barH / 2 - 6, "font-size": 10.5, fill: INK.muted }, g).textContent =
          `↓ ${FMT.pct(1 - keep, 1)} drop-off (${FMT.pct(keep, 0)} continue)`;
      }
      const hit = el("rect", { x: 0, y: i * rowH, width: W, height: rowH, fill: "transparent" }, g);
      hit.addEventListener("pointermove", (ev) => {
        const rows = [{ color, value: FMT.num(s.value), label: s.label }];
        if (i > 0) rows.push({ value: FMT.pct(1 - s.value / Math.max(1, stages[i - 1].value)), label: "drop-off from " + stages[i - 1].label });
        if (s.tipExtra) rows.push(...s.tipExtra);
        showTip(ev.clientX, ev.clientY, rows);
      });
      hit.addEventListener("pointerleave", hideTip);
      if (opts.onStage) hit.addEventListener("click", () => opts.onStage(s, i));
      hit.addEventListener("pointerenter", () => g.setAttribute("opacity", "0.88"));
      hit.addEventListener("pointerout", () => g.setAttribute("opacity", "1"));
    });
    return svg;
  }

  // ---- sparkline (for stat tiles) -----------------------------------------
  function spark(container, values, color = "#9ec5f4", accent = SERIES[0]) {
    const W = 96, H = 28;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, "aria-hidden": "true" });
    const max = Math.max(1, ...values), min = Math.min(0, ...values);
    const denom = Math.max(1, values.length - 1);
    const x = (i) => (i / denom) * (W - 6) + 3;
    const y = (v) => H - 3 - ((v - min) / (max - min || 1)) * (H - 8);
    const d = values.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join(" ");
    el("path", { d, fill: "none", stroke: color, "stroke-width": 1.5, "stroke-linejoin": "round" }, svg);
    el("circle", { cx: x(values.length - 1), cy: y(values[values.length - 1]), r: 2.5, fill: accent }, svg);
    container.appendChild(svg);
    return svg;
  }

  return { SERIES, ORDINAL, STATUS, INK, line, barsH, stackedH, funnel, spark, showTip, hideTip, legend };
})();
