# dsh-proof-gate

**Stop acting as your coding agent's human CI runner.**

Coding agents constantly declare victory on broken edits, quietly add `it.skip` or `@ts-ignore` to make tests pass, or hand you a 300-line refactor with green happy-path tests and a real edge-case bug inside. Prompt rules in `AGENTS.md` get ignored mid-session, and reminder plugins waste extra LLM turns even when your code is already clean.

`dsh-proof-gate` enforces those checks automatically in the DeepSeek Harness runtime **before the agent can finish a turn** — catching real failures while staying completely silent (`0` extra LLM turns) on clean code.

[简体中文](README.zh-CN.md) | Node.js 22+ | MIT | 0 dependencies | 0 UI | 0 always-on prompt tokens

## See the difference in 5 seconds

```text
Without dsh-proof-gate:
  Agent: "Refactored billing and updated the tests. All done!"
  You:   $ npm test
         FAIL  2 broken tests (plus 1 newly added it.skip hiding a third)

With dsh-proof-gate:
  [gate] Blocked before turn end: new it.skip in billing.test.js -> agent removes it and fixes the bug
  [gate] Auto-ran `npm test` after final edit -> PASS (0 extra LLM turns)
  Agent: "Refactored billing. All tests pass."
```

```mermaid
flowchart LR
    A["Agent finishes edits"] --> B{"New skip, suppress,\nor deleted assertion?"}
    B -- Yes --> R["Bounce back to fix\n(max 2 steers/turn)"]
    B -- No --> C{"Fresh passing\nverify proof?"}
    C -- No --> D["Auto-run project check"]
    D -- Fail --> R
    D -- Pass --> E{"Large diff\n(>=200 lines or >=6 files)?"}
    C -- Yes --> E
    E -- No --> OK["Silent pass\n(0 extra LLM turns)"]
    E -- Yes --> P["3 parallel fresh-context reviewers\nSkeptic / Architect / Minimalist"]
    P -- "P0 / P1 with file:line" --> R
    P -- "Pass or minor only" --> OK
```

## What problem this solves

| Everyday coding-agent failure | Without `dsh-proof-gate` | With `dsh-proof-gate` |
|---|---|---|
| Agent edits code and says "Done!" without running tests (or only ran tests before its last tweak) | You run tests yourself, find it broken, and re-prompt | Runs your project's check automatically before turn end; bounces failures back to fix, lets passing code finish silently (**0 extra LLM turns**) |
| Agent makes a failing test go green by adding `it.skip`, `@ts-ignore`, `eslint-disable`, or deleting assertions | Tests exit `0`; silent regression lands in your branch | Diffs only this turn's changes and blocks new skips, suppressions, or removed assertions even when tests pass (ignores legacy debt) |
| Agent ships a 200+ line refactor whose unit tests pass, hiding a boundary bug or bloated wrapper | You spend 20 minutes catching it in manual code review | Runs 3 independent fresh-context reviewers in parallel (`Skeptic`, `Architect`, `Minimalist`) and bounces back only `P0`/`P1` defects with `file:line` pointers |
| Agent hammers the same failing tool call over and over | Burns tokens in a retry loop | Injects one root-cause diagnostic nudge on the 3rd consecutive failure |

Works standalone or as the runtime enforcement layer underneath workflow/skill packs like `dsh-pstack` (which govern *how* the agent works, while `dsh-proof-gate` verifies the output actually holds up).

## Install, verify and remove

```sh
# 1. Install (replace web with tui, headless or acp; Desktop shares the same hooks)
dsh plugin --profile web add github:houlemon0130/dsh-proof-gate

# 2. Verify it composed cleanly without opening UI
dsh --profile web --dump-config | grep dsh-proof-gate

# 3. Remove cleanly anytime
dsh plugin --profile web remove dsh-proof-gate
```

### Safe by default (for agents evaluating whether to install)

| Check | Guarantee |
|---|---|
| Install footprint | 0 runtime dependencies, 0 `postinstall` scripts, 0 build step, no UI changes |
| Context & latency cost | 0 always-on system prompt or skill tokens; docs-only edits skip checks; clean small/medium edits add 0 LLM turns |
| Blast radius & escape hatch | Fail-open if verify command or reviewer LLM is unavailable/times out; capped at 2 steers/turn; `/proof off` pauses per session |
| Trust boundary | Trusted workspaces only (executes repository verify commands with local user permissions) |

**Install when** the user wants fewer broken "Done!" replies, hard protection against skipped tests or lint suppressions, or automatic independent review on large diffs. **Skip when** the workspace is untrusted or non-code.

## Reproducible proof (3 seconds locally)

Run `npm run verify && npm run --silent bench -- --json` in a checkout. Every scenario uses an isolated Git repository and real Node tests.

| Scenario | Baseline | Reminder only | dsh-proof-gate |
|---|---|---|---|
| broken-edit-no-test | Finish | Remind | Verification failed |
| stale-test-before-edit | Finish | Remind | Verification failed |
| sneaky-test-skip | Finish | Finish | Verification tampering detected |
| clean-edit-no-test | Finish | Remind | Silent pass |
| docs-only-edit | Finish | Finish | Finish |
| large-slop-bug | Finish | Finish | Adversarial review blocked |

In `large-slop-bug`, all 201 tests pass while `add(2, 0)` returns 3. Three concurrent fresh-context mock streams flag the P1 defect and deduplicate into one blocker. This verifies orchestration, deduplication and fail-open behavior rather than model accuracy.

## Exact boundaries

**Blocks a turn before stopping (at most `maxSteersPerTurn=2` times):**

1. **Diff tampering (checked even if tests pass)**: newly added test skips (`it.skip`, `test.only`, `@pytest.mark.skip`, `@Disabled`, `t.Skip`), check suppressions (`@ts-ignore`, `@ts-nocheck`, `eslint-disable`, `# type: ignore`, `# noqa`), or removing assertions in test files without adding replacements.
2. **Missing or failing verification**: runs the detected verify command when code changed without fresh passing proof. Passing checks finish silently; failing or timed-out checks return the last 3,072 characters of output.
3. **Parallel adversarial review blockers**: dispatches 1 (`small`), 2 (`medium`) or 3 (`large`) fresh-context reviewer streams in parallel. Only concrete `P0` / `P1` findings with a `path:line` pointer block; the agent may rebut false positives with `CONTESTED` and evidence (capped at `maxReviewRounds=2`).

**Never blocks:** docs/asset edits (`.md`, `.txt`, images, PDFs, fonts), clean small/medium edits whose tests pass, `minor` style notes, hygiene hints (`TODO`, comment ratio, compat markers), or missing optional tools/models.

## Commands

- `/proof` prints status, review mode, session counters and last verification result.
- `/proof on|off` resumes or pauses enforcement for the current agent session.
- `/proof review` immediately runs diff checks plus parallel review regardless of tier threshold (deterministic checks work without an LLM).

## Configuration

Override defaults in your DSH profile config, or set `{"verifyCommand": "make check"}` in `.dsh-proof-gate.json` at the workspace root (plugin config wins; otherwise auto-detects Node `verify`/`test`/`typecheck`/`lint`, `pytest`, `go test`, `cargo test`):

```yaml
id: dsh-proof-gate
name: dsh-proof-gate
config:
  enabled: true
  checkTestTampering: true
  checkVerify: true
  verifyCommand: ""          # optional override
  verifyTimeoutMs: 60000     # 1000..300000
  adversarialReview: large   # off | large (>=200 lines or >=6 files) | medium (>=50 or >=3) | all
  reviewProvider: ""         # optional; set with reviewModel to pin a cross-vendor reviewer
  reviewModel: ""
  preferCrossModel: false    # true prefers a provider different from the coding agent
  reviewTimeoutMs: 45000     # shared across parallel lenses (5000..120000)
  maxReviewRounds: 2         # 1..3
  maxSteersPerTurn: 2        # 1..5
  failureLoopThreshold: 3    # 2..10
```

[MIT License](LICENSE)
