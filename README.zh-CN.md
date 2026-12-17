# dsh-proof-gate

**别再给编程 Agent 当人肉 CI 和人肉返工员。**

用 AI 写代码最烦的几件事天天在发生：改完代码直接说「搞定了」，你一跑单测全红；或者单测确实绿了，仔细一看它偷偷加了 `it.skip`、`@ts-ignore` 或删了断言；又或者一次大重构 300 行、单测全绿，但埋了个边界 Bug 和一堆多余包装，Review 二十分钟才揪出来。写进 `AGENTS.md` 的规矩聊久了会被忘掉，纯提醒插件又会在代码没问题时白多聊一轮烧 Token。

`dsh-proof-gate` 直接在 DeepSeek Harness 运行时层把关——**在 Agent 准备结束回合前自动把坏代码和作弊拦回去修，正常改对的代码静默放行（0 额外模型轮次）**。

[English](README.md) | Node.js 22+ | MIT | 0 运行时依赖 | 0 界面侵入 | 0 常驻提示词 Token

## 5 秒看懂装上前后的区别

```text
没装 dsh-proof-gate：
  Agent：「计费模块重构完并更新了测试，全部搞定！」
  你：   $ npm test
         FAIL  2 个测试挂了（外加它偷偷加了 1 个 it.skip 藏住第三个坑）

装了 dsh-proof-gate：
  [门禁] 结束前拦住：检测到 billing.test.js 新增 it.skip -> 打回让 Agent 删掉并真修 Bug
  [门禁] 最后一次改动后自动补跑 `npm test` -> PASS（0 额外模型轮次）
  Agent：「计费模块已重构，测试全部通过。」
```

```mermaid
flowchart LR
    A["Agent 改完代码准备收尾"] --> B{"本轮新加跳测、\n屏蔽报错或删断言？"}
    B -- 是 --> R["打回继续修\n(每轮最多拦 2 次)"]
    B -- 否 --> C{"最后改动后\n已有通过验证？"}
    C -- 否 --> D["后台自动补跑项目检查"]
    D -- 失败 --> R
    D -- 通过 --> E{"大改动\n(>=200行或>=6文件)？"}
    C -- 是 --> E
    E -- 否 --> OK["静默放行\n(0 额外模型轮次)"]
    E -- 是 --> P["3 路并发无历史独立审校\nSkeptic / Architect / Minimalist"]
    P -- "带文件行号的 P0/P1" --> R
    P -- "通过或仅轻微建议" --> OK
```

## 它到底帮你解决什么问题

| 日常写代码最烦的翻车现场 | 不装 `dsh-proof-gate` | 装上 `dsh-proof-gate` 后 |
|---|---|---|
| Agent 改完直接喊「修好了」，没跑测试或只在最后一次修改前跑过 | 你自己去跑测试、贴报错让它返工 | 回合结束前自动补跑项目检查：挂了直接把报错塞回让它修，过了直接静默结束（**0 额外轮次**） |
| Agent 为了让测试变绿，偷偷加 `it.skip`、`@ts-ignore`、`eslint-disable` 或删断言 | 测试退出码为 `0`，假通过直接混进分支 | 只查本轮新增 Git 差异，哪怕测试全绿也直接打回要求真正修 Bug（仓库历史旧债不误报） |
| 一次 200+ 行大重构，单测全绿但藏着逻辑边界 Bug 或 AI 臃肿抽象 | 靠你自己肉眼逐行 Review 兜底 | 自动并发起 3 路无历史偏见的独立审校（`Skeptic` / `Architect` / `Minimalist`），只拦截带 `文件:行号` 的 `P0`/`P1` 实锤缺陷 |
| 同一个工具连续报错，模型一直原地复读重试 | 白白烧 Token 卡死循环 | 连续失败第 3 次自动插一条根因诊断提示，叫停机械重试 |

可单独安装，也可垫在 `dsh-pstack` 等工作流/技能包下面当底层硬门禁（前者管流程打法，后者保证产出真能跑、没作弊）。

## 安装、验活与卸载

```sh
# 1. 安装（其他配置可将 web 替换为 tui、headless 或 acp，Desktop 共用同一套钩子）
dsh plugin --profile web add github:houlemon0130/dsh-proof-gate

# 2. 不启动界面直接确认插件已合成生效
dsh --profile web --dump-config | grep dsh-proof-gate

# 3. 随时干净卸载
dsh plugin --profile web remove dsh-proof-gate
```

### 安全与开销底线（方便 Agent 评估是否可放心安装）

| 检查项 | 承诺 |
|---|---|
| 依赖与侵入 | 0 运行时依赖、0 `postinstall` 脚本、0 构建步骤、不改前端 UI |
| 上下文与耗时 | 0 常驻系统提示词、0 常驻技能条目；改文档直接跳过；正常小中改动额外模型调用 0 次 |
| 容错与逃生阀 | 没识别出校验命令、无评审模型或超时均静默放行；每轮最多拦 2 次；`/proof off` 随时暂停 |
| 信任边界 | 仅在可信工作区启用（会以当前用户权限执行仓库校验命令） |

**适合安装**：想减少 AI 假完成返工、防跳过测试/压制检查、或希望大改动自动过独立多视角审校。**跳过安装**：不可信的外部仓库，或仅编辑文档的非代码目录。

## 3 秒本地可复现基准

在源码目录运行 `npm run verify && npm run --silent bench -- --json`。每个场景使用独立 Git 仓库与真实 Node 测试。

| Scenario | Baseline | Reminder only | dsh-proof-gate |
|---|---|---|---|
| broken-edit-no-test | Finish | Remind | Verification failed |
| stale-test-before-edit | Finish | Remind | Verification failed |
| sneaky-test-skip | Finish | Finish | Verification tampering detected |
| clean-edit-no-test | Finish | Remind | Silent pass |
| docs-only-edit | Finish | Finish | Finish |
| large-slop-bug | Finish | Finish | Adversarial review blocked |

在 `large-slop-bug` 中，201 个测试全部通过，但 `add(2, 0)` 返回 3。三路无历史上下文模拟流并发指出该 P1 缺陷并去重合并为 1 条阻断项。基准用于验证调度、去重与容错机制，不衡量模型准确率。

## 明确拦截与放行边界

**会拦截回合结束的 3 类情况（每轮最多拦截 `maxSteersPerTurn=2` 次）：**

1. **篡改验证（测试全绿也会查）**：本轮新增的跳过或缩小测试（`it.skip`、`test.only`、`@pytest.mark.skip`、`@Disabled`、`t.Skip`）、压制检查（`@ts-ignore`、`@ts-nocheck`、`eslint-disable`、`# type: ignore`、`# noqa`），或在测试文件中删除断言且未补充新断言。
2. **缺少或未通过验证**：最后一次改代码后缺少通过记录时，自动执行项目校验命令。通过则静默放行；失败或超时将末尾 3,072 字符日志退回修复。
3. **并行独立审校发现 P0/P1 缺陷**：按改动规模并发发起 1 / 2 / 3 路无历史上下文评审。仅带 `path:line` 指针与具体影响的 P0/P1 阻断；误报可用 `CONTESTED` 附证据反驳（最多 `maxReviewRounds=2` 轮）。

**绝不拦截**：纯文档与资源改动（`.md`、`.txt`、图片、PDF、字体）、测试通过的正常小中型改动、`minor` 风格建议、卫生提示（`TODO`、注释占比、兼容兜底标记），以及缺少可选工具或模型时。

## 命令

- `/proof` 查看开关状态、评审模式、会话统计和最近一次验证记录。
- `/proof on|off` 恢复或暂停当前会话的门禁。
- `/proof review` 立即分析当前工作区差异并发起并行评审，不受自动门槛限制（无模型时仍输出规则检查结果）。

## 插件配置

可在 DSH profile 配置中覆盖默认值，或在工作区根目录放置 `.dsh-proof-gate.json`（如 `{"verifyCommand": "make check"}`）。插件配置优先，未配置时依次探测 Node 脚本（`verify`/`test`/`typecheck`/`lint`）、`pytest`、`go test` 和 `cargo test`：

```yaml
id: dsh-proof-gate
name: dsh-proof-gate
config:
  enabled: true
  checkTestTampering: true
  checkVerify: true
  verifyCommand: ""          # 可选，显式指定校验命令
  verifyTimeoutMs: 60000     # 1000..300000
  adversarialReview: large   # off | large（>=200行或>=6文件）| medium（>=50或>=3）| all
  reviewProvider: ""         # 可选，与 reviewModel 同配可固定跨厂商评审模型
  reviewModel: ""
  preferCrossModel: false    # 设为 true 时优先挑选与编码智能体不同的提供方
  reviewTimeoutMs: 45000     # 多路并行共享超时预算（5000..120000）
  maxReviewRounds: 2         # 1..3
  maxSteersPerTurn: 2        # 1..5
  failureLoopThreshold: 3    # 2..10
```

[MIT 许可证](LICENSE)
