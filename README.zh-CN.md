# feat

[English](README.md) | 简体中文

> **Claude feat. Codex**

一条命令，就能把一段工作交给另一个智能体。等新证据出现，你或你的智能体可以当场写下下一步。让评审各自交卷，让卡住的人请来同伴，或者为手上的问题发明一种协作方式。

[协作指南](docs/collaboration.md) · [接入 ACP](docs/acp.md) · [带配乐的协作实录](site/README.md) · [架构取舍](docs/architecture.md)

## 工作原理

- **线程**沿用各家的会话和权限。默认使用 Codex，另有 `--agent claude` 和 `--agent agy`，分别调用 Claude Code 和 Antigravity。三个适配器都可以观察进度、中途引导、追加轮次、查找会话。也可以用 `--agent NAME` 连接[已注册的 ACP 智能体](docs/acp.md#connect-another-agent)。
- **Code Mode** 执行受信任的本地 JavaScript。已有规则用 `feat run`，想看过证据再决定就用 `feat repl`。独立任务用 `start`，给不同参与者定义工具用 `group()`，需要共享持久记录时用 `space()`。用 `watch` 一起观察。
- **Rust 核心**检查成员身份、工具权限和截止时间，按顺序将发言写进本机 SQLite 日志，处理并发冲突，按需启动。Rust 程序可以直接调用 `feat-core` 库。`feat-acp` 网关能把原生程序或 Code Mode 脚本接进编辑器。
- **存储位置**取决于谁在托管会话。Codex 自己的 app-server daemon 管理原始记录，feat 通过 `CODEX_HOME` 下的本地控制套接字按需连接或启动它。其他适配器由 feat 每轮启动一个独立进程，事件写在 `~/.feat/claude/`、`~/.feat/agy/` 或 `~/.feat/acp/`。同一目录下的 `threads.json` 保存索引，`spaces/` 保存黑板。可用 `FEAT_HOME` 更换 feat 的数据目录。
- **并行改代码**可以用 `--worktree` 基于 `HEAD` 创建 `feat.<agent>/<name>` 分支，工作树位于 `~/.feat/worktrees/<repo>-<name>`。支持图像的智能体可以用 `-i` 附加本地图片。

## 环境要求与安装

普通线程和通过 ACP 调度其他智能体只需要 Node.js 20+ 以及对应的智能体程序。安装后可以先看最近的任务。

```bash
npm ci
npm link
feat ls -n 5
```

也可以跳过 `npm link`，直接用 `node bin/feat.mjs`。要用自定义工具、共享黑板、导出黑板记录或向编辑器提供 ACP 服务，再准备 Rust 1.89+、Cargo 和 C 编译器。Rust 代码变更后需要重新编译。

```bash
npm run build:core
feat run examples/hello.mjs
```

这个例子在本机尝试两次认领同一任务，显示冲突并引用成功的记录。无需账号，也不会调用模型。[网页演示](https://kinomotomio.github.io/feat/?lang=zh)和[离线回放](site/README.md)按需使用。

### 随任务改变协作方式

以下示例默认使用本地参与者。若设置过 `FEAT_EXAMPLE_AGENT`，先取消该环境变量即可确保离线运行。`group()` 支持 macOS 和 Linux。

```bash
feat guide
feat run examples/blind.mjs
FEAT_DEMO_CASE=solo feat run examples/escalate.mjs
FEAT_DEMO_CASE=peer feat run examples/escalate.mjs
feat run examples/release.mjs
```

已知网关预留时间时，评审者独自完成计算。缺少这个值时，同一份脚本才会创建新工具、邀请第二人，把证据送回仍在等待的评审者。[发布判定示例](docs/collaboration.md#decide-in-the-middle)只在两个检查方意见不同时进入仲裁。可以在 `feat repl` 中现场改主意。脚本的相对导入需要 Node 20.12+。

### 本机配乐（可选）

先运行 `npm run build:audio`，再用 `feat music follow lofi --volume 20` 开启跟随。空闲时持续播放伴奏，协作时加入新声部。用 `feat music style orchestra` 或 `feat music style bebop` 切换风格，`feat music stop` 关闭跟随。macOS 上运行 `npm run menubar` 可以在顶部菜单栏查看任务、待答复提醒和实时频谱，控制同一个播放器。详见[命令和通信契约](docs/music.md)。

### 接入其他智能体

例如，本机已有 OpenCode 时可以注册它提供的 ACP 命令。注册只写本地配置。探测只初始化连接。最后一行才发送任务，按 OpenCode 自身的权限运行，可能消耗额度。

```bash
feat acp add opencode -- opencode acp
feat acp probe opencode
feat start check --agent opencode --wait "概括测试目录的结构"
```

使用 [DeepSeek Harness](docs/acp.md#deepseek-harness) 时，运行 `feat acp add deepseek -- dsh --profile acp` 注册本机的 `dsh`，之后用 `--agent deepseek` 选择它。

`feat acp list` 查看已注册程序。只有命令本身已经限制写入时，才可在注册时用 `--declares-read-only` 声明只读。默认的组内邀请和黑板邀请要求只读声明，成员还需支持 stdio MCP。详见 [ACP 接入](docs/acp.md#connect-another-agent)。

### 运行真实实验

只需登录准备使用的智能体。以下命令会通过 Antigravity 启动 Gemini 会话，消耗额度。

```bash
feat run examples/studio.mjs
feat run examples/triage.mjs
FEAT_DEMO_CASE=solo feat run examples/recruit.mjs
FEAT_DEMO_CASE=peer feat run examples/recruit.mjs
```

最后两行用同一份审查脚本处理两种输入。实测只有第二次邀请了掌握网关代码的同伴。可以查看[验收依据和原始记录](docs/collaboration.md#recorded-experiments)。

### 登录智能体

- **Claude Code** 且已登录（`claude auth login`），用于 `--agent claude` 与 `claude:` 会话（已在 macOS 下针对 2.1.354 验证）。会话在 `CLAUDE_CONFIG_DIR` 与 `~/.claude` 中查找，其他目录请写入 `claude.configDirs`（见[配置](#配置)）
- **Antigravity CLI** 且已登录（`agy login`），用于 `--agent agy` 与 `agy:` 会话（已在 macOS 下针对 1.6.1 验证）
- **Codex CLI** 且已完成登录（`codex login`；当前原型已在 macOS/Linux 下针对 `codex-cli` 0.162 验证）

### 开发验证

`npm test` 只跑 Node.js 测试。`npm run test:all` 同时验证 Rust、真实子进程和 ACP SDK 互操作，不需要模型密钥。另有[浏览器测试与乐谱说明](site/README.md)。

## 执行模式

线程可以不经询问做哪些事，直接沿用各 Agent 自己的叫法：

| Agent | 模式 |
|---|---|
| Codex | `read-only`、`workspace-write`、`approve-for-me`（越出沙箱的操作由 Codex 自动审核）、`danger-full-access` |
| Claude Code | `plan`、`acceptEdits`（命令在 Claude Code 沙箱内运行）、`auto`、`dontAsk`、`bypassPermissions` |
| Antigravity | `plan`、`accept-edits`（命令在其沙箱内运行，不能写文件或联网）、`auto`（需要离开沙箱的命令由 Antigravity 自动审核） |

在 `~/.feat/config.json` 中设置默认值：

```json
{ "codex": { "mode": "workspace-write" }, "claude": { "mode": "auto" } }
```

没有写到的 Agent 跟随它自己的配置。**如果你把 Codex 设成了完全放权，它的线程同样完全放权。** 需要你逐次批准的配置会改用该 Agent 的自动模式。`feat start` 和 `feat show` 会显示实际生效的模式，后续轮次保持不变。

## 配置

`~/.feat/config.json` 按 Agent 分节（`codex`、`claude`、`agy`、`acp`），所有键都可省略，写错的键会直接报错。

```json
{
  "codex": { "mode": "workspace-write" },
  "claude": { "configDirs": ["~/work-account"], "allowAccountSwitch": true },
  "agy": { "command": ["my-wrapper", "agy"] }
}
```

| 键 | 适用 | 含义 |
|---|---|---|
| `mode` | `codex`, `claude`, `agy` | 新线程可以不经询问做哪些事，见[执行模式](#执行模式) |
| `command` | `codex`, `claude`, `agy` | 替换该 Agent 的启动命令：先写程序，再写固定的前置参数。用于 Claude Code 时必须遵循 `CLAUDE_CONFIG_DIR`，否则 `feat` 无法区分账号 |
| `configDirs` | `claude` | 其他 Claude Code 配置目录，每个账号一个 |
| `allowAccountSwitch` | `claude` | 线程所用账号已登出或额度用尽时，允许 `feat send` 换用另一个已登录账号继续；整段对话会随之发送给该账号。默认关闭 |
| `providers` | `acp` | 已信任的 [ACP 命令及只读声明](docs/acp.md#connect-another-agent) |

## 快速上手

在独立 worktree 中启动后台线程、查看进度、微调方向、审查 diff 并清理记录：

```bash
# 从任务说明文件启动线程，使用独立 git worktree
feat models                         # 查看当前模型 ID 与 reasoning effort
feat start api-auth -f brief.md --worktree -m <model-id> -e <advertised-effort>

# 查看所有线程状态与最近执行步骤
feat ls
feat show api-auth

# 在不打断当前轮次的情况下向运行中的线程补充指令
feat steer api-auth "保持对现有 session token 格式的向后兼容"

# 等待当前轮次结束，并查看任务启动以来的全部代码变更
feat wait api-auth
feat diff api-auth

# 在同一线程上发起新一轮修改，或将其从 feat 索引中移除
feat send api-auth "补充过期 token 的单元测试" --wait
feat forget api-auth
```

## CLI 命令速查

| 命令 | 说明 |
| --- | --- |
| `feat start <name> [prompt]` | 启动新线程（支持 `--agent name`、`-f file`、`-C dir`、`--worktree`、`--from session`、`-m model`、`-e effort`、`--mode mode`、`--read-only`、`--net`、`--add-dir dir`、`-i image`、`--schema file.json`、`--wait`）。不传 `-m` 时使用当前模型列表中的默认模型。 |
| `feat ls [-n 数量] [--agent 名称]` | 从新到旧列出匹配的线程。加 `--faded` 查看已归档的线程 |
| `feat models [--agent name] [--all] [--provider id]` | 列出某个 Agent 当前可用的模型（`--all` 包含 Codex 的隐藏模型） |
| `feat quota [--agent name]` | 按已登录账号显示各 Agent 的剩余额度，不会启动任何任务 |
| `feat show <name\|session> [-n 15]` | 查看线程状态及最近 `n` 步执行记录，也可查看并非由 `feat` 启动的会话 |
| `feat wait <name> [--timeout 30m]` | 持续显示当前轮次的进度，结束时输出结果 |
| `feat events <name> [--after cursor]` | 读取当前轮次的增量事件 |
| `feat result <name>` | 查看上一轮次的结束状态与输出 |
| `feat steer <name> <text\|-f file>` | 向正在运行的轮次追加引导信息（不中断执行） |
| `feat send <name> <text\|-f file>` | 在已停止的线程上发起新一轮对话（支持 `-i image`、`--schema file.json`、`-m`、`-e`、`--wait`） |
| `feat ask <session> <问题\|-f file>` | 向任意会话提问（用 `codex:<id>`、`claude:<id>`、`agy:<id>` 或 `codex://threads/` 链接），问的是临时只读副本，原会话不变（`-m`、`-e`、`--schema`、`--timeout 10m`）。 |
| `feat stop <name>` | 中断当前正在运行的轮次 |
| `feat diff <name> [--stat]` | 查看线程启动以来的已提交与未提交变更 |
| `feat fade <name\|session>...` | 淡出：放入该 Agent 自己的归档，内容仍可读取，`feat ls --faded` 查看。仅支持 Codex，Claude Code 与 Antigravity 没有提供对应命令。`feat archive` 等价 |
| `feat encore <name\|session>...` | 返场：恢复已归档的会话，不会重新运行。`feat unarchive` 等价 |
| `feat forget <name>` | 从 `feat` 索引中移除该线程（Codex 内部仍保留原线程） |
| `feat run <script.mjs \| - \| -e code>` | 用 `group`、`space`、`watch` 和[线程 API](skills/feat/references/scripting.md) 执行受信任的代码 |
| `feat repl` | 让 Code Mode 保持运行，随时决定下一步 |
| `feat guide [topic]` | 用 `feat guide start` 查看协作入门，或按主题查找示例 |
| `feat trace <space> [--after seq]` | 导出指定序号之后的黑板记录，可选 `--json`、`--jsonl` 或 `--html` |
| `feat acp add NAME -- COMMAND ...` | 注册本地 ACP 命令。用 `list` 列出、`probe NAME` 探测、`remove NAME` 移除 |
| `feat acp [--agent name \| --script file] [-C root]` | 通过标准输入输出向编辑器提供 [ACP v1](docs/acp.md) 服务 |
| `feat report <text\|-f file> [--thread name]` | 将 `feat` 自身的问题诊断报告记录到 `~/.feat/reports/` |

普通查询可用 `--json`。提示词支持管道输入。通用 ACP 成员也可以写成 `--agent acp --provider NAME`。`feat models --agent NAME` 会新建空会话读取模型目录，不发送提示词。作为编辑器服务时，`feat acp` 的标准输入输出专用于协议。

## 看进度与增量读取

`feat wait`、`feat start --wait` 和 `feat send --wait` 等待期间将进度写入 stderr，最终结果写入 stdout。终端里的时间表示观察到变化的本地时间。重新连接正在运行的任务会先显示本轮已有步骤。若任务早已结束，普通 `wait` 只显示最终结果。

| 需要什么 | 命令 |
|---|---|
| 只看最终结果 | `feat wait api-auth --quiet` |
| 保留脚本原有的单个 JSON 结果 | `feat wait api-auth --json` |
| 逐行读取事件，直到本轮结束 | `feat wait api-auth --jsonl` |
| 立即取一批事件，返回控制权 | `feat events api-auth --json` |
| 从上次位置继续，最多等 5 秒 | `feat events api-auth --after "$cursor" --timeout 5s --json` |
| 从该位置持续监听 | `feat wait api-auth --after "$cursor" --jsonl` |

`events --json` 返回 `{ name, agent, id, turnId, state, cursor, events }`。首次读取从当前轮开头开始。保存返回的 `cursor`，下次传给 `--after`。也可在任意一条 JSONL 事件后暂停，保存该事件的游标。多个读者互不影响。新一轮开始后请去掉旧游标重新读取。短时读取到期无变化时，`events` 成功返回空事件数组。

事件包括 `started`、`message`、`plan`、`command`、`tool`、`files`、`image` 和 `result`。等待期间还可能收到 `idle`、`timeout`。同一 `index` 上的工具状态可以更新，`append: true` 表示只需追加这段文本。事件表示两次观察之间可见的变化，短操作可能直接显示完成。Codex 的命令开始通知只在订阅期间可见，单次快照可能要等命令结束才有记录。要在执行中干预，请使用 `stream()`、`wait` 或带等待时间的增量读取。AGY 的图片通过当前会话目录发现，出现图片时任务可能仍在运行。

Claude Code 遇到上游错误并安排重试时会发出 `retry` 事件。用 `attempt` 和 `maxRetries` 查看重试次数，用 `httpStatus` 和 `reason` 查看原因。没有收到 HTTP 响应时，`httpStatus` 为 `null`。`delayMs` 是计划等待的毫秒数，`at` 和 `retryAt` 是事件发生和预计重试的 Unix 毫秒时间戳。重试期间任务仍在运行，最终状态以 `result` 为准。

### 在 Code Mode 中响应事件

即使外层 REPL 只在命令结束后返回输出，也可以用 `feat run` 在本地实时判断。以下脚本最多等 30 秒，首次发现图片、命令失败或本轮结束就交回控制权。退出循环后后台任务继续运行。

```bash
feat run - <<'EOF_SCRIPT'
const t = thread("api-auth");
for await (const e of t.stream({ timeoutMs: 30_000 })) {
  if (e.kind === "image" && e.path) return e;
  if (e.kind === "command" && e.status === "failed") return e;
  if (e.kind === "result" || e.kind === "timeout") return e;
}
EOF_SCRIPT
```

下一次使用 `t.stream({ after: cursor })` 续读，或用 `await t.events({ after: cursor, timeoutMs: 5000 })` 只取一批。若需边等边处理，可传入 `t.wait({ onEvent: async e => { … } })`。三个 Agent 共用这些接口。更多示例见 [编排脚本](skills/feat/references/scripting.md)。

### 等待与退出码

等待默认无时限。退出码为 0（完成）、1（失败或命令错误）、2（中断）或 124（等待超时）。`--timeout 30m` 只限制等待时间，超时输出 `still running`（`--json` 输出 `null`，`--jsonl` 输出 `timeout` 事件），后台任务继续运行。

AGY 的 `show` 显示最近一次事件日志或图片的更新时间。默认连续 5 分钟没有可见活动时，等待命令提醒一次。新活动重置计时器。用 `--warn-after 2m` 调整，`--warn-after 0` 关闭。子代理可能仍在工作。

Codex 每轮启动时记录可用的 daemon 版本、PID 和进程启动时间。若中断后发现与启动时不同，`show`、`result` 和等待结果会提示可能发生过重启。请先检查已有工作再决定是否续跑。

## 使用 `feat run` 编排脚本

需要并行分发多个子任务、约束 JSON Schema 输出或编写多轮审查循环时，可使用 `feat run`。脚本内支持顶层 `await`，`return` 的值会自动序列化为 JSON 输出：

```bash
feat run - <<'EOF'
const jobs = ["queue", "store"].map((name) =>
  start({
    name,
    prompt: `按 SPEC.md 实现 ${name} 模块并运行 npm test。`,
    worktree: true,
    sandbox: "write",
    schema: {
      type: "object",
      properties: {
        summary: { type: "string" },
        risks: { type: "array", items: { type: "string" } },
      },
      required: ["summary", "risks"],
      additionalProperties: false,
    },
  })
);

const threads = await Promise.all(jobs);
const results = await all(threads.map((t) => () => t.wait()), { limit: 2 });
return results.map((r) => ({ name: r.name, state: r.state, report: r.parsed, git: r.gitStatus }));
EOF
```

### 让成员直接协作

`start()` 创建的独立线程可以在脚本退出后继续工作。`s.start()` 邀请的成员只加入本轮。脚本离开时会关闭黑板写入权限并取消尚未结束的成员，请在返回前 `await s.wait()`。黑板的记录保留在本机。脚本拥有当前用户的权限，请先审查模型生成的代码。

查看[协作原语与边界](docs/collaboration.md)、[编辑器接入](docs/acp.md)和 [Rust 原生用法](docs/architecture.md)。

## Agent Skill 集成

运行 `feat guide start`，就能读到智能体打开 [feat 技能](skills/feat/SKILL.md) 时看到的简短指南。

> 另一个智能体能发现什么、做成什么，足以改变你的下一步？把这部分交给它。

用 `feat guide` 查看主题列表，按需了解如何写协作脚本、隔离工作目录、审查改动或[生成和编辑图片](skills/feat/references/image-generation.md)。

在仓库根目录创建指向技能目录的软链接。

```bash
# 示例：Claude Code
ln -s "$(pwd)/skills/feat" ~/.claude/skills/feat

# 示例：Antigravity
ln -s "$(pwd)/skills/feat" ~/.gemini/config/skills/feat
```

## 从 cdx 迁移

`feat` 原名 `cdx`。要保留线程和设置，请在没有线程运行时执行 `mv ~/.cdx ~/.feat`，再重新运行 `npm link` 并更换 Skill 的软链接。新分支命名为 `feat.<agent>/<name>`，已有分支名称不变。

## 可靠性说明

- **其他会话只读：** 对并非由 `feat` 启动的会话，`feat` 只能查看（`show`、`result`）、提问（`ask`）或从中另起任务（`start --from`），不会引导、停止或追加轮次。若该会话正在其他应用中运行，Codex 会将其报告为已中断，`show` 会注明这一不确定性。由 `--from` 派生的线程存在期间，Codex 不允许删除原会话。
- **内置适配器的权限**。线程使用各 Agent 自己的模式，依次取自 `--mode`、`~/.feat/config.json` 中的设置、你对该 Agent 的配置（见[执行模式](#执行模式)）。无论怎么配置，`--read-only` 和 `ask` 都不会写入工作目录。无人值守时没有人能批准操作，因此 `feat` 不会让线程停下来等待批准。
- **基线提交对比：** 新启动的任务会记录起始 `HEAD` 提交，`feat diff` 会同时包含后续新增提交与工作区未提交变更；无基线记录的旧任务则与当前 `HEAD` 对比。若多个写入者共用同一目录，diff 可能包含其他写入者的改动。
- **异常启动保留现场：** 启动失败或超时的任务会保留在 `~/.feat/threads.json` 中（标记为 `pending:<name>` 或 `failed-or-unknown`），不会被静默丢弃。重发或 `forget` 前请先用 `feat show` / `feat result` 检查，因为超时的请求可能已被服务端接收；对应的 worktree 也会保留以便恢复。
- **重连与重试**。Codex 的常规请求默认 30 秒超时。feat 不会自动重发变更请求。写黑板时可提供 `id` 安全重试同一条内容。
- **并发写入**。`threads.json` 用锁目录和原子替换更新。新版本可以回收进程已退出的锁标记。遇到旧版普通锁文件，先确认没有写入进程。相同的托管轮次只接受一位启动者。

## 开源协议

[MIT](LICENSE)
