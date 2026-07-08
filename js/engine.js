// =====================================================================
// Campaign Pulse — analytics engine
// Filtering, aggregation, ROI, funnel maths, anomaly detection,
// attribution re-weighting and the spend-reallocation model.
// =====================================================================

const Engine = (() => {
  const defsById = Object.fromEntries(CAMPAIGN_DEFS.map((d) => [d.id, d]));
  const areasById = Object.fromEntries(BUSINESS_AREAS.map((a) => [a.id, a]));
  const agentsById = Object.fromEntries(AGENTS.map((a) => [a.id, a]));

  // ---- filtering -----------------------------------------------------
  // filters: {days, type, area, team, channel, segment, source, campaignId}
  function minDay(filters) {
    return filters.days >= SIM_DAYS ? 0 : SIM_DAYS - filters.days;
  }

  function filterLeads(filters) {
    const from = minDay(filters);
    return DATA.leads.filter((l) =>
      l.day >= from &&
      (!filters.type || l.type === filters.type) &&
      (!filters.area || l.area === filters.area) &&
      (!filters.team || l.team === filters.team) &&
      (!filters.channel || l.channel === filters.channel) &&
      (!filters.segment || l.segment === filters.segment) &&
      (!filters.source || l.source === filters.source) &&
      (!filters.campaignId || l.campaignId === filters.campaignId)
    );
  }

  // Spend can only be filtered by campaign-level dims (type/area/team/campaign).
  // When lead-level dims (channel/segment/source) are active, spend is prorated
  // by that campaign's share of leads matching the filter.
  function filterSpend(filters, leadsAll, leadsFiltered) {
    const from = minDay(filters);
    const perCampaignAll = countBy(leadsAll, "campaignId");
    const perCampaignFil = countBy(leadsFiltered, "campaignId");
    let total = 0;
    for (const row of DATA.spendRows) {
      if (row.day < from) continue;
      const def = defsById[row.campaignId];
      if (filters.type && def.type !== filters.type) continue;
      if (filters.area && def.area !== filters.area) continue;
      if (filters.team && def.team !== filters.team) continue;
      if (filters.campaignId && def.id !== filters.campaignId) continue;
      const all = perCampaignAll[row.campaignId] || 0;
      const fil = perCampaignFil[row.campaignId] || 0;
      const share = all ? fil / all : 0;
      total += row.spend * share;
    }
    return total;
  }

  function countBy(arr, key) {
    const out = {};
    for (const x of arr) { const k = x[key]; out[k] = (out[k] || 0) + 1; }
    return out;
  }

  // ---- core aggregation ----------------------------------------------
  function funnelCounts(leads) {
    const f = { sent: leads.length, delivered: 0, opened: 0, clicked: 0, applied: 0, issued: 0 };
    for (const l of leads) {
      if (l.delivered) f.delivered++;
      if (l.openedAt) f.opened++;
      if (l.clickedAt) f.clicked++;
      if (l.applicationSubmitted) f.applied++;
      if (l.policyIssued) f.issued++;
    }
    return f;
  }

  function revenue(leads) {
    let r = 0;
    for (const l of leads) r += l.premium;
    return r;
  }

  // ccWeight: credit multiplier for call-centre allocated leads' revenue &
  // lead counts (1 = full credit as today, 0 = digital-only view).
  function summary(filters, ccWeight = 1) {
    const from = minDay(filters);
    // leadsAll = same campaign scope but without lead-level dims, for proration
    const campaignScope = DATA.leads.filter((l) =>
      l.day >= from &&
      (!filters.type || l.type === filters.type) &&
      (!filters.area || l.area === filters.area) &&
      (!filters.team || l.team === filters.team) &&
      (!filters.campaignId || l.campaignId === filters.campaignId)
    );
    const leads = filterLeads(filters);
    const cost = filterSpend(filters, campaignScope, leads);

    let rev = 0, revDigital = 0, ccLeads = 0, digitalLeads = 0;
    for (const l of leads) {
      const w = l.source === LEAD_SOURCES.CALLCENTRE ? ccWeight : 1;
      rev += l.premium * w;
      if (l.source === LEAD_SOURCES.CALLCENTRE) ccLeads++;
      else { digitalLeads++; revDigital += l.premium; }
    }
    const f = funnelCounts(leads);
    const campaigns = new Set(leads.map((l) => l.campaignId)).size;
    return {
      leads, cost, revenue: rev, revenueDigital: revDigital,
      totalLeads: leads.length, digitalLeads, ccLeads,
      campaigns, funnel: f,
      roi: cost > 0 ? (rev - cost) / cost : 0,
      policies: f.issued,
    };
  }

  // Group leads by a key, computing per-group metrics (with prorated spend)
  function groupSummary(filters, key, ccWeight = 1) {
    const leads = filterLeads(filters);
    const groups = {};
    for (const l of leads) {
      const k = key === "agentId" ? (l.agentId || "—") : (key === "area" ? areasById[l.area].name : l[key]);
      if (!groups[k]) groups[k] = { key: k, leads: [], revenue: 0, cc: 0, digital: 0 };
      const g = groups[k];
      g.leads.push(l);
      const w = l.source === LEAD_SOURCES.CALLCENTRE ? ccWeight : 1;
      g.revenue += l.premium * w;
      if (l.source === LEAD_SOURCES.CALLCENTRE) g.cc++; else g.digital++;
    }
    // prorate spend by campaign lead share within each group
    const from = minDay(filters);
    const perCampaignAll = countBy(DATA.leads.filter((l) => l.day >= from), "campaignId");
    const out = Object.values(groups).map((g) => {
      const perCampaign = countBy(g.leads, "campaignId");
      let cost = 0;
      for (const row of DATA.spendRows) {
        if (row.day < from) continue;
        const fil = perCampaign[row.campaignId];
        if (!fil) continue;
        cost += row.spend * (fil / perCampaignAll[row.campaignId]);
      }
      const f = funnelCounts(g.leads);
      return {
        name: g.key, count: g.leads.length, revenue: g.revenue, cost,
        roi: cost > 0 ? (g.revenue - cost) / cost : 0,
        policies: f.issued, funnel: f, cc: g.cc, digital: g.digital,
      };
    });
    out.sort((a, b) => b.revenue - a.revenue);
    return out;
  }

  // Daily series for a set of leads: {date, sent, opened, clicked, applied, issued, revenue}
  function dailySeries(leads, fromDay) {
    const map = {};
    for (let d = fromDay; d < SIM_DAYS; d++) map[DATA.dayISO[d]] = { date: DATA.dayISO[d], sent: 0, delivered: 0, opened: 0, clicked: 0, applied: 0, issued: 0, revenue: 0 };
    for (const l of leads) {
      const r = map[l.date]; if (!r) continue;
      r.sent++;
      if (l.delivered) r.delivered++;
      if (l.openedAt) r.opened++;
      if (l.clickedAt) r.clicked++;
      if (l.applicationSubmitted) r.applied++;
      if (l.policyIssued) { r.issued++; r.revenue += l.premium; }
    }
    return Object.values(map);
  }

  // Intraday activity for TODAY, bucketed by time-of-day using each event's own
  // timestamp (sent/opened/clicked/applied/issued). Powers the live "Today so
  // far" chart. Returns buckets 08:00 → LIVE_END_HOUR, trimmed to the last
  // bucket that has any activity.
  function intradaySeries(leads, bucketMin = 30) {
    const today = SIM_DAYS - 1;
    const startMin = BUSINESS_START_HOUR * 60, endMin = LIVE_END_HOUR * 60;
    const buckets = [];
    const idxOf = (m) => Math.floor((m - startMin) / bucketMin);
    for (let m = startMin; m < endMin; m += bucketMin) {
      const hh = Math.floor(m / 60), mm = m % 60;
      buckets.push({ label: String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0"),
        sent: 0, delivered: 0, opened: 0, clicked: 0, applied: 0, issued: 0, revenue: 0 });
    }
    const put = (iso, key, rev = 0) => {
      if (!iso) return;
      const d = new Date(iso); const m = d.getHours() * 60 + d.getMinutes();
      const i = idxOf(m); if (i < 0 || i >= buckets.length) return;
      buckets[i][key]++; if (rev) buckets[i].revenue += rev;
    };
    for (const l of leads) {
      if (l.day !== today) continue;
      put(l.sentAt, "sent"); if (l.delivered) put(l.sentAt, "delivered");
      put(l.openedAt, "opened"); put(l.clickedAt, "clicked"); put(l.appliedAt, "applied");
      if (l.policyIssued) put(l.issuedAt, "issued", l.premium);
    }
    let last = 0;
    buckets.forEach((b, i) => { if (b.sent > 0) last = i; });
    return buckets.slice(0, last + 1);
  }

  function campaignSpend(campaignId, fromDay = 0) {
    let s = 0;
    for (const row of DATA.spendRows) if (row.campaignId === campaignId && row.day >= fromDay) s += row.spend;
    return s;
  }

  // Per-campaign rollup within filters (campaign always fully attributed)
  function campaignTable(filters, ccWeight = 1) {
    const from = minDay(filters);
    return CAMPAIGN_DEFS
      .filter((d) =>
        (!filters.type || d.type === filters.type) &&
        (!filters.area || d.area === filters.area) &&
        (!filters.team || d.team === filters.team) &&
        (!filters.campaignId || d.id === filters.campaignId))
      .map((d) => {
        const leads = DATA.leads.filter((l) =>
          l.campaignId === d.id && l.day >= from &&
          (!filters.channel || l.channel === filters.channel) &&
          (!filters.segment || l.segment === filters.segment) &&
          (!filters.source || l.source === filters.source));
        const allLeads = filters.channel || filters.segment || filters.source
          ? DATA.leads.filter((l) => l.campaignId === d.id && l.day >= from) : leads;
        const share = allLeads.length ? leads.length / allLeads.length : 0;
        const cost = campaignSpend(d.id, from) * share;
        let rev = 0, cc = 0, digital = 0, revCC = 0;
        for (const l of leads) {
          const w = l.source === LEAD_SOURCES.CALLCENTRE ? ccWeight : 1;
          rev += l.premium * w;
          if (l.source === LEAD_SOURCES.CALLCENTRE) { cc++; revCC += l.premium; } else digital++;
        }
        const f = funnelCounts(leads);
        return {
          def: d, leads, cost, revenue: rev, revenueCC: revCC,
          roi: cost > 0 ? (rev - cost) / cost : 0,
          funnel: f, cc, digital,
          ccShare: leads.length ? cc / leads.length : 0,
        };
      })
      .sort((a, b) => b.roi - a.roi);
  }

  // ---- anomaly detection / AI insight engine ---------------------------
  // Rule-based detectors over the full window; each returns an insight
  // object with a confidence score and a simulated impact.
  function detectInsights() {
    const insights = [];
    const rows = campaignTable({ days: SIM_DAYS });
    const avgROI = rows.reduce((s, r) => s + r.roi, 0) / rows.length;

    for (const r of rows) {
      const d = r.def;
      const leadsAll = DATA.leads.filter((l) => l.campaignId === d.id);

      // 1) Attribution inflation: high CC share + big conversion gap
      if (r.ccShare > 0.25) {
        const ccLeads = r.leads.filter((l) => l.source === LEAD_SOURCES.CALLCENTRE);
        const digLeads = r.leads.filter((l) => l.source === LEAD_SOURCES.DIGITAL);
        const ccApply = ccLeads.length ? ccLeads.filter((l) => l.applicationSubmitted).length / ccLeads.length : 0;
        const digApply = digLeads.length ? digLeads.filter((l) => l.applicationSubmitted).length / digLeads.length : 0;
        const digitalOnlyROI = r.cost > 0 ? (r.revenue - r.revenueCC - r.cost) / r.cost : 0;
        insights.push({
          id: "ins-attr-" + d.id, kind: "attribution", severity: r.ccShare > 0.4 ? "serious" : "warning",
          confidence: Math.min(0.97, 0.6 + r.ccShare),
          campaignId: d.id, entity: d.name,
          title: `${FMT.pct(r.ccShare, 0)} of “${d.name}” leads are call-centre allocated, not verified digital`,
          body: `${r.cc.toLocaleString()} of ${r.leads.length.toLocaleString()} leads were allocated by the call centre. Those leads submit applications at ${FMT.pct(ccApply)} vs ${FMT.pct(digApply)} for verified digital leads. Blended ROI reads ${FMT.roi(r.roi)}, but the digital-only ROI is ${FMT.roi(digitalOnlyROI)} — reported digital performance is inflated.`,
          impact: `Re-basing ROI on verified digital leads moves this campaign from ${FMT.roi(r.roi)} to ${FMT.roi(digitalOnlyROI)}.`,
          action: "Open the Attribution Investigator and agree an attribution weighting with the call-centre team.",
          view: "attribution",
        });
      }

      // 2) Creative fatigue on a live campaign: compare last 14d click-through vs prior 14d
      const recent = leadsAll.filter((l) => l.day >= SIM_DAYS - 14);
      const prior = leadsAll.filter((l) => l.day >= SIM_DAYS - 28 && l.day < SIM_DAYS - 14);
      const ctr = (ls) => { const o = ls.filter((l) => l.openedAt).length; return o ? ls.filter((l) => l.clickedAt).length / o : 0; };
      const openRate = (ls) => { const dd = ls.filter((l) => l.delivered).length; return dd ? ls.filter((l) => l.openedAt).length / dd : 0; };
      if (prior.length > 100 && openRate(prior) > 0 && openRate(recent) < openRate(prior) * 0.75) {
        const drop = 1 - openRate(recent) / openRate(prior);
        const lostApps = Math.round(prior.filter((l) => l.applicationSubmitted).length - recent.filter((l) => l.applicationSubmitted).length);
        insights.push({
          id: "ins-fatigue-" + d.id, kind: "fatigue", severity: "serious",
          confidence: Math.min(0.95, 0.55 + drop),
          campaignId: d.id, entity: d.name,
          title: `“${d.name}” is decaying while live — open rate down ${FMT.pct(drop, 0)} in 14 days`,
          body: `Open rate fell from ${FMT.pct(openRate(prior))} to ${FMT.pct(openRate(recent))} and click-through from ${FMT.pct(ctr(prior))} to ${FMT.pct(ctr(recent))} over the last two weeks, the classic creative-fatigue curve. The campaign is still spending ${FMT.currency(d.dailyBudget)}/day.`,
          impact: `~${lostApps} applications lost in the last 14 days vs the prior period. Refreshing creative typically recovers 60–80% of the decayed rate.`,
          action: "Rotate creative now; if no refresh is ready, cut spend 40% until it ships.",
          view: "explorer",
        });
      }

      // 3) Deliverability anomaly: delivered-rate drop in last 21 days (messaging channels)
      const msg = leadsAll.filter((l) => ["Email", "SMS", "WhatsApp"].includes(l.channel));
      const recentM = msg.filter((l) => l.day >= SIM_DAYS - 21);
      const priorM = msg.filter((l) => l.day < SIM_DAYS - 21);
      const dr = (ls) => (ls.length ? ls.filter((l) => l.delivered).length / ls.length : 0);
      if (priorM.length > 200 && recentM.length > 100 && dr(recentM) < dr(priorM) - 0.12) {
        insights.push({
          id: "ins-deliv-" + d.id, kind: "deliverability", severity: "critical",
          confidence: 0.93,
          campaignId: d.id, entity: d.name,
          title: `Deliverability collapse on “${d.name}” — ${FMT.pct(dr(recentM), 0)} delivered vs ${FMT.pct(dr(priorM), 0)} before`,
          body: `Delivered rate on messaging sends dropped from ${FMT.pct(dr(priorM))} to ${FMT.pct(dr(recentM))} in the last three weeks. This pattern usually means a sender-reputation or list-hygiene issue, not creative.`,
          impact: `${Math.round((dr(priorM) - dr(recentM)) * recentM.length)} leads never received the message in the recent period — upstream of every funnel stage.`,
          action: "Escalate to the ESP/aggregator; pause sends to unengaged addresses while reputation recovers.",
          view: "journey",
        });
      }

      // 4) Budget bleeder: spend high, ROI deeply negative
      if (r.cost > 300000 && r.roi < -0.3) {
        insights.push({
          id: "ins-bleed-" + d.id, kind: "bleeder", severity: "critical",
          confidence: 0.96,
          campaignId: d.id, entity: d.name,
          title: `“${d.name}” has burned ${FMT.currency(r.cost)} for ${r.funnel.issued} policies — ROI ${FMT.roi(r.roi)}`,
          body: `${FMT.currency(r.cost)} of spend produced ${r.funnel.issued} issued policies (${FMT.currency(r.revenue)} revenue). Cost per policy is ${FMT.currency(r.funnel.issued ? r.cost / r.funnel.issued : r.cost)} against an average premium of ${FMT.currency(r.funnel.issued ? r.revenue / r.funnel.issued : 0)}.`,
          impact: `Reallocating this budget at the portfolio's average ROI (${FMT.roi(avgROI)}) would add ≈ ${FMT.currency(r.cost * (1 + avgROI) - r.revenue)} revenue per 90 days.`,
          action: "Cut to a test budget and move the balance to capped high-ROI campaigns via the ROI Simulator.",
          view: "simulator",
        });
      }

      // 5) Scale opportunity: high ROI + flagged budget-capped
      if (d.budgetCapped && r.roi > avgROI * 1.3 && r.roi > 1) {
        insights.push({
          id: "ins-scale-" + d.id, kind: "scale", severity: "good",
          confidence: 0.88,
          campaignId: d.id, entity: d.name,
          title: `“${d.name}” is budget-capped at ${FMT.roi(r.roi)} ROI — scale it`,
          body: `Spend is pinned at ${FMT.currency(d.dailyBudget)}/day while ROI runs ${FMT.roi(r.roi)} vs a portfolio average of ${FMT.roi(avgROI)}. Volume is flat day over day — the budget, not the audience, is the constraint.`,
          impact: `A +50% budget test (≈ ${FMT.currency(d.dailyBudget * 0.5 * 30)}/month) at even 70% of current efficiency adds ≈ ${FMT.currency(r.revenue / 90 * 30 * 0.5 * 0.7)} revenue/month.`,
          action: "Approve a 2-week +50% budget test with daily ROI guardrails in the Simulator.",
          view: "simulator",
        });
      }

      // 6) Segment drop-off at application stage
      for (const seg of SEGMENTS) {
        const segLeads = leadsAll.filter((l) => l.segment === seg && l.clickedAt);
        const otherLeads = leadsAll.filter((l) => l.segment !== seg && l.clickedAt);
        if (segLeads.length < 150 || otherLeads.length < 150) continue;
        const aSeg = segLeads.filter((l) => l.applicationSubmitted).length / segLeads.length;
        const aOth = otherLeads.filter((l) => l.applicationSubmitted).length / otherLeads.length;
        if (aSeg < aOth * 0.55) {
          const lost = Math.round(segLeads.length * (aOth - aSeg));
          const avgPrem = d.premium[0];
          insights.push({
            id: "ins-drop-" + d.id + "-" + seg, kind: "dropoff", severity: "warning",
            confidence: 0.84,
            campaignId: d.id, entity: d.name, segment: seg,
            title: `${seg} abandon “${d.name}” at the application step — ${FMT.pct(aSeg, 0)} vs ${FMT.pct(aOth, 0)} for everyone else`,
            body: `After clicking, ${seg} submit applications at ${FMT.pct(aSeg)} against ${FMT.pct(aOth)} for other segments — a gap this size points at the application journey (form length, save-and-resume, mobile UX), not the marketing.`,
            impact: `Closing half the gap recovers ≈ ${lost / 2 | 0} applications ≈ ${FMT.currency((lost / 2) * (d.rates.issued) * avgPrem)} revenue per 90 days.`,
            action: "Open the Journey Explorer at the Application stage; brief the digital product team on the segment-specific abandonment.",
            view: "journey",
          });
        }
      }
    }

    const order = { critical: 0, serious: 1, warning: 2, good: 3 };
    insights.sort((a, b) => order[a.severity] - order[b.severity] || b.confidence - a.confidence);
    return insights;
  }

  // ---- spend reallocation / ROI simulator -------------------------------
  // Diminishing-returns response: leads scale with (newSpend/oldSpend)^0.85.
  // Revenue-per-lead held at campaign's observed rate.
  function simulate(allocations /* {campaignId: newDailyBudget} */) {
    const rows = campaignTable({ days: SIM_DAYS });
    let revenue = 0, cost = 0, leads = 0, policies = 0;
    const perCampaign = [];
    for (const r of rows) {
      const cur = r.def.dailyBudget;
      const next = allocations[r.def.id] ?? cur;
      const ratio = cur > 0 ? next / cur : 0;
      const scale = ratio === 0 ? 0 : Math.pow(ratio, 0.85);
      const projLeads = r.leads.length * scale;
      const projRevenue = r.revenue * scale;
      const projCost = r.cost * ratio;
      const projPolicies = r.funnel.issued * scale;
      revenue += projRevenue; cost += projCost; leads += projLeads; policies += projPolicies;
      perCampaign.push({
        def: r.def, curBudget: cur, newBudget: next,
        curROI: r.roi, projROI: projCost > 0 ? (projRevenue - projCost) / projCost : 0,
        projLeads, projRevenue, projCost, projPolicies,
        baseLeads: r.leads.length, baseRevenue: r.revenue, baseCost: r.cost, basePolicies: r.funnel.issued,
      });
    }
    return { revenue, cost, leads, policies, roi: cost > 0 ? (revenue - cost) / cost : 0, perCampaign };
  }

  // Greedy optimal allocation: move budget in small steps from lowest
  // marginal ROI to highest, holding total constant. Floor = 20% of
  // current budget (keep every campaign measurable).
  function optimise() {
    const rows = campaignTable({ days: SIM_DAYS });
    const alloc = {}; const floor = {}; const cap = {};
    let total = 0;
    for (const r of rows) {
      alloc[r.def.id] = r.def.dailyBudget;
      floor[r.def.id] = r.def.dailyBudget * 0.2;
      cap[r.def.id] = r.def.dailyBudget * 2.5;
      total += r.def.dailyBudget;
    }
    const revPerSpend = {}; // marginal revenue at allocation a: d/da [R0 * (a/b0)^.85] = R0*.85/b0*(a/b0)^-.15
    const marginal = (r, a) => {
      if (r.def.dailyBudget === 0 || r.cost === 0) return 0;
      const b0 = r.def.dailyBudget;
      return (r.revenue / r.cost) * 0.85 * Math.pow(a / b0, -0.15);
    };
    const step = total * 0.005;
    for (let iter = 0; iter < 400; iter++) {
      let lo = null, hi = null, loV = Infinity, hiV = -Infinity;
      for (const r of rows) {
        const a = alloc[r.def.id];
        const m = marginal(r, Math.max(a, 1));
        if (a - step >= floor[r.def.id] && m < loV) { loV = m; lo = r.def.id; }
        if (a + step <= cap[r.def.id] && m > hiV) { hiV = m; hi = r.def.id; }
      }
      if (!lo || !hi || lo === hi || hiV - loV < 0.02) break;
      alloc[lo] -= step; alloc[hi] += step;
    }
    for (const k of Object.keys(alloc)) alloc[k] = Math.round(alloc[k] / 10) * 10;
    return alloc;
  }

  return {
    defsById, areasById, agentsById, minDay,
    filterLeads, summary, groupSummary, dailySeries, intradaySeries, campaignTable,
    campaignSpend, detectInsights, simulate, optimise, funnelCounts,
  };
})();
