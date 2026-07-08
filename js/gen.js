// =====================================================================
// Campaign Pulse — seeded data generator
// Produces one record per contacted lead with a full event timeline:
//   sentAt, delivered, openedAt, clickedAt, appliedAt (application
//   submitted), issuedAt (policy issued), premium (annualised, ZAR).
// Deterministic (seeded PRNG) so the demo is reproducible.
// =====================================================================

function mulberry32(seed) {
  return function () {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DATA = (function generate() {
  const rand = mulberry32(20260707);
  const pick = (weights) => {
    // weights: {key: weight}
    let r = rand(), acc = 0;
    const entries = Object.entries(weights);
    for (const [k, w] of entries) { acc += w; if (r < acc) return k; }
    return entries[entries.length - 1][0];
  };
  const pickArr = (arr) => arr[Math.floor(rand() * arr.length)];
  const gauss = () => (rand() + rand() + rand() + rand() - 2) / 2; // approx normal, ~[-1,1]

  const dates = [];
  for (let i = 0; i < SIM_DAYS; i++) {
    const d = new Date(SIM_END);
    d.setDate(d.getDate() - (SIM_DAYS - 1 - i));
    dates.push(d);
  }
  const pad2 = (n) => String(n).padStart(2, "0");
  const dayISO = dates.map((d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`);

  const leads = [];
  // Per-campaign per-day spend rows (spend happens whether or not leads convert)
  const spendRows = [];
  let leadSeq = 1;

  const regionWeights = { Gauteng: 0.34, "Western Cape": 0.22, "KwaZulu-Natal": 0.2, "Eastern Cape": 0.14, "Free State": 0.1 };

  for (const def of CAMPAIGN_DEFS) {
    for (let day = 0; day < SIM_DAYS; day++) {
      const date = dates[day];
      const isToday = day === SIM_DAYS - 1;
      // Today is pre-populated from 08:00 up to the current wall-clock time;
      // js/live.js then streams onward (leads AND spend) in real time.
      const dayFraction = isToday ? (LIVE_NOW_HOURS - BUSINESS_START_HOUR) / 12 : 1;
      const weekend = date.getDay() === 0 || date.getDay() === 6;
      const seasonal = 1 + 0.08 * Math.sin((day / SIM_DAYS) * Math.PI * 2);
      const volume = Math.max(isToday ? 1 : 2, Math.round(def.leadsPerDay * dayFraction * seasonal * (weekend ? 0.72 : 1) * (1 + gauss() * 0.12)));
      const spend = +(def.dailyBudget * dayFraction * (1 + gauss() * 0.04)).toFixed(2);
      spendRows.push({ campaignId: def.id, day, date: dayISO[day], spend });

      // Story modifiers active this day
      let openMult = 1, clickMult = 1;
      if (def.fatigue && day >= def.fatigue.fromDay) {
        const t = (day - def.fatigue.fromDay) / (SIM_DAYS - 1 - def.fatigue.fromDay);
        const decay = 1 - (1 - def.fatigue.decayTo) * t;
        openMult *= decay; clickMult *= decay;
      }
      let deliveredRate = def.rates.delivered;
      if (def.deliverabilityDrop && day >= def.deliverabilityDrop.fromDay) {
        deliveredRate = def.deliverabilityDrop.deliveredRate;
      }

      for (let n = 0; n < volume; n++) {
        const channel = pick(def.channels);
        const segment = pick(def.segments);
        const region = pick(regionWeights);
        const isCC = rand() < def.ccShare;
        const source = isCC ? LEAD_SOURCES.CALLCENTRE : LEAD_SOURCES.DIGITAL;
        const agentId = isCC ? pickArr(AGENTS).id : null;

        // sent time: business-hours weighted. Today spans 08:00 → now (real clock);
        // other days span the full 08:00–19:59 window.
        const tMin = isToday
          ? Math.floor((BUSINESS_START_HOUR + rand() * (LIVE_NOW_HOURS - BUSINESS_START_HOUR)) * 60)
          : Math.floor((8 + rand() * 12) * 60);
        const sentAt = new Date(date); sentAt.setHours(Math.floor(tMin / 60), tMin % 60, Math.floor(rand() * 60));

        const delivered = rand() < (channel === "Display" || channel === "Paid Social" || channel === "Search" ? 0.995 : deliveredRate);

        let openedAt = null, clickedAt = null, appliedAt = null, issuedAt = null;
        let premium = 0;

        // conversion rates: CC-allocated leads may convert differently
        const applyRate = (isCC && def.ccRates ? def.ccRates.applied : def.rates.applied);
        const issueRate = (isCC && def.ccRates ? def.ccRates.issued : def.rates.issued);

        // "now" cutoff for today: events whose scheduled time hasn't arrived yet
        // are left null (they'll fire via the live stream), so today reads as a
        // true as-of-now snapshot. Today uses compressed same-day timing.
        const nowToday = new Date(date); nowToday.setHours(Math.floor(LIVE_NOW_HOURS), Math.round((LIVE_NOW_HOURS % 1) * 60), 0, 0);
        const passed = (t) => !isToday || t <= nowToday.getTime();
        const M = 60000;

        if (delivered && rand() < def.rates.opened * openMult) {
          const tOpen = sentAt.getTime() + (isToday ? 3 + rand() * 120 : 5 + rand() * 600) * M;
          if (passed(tOpen)) {
            openedAt = new Date(tOpen);
            if (rand() < def.rates.clicked * clickMult) {
              const tClick = tOpen + (isToday ? 1 + rand() * 25 : 1 + rand() * 40) * M;
              if (passed(tClick)) {
                clickedAt = new Date(tClick);
                let a = applyRate;
                if (def.segmentDropoff && segment === def.segmentDropoff.segment) a *= def.segmentDropoff.factor;
                if (rand() < a) {
                  const tApply = tClick + (isToday ? 10 + rand() * 180 : 10 + rand() * 2880) * M;
                  if (passed(tApply)) {
                    appliedAt = new Date(tApply);
                    if (rand() < issueRate) {
                      const tIssue = tApply + (isToday ? (20 + rand() * 160) * M : (1 + rand() * 6) * 86400000);
                      if (passed(tIssue)) {
                        issuedAt = new Date(tIssue);
                        premium = Math.max(600, Math.round(def.premium[0] + gauss() * def.premium[1]));
                      }
                    }
                  }
                }
              }
            }
          }
        }

        leads.push({
          id: "L" + String(leadSeq++).padStart(6, "0"),
          campaignId: def.id, day, date: dayISO[day],
          channel, segment, region, product: def.product,
          area: def.area, team: def.team, type: def.type,
          source, agentId,
          sentAt: sentAt.toISOString(),
          delivered,
          openedAt: openedAt ? openedAt.toISOString() : null,
          clickedAt: clickedAt ? clickedAt.toISOString() : null,
          applicationSubmitted: !!appliedAt,
          appliedAt: appliedAt ? appliedAt.toISOString() : null,
          policyIssued: !!issuedAt,
          issuedAt: issuedAt ? issuedAt.toISOString() : null,
          premium,
        });
      }
    }
  }

  return { leads, spendRows, dayISO, dates };
})();
