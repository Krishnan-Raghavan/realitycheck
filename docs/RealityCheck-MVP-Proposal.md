# RealityCheck: Hackathon MVP Proposal

**Event:** Gemini 4 Sprints Pune (GDG Cloud Pune), hybrid, presented by Google DeepMind and Google Cloud
**Date:** Saturday, 19 December 2026
**Track:** Finance
**Status:** Registration submitted; awaiting organiser confirmation of schedule and team details

---

## 1. One-Line Summary

Stress-test a major money decision, such as a ₹45,000 home-loan EMI, against your real bank statement, with every number traceable to a formula and a test.

---

## 2. Problem

Most personal-finance tools split into two categories:

1. **Backward-looking trackers** show where money went, through categories and charts.
2. **Forward-looking calculators** estimate affordability from idealised budgets that may not match how a person actually spends.

Someone considering a large commitment needs both: their observed spending, the commitments they've already made, their savings, and what happens under a shock.

---

## 3. Solution

RealityCheck takes one or more bank or card statements in CSV form and:

- Normalises transactions into a common model.
- Surfaces evidence-backed spending patterns.
- Asks the user to confirm the financial information a statement cannot provide.
- Models a proposed decision with a deterministic engine and shows a planned path against an observed-spending path.
- Lets the user test habit changes and shocks with sliders.
- Produces a plain-language decision brief from the computed results.
- Lets the user ask "what if" questions in plain language. A planner agent, built with Google's Agent Development Kit, answers by calling the same engine and explains only the numbers it receives.

---

## 4. Differentiators

Competitors may offer more features. RealityCheck competes on correctness and transparency:

- **Deterministic arithmetic.** Every projected number comes from a tested function. Gemini explains results but never computes them.
- **Evidence for every insight.** Each insight shows its date range, transaction count, and the transactions behind it.
- **Honest about gaps.** Missing income, savings, or interest rate stays blank until the user enters it. It is never assumed to be zero.
- **Money in integer paise.** No floating-point arithmetic in the calculation path.

---

## 5. Gemini's Role

Gemini is used in two places, both with a non-AI fallback:

| Task | Input | Output | Fallback |
|---|---|---|---|
| Scenario parsing | User's plain-language question | Structured, editable scenario fields, with missing inputs listed | Plain form |
| Decision brief | Validated metrics from the engine | Plain-language summary and questions to check | Template-generated brief |
| Planner agent (Should) | User's what-if question, and results from three engine tools | Plain-language explanation of the engine's numbers | Form-based result, with the chat marked unavailable |

Gemini must not recalculate or alter any figure. Its output is validated against the engine's results before display. The planner agent gets the same check: every number in its reply must appear in a tool result from that turn.

Stretch use: PDF statement extraction through Gemini, with the CSV path as fallback (see Scope).

---

## 6. Scope

### Must (the demo fails without these)

- Upload one or more synthetic CSV statements, with a fixed column mapping.
- Normalise amounts to integer paise. Flag transfers, refunds, and duplicates so they are not counted as ordinary expenses.
- Review table: edit a category, exclude a row. Totals update immediately.
- Three insight cards, each with evidence:
  - Weekend spending concentration (only if the dates support the comparison).
  - Post-income spending variation.
  - Recurring payment detection.
- Profile confirmation. Values pre-filled from the statement are marked "detected, please confirm."
- Home-loan scenario: EMI-based affordability and a 12-month planned vs observed chart with a surplus/deficit line.
- Two sliders:
  - Discretionary spending reduction, 5–40%.
  - Income pause, 0–6 months.
- Gemini converts the scenario text into editable fields. A plain form takes over if Gemini is unavailable.
- Gemini writes the decision brief from computed metrics. A template brief appears if Gemini fails.
- Reset/delete button that clears all uploaded data from the session.
- Unit tests for the engine:
  - A known-value EMI case.
  - Zero interest rate.
  - Invalid or missing tenure rejected.
  - Cash balance crossing zero.
  - Income pause over multiple months.
- Deployed on Google Cloud Run with a public URL.

### Should (only if every Must item passes its tests by 14:15)

- Car-purchase template. It reuses the same engine: a car is a loan with a down payment.
- Print-friendly brief, using the browser's print-to-PDF.
- Planner agent (ADK), with three tools: profile, insights, and projection. Each tool returns metrics only, never transaction text. It starts only if the Must items and the Gemini brief pass by 14:30, and it is the first item cut if the day runs late.

### Could (only if both Should items are done by 15:15)

- One-off expense in a chosen month.

### Won't (out of scope for the hackathon, and for a solo build)

- PDF statement extraction through Gemini. CSV only. Solo time is better spent on the calculations and the demo.
- 36-month projection view, saved-scenario comparisons, and the sabbatical template as a separate screen. The income-pause slider already covers a sabbatical.
- Authentication, Firestore, or any saved data.
- Real bank statements, bank connectivity, or account aggregation.
- UPI or payment initiation.
- 60-month projections.
- Credit scoring, lending decisions, investment advice, or tax advice.
- Automatic subscription cancellation.

---

## 7. Assumptions

- Solo build. One person owns every file, and the coding agent runs one task at a time with that person reviewing each diff. No parallel workstreams.
- Synthetic data only. No real personal statements in the demo or in any deployed environment.
- Start and end times follow the organisers' schedule. The plan below assumes 09:00 to 17:00 and must be adjusted once the official agenda is published.

---

## 8. Architecture

- **Frontend:** React and TypeScript, Tailwind CSS, Recharts.
- **Backend:** Node.js on Cloud Run. Handles upload validation, Gemini calls, and the financial engine.
- **Financial engine:** Pure functions in a single module shared by the backend and the browser's slider preview, so the two cannot drift apart.
- **Gemini:** Accessed server-side only. API keys never reach the browser. The default model is `gemini-4-hydrogen`.
- **Planner agent:** Google Agent Development Kit, TypeScript, pinned to an exact 0.x version. It calls three engine-backed tools and runs in the same backend. If the framework fails, the same tools run as plain Gemini function calls.
- **Data handling:** Uploaded files are processed in memory or temporary storage and deleted after parsing or on reset. Raw transaction text and statement contents are not written to logs.
- **Build environment:** Google AI Studio Build mode for the initial application, with Antigravity for focused file-level changes. Code lives in GitHub, with a commit at each working milestone.
- **Explicitly no database.** If the generator adds one, remove it before the 15:00 smoke test.

Modules:

- `statement-ingestion`: CSV validation and parsing.
- `transaction-normalisation`: amounts, dates, duplicates, transfer and refund flags.
- `insights`: deterministic aggregates and evidence.
- `scenario-parser`: Gemini output into a strict schema, validated in code.
- `financial-engine`: EMI, cash flow, projections, shocks, and runway.
- `explanation`: Gemini brief from validated metrics only.

---

## 9. Calculation Definitions

**Loan EMI:** Standard reducing-balance formula, using principal, monthly rate, and tenure in months. Zero-rate loans are handled explicitly as principal divided by tenure.

**Affordability (home-loan scenario):** Requires only the EMI, take-home income, and existing commitments. Interest rate and tenure are needed only for the total-repayment figure, and are optional.

**Planned path:** Uses the budget and commitments the user confirmed. Assumes the user's stated spending, not the observed spending.

**Observed-spending path:**

- Variable spending: average monthly debits over the statement window, excluding recurring items and transfers. Monthly average = total of those debits ÷ number of months covered.
- Recurring commitments: detected recurring debits, averaged monthly.
- The period used and the number of months covered are shown on screen.

**Surplus or deficit:** Take-home income minus EMI, minus recurring commitments, minus variable spending for each path.

**Savings runway:** Confirmed savings divided by monthly deficit, when the deficit is positive. Not shown when the surplus is positive.

**Cash-depletion month:** First month where the projected balance falls below zero.

**Income pause:** Income set to zero for the selected months. Expenses and EMI continue.

**Discretionary reduction:** Applied to discretionary categories only, capped between 5% and 40%.

**Confidence labels** (from code rules, not from Gemini):

- **Strong evidence:** repeated records with consistent amounts or dates.
- **Some evidence:** a pattern appears more than once but needs confirmation.
- **Limited evidence:** too few observations. Insight suppressed or marked as such.

---

## 10. Data Rules

- Do not infer timestamps. A statement with dates only supports day-of-week or calendar-day patterns, not evening behaviour.
- Do not label a transaction discretionary when its merchant or description is ambiguous.
- Treat transfers between the user's own accounts separately from expenses.
- Do not double-count card repayments and the underlying card transactions.
- Treat refunds and reversals separately from ordinary credits.
- Do not claim a subscription is unused. Call it a likely recurring payment and ask the user to confirm.
- Make no month-on-month claims unless at least two comparable periods exist.

---

## 11. Language Rules

Use: "Based on the transactions provided…", "This estimate assumes…", "Your projected balance may fall below the selected reserve…", "You may want to verify…"

Avoid: "You can definitely afford this," "You should take this loan," "You are financially irresponsible," "This is guaranteed to happen."

RealityCheck provides educational decision support. It is not financial, investment, tax, or lending advice.

---

## 12. Screens

Three screens, not nine:

1. **Upload and review:** Drag-and-drop CSV, a privacy notice, and an editable transaction table with filters. Insight cards appear here, each with an evidence view.
2. **Profile and scenario:** Confirmed profile fields and a scenario input, with a text box for the plain-language question, template buttons, and the parsed fields for confirmation.
3. **Result:** The dual-path chart, key metrics, sliders, the decision brief, and the reset button.

---

## 13. Acceptance Criteria

- [ ] The deployed URL opens without any local setup.
- [ ] A synthetic CSV uploads and parses, with consistent dates, direction, and INR amounts.
- [ ] Transfers, refunds, and duplicates are not counted as ordinary expenses.
- [ ] Editing a category updates the totals.
- [ ] Each insight shows a date range and links to its supporting transactions.
- [ ] The user can confirm or edit profile fields, and missing fields remain blank.
- [ ] The home-loan question is parsed into editable fields, or the form fallback works.
- [ ] EMI calculations pass known-value tests.
- [ ] Slider changes update the chart and metrics without a model call.
- [ ] The Gemini brief uses the engine's returned values and does not change them.
- [ ] The reset button clears the session and any uploaded data.
- [ ] No API key or statement content appears in browser source or logs.
- [ ] The demo runs end to end on the preloaded synthetic dataset.

---

## 14. Testing

- Unit tests for every function in the financial engine. Tests must pass before any feature is marked done.
- One end-to-end run on the deployed URL at 15:00 and again at 16:30.
- A failure-mode check: Gemini unavailable, malformed CSV, and an empty upload each produce a clear message.
- Feature completion requires the output to be checked against the sample data, not only the coding agent's report.

---

## 15. Day Plan (assumes 09:00–17:00; adjust to the official agenda)

| Time | Work | Done when |
|---|---|---|
| 09:00–09:30 | Repository, Cloud Run hello-world deployed, shared data types written down | Public URL returns a page |
| 09:30–10:45 | CSV parser, normalisation, transfer/refund/duplicate flags, synthetic fixtures | Both fixtures parse with correct totals |
| 10:45–12:00 | Insight engine and review table | Three cards with evidence; category edits update totals |
| 12:00–12:30 | **Checkpoint.** If the upload-to-insight path is not working, drop the weekend card and fix the rest | Go/no-go decision recorded |
| 12:30–13:15 | Lunch | |
| 13:15–14:15 | Financial engine: EMI, projections, income pause, unit tests | Tests pass |
| 14:15–15:15 | Scenario form first, then Gemini parsing; chart; sliders; car template if time allows | Sliders recalculate without a model call |
| 15:15–15:45 | Gemini brief, fallbacks, privacy cleanup, reset button | Brief works with Gemini on and off |
| 15:45–16:15 | Final deploy, smoke test on the live URL, load demo data | Live URL passes the demo script |
| 16:15–16:45 | Rehearse the demo twice; redeploy only to fix a broken demo path | Recording of a clean run saved as a backup |
| 16:45–17:00 | Freeze | Nothing else changes |

**Rule:** After 16:45, no code changes except fixes for a broken demo path.

**Cut order if a block runs over.** Cut the first item that applies, and don't negotiate with yourself:

1. Planner agent. The chat panel is removed, and the form-based result stays.
2. Car template.
3. Print-friendly brief.
4. Weekend spending card.
5. Gemini scenario parsing (keep the form).
6. Gemini brief (keep the template brief).

Never cut the engine tests, the reset button, or the live deployment.

---

## 16. Three-Minute Demo Script

- **0:00–0:25: The problem.** Trackers show what you spent. Calculators assume a perfect budget. RealityCheck connects the two.
- **0:25–0:55: Evidence.** Show the preloaded, already-reviewed data and three evidence cards. Open one to show its transactions.
- **0:55–1:25: The question.** Type the EMI question. Show the parsed fields and the missing inputs requesting confirmation.
- **1:25–2:20: Stress test.** Move the sliders. Show the two paths diverge, and the cash line cross zero if it does.
- **2:20–2:50: The brief.** Show the brief. Point out that the numbers come from the engine and the wording comes from Gemini.
- **2:50–3:00: Close.** "Stress-test your financial decisions against your real spending behaviour."

Pre-load all data before the demo. Do not perform the review step live.

---

## 17. Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Gemini latency or quota limits on demo day | Pre-run the scenario parse; keep the form fallback one click away |
| Build tooling adds unwanted components such as a database | Inspect generated code before the 15:00 smoke test; remove what isn't needed |
| Scope creep in the final hours | Freeze at 12:30 and again at 16:45 |
| Solo builder runs out of time before the demo works | Use the cut order in section 15; the Must list is already the minimum viable demo |
| No second person to catch errors | Engine tests and a smoke test on the live URL replace peer review; check every Gemini output against the engine's numbers |
| Overclaiming in pitch or brief | Use the language rules in section 11; review every Gemini-generated sentence against the engine's outputs |
| Live demo failure | Preloaded state, reset button, and a recorded backup of the demo run |
| The agent framework is pre-1.0 and breaks on install | Pin the version and test it in the dry run; fall back to plain Gemini function calls using the same three tools |
| The agent does arithmetic or invents a number | Tools supply every figure; the number check rejects any reply with a figure absent from tool results |
| Schedule differs from plan | Re-time the day plan once the official agenda is published |

---

## 18. Open Items

- Confirm the official schedule, start time, and team size with the organisers.
- Confirm the judging criteria and adjust the emphasis of the pitch if they differ from the differentiators above.
- Confirm whether a 3-slide pitch is required on the day. The concept, user flow, and architecture sections of this document map directly onto it.
- Check Antigravity's current capabilities before relying on it.
- Pin the Agent Development Kit (TypeScript) version and run its quickstart in the dry run. The package is pre-1.0.
- If real user data were ever involved beyond the hackathon, a review under India's Digital Personal Data Protection Act, 2023 would be required first.

---

## 19. Sources

- Event listing: https://www.meetup.com/pune-gdg/events/317821231/
- Google AI Studio Build mode and Cloud Run deployment: https://codelabs.developers.google.com/codelabs/cloud-run/launch-your-to-do-web-app-with-ai
