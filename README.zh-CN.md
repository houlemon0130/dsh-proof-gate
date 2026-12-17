# dsh-proof-gate

DeepSeek Harness 的零依赖运行时门禁。可独立使用，也可搭配 `dsh-pstack` 等工作流或技能包。每轮结束前，插件按规则执行真实验证、检查差异中是否有绕过测试的改动，并行开展多视角对抗评审。

[English](README.md) | Node.js 22+ | MIT | 零运行时依赖

```sh
dsh plugin --profile web add github:houlemon0130/dsh-proof-gate
```

其他配置可将 `web` 换成 `tui`、`headless` 或 `acp`。Desktop 共用同一套运行时钩子，无需界面或构建步骤。

**仅在可信工作区启用。** 插件会以当前用户权限执行仓库命令，包括本轮刚改过的命令。启用前请检查脚本和工作区配置。

## 六个场景实测

在源码目录运行 `npm run bench`，或用 `npm run --silent bench -- --json` 获取 JSON。每个场景使用独立 Git 仓库和真实 Node 测试。无插件时直接结束，仅提醒模式在修改后缺少验证时提醒一次。

| Scenario | Baseline | Reminder only | dsh-proof-gate |
|---|---|---|---|
| broken-edit-no-test | Finish | Remind | Verification failed |
| stale-test-before-edit | Finish | Remind | Verification failed |
| sneaky-test-skip | Finish | Finish | Verification tampering detected |
| clean-edit-no-test | Finish | Remind | Silent pass |
| docs-only-edit | Finish | Finish | Finish |
| large-slop-bug | Finish | Finish | Adversarial review blocked |

在 large-slop-bug 中，201 个测试全部通过，但 `add(2, 0)` 返回 3。三路模拟评审并发指出同一处 P1，最终只报告一次。基准验证调度和合并逻辑，无法衡量模型准确率。

## 三类拦截

1. **篡改验证**。新增跳过测试、只跑指定用例、压制检查或删除断言等改动会触发拦截。
2. **验证缺失或失败**。最后一次修改后缺少有效证据时，插件自动补跑检查。通过就静默放行，失败或超时则要求修复。
3. **并行评审发现严重缺陷**。只有明确指出文件、行号和问题的 P0 或 P1 才会拦截。

纯文档修改跳过检查。默认情况下，验证通过且无篡改的小型和中型修改无需调用模型。轻微问题、风格建议和代码清理提示均不拦截。缺少可选工具、未识别出验证命令或模型不可用时跳过对应步骤。已选定的命令执行失败仍算失败。差异超过 512 KiB 时可能提示拆分，达到纠错上限后允许结束。

## 命令

- `/proof` 查看开关、评审模式、统计和最近一次验证记录。
- `/proof on|off` 恢复或暂停当前会话的门禁。
- `/proof review` 立即分析工作区差异并发起评审，不受自动评审门槛限制。没有模型也可执行规则检查。

## 插件配置

- `adversarialReview` 可选 `off`、`large`（默认）、`medium`（含大型）或 `all`。小型启用 Skeptic，达到 50 行或 3 个文件增加 Architect，达到 200 行或 6 个文件再增加 Minimalist。行数按代码文件新增和删除之和计算。
- 同时指定 `reviewProvider` 和 `reviewModel` 可固定模型。`preferCrossModel=false`，开启后优先选其他提供方，再依次尝试宿主默认值、智能体配置和可用模型。
- 每个视角独立请求，最多发送 24 KiB 代码差异，包含未跟踪文件，不带聊天历史。整组只选一次模型，共享 `reviewTimeoutMs=45000` 毫秒。部分失败保留成功结果，重复问题取最高严重级别，全部失败跳过评审。
- `verifyCommand` 优先于工作区 `.dsh-proof-gate.json` 的同名设置，未配置时依次探测 Node 脚本、pytest、Go 和 Cargo。会话未提供工作目录时使用 `cwd`。
- 其余默认值为 `enabled=true`、`checkTestTampering=true`、`checkVerify=true`、`verifyTimeoutMs=60000`、`maxSteersPerTurn=2`、`maxReviewRounds=2`。同一工具连续失败达到 `failureLoopThreshold=3` 次时提示诊断。
