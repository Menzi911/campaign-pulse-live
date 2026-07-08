// =====================================================================
// Campaign Pulse — configuration
// =====================================================================
// >>> SWAP POINT: replace PRODUCTS and SEGMENTS with the real names you
// >>> were given. Everything downstream (data generation, filters,
// >>> charts, insights) regenerates automatically from these lists.
// =====================================================================

const PRODUCTS = [
  "funeral",
  "retirement_annuity",
  "life",
  "savings",
];

const SEGMENTS = [
  "Young_Earners",
  "Family_Providers",
  "existing_policyholder",
  "affluent_professionals",
  "mass_market_funeral",
  "pre_retirees",
];

// ---------------------------------------------------------------------

const REGIONS = ["Gauteng", "Western Cape", "KwaZulu-Natal", "Eastern Cape", "Free State"];

const CHANNELS = ["Email", "SMS", "WhatsApp", "Paid Social", "Search", "Display"];

const CAMPAIGN_TYPES = ["Acquisition", "Cross-sell", "Retention", "Awareness"];

const LEAD_SOURCES = { DIGITAL: "Verified Digital", CALLCENTRE: "Call-Centre Allocated" };

// Funnel stages, in order.
const FUNNEL_STAGES = [
  { key: "sent",      label: "Sent" },
  { key: "delivered", label: "Delivered" },
  { key: "opened",    label: "Opened" },
  { key: "clicked",   label: "Clicked" },
  { key: "applied",   label: "Application Submitted" },
  { key: "issued",    label: "Policy Issued" },
];

// Business areas -> marketing teams
const BUSINESS_AREAS = [
  { id: "retail-mass",     name: "Retail Mass",     teams: ["Mass Digital Team", "Mass Engagement Team"] },
  { id: "retail-affluent", name: "Retail Affluent", teams: ["Affluent Growth Team", "Affluent Retention Team"] },
  { id: "investments",     name: "Investments",     teams: ["Investments Digital Team"] },
];

// Call-centre agents (used by the attribution investigator + accountability drill)
const AGENTS = [
  { id: "A101", name: "Thandi M." }, { id: "A102", name: "Pieter V." },
  { id: "A103", name: "Naledi K." }, { id: "A104", name: "Sipho D." },
  { id: "A105", name: "Anika P." },  { id: "A106", name: "Johan S." },
  { id: "A107", name: "Lerato B." }, { id: "A108", name: "Kagiso N." },
];

// =====================================================================
// Campaign definitions. Rates are per-lead probabilities at each funnel
// step, applied conditionally on the previous step. "story" fields plant
// the situations the AI Insight Engine is meant to surface.
// =====================================================================
const CAMPAIGN_DEFS = [
  {
    id: "c1", name: "Funeral Cover Digital Drive",
    area: "retail-mass", team: "Mass Digital Team",
    product: "funeral", type: "Acquisition",
    channels: { SMS: 0.35, WhatsApp: 0.3, "Paid Social": 0.35 },
    segments: { mass_market_funeral: 0.55, Family_Providers: 0.25, Young_Earners: 0.2 },
    dailyBudget: 9200, leadsPerDay: 58,
    rates: { delivered: 0.95, opened: 0.5, clicked: 0.34, applied: 0.3, issued: 0.62 },
    premium: [5200, 1600],
    // STORY: heavy call-centre allocation inflating "digital" numbers.
    // CC-allocated leads convert like outbound calls, not like digital.
    ccShare: 0.44,
    ccRates: { applied: 0.16, issued: 0.4 },
  },
  {
    id: "c2", name: "Life Cover Winter Push",
    area: "retail-affluent", team: "Affluent Growth Team",
    product: "life", type: "Acquisition",
    channels: { Email: 0.45, Search: 0.3, "Paid Social": 0.25 },
    segments: { Family_Providers: 0.4, affluent_professionals: 0.35, Young_Earners: 0.25 },
    dailyBudget: 6800, leadsPerDay: 34,
    rates: { delivered: 0.97, opened: 0.56, clicked: 0.4, applied: 0.34, issued: 0.66 },
    premium: [14500, 4200],
    ccShare: 0.08,
    // STORY: budget-capped winner — scale opportunity.
    budgetCapped: true,
  },
  {
    id: "c3", name: "Retirement Annuity Booster",
    area: "investments", team: "Investments Digital Team",
    product: "retirement_annuity", type: "Cross-sell",
    channels: { Email: 0.6, Search: 0.4 },
    segments: { pre_retirees: 0.5, existing_policyholder: 0.3, Family_Providers: 0.2 },
    dailyBudget: 5400, leadsPerDay: 26,
    rates: { delivered: 0.96, opened: 0.52, clicked: 0.36, applied: 0.3, issued: 0.6 },
    premium: [21000, 6000],
    ccShare: 0.1,
    // STORY: email deliverability collapses from day 68.
    deliverabilityDrop: { fromDay: 68, deliveredRate: 0.58 },
  },
  {
    id: "c4", name: "Tax-Free Savings Sprint",
    area: "investments", team: "Investments Digital Team",
    product: "savings", type: "Acquisition",
    channels: { "Paid Social": 0.5, Email: 0.3, Search: 0.2 },
    segments: { Young_Earners: 0.55, mass_market_funeral: 0.2, Family_Providers: 0.25 },
    dailyBudget: 4300, leadsPerDay: 40,
    rates: { delivered: 0.96, opened: 0.5, clicked: 0.36, applied: 0.3, issued: 0.55 },
    premium: [7800, 2400],
    ccShare: 0.12,
    // STORY: Young Professionals abandon at the application step
    // (long form, no save-and-resume on mobile).
    segmentDropoff: { segment: "Young_Earners", stage: "applied", factor: 0.38 },
  },
  {
    id: "c5", name: "Income Protection Always-On",
    area: "retail-affluent", team: "Affluent Growth Team",
    product: "life", type: "Acquisition",
    channels: { "Paid Social": 0.55, Email: 0.45 },
    segments: { affluent_professionals: 0.4, Young_Earners: 0.3, Family_Providers: 0.3 },
    dailyBudget: 7600, leadsPerDay: 44,
    rates: { delivered: 0.96, opened: 0.55, clicked: 0.38, applied: 0.3, issued: 0.58 },
    premium: [11800, 3400],
    ccShare: 0.14,
    // STORY: live campaign with creative fatigue — open/click decays
    // over the window, still running today.
    fatigue: { fromDay: 40, decayTo: 0.45 },
  },
  {
    id: "c6", name: "Education Saver Awareness",
    area: "retail-mass", team: "Mass Engagement Team",
    product: "savings", type: "Awareness",
    channels: { Display: 0.7, "Paid Social": 0.3 },
    segments: { Family_Providers: 0.5, mass_market_funeral: 0.3, Young_Earners: 0.2 },
    dailyBudget: 6100, leadsPerDay: 30,
    // STORY: budget bleeder — big display spend, almost no policies.
    rates: { delivered: 0.99, opened: 0.3, clicked: 0.12, applied: 0.1, issued: 0.35 },
    premium: [6200, 1800],
    ccShare: 0.05,
  },
  {
    id: "c7", name: "Funeral Cover WhatsApp Reactivation",
    area: "retail-mass", team: "Mass Engagement Team",
    product: "funeral", type: "Retention",
    channels: { WhatsApp: 0.7, SMS: 0.3 },
    segments: { existing_policyholder: 0.6, mass_market_funeral: 0.4 },
    dailyBudget: 2100, leadsPerDay: 22,
    rates: { delivered: 0.97, opened: 0.62, clicked: 0.42, applied: 0.36, issued: 0.68 },
    premium: [4300, 1300],
    ccShare: 0.06,
    // STORY: small spend, excellent ROI — second scale opportunity.
    budgetCapped: true,
  },
  {
    id: "c8", name: "Life Cover Search Defence",
    area: "retail-affluent", team: "Affluent Retention Team",
    product: "life", type: "Retention",
    channels: { Search: 0.8, Email: 0.2 },
    segments: { existing_policyholder: 0.45, pre_retirees: 0.3, affluent_professionals: 0.25 },
    dailyBudget: 3900, leadsPerDay: 18,
    rates: { delivered: 0.97, opened: 0.54, clicked: 0.4, applied: 0.32, issued: 0.64 },
    premium: [13200, 3800],
    ccShare: 0.18,
  },
  {
    id: "c9", name: "Pre-Retiree Annuity Webinars",
    area: "investments", team: "Investments Digital Team",
    product: "retirement_annuity", type: "Cross-sell",
    channels: { Email: 0.75, "Paid Social": 0.25 },
    segments: { pre_retirees: 0.7, existing_policyholder: 0.3 },
    dailyBudget: 3200, leadsPerDay: 15,
    rates: { delivered: 0.97, opened: 0.58, clicked: 0.4, applied: 0.34, issued: 0.62 },
    premium: [24500, 7000],
    ccShare: 0.09,
  },
  {
    id: "c10", name: "Mass Market SMS Winback",
    area: "retail-mass", team: "Mass Engagement Team",
    product: "funeral", type: "Retention",
    channels: { SMS: 1.0 },
    segments: { mass_market_funeral: 0.6, existing_policyholder: 0.4 },
    dailyBudget: 2600, leadsPerDay: 36,
    rates: { delivered: 0.93, opened: 0.4, clicked: 0.24, applied: 0.22, issued: 0.55 },
    premium: [3900, 1100],
    ccShare: 0.3,
    ccRates: { applied: 0.14, issued: 0.42 },
  },
];

// Simulation window: 90 days ending on the real "today" (from the browser
// clock, so the demo is always current). The final day is pre-populated from
// 08:00 up to the current wall-clock time, and js/live.js streams onward from
// there in real time.
const SIM_DAYS = 90;
const SIM_END = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; })();
const BUSINESS_START_HOUR = 8;
const LIVE_END_HOUR = 20;    // sends taper after this; late funnel events keep firing
// How far into today's business day we are, right now. Anchored to the real
// clock, but floored to mid-afternoon so the board always opens with a
// believable half-day+ of "today" already populated (and still has room to
// grow live toward close of business).
const LIVE_DEMO_FLOOR_HOUR = 14.5;
const LIVE_NOW_HOURS = (() => {
  const now = new Date();
  const h = now.getHours() + now.getMinutes() / 60;
  return Math.min(LIVE_END_HOUR, Math.max(LIVE_DEMO_FLOOR_HOUR, h));
})();

// =====================================================================
// Live AI analyst backend (optional). When set, js/ailive.js feeds the
// live intraday stream to a real Claude agent and streams genuine insights
// into the AI Insights panel. Leave empty for pure-simulation mode (the
// public GitHub Pages demo runs standalone this way).
//   • Deploy campaign-pulse/live-server (see render.yaml) and paste its URL
//     here, e.g. "https://campaign-pulse-live.onrender.com".
//   • For local testing without editing this file:
//     localStorage.setItem('cp_live_url','http://localhost:3021')
// =====================================================================
const LIVE_BACKEND_URL = "";
const AI_TICK_SECONDS = 45;  // how often the analyst agent (Ayanda) re-reads the stream
const GEN_TICK_SECONDS = 30; // how often the generator agent (Lwazi) authors a new batch

const FMT = {
  currency(v) {
    const abs = Math.abs(v);
    if (abs >= 1e6) return "R" + (v / 1e6).toFixed(2) + "m";
    if (abs >= 1e3) return "R" + (v / 1e3).toFixed(1) + "k";
    return "R" + Math.round(v).toLocaleString("en-ZA");
  },
  currencyFull(v) { return "R" + Math.round(v).toLocaleString("en-ZA"); },
  num(v) {
    const abs = Math.abs(v);
    if (abs >= 1e6) return (v / 1e6).toFixed(2) + "m";
    if (abs >= 1e3) return (v / 1e3).toFixed(1) + "k";
    return Math.round(v).toLocaleString("en-ZA");
  },
  pct(v, dp = 1) { return (v * 100).toFixed(dp) + "%"; },
  roi(v) { return (v >= 0 ? "+" : "") + (v * 100).toFixed(0) + "%"; },
  roiX(v) { return v.toFixed(1) + "×"; },
};
