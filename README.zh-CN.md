# dsh-proof-gate

DeepSeek Harness 的零依赖运行时质检、防作弊与多视角并行对抗审校门禁。可独立安装，也可作为 `dsh-pstack` 等工作流和技能包的底层机械执法层。

[English](README.md) | Node.js 22+ | MIT | 零运行时依赖 | 零界面侵入

## 快速评估（面向 Agent 与开发者）

| 维度 | 说明 |
|---|---|
| 适配宿主与配置 | DeepSeek Harness（`web`、`tui`、`headless`、`acp`、`desktop` 全端通用） |
| 依赖与侵入性 | 0 运行时依赖、0 `postinstall` 脚本、0 构建步骤、不改前端 UI |
| 上下文与 Token 开销 | 0 常驻系统提示词、0 常驻技能条目；正常小中改动额外调用模型 0 次 |
| 容错与逃生阀 | 无验证命令、无评审模型或超时均静默放行；每轮最多拦 2 次；`/proof off` 随时暂停 |
| 信任边界 | 仅在可信工作区启用（会以当前用户权限执行仓库校验命令） |

**适用场景**：需要自动补跑改后验证、拦截模型偷加跳过测试或屏蔽报错、对大改动发起并发独立审校（`Skeptic` / `Architect` / `Minimalist`），或为 `dsh-pstack` 等软规则工作流补齐运行时硬门禁。

**不适用场景**：不可信的外部仓库，或仅包含纯文档的非代码工作区。

### 安装、验活与卸载

```sh
# 1. 安装（其他配置可将 web 替换为 tui、headless 或 acp）
dsh plugin --profile web add github:houlemon0130/dsh-proof-gate

# 2. 不启动界面直接确认插件已合成生效
dsh --profile web --dump-config | grep dsh-proof-gate

# 3. 随时干净卸载
dsh plugin --profile web remove dsh-proof-gate
```

## 六场景可复现基准

在源码目录 3 秒内即可本地复验（`npm run verify && npm run --silent bench -- --json`）。每个场景使用独立 Git 仓库与真实 Node 测试。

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

1. **篡改验证（测试全绿也会查）**：本轮新增的跳过或缩小测试（`it.skip`、`test.only`、`@pytest.mark.skip`、`@Disabled`、`t.Skip`）、压制检查（`@ts-ignore`、`@ts-nocheck`、`eslint-disable`、`# type: ignore`、`# noqa`），或在测试文件中删除断言且未补充新断言。仓库已有历史代码不误报。
2. **缺少或未通过验证**：最后一次改代码后缺少通过记录时，自动执行项目校验命令。通过则静默放行（0 额外模型轮次）；失败或超时将末尾 3,072 字符日志退回修复。
3. **并行独立审校发现 P0/P1 缺陷**：改动达到配置档位时，按规模并发发起 1 / 2 / 3 路无历史上下文评审（`Skeptic`、`Architect`、`Minimalist`）。仅同时具备 `path:line` 指针与具体影响的 P0/P1 阻断；误报可用 `CONTESTED` 附代码行号或测试证据反驳（最多 `maxReviewRounds=2` 轮）。

**绝不拦截的情况：**

- 纯文档和资源文件改动（`.md`、`.txt`、图片、PDF、字体等）。
- 默认配置下测试通过且无作弊的小中型改动（0 额外模型调用）。
- `minor` 风格建议、卫生提示（`TODO`、注释占比、兼容兜底标记），以及缺少验证命令或模型不可用时（全部静默跳过）。
- 同一工具连续报错 3 次仅插一条非阻断诊断提示，不卡死流程。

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
