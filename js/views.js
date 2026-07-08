// =====================================================================
// Campaign Pulse — views
// Every view renders into #view-root and reads App.state (filters etc).
// =====================================================================

// tiny DOM builder — text only (no innerHTML), safe for data-driven labels
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style") e.style.cssText = v;
    else e.setAttribute(k, v);
  }
  for (const kid of kids) {
    if (kid == null) continue;
    e.appendChild(typeof kid === "string" ? document.createTextNode(kid) : kid);
  }
  return e;
}

const Views = (() => {
  const S = () => App.state;

  // remembers last-rendered values so an auto-refresh can flash what changed —
  // makes "live" visible even when a big total barely moves.
  const flashMem = {};
  function flashIfChanged(key, value, node) {
    if (!key) return;
    if (flashMem[key] !== undefined && flashMem[key] !== value) {
      node.classList.add("flash");
      // restart the animation reliably
      void node.offsetWidth;
    }
    flashMem[key] = value;
  }

  // ---------- shared bits -------------------------------------------------
  function viewTitle(title, sub) {
    return h("div", { class: "view-title" }, h("h2", { text: title }), sub ? h("span", { class: "sub", text: sub }) : null);
  }

  function tile(label, value, opts = {}) {
    const t = h("div", { class: "card tile" + (opts.cls ? " " + opts.cls : "") });
    if (opts.onclick) { t.classList.add("alert-tile"); t.addEventListener("click", opts.onclick); }
    t.appendChild(h("div", { class: "t-label", text: label }));
    const row = h("div", { class: "t-row" });
    const valEl = h("div", { class: "t-value", text: value });
    flashIfChanged(opts.flashKey || (opts.flash ? "tile:" + label : null), value, t);
    row.appendChild(valEl);
    if (opts.spark) { const sp = h("div"); Charts.spark(sp, opts.spark); row.appendChild(sp); }
    t.appendChild(row);
    if (opts.delta != null && isFinite(opts.delta)) {
      const up = opts.delta >= 0;
      const good = opts.upIsBad ? !up : up;
      t.appendChild(h("div", {
        class: "t-delta " + (good ? "up" : "down"),
        text: `${up ? "▲" : "▼"} ${Math.abs(opts.delta * 100).toFixed(0)}% ${opts.deltaLabel || "vs prior period"}`,
      }));
    } else if (opts.sub) t.appendChild(h("div", { class: "t-delta", text: opts.sub }));
    return t;
  }

  function liveStat(label, value) {
    const node = h("div", { class: "live-stat" },
      h("div", { class: "ls-val", text: value }), h("div", { class: "ls-lab", text: label }));
    flashIfChanged("live:" + label, value, node);
    return node;
  }

  // cumulative intraday lines for today (Leads / Opened / Applications)
  function drawIntraday(host, opts = {}) {
    const buckets = Engine.intradaySeries(DATA.leads);
    if (!buckets.length) { host.appendChild(h("p", { class: "empty", text: "Waiting for today’s first events…" })); return; }
    let cs = 0, co = 0, ca = 0;
    const sent = [], opened = [], applied = [];
    for (const b of buckets) { cs += b.sent; co += b.opened; ca += b.applied; sent.push(cs); opened.push(co); applied.push(ca); }
    Charts.line(host, {
      labels: buckets.map((b) => b.label),
      series: [
        { name: "Leads (cumulative)", values: sent },
        { name: "Opened", values: opened },
        { name: "Applications", values: applied },
      ],
      height: opts.height || 230, area: true,
    });
  }

  function liveTodayCard() {
    const stats = (typeof Live !== "undefined") ? Live.todayStats() : { sent: 0, opened: 0, applied: 0, issued: 0, revenue: 0 };
    const card = h("div", { class: "card live-today" });
    card.appendChild(h("div", { class: "card-head" },
      h("h3", {}, h("span", { class: "live-tag" }, h("span", { class: "live-dot-sm" }), "LIVE"), " Today so far"),
      h("button", { class: "linklike", text: "Scope the whole board to today →", onclick: () => { S().filters.days = 1; App.savePrefs(); App.render(); } })));
    card.appendChild(h("p", { class: "card-sub", text: "Every lead and funnel event booked today, building through the day in real time" }));
    card.appendChild(h("div", { class: "live-stat-row" },
      liveStat("Leads today", FMT.num(stats.sent)),
      liveStat("Opened", FMT.num(stats.opened)),
      liveStat("Applications", FMT.num(stats.applied)),
      liveStat("Policies issued", FMT.num(stats.issued)),
      liveStat("Revenue today", FMT.currency(stats.revenue))));
    const intraHost = h("div");
    card.appendChild(intraHost);
    requestAnimationFrame(() => drawIntraday(intraHost));
    return card;
  }

  function roiBadge(roi) {
    const cls = roi > 1 ? "good" : roi > 0 ? "neutral" : roi > -0.3 ? "warning" : "critical";
    return h("span", { class: "badge " + cls, text: FMT.roi(roi) });
  }

  function statusBadgeFor(campaignId, insights) {
    const mine = insights.filter((i) => i.campaignId === campaignId && i.severity !== "good");
    if (!mine.length) return h("span", { class: "badge good", text: "Healthy" });
    const worst = mine[0];
    const label = { critical: "Critical", serious: "At risk", warning: "Watch" }[worst.severity] || "Watch";
    return h("span", { class: "badge " + worst.severity, text: label });
  }

  // KPI deltas: current N-day window vs the prior N days (via 2N − N)
  function windowDeltas(filters) {
    if (filters.days >= SIM_DAYS) return null;
    const cur = Engine.summary(filters);
    const both = Engine.summary({ ...filters, days: Math.min(SIM_DAYS, filters.days * 2) });
    const prior = {
      totalLeads: both.totalLeads - cur.totalLeads,
      digitalLeads: both.digitalLeads - cur.digitalLeads,
      ccLeads: both.ccLeads - cur.ccLeads,
      revenue: both.revenue - cur.revenue,
      cost: both.cost - cur.cost,
    };
    prior.roi = prior.cost > 0 ? (prior.revenue - prior.cost) / prior.cost : 0;
    const d = (c, p) => (p > 0 ? (c - p) / p : null);
    return {
      leads: d(cur.totalLeads, prior.totalLeads),
      digital: d(cur.digitalLeads, prior.digitalLeads),
      cc: d(cur.ccLeads, prior.ccLeads),
      revenue: d(cur.revenue, prior.revenue),
      cost: d(cur.cost, prior.cost),
      roi: prior.roi ? (cur.roi - prior.roi) / Math.abs(prior.roi) : null,
    };
  }

  // =========================================================================
  // HOME
  // =========================================================================
  function home(root) {
    const filters = S().filters;
    const sum = Engine.summary(filters);
    const insights = App.insightsAll();
    const deltas = windowDeltas(filters) || {};
    const openAlerts = insights.filter((i) => i.severity !== "good" && !App.decisionFor(i.id));

    root.appendChild(viewTitle("Campaign Pulse", "From campaign activity to real-time marketing decisions"));

    // --- natural language Q bar
    const answerHost = h("div");
    const input = h("input", { type: "text", placeholder: "Ask anything… e.g. “Which campaign has the highest ROI this month?”", "aria-label": "Ask a question" });
    const ask = () => { const p = NLQ.parse(input.value); if (p) renderAnswer(answerHost, p, input.value); };
    // restore the open answer across live auto-refreshes
    if (S().lastQuestion) {
      input.value = S().lastQuestion;
      const p = NLQ.parse(S().lastQuestion);
      if (p) renderAnswer(answerHost, p, S().lastQuestion, true);
    }
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") ask(); });
    const nlq = h("div", { class: "nlq" },
      h("p", { class: "nlq-label", text: "Ask Campaign Pulse" }),
      h("div", { class: "nlq-row" }, input, h("button", { text: "Ask", onclick: ask })),
      h("div", { class: "nlq-suggest" },
        ...NLQ.SUGGESTIONS.map((s) => h("button", { text: s, onclick: () => { input.value = s; ask(); } }))));
    root.appendChild(nlq);
    root.appendChild(answerHost);

    // --- KPI cards
    const trend = Engine.dailySeries(sum.leads, Engine.minDay(filters));
    const grid = h("div", { class: "grid kpi-grid" },
      tile("Total campaigns", String(sum.campaigns), { sub: CAMPAIGN_TYPES.length + " campaign types", flash: true }),
      tile("Total leads", FMT.num(sum.totalLeads), { delta: deltas.leads, spark: trend.map((r) => r.sent), flash: true }),
      tile("Verified digital leads", FMT.num(sum.digitalLeads), { delta: deltas.digital, flash: true }),
      tile("Call-centre allocated", FMT.num(sum.ccLeads), { delta: deltas.cc, upIsBad: true, onclick: () => App.go("attribution"), flash: true }),
      tile("Total revenue", FMT.currency(sum.revenue), { delta: deltas.revenue, spark: trend.map((r) => r.revenue), flash: true }),
      tile("Total cost", FMT.currency(sum.cost), { delta: deltas.cost, upIsBad: true, flash: true }),
      tile("Average ROI", FMT.roi(sum.roi), { delta: deltas.roi, flash: true }),
      tile("Alerts", String(openAlerts.length), { cls: openAlerts.length ? "" : "", sub: openAlerts.length ? "needs attention — view" : "all clear", onclick: () => App.go("insights"), flash: true }),
    );
    root.appendChild(grid);

    // --- always-on live card
    root.appendChild(liveTodayCard());

    const intraday = filters.days <= 1;

    // --- charts row
    const row = h("div", { class: "grid main-side" });
    const cTrend = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h3", { text: intraday ? "Through the funnel, by time of day" : "Leads through the funnel, daily" })),
      h("p", { class: "card-sub", text: intraday ? "Today’s cumulative build — sent vs opened vs applications" : "Sent vs opened vs applications submitted — the shape of demand over the selected period" }));
    const trendHost = h("div"); cTrend.appendChild(trendHost); row.appendChild(cTrend);

    const cAlerts = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h3", { text: "What needs attention" }),
        h("button", { class: "linklike", text: "All insights →", onclick: () => App.go("insights") })));
    for (const ins of openAlerts.slice(0, 3)) {
      cAlerts.appendChild(h("div", { class: "insight card " + ins.severity, style: "margin-top:10px; padding:12px; box-shadow:none;", onclick: () => App.go("insights", { focus: ins.id }) },
        h("span", { class: "badge " + ins.severity, text: ins.severity.toUpperCase() }),
        h("h4", { text: ins.title }),
        h("div", { class: "conf-meter" }, "Confidence ",
          h("span", { class: "conf-track" }, h("span", { class: "conf-fill", style: "width:" + ins.confidence * 100 + "%" })),
          h("span", { text: FMT.pct(ins.confidence, 0) }))));
    }
    if (!openAlerts.length) cAlerts.appendChild(h("p", { class: "empty", text: "No open alerts in this period." }));
    row.appendChild(cAlerts);
    root.appendChild(row);

    const row2 = h("div", { class: "grid two-col mt" });
    const cROI = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h3", { text: "ROI by campaign" }),
        h("button", { class: "linklike", text: "Explore campaigns →", onclick: () => App.go("explorer") })),
      h("p", { class: "card-sub", text: "Return on spend in the selected period — click a bar to drill in" }));
    const roiHost = h("div"); cROI.appendChild(roiHost); row2.appendChild(cROI);

    const cArea = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h3", { text: "Leads by business area" }),
        h("button", { class: "linklike", text: "Accountability →", onclick: () => App.go("accountability") })),
      h("p", { class: "card-sub", text: "Verified digital vs call-centre allocated" }));
    const areaHost = h("div"); cArea.appendChild(areaHost); row2.appendChild(cArea);
    root.appendChild(row2);

    requestAnimationFrame(() => {
      if (intraday) drawIntraday(trendHost, { height: 240 });
      else Charts.line(trendHost, {
        labels: trend.map((r) => r.date.slice(5)),
        series: [
          { name: "Sent", values: trend.map((r) => r.sent) },
          { name: "Opened", values: trend.map((r) => r.opened) },
          { name: "Applications", values: trend.map((r) => r.applied) },
        ],
        height: 240,
      });
      const rows = Engine.campaignTable(filters, S().ccWeight);
      Charts.barsH(roiHost, {
        items: rows.map((r) => ({
          label: r.def.name, value: r.roi,
          color: r.roi >= 0 ? Charts.SERIES[0] : Charts.STATUS.critical,
          tipExtra: [{ value: FMT.currency(r.revenue), label: "revenue" }, { value: FMT.currency(r.cost), label: "cost" }],
          onClick: () => App.go("explorer", { campaignId: r.def.id }),
        })),
        fmt: FMT.roi,
      });
      const byArea = Engine.groupSummary(filters, "area");
      Charts.stackedH(areaHost, {
        items: byArea.map((g) => ({ label: g.name, a: g.digital, b: g.cc })),
        names: ["Verified digital", "Call-centre allocated"],
        colors: [Charts.SERIES[0], Charts.SERIES[2]],
      });
    });
  }

  // =========================================================================
  // NLQ ANSWERS — every answer is an interactive visual
  // =========================================================================
  function renderAnswer(host, parsed, raw, isRestore = false) {
    host.replaceChildren();
    S().lastQuestion = raw || null;
    const f = { ...S().filters, days: parsed.days, ...(parsed.entities.area ? { area: parsed.entities.area } : {}), ...(parsed.entities.channel ? { channel: parsed.entities.channel } : {}), ...(parsed.entities.segment ? { segment: parsed.entities.segment } : {}) };
    const card = h("div", { class: "card nlq-answer", style: "margin-bottom:16px" });
    host.appendChild(card);
    const head = h("div", { class: "answer-head" });
    card.appendChild(head);
    const body = h("div");
    const chart = h("div", { class: "mt" });
    card.appendChild(body); card.appendChild(chart);
    const title = (t) => head.insertBefore(h("h3", { text: t }), head.firstChild);
    head.appendChild(h("button", { class: "linklike", text: "✕ dismiss", onclick: () => { S().lastQuestion = null; host.replaceChildren(); } }));
    const lead = (t) => body.insertBefore(h("p", { class: "card-sub", style: "margin-bottom:4px", text: t }), body.firstChild);
    const windowLabel = parsed.days >= 90 ? "last 90 days" : `last ${parsed.days} days`;
    const rows = Engine.campaignTable(f, S().ccWeight).filter((r) => r.leads.length);

    const barItems = (list, valueFn, fmt, colorFn) => Charts.barsH(chart, {
      items: list.map((r) => ({ label: r.name || r.def.name, value: valueFn(r), color: colorFn ? colorFn(r) : undefined, onClick: r.def ? () => App.go("explorer", { campaignId: r.def.id }) : undefined })),
      fmt,
    });

    switch (parsed.intent) {
      case "topROI": {
        const best = rows[0];
        title(`Highest ROI (${windowLabel}): ${best.def.name}`);
        lead(`“${best.def.name}” returned ${FMT.roi(best.roi)} on ${FMT.currency(best.cost)} spend — ${FMT.currency(best.revenue)} in issued-policy revenue. Click any bar to drill into the campaign.`);
        requestAnimationFrame(() => barItems(rows, (r) => r.roi, FMT.roi, (r) => (r.roi >= 0 ? Charts.SERIES[0] : Charts.STATUS.critical)));
        break;
      }
      case "worstROI": {
        const sorted = [...rows].sort((a, b) => a.roi - b.roi);
        title(`Lowest ROI (${windowLabel}): ${sorted[0].def.name}`);
        lead(`“${sorted[0].def.name}” is at ${FMT.roi(sorted[0].roi)} — ${FMT.currency(sorted[0].cost)} spent for ${FMT.currency(sorted[0].revenue)} back.`);
        requestAnimationFrame(() => barItems(sorted, (r) => r.roi, FMT.roi, (r) => (r.roi >= 0 ? Charts.SERIES[0] : Charts.STATUS.critical)));
        break;
      }
      case "leadsByArea": {
        const byArea = Engine.groupSummary(f, "area");
        const top = [...byArea].sort((a, b) => b.count - a.count)[0];
        title(`${top.name} generates the most leads (${windowLabel})`);
        lead(`${top.name} produced ${FMT.num(top.count)} leads (${FMT.pct(top.cc / top.count, 0)} call-centre allocated). Split below.`);
        requestAnimationFrame(() => Charts.stackedH(chart, {
          items: byArea.map((g) => ({ label: g.name, a: g.digital, b: g.cc })),
          names: ["Verified digital", "Call-centre allocated"],
          colors: [Charts.SERIES[0], Charts.SERIES[2]],
        }));
        break;
      }
      case "attribution": {
        const sum = Engine.summary(f);
        title(`${FMT.num(sum.digitalLeads)} verified digital vs ${FMT.num(sum.ccLeads)} call-centre allocated (${windowLabel})`);
        lead(`${FMT.pct(sum.ccLeads / Math.max(1, sum.totalLeads), 0)} of all “digital campaign” leads were allocated by the call centre. Per-campaign split below — open the Attribution Investigator to re-weight and recompute ROI.`);
        body.appendChild(h("button", { class: "chip-btn primary", text: "Open Attribution Investigator →", onclick: () => App.go("attribution") }));
        requestAnimationFrame(() => Charts.stackedH(chart, {
          items: rows.map((r) => ({ label: r.def.name, a: r.digital, b: r.cc })),
          names: ["Verified digital", "Call-centre allocated"],
          colors: [Charts.SERIES[0], Charts.SERIES[2]],
        }));
        break;
      }
      case "dropoff": {
        const leads = Engine.filterLeads(f);
        const bySeg = SEGMENTS.map((seg) => {
          const clicked = leads.filter((l) => l.segment === seg && l.clickedAt);
          const applied = clicked.filter((l) => l.applicationSubmitted);
          return { name: seg, rate: clicked.length ? applied.length / clicked.length : 0, n: clicked.length };
        }).filter((s) => s.n > 50).sort((a, b) => a.rate - b.rate);
        const worst = bySeg[0];
        title(`${worst.name} drop off hardest at the application step`);
        lead(`Only ${FMT.pct(worst.rate)} of ${worst.name} who click go on to submit an application — the weakest click→application conversion of any segment (${windowLabel}).`);
        body.appendChild(h("button", { class: "chip-btn primary", text: "Open Journey Explorer →", onclick: () => App.go("journey") }));
        requestAnimationFrame(() => Charts.barsH(chart, {
          items: bySeg.map((s) => ({ label: s.name, value: s.rate, color: s === worst ? Charts.STATUS.serious : Charts.SERIES[0] })),
          fmt: (v) => FMT.pct(v, 1),
        }));
        break;
      }
      case "optimise": {
        const alloc = Engine.optimise();
        const sim = Engine.simulate(alloc);
        const base = Engine.simulate({});
        const moves = sim.perCampaign.map((p) => ({ ...p, delta: p.newBudget - p.curBudget })).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 5);
        title(`Reallocating spend lifts portfolio ROI from ${FMT.roi(base.roi)} to ${FMT.roi(sim.roi)}`);
        lead(`Same total budget, moved toward the highest marginal-return campaigns. Projected: ${FMT.currency(sim.revenue - base.revenue)} additional revenue and ${FMT.num(sim.leads - base.leads)} leads per 90 days. Biggest moves below (daily budget).`);
        body.appendChild(h("button", { class: "chip-btn teal", text: "Open in ROI Simulator →", onclick: () => App.go("simulator", { alloc }) }));
        requestAnimationFrame(() => Charts.barsH(chart, {
          items: moves.map((m) => ({ label: m.def.name, value: m.delta, color: m.delta >= 0 ? Charts.STATUS.good : Charts.STATUS.critical })),
          fmt: (v) => (v >= 0 ? "+" : "−") + FMT.currency(Math.abs(v)),
          max: Math.max(...moves.map((m) => Math.abs(m.delta))),
        }));
        break;
      }
      case "segmentValue": case "channelValue": {
        const dim = parsed.intent === "segmentValue" ? "segment" : "channel";
        const groups = Engine.groupSummary(f, dim);
        title(`${groups[0].name} generates the most value (${windowLabel})`);
        lead(`${groups[0].name}: ${FMT.currency(groups[0].revenue)} revenue at ${FMT.roi(groups[0].roi)} ROI.`);
        requestAnimationFrame(() => barItems(groups, (g) => g.revenue, FMT.currency));
        break;
      }
      case "teamROI": {
        const groups = Engine.groupSummary(f, "team").sort((a, b) => b.roi - a.roi);
        title(`${groups[0].name} leads on ROI (${windowLabel})`);
        lead(`${groups[0].name} is returning ${FMT.roi(groups[0].roi)}; ${groups[groups.length - 1].name} is the drag at ${FMT.roi(groups[groups.length - 1].roi)}.`);
        requestAnimationFrame(() => barItems(groups, (g) => g.roi, FMT.roi, (g) => (g.roi >= 0 ? Charts.SERIES[0] : Charts.STATUS.critical)));
        break;
      }
      case "leadCount": {
        const sum = Engine.summary(f);
        title(`${FMT.num(sum.totalLeads)} leads in the ${windowLabel}`);
        lead(`${FMT.num(sum.digitalLeads)} verified digital, ${FMT.num(sum.ccLeads)} call-centre allocated. Daily volume below.`);
        const trend = Engine.dailySeries(sum.leads, Engine.minDay(f));
        requestAnimationFrame(() => Charts.line(chart, { labels: trend.map((r) => r.date.slice(5)), series: [{ name: "Leads", values: trend.map((r) => r.sent) }], height: 180, area: true }));
        break;
      }
      case "revenueTrend": {
        const sum = Engine.summary(f);
        title(`${FMT.currency(sum.revenue)} revenue in the ${windowLabel}`);
        lead(`From ${FMT.num(sum.policies)} issued policies. Daily revenue below.`);
        const trend = Engine.dailySeries(sum.leads, Engine.minDay(f));
        requestAnimationFrame(() => Charts.line(chart, { labels: trend.map((r) => r.date.slice(5)), series: [{ name: "Revenue", values: trend.map((r) => r.revenue) }], height: 180, area: true, fmt: FMT.currency, fmtAxis: FMT.currency }));
        break;
      }
      case "alerts": {
        const open = App.insights.filter((i) => i.severity !== "good");
        title(`${open.length} things need attention`);
        for (const ins of open.slice(0, 4)) {
          body.appendChild(h("div", { class: "insight card " + ins.severity, style: "margin-top:8px; padding:10px 12px; box-shadow:none; cursor:pointer", onclick: () => App.go("insights", { focus: ins.id }) },
            h("h4", { style: "margin:0", text: ins.title })));
        }
        break;
      }
      default: {
        title("I didn’t quite get that — try one of these");
        body.appendChild(h("div", { class: "nlq-suggest", style: "margin-top:8px" },
          ...NLQ.SUGGESTIONS.map((s) => h("button", { class: "chip-btn", text: s, onclick: () => renderAnswer(host, NLQ.parse(s), s) }))));
      }
    }
    if (!isRestore) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  // =========================================================================
  // CAMPAIGN EXPLORER
  // =========================================================================
  function explorer(root, params = {}) {
    const filters = S().filters;
    if (params.campaignId) return campaignDetail(root, params.campaignId);

    root.appendChild(viewTitle("Campaign Explorer", "Click a campaign to drill in · tick two or more to compare"));
    const rows = Engine.campaignTable(filters, S().ccWeight);
    const selected = new Set();

    const cmpHost = h("div");
    const card = h("div", { class: "card" });
    const cmpBtn = h("button", { class: "chip-btn primary", text: "Compare selected", style: "display:none", onclick: () => renderCompare(cmpHost, [...selected]) });
    card.appendChild(h("div", { class: "card-head" }, h("h3", { text: `${rows.length} campaigns in scope` }), cmpBtn));

    const tbl = h("table", { class: "cp" },
      h("thead", {}, h("tr", {},
        h("th"), h("th", { text: "Campaign" }), h("th", { text: "Team" }), h("th", { text: "Type" }),
        h("th", { class: "num", text: "Leads" }), h("th", { class: "num", text: "CC share" }),
        h("th", { class: "num", text: "Policies" }), h("th", { class: "num", text: "Cost" }),
        h("th", { class: "num", text: "Revenue" }), h("th", { class: "num", text: "ROI" }), h("th", { text: "Status" }))));
    const tb = h("tbody");
    for (const r of rows) {
      const cb = h("input", { type: "checkbox", "aria-label": "select " + r.def.name });
      cb.addEventListener("click", (e) => e.stopPropagation());
      cb.addEventListener("change", () => {
        cb.checked ? selected.add(r.def.id) : selected.delete(r.def.id);
        cmpBtn.style.display = selected.size >= 2 ? "" : "none";
        cmpBtn.textContent = `Compare selected (${selected.size})`;
      });
      const tr = h("tr", { class: "clickable", onclick: () => App.go("explorer", { campaignId: r.def.id }) },
        h("td", {}, cb),
        h("td", {}, h("strong", { text: r.def.name })),
        h("td", { text: r.def.team }),
        h("td", { text: r.def.type }),
        h("td", { class: "num", text: FMT.num(r.leads.length) }),
        h("td", { class: "num", text: FMT.pct(r.ccShare, 0) }),
        h("td", { class: "num", text: String(r.funnel.issued) }),
        h("td", { class: "num", text: FMT.currency(r.cost) }),
        h("td", { class: "num", text: FMT.currency(r.revenue) }),
        h("td", { class: "num" }, roiBadge(r.roi)),
        h("td", {}, statusBadgeFor(r.def.id, App.insights)));
      tb.appendChild(tr);
    }
    tbl.appendChild(tb);
    card.appendChild(h("div", { class: "tbl-wrap" }, tbl));
    root.appendChild(card);
    root.appendChild(cmpHost);
  }

  function renderCompare(host, ids) {
    host.replaceChildren();
    const filters = S().filters;
    const rows = Engine.campaignTable(filters, S().ccWeight).filter((r) => ids.includes(r.def.id)).slice(0, 4);
    const card = h("div", { class: "card mt" },
      h("div", { class: "card-head" }, h("h3", { text: "Side-by-side comparison" }),
        h("button", { class: "linklike", text: "✕ close", onclick: () => host.replaceChildren() })));
    const metrics = [
      ["Leads", (r) => FMT.num(r.leads.length)],
      ["Verified digital share", (r) => FMT.pct(1 - r.ccShare, 0)],
      ["Open rate", (r) => FMT.pct(r.funnel.delivered ? r.funnel.opened / r.funnel.delivered : 0)],
      ["Click→application", (r) => FMT.pct(r.funnel.clicked ? r.funnel.applied / r.funnel.clicked : 0)],
      ["Policies issued", (r) => String(r.funnel.issued)],
      ["Cost", (r) => FMT.currency(r.cost)],
      ["Revenue", (r) => FMT.currency(r.revenue)],
      ["Cost per policy", (r) => FMT.currency(r.funnel.issued ? r.cost / r.funnel.issued : 0)],
      ["ROI", (r) => FMT.roi(r.roi)],
    ];
    const tbl = h("table", { class: "cp" },
      h("thead", {}, h("tr", {}, h("th", { text: "Metric" }), ...rows.map((r) => h("th", { class: "num", text: r.def.name })))),
      h("tbody", {}, ...metrics.map(([name, fn]) => h("tr", {}, h("td", { text: name }), ...rows.map((r) => h("td", { class: "num", text: fn(r) }))))));
    card.appendChild(h("div", { class: "tbl-wrap" }, tbl));
    const chartHost = h("div", { class: "mt" });
    card.appendChild(h("p", { class: "card-sub", text: "Applications submitted per day" }));
    card.appendChild(chartHost);
    host.appendChild(card);
    requestAnimationFrame(() => {
      Charts.line(chartHost, {
        labels: DATA.dayISO.slice(Engine.minDay(filters)).map((d) => d.slice(5)),
        series: rows.map((r) => ({ name: r.def.name, values: Engine.dailySeries(r.leads, Engine.minDay(filters)).map((x) => x.applied) })),
        height: 220,
      });
      card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  function campaignDetail(root, campaignId) {
    const def = Engine.defsById[campaignId];
    const filters = { ...S().filters, campaignId };
    const r = Engine.campaignTable(filters, S().ccWeight)[0];
    const from = Engine.minDay(filters);
    const daily = Engine.dailySeries(r.leads, from);

    root.appendChild(h("button", { class: "chip-btn back-btn", text: "← All campaigns", onclick: () => App.go("explorer") }));
    root.appendChild(viewTitle(def.name, `${Engine.areasById[def.area].name} · ${def.team} · ${def.product} · ${def.type}`));

    // drill chips: campaign → business area → team → agents
    root.appendChild(h("div", { style: "display:flex; gap:8px; flex-wrap:wrap; margin: 4px 0 12px" },
      h("button", { class: "chip-btn", text: "Drill: business area →", onclick: () => App.go("accountability", { area: def.area }) }),
      h("button", { class: "chip-btn", text: "Drill: marketing team →", onclick: () => App.go("accountability", { area: def.area, team: def.team }) }),
      h("button", { class: "chip-btn", text: "Drill: agents →", onclick: () => App.go("attribution", { campaignId }) }),
      h("button", { class: "chip-btn", text: "Journey for this campaign →", onclick: () => App.go("journey", { campaignId }) })));

    root.appendChild(h("div", { class: "grid kpi-grid" },
      tile("Leads", FMT.num(r.leads.length), { spark: daily.map((d) => d.sent) }),
      tile("Verified digital", FMT.pct(1 - r.ccShare, 0), { sub: FMT.num(r.cc) + " call-centre allocated" }),
      tile("Policies issued", String(r.funnel.issued), { spark: daily.map((d) => d.issued) }),
      tile("Cost", FMT.currency(r.cost), { sub: FMT.currency(def.dailyBudget) + "/day budget" }),
      tile("Revenue", FMT.currency(r.revenue), { spark: daily.map((d) => d.revenue) }),
      tile("ROI", FMT.roi(r.roi), { sub: "portfolio avg " + FMT.roi(Engine.campaignTable({ days: filters.days }).reduce((s, x) => s + x.roi, 0) / CAMPAIGN_DEFS.length) })));

    const row = h("div", { class: "grid two-col" });
    const c1 = h("div", { class: "card" }, h("h3", { text: "Engagement, daily" }), h("p", { class: "card-sub", text: "Delivered vs opened vs clicked — decay here means creative fatigue" }));
    const host1 = h("div"); c1.appendChild(host1);
    const c2 = h("div", { class: "card" }, h("h3", { text: "Revenue, daily" }), h("p", { class: "card-sub", text: "Issued-policy premiums booked per day" }));
    const host2 = h("div"); c2.appendChild(host2);
    row.appendChild(c1); row.appendChild(c2);
    root.appendChild(row);

    const row2 = h("div", { class: "grid two-col mt" });
    const c3 = h("div", { class: "card" }, h("h3", { text: "Channel breakdown" }), h("p", { class: "card-sub", text: "Leads by channel" }));
    const host3 = h("div"); c3.appendChild(host3);
    const c4 = h("div", { class: "card" }, h("h3", { text: "Segment breakdown" }), h("p", { class: "card-sub", text: "Leads by customer segment" }));
    const host4 = h("div"); c4.appendChild(host4);
    row2.appendChild(c3); row2.appendChild(c4);
    root.appendChild(row2);

    const row3 = h("div", { class: "grid two-col mt" });
    const c5 = h("div", { class: "card" }, h("h3", { text: "Lead attribution split" }), h("p", { class: "card-sub", text: "Verified digital vs call-centre allocated, weekly" }));
    const host5 = h("div"); c5.appendChild(host5);
    const c6 = h("div", { class: "card" }, h("h3", { text: "Funnel" }), h("p", { class: "card-sub", text: "Click a stage for detail in the Journey Explorer" }));
    const host6 = h("div"); c6.appendChild(host6);
    row3.appendChild(c5); row3.appendChild(c6);
    root.appendChild(row3);

    requestAnimationFrame(() => {
      const labels = daily.map((d) => d.date.slice(5));
      Charts.line(host1, {
        labels,
        series: [
          { name: "Delivered", values: daily.map((d) => d.delivered) },
          { name: "Opened", values: daily.map((d) => d.opened) },
          { name: "Clicked", values: daily.map((d) => d.clicked) },
        ], height: 210,
      });
      Charts.line(host2, { labels, series: [{ name: "Revenue", values: daily.map((d) => d.revenue) }], height: 210, area: true, fmt: FMT.currency, fmtAxis: FMT.currency });
      const byCh = Engine.groupSummary(filters, "channel");
      Charts.barsH(host3, { items: byCh.map((g) => ({ label: g.name, value: g.count })), fmt: FMT.num });
      const bySeg = Engine.groupSummary(filters, "segment");
      Charts.barsH(host4, { items: bySeg.map((g) => ({ label: g.name, value: g.count })), fmt: FMT.num });
      // weekly attribution split
      const weeks = [];
      for (let w = from; w < SIM_DAYS; w += 7) {
        const ws = r.leads.filter((l) => l.day >= w && l.day < w + 7);
        weeks.push({
          label: DATA.dayISO[w].slice(5) + " wk",
          a: ws.filter((l) => l.source === LEAD_SOURCES.DIGITAL).length,
          b: ws.filter((l) => l.source === LEAD_SOURCES.CALLCENTRE).length,
        });
      }
      Charts.stackedH(host5, { items: weeks, names: ["Verified digital", "Call-centre allocated"], colors: [Charts.SERIES[0], Charts.SERIES[2]] });
      Charts.funnel(host6, {
        stages: FUNNEL_STAGES.map((s) => ({ ...s, value: r.funnel[s.key] })),
        onStage: () => App.go("journey", { campaignId }),
      });
    });
  }

  // =========================================================================
  // ROI SIMULATOR
  // =========================================================================
  function simulator(root, params = {}) {
    root.appendChild(viewTitle("ROI Simulator", "Move budget between campaigns — projections recalculate live"));
    const base = Engine.simulate({});
    let alloc = {};
    for (const d of CAMPAIGN_DEFS) alloc[d.id] = d.dailyBudget;
    if (params.alloc) alloc = { ...alloc, ...params.alloc };

    const tilesHost = h("div", { class: "grid kpi-grid" });
    root.appendChild(tilesHost);

    const card = h("div", { class: "card" });
    const head = h("div", { class: "card-head" },
      h("h3", { text: "Daily budget allocation" }),
      h("div", { style: "display:flex; gap:8px" },
        h("button", { class: "chip-btn teal", text: "★ Recommend optimal allocation", onclick: () => { alloc = { ...alloc, ...Engine.optimise() }; redraw(); App.toast("Optimal allocation applied — greedy marginal-ROI reallocation, total budget held constant"); } }),
        h("button", { class: "chip-btn", text: "Reset", onclick: () => { for (const d of CAMPAIGN_DEFS) alloc[d.id] = d.dailyBudget; redraw(); } }),
        h("button", { class: "chip-btn primary", text: "Save as decision", onclick: saveDecision })));
    card.appendChild(head);
    card.appendChild(h("div", { class: "sim-row sim-head-row" },
      h("div", { class: "sim-head", text: "Campaign" }), h("div", { class: "sim-head", text: "Budget / day" }),
      h("div", { class: "sim-head num", text: "New budget" }), h("div", { class: "sim-head num", text: "Proj. ROI" }), h("div", { class: "sim-head num", text: "Δ revenue" })));
    const rowsHost = h("div");
    card.appendChild(rowsHost);
    root.appendChild(card);

    const noteCard = h("div", { class: "card mt" }, h("h3", { text: "Projected impact vs current plan" }),
      h("p", { class: "card-sub", text: "Response model assumes diminishing returns (leads scale with spend^0.85); revenue-per-lead held at each campaign's observed rate over the last 90 days." }));
    const impactHost = h("div");
    noteCard.appendChild(impactHost);
    root.appendChild(noteCard);

    function saveDecision() {
      const sim = Engine.simulate(alloc);
      const moves = sim.perCampaign.filter((p) => Math.abs(p.newBudget - p.curBudget) > 5)
        .map((p) => `${p.def.name}: ${FMT.currency(p.curBudget)} → ${FMT.currency(p.newBudget)}/day`).join("; ");
      App.logDecision({
        type: "simulation", action: "accepted",
        title: "Budget reallocation" + (moves ? ": " + moves : " (no change)"),
        impact: `Projected ROI ${FMT.roi(base.roi)} → ${FMT.roi(sim.roi)}; Δ revenue ${FMT.currency(sim.revenue - base.revenue)}/90d`,
      });
      App.toast("Decision recorded — see it in the GEAR loop under Apply");
    }

    function redraw() {
      const sim = Engine.simulate(alloc);
      tilesHost.replaceChildren(
        tile("Projected ROI", FMT.roi(sim.roi), { sub: `current ${FMT.roi(base.roi)}` }),
        tile("Projected revenue / 90d", FMT.currency(sim.revenue), { delta: (sim.revenue - base.revenue) / base.revenue, deltaLabel: "vs current plan" }),
        tile("Projected leads / 90d", FMT.num(sim.leads), { delta: (sim.leads - base.leads) / base.leads, deltaLabel: "vs current plan" }),
        tile("Projected policies / 90d", FMT.num(sim.policies), { delta: (sim.policies - base.policies) / base.policies, deltaLabel: "vs current plan" }),
        tile("Total daily budget", FMT.currency(Object.values(alloc).reduce((a, b) => a + b, 0)), { sub: `current ${FMT.currency(CAMPAIGN_DEFS.reduce((s, d) => s + d.dailyBudget, 0))}` }),
      );
      rowsHost.replaceChildren();
      for (const p of sim.perCampaign) {
        const d = p.def;
        const slider = h("input", { type: "range", min: Math.round(d.dailyBudget * 0.2), max: Math.round(d.dailyBudget * 2.5), step: 10, value: alloc[d.id], "aria-label": d.name + " budget" });
        slider.addEventListener("input", () => { alloc[d.id] = +slider.value; redraw(); });
        const dRev = p.projRevenue - p.baseRevenue;
        rowsHost.appendChild(h("div", { class: "sim-row" },
          h("div", { class: "sim-name", title: d.name }, h("strong", { text: d.name }), h("div", { style: "font-size:10.5px;color:var(--muted)", text: `now ${FMT.currency(d.dailyBudget)}/day · ROI ${FMT.roi(p.curROI)}` })),
          slider,
          h("div", { class: "num", text: FMT.currency(alloc[d.id]) }),
          h("div", { class: "num" }, roiBadge(p.projROI)),
          h("div", { class: "num " + (dRev >= 0 ? "delta-up" : "delta-down"), text: (dRev >= 0 ? "+" : "−") + FMT.currency(Math.abs(dRev)) })));
      }
      // drop-off improvement proxy: application volume change by campaign
      requestAnimationFrame(() => Charts.barsH(impactHost, {
        items: sim.perCampaign.filter((p) => Math.abs(p.projRevenue - p.baseRevenue) > 1)
          .sort((a, b) => (b.projRevenue - b.baseRevenue) - (a.projRevenue - a.baseRevenue))
          .map((p) => ({
            label: p.def.name, value: p.projRevenue - p.baseRevenue,
            color: p.projRevenue - p.baseRevenue >= 0 ? Charts.STATUS.good : Charts.STATUS.critical,
            tipExtra: [
              { value: FMT.num(p.projLeads - p.baseLeads), label: "Δ leads" },
              { value: FMT.num(p.projPolicies - p.basePolicies), label: "Δ policies" }],
          })),
        fmt: (v) => (v >= 0 ? "+" : "−") + FMT.currency(Math.abs(v)),
      }));
    }
    redraw();
  }

  // =========================================================================
  // LEAD ATTRIBUTION INVESTIGATOR
  // =========================================================================
  function attribution(root, params = {}) {
    root.appendChild(viewTitle("Lead Attribution Investigator", "Verified digital vs call-centre allocated — and what it does to ROI"));
    const filters = { ...S().filters, ...(params.campaignId ? { campaignId: params.campaignId } : {}) };
    if (params.campaignId) root.insertBefore(h("button", { class: "chip-btn back-btn", text: "← Clear campaign scope", onclick: () => App.go("attribution") }), root.firstChild);

    const w = { v: S().ccWeight };
    const tilesHost = h("div", { class: "grid kpi-grid" });
    root.appendChild(tilesHost);

    // weighting control
    const slider = h("input", { type: "range", min: 0, max: 100, step: 5, value: Math.round(w.v * 100), "aria-label": "call-centre attribution weight" });
    const wLabel = h("strong", { text: FMT.pct(w.v, 0) });
    slider.addEventListener("input", () => { w.v = +slider.value / 100; App.state.ccWeight = w.v; App.savePrefs(); redraw(); });
    root.appendChild(h("div", { class: "card", style: "margin-bottom:14px" },
      h("h3", { text: "Attribution weighting" }),
      h("p", { class: "card-sub", text: "How much revenue credit should a call-centre allocated lead carry when reporting digital campaign ROI? 100% = today's blended reporting · 0% = verified-digital-only view. Applies everywhere in the app." }),
      h("div", { class: "cmp-slider" }, h("span", { text: "0% credit" }), slider, h("span", { text: "100%" }), wLabel)));

    const row = h("div", { class: "grid two-col" });
    const c1 = h("div", { class: "card" }, h("h3", { text: "Lead split by campaign" }), h("p", { class: "card-sub", text: "Hover for the allocated share; the gap between blended and adjusted ROI is the inflation" }));
    const host1 = h("div"); c1.appendChild(host1);
    const c2 = h("div", { class: "card" }, h("h3", { text: "Conversion honesty check" }), h("p", { class: "card-sub", text: "Click→application rate: verified digital vs call-centre allocated leads" }));
    const host2 = h("div"); c2.appendChild(host2);
    row.appendChild(c1); row.appendChild(c2);
    root.appendChild(row);

    const varCard = h("div", { class: "card mt" }, h("h3", { text: "Variance per campaign" }),
      h("p", { class: "card-sub", text: "Blended ROI (100% credit) vs adjusted ROI at the weighting above — click a row to scope the agent table" }));
    const varHost = h("div", { class: "tbl-wrap" }); varCard.appendChild(varHost);
    root.appendChild(varCard);

    const agentCard = h("div", { class: "card mt" }, h("h3", { text: "Call-centre allocation by agent" }),
      h("p", { class: "card-sub", text: "Who is allocating leads to digital campaigns, and how those leads convert" }));
    const agentHost = h("div", { class: "tbl-wrap" }); agentCard.appendChild(agentHost);
    root.appendChild(agentCard);

    let scopeCampaign = params.campaignId || null;

    function redraw() {
      const sum = Engine.summary(filters, w.v);
      const sumFull = Engine.summary(filters, 1);
      const rows = Engine.campaignTable(filters, w.v).filter((r) => r.leads.length);
      const adjROI = sum.roi;
      tilesHost.replaceChildren(
        tile("Verified digital leads", FMT.num(sum.digitalLeads), { sub: FMT.pct(sum.digitalLeads / Math.max(1, sum.totalLeads), 0) + " of total" }),
        tile("Call-centre allocated", FMT.num(sum.ccLeads), { sub: FMT.pct(sum.ccLeads / Math.max(1, sum.totalLeads), 0) + " of total" }),
        tile("Blended ROI (as reported)", FMT.roi(sumFull.roi)),
        tile("Adjusted ROI @ " + FMT.pct(w.v, 0) + " credit", FMT.roi(adjROI), { sub: (adjROI - sumFull.roi >= 0 ? "+" : "") + ((adjROI - sumFull.roi) * 100).toFixed(0) + " pts vs blended" }),
      );
      requestAnimationFrame(() => {
        Charts.stackedH(host1, {
          items: rows.map((r) => ({ label: r.def.name, a: r.digital, b: r.cc })),
          names: ["Verified digital", "Call-centre allocated"],
          colors: [Charts.SERIES[0], Charts.SERIES[2]],
        });
        const conv = (ls) => { const c = ls.filter((l) => l.clickedAt); return c.length ? c.filter((l) => l.applicationSubmitted).length / c.length : 0; };
        const leads = Engine.filterLeads(filters);
        const dig = leads.filter((l) => l.source === LEAD_SOURCES.DIGITAL);
        const cc = leads.filter((l) => l.source === LEAD_SOURCES.CALLCENTRE);
        Charts.barsH(host2, {
          items: [
            { label: "Verified digital", value: conv(dig), color: Charts.SERIES[0] },
            { label: "Call-centre allocated", value: conv(cc), color: Charts.SERIES[2] },
          ], fmt: (v) => FMT.pct(v, 1), rowH: 42,
        });
      });

      // variance table
      const tbl = h("table", { class: "cp" },
        h("thead", {}, h("tr", {},
          h("th", { text: "Campaign" }), h("th", { class: "num", text: "Leads" }), h("th", { class: "num", text: "CC allocated" }),
          h("th", { class: "num", text: "CC share" }), h("th", { class: "num", text: "Blended ROI" }),
          h("th", { class: "num", text: "Adjusted ROI" }), h("th", { class: "num", text: "Variance" }))));
      const tb = h("tbody");
      const blended = Engine.campaignTable(filters, 1).filter((r) => r.leads.length);
      for (const r of rows) {
        const b = blended.find((x) => x.def.id === r.def.id);
        const varPts = (r.roi - b.roi) * 100;
        tb.appendChild(h("tr", { class: "clickable" + (scopeCampaign === r.def.id ? " selected" : ""), onclick: () => { scopeCampaign = scopeCampaign === r.def.id ? null : r.def.id; redraw(); } },
          h("td", {}, h("strong", { text: r.def.name })),
          h("td", { class: "num", text: FMT.num(r.leads.length) }),
          h("td", { class: "num", text: FMT.num(r.cc) }),
          h("td", { class: "num", text: FMT.pct(r.ccShare, 0) }),
          h("td", { class: "num", text: FMT.roi(b.roi) }),
          h("td", { class: "num" }, roiBadge(r.roi)),
          h("td", { class: "num " + (varPts < -5 ? "delta-down" : ""), text: (varPts >= 0 ? "+" : "") + varPts.toFixed(0) + " pts" })));
      }
      tbl.appendChild(tb);
      varHost.replaceChildren(tbl);

      // agent table
      const scope = scopeCampaign ? { ...filters, campaignId: scopeCampaign } : filters;
      const ccLeads = Engine.filterLeads(scope).filter((l) => l.source === LEAD_SOURCES.CALLCENTRE);
      const byAgent = {};
      for (const l of ccLeads) {
        const a = (byAgent[l.agentId] ||= { n: 0, applied: 0, issued: 0, revenue: 0 });
        a.n++; if (l.applicationSubmitted) a.applied++; if (l.policyIssued) { a.issued++; a.revenue += l.premium; }
      }
      const atbl = h("table", { class: "cp" },
        h("thead", {}, h("tr", {},
          h("th", { text: "Agent" }), h("th", { class: "num", text: "Allocated leads" }), h("th", { class: "num", text: "Application rate" }),
          h("th", { class: "num", text: "Policies" }), h("th", { class: "num", text: "Revenue" }), h("th", { text: "Flag" }))));
      const atb = h("tbody");
      const entries = Object.entries(byAgent).sort((a, b) => b[1].n - a[1].n);
      const avgRate = ccLeads.length ? ccLeads.filter((l) => l.applicationSubmitted).length / ccLeads.length : 0;
      for (const [id, a] of entries) {
        const rate = a.n ? a.applied / a.n : 0;
        const heavy = a.n > ccLeads.length / entries.length * 1.4;
        atb.appendChild(h("tr", {},
          h("td", { text: (Engine.agentsById[id] ? Engine.agentsById[id].name : id) + " (" + id + ")" }),
          h("td", { class: "num", text: FMT.num(a.n) }),
          h("td", { class: "num", text: FMT.pct(rate, 1) }),
          h("td", { class: "num", text: String(a.issued) }),
          h("td", { class: "num", text: FMT.currency(a.revenue) }),
          h("td", {}, heavy && rate < avgRate ? h("span", { class: "badge warning", text: "High volume, low quality" }) : h("span", { class: "badge neutral", text: "OK" }))));
      }
      atbl.appendChild(atb);
      agentHost.replaceChildren(
        h("p", { class: "seg-note", text: scopeCampaign ? "Scoped to: " + Engine.defsById[scopeCampaign].name : "All campaigns in scope — click a row above to focus one" }),
        atbl);
    }
    redraw();
  }

  // =========================================================================
  // CUSTOMER JOURNEY EXPLORER
  // =========================================================================
  const INTERVENTIONS = {
    delivered: ["Clean the contact list — remove bounces and unreachable numbers", "Verify sender reputation / aggregator routes per channel", "Re-permission dormant contacts before the next send"],
    opened: ["Test subject lines / first-line preview per segment", "Shift send time toward each segment's active hours", "Refresh creative — decayed open rates usually mean fatigue"],
    clicked: ["Sharpen the single call-to-action; remove competing links", "Match landing message to the promise in the message", "Personalise the offer per segment"],
    applied: ["Shorten the application form; ask only what underwriting needs upfront", "Add save-and-resume — most abandonments are mid-form on mobile", "Pre-fill known customer data for existing clients"],
    issued: ["Reduce underwriting turnaround — every extra day loses issued policies", "Automate document chase with WhatsApp reminders", "Call high-premium applications within 24h"],
  };

  function journey(root, params = {}) {
    root.appendChild(viewTitle("Customer Journey Explorer", "Click any stage to see drop-off, lost revenue and interventions"));
    const baseFilters = { ...S().filters, ...(params.campaignId ? { campaignId: params.campaignId } : {}) };
    if (params.campaignId) root.insertBefore(h("button", { class: "chip-btn back-btn", text: "← Back to " + Engine.defsById[params.campaignId].name, onclick: () => App.go("explorer", { campaignId: params.campaignId }) }), root.firstChild);

    const leads = Engine.filterLeads(baseFilters);
    const f = Engine.funnelCounts(leads);
    const issuedLeads = leads.filter((l) => l.policyIssued);
    const avgPremium = issuedLeads.length ? issuedLeads.reduce((s, l) => s + l.premium, 0) / issuedLeads.length : 0;

    const mainCard = h("div", { class: "card" },
      h("div", { class: "card-head" }, h("h3", { text: "Funnel — " + FMT.num(leads.length) + " leads in scope" })),
      h("p", { class: "card-sub", text: "Sent → Delivered → Opened → Clicked → Application → Policy issued" }));
    const funnelHost = h("div"); mainCard.appendChild(funnelHost);
    const stageHost = h("div"); mainCard.appendChild(stageHost);
    root.appendChild(mainCard);

    function stageDetail(idx) {
      stageHost.replaceChildren();
      if (idx === 0) return;
      const s = FUNNEL_STAGES[idx], prev = FUNNEL_STAGES[idx - 1];
      const dropped = f[prev.key] - f[s.key];
      const downstream = f[s.key] ? f.issued / f[s.key] : 0;
      const lostRevenue = dropped * downstream * avgPremium;
      const wrap = h("div", { class: "stage-detail" });
      wrap.appendChild(h("div", { class: "card-head" },
        h("h3", { text: s.label + " — stage detail" }),
        h("button", { class: "linklike", text: "✕ close", onclick: () => stageHost.replaceChildren() })));
      wrap.appendChild(h("div", { class: "grid kpi-grid" },
        tile("Reached this stage", FMT.num(f[s.key])),
        tile("Dropped before it", FMT.num(dropped), { sub: FMT.pct(f[prev.key] ? dropped / f[prev.key] : 0, 1) + " of " + prev.label }),
        tile("Est. lost revenue", FMT.currency(lostRevenue), { sub: "at downstream conversion " + FMT.pct(downstream, 1) }),
        tile("Avg premium", FMT.currency(avgPremium), { sub: "issued policies in scope" })));
      const segHost = h("div");
      wrap.appendChild(h("p", { class: "card-sub", style: "margin-top:6px", text: "Conversion into this stage by segment — the low bar is where the intervention goes" }));
      wrap.appendChild(segHost);
      const recs = INTERVENTIONS[s.key] || [];
      const recList = h("div", { class: "mt" }, h("h3", { text: "Recommended interventions" }));
      for (const rec of recs) {
        recList.appendChild(h("div", { style: "display:flex; gap:8px; align-items:center; margin:7px 0" },
          h("span", { class: "badge good", text: "DO" }), h("span", { text: rec }),
          h("button", { class: "chip-btn", style: "margin-left:auto", text: "Record as action", onclick: () => { App.logDecision({ type: "journey", action: "accepted", title: `[${s.label}] ${rec}`, impact: `Targets ${FMT.currency(lostRevenue)} lost revenue at the ${s.label} stage` }); App.toast("Action recorded to the decision log"); } })));
      }
      wrap.appendChild(recList);
      stageHost.appendChild(wrap);
      requestAnimationFrame(() => {
        const items = SEGMENTS.map((seg) => {
          const inPrev = leads.filter((l) => l.segment === seg && stageReached(l, prev.key));
          const inCur = inPrev.filter((l) => stageReached(l, s.key));
          return { label: seg, value: inPrev.length ? inCur.length / inPrev.length : 0, n: inPrev.length };
        }).filter((x) => x.n > 20).sort((a, b) => a.value - b.value);
        Charts.barsH(segHost, {
          items: items.map((it, i) => ({ ...it, color: i === 0 ? Charts.STATUS.serious : Charts.SERIES[0] })),
          fmt: (v) => FMT.pct(v, 1),
        });
        wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }

    function stageReached(l, key) {
      switch (key) {
        case "sent": return true;
        case "delivered": return l.delivered;
        case "opened": return !!l.openedAt;
        case "clicked": return !!l.clickedAt;
        case "applied": return l.applicationSubmitted;
        case "issued": return l.policyIssued;
      }
    }

    requestAnimationFrame(() => {
      Charts.funnel(funnelHost, {
        stages: FUNNEL_STAGES.map((s, i) => ({
          ...s, value: f[s.key],
          tipExtra: i > 0 ? [{ value: FMT.currency((f[FUNNEL_STAGES[i - 1].key] - f[s.key]) * (f[s.key] ? f.issued / f[s.key] : 0) * avgPremium), label: "est. lost revenue" }] : [],
        })),
        onStage: (_, i) => stageDetail(i),
      });
    });

    // ---- comparison slider ------------------------------------------------
    const cmpCard = h("div", { class: "card mt" },
      h("h3", { text: "Compare journeys" }),
      h("p", { class: "card-sub", text: "Pick a dimension and two values, then drag the slider to morph the funnel from A to B — stages that move are where the journeys differ" }));
    const dimSel = h("select", { "aria-label": "compare dimension" },
      h("option", { value: "time", text: "Time period (first half vs second half)" }),
      h("option", { value: "campaign", text: "Campaign vs campaign" }),
      h("option", { value: "segment", text: "Segment vs segment" }),
      h("option", { value: "channel", text: "Channel vs channel" }));
    const selA = h("select", { "aria-label": "value A" });
    const selB = h("select", { "aria-label": "value B" });
    const cmpSlider = h("input", { type: "range", min: 0, max: 100, value: 0 });
    const blendLabel = h("strong", { text: "A" });
    const cmpHost = h("div");
    const cmpTable = h("div", { class: "tbl-wrap mt" });
    cmpCard.appendChild(h("div", { style: "display:flex; gap:8px; flex-wrap:wrap; margin-bottom:6px" }, dimSel, selA, h("span", { style: "align-self:center; color:var(--muted)", text: "vs" }), selB));
    cmpCard.appendChild(h("div", { class: "cmp-slider" }, h("span", { text: "A" }), cmpSlider, h("span", { text: "B" }), blendLabel));
    cmpCard.appendChild(cmpHost);
    cmpCard.appendChild(cmpTable);
    root.appendChild(cmpCard);

    function fillOptions() {
      const dim = dimSel.value;
      const opts = dim === "campaign" ? CAMPAIGN_DEFS.map((d) => [d.id, d.name])
        : dim === "segment" ? SEGMENTS.map((s) => [s, s])
        : dim === "channel" ? CHANNELS.map((c) => [c, c])
        : [["h1", "First half"], ["h2", "Second half"]];
      for (const sel of [selA, selB]) {
        sel.replaceChildren(...opts.map(([v, t]) => h("option", { value: v, text: t })));
      }
      selB.selectedIndex = Math.min(1, opts.length - 1);
      selA.disabled = selB.disabled = dim === "time";
    }

    function scopedLeads(dim, val) {
      const mid = Engine.minDay(baseFilters) + Math.floor((SIM_DAYS - Engine.minDay(baseFilters)) / 2);
      if (dim === "time") return leads.filter((l) => (val === "h1" ? l.day < mid : l.day >= mid));
      if (dim === "campaign") return Engine.filterLeads({ ...baseFilters, campaignId: val });
      if (dim === "segment") return leads.filter((l) => l.segment === val);
      return leads.filter((l) => l.channel === val);
    }

    function drawCompare() {
      const dim = dimSel.value;
      const A = Engine.funnelCounts(scopedLeads(dim, selA.value));
      const B = Engine.funnelCounts(scopedLeads(dim, selB.value));
      const t = +cmpSlider.value / 100;
      blendLabel.textContent = t === 0 ? nameOf(selA) : t === 1 ? nameOf(selB) : `${Math.round((1 - t) * 100)}% ${nameOf(selA)} / ${Math.round(t * 100)}% ${nameOf(selB)}`;
      // normalise to rates so different volumes compare fairly
      const rate = (fc, key) => (fc.sent ? fc[key] / fc.sent : 0);
      Charts.funnel(cmpHost, {
        stages: FUNNEL_STAGES.map((s) => ({
          ...s,
          value: Math.round(((1 - t) * rate(A, s.key) + t * rate(B, s.key)) * 1000),
          tipExtra: [
            { value: FMT.pct(rate(A, s.key), 1), label: nameOf(selA) },
            { value: FMT.pct(rate(B, s.key), 1), label: nameOf(selB) }],
        })),
      });
      const tbl = h("table", { class: "cp" },
        h("thead", {}, h("tr", {}, h("th", { text: "Stage (share of sent)" }), h("th", { class: "num", text: nameOf(selA) }), h("th", { class: "num", text: nameOf(selB) }), h("th", { class: "num", text: "Gap" }))),
        h("tbody", {}, ...FUNNEL_STAGES.map((s) => {
          const a = rate(A, s.key), b = rate(B, s.key);
          return h("tr", {}, h("td", { text: s.label }),
            h("td", { class: "num", text: FMT.pct(a, 1) }), h("td", { class: "num", text: FMT.pct(b, 1) }),
            h("td", { class: "num " + (b - a < -0.03 ? "delta-down" : b - a > 0.03 ? "delta-up" : ""), text: ((b - a) * 100).toFixed(1) + " pts" }));
        })));
      cmpTable.replaceChildren(tbl);
    }
    const nameOf = (sel) => sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : "";
    dimSel.addEventListener("change", () => { fillOptions(); drawCompare(); });
    selA.addEventListener("change", drawCompare);
    selB.addEventListener("change", drawCompare);
    cmpSlider.addEventListener("input", drawCompare);
    fillOptions();
    requestAnimationFrame(drawCompare);
  }

  // =========================================================================
  // AI INSIGHT ENGINE
  // =========================================================================
  const HISTORY = {
    fatigue: "Comparable event: “Summer Savings Sprint” (Mar 2026) showed the same 14-day open-rate decay; a creative refresh in week 3 recovered 74% of the lost rate within 10 days.",
    attribution: "Comparable event: Q1 2026 attribution audit found 38% call-centre allocation on “Funeral Cover Everyday”; after re-weighting, the campaign's digital budget was cut 25% with no loss in issued policies.",
    deliverability: "Comparable event: Feb 2026 SMS aggregator route change dropped delivery to 61% for 9 days; escalation + list hygiene restored 95% within two weeks.",
    bleeder: "Comparable event: “Brand Display Reach” (Nov 2025) ran at −71% ROI for a quarter before being cut; the reallocated budget returned +212% in search.",
    scale: "Comparable event: “Cart Retargeting” (2025) doubled budget after an identical capped-winner signal; ROI held at 92% of the pre-scale level.",
    dropoff: "Comparable event: the 2025 funeral-cover mobile form cut fields from 27 to 11 and lifted click→application by 9.4 pts for mass-market segments.",
  };

  function insights(root, params = {}) {
    const ai = App.getAiStatus();
    const liveOn = ai.state && ai.state !== "off";
    root.appendChild(viewTitle("AI Insight Engine",
      liveOn ? "A live Claude analyst reads the intraday stream and streams insights in as they happen" : "Anomalies detected in the last 90 days — accept, reject or note each one"));

    if (liveOn) {
      const map = { connecting: ["#eda100", "Connecting to the live analyst…"], thinking: ["#2a78d6", "Analyst is reading the live stream…"], live: ["#1baf7a", "Live analyst connected" + (ai.model ? " · " + ai.model.replace("claude-", "") : "") + (ai.at ? " · last read " + new Date(ai.at).toTimeString().slice(0, 5) : "")], error: ["#d03b3b", "Live analyst offline — showing rule-based insights"] };
      const m = map[ai.state] || map.connecting;
      root.appendChild(h("div", { class: "ai-banner" },
        h("span", { class: "ai-dot" + (["connecting", "thinking"].includes(ai.state) ? " pulsing" : ""), style: "background:" + m[0] }),
        h("span", { text: m[1] })));
    }

    const list = App.insightsAll();
    if (!list.length) { root.appendChild(h("p", { class: "empty", text: "No anomalies detected." })); return; }

    for (const ins of list) {
      const decision = App.decisionFor(ins.id);
      const card = h("div", { class: "card insight " + ins.severity, style: "margin-bottom:12px" });
      if (ins.source === "ai") card.classList.add("insight-ai");
      const head = h("div", { class: "card-head" },
        h("div", {},
          ins.source === "ai" ? h("span", { class: "badge ai-badge", text: "✦ LIVE AI" }) : null,
          ins.source === "ai" ? " " : null,
          h("span", { class: "badge " + ins.severity, text: (ins.kind || "insight").toUpperCase() }),
          " ",
          ins.source === "ai" && ins.ts ? h("span", { class: "ai-when", text: "streamed " + new Date(ins.ts).toTimeString().slice(0, 5) }) : null,
          decision ? h("span", { class: "badge neutral", text: "Decision: " + decision.action + " · " + new Date(decision.ts).toLocaleDateString() }) : null),
        h("span", { class: "conf-meter" }, "Confidence ",
          h("span", { class: "conf-track" }, h("span", { class: "conf-fill", style: "width:" + ins.confidence * 100 + "%" })),
          h("span", { text: FMT.pct(ins.confidence, 0) })));
      card.appendChild(head);
      card.appendChild(h("h4", { text: ins.title }));
      card.appendChild(h("p", { class: "ins-body", text: ins.body }));
      card.appendChild(h("div", { class: "ins-impact" }, h("strong", { text: ins.source === "ai" ? "Recommended action: " : "Simulated impact: " }), ins.impact));

      const detail = h("div", { style: "display:none" });
      card.appendChild(detail);

      const noteBox = h("textarea", { class: "decision-note", rows: 2, placeholder: "Add commentary for the decision log (optional)…" });
      noteBox.addEventListener("click", (e) => e.stopPropagation());
      const act = (action) => (e) => {
        e.stopPropagation();
        App.logDecision({ type: "insight", insightId: ins.id, action, title: ins.title, impact: ins.impact, note: noteBox.value });
        App.toast(`Insight ${action} — recorded to your decision history`);
        App.render();
      };
      const actions = h("div", { class: "insight-actions" },
        h("button", { class: "chip-btn teal", text: "✓ Accept & action", onclick: act("accepted") }),
        h("button", { class: "chip-btn", text: "✗ Reject", onclick: act("rejected") }),
        h("button", { class: "chip-btn", text: "◔ Note for later", onclick: act("noted") }),
        h("button", { class: "chip-btn primary", text: "Investigate →", onclick: (e) => { e.stopPropagation(); toggleDetail(); } }),
        h("button", { class: "chip-btn", text: "Open " + ins.view, onclick: (e) => { e.stopPropagation(); App.go(ins.view, ins.campaignId ? { campaignId: ins.campaignId } : {}); } }));
      card.appendChild(noteBox);
      card.appendChild(actions);

      let open = false;
      function toggleDetail() {
        open = !open;
        detail.style.display = open ? "" : "none";
        if (open && !detail.hasChildNodes()) buildDetail(detail, ins);
      }
      card.addEventListener("click", toggleDetail);
      root.appendChild(card);
      if (params.focus === ins.id) requestAnimationFrame(() => { card.scrollIntoView({ behavior: "smooth" }); toggleDetail(); });
    }
  }

  function buildDetail(detail, ins) {
    detail.appendChild(h("h4", { style: "margin-top:14px", text: "Underlying data" }));
    const chartHost = h("div");
    detail.appendChild(chartHost);
    detail.appendChild(h("p", { class: "ins-body", style: "margin-top:10px" }, h("strong", { text: "Comparable historical event: " }), (HISTORY[ins.kind] || "No comparable event on record.").replace("Comparable event: ", "")));
    requestAnimationFrame(() => {
      const leads = ins.campaignId ? DATA.leads.filter((l) => l.campaignId === ins.campaignId) : DATA.leads;
      const daily = Engine.dailySeries(leads, 0);
      const labels = daily.map((d) => d.date.slice(5));
      switch (ins.kind) {
        case "fatigue":
          Charts.line(chartHost, {
            labels,
            series: [{ name: "Open rate %", values: daily.map((d) => d.delivered ? +(100 * d.opened / d.delivered).toFixed(1) : 0) }],
            height: 190, fmt: (v) => v + "%",
          });
          break;
        case "deliverability":
          Charts.line(chartHost, {
            labels,
            series: [{ name: "Delivered rate %", values: daily.map((d) => d.sent ? +(100 * d.delivered / d.sent).toFixed(1) : 0) }],
            height: 190, fmt: (v) => v + "%",
          });
          break;
        case "attribution": {
          const rows = Engine.campaignTable({ days: SIM_DAYS }).filter((r) => r.leads.length);
          Charts.stackedH(chartHost, {
            items: rows.map((r) => ({ label: r.def.name, a: r.digital, b: r.cc })),
            names: ["Verified digital", "Call-centre allocated"], colors: [Charts.SERIES[0], Charts.SERIES[2]],
          });
          break;
        }
        case "dropoff": {
          const clicked = leads.filter((l) => l.clickedAt);
          const items = SEGMENTS.map((seg) => {
            const c = clicked.filter((l) => l.segment === seg);
            return { label: seg, value: c.length ? c.filter((l) => l.applicationSubmitted).length / c.length : 0, n: c.length };
          }).filter((x) => x.n > 20);
          Charts.barsH(chartHost, {
            items: items.map((it) => ({ ...it, color: it.label === ins.segment ? Charts.STATUS.serious : Charts.SERIES[0] })),
            fmt: (v) => FMT.pct(v, 1),
          });
          break;
        }
        default: {
          const rows = Engine.campaignTable({ days: SIM_DAYS });
          Charts.barsH(chartHost, {
            items: rows.map((r) => ({ label: r.def.name, value: r.roi, color: r.def.id === ins.campaignId ? (ins.kind === "scale" ? Charts.STATUS.good : Charts.STATUS.critical) : Charts.SERIES[0] })),
            fmt: FMT.roi,
          });
        }
      }
    });
  }

  // =========================================================================
  // MARKETING ACCOUNTABILITY VIEW
  // =========================================================================
  function accountability(root, params = {}) {
    root.appendChild(viewTitle("Marketing Accountability", "Business Area → Team → Campaign → Channel → Segment → Agent"));
    const filters = S().filters;
    const insightsByCampaign = {};
    for (const i of App.insights) if (i.campaignId && i.severity !== "good") (insightsByCampaign[i.campaignId] ||= []).push(i);

    const card = h("div", { class: "card" });
    const tbl = h("table", { class: "cp" },
      h("thead", {}, h("tr", {},
        h("th", { text: "Owner" }), h("th", { class: "num", text: "Leads" }), h("th", { class: "num", text: "Revenue" }),
        h("th", { class: "num", text: "Cost" }), h("th", { class: "num", text: "ROI" }), h("th", { class: "num", text: "Policies" }),
        h("th", { text: "Alerts" }), h("th", { text: "Recommendation" }))));
    const tb = h("tbody");
    tbl.appendChild(tb);
    card.appendChild(h("div", { class: "tbl-wrap" }, tbl));
    root.appendChild(card);

    const ccW = S().ccWeight;

    function metricsFor(leads) {
      let revenue = 0, cost = 0;
      const perCampaign = {};
      for (const l of leads) {
        revenue += l.premium * (l.source === LEAD_SOURCES.CALLCENTRE ? ccW : 1);
        perCampaign[l.campaignId] = (perCampaign[l.campaignId] || 0) + 1;
      }
      const from = Engine.minDay(filters);
      for (const [cid, n] of Object.entries(perCampaign)) {
        const all = DATA.leads.filter((l) => l.campaignId === cid && l.day >= from).length;
        cost += Engine.campaignSpend(cid, from) * (all ? n / all : 0);
      }
      const f = Engine.funnelCounts(leads);
      return { leads: leads.length, revenue, cost, roi: cost > 0 ? (revenue - cost) / cost : 0, policies: f.issued };
    }

    function recommendation(m, alerts) {
      if (alerts.some((a) => a.severity === "critical")) return alerts.find((a) => a.severity === "critical").action;
      if (m.roi > 1.5) return "Scale — request budget increase via the Simulator";
      if (m.roi < 0) return "Review spend — negative return in this period";
      if (alerts.length) return alerts[0].action;
      return "On track — maintain";
    }

    // recursive drill rows
    const DIMS = [
      { key: "area", label: (v) => Engine.areasById[v].name, values: (leads) => [...new Set(leads.map((l) => l.area))] },
      { key: "team", label: (v) => v, values: (leads) => [...new Set(leads.map((l) => l.team))] },
      { key: "campaignId", label: (v) => Engine.defsById[v].name, values: (leads) => [...new Set(leads.map((l) => l.campaignId))] },
      { key: "channel", label: (v) => v, values: (leads) => [...new Set(leads.map((l) => l.channel))] },
      { key: "segment", label: (v) => v, values: (leads) => [...new Set(leads.map((l) => l.segment))] },
      { key: "agentId", label: (v) => (v ? (Engine.agentsById[v] ? Engine.agentsById[v].name + " (" + v + ")" : v) : "— digital, no agent"), values: (leads) => [...new Set(leads.map((l) => l.agentId))] },
    ];

    function addRows(leads, depth, parentRows) {
      const dim = DIMS[depth];
      if (!dim) return;
      const groups = dim.values(leads).map((v) => ({ v, leads: leads.filter((l) => l[dim.key] === v) }))
        .sort((a, b) => b.leads.length - a.leads.length);
      for (const g of groups) {
        const m = metricsFor(g.leads);
        const alerts = depth <= 2 ? [...new Set(g.leads.map((l) => l.campaignId))].flatMap((cid) => insightsByCampaign[cid] || []) : [];
        const tr = h("tr", { class: "drill-row" });
        const kids = [];
        let expanded = false;
        const toggle = depth < DIMS.length - 1
          ? h("button", { class: "drill-toggle", text: "▸", "aria-label": "expand" })
          : h("span", { style: "display:inline-block; width:14px" });
        if (toggle.tagName === "BUTTON") toggle.addEventListener("click", () => {
          expanded = !expanded;
          toggle.textContent = expanded ? "▾" : "▸";
          if (expanded && !kids.length) {
            const frag = [];
            addRows(g.leads, depth + 1, frag);
            kids.push(...frag);
            let anchor = tr;
            for (const k of frag) { tb.insertBefore(k, anchor.nextSibling); anchor = k; }
          } else for (const k of kids) k.style.display = expanded ? "" : "none";
          if (expanded) for (const k of kids) k.style.display = "";
        });
        tr.appendChild(h("td", { style: `padding-left:${10 + depth * 20}px` }, toggle, h("strong", { text: dim.label(g.v) })));
        tr.appendChild(h("td", { class: "num", text: FMT.num(m.leads) }));
        tr.appendChild(h("td", { class: "num", text: FMT.currency(m.revenue) }));
        tr.appendChild(h("td", { class: "num", text: FMT.currency(m.cost) }));
        tr.appendChild(h("td", { class: "num" }, roiBadge(m.roi)));
        tr.appendChild(h("td", { class: "num", text: String(m.policies) }));
        tr.appendChild(h("td", {}, alerts.length ? h("span", { class: "badge " + alerts[0].severity, text: alerts.length + " alert" + (alerts.length > 1 ? "s" : "") }) : h("span", { class: "badge good", text: "0" })));
        tr.appendChild(h("td", { style: "max-width:280px; font-size:11.5px; color:var(--ink-2)", text: recommendation(m, alerts) }));
        parentRows.push(tr);
      }
    }

    const scoped = Engine.filterLeads({ ...filters, ...(params.area ? { area: params.area } : {}), ...(params.team ? { team: params.team } : {}) });
    const rows = [];
    addRows(scoped, params.team ? 2 : params.area ? 1 : 0, rows);
    for (const r of rows) tb.appendChild(r);
  }

  // =========================================================================
  // GEAR REFINEMENT LOOP
  // =========================================================================
  function gear(root, params = {}) {
    root.appendChild(viewTitle("GEAR Refinement Loop", "Generate → Enhance → Apply → Refine — click each phase for a live example"));
    const phases = [
      { k: "G", name: "Generate", desc: "Data source visibility — what feeds the engine" },
      { k: "E", name: "Enhance", desc: "AI insight generation from the raw signals" },
      { k: "A", name: "Apply", desc: "Recommendations executed as recorded decisions" },
      { k: "R", name: "Refine", desc: "Outcome tracking — did the decision pay off?" },
    ];
    let active = params.phase || "G";
    const wrap = h("div", { class: "gear-wrap" });
    const detail = h("div");
    for (const p of phases) {
      const btn = h("button", { class: "gear-phase" + (p.k === active ? " active" : ""), onclick: () => { active = p.k; redraw(); } },
        h("div", { class: "g-letter", text: p.k }), h("h4", { text: p.name }), h("p", { text: p.desc }));
      btn.dataset.k = p.k;
      wrap.appendChild(btn);
    }
    root.appendChild(wrap);
    root.appendChild(detail);

    function redraw() {
      for (const b of wrap.children) b.classList.toggle("active", b.dataset.k === active);
      detail.replaceChildren();
      const card = h("div", { class: "card" });
      detail.appendChild(card);
      if (active === "G") {
        card.appendChild(h("h3", { text: "Generate — live data sources" }));
        card.appendChild(h("p", { class: "card-sub", text: "Everything downstream is computed from these feeds (simulated here; in production: campaign platforms, ESP/SMS gateways, policy admin, call-centre CRM)" }));
        const tbl = h("table", { class: "cp" },
          h("thead", {}, h("tr", {}, h("th", { text: "Source" }), h("th", { class: "num", text: "Records" }), h("th", { text: "Grain" }), h("th", { text: "Freshness" }))),
          h("tbody", {},
            h("tr", {}, h("td", { text: "Lead event stream (sent / delivered / opened / clicked / applied / issued)" }), h("td", { class: "num", text: FMT.num(DATA.leads.length) }), h("td", { text: "1 row per lead" }), h("td", {}, h("span", { class: "badge good", text: "live" }))),
            h("tr", {}, h("td", { text: "Campaign spend ledger" }), h("td", { class: "num", text: FMT.num(DATA.spendRows.length) }), h("td", { text: "campaign × day" }), h("td", {}, h("span", { class: "badge good", text: "daily" }))),
            h("tr", {}, h("td", { text: "Campaign & team registry" }), h("td", { class: "num", text: String(CAMPAIGN_DEFS.length) }), h("td", { text: "campaign" }), h("td", {}, h("span", { class: "badge neutral", text: "on change" }))),
            h("tr", {}, h("td", { text: "Call-centre allocation log" }), h("td", { class: "num", text: FMT.num(DATA.leads.filter((l) => l.agentId).length) }), h("td", { text: "1 row per allocation" }), h("td", {}, h("span", { class: "badge good", text: "live" })))));
        card.appendChild(h("div", { class: "tbl-wrap" }, tbl));
      } else if (active === "E") {
        card.appendChild(h("h3", { text: "Enhance — insights generated from this data" }));
        card.appendChild(h("p", { class: "card-sub", text: "The Insight Engine ran " + App.insights.length + " detections over the last 90 days. Top three:" }));
        for (const ins of App.insights.slice(0, 3)) {
          card.appendChild(h("div", { class: "insight card " + ins.severity, style: "margin-top:8px; padding:10px 12px; box-shadow:none; cursor:pointer", onclick: () => App.go("insights", { focus: ins.id }) },
            h("h4", { style: "margin:0 0 3px", text: ins.title }),
            h("span", { class: "conf-meter" }, "Confidence " + FMT.pct(ins.confidence, 0))));
        }
      } else if (active === "A") {
        card.appendChild(h("h3", { text: "Apply — decisions recorded by marketers" }));
        const decisions = App.decisions();
        if (!decisions.length) card.appendChild(h("p", { class: "empty", text: "No decisions recorded yet. Accept an insight, save a simulation, or record a journey action — it lands here." }));
        else card.appendChild(decisionTable(decisions));
      } else {
        card.appendChild(h("h3", { text: "Refine — outcome tracking on accepted decisions" }));
        card.appendChild(h("p", { class: "card-sub", text: "Each accepted decision is tracked against its projected impact; realised outcomes are simulated here to show the loop closing." }));
        const accepted = App.decisions().filter((d) => d.action === "accepted");
        if (!accepted.length) card.appendChild(h("p", { class: "empty", text: "Nothing accepted yet — the refine loop starts once decisions are applied." }));
        else {
          const tbl = h("table", { class: "cp" },
            h("thead", {}, h("tr", {}, h("th", { text: "Decision" }), h("th", { text: "Projected" }), h("th", { class: "num", text: "Realised vs projection" }), h("th", { text: "Learning" }))),
            h("tbody", {}, ...accepted.map((d, i) => {
              const realised = 0.78 + ((d.title.length * 7 + i * 13) % 35) / 100; // deterministic 78–113%
              return h("tr", {},
                h("td", { style: "max-width:320px", text: d.title }),
                h("td", { style: "max-width:260px; font-size:11.5px", text: d.impact || "—" }),
                h("td", { class: "num" }, h("span", { class: "badge " + (realised >= 0.95 ? "good" : realised >= 0.85 ? "warning" : "serious"), text: FMT.pct(realised, 0) + " of projection" })),
                h("td", { style: "font-size:11.5px; color:var(--ink-2)", text: realised >= 0.95 ? "Model well-calibrated — keep the response curve" : "Projection optimistic — dampen the elasticity for this campaign type" }));
            })));
          card.appendChild(h("div", { class: "tbl-wrap" }, tbl));
        }
      }
    }
    redraw();
  }

  function decisionTable(decisions) {
    return h("div", { class: "tbl-wrap" }, h("table", { class: "cp" },
      h("thead", {}, h("tr", {}, h("th", { text: "When" }), h("th", { text: "Type" }), h("th", { text: "Decision" }), h("th", { text: "Status" }), h("th", { text: "Note" }))),
      h("tbody", {}, ...decisions.map((d) => h("tr", {},
        h("td", { style: "white-space:nowrap", text: new Date(d.ts).toLocaleString() }),
        h("td", {}, h("span", { class: "badge neutral", text: d.type })),
        h("td", { style: "max-width:360px", text: d.title }),
        h("td", {}, h("span", { class: "badge " + (d.action === "accepted" ? "good" : d.action === "rejected" ? "critical" : "warning"), text: d.action })),
        h("td", { style: "max-width:240px; font-size:11.5px; color:var(--ink-2)", text: d.note || "—" }))))));
  }

  // =========================================================================
  // DECISION HISTORY
  // =========================================================================
  function decisionsView(root) {
    root.appendChild(viewTitle("Decision History", "Every accept / reject / note and saved simulation — your marketing decision system of record"));
    const decisions = App.decisions();
    const card = h("div", { class: "card" });
    if (!decisions.length) card.appendChild(h("p", { class: "empty", text: "No decisions yet. They are stored locally per user and build up as you act on insights, simulations and journey interventions." }));
    else {
      card.appendChild(h("div", { class: "card-head" }, h("h3", { text: decisions.length + " decisions on record" }),
        h("button", { class: "chip-btn", text: "Clear history", onclick: () => { if (confirm("Clear all recorded decisions?")) { App.clearDecisions(); App.render(); } } })));
      card.appendChild(decisionTable(decisions));
    }
    root.appendChild(card);
  }

  return { home, explorer, simulator, attribution, journey, insights, accountability, gear, decisionsView, renderAnswer };
})();
