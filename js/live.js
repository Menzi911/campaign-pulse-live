// =====================================================================
// Campaign Pulse — live simulation layer
// A simulated clock streams today's activity in real time:
//   • new leads arrive per campaign (Poisson-ish, business-hours rate)
//   • each lead's funnel events (delivered / opened / clicked /
//     application / policy issued) fire later on the same clock
//   • today's spend accrues minute by minute
// Everything lands in DATA.leads / DATA.spendRows, so every KPI, chart
// and table computes over live data. A ticker shows the event stream and
// dashboards auto-refresh every few seconds (paused while you interact).
// =====================================================================

const Live = (() => {
  const TODAY = SIM_DAYS - 1;
  const todayISO = DATA.dayISO[TODAY];
  const SPEEDS = { "1×": 0.5, "3×": 1.5, "10×": 5 }; // sim-minutes per real second
  const REFRESH_VIEWS = new Set(["home", "explorer", "attribution", "journey", "accountability"]);

  let rand = (function (seed) {
    return function () {
      let t = (seed += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  })(97531);
  const gauss = () => (rand() + rand() + rand() + rand() - 2) / 2;
  const pick = (weights) => {
    let r = rand(), acc = 0;
    const entries = Object.entries(weights);
    for (const [k, w] of entries) { acc += w; if (r < acc) return k; }
    return entries[entries.length - 1][0];
  };

  const simTime = new Date(SIM_END);
  simTime.setHours(Math.floor(LIVE_NOW_HOURS), Math.round((LIVE_NOW_HOURS % 1) * 60), 0, 0);
  let running = true;
  let speedKey = "3×";
  let suppressSpawns = false; // true when the generator agent (Lwazi) drives the feed
  let dayComplete = false;
  let seq = 1;
  let tickCount = 0;
  let lastAutoRender = Date.now();

  // pending funnel events: {at: Date, fire(): event|null}
  let pending = [];

  // today's spend rows, for live accrual
  const spendToday = {};
  for (const row of DATA.spendRows) if (row.day === TODAY) spendToday[row.campaignId] = row;

  const regionWeights = { Gauteng: 0.34, "Western Cape": 0.22, "KwaZulu-Natal": 0.2, "Eastern Cape": 0.14, "Free State": 0.1 };
  const agentIds = AGENTS.map((a) => a.id);

  // ---- lead factory: decides the whole trajectory, schedules the events ---
  function spawnLead(def, at) {
    const channel = pick(def.channels);
    const segment = pick(def.segments);
    const region = pick(regionWeights);
    const isCC = rand() < def.ccShare;
    const agentId = isCC ? agentIds[Math.floor(rand() * agentIds.length)] : null;

    // story modifiers at "today"
    let openMult = 1, clickMult = 1;
    if (def.fatigue && TODAY >= def.fatigue.fromDay) { openMult = def.fatigue.decayTo; clickMult = def.fatigue.decayTo; }
    let deliveredRate = def.rates.delivered;
    if (def.deliverabilityDrop && TODAY >= def.deliverabilityDrop.fromDay) deliveredRate = def.deliverabilityDrop.deliveredRate;
    const instant = channel === "Display" || channel === "Paid Social" || channel === "Search";
    const delivered = rand() < (instant ? 0.995 : deliveredRate);

    const lead = {
      id: "LV" + String(seq++).padStart(5, "0"),
      campaignId: def.id, day: TODAY, date: todayISO,
      channel, segment, region, product: def.product,
      area: def.area, team: def.team, type: def.type,
      source: isCC ? LEAD_SOURCES.CALLCENTRE : LEAD_SOURCES.DIGITAL, agentId,
      sentAt: at.toISOString(), delivered,
      openedAt: null, clickedAt: null,
      applicationSubmitted: false, appliedAt: null,
      policyIssued: false, issuedAt: null, premium: 0,
    };
    DATA.leads.push(lead);
    emit(at, delivered ? "sent" : "failed", lead);
    if (!delivered) return;

    const applyRateBase = isCC && def.ccRates ? def.ccRates.applied : def.rates.applied;
    const issueRate = isCC && def.ccRates ? def.ccRates.issued : def.rates.issued;
    let applyRate = applyRateBase;
    if (def.segmentDropoff && segment === def.segmentDropoff.segment) applyRate *= def.segmentDropoff.factor;

    // compressed intraday delays so the demo funnel visibly moves
    const min = 60000;
    if (rand() < def.rates.opened * openMult) {
      const tOpen = new Date(at.getTime() + (3 + rand() * 120) * min);
      schedule(tOpen, () => { lead.openedAt = tOpen.toISOString(); return ["opened", lead, tOpen]; });
      if (rand() < def.rates.clicked * clickMult) {
        const tClick = new Date(tOpen.getTime() + (1 + rand() * 25) * min);
        schedule(tClick, () => { lead.clickedAt = tClick.toISOString(); return ["clicked", lead, tClick]; });
        if (rand() < applyRate) {
          const tApply = new Date(tClick.getTime() + (10 + rand() * 180) * min);
          schedule(tApply, () => { lead.applicationSubmitted = true; lead.appliedAt = tApply.toISOString(); return ["applied", lead, tApply]; });
          if (rand() < issueRate) {
            const tIssue = new Date(tApply.getTime() + (20 + rand() * 160) * min);
            const premium = Math.max(600, Math.round(def.premium[0] + gauss() * def.premium[1]));
            schedule(tIssue, () => { lead.policyIssued = true; lead.issuedAt = tIssue.toISOString(); lead.premium = premium; return ["issued", lead, tIssue]; });
          }
        }
      }
    }
  }

  function schedule(at, fire) { pending.push({ at, fire }); }

  // ---- ticker UI ----------------------------------------------------------
  const KIND = {
    sent:    { dot: "#898781", label: (l) => "lead in · " + l.channel },
    failed:  { dot: "#d03b3b", label: (l) => "delivery failed · " + l.channel },
    opened:  { dot: "#2a78d6", label: () => "opened" },
    clicked: { dot: "#4a3aa7", label: () => "clicked" },
    applied: { dot: "#1baf7a", label: () => "application submitted" },
    issued:  { dot: "#0ca30c", label: (l) => "POLICY ISSUED " + FMT.currency(l.premium) },
  };
  let els = null;
  function buildBar() {
    const bar = document.getElementById("live-bar");
    if (!bar) return;
    const clock = h("span", { class: "live-clock" });
    const counters = h("span", { class: "live-counters" });
    const feed = h("div", { class: "live-feed" });
    const pause = h("button", { class: "live-btn", text: "❚❚", title: "Pause live stream", onclick: () => { setRunning(!running); } });
    const speedSel = h("select", { class: "live-speed", "aria-label": "simulation speed" },
      ...Object.keys(SPEEDS).map((k) => h("option", { value: k, text: k, ...(k === speedKey ? { selected: "selected" } : {}) })));
    speedSel.value = speedKey;
    speedSel.addEventListener("change", () => { speedKey = speedSel.value; });
    const status = h("span", { class: "live-status", text: "LIVE" });
    bar.replaceChildren(
      h("span", { class: "live-dot" }), status, clock, counters, feed, speedSel, pause);
    els = { bar, clock, counters, feed, pause, status };
    updateCounters();
    updateClock();
  }
  function setRunning(v) {
    running = v && !dayComplete;
    if (els) {
      els.pause.textContent = running ? "❚❚" : "▶";
      els.pause.title = running ? "Pause live stream" : "Resume live stream";
      els.status.textContent = dayComplete ? "DAY COMPLETE" : running ? "LIVE" : "PAUSED";
      els.bar.classList.toggle("paused", !running);
    }
  }
  function updateClock() {
    if (els) els.clock.textContent = todayISO + " " + String(simTime.getHours()).padStart(2, "0") + ":" + String(simTime.getMinutes()).padStart(2, "0");
  }
  function todayStats() {
    // today's leads are not contiguous in DATA.leads (generated per campaign),
    // so scan the whole array — trivial at this size.
    let sent = 0, opened = 0, applied = 0, issued = 0, revenue = 0;
    for (const l of DATA.leads) {
      if (l.day !== TODAY) continue;
      sent++;
      if (l.openedAt) opened++;
      if (l.applicationSubmitted) applied++;
      if (l.policyIssued) { issued++; revenue += l.premium; }
    }
    return { sent, opened, applied, issued, revenue };
  }
  function updateCounters() {
    if (!els) return;
    const s = todayStats();
    els.counters.textContent = `Today: ${s.sent} leads · ${s.opened} opened · ${s.applied} applications · ${s.issued} policies · ${FMT.currency(s.revenue)}`;
  }
  function emit(at, kind, lead) {
    if (!els) return;
    const k = KIND[kind];
    const def = Engine.defsById[lead.campaignId];
    const chip = h("span", { class: "live-chip" + (kind === "issued" ? " hot" : ""), title: `${def.name} · ${lead.segment} · ${lead.region} · ${lead.source}` },
      h("span", { class: "dot", style: "background:" + k.dot }),
      h("span", { class: "live-chip-t", text: String(at.getHours()).padStart(2, "0") + ":" + String(at.getMinutes()).padStart(2, "0") }),
      h("span", { text: k.label(lead) }),
      h("span", { class: "live-chip-c", text: def.name }));
    chip.addEventListener("click", () => App.go("explorer", { campaignId: lead.campaignId }));
    els.feed.insertBefore(chip, els.feed.firstChild);
    while (els.feed.children.length > 24) els.feed.removeChild(els.feed.lastChild);
  }

  // ---- clock ---------------------------------------------------------------
  function hourFactor(hh) {
    if (hh >= 8 && hh < LIVE_END_HOUR) return 1;
    if (hh >= LIVE_END_HOUR && hh < 22) return 0.08; // evening trickle
    return 0;
  }

  function tick() {
    if (!running) return;
    tickCount++;
    const dtMin = SPEEDS[speedKey];
    const before = simTime.getTime();
    simTime.setTime(before + dtMin * 60000);

    // end of day
    if (simTime.getDate() !== new Date(SIM_END).getDate()) {
      simTime.setTime(before);
      dayComplete = true;
      setRunning(false);
      if (els) {
        els.status.textContent = "DAY COMPLETE";
        const restart = h("button", { class: "live-btn", text: "⟳ replay day", onclick: () => location.reload() });
        els.pause.replaceWith(restart);
      }
      return;
    }

    const hf = hourFactor(simTime.getHours());
    if (hf > 0) {
      for (const def of CAMPAIGN_DEFS) {
        // new arrivals — skipped when the generator agent (Lwazi) owns the feed
        if (!suppressSpawns) {
          const expected = (def.leadsPerDay / 720) * dtMin * hf;
          let n = Math.floor(expected);
          if (rand() < expected - n) n++;
          for (let i = 0; i < n; i++) {
            const at = new Date(before + rand() * dtMin * 60000);
            spawnLead(def, at);
          }
        }
        // spend accrual continues regardless of who authors the leads
        const row = spendToday[def.id];
        if (row && simTime.getHours() < LIVE_END_HOUR) row.spend = +(row.spend + (def.dailyBudget / 720) * dtMin).toFixed(2);
      }
    }

    // fire matured funnel events
    if (pending.length) {
      const now = simTime.getTime();
      const due = pending.filter((p) => p.at.getTime() <= now);
      if (due.length) {
        pending = pending.filter((p) => p.at.getTime() > now);
        due.sort((a, b) => a.at - b.at);
        for (const p of due) {
          const ev = p.fire();
          if (ev) emit(ev[2], ev[0], ev[1]);
        }
      }
    }

    updateClock();
    updateCounters();

    // periodic insight re-detection so alerts stay current
    if (tickCount % 90 === 0) App.refreshInsights();

    // live dashboard refresh — every ~4s, only when the user isn't mid-interaction
    const ae = document.activeElement;
    const typing = ae && ["INPUT", "TEXTAREA", "SELECT"].includes(ae.tagName);
    if (Date.now() - lastAutoRender > 4000 && REFRESH_VIEWS.has(App.state.view) && App.idleMs() > 4000 && !typing) {
      lastAutoRender = Date.now();
      App.render();
    }
  }

  // Seed the ticker with the most recent pre-populated events so it isn't empty
  // on load — the stream picks up live from there.
  function backfillFeed() {
    const evts = [];
    for (const l of DATA.leads) {
      if (l.day !== TODAY) continue;
      evts.push([new Date(l.sentAt), l.delivered ? "sent" : "failed", l]);
      if (l.openedAt) evts.push([new Date(l.openedAt), "opened", l]);
      if (l.clickedAt) evts.push([new Date(l.clickedAt), "clicked", l]);
      if (l.appliedAt) evts.push([new Date(l.appliedAt), "applied", l]);
      if (l.issuedAt) evts.push([new Date(l.issuedAt), "issued", l]);
    }
    evts.sort((a, b) => a[0] - b[0]);
    for (const [at, kind, l] of evts.slice(-16)) emit(at, kind, l);
  }

  function start() {
    buildBar();
    backfillFeed();
    setInterval(tick, 1000);
  }

  // exposed for the generator agent (js/aigen.js) to inject its authored feed
  return {
    start, todayStats,
    emit, updateCounters,
    simNow: () => new Date(simTime),
    setSuppressSpawns: (v) => { suppressSpawns = !!v; },
    isRunning: () => running,
  };
})();

document.addEventListener("DOMContentLoaded", () => Live.start());
