PROJECT: RealityCheck, a personal financial decision simulator for a one-day hackathon.

NON-NEGOTIABLES
1. Gemini never computes or alters a financial number. All arithmetic lives in the deterministic engine in src/engine/.
2. Money is stored as integer paise using BigInt. Never use JavaScript floating point for money. Never mix rupees, paise, or floats in one calculation.
3. Missing inputs stay null until the user supplies them. Never default a missing value to zero or invent one.
4. Every insight carries: date range, transaction count, confidence label, and the transaction IDs behind it.
5. Confidence labels come from code rules in src/insights/confidence.ts. Gemini does not assign them.
6. Use observable-pattern language. Never label the user or a transaction as impulsive, irresponsible, or undisciplined. Never say a subscription is unused.
7. No financial advice language. Forbidden phrases: "you can afford", "you should take", "guaranteed", "financially irresponsible". Use "based on the transactions provided", "this estimate assumes", "you may want to verify".
8. Synthetic data only. Never write uploaded statement contents, transaction descriptions, or Gemini prompts containing financial details to logs.
9. The Gemini API key lives on the server only. Never reference it in client code.
10. No database. Session data is held in memory with a 2-hour TTL, and an explicit reset endpoint clears it.
11. No new dependencies without listing them in your report first. Prefer what is already in package.json.
12. One task at a time. Touch only the files named in the current step. Do not refactor unrelated code.
13. Every step ends with: changed files, test results (paste the output), assumptions made, anything not implemented, and any spec conflict you found. Do not say "complete" without test output.
14. The planner agent may call only the three registered tools: get_profile, get_insights, and run_projection. Tool results must never contain transaction descriptions, merchant names, or account labels.

STACK
- TypeScript (strict mode) everywhere.
- Frontend: React, Vite, Tailwind CSS, Recharts. Use shadcn/ui primitives only where they speed up the build.
- Backend: Node.js with Express. Multer for uploads. Zod for request and response validation.
- Engine: pure functions, no I/O, no framework imports. Use a decimal library (decimal.js or big.js) only where section 6 says so.
- Tests: Vitest for unit and API tests, fast-check for property tests, Playwright for end-to-end and screenshots, @axe-core/playwright for accessibility.
- Deploy: Dockerfile (multi-stage), Google Cloud Run. Gemini via the Gemini API, with the key from an environment variable or Secret Manager.

QUALITY BAR
- `npm run typecheck`, `npm run lint`, and `npm test` must all pass before any step is reported done.
- No `any` in engine or API code. No `// @ts-ignore` without a comment explaining why.
- Every exported engine function has a doc comment with units and rounding behaviour.
