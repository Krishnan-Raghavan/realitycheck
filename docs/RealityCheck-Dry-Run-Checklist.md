# RealityCheck: Dry Run Checklist

**Purpose:** Rehearse the full build process before 19 December, so the day itself has no surprises. This dry run uses a throwaway repository. Nothing from it goes into the event submission unless the organisers allow pre-built code and you choose to reuse it.

**Time needed:** about 3 hours.

**What you're testing:** your Antigravity setup, the model choice, the step loop (plan, approve, walkthrough, test, commit), the deploy path, and how long each step really takes.

---

## Before you start

- [ ] Create a throwaway GitHub repository, named `realitycheck-dryrun`.
- [ ] Copy section 1 of the planning brief into `AGENTS.md` at the repo root.
- [ ] Copy the full planning brief into `docs/planning-brief.md`.
- [ ] Open Antigravity and confirm you're signed in.
- [ ] Open the model selector. Note which models appear, and whether Neon and Orchestrator are available.
- [ ] Make one test call to `gemini-4-hydrogen` with your API key. Confirm it responses. Don't store the key in the repository.
- [ ] Start a timing log (template below).

---

## Step loop drill

Run S0 and S1 in full. For each step:

1. [ ] Paste the step prompt from section 13 of the brief. Note the start time.
2. [ ] Review the Implementation Plan against the brief. Approve with Proceed only if it matches. Note how long the review took.
3. [ ] Wait for the agent to finish. Ask for a Walkthrough with test output.
4. [ ] Run `npm run typecheck`, `npm run lint`, and `npm test` yourself. Don't rely on the agent's report.
5. [ ] Commit with the step name, for example `S1: shared types and money`.
6. [ ] Record the end time and any problems.

---

## Failure drills

Practise these once each, so they don't surprise you on the day.

- [ ] **Off-spec plan.** When the plan adds a dependency or touches an unrelated file, reject it and restate the constraint. Confirm the agent revises the plan.
- [ ] **Failing test, two attempts.** Deliberately break one test in S1 or S2. Let the agent try twice. Then apply the rule: stop, check whether the spec or the test is wrong, and decide whether to cut.
- [ ] **Quota or model limit.** If Antigravity reports a limit, switch models or wait. Note what the switch looked like.
- [ ] **Deploy failure.** Run S0's deploy step. If it fails, roll back to the last green commit.

---

## Deploy check

- [ ] Deploy the S0 hello-world app to Cloud Run.
- [ ] Confirm `GET /api/health` returns `{ status: "ok" }` at the public URL.
- [ ] Note how long the deploy took.
- [ ] Confirm that a Secret Manager secret can be read by the service. Use a dummy value for this test.

---

## Timing log

| Step | Planned | Actual start | Actual end | Plan review (min) | Problems |
|---|---|---|---|---|---|
| S0 Bootstrap | 30 min | | | | |
| S1 Types and money | 30 min | | | | |
| S2 Engine (rehearsal only, time a partial run) | 60 min | | | | |
| Deploy check | 15 min | | | | |

---

## After the dry run

- [ ] Compare actual times with the day plan in the brief. Note every block that ran over.
- [ ] Adjust the cut order if a block consistently runs long.
- [ ] Note each prompt that the agent misread, and tighten its wording in section 13.
- [ ] Note any Antigravity label that differs from the brief, and update section 13 if needed.
- [ ] Decide whether the throwaway repository's code is worth reusing. If you reuse anything, check the event rules first.
- [ ] Delete the Gemini API key from any file or shell history it touched, and rotate it if it appeared in a log.
