// =====================================================================
// Campaign Pulse — natural-language question engine
// Intent-matching over the question text; every answer returns an
// interactive visual (rendered by views.js), never a static sentence.
// =====================================================================

const NLQ = (() => {
  // Extract a time window from the question ("this month", "last week"…)
  function parseDays(q) {
    if (/last\s*7|this week|past week|last week/.test(q)) return 7;
    if (/last\s*14|two weeks|fortnight/.test(q)) return 14;
    if (/this month|last\s*30|past month|last month/.test(q)) return 30;
    if (/quarter|last\s*90|3 months|three months/.test(q)) return 90;
    return null;
  }

  function parseEntities(q) {
    const out = {};
    for (const c of CAMPAIGN_DEFS) if (q.includes(c.name.toLowerCase())) out.campaignId = c.id;
    for (const s of SEGMENTS) if (q.includes(s.toLowerCase())) out.segment = s;
    for (const ch of CHANNELS) if (q.includes(ch.toLowerCase())) out.channel = ch;
    for (const a of BUSINESS_AREAS) if (q.includes(a.name.toLowerCase())) out.area = a.id;
    for (const p of PRODUCTS) if (q.includes(p.toLowerCase())) out.product = p;
    return out;
  }

  // Returns {intent, days, entities, title} or null
  function parse(question) {
    const q = question.toLowerCase().trim();
    if (!q) return null;
    const days = parseDays(q);
    const entities = parseEntities(q);
    const has = (...words) => words.every((w) => q.includes(w));
    const any = (...words) => words.some((w) => q.includes(w));

    if (any("roi", "return") && any("highest", "best", "top", "most")) return { intent: "topROI", days: days || 30, entities };
    if (any("roi", "return") && any("lowest", "worst", "losing", "underperform")) return { intent: "worstROI", days: days || 30, entities };
    if (any("lead", "leads") && any("business area", "area", "department") ) return { intent: "leadsByArea", days: days || 30, entities };
    if (any("digital", "call centre", "call-centre", "callcenter", "call center", "attribution", "allocated")) return { intent: "attribution", days: days || 90, entities };
    if (any("drop", "dropping", "abandon", "funnel", "drop-off", "dropoff", "journey")) return { intent: "dropoff", days: days || 90, entities };
    if (any("optimise", "optimize", "reallocate", "spend", "budget") ) return { intent: "optimise", days: days || 90, entities };
    if (any("segment") && any("value", "revenue", "best", "most")) return { intent: "segmentValue", days: days || 90, entities };
    if (any("channel") && any("best", "most", "value", "revenue", "leads")) return { intent: "channelValue", days: days || 90, entities };
    if (any("alert", "wrong", "problem", "anomal", "broken", "attention", "risk")) return { intent: "alerts", days: 90, entities };
    if (any("lead", "leads") && any("how many", "total", "count")) return { intent: "leadCount", days: days || 30, entities };
    if (any("team") && any("best", "top", "most", "performing", "roi")) return { intent: "teamROI", days: days || 90, entities };
    if (any("revenue", "sales", "premium") ) return { intent: "revenueTrend", days: days || 30, entities };
    if (any("campaign") && any("compare", "versus", " vs ")) return { intent: "topROI", days: days || 30, entities };
    return { intent: "unknown", days: days || 30, entities, raw: question };
  }

  const SUGGESTIONS = [
    "Which campaign has the highest ROI this month?",
    "Which business area is generating the most leads?",
    "How many leads are actually digital versus call-centre attributed?",
    "Which segment is dropping off in the funnel?",
    "Which team should optimise spend?",
    "What needs my attention right now?",
  ];

  return { parse, SUGGESTIONS };
})();
