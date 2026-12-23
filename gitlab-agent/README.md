# GitLab QA agent

A developer opens or updates an MR. A separate GitLab.com pipeline checks coverage and proposes tests in the application repository. A verified draft targets the feature branch. On merge, the agent reapplies the test additions to the target, runs them again, then updates the same companion MR for human review. The agent never merges either MR. The developer pipeline can continue even when QA fails.

## Try it locally without credentials

Use Node 26, npm, Git and tar. From this folder run

```sh
npm ci --ignore-scripts
npm run check
npm ci --prefix demo
node demo/node_modules/@playwright/test/cli.js install chromium
npm run demo
```

On Linux use `install --with-deps chromium` if browser libraries are missing. The demo uses port 4173 and a [fixed model response](test/fixture.ts). It installs dependencies in disposable directories. Changing free delivery from `>= 50` to `> 50` charges $5 instead of $0. Each unit, API and Playwright test must pass, catch the incorrect fee and pass again. The automated suite also tries an insufficient $51 check and confirms it blocks publication.

To inspect a pilot feature branch without running the app or calling AI, use

```sh
npm run inspect -- /path/to/pilot origin/main 12345678
```

This reads committed HEAD and its merge base. The last argument selects a settings key. Adjust `roots` for monorepos.

## Pilot setup

1. Put this folder's **contents** at the root of a private GitLab.com project, including [.gitlab-ci.yml](.gitlab-ci.yml) and both lockfiles. Protect its default branch. Use isolated ephemeral Linux Docker runners. No privileged containers, host Docker socket or Docker-in-Docker needed. The agent project runs its own tests on pushes and MRs.
2. In [projects.json](projects.json), replace `12345678` with the pilot's numeric GitLab project ID. Set `target` to the pilot default branch. Keep `mode` at `analysis`. Limit access to trusted pilot contributors who can start the downstream pipeline on the protected ref. Restrict inbound access to the pilot, disable pipeline variable overrides, and keep unrelated projects in separate trust boundaries.
3. Set the masked, protected variables below in the agent project. Use the exact environment scopes. Avoid inherited wildcard secrets. Confirm that the pilot permits sending selected code and MR text to the provider.
4. Copy the job in [consumer.yml](consumer.yml) into the pilot's root `.gitlab-ci.yml`. Change the downstream path and branch. The root workflow must allow MR events and pushes to the default branch. Keep a job in a normal stage as well as the trigger in `.pre`.
5. Open a small same-project MR. Follow the downstream link to the suggest job. Read `.qa/review.json` for detected tools, review findings, sampled coverage, gaps and token usage. Verify paths and commands with a developer.
6. Switch to `verify` once the app can run from a fresh checkout. Check `.qa/proposal.json` in suggest and `.qa/results.json` in execute. The first failed check stops execution. Agent project maintainers can download private artifacts for three hours, subject to GitLab retention settings.
7. Switch to `publish` to permit writes. Reserve `qa-agent/*` for the bot and allow it to force push with a lease on those branches only. Test on a disposable project before rollout.

| Agent project variable | Environment scope | Purpose |
| --- | --- | --- |
| `QA_READ_TOKEN` | `qa-read` | Pilot read access, e.g. Reporter with read_repository and read_api |
| `CODEX_API_KEY` | `qa-ai` | Noninteractive Codex CLI access to selected models |
| `QA_WRITE_TOKEN` | `qa-write` | Only for publish mode, e.g. pilot Developer with api and write_repository |

Use trusted internal MRs only. The agent checks project IDs, rejects forks and its own MRs, and rechecks the revision before writing. Generated code, package scripts and application code run in a separate job with limited subprocess environment and UID 1000 when the runner starts as root. They can use the job network and falsify test reports. Restrict egress and use disposable data. Keep production credentials, protected services and shared shell runners out of the execution job.

## Readiness across multiple products

Each eligible MR pipeline produces a **readiness** job. Download `.qa/readiness.html` and open it locally. The report works offline. Select a source, caller or check to inspect the paths, line numbers, Page Object and mutation outcomes. The demo writes the same report after `npm run demo`. Analysis mode can identify gaps without a working app. It cannot mark a check as passed.

Solid arrows run from importer to dependency. Dashed lines identify the behavior a new test targets. A passing test does not certify every related file. The scanner reads direct, relative JS/TS imports, re-exports and literal require or dynamic import calls. It skips aliases, external packages, service calls and transitive edges. It samples at most 2,000 files, 12 MB total and 250 KB per file. Unresolved relative imports and partial scope appear in the map. No additional model calls are made.

The demo also creates `.qa/portfolio.html` with five illustrative MRs. Only the Checkout !31 example uses measured test results.

For a shared QA queue across the 22 products, use these steps.

1. Give each application an entry keyed by its numeric ID in `projects.json`. Optionally set `name` for a product label. Copy the trigger into each pilot. Tokens named `QA_READ_TOKEN_<id>` and `QA_WRITE_TOKEN_<id>` take precedence over shared credentials. Keep them scoped to qa-read and qa-write respectively. Use this setup only for projects with a shared trust boundary. Agent project Developers can download all readiness summaries, including file paths, MR titles and findings.
2. Give the agent project a masked protected `QA_PORTFOLIO_TOKEN` scoped to `qa-portfolio` with read_api permission and sufficient access to list open MRs in all participating projects and read agent pipelines, jobs and artifacts. Create a GitLab pipeline schedule on the protected default branch, for example every 30 minutes. No inputs are required. The schedule only reads GitLab data.
3. Open the scheduled portfolio job's `.qa/portfolio.html`. Filter by product, status, title, MR number or changed file. The snapshot places blockers first. Missing permissions produce a warning and fail the schedule while preserving the partial snapshot. A missing, mismatched or expired summary never counts as passing.

The queue matches project ID, MR IID and current source SHA against pipeline names. It scans the latest 1,000 agent pipelines and up to 1,000 open MRs per project targeting the configured branch. A new run supersedes the previous result. Keep the pipeline naming convention in the YAML. The map expires after seven days and queue snapshots after one day, subject to GitLab retention settings. Raw private artifacts have shorter access windows. Review the GitLab rate limits and adjust schedule frequency for your volume.

## Understand the customer

A member is already signed in and trying to accomplish a task. Describe the goal, the state they start in and the outcome they should observe. The agent uses only scenarios the team supplies. It does not read real member accounts or telemetry.

1. Open [the member portal example](customers/member-portal.json). Its workflows are fictional. Copy it to `customers/my-product.json` in the agent project. Use lowercase letters, digits and hyphens for the filename.
2. Have Product and QA confirm the behaviors. Give each persona and journey a stable ID. Reference the relevant Jira key or approved rule in `reference`. Use synthetic scenarios and fixture names only. Never include identifying data, credentials, private support transcripts or secrets. The profile goes to the AI provider and readiness reports.
3. Map `paths` to repository-relative files or directory names without wildcards or trailing slashes. Add `"customerProfile": "my-product"` to the corresponding entry in `projects.json`. Omit this setting to leave the feature off. Run `npm run inspect -- /path/to/pilot origin/main 12345678` with your real project ID to check matches.
4. Review the readiness map. Expand a journey to see its goal and expected result. Selecting a linked gap shows available evidence. Search the queue by persona, journey ID or outcome. Run `npm run demo` for an illustrative member map at `.qa/member-journeys.html` and a measured shopper example at `.qa/readiness.html`.

The runner matches changed files and their direct importers, taking critical journeys first. It sends up to six matches and 3,600 bytes to the existing review call. Only linked journeys reach the writer and Sabo. Limits and omitted matches are reported for manual review. This uses additional prompt tokens without adding a model call. A profile change affecting a verified draft stops automatic replay until reviewed.

A journey needs passing evidence for its linked checks. References to existing tests and unrelated passes cannot clear it. Missing evidence flags human review and does not block the developer MR. A passing check demonstrates only the behavior exercised by that test. A priority label alone never grants release approval.

## Project conventions

The sample uses npm, Node's test runner and Playwright request tests. Change the settings to the pilot's actual tools. Remove unsupported layers. Commands are argument arrays. Substitute `{file}` for the generated test and `{report}` for a fresh JUnit file. Playwright receives `PLAYWRIGHT_JUNIT_OUTPUT_FILE`. Expected exit codes are 0 on success and 1 for assertion failure. Report the exact case title. Use a wrapper for other conventions.

For example, if Vitest already exists, replace `suites.unit` with

```json
{
  "dir": "src/__tests__",
  "suffix": ".test.ts",
  "command": ["node", "node_modules/vitest/vitest.mjs", "run", "{file}", "--retry=0", "--reporter=junit", "--outputFile={report}"]
}
```

- Detection uses tracked paths, configuration names and manifests. Select `"browser": "playwright"` if multiple frameworks are present. Ambiguity disables browser generation. The Selenium profile assumes JavaScript with node:test. Detection also covers Python, Java, .NET, Ruby and Go. Supply their images, commands and additional assertion rules before generation. This release checks JS/TS assertions.
- Build and serve the disposable copy, including for API tests. See [the Vite webServer](demo/playwright.config.js). Match Chromium installation in execute to the pilot Playwright version. Cypress needs its Linux libraries and a local server. Selenium needs a browser and driver. Supply a prepared runner image or wrapper as needed. A deployed URL alone cannot exercise the local fault.
- Setup runs before each case and phase. Each command has a four-minute timeout. Clean up child processes and isolate test data. Symlinks and submodules require custom checkout support. Deleted-only and out-of-scope changes skip AI. Coverage analysis samples nearby files and can miss existing tests.

## Model routing and token rules

Local code selects files, validates changes, runs tests, interprets JUnit and publishes. The orchestrator permits one call per role, with no AI repair loop or automatic escalation. It skips reading when there are no examples, skips generation when no gaps are actionable and uses no AI on replay.

| Role | Default | Effort | Max prompt bytes | Requested output tokens |
| --- | --- | --- | ---: | ---: |
| Reader | gpt-5.4-mini | low | 28,000 | 700 |
| Review and gap analysis | gpt-5.4 | medium | 28,000 | 1,200 |
| Writer | gpt-5.4-mini | low | 40,000 | 4,000 |
| Independent Sabo review and fault design | gpt-5.4 | medium | 36,000 | 1,200 |

Override `QA_SMALL_MODEL`, `QA_REASON_MODEL` and `QA_TOKEN_BUDGET` in qa-ai. Confirm model access first. The default is 140,000 reported tokens per pipeline including cached input and CLI overhead. Before calling, the agent checks prompt bytes plus requested output against remaining tokens. It debits actual input and output from Codex JSON events. Missing usage or excess spend stops processing. The CLI can exceed the requested output on a final turn. This is a stop rule between calls. Use provider spend controls as well. Each retry starts a fresh budget.

For another tool set `QA_AI_COMMAND` to a trusted executable in the agent image. It receives a prompt on stdin plus `QA_ROLE`, `QA_MODEL`, `QA_EFFORT` and optional `QA_AI_KEY`. Return a JSON object containing `text` (the stringified answer matching the prompt schema) and `usage` with numeric `input_tokens`, `output_tokens` and optional `cached_input_tokens`. Use a read-only provider configuration with tools disabled.

## Sabo and merge rules

The writer must reuse existing helpers, fixtures, selectors and Page Objects. Only new test files and new page files can be published. Sabo independently reviews them and designs a realistic literal or operator change per test on a line added by the MR. Each phase starts from a clean archive. The named test must pass, fail with an assertion on the changed copy, then pass again. Crashes, missing reports, skips and unrelated failures do not qualify. Human review and the normal project suite are still needed. A test can catch the chosen regression and miss others.

Only verified tests reach `qa-agent/mr-<iid>`. On an update the old draft stays until replacement tests pass. After merge the default-branch push must identify one matching merged MR. The agent checks that the prior test commit is based on the final feature SHA, reads the additions from Git, rechecks them and creates a single test-only commit on the merged tree. This also handles squash merges.

If the feature merges before verification finishes, the target advances during replay, the draft is edited or closed, or the push succeeds but the MR update fails, inspect the branch and pipeline manually. There is no background reconciler. Never merge a stale draft.

See [GitLab MR pipelines](https://docs.gitlab.com/ci/pipelines/merge_request_pipelines/), [downstream pipelines](https://docs.gitlab.com/ci/pipelines/downstream_pipelines/), [Merge Requests API](https://docs.gitlab.com/api/merge_requests/) and [Codex noninteractive mode](https://developers.openai.com/codex/noninteractive/).
