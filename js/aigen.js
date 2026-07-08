// =====================================================================
// Campaign Pulse — live event-stream generator (agent-driven feed)
// When the backend is configured, the generator agent (Lwazi) authors the
// live lead feed instead of the client-side PRNG. On a cadence it asks the
// backend for a batch of new leads for the next window, then plays them out
// on the live clock — creating real lead records and ticker chips, so the
// analyst agent (Ayanda) and every dashboard react to agent-authored data.
// Falls back to the PRNG feed whenever the backend is unreachable.
// =====================================================================

const AIGen = (() => {
  const TODAY = SIM_DAYS - 1;
  const backend = () => (localStorage.getItem("cp_live_url") || LIVE_BACKEND_URL || "").replace(/\/+$/, "");
  const INTERVAL = Math.max(15, (typeof GEN_TICK_SECONDS !== "undefined" ? GEN_TICK_SECONDS : 30));
  const REGIONS_W = { Gauteng: 0.34, "Western Cape": 0.22, "KwaZulu-Natal": 0.2, "Eastern Cape": 0.14, "Free State": 0.1 };
  const agentIds = AGENTS.map((a) => a.id);
  let running = false;
  let inFlight = false;
  let seq = 1;

  // ---- roster + recent context the generator agent reasons over ---------
  function roster() {
    return CAMPAIGN_DEFS.map((d) => {
      const notes = [];
      if (d.budgetCapped) notes.push("budget-capped high performer");
      if (d.fatigue) notes.push("creative fatigue — opens/clicks decaying today");
      if (d.deliverabilityDrop) notes.push("deliverability issue — some messages not delivered");
      if (d.segmentDropoff) notes.push(`${d.segmentDropoff.segment} rarely applies (funnel drop-off)`);
      if (d.ccShare >= 0.25) notes.push("heavily call-centre-allocated");
      return {
        campaignId: d.id, name: d.name, type: d.type,
        channels: Object.keys(d.channels), segments: Object.keys(d.segments),
        ccShare: d.ccShare, typicalPremium: d.premium[0],
        note: notes.join("; ") || "steady",
      };
    });
  }
  function recentContext() {
    return DATA.leads.filter((l) => l.day === TODAY).slice(-8).map((l) => ({
      campaign: Engine.defsById[l.campaignId].name, segment: l.segment, channel: l.channel, source: l.source,
    }));
  }

  // ---- turn one agent-authored lead into a live record + ticker cascade --
  function playLead(g) {
    const def = Engine.defsById[g.campaignId] || CAMPAIGN_DEFS.find((d) => d.name === g.campaignId);
    if (!def) return;
    const channel = def.channels[g.channel] != null ? g.channel : Object.keys(def.channels)[0];
    const segment = def.segments[g.segment] != null ? g.segment : Object.keys(def.segments)[0];
    const source = g.source === LEAD_SOURCES.CALLCENTRE ? LEAD_SOURCES.CALLCENTRE : LEAD_SOURCES.DIGITAL;
    // enforce a monotonic funnel (agents can be slightly inconsistent)
    const issued = !!g.issued, applied = !!g.applied || issued, clicked = !!g.clicked || applied,
      opened = !!g.opened || clicked, delivered = g.delivered !== false || opened;

    const now = Live.simNow();
    const lead = {
      id: "LG" + String(seq++).padStart(5, "0"),
      campaignId: def.id, day: TODAY, date: DATA.dayISO[TODAY],
      channel, segment, region: pick(REGIONS_W), product: def.product,
      area: def.area, team: def.team, type: def.type,
      source, agentId: source === LEAD_SOURCES.CALLCENTRE ? agentIds[(Math.random() * agentIds.length) | 0] : null,
      sentAt: now.toISOString(), delivered,
      openedAt: null, clickedAt: null, applicationSubmitted: false, appliedAt: null,
      policyIssued: false, issuedAt: null, premium: 0,
    };
    DATA.leads.push(lead);
    Live.emit(now, delivered ? "sent" : "failed", lead);
    Live.updateCounters();
    if (!delivered) return;

    // cascade the downstream events over a few real seconds
    const steps = [];
    if (opened) steps.push(["openedAt", "opened", 1500]);
    if (clicked) steps.push(["clickedAt", "clicked", 1200]);
    if (applied) steps.push(["appliedAt", "applied", 2500]);
    if (issued) steps.push(["issuedAt", "issued", 3500]);
    let delay = 0;
    for (const [field, kind, gap] of steps) {
      delay += gap;
      setTimeout(() => {
        if (!Live.isRunning()) return;
        const at = Live.simNow();
        lead[field] = at.toISOString();
        if (field === "appliedAt") lead.applicationSubmitted = true;
        if (field === "issuedAt") { lead.policyIssued = true; lead.premium = Math.max(600, Math.round(g.premium || def.premium[0])); }
        Live.emit(at, kind, lead);
        Live.updateCounters();
      }, delay);
    }
  }

  function pick(weights) {
    let r = Math.random(), acc = 0;
    for (const [k, w] of Object.entries(weights)) { acc += w; if (r < acc) return k; }
    return Object.keys(weights)[0];
  }
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  // roll one lead's funnel outcome from the campaign's own rates + active story
  // (the agent sets volume/mix/story via the plan; the client instantiates it)
  function rollLead(def, source) {
    const segment = pick(def.segments), channel = pick(def.channels);
    let openM = 1, clickM = 1, deliveredRate = def.rates.delivered;
    if (def.fatigue) { openM = def.fatigue.decayTo; clickM = def.fatigue.decayTo; }
    if (def.deliverabilityDrop) deliveredRate = def.deliverabilityDrop.deliveredRate;
    const instant = channel === "Display" || channel === "Paid Social" || channel === "Search";
    const isCC = source === LEAD_SOURCES.CALLCENTRE;
    const applyRate = isCC && def.ccRates ? def.ccRates.applied : def.rates.applied;
    const issueRate = isCC && def.ccRates ? def.ccRates.issued : def.rates.issued;
    const delivered = Math.random() < (instant ? 0.995 : deliveredRate);
    let opened = false, clicked = false, applied = false, issued = false, premium = 0;
    if (delivered && Math.random() < def.rates.opened * openM) {
      opened = true;
      if (Math.random() < def.rates.clicked * clickM) {
        clicked = true;
        let a = applyRate;
        if (def.segmentDropoff && segment === def.segmentDropoff.segment) a *= def.segmentDropoff.factor;
        if (Math.random() < a) {
          applied = true;
          if (Math.random() < issueRate) { issued = true; premium = Math.max(600, Math.round(def.premium[0] + (Math.random() * 2 - 1) * def.premium[1])); }
        }
      }
    }
    return { campaignId: def.id, segment, channel, source, delivered, opened, clicked, applied, issued, premium };
  }

  // ---- the cadence ------------------------------------------------------
  async function tick() {
    const url = backend();
    if (!url || inFlight || !Live.isRunning()) return; // pause the ticker to stop

    inFlight = true;
    App.setAiStatus("stream", { state: "thinking" });
    try {
      const now = Live.simNow();
      const context = {
        timeLabel: DATA.dayISO[TODAY] + " " + now.toTimeString().slice(0, 5),
        hour: +(now.getHours() + now.getMinutes() / 60).toFixed(2),
        intervalSec: INTERVAL,
        count: 16,
        campaigns: roster(),
        recent: recentContext(),
      };
      const res = await fetch(url + "/generate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ context }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const plan = data.plan || [], highlights = data.highlights || [];
      if (plan.length || highlights.length) {
        Live.setSuppressSpawns(true); // Lwazi directs the feed now
        // instantiate the agent's per-campaign plan
        for (const p of plan) {
          const def = Engine.defsById[p.campaignId];
          if (!def) continue;
          const n = Math.max(0, Math.min(12, Math.round(+p.newLeads || 0)));
          const cc = clamp(p.ccShareThisBatch != null ? +p.ccShareThisBatch : def.ccShare, 0, 1);
          for (let i = 0; i < n; i++) {
            const source = Math.random() < cc ? LEAD_SOURCES.CALLCENTRE : LEAD_SOURCES.DIGITAL;
            const g = rollLead(def, source);
            setTimeout(() => { if (Live.isRunning()) playLead(g); }, Math.random() * INTERVAL * 1000);
          }
        }
        // surface the agent's highlighted events prominently, early in the window
        for (const hl of highlights) {
          const def = Engine.defsById[hl.campaignId];
          if (!def) continue;
          const g = {
            campaignId: def.id,
            segment: def.segments[hl.segment] != null ? hl.segment : Object.keys(def.segments)[0],
            channel: def.channels[hl.channel] != null ? hl.channel : Object.keys(def.channels)[0],
            source: hl.source === LEAD_SOURCES.CALLCENTRE ? LEAD_SOURCES.CALLCENTRE : LEAD_SOURCES.DIGITAL,
            delivered: true, opened: true, clicked: true, applied: true,
            issued: hl.kind === "issued", premium: hl.premium || def.premium[0],
          };
          setTimeout(() => { if (Live.isRunning()) playLead(g); }, Math.random() * Math.min(8, INTERVAL) * 1000);
        }
      }
      App.setAiStatus("stream", { state: "live", at: Date.now(), name: (data.agent && data.agent.name) || "Lwazi" });
    } catch (err) {
      Live.setSuppressSpawns(false); // fall back to the built-in feed
      App.setAiStatus("stream", { state: "error", error: String(err.message || err) });
    } finally {
      inFlight = false;
    }
  }

  function start() {
    if (running || !backend()) return;
    running = true;
    App.setAiStatus("stream", { state: "connecting", name: "Lwazi" });
    setTimeout(tick, 1500);
    setInterval(tick, INTERVAL * 1000);
  }

  return { start, tick };
})();

document.addEventListener("DOMContentLoaded", () => AIGen.start());
