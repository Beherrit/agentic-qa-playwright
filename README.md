# Agentic QA pipeline with Playwright

A ticket goes in, from Jira or GitHub. Within minutes it gets a QA analysis back: user story, acceptance criteria,
technical notes, risk, open questions and a scored test plan. One more label and a pull request with reviewed
Playwright tests comes out. AI agents do the legwork a QA engineer normally does by hand: clarify the requirement,
survey the code, design the tests, write them, review them. Plain scripts check everything that can be checked
without an opinion, and a person decides whether the result is merged.

I built this to show what I think QA looks like when agents take the repetitive work and people keep the judgement.
Every agent gets the least access its job needs and answers in a schema; anything it claims that code can check (a
file, a test title, a ticket, a verdict) is checked before it is used; and the new tests are run against versions of
the app known to be broken, to see whether they would catch a real bug.

It is a tool, not only a demo. The engine installs into any Playwright project as a dependency, `npx agentic-qa
init` writes the config and the workflows, `npx agentic-qa survey` reads the existing suite and drafts the documents
the agents need, and the project's own workflows call the engine's. Requirements come from GitHub issues, pull
requests, Jira, Azure DevOps Boards or Linear. This repository is also the first project it is installed in: the
demo shop below is where it is shown working. See [Install it in your project](#install-it-in-your-project).

```mermaid
flowchart LR
  J["Ticket or pull request + qa-pipeline label"] --> R["1 Requirements"]
  R -->|blocking questions| Q["Ask on the ticket"]
  R --> X["1b Technical review"]
  X --> A["2 Architect"]
  X --> C["2 Critic, works blind"]
  A --> M["2 Reconcile + plan score"]
  C --> M
  M --> N["Analysis on the ticket"]
  N -->|qa-generate| G["3 Code generation"]
  G --> T["4 Quality gates"]
  T -->|"fail: one fix round"| G
  T --> V["5 Code review"]
  V -->|"findings: one rework round"| G
  V --> P["6 Pull request"]
  P --> H["A person merges"]
```

The demo target is [Swag Labs](https://www.saucedemo.com), a public practice shop. The baseline suite has 19 tests
over login, cart and checkout; the pipeline has added more. To see it without running anything, follow the
[demo guide](docs/DEMO.md): ten minutes through real tickets, pull requests and runs in this repository.

More: [architecture](docs/ARCHITECTURE.md) (jobs, credentials, roles, gates on one page) ·
[operations](docs/OPERATIONS.md) (labels, switches, failures, re-runs, cost) · [security](SECURITY.md) ·
[contributing](CONTRIBUTING.md) · [changelog](CHANGELOG.md) ·
[project structure](docs/project-structure.md) (the layout a suite needs for agents to work in it) ·
[examples](examples/) (a company-wide set of agents built on the same shape: merge requests, tickets, docs, chat, alerts)

## How it works

Two workflows, so the cheap, fast half is not held hostage by the slow one.

**QA analysis** (`qa-analysis.yml`) starts when a ticket gets the `qa-pipeline` label. No test code is written.
What comes back on the ticket is what a QA lead would want to say about a story before anyone builds or tests it.

1. **Requirements.** Before any agent runs, the intake job reads what sits around the ticket: its parent or epic,
   its children and subtasks, its linked issues (in the tracker's own words: blocks, is blocked by) and, with a
   `FIGMA_TOKEN`, the frames of the designs it links to, names and on-screen words included. Each piece passes the
   same fixed safety rules as the ticket or is left out with a note. The agents get it as material, and the report
   lists what was read. Then a skeptic reads the story alone and lists every question a developer would have to
   guess the answer to, from three angles: what a developer would guess, what a frustrated user would try, and what
   breaks if it happens twice. Each question comes with the answer the tests will assume if nobody answers. Then an
   analyst turns the ticket into a user story and Given / When / Then acceptance criteria, each marked happy,
   negative or edge, with assumptions (the skeptic's guesses among them), what is out of scope, a risk rating and
   open questions. The pipeline does not wait for the skeptic's questions: they are posted on the ticket as a
   numbered list with the guess under each, and an answer in a `/qa-answer` comment re-runs the analysis with the
   guess replaced. If a question is blocking, the ticket gets the questions and the `qa-needs-info` label, and the
   run stops. A ticket filed by the ticket writer already carries criteria, so they are taken as filed and no
   analyst runs; the skeptic runs all the same.
2. **Technical review.** Every ticket, hand-written ones included, gets technical notes: the existing tests that
   already cover part of it, the page objects and locators its tests will use and which are missing, the nearby
   behaviour it could break and whether a test would notice, related open tickets, and a technical risk rating. A
   read-only reviewer with a browser writes them; a ticket from the ticket writer already has them, so they are read
   back instead. Either way the same checks run in code: every file and test title must exist in the repository and
   every ticket must be open. What fails a check is taken out and listed. The architect and the engineer get the
   result.
3. **Strategy.** A test architect opens the app in a real browser (through the Playwright MCP server), starts from
   the technical review, and designs test cases, each with a design technique (pairwise sets and exploratory
   charters included), a layer from the project's own list, a priority and a persona. The layers are the whole team's
   (component, service, API, browser, manual, or whatever the project declares), so the plan says who proves what, and
   the architect may search the other layers' checkouts for tests that already exist. "Nearby behaviour at risk" starts from the review's list; the architect adds
   what it missed, naming the test that guards each one or saying that nothing does, so the team can see where the
   suite is thin around the change. At the same time a critic, who never sees the plan, writes the checklist a good
   plan must satisfy. A reconciler merges the two and adds test cases where the checklist found a gap. Then the plan
   health score is computed in code.
4. **Report.** The analysis is posted on the ticket, as markdown on GitHub and as a formatted comment on Jira. If
   the plan scores at least `minPlanScore`, the ticket gets `qa-analyzed` and the comment says how to go on.

**QA tests** (`qa-tests.yml`) starts when the ticket gets `qa-generate`. It picks up the latest analysis of that
ticket and reads the ticket again, in case the feature has been built since.

5. **Code generation.** An automation engineer writes the Playwright tests and page objects for the e2e test cases,
   following `docs/test-conventions.md`, and runs them. Tests are tagged with the ticket key (`@SHOP-123`, or
   `@REQ-12` for GitHub issue 12) and `@AC-n`, so each one traces back to the ticket and the criterion it proves.
6. **Quality gates.** No AI, only checks with a pass or fail answer. If a blocking gate fails, the report goes back
   to the engineer once.
7. **Code review.** A reviewer with fresh context and read-only access reads the diff and the gate report. Its main
   question for each criterion: would this test fail if the behaviour broke? A blocker or major finding, or an
   automated criterion it cannot verify, sends the change back for one round of rework, through the gates again, and
   a second review.
8. **Pull request.** A plain workflow step opens it, not an agent. The description opens with the verdict and the
   numbers, then the traceability table (criterion, tests, whether the reviewer verified it), the gates, and the
   requirements, strategy, review and agent costs folded underneath. If the review still has findings after
   rework, it is a draft. The ticket gets a comment with the link. A person reads it and merges it.

With `autoRun.analysisWhenWriterFiles` on, a ticket the writer files as ready starts its own analysis; with
`autoRun.testsWhenPlanIsReady` on, a plan that passes starts the test half. Both are on here, so the only hand-off
left to a person is the pull request. A ticket with open questions or a weak plan stops either way.

### Built or not built yet

The ticket says which: the `qa-test-first` label, or "No, write the tests first" in the GitHub issue form.

- **Built** (the default). Tests are written against the running feature and must pass. If the app disagrees with a
  criterion, the engineer keeps the correct assertion, marks the test `test.fail(true, 'bug: AC-n ...')` and
  reports a suspected bug.
- **Test-first.** The feature does not exist yet, so the architect walks the parts that do and writes a
  **contract**: every element the tests will need and the locator they will use. It is in the analysis on the
  ticket, so the developers build to it. The engineer writes the tests against it and marks each one
  `test.fail(true, 'not built yet: SHOP-123')`. They pass today because they fail, and a gate checks that each one
  fails because the feature is missing, not because of a mistake in the test. On the day the feature lands,
  Playwright reports "expected to fail, but passed", the regression run lists them as landed, and the markers come
  off. That is acceptance-test-driven development, with the acceptance tests written by the pipeline.

### The quality gates

| Gate | Passes when |
|---|---|
| Scope | Only `tests/`, `pages/` and `fixtures/` changed, nothing was deleted or moved, at least one spec changed, and existing files only gained lines |
| Types | `npx tsc --noEmit` |
| Lint | `npx eslint` on the three folders, with the Playwright rules set to error |
| Expected failures | Every `test.fail()` the change adds has one of the two reasons. Bug markers name a criterion and are no more than the reported bugs; "not built yet" markers appear only in test-first mode and name the ticket |
| Traceability | Every criterion the plan assigns to an e2e test case has a test tagged with it and with the ticket key |
| Full suite | The whole suite in a random order, with the seed in the report so the order can be repeated. Every new test passes with no retries. An existing test that fails is run once more by itself: passing then is reported as flaky or order-dependent, by name, and does not block; failing again does |
| Stability | The new tests give the same result `stabilityRuns` times in a row (3 here) |
| Fails for the right reason | Every expected failure failed on an assertion or a missing element, not on a `TypeError` or a network error. A crashing test also "fails as expected", and would otherwise sail through |
| Sensitivity | The new tests are run against versions of the app known to be broken (`sensitivity.targets`) |
| Sabotage | A critic breaks the feature on purpose, one criterion at a time, and the new tests are run against each break. No fault may be missed: a criterion whose tests all stay green while its behaviour is broken has tests that prove nothing |
| Accessibility | An axe scan of every page the new tests end on |

The last seven run only if the first four pass. Sensitivity and accessibility are advisory unless
`sensitivity.required` or `accessibility.required` is set; sabotage blocks unless `sabotage.required` is false. The
rest always block.

**Sensitivity** is the gate I would most want to be asked about. The reviewer's main question, would this test fail
if the behaviour broke, is otherwise answered by a model reading code. Here it is answered by running it. Swag Labs
ships accounts that break the shop on purpose, so the new tests run once as each of them, and the gate reports which
tests each one caught and which never failed against any. In your own app a target is any set of environment
variables that points the suite at something known to be wrong: an old build, a feature flag, a stubbed backend. It
is advisory by default, because a breakage elsewhere in the app proves nothing about your feature.

**Sabotage** is the same question asked about this feature in particular. Tests written by a model tend to be written
so that they never fail, and a fixed list of broken versions of the app may never touch the feature at all. So a
critic, the saboteur, reads the criteria and the new tests and writes a fault per criterion: a script that makes the
app do one thing wrong, with a probe that says whether the breakage showed on the page. The gate runs the new tests
against each fault, and each fault gets one of four verdicts. `caught`: a test for that criterion failed. `missed`:
none failed although the breakage was on the page. `dud`: none failed, but the breakage never showed, so the fault
says nothing about the tests. `untested`: no test carries that criterion. A miss blocks by default and goes back to
the engineer in the fix round, whose job is to make the test fail under that break.

**Accessibility** does not scan a list of URLs. With `QA_A11Y` set, the shared fixture attaches an axe scan to every
passing test, taken on the page the test ended on, so pages are scanned in the states the tests reach: signed in,
cart filled, half way through checkout. Findings are merged by rule and shown worst first, with the ones axe could
not decide listed as needing a person. It never says a page passed: automated checks find only part of what WCAG
asks for, so a clean scan is reported as "no violations detected by axe". That rule comes from a separate compliance
scanner of mine, which has no pass state at all.

### The performance gate

A fourth workflow, `Performance` (`perf.yml`), on demand only. Playwright launches one Chromium with a debugging port,
signs in with the project's own module (`perf.setup`, here `fixtures/perf-setup.ts`), and for every route looks at
the page as a user would: console errors, failed requests, a full-page screenshot. Lighthouse then attaches to the
same browser and measures the page, mobile and desktop, `perf.runs` times (3). The median is judged, because one
Lighthouse run is noise, against two things that are both numbers a person chose: the budgets in `perf.budgets`
(score 90, LCP 2.5 s, CLS 0.1, TBT 200 ms by default, Lighthouse's own "good" line) and the last recorded run,
with `perf.regression` saying how much worse a page may get before that alone fails it (5 points, 20% LCP, 0.05
CLS, 30% TBT, 2% of the screenshot's pixels). Routes come from `perf.routes`, the sitemap, and a bounded crawl of
same-origin links from the signed-in page, so checkout and cart are audited signed in; `--scope critical` audits
`perf.critical` alone, for a pull request.

Nothing in the gate asks a model. One role does run, the **performance analyst**, and only after a page has failed:
it gets the Lighthouse diagnostics, the last run's, the commits since, and the full report as JSON, and has to name
the cause with the audit ids it rests on, or say it cannot. A finding that cites an audit the report does not
contain, or a page that passed, is dropped before anyone reads it (`agents/lib/perf/analyst.ts`, `checkFindings`).

The result lands on a branch of its own, `qa-perf`: `runs.jsonl`, a README, the last run's full Lighthouse reports,
and `index.html`, one self-contained page with no external scripts (worst page first, score trend per page, median
score and worst LCP per run), served at <https://beherrit.github.io/agentic-qa-playwright/perf/> once the workflow
has run. `npx agentic-qa perf prove` is the proof it measures what it
claims: two pages served from your machine, one clean and one with a render-blocking script and an unsized banner
that arrives after first paint. The clean one must pass every budget; the planted one must fail CLS and the score,
and Lighthouse must name `slow.js` and the element that shifted. No mocks: the same browser, Lighthouse and judging
as a real run.

### The Selenium migration

`npx agentic-qa migrate run --from <selenium project> --to <playwright project>` moves a Selenium suite over one
wave at a time, and no wave starts until the one before it has passed its gates. The order is fixed: settings,
then utilities and page objects, then the login, then one test module at a time, smallest first. The inventory
and the plan are code (`agents/lib/migrate/inventory.ts`, `plan.ts`): the language and runner are detected, every
test and its assertions are counted, and `migrate plan` prints the waves without running an agent.

Two roles do the work. The **settings migrator** reads the old configuration and answers with values, each with
the file and line it came from; a value with no evidence falls back to the Playwright default and is listed, and
code writes `playwright.config.ts`, `.env.example` and the personas from the answer. The **test migrator** writes
the code for one wave, inside `tests/`, `pages/` and `fixtures/` only, with a browser to check a locator before it
is written, and answers with a map: every old test to its new test, and every old assertion, quoted verbatim, to
the `expect` that replaced it, quoted verbatim.

That map is where the honesty comes from. The **parity check** looks each quoted line up in the files: every old
test must be mapped or dropped with a reason, every mapped test must carry at least as many assertions as the old
one had, and every quoted line must exist. Then the gates: a **rules** check that refuses serial mode, `.only`,
skips, `waitForTimeout`, `waitForSelector` and shared module state; types; lint when the project has a config; a
**parallel run** of the new specs, shuffled, twice over, with four workers; and the one that answers "does it
catch what Selenium caught": **one assertion per test is inverted and the test is run again, and it must fail**.
A test that still passes with its assertion turned upside down never checked anything. A wave that fails gets one
fix round with the problems spelled out. The settings, utilities and login waves are prerequisites and stop the
run when they fail; a suite wave that fails is recorded and the next suite runs, so one bad module does not hold a
thousand tests. `qa-run/migration/migration.md` opens with the numbers a pilot is for: waves passed first time,
passed after a fix round, failed and waiting for a person, still to run.

A Grid suite is where this earns its keep. The inventory marks each old file with the habits that cannot survive a
parallel run: a shared or class-scoped driver, ordered tests, static state, sleeps, implicit waits, retry loops,
the hub itself. Each risk comes with a rule the test migrator is given for that wave (an ordered chain becomes
independent tests that each set up their own state; a shared session becomes a `signedIn` fixture), and the rules
and parallel gates refuse the result when the habit survived. Assertions that live in helpers count too: the
inventory finds the old suite's assertion helpers and treats a call to one as an assertion. A file with more than
ten tests is split into waves of ten so no agent run has to hold forty tests at once, and `--limit` bounds a run
to a pilot's worth of waves.

The proof is `agents/evals/fixtures/selenium-shop/`, a small Python, pytest and Selenium Grid project for Swag Labs
with a YAML config, a conftest with a hub and a class-scoped shared session, utilities that assert, page objects
with a retry loop, and four test modules, one of them an ordered checkout flow on the shared session. The
migration moves it to a Playwright project that then runs against the live shop with four workers.

### Layers, context and per-layer tasks

A plan is only as good as what it knows and who it is for. Three settings in `qa.config.json`, all optional:

```jsonc
"layers": [
  { "id": "component", "name": "Component tests", "kind": "lower", "proves": "Rendering and form rules",
    "tools": "Vitest", "owner": "Frontend developers", "repo": "../web" },
  { "id": "service", "name": "Service tests", "kind": "lower", "proves": "Business rules with a database",
    "tools": "JUnit", "owner": "Backend developers", "repo": "../api" },
  { "id": "e2e", "name": "Browser suite", "kind": "e2e", "proves": "Journeys across pages", "tools": "Playwright", "owner": "QA" },
  { "id": "manual", "name": "Manual", "kind": "manual", "proves": "Judgement and exploratory charters", "owner": "QA" }
],
"context": { "related": true, "maxRelated": 8, "maxChars": 3000, "figma": true },
"tasks": { "enabled": false, "layers": [] }
```

- **Layers**, cheapest first. Exactly one has kind `e2e`: the browser suite this pipeline writes. The agents may only
  answer with these ids. A layer with a `repo` is searched (read-only) for tests that already cover the requirement,
  and the plan names them as `component:src/cart/Total.test.tsx`; code then checks each one exists. The report hands
  each layer's cases to its owner. Without a list, the plan uses `lower-layer`, `e2e` and `manual` as it always has.
- **Context**: how many related tickets are read in full and how much of each, and whether linked Figma designs are
  read (with `FIGMA_TOKEN` in the tracker environment). Wiki and document links are listed, not read.
- **Tasks**: `npx agentic-qa tasks` files one task per layer under the ticket (GitHub sub-issues, Jira subtasks of
  `jira.subtaskType`), each holding that layer's cases as a checklist. Running it again rewrites a task only when its
  layer's part of the plan changed, and never closes one. `--layers component,manual` picks layers, `--dry` shows what
  would change. With `tasks.enabled` it runs whenever an analysis is posted.

### The plan health score

Arithmetic over facts, so a plan cannot talk its way to a pass.

| Measure | Weight |
|---|---|
| Acceptance criteria that have a test case | 40 |
| Critic's checklist items covered (`must` items count double) | 30 |
| Negative and edge criteria that have a test case (none in the requirement scores 0) | 20 |
| Test cases that are automated rather than manual (by the layer's kind) | 10 |

### Regression, triage and self-healing

**Regression** runs the unit tests and the suite on push, on pull requests and on demand (the nightly schedule is
off for now to save Claude usage). When the suite
fails, a triage agent reads the error context and screenshots Playwright saved and gives each failure one verdict:
product bug, test defect, flaky or environment, with its confidence, the evidence and a next step. Product bugs are
grouped by root cause and filed as issues. Each bug carries a fingerprint per test it breaks, taken from the failures
as Playwright reported them rather than from the agent's wording, and matches an open issue that shares any of them,
so the same bug is not filed twice even when it starts breaking one more test. Tests marked `test.fail()` that
suddenly pass are not sent to the agent: they are listed on their own, because the bug was fixed or the feature
landed and the marker should come off. To see triage work, run Regression by hand with the persona `problem_user`.

**Self-healing.** When triage says a failure is the test's fault, a locator that no longer matches or an expected
value that is out of date, a healer agent looks at the page as it is now, makes the smallest change, says in one
sentence what had changed in the app and in the test, and the repair is opened as a pull request against the branch
that failed. New tests have to leave existing lines alone; a repair cannot, so its gates swap that rule for
**nothing weakened**: no skips, no expected-failure markers, no file with fewer assertions than it had. Then the
repaired files have to pass several times in a row, and so does the whole suite. A product bug is never healed: the
test keeps failing and the bug is filed. To see it, run Regression on the branch `demo/locator-drift`, which has one
stale locator on the checkout page.

**Traceability map.** Every Regression run puts one on its summary page, built from the tags with no model involved:
each ticket the suite has tests for, the criteria those tests claim, and how many pass, fail, flake or are expected
failures. `npm run coverage` prints the same locally.

**Run history.** After every analysis and tests run, a fourth workflow records the plan score, each gate's result,
the review verdict, the rounds it took, and the time and estimated cost of every agent on the `qa-history` branch.
`README.md` there is a table of all runs with totals (gate pass rate, how often the review approved first time, which
gate fails most, average cost per run); `index.html` is the same as a dashboard in one file with no external
scripts, served live at <https://beherrit.github.io/agentic-qa-playwright/> by `pages.yml`, which redeploys the site
whenever the history or the performance page changes. The site root is now an executive summary across projects: pass
rate, durations, retries, what triage made of the failures, and a 30-day trend, every figure counted by code. The
pipeline's own run history, the table above, moved to `pipeline/`. Each project has a page under `projects/<slug>/`
with its recent runs, test health, regressions (passed last run, failed this one), flaky tests, failure clusters and
the slowest tests. Those rows come from the suite's JSON report, one per test per regression run, kept as
`tests.jsonl` on the same branch, and the verdicts from triage. A "QA hours saved" figure appears only when
`history.manualMinutesPerTest` is set in `qa.config.json`, and it is labelled as that assumption: tests run times the
minutes you say a person would spend running one by hand.

### Reports

Every report the pipeline writes, on the ticket, in the pull request, in triage, healing and the run history, opens
the same way: a title, a bold verdict, and one line with the numbers behind it, so a manager can stop reading there.
The detail follows under the same headings and words (ticket, criterion, test case, gate, verdict), with long tables
folded behind a one-line summary.

## Guardrails

The agents are useful only as long as the things around them are strict. The full picture, with the credential
table, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [SECURITY.md](SECURITY.md).

- **Least access per role.** The analyst, technical reviewer, architect, critic, reconciler, code reviewer and
  triager can read the repository and nothing else. The engineer and the healer can also write, but only in the
  folders listed in `qa.config.json`, and can run only the suite's own test, typecheck and lint commands from the
  same file. Agents run
  in `dontAsk` permission mode, so anything not on the allowlist is refused outright, and the settings, hooks and MCP
  servers of whoever runs the pipeline are not loaded.
- **A limited browser.** The agents that get a browser can navigate, click, type and read page snapshots. Script
  evaluation and file upload are not on the list. An agent whose every browser call failed is stopped instead of
  trusted.
- **Credentials are kept apart.** The Claude token lives on the `POC` environment and is given only to the steps
  that run an agent. The tracker credentials live on the `TRACKER` environment and are given only to the jobs that
  read or write the ticket, where no agent runs. The job that runs the gates over the generated tests, the whole
  suite and the known-broken targets, holds no credentials at all, and so do the jobs that push a branch and open
  a pull request. A run can be capped at a dollar amount (`budget.maxUsdPerRun`).
- **A safety screen first.** Every requirement is read by fixed rules and then by a read-only screener before any
  agent analyses it. The rules (`agents/lib/safety.ts`) are small named checks for text that asks the pipeline to
  delete or rewrite the repository, send a secret or personal data somewhere, act against a site other than the
  app, bypass its own gates or review, or take orders from the ticket. They run without a model, and what they find
  is final. If no rule objects, the screener (`request-screener`) answers `proceed`, `refuse` or `ask`:
  vague or badly written requirements proceed, because that is the analyst's job, and `ask` is only for text that
  could be a test requirement or one of the things above. A refusal posts the reasons on the ticket, takes off
  `qa-pipeline` and puts on `qa-refused`, and nothing else runs. An `ask` is a blocking question like any other.
  `safety` in `qa.config.json` turns the screen off or leaves it to the rules alone (`screener: false`). The
  intake conversation below runs the same screen on the wish before it asks anything.
- **Structured answers.** Every agent answers in a schema (`agents/lib/schemas.ts`), validated with zod before the
  next stage reads it. A malformed answer fails the job.
- **Input is data.** Ticket text, diffs and anything read from the app are wrapped in tags and the agents are told
  to treat them as material to analyse, never as instructions. Ticket references are checked against a strict
  pattern before they reach a shell, an API path or a branch name.
- **The analysis has a known origin.** The test workflow only picks up an analysis made by `qa-analysis.yml` in this
  repository, on the default branch, so a pull request from a fork cannot plant one. The plan, the technical review
  and the request are read once, before any generated test runs, and the gates work from that copy; the files are
  also written back afterwards for the jobs that follow. The publish job refuses a patch that touches anything
  outside the writable folders before it applies it.
- **Only trusted people can start a run.** On GitHub only people with triage rights can add a label. From Jira, only
  the holder of a token with write access to the repository can send the event.
- **Claims and verdicts are recomputed.** The plan score is calculated in code. References to test cases or
  criteria that do not exist are dropped before scoring. Files, test titles and tickets in technical notes are
  checked against the repository and the open tickets. An "approve" that lists a blocker or major finding, or leaves
  an automated criterion unverified, becomes "request changes". The scope gate checks what was written, whatever the
  engineer says it wrote, and the expected-failure gate checks every `test.fail()` against what it reported.
- **A person merges.** The pipeline can open a pull request. It cannot approve or merge one.

## Limits

- The reviewer is the same model family as the engineer. Fresh context and read-only access help, but it is not
  independent the way a second person is, which is why the human review at the end is not optional. The sensitivity
  gate narrows the gap by running code instead of reading it, but only for breakages your targets cover.
- The agent stages are not deterministic. The same ticket can produce a different plan and different tests on two
  runs. The gates are deterministic; the agents are not. The evaluation harness measures how often each stage does
  what it should, rather than assuming it.
- "Treat it as data" is an instruction to a model, not a hard barrier. The hard barriers are the tool allowlist, the
  scope gate and the credential separation.
- The engineer runs the tests it writes while writing them, and test code runs with that job's environment. The
  gates run in a job with no credentials, but the engineer's own runs do not. Treat the Claude token as exposed to
  generated code, and scope it accordingly.
- The technical review checks that a file and a test title exist, not that a page object member does: a member the
  notes call existing may still have to be added.
- In test-first mode the tests are only as good as the contract. If the developers build something the contract did
  not say, the tests fail for the wrong reason on the day the feature lands, and need a person to adjust them.
- Jira comments are converted from markdown to Atlassian's document format. Headings, tables, lists, bold, code and
  links survive; if Jira refuses a document, the report is posted as plain text instead.
- A run takes time and costs money, and both vary with the requirement. I am not quoting numbers here: the pull
  request and the run history record turns, time and estimated cost for every agent run.
- Swag Labs has no API and no source code I can reach, so every automated test against it is a browser test. The
  plan can still name lower-layer test cases, so the gap is visible, but this repository cannot write them.
- The accessibility gate scans the page a test ends on, not every page it passes through.
- The healer trusts triage's verdict. If triage calls a product bug a test defect, the healer is told to stop when it
  sees the app is wrong, and the gates stop a weakened test, but a person reading the pull request is the real check.

## Setup

Requirements: Node 22.18 or newer (it runs the TypeScript unit tests directly).

```bash
npm ci
npx playwright install chromium
npm run check      # types, lint, unit tests
npm run doctor     # config, documents, browser, the app, credentials
```

`doctor` checks a checkout before any agent is started. It is the first thing to run after pointing the shell at a
new app.

**Claude.** Pick one, and save it as a secret on an environment named `POC` (Settings > Environments):

- (a) A Claude Pro or Max subscription. Run `claude setup-token` and save the result as `CLAUDE_CODE_OAUTH_TOKEN`.
  This is what the demo uses. It is meant for personal use, so a team should use option (b).
- (b) An API key, saved as `ANTHROPIC_API_KEY`.

Every role runs on its tier: Fable for the roles that decide (the reconciler, the code reviewer, the triager), Opus
for the roles that do the work, Sonnet for the roles that read and report, each with a fallback for an account
without that model. [docs/AGENT-RULES.md](docs/AGENT-RULES.md) has the list and the reasons. `tiers` in
`qa.config.json` changes a tier's model; `models` picks one per role, and its `*` entry, like the repository
variable `QA_AGENT_MODEL`, puts every role on one model (for example `{ "*": "haiku" }` for a proof of concept).
Haiku is cheaper per token, but on the role that writes code it took six times longer and many more edit-and-run
loops, so it is not cheaper per run.

**Repository settings.**

- Settings > Actions > General > Workflow permissions: allow GitHub Actions to create pull requests.
- Create an environment named `TRACKER`. For GitHub issues alone it needs nothing in it.
- Create the labels `qa-pipeline`, `qa-generate` and `qa-test-first`. The pipeline creates `qa-analyzed` and
  `qa-needs-info` itself the first time it needs them. What each label does is in
  [docs/OPERATIONS.md](docs/OPERATIONS.md).

### Jira

1. **Credentials.** On the `TRACKER` environment, add the variable `JIRA_BASE_URL`
   (`https://your-site.atlassian.net`) and the secrets `JIRA_EMAIL` and `JIRA_API_TOKEN` (an API token from
   id.atlassian.com, for an account that can read the project's tickets and comment on them).
2. **A token for Jira to call GitHub.** Create a fine-grained personal access token for this repository only, with
   **Contents: read and write** (that is what `repository_dispatch` needs). It goes in the Jira rules below and
   nowhere else.
3. **Two Automation rules** (Project settings > Automation), one per label:
   - Trigger: **Field value changed**, field *Labels*. Condition: **Labels contains** `qa-pipeline`.
   - Action: **Send web request**
     - URL: `https://api.github.com/repos/<owner>/<repo>/dispatches`, method POST
     - Headers: `Accept: application/vnd.github+json` and `Authorization: Bearer <the token>` (mark it hidden)
     - Body (custom data): `{"event_type": "qa-analyze", "client_payload": {"source": "jira", "ref": "{{issue.key}}"}}`

   The second rule is the same for the label `qa-generate`, with `"event_type": "qa-generate"`. A third, so
   answers re-run the analysis: trigger **Issue commented**, condition **Comment body starts with** `/qa-answer`,
   and the same request as the first rule.
4. **Acceptance criteria in a custom field?** Name it in `qa.config.json` under `jira.fields`, for example
   `{ "Acceptance criteria": "customfield_10035" }`. It is read along with the description.

To run the test-first way, add the `qa-test-first` label to the ticket as well.

## Running it

**From a ticket.** Add `qa-pipeline` to a GitHub issue (the "QA requirement" template helps) or a Jira ticket. Read
the analysis that comes back. If it stopped on a question, answer in a comment that starts with `/qa-answer` and
it runs again by itself. If you agree with the plan, add `qa-generate`. Each job also writes its result to the
run's summary page.

**By hand.** Actions > QA analysis (or QA tests) > Run workflow, with the source and the issue number or ticket key.

**From a pull request.** Add `qa-pipeline` to a pull request from this repository. The change itself is the
requirement: its description, files and diff. The analyst derives the behaviour the change gives a user, the same
stages follow, and the generated tests are opened against the pull request's own branch. With `app.previewUrl` set,
the tests run against the preview of that change.

**Locally.** With the Claude Code CLI signed in (`claude` then `/login`), one of the two tokens in your
environment, or a provider's settings in `QA_PROVIDER_ENV`. `npx agentic-qa --help` lists every command (in this
repository `npm run pipeline --` is the same thing). It exits 0 when done, 1 when a stage or a check failed (the
last line says why), and 2 when the command line was wrong.

```bash
# The analysis only: requirements, technical review, plan, score. Prints the report; posts it too when the source is a tracker.
npx agentic-qa analyze --source jira --ref SHOP-12
npx agentic-qa analyze --title "Sort products" --text "As a shopper I want to ..."

# Both halves, start to finish. Start from a clean working tree: the scope gate reads git status.
npx agentic-qa all --title "Sort products" --text "As a shopper I want to ..."
npx agentic-qa all --test-first --file requirement.md

# The suite, with the configured command, signed in first when the project needs it. Arguments go to Playwright.
npx agentic-qa suite
QA_PERSONA=problem_user npx agentic-qa suite --grep @REQ-1

# After a failed run: classify the failures in test-results/results.json
npx agentic-qa triage

# One task per layer under the ticket, from the plan in qa-run/ (GitHub sub-issues, Jira subtasks)
npx agentic-qa tasks --dry
npx agentic-qa tasks --layers component,manual

# Which ticket each test exists for, and how it did in the last run; also as JUnit, Xray or TestRail
npx agentic-qa coverage
npx agentic-qa coverage --export junit
```

A local run leaves its documents in `qa-run/` (request, requirements, technical review, strategy, analysis, gate
report, reviews, `pull-request.md`) and the generated tests in your working tree. Each new requirement starts from
an empty `qa-run/`. A requirement given with `--text` or `--file` uses the key `REQ-0`. A local run posts its
analysis to the ticket when the source is a tracker, but never an outcome for the tests: there is no pull request to
point at.

To run the suite as another persona, set `QA_PERSONA`. The pipeline hands it to the suite under the variable the
suite reads (`personas.envVar` in `qa.config.json`; `SAUCE_USER` here, so `SAUCE_USER=problem_user npm test` still
works). `BASE_URL` overrides the address in `qa.config.json`.

### Writing the ticket

If you know what you want but do not write tickets, give the ticket writer a sentence. It reads the product brief
and the existing tests, opens the app to see what is there today, and writes the story, Given / When / Then
criteria, assumptions, what is out of scope, a risk rating and the technical notes described above, checked against
the repository. It asks the questions it cannot settle (and only blocks on one when a wrong guess would make the
ticket worthless), checks the open tickets for duplicates, and shows you a preview. It files the ticket only when you
say yes. It adds `qa-pipeline` itself only when the ticket is ready and `autoRun.analysisWhenWriterFiles` is on;
otherwise you add it when you are happy.

```bash
npx agentic-qa draft --text "I want shoppers to save a wishlist" --source github
npx agentic-qa draft --file wish.md --answers answers.md --yes
```

Without a terminal it stops after the preview; `--yes` files it. Jira tickets cannot be created yet, so use
`--source github` (the default prints the ticket instead). The preview is saved as `qa-run/draft.md`.

### Talk to it first

`draft` writes the ticket from a sentence and asks only what it cannot settle. `intake` is the longer version, for
a wish that is still fuzzy. It runs the safety screen on the wish, then the skeptic and the analyst ask what they
would otherwise guess, at most `intake.maxQuestions` a round (5 by default) and in at most `intake.maxRounds` rounds
(3 by default). Press Enter to accept the assumption shown under a question, type an answer, or type `skip` to leave
it open. The skeptic usually lists more than the cap; the rest are taken as assumed, shown to you, and marked as
"not asked" on the ticket, so nothing is settled silently. Then the ticket
writer produces the ticket from the wish and everything you said, and it goes on the ticket under "Questions and
answers", so the analysis in CI finds the answers and does not ask them again.

```bash
npx agentic-qa intake
npx agentic-qa intake --text "Shoppers can save a wishlist" --source github --rounds 2
npx agentic-qa intake --file wish.md --dry
```

Nothing is filed without your yes at "File this ticket? (yes/no)". `--yes` skips only that question, never the safety
screen, and `--dry` goes through everything and files nothing. The agents never see the terminal: they are handed
text, and nothing in the loop can write to the repository. The whole conversation is saved as `qa-run/intake.md`.
It exits 0 when it ran its course, whether or not you filed, and 2 when the safety screen stopped it. With `--ref`,
`intake` is still the CI stage that reads a ticket in.

## Use it from Claude

`npm run mcp` starts the pipeline as an MCP server over stdio, so Claude Desktop or Claude Code can draft a ticket,
run an analysis or answer "where is everything?" in a conversation. No tool starts a GitHub workflow or adds a label.

| Tool | What it does | Runs agents |
|---|---|---|
| `qa_draft_ticket` | The ticket writer. Returns the preview; with `file: true` (and `source: "github"`) it files the issue, without labels, and says which labels to add | yes |
| `qa_intake_start`, `qa_intake_answer` | The intake conversation, a step per call: the safety screen and the first questions, then the next questions or the drafted ticket. The session lives in the server's memory. Nothing is filed | yes |
| `qa_intake_file` | Files the ticket a session drafted, on `source: "github"`, without labels. Call it only after the person has said yes | no agent, but it writes |
| `qa_analyze` | The analysis for a wish given as text, or for a ticket (`source` and `ref`): requirements, technical review, plan and score. Returns the analysis markdown and posts nothing on the ticket. Takes several minutes | yes |
| `qa_coverage` | The traceability map, as `npm run coverage` | no |
| `qa_history` | Run history totals and the newest runs, read from `origin/qa-history` in your clone (`git fetch origin qa-history` first) | no |
| `qa_doctor` | The preflight check, as `npm run doctor` | no |
| `qa_status` | Open issues with a pipeline label and the stage each is at, and open pull requests from the pipeline. Needs `gh` signed in | no |

The two agent-backed tools spend the Claude plan or API budget of whoever runs the server, the same as a local run,
and leave their files in `qa-run/`. They run one at a time. Every tool checks its input before anything runs; a
ticket reference has to be an issue number or a Jira key.

**Claude Code**, from anywhere:

```bash
claude mcp add agentic-qa -- node /path/to/agentic-qa-playwright/agents/mcp.ts
```

**Claude Desktop**, in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "agentic-qa": {
      "command": "node",
      "args": ["/path/to/agentic-qa-playwright/agents/mcp.ts"]
    }
  }
}
```

Inside this checkout, Claude Code needs no `claude mcp add`: `.mcp.json` at the root registers the server as a
project server, and Claude Code asks once whether to use it.

Node 22.18 or newer runs the TypeScript directly. The server finds the repository from its own path, so it does not
matter where the client starts it. For GitHub issues it uses `gh` as you are signed in; for Jira, put the three
`JIRA_*` variables in the server's `env`.

## How the agents are tested

Three layers, from cheapest to dearest.

- **Unit tests** (`npm run test:unit`, part of `npm run check`) cover everything that is code: the gates' parsing, the
  plan score, the verdict rules, the technical checks, the report shapes, the MCP server's input checks (and a
  smoke test that starts it and speaks MCP to it over stdio). No agent is called.
- **Evaluations** (`agents/evals/`) cover what the agents decide. Each case in `cases/` is a canned input for one
  stage (the ticket writer, the analyst or the technical reviewer) with checks written in code against the stage's
  structured answer: a vague wish must produce a blocking question; a clear one must give at least one negative
  criterion and no blocking question; a wish for something the shop already has must come back with `built` true,
  and one for something it does not, false; a duplicate of an open ticket must be named; contradictory criteria must
  be asked about; criteria already on a ticket must be kept with their numbers; a technical review may only name
  tests and tickets that exist.

  ```bash
  npm run evals -- --dry          # the checks against hand-made answers in fixtures/. No agent, runs in a second
  npm run evals                   # every case through the real agent. Spends the plan or API budget
  npm run evals -- --repeat 3     # each case three times: the agents are not deterministic, so a rate means more
  npm run evals -- --case vague-wish
  ```

  It prints a pass rate per stage and per case, with the failed checks, and the agent cost from the ledger. It exits
  1 when a case fails. The dry run is part of the unit tests, together with tests that change one thing in each
  recorded answer and show the checks catch it.
- **The pipeline's own runs.** The run history on the `qa-history` branch shows, run by run, how often the gates
  passed and the review approved first time.

## Try the demo

Sorting the product list was deliberately left out of the baseline suite, which made it a good first requirement:

> **Sort products.** As a shopper I want to sort the product list by name or price so I can find what I want faster.

Open something like it as an issue, add `qa-pipeline`, and read the analysis that comes back: the assumptions the
analyst made, the technical review, which test cases the critic's checklist added, and the plan score. Then add
`qa-generate` and read the pull request: the gate report, the sensitivity table (Swag Labs' broken accounts break
sorting, so the new tests should catch them), and the reviewer's answer per criterion.

For test-first, try something the shop does not have:

> **Search products.** As a shopper I want to search the product list by name so I can find an item without scrolling.

Choose "No, write the tests first". The analysis comes back with a contract for a search box that does not exist,
and the pull request with tests that fail, for the right reason, until someone builds it.

## Repository layout

| Path | What it holds |
|---|---|
| `qa.config.json` | The app's name and URL, where its brief and conventions are, the writable folders, `minPlanScore`, `stabilityRuns`, sensitivity targets, accessibility, auto-run, models per role, Jira fields |
| `docs/product-brief.md` | What the app does, its accounts and its quirks. The agents' only product knowledge besides the browser |
| `docs/test-conventions.md` | The rules the suite follows, including the two kinds of expected failure. The engineer writes to them and the reviewer checks against them |
| `docs/test-design.md` | Short notes on choosing a design technique and a test level, used by the strategy agents |
| `docs/ARCHITECTURE.md`, `docs/OPERATIONS.md` | How it fits together, and how to run it day to day |
| `workflows/` | The agentic workflow in general, not tied to QA: the shape, how to test a system with agents in it, a seven-minute demo script, and a five-minute demo of the live dashboards |
| `agents/cli.ts` | Runs one stage, a half (`analyze`, `tests`) or everything (`all`) |
| `agents/flow.ts` | The local intake and analysis flow, shared by the CLI and the MCP server |
| `agents/stages.ts` | The pipeline, one function per stage, the verdict rules and the reports to the ticket |
| `agents/gates.ts` | The quality gates |
| `agents/mcp.ts` | The MCP server (`npm run mcp`) |
| `.mcp.json` | Registers that server with Claude Code for this checkout |
| `agents/draft.ts` | The ticket writer (`npm run draft`) |
| `agents/intake.ts`, `agents/lib/intake.ts` | The intake conversation (`npm run intake`): the terminal side, and the question rounds, replies and transcript behind it |
| `agents/screen.ts`, `agents/lib/safety.ts` | The safety screen: the screener agent and the stage that saves `qa-run/screening.json`, and the fixed rules |
| `agents/triage.ts`, `agents/heal.ts` | Failure triage and self-healing for a regression run |
| `agents/coverage.ts`, `agents/doctor.ts`, `agents/history.ts` | The traceability map, the preflight check, the run history |
| `agents/lib/history.ts`, `agents/lib/history/` | The run history: the pipeline entries and their page, then the test-level rows (`tests`), the aggregates (`stats`), the shared page pieces (`html`) and the summary and project pages |
| `agents/perf.ts`, `agents/lib/perf/` | The performance gate (`npm run perf -- run`): routes, the shared browser, Lighthouse, budgets and regressions, the analyst and its checker, the `qa-perf` page, and `prove` |
| `fixtures/perf-setup.ts` | How the performance gate signs in before it audits |
| `agents/migrate.ts`, `agents/lib/migrate/` | The Selenium migration (`npm run migrate`): inventory and plan, the settings renderer, the wave runner, the parity check, the rules, the gates, the report |
| `agents/evals/fixtures/selenium-shop/` | A small Python, pytest and Selenium project for Swag Labs: what the migration is proven on |
| `agents/sources/` | One adapter per tracker (GitHub, Jira) and the markdown/ADF conversion for Jira |
| `agents/prompts/` | One instruction file per role, the saboteur's (`saboteur.md`) among them |
| `agents/lib/` | The agent runner and its permissions, the schemas, the plan score, the technical checks, keys and labels, markdown rendering, the run folder |
| `agents/test/` | Unit tests for the pipeline itself (`npm run test:unit`) |
| `agents/evals/` | The agent evaluations: canned cases, their checks, and recorded answers for the dry run (`npm run evals`) |
| `tests/`, `pages/`, `fixtures/` | The Playwright suite: specs, page objects, the shared `test` fixture and personas |
| `.github/workflows/` | `qa-analysis.yml` and `qa-tests.yml` (the two halves), `regression.yml` (suite, triage, bugs, healing), `qa-history.yml` (run history), `perf.yml` (the performance gate, on demand), `pages.yml` (both dashboards as one GitHub Pages site) |
| `.github/actions/setup/` | Shared setup steps for the jobs |
| `bin/agentic-qa.js` | The command line, which a project with the engine installed runs as `npx agentic-qa` |
| `templates/host/` | What `npx agentic-qa init` writes into a project: the config, the documents, the caller workflows |
| `agents/init.ts`, `agents/survey.ts` | Setting a project up, and the surveyor that reads an existing suite |
| `agents/lib/suite.ts`, `agents/lib/fault.ts`, `agents/lib/export.ts` | Running the suite as configured, fault injection, exports for test management tools |
| `agents/lib/sabotage.ts` | Checking the saboteur's faults, and the verdict per fault and per criterion |
| `fixtures/fault.ts` | The fixture that applies a fault from the sensitivity gate to every page |
| `.github/ISSUE_TEMPLATE/requirement.yml` | The "QA requirement" issue template |

## Install it in your project

> This section documents how the engine is designed to be reused. The code is not licensed for use: ask me first
> (see [License](#license)).

The engine is a package. A project that has a Playwright suite installs it, runs `init`, and from then on its own
workflows call the engine's with `uses:`. Nothing about Swag Labs comes along: the prompts, the gates and the
workflows are generic, and the project's config says the rest.

```bash
npm install --save-dev github:Beherrit/agentic-qa-playwright     # pin a tag once you depend on one
npx agentic-qa init        # qa.config.json, docs/, the four caller workflows, the issue form, .mcp.json, fixtures/fault.ts
npx agentic-qa survey      # an agent reads the suite and drafts the brief, the conventions and the suite settings
npx agentic-qa doctor      # what is still missing, line by line
```

`survey` runs one agent over `package.json`, the Playwright config, the specs, page objects and fixtures, and
drafts `docs/product-brief.md`, `docs/test-conventions.md` and the `suite`, `personas` and `auth` sections of the
config. Every path and command it names is checked against the project before anything is written; `--yes` writes
the drafts, otherwise they stay in `qa-run/` for a person to read first. Then:

1. **Secrets.** An environment named `POC` with `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`, or for Bedrock or
   Vertex a single secret `QA_PROVIDER_ENV` holding the provider's variables as `KEY=value` lines (for example
   `CLAUDE_CODE_USE_BEDROCK=1` and `AWS_REGION=...`). An environment named `TRACKER`, empty for GitHub issues and
   pull requests, or holding the tracker's variables: `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`;
   `AZURE_DEVOPS_ORG_URL`, `AZURE_DEVOPS_PROJECT`, `AZURE_DEVOPS_PAT`; `LINEAR_API_KEY`, `LINEAR_TEAM`.
2. **Permissions.** Settings > Actions > General > Workflow permissions: allow GitHub Actions to create pull requests.
3. **Labels.** `qa-pipeline`, `qa-generate` and `qa-test-first`.
4. **Sign-in**, if the app needs more than a form. Point `auth.setup` at the command that saves a Playwright storage
   state (a setup project, usually) and `auth.storageState` at the file it writes. The suite and the agents' browser
   both start from it, so an app behind single sign-on is not a problem as long as the setup project can get in.
5. **Known-broken targets**, so the sensitivity gate has something to catch: environment variables that point the
   suite at an old build or a broken account, or a fault (an init script, routes to drop or answer) that breaks one
   behaviour of the current build for the length of a run. See [operations](docs/OPERATIONS.md).

Everything the config takes is in [operations](docs/OPERATIONS.md). The callers `init` writes are a few lines each;
a different CI system runs the same stages through `npx agentic-qa` (the analysis half is `analyze`, the test half is
`tests`), with artifacts only for the pull request step.

Tests written by the pipeline carry the requirement and the criterion as tags, so the traceability map, and the
JUnit, Xray and TestRail exports of it, work in any project that keeps the convention.

## License

Copyright (c) 2026 Lawrence Moran. All rights reserved. The source is public so it can be read and evaluated;
using, copying or redistributing it needs my written permission. See [LICENSE](LICENSE).

Lawrence Moran, QA engineer.
