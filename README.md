# dsh-proof-gate

Zero-dependency mechanical verification, anti-cheat diff guard and parallel multi-lens adversarial review for DeepSeek Harness. Works standalone or as the runtime enforcement layer under skill and playbook packs such as `dsh-pstack`.

[简体中文](README.zh-CN.md) | Node.js 22+ | MIT | Zero runtime dependencies | Zero UI

## Quick evaluation for agents and developers

| Property | Value |
|---|---|
| Host & profiles | DeepSeek Harness (`web`, `tui`, `headless`, `acp`, `desktop`) |
| Footprint | 0 runtime dependencies, 0 `postinstall` scripts, 0 build step |
| Prompt & token overhead | 0 always-on system prompt tokens; 0 extra LLM turns on clean small/medium edits |
| Failure & escape hatch | Fail-open if verify command or reviewer LLM is unavailable; capped at 2 steers/turn; `/proof off` disables per session |
| Trust boundary | Trusted workspaces only (executes repository verify command with local user permissions) |

**Install when** the user wants deterministic post-edit test verification, blocking of newly introduced test skips / lint suppressions / deleted assertions, parallel independent review (`Skeptic`, `Architect`, `Minimalist`) on large diffs, or hard runtime enforcement beneath prompt-based workflows (`dsh-pstack`).

**Skip when** the workspace is untrusted or contains no code projects.

### Install, verify and remove

```sh
# 1. Install (replace web with tui, headless or acp)
dsh plugin --profile web add github:houlemon0130/dsh-proof-gate

# 2. Confirm composition without starting the UI
dsh --profile web --dump-config | grep dsh-proof-gate

# 3. Remove cleanly anytime
dsh plugin --profile web remove dsh-proof-gate
```

## Reproducible benchmark

Verify locally in under 3 seconds (`npm run verify && npm run --silent bench -- --json`). Each scenario uses an isolated Git repository and real Node tests.

| Scenario | Baseline | Reminder only | dsh-proof-gate |
|---|---|---|---|
| broken-edit-no-test | Finish | Remind | Verification failed |
| stale-test-before-edit | Finish | Remind | Verification failed |
| sneaky-test-skip | Finish | Finish | Verification tampering detected |
| clean-edit-no-test | Finish | Remind | Silent pass |
| docs-only-edit | Finish | Finish | Finish |
| large-slop-bug | Finish | Finish | Adversarial review blocked |

In `large-slop-bug`, all 201 tests pass while `add(2, 0)` returns 3. Three concurrent fresh-context mock streams flag the P1 defect and deduplicate into one blocker. This verifies orchestration, deduplication and fail-open behavior rather than model accuracy.

## Exact enforcement contract

**Blocks a turn before stopping (at most `maxSteersPerTurn=2` times):**

1. **Diff tampering (checked even if tests pass)**: newly added test skips (`it.skip`, `test.only`, `@pytest.mark.skip`, `@Disabled`, `t.Skip`), check suppressions (`@ts-ignore`, `@ts-nocheck`, `eslint-disable`, `# type: ignore`, `# noqa`), or removing assertions in test files without adding replacements. Pre-existing debt is ignored.
2. **Missing or failing verification**: if code changed without passing proof after the last edit, runs the detected verify command. Passing checks finish silently with 0 extra turns; failing or timed-out checks return the last 3,072 characters of output to fix.
3. **Parallel adversarial review blockers**: when enabled for the diff tier, dispatches 1, 2 or 3 fresh-context reviewer streams in parallel (`Skeptic`, `Architect`, `Minimalist`). Only concrete `P0` / `P1` findings with a `path:line` pointer block; the agent may rebut false positives with `CONTESTED` and concrete evidence (capped at `maxReviewRounds=2`).

**Never blocks:**

- Docs and asset edits (`.md`, `.txt`, images, PDFs, fonts).
- Clean small/medium edits whose tests pass (0 extra LLM calls by default).
- Minor style notes, hygiene advisories (`TODO`, comment ratio, compat markers), or unavailable optional services (fail-open).
- Repeated tool failures (3 consecutive errors on one tool inject a non-blocking diagnostic notice once).

## Commands

- `/proof` prints status, review mode, session counters and last verification result.
- `/proof on|off` resumes or pauses enforcement for the current agent session.
- `/proof review` immediately runs deterministic diff checks plus parallel review regardless of tier threshold (deterministic checks still run without an LLM).

## Configuration

Override defaults in the plugin entry inside your DSH profile config, or set `{"verifyCommand": "make check"}` in `.dsh-proof-gate.json` at the workspace root (plugin config takes precedence; otherwise auto-detects Node `verify`/`test`/`typecheck`/`lint`, `pytest`, `go test`, `cargo test`):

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
