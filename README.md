# Campaign Pulse

Interactive marketing investment intelligence app — *from campaign activity to
real-time marketing decisions*. Built for the Sanlam Marketing & CX brief:
ROI per campaign/team/area, verified-digital vs call-centre-allocated lead
attribution, live underperformance detection, journey drop-off analysis, spend
simulation and a recorded decision loop.

## Run it

No build step, no dependencies. Serve the folder statically:

```powershell
& "C:\Users\User\.tools\node20\node.exe" server.js
# → http://localhost:3020
```

(Any static server works; opening index.html directly also works in most browsers.)

**If the dashboards ever show all zeros**, your browser cached a stale mix of the
JS files. `server.js` now sends `no-store` and the assets are version-tagged, so
this shouldn't recur — but to clear an already-cached bad copy once, **hard-refresh**
(Ctrl+Shift+R). Zeros = stale cache, never real data (the data is generated in the
browser on every load).

## Products & segments

The real taxonomy is in **`js/config.js`** (kept verbatim as provided):
products `funeral`, `retirement_annuity`, `life`, `savings`; segments
`Young_Earners`, `Family_Providers`, `existing_policyholder`,
`affluent_professsionals`, `mass_market_funeral`, `pre_retires`. To rename,
edit those two lists plus the `product:`/`segments:` references in
`CAMPAIGN_DEFS`; everything regenerates on reload.

## Live mode

The board is anchored to your **real wall clock**. On load, today is
pre-populated from 08:00 up to the current time (floored to mid-afternoon so
it's always a believable half-day+, even first thing in the morning), and the
stream continues live from there. Home always shows a **"Today so far — live"**
card whose cumulative funnel chart climbs through the day; pick **"Today (live)"**
in the time filter to scope every dashboard to today.

`js/live.js` runs a simulated intraday clock from "now":

- New leads arrive per campaign at realistic business-hours rates; each lead's
  downstream funnel events (delivered → opened → clicked → application →
  policy issued) fire later on the same clock (compressed same-day timing).
- Today's spend accrues minute by minute, so live ROI is honest.
- The **ticker bar** streams every event (click a chip to open that campaign),
  with today's running totals, a sim clock, pause/resume and 1×/3×/10× speed.
- Dashboards **auto-refresh every ~5s** on Home, Explorer, Attribution,
  Journeys and Accountability — paused while you're interacting (typing,
  clicking, adjusting sliders) and resumed after ~8s idle. Insights re-detect
  every 90s. Simulator/Insights/GEAR don't auto-refresh (decision surfaces).
- At day end the stream stops with a "replay day" control (reload).

## Simulated data

`js/gen.js` generates ~25k individual lead records over 90 days with a seeded
PRNG (reproducible). **Each lead carries the full event timeline**:

| Field | Meaning |
|---|---|
| `sentAt` | message send timestamp (business-hours weighted) |
| `delivered` | true/false |
| `openedAt` | timestamp or null |
| `clickedAt` | timestamp or null |
| `applicationSubmitted` / `appliedAt` | true/false + timestamp |
| `policyIssued` / `issuedAt` | true/false + timestamp |
| `premium` | annualised premium (ZAR) if issued |
| plus | campaign, channel, segment, region, product, team, business area, lead source (Verified Digital / Call-Centre Allocated), agent |

### Planted stories the AI Insight Engine discovers

1. **Funeral Cover Digital Drive** — 43% call-centre allocated leads inflating "digital" ROI (attribution hero story)
2. **Life Cover Winter Push** / **WhatsApp Reactivation** — budget-capped winners → scale opportunities
3. **Income Protection Always-On** — creative fatigue decaying *while live*
4. **Education Saver Awareness** — display budget bleeder (−98% ROI)
5. **Retirement Annuity Booster** — email deliverability collapse in the last 3 weeks
6. **Tax-Free Savings Sprint** — Young Professionals abandon at the application step

## Views

- **Home** — executive KPI cards, global filter bar, natural-language Q bar (answers are interactive visuals)
- **Campaign Explorer** — drill into any campaign, compare side-by-side, trends, channel/segment/attribution breakdowns
- **ROI Simulator** — drag budget sliders; diminishing-returns projections; one-click optimal reallocation (total budget held constant)
- **Attribution Investigator** — digital vs call-centre split, variance per campaign, per-agent allocation quality, live attribution-weighting slider (applies app-wide)
- **Customer Journeys** — clickable funnel with lost-revenue estimates and interventions; A/B morph slider across time/campaign/segment/channel
- **AI Insights** — anomaly detections with confidence scores; accept / reject / note with commentary; drill to underlying data + comparable historical events
- **Accountability** — Business Area → Team → Campaign → Channel → Segment → Agent drill table with alerts and recommendations
- **GEAR Loop** — Generate / Enhance / Apply / Refine, each phase showing live examples; Refine tracks accepted decisions vs projection
- **Decision History** — the local decision system of record

Personalisation (filter prefs, saved views, decision history, attribution
weighting) persists in `localStorage` per browser profile.
