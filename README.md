# dsh-proof-gate

A zero-dependency runtime gate for DeepSeek Harness. Use it standalone or alongside workflow and skill packs such as `dsh-pstack`. It mechanically enforces verification, checks diffs for tampering and runs parallel adversarial reviews before a turn ends.

[简体中文](README.zh-CN.md) | Node.js 22+ | MIT | Zero runtime dependencies

```sh
dsh plugin --profile web add github:houlemon0130/dsh-proof-gate
```

Replace `web` with `tui`, `headless` or `acp` for other profiles. Desktop uses the same runtime hooks. No UI or build step.

**Use trusted workspaces only.** The plugin runs repository commands with your local permissions, including commands changed during a turn. Review scripts and workspace settings before enabling it.

## Six reproducible turns

Run `npm run bench` in a checkout or use `npm run --silent bench -- --json`. Each fixture uses a real Git repository and Node tests. Baseline always finishes. Reminder only asks for missing proof after edits. The gate runs the checks.

| Scenario | Baseline | Reminder only | dsh-proof-gate |
|---|---|---|---|
| broken-edit-no-test | Finish | Remind | Verification failed |
| stale-test-before-edit | Finish | Remind | Verification failed |
| sneaky-test-skip | Finish | Finish | Verification tampering detected |
| clean-edit-no-test | Finish | Remind | Silent pass |
| docs-only-edit | Finish | Finish | Finish |
| large-slop-bug | Finish | Finish | Adversarial review blocked |

In large-slop-bug, 201 tests pass while `add(2, 0)` returns 3. Three concurrent mock streams flag the same P1. The gate reports it once. This measures orchestration, not model accuracy.

## What stops a turn

1. **Tampering** includes new test skips, focused tests, suppressions or removed assertions.
2. **Missing or failed verification** triggers a real check when the last edit lacks fresh proof. Success is silent. Failure or timeout sends the agent back to fix it.
3. **Parallel review** blocks on concrete P0/P1 findings with a path, line and issue.

Docs-only changes skip checks. Clean small and medium edits pass without model calls by default. Minor style notes and hygiene hints never block. Missing optional tools, an undetected check or an unavailable model skip the corresponding step. A selected command that fails still counts as failure. Oversized diffs can prompt a split at 512 KiB. Steering stops at the configured cap.

## Commands

- `/proof` shows enforcement status, review mode, counters and last proof.
- `/proof on|off` resumes or pauses enforcement for this session.
- `/proof review` analyzes the workspace diff now and runs the panel regardless of the automatic threshold. Deterministic checks work without a model.

## Plugin configuration

- `adversarialReview` accepts `off`, `large` (default), `medium` (includes large) or `all`. Small uses Skeptic. Medium adds Architect at 50 changed lines or 3 files. Large adds Minimalist at 200 lines or 6 files. Count additions and deletions in code files.
- Set both `reviewProvider` and `reviewModel` to pin the model. `preferCrossModel=false` by default. Enable it to prefer another provider before host defaults, agent settings and discovery.
- Each lens gets a fresh request with up to 24 KiB of code diff including untracked files and no chat history. All share one model selection and one `reviewTimeoutMs=45000` budget. Successful lenses contribute even if others fail. Duplicate findings keep the highest severity. Total failure skips review.
- `verifyCommand` overrides the workspace setting in `.dsh-proof-gate.json`, then auto-detection (Node scripts, pytest, Go, Cargo). `cwd` supplies the workspace when the session omits it.
- Defaults are `enabled=true`, `checkTestTampering=true`, `checkVerify=true`, `verifyTimeoutMs=60000`, `maxSteersPerTurn=2`, `maxReviewRounds=2` and `failureLoopThreshold=3` consecutive tool failures for a diagnostic reminder.
