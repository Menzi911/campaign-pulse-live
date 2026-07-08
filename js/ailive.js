// =====================================================================
// Campaign Pulse — live AI analyst client
// Bridges the in-browser live event stream to the real Claude analyst
// backend (campaign-pulse/live-server). On a cadence it snapshots today's
// evolving state, POSTs it to /analyze, and streams the returned insights
// into the app (AI Insights panel, Home alerts, a toast). If no backend is
// configured or reachable, it stays silent and the rule-based engine runs
// unchanged — so the static demo keeps working standalone.
// =====================================================================

const AILive = (() => {
  const TODAY = SIM_DAYS - 1;
  const backend = () => (localStorage.getItem("cp_live_url") || LIVE_BACKEND_URL || "").replace(/\/+$/, "");
  let lastByCampaign = {};   // for movement deltas between ticks
  let timer = null;
  let running = false;

  // ---- build the compact live snapshot the agent reasons over -----------
  function buildSnapshot() {
    const today = DATA.leads.filter((l) => l.day === TODAY);
    if (!today.length) return null;

    let asOf = 0;
    for (const l of today) { const t = Date.parse(l.sentAt); if (t > asOf) asOf = t; }
    const asOfDate = new Date(asOf);

    const totals = { leads: today.length, opened: 0, applied: 0, issued: 0, revenue: 0 };
    for (const l of today) {
      if (l.openedAt) totals.opened++;
      if (l.applicationSubmitted) totals.applied++;
      if (l.policyIssued) { totals.issued++; totals.revenue += l.premium; }
    }

    const campaigns = [];
    const nextLast = {};
    for (const def of CAMPAIGN_DEFS) {
      const ls = today.filter((l) => l.campaignId === def.id);
      if (!ls.length) continue;
      const cc = ls.filter((l) => l.source === LEAD_SOURCES.CALLCENTRE);
      const dig = ls.filter((l) => l.source === LEAD_SOURCES.DIGITAL);
      const delivered = ls.filter((l) => l.delivered);
      const opened = ls.filter((l) => l.openedAt);
      const clickedDig = dig.filter((l) => l.clickedAt);
      const clickedCc = cc.filter((l) => l.clickedAt);
      const round = (x) => Math.round(x * 100) / 100;
      const cur = {
        id: def.id, name: def.name, product: def.product, team: def.team,
        area: Engine.areasById[def.area].name, type: def.type,
        dailyBudget: def.dailyBudget, budgetCapped: !!def.budgetCapped,
        leadsToday: ls.length,
        ccShareToday: round(ls.length ? cc.length / ls.length : 0),
        openRateToday: round(delivered.length ? opened.length / delivered.length : 0),
        digitalAppliedRate: round(clickedDig.length ? clickedDig.filter((l) => l.applicationSubmitted).length / clickedDig.length : 0),
        ccAppliedRate: round(clickedCc.length ? clickedCc.filter((l) => l.applicationSubmitted).length / clickedCc.length : 0),
        issuedToday: ls.filter((l) => l.policyIssued).length,
        revenueToday: Math.round(ls.reduce((s, l) => s + l.premium, 0)),
      };
      const prev = lastByCampaign[def.id];
      if (prev) cur.prev = { leadsToday: prev.leadsToday, ccShareToday: prev.ccShareToday, openRateToday: prev.openRateToday };
      nextLast[def.id] = { leadsToday: cur.leadsToday, ccShareToday: cur.ccShareToday, openRateToday: cur.openRateToday };
      campaigns.push(cur);
    }
    lastByCampaign = nextLast;

    // a few of the most recent meaningful events (applications + policies)
    const recentEvents = today
      .filter((l) => l.applicationSubmitted || l.policyIssued)
      .map((l) => {
        const t = l.issuedAt || l.appliedAt;
        return { at: Date.parse(t), time: fmtTime(t), kind: l.policyIssued ? "policy_issued" : "application_submitted",
          campaign: Engine.defsById[l.campaignId].name, segment: l.segment, channel: l.channel, source: l.source };
      })
      .sort((a, b) => b.at - a.at).slice(0, 8)
      .map(({ at, ...rest }) => rest);

    return {
      asOf: DATA.dayISO[TODAY] + " " + fmtClock(asOfDate),
      hour: +(asOfDate.getHours() + asOfDate.getMinutes() / 60).toFixed(2),
      currency: "ZAR",
      today: totals,
      campaigns,
      recentEvents,
    };
  }

  const fmtTime = (iso) => { const d = new Date(iso); return fmtClock(d); };
  const fmtClock = (d) => String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");

  // ---- the tick ---------------------------------------------------------
  async function tick() {
    const url = backend();
    if (!url) return; // no backend configured — stay silent
    const snapshot = buildSnapshot();
    if (!snapshot) return;
    App.setAiStatus({ state: "thinking" });
    try {
      const res = await fetch(url + "/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ snapshot, recentTitles: App.aiRecentTitles() }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      App.setAiStatus({ state: "live", at: Date.now(), model: data.model });
      if (data.insights && data.insights.length) App.addLiveInsights(data.insights, data.model);
    } catch (err) {
      App.setAiStatus({ state: "error", error: String(err.message || err) });
    }
  }

  function start() {
    if (running || !backend()) return;
    running = true;
    App.setAiStatus({ state: "connecting" });
    setTimeout(tick, 2500);                        // first read shortly after load
    timer = setInterval(() => {
      // only when the tab is visible and the live stream isn't paused
      if (document.visibilityState === "visible") tick();
    }, Math.max(20, AI_TICK_SECONDS) * 1000);
  }

  return { start, buildSnapshot };
})();

document.addEventListener("DOMContentLoaded", () => AILive.start());
