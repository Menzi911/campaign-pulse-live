// =====================================================================
// Campaign Pulse — app shell: routing, global filter bar, personalisation
// (saved views, decision history, filter prefs — all localStorage).
// =====================================================================

const App = (() => {
  const LS = { prefs: "cp_prefs", views: "cp_views", decisions: "cp_decisions" };
  const read = (k, fb) => { try { return JSON.parse(localStorage.getItem(k)) || fb; } catch { return fb; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

  const defaultFilters = { days: 30, type: "", area: "", team: "", channel: "", segment: "", source: "" };
  const saved = read(LS.prefs, {});

  const state = {
    view: "home",
    params: {},
    filters: { ...defaultFilters, ...(saved.filters || {}) },
    ccWeight: saved.ccWeight != null ? saved.ccWeight : 1,
  };

  const VIEWS = [
    { id: "home", name: "Home", icon: "⌂", render: (r, p) => Views.home(r, p) },
    { id: "explorer", name: "Campaign Explorer", icon: "◫", render: (r, p) => Views.explorer(r, p) },
    { id: "simulator", name: "ROI Simulator", icon: "⇄", render: (r, p) => Views.simulator(r, p) },
    { id: "attribution", name: "Attribution", icon: "⚖", render: (r, p) => Views.attribution(r, p) },
    { id: "journey", name: "Customer Journeys", icon: "⤳", render: (r, p) => Views.journey(r, p) },
    { id: "insights", name: "AI Insights", icon: "✦", render: (r, p) => Views.insights(r, p) },
    { id: "accountability", name: "Accountability", icon: "☷", render: (r, p) => Views.accountability(r, p) },
    { id: "gear", name: "GEAR Loop", icon: "⟳", render: (r, p) => Views.gear(r, p) },
    { id: "decisions", name: "Decision History", icon: "✎", render: (r) => Views.decisionsView(r) },
  ];

  // insights over the full window; re-detected periodically as live data lands
  let insights = Engine.detectInsights();
  function refreshInsights() {
    insights = Engine.detectInsights();
    App.insights = insights;
    renderNav();
  }

  // ---- live agents: Lwazi authors the feed, Ayanda analyses it ----------
  let liveInsights = [];  // Ayanda's insights, most recent first
  let aiStatus = { stream: { state: "off", name: "Lwazi" }, analyst: { state: "off", name: "Ayanda" } };
  function insightsAll() { return [...liveInsights, ...insights]; }
  function aiRecentTitles() { return [...liveInsights.map((i) => i.title), ...insights.slice(0, 6).map((i) => i.title)]; }
  function addLiveInsights(list, agentName) {
    let added = 0;
    for (const ins of list) {
      if (liveInsights.some((x) => x.title === ins.title)) continue; // de-dupe repeats
      const def = ins.campaign && CAMPAIGN_DEFS.find((d) => d.name === ins.campaign);
      liveInsights.unshift({
        id: "ai" + Date.now() + "-" + added,
        source: "ai", agent: agentName || "Ayanda", ts: Date.now(),
        kind: ins.kind || "other", severity: ins.severity || "warning",
        confidence: typeof ins.confidence === "number" ? ins.confidence : 0.8,
        entity: ins.campaign || "Portfolio",
        campaignId: def ? def.id : null,
        title: ins.title, body: ins.body,
        impact: ins.recommendation || "",
        action: ins.recommendation || "",
        view: def ? "explorer" : "insights",
      });
      added++;
    }
    if (added) {
      liveInsights = liveInsights.slice(0, 12);
      App.insights = insights; // keep exposed ref current
      renderNav();
      if (["home", "insights"].includes(state.view)) render();
      toast(`✦ ${added} new insight${added > 1 ? "s" : ""} from ${agentName || "Ayanda"}`);
    }
  }
  const AI_DOT = { connecting: "#eda100", thinking: "#2a78d6", live: "#1baf7a", error: "#d03b3b", off: "#898781" };
  function setAiStatus(role, s) {
    if (aiStatus[role]) aiStatus[role] = { ...aiStatus[role], ...s };
    const pill = document.getElementById("ai-pill"); if (pill) paintAiPill(pill);
    const banner = document.getElementById("ai-banner"); if (banner) paintAiBanner(banner);
  }
  function getAiStatus() { return aiStatus; }
  function aiAnyOn() { return aiStatus.stream.state !== "off" || aiStatus.analyst.state !== "off"; }
  function aiAgentRow(a, phrase) {
    if (a.state === "off") return null;
    const label = a.state === "live"
      ? a.name + " · live" + (a.at ? " · " + new Date(a.at).toTimeString().slice(0, 5) : "")
      : a.state === "error" ? a.name + " offline"
      : a.state === "connecting" ? a.name + " connecting…"
      : phrase;
    return h("span", { class: "ai-agent" },
      h("span", { class: "ai-dot" + (["connecting", "thinking"].includes(a.state) ? " pulsing" : ""), style: "background:" + (AI_DOT[a.state] || AI_DOT.off) }),
      h("span", { text: label }));
  }
  function paintAiPill(el) {
    el.style.display = aiAnyOn() ? "flex" : "none";
    el.replaceChildren(
      h("span", { class: "ai-pill-title", text: "Live agents" }),
      aiAgentRow(aiStatus.stream, aiStatus.stream.name + " …"),
      aiAgentRow(aiStatus.analyst, aiStatus.analyst.name + " …"));
  }
  function paintAiBanner(el) {
    el.replaceChildren(
      aiAgentRow(aiStatus.stream, aiStatus.stream.name + " is authoring the live feed…"),
      aiAgentRow(aiStatus.analyst, aiStatus.analyst.name + " is reading the stream…"));
  }

  // interaction tracking — the live auto-refresh pauses while you work
  let lastInteraction = 0;
  for (const evt of ["pointerdown", "keydown", "wheel"]) {
    document.addEventListener(evt, () => { lastInteraction = Date.now(); }, { passive: true });
  }
  function idleMs() { return Date.now() - lastInteraction; }

  // ---- personalisation --------------------------------------------------
  function savePrefs() { write(LS.prefs, { filters: state.filters, ccWeight: state.ccWeight }); }
  function decisions() { return read(LS.decisions, []); }
  function logDecision(d) {
    const all = decisions();
    all.unshift({ id: "d" + Date.now(), ts: Date.now(), ...d });
    write(LS.decisions, all);
    renderNavBadges();
  }
  function clearDecisions() { write(LS.decisions, []); }
  function decisionFor(insightId) { return decisions().find((d) => d.insightId === insightId); }
  function savedViews() { return read(LS.views, []); }

  function saveCurrentView() {
    const name = prompt("Name this view (filters + screen):", "");
    if (!name) return;
    const all = savedViews();
    all.unshift({ id: "v" + Date.now(), name, view: state.view, params: state.params, filters: { ...state.filters }, ccWeight: state.ccWeight });
    write(LS.views, all.slice(0, 12));
    renderSavedViews();
    toast(`View “${name}” saved`);
  }
  function deleteView(id) { write(LS.views, savedViews().filter((v) => v.id !== id)); renderSavedViews(); }

  // ---- toast ---------------------------------------------------------------
  let toastTimer = null;
  function toast(msg) {
    document.querySelectorAll(".toast").forEach((t) => t.remove());
    const t = h("div", { class: "toast", text: msg });
    document.body.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), 3500);
  }

  // ---- navigation ------------------------------------------------------------
  function go(view, params = {}) {
    state.view = view; state.params = params;
    render();
    window.scrollTo({ top: 0 });
  }

  // ---- filter bar ---------------------------------------------------------------
  function filterBar() {
    const f = state.filters;
    const bar = h("div", { class: "filterbar" });
    const sel = (label, key, options, current) => {
      const s = h("select", { "aria-label": label },
        h("option", { value: "", text: "All" }),
        ...options.map((o) => h("option", { value: o.v, text: o.t, ...(String(current) === String(o.v) ? { selected: "selected" } : {}) })));
      s.addEventListener("change", () => { f[key] = key === "days" ? +s.value : s.value; if (key === "area") f.team = ""; savePrefs(); render(); });
      return h("div", { class: "fgroup" }, h("label", { text: label }), s);
    };
    // time (no "All": always a window)
    const timeSel = h("select", { "aria-label": "Time period" },
      ...[[1, "Today (live)"], [7, "Last 7 days"], [14, "Last 14 days"], [30, "Last 30 days"], [90, "Last 90 days"]].map(([v, t]) =>
        h("option", { value: v, text: t, ...(f.days === v ? { selected: "selected" } : {}) })));
    timeSel.addEventListener("change", () => { f.days = +timeSel.value; savePrefs(); render(); });
    bar.appendChild(h("div", { class: "fgroup" }, h("label", { text: "Time period" }), timeSel));

    bar.appendChild(sel("Campaign type", "type", CAMPAIGN_TYPES.map((t) => ({ v: t, t })), f.type));
    bar.appendChild(sel("Business area", "area", BUSINESS_AREAS.map((a) => ({ v: a.id, t: a.name })), f.area));
    const teams = f.area ? Engine.areasById[f.area].teams : BUSINESS_AREAS.flatMap((a) => a.teams);
    bar.appendChild(sel("Marketing team", "team", teams.map((t) => ({ v: t, t })), f.team));
    bar.appendChild(sel("Channel", "channel", CHANNELS.map((c) => ({ v: c, t: c })), f.channel));
    bar.appendChild(sel("Customer segment", "segment", SEGMENTS.map((s) => ({ v: s, t: s })), f.segment));
    bar.appendChild(sel("Lead source", "source", Object.values(LEAD_SOURCES).map((s) => ({ v: s, t: s })), f.source));

    const active = Object.entries(f).filter(([k, v]) => k !== "days" && v).length;
    bar.appendChild(h("div", { class: "fb-actions" },
      active ? h("button", { class: "chip-btn", text: "Clear (" + active + ")", onclick: () => { state.filters = { ...defaultFilters, days: f.days }; savePrefs(); render(); } }) : null,
      h("button", { class: "chip-btn primary", text: "☆ Save view", onclick: saveCurrentView })));
    return bar;
  }

  // ---- sidebar -----------------------------------------------------------------
  function renderNav() {
    const nav = document.getElementById("nav");
    nav.replaceChildren();
    for (const v of VIEWS) {
      const openAlerts = v.id === "insights" ? insightsAll().filter((i) => i.severity !== "good" && !decisionFor(i.id)).length : 0;
      const b = h("button", { class: state.view === v.id ? "active" : "", onclick: () => go(v.id) },
        h("span", { class: "icon", text: v.icon }), v.name + (openAlerts ? ` (${openAlerts})` : ""));
      b.dataset.view = v.id;
      nav.appendChild(b);
    }
    nav.appendChild(h("div", { class: "nav-sect", text: "Saved views" }));
    const svHost = h("div", { id: "saved-views" });
    nav.appendChild(svHost);
    renderSavedViews();
    let pill = document.getElementById("ai-pill");
    if (!pill) { pill = h("div", { id: "ai-pill", class: "ai-pill" }); nav.appendChild(pill); }
    else nav.appendChild(pill);
    paintAiPill(pill);
  }

  function renderSavedViews() {
    const host = document.getElementById("saved-views");
    if (!host) return;
    host.replaceChildren();
    const views = savedViews();
    if (!views.length) { host.appendChild(h("div", { style: "padding:4px 12px; font-size:11px; color:#7d9cb8", text: "None yet — use ☆ Save view" })); return; }
    for (const v of views) {
      host.appendChild(h("button", { onclick: () => { state.filters = { ...v.filters }; state.ccWeight = v.ccWeight; savePrefs(); go(v.view, v.params || {}); } },
        h("span", { class: "icon", text: "☆" }), v.name,
        h("span", { style: "margin-left:auto; opacity:.6", text: "✕", onclick: (e) => { e.stopPropagation(); deleteView(v.id); } })));
    }
  }
  function renderNavBadges() { renderNav(); }

  // ---- root render ------------------------------------------------------------------
  function render() {
    Charts.hideTip();
    renderNav();
    const root = document.getElementById("view-root");
    root.replaceChildren();
    const v = VIEWS.find((x) => x.id === state.view) || VIEWS[0];
    if (v.id !== "gear" && v.id !== "decisions") root.appendChild(filterBar());
    const host = h("div");
    root.appendChild(host);
    v.render(host, state.params);
  }

  return {
    state, insights, go, render, toast, idleMs, refreshInsights,
    savePrefs, logDecision, decisions, decisionFor, clearDecisions,
    insightsAll, addLiveInsights, aiRecentTitles, setAiStatus, getAiStatus, paintAiBanner,
  };
})();

document.addEventListener("DOMContentLoaded", () => App.render());
