# 超级智能体？ · Super Agent?

<p align="center">
  <b>简体中文</b> · <a href="#english-documentation">English</a>
</p>

> **为什么名字带个问号？**
>
> 市面上从不缺自称“全能超级智能体”的宣传口号。这个项目刻意保留了一个**问号**——提醒自己，也提醒每一位部署者：**AI 能不能成为真正靠谱的生产力伙伴，不取决于口号喊得多响，而取决于它是否足够轻、边界是否物理隔离、改动是否先在沙箱验稳再由人放行上线。**

**「超级智能体？」（Super Agent?）** 是一套面向 **Cortico / Coopanion**（World API 6）以及 **AstrBot `>= 4.30.0`** 等标准 stdio MCP 宿主的**零第三方依赖**工作区、命令与 OS 沙箱执行底座（Node.js `24+`，AGPL-3.0-or-later）。

---

## 核心亮点一览

| 维度 | 实测能力与硬指标 |
|---|---|
| **极少占用量** | 纯 Node.js `24+` 内置模块、**0 第三方 npm 依赖**、整包约 **170 KB**；工具面严格收敛为 3 / 5 / 6 个，提示词超薄不挤占上下文 |
| **沙箱试跑 → 验稳再上线** | 通过零凭据 OS 沙箱支线隔离改代码、独立跑测、宿主实采可信证据（`hostVerified`），生成确定性 SHA-256 `bundleHash`，**合入权绝不给模型**，确认无误后再由人工显式上线 |
| **跨平台全覆盖** | 原生覆盖 **Linux**、**Windows** 桌面与服务器（自动兼容 GB18030 中文输出与进程树回收），并通过移动端伴生聊天入口 / MCP 跨宿主与 **Android 手机**协同调度（手机发起任务、宿主机异步执行并回传结果；强容器沙箱运行在 Linux / WSL2 / 容器宿主上） |
| **多轮安全审计加固** | 默认 `workspace-write` 最小权限起步、编译期锁死公开策略上限、部署与记忆目录护栏、多硬链接拦截（`WORKSPACE_HARDLINK_DENIED`）、`.env` / Token 自动脱敏、写后多语言语法闸，**180+ 项自动化回归与多轮红队审计全绿** |

---

## 一、1 分钟快速安装

### 前置要求
- **Node.js**：`>= 24`（仅使用 `node:*` 标准库，零外部 npm 依赖）
- **运行宿主（任选或同时使用）**：
  - **Cortico / Coopanion**（World API 6）
  - **AstrBot `>= 4.30.0`** 或任意标准 **stdio MCP** 客户端

### 方式 A：Cortico / Coopanion 扩展市场安装
1. 在 WebUI **「扩展 → 扩展市场」** 搜索 **`超级智能体？`** 或 **`Super Agent?`**，点击安装并重启宿主；或在宿主 `extensions/` 目录执行：
   ```sh
   pnpm add cortico-world-super-agent
   ```
2. 进入 WebUI **World → 超级智能体？** 打开开关并重启 World。
3. **默认安全起步**：无需手改 JSON，初始即处于 `workspace-write` 模式（根目录自动创建在 `<dataDir>/workspace`），仅开放 `workspace_read`、`workspace_write`、`workspace_edit` 3 个文件工具，宿主机命令执行与编码子代理默认全部关闭。

### 方式 B：AstrBot / 标准 stdio MCP 客户端接入
内置零依赖 JSON-RPC 2.0 stdio MCP 服务（`cortico-wse mcp`，同时兼容 NDJSON 与 `Content-Length` 帧）：

- **AstrBot 伴生管理插件（推荐）**：安装 `astrbot_plugin_self_evolution_bridge`，管理员在聊天窗发送：
  ```text
  /wse status
  /wse register
  # 或启用无网 OS 沙箱子代理档（仍关闭宿主机 workspace_run）：
  /wse register sandbox-subagent
  ```
- **通用 MCP `mcpServers` 直连**：
  ```json
  {
    "mcpServers": {
      "super_agent_sandbox": {
        "active": true,
        "command": "npx",
        "args": [
          "-y", "cortico-world-super-agent", "mcp",
          "--root", "/path/to/workspace",
          "--data-dir", "/path/to/wse-data",
          "--profile", "public",
          "--mode", "workspace-write",
          "--max-wait-ms", "25000"
        ],
        "env": { "CORTICO_WSE_PROFILE": "public" }
      }
    }
  }
  ```

---

## 二、核心工作流：沙箱隔离试跑 → 确定没问题再上线

传统 Agent 插件常见两个极端：要么锁得太死干不了活，要么把宿主 Shell 和密钥直接交出去、一不小心写坏生产环境。本底座把「改动试跑」与「正式上线」物理拆成四步：

1. **纯净快照，不碰主仓 `.git`**：
   - 彻底放弃共享 `git worktree`（防止 `.git/hooks` 或 `core.fsmonitor` 反杀宿主机）；
   - 仅导出 tracked 文件快照到隔离支线目录 `<dataDir>/lanes/<laneId>/work/`，自动排除 `.env*`、`node_modules/` 与指向根外的软链接，并在宿主机侧维护独立只读 `baseline.git` 算 diff。
2. **分层 OS 沙箱 + 零凭据轻量 Runner**：
   - **Tier A**：无根 **Podman**（首选）或 **Docker**（`--network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 1g`，绝不挂载 `docker.sock`）；
   - **Tier B**：Linux **`bwrap`** / Windows **`wsl-bwrap`**，无 `systemd-run` cgroup 时自动通过 `prlimit` / POSIX `ulimit` 施加 `RLIMIT_CORE=0` / `CPU` / `FSIZE` / `NOFILE` / `NPROC` 硬限额；Ubuntu AppArmor 受限时支持带外 `CORTICO_WSE_BWRAP_PATH`（fail-closed）；
   - **Tier C**：无强沙箱时默认报错拒启（`WORKSPACE_SANDBOX_UNAVAILABLE`），绝不静默降级；
   - 沙箱内仅运行 ~315 行纯标准库 `lane-runner.mjs`，启动即扫除并拒绝任何携带密钥特征的环境变量（`WORKSPACE_SANDBOX_CREDENTIAL_LEAK`），**API Key 永不进沙箱**。
3. **证据可信度分层 + 确定性哈希包**：
   - 沙箱跑完测试后产出 `bundle/`（含 `patch.diff`、`artifacts/`、`evidence.json` 与 64 位 SHA-256 `bundleHash`）；
   - `evidence.json` 严格区分宿主实采的 `hostVerified`（`trusted: true`）与沙箱自报内容（`trusted: false`）。
4. **纯人工 Apply Gate（合入权绝不给模型）**：
   - 模型侧永远没有 `lane apply` 工具；
   - 由部署者在终端或管理员聊天框核对改动与测试退出码，确认无误后携带完整 `bundleHash` 显式放行：
     ```sh
     cortico-wse sandbox probe
     cortico-wse lane list
     cortico-wse lane inspect <laneId>
     cortico-wse lane apply <laneId> --approve-hash <bundleHash> --target /path/to/repo
     ```

---

## 三、安全审核与纵深防御（择优亮点）

1. **三级权限收敛**：`read-only`（1 工具）→ 默认 `workspace-write`（3 文件工具，收敛在独立工作区）→ 手动显式开启 `danger-full-access`（MCP 模式故意禁止此档位）。
2. **编译期策略上限**：公开包构建期锁死 `MAX_PROFILE = 'public'`，任何运行时配置或工作区文件都无法越权提权；若 `root` 覆盖部署目录则强制禁用命令执行。
3. **部署与记忆目录护栏**：默认关闭 `allowDeploymentAccess`，双端拦截读写 `.env`、`config.json`、`memory/`、`providers/`、`dataDir` 与扩展自身目录。
4. **文件系统抗逃逸**：在文件工具、沙箱 Runner、Apply Gate 三处统一校验 `fstat.nlink > 1` 封杀跨目录硬链接（`WORKSPACE_HARDLINK_DENIED`），逐段 `lstat` / `O_NOFOLLOW` 阻断软链接穿越，补丁审查拦截 `..`、`.git/`、`120000` 软链与未授权 `+x` 权限位。
5. **敏感信息自动脱敏**：命令输出、后台作业落盘尾部（`0o600`）与唤醒事件自动脱敏 `Bearer` / `sk-` / `ghp_` / `github_pat_` / `AKIA` / `AIza` / JWT / PEM 及宿主 `.env` 真实密钥值。
6. **写后非阻断语法闸**：`workspace_write` / `workspace_edit` 落盘后自动对 `.json` / `.js` / `.mjs` / `.ts` / `.py` / `.sh` / `.xml` / `.toml` / `.yaml` / `.yml`（含多文档 YAML）执行轻量语法诊断，出错立即返回精确行号，少走返工弯路。

---

## 四、跨平台协同与真实落地案例

### 案例 1：Android 手机远程触发 → Linux 宿主机后台跑测与回传
- **场景**：人在外面只有一台 Android 手机，需要核查服务器上的工程脚本并跑完一轮全量测试。
- **跨平台动作**：通过手机伴生端 / 聊天入口发一句话指令 → Linux 宿主机通过 `workspace_run` 将耗时构建与回归测试转入持久化后台作业（主对话不阻塞、不轮询）→ 完工经 `workspace.job` 自动带回 `~2 KiB` 脱敏尾部摘要唤醒推送到手机；若超过 10 分钟静默无输出，自动发一次中性提醒而不强杀任务。

### 案例 2：Windows 宿主机中文编码与配置自愈
- **场景**：在 Windows 电脑上修改配置文件并执行 PowerShell / 批处理脚本，传统工具常遇到中文输出乱码（GBK/GB18030）或改错一行 YAML/JSON 导致后续失败。
- **跨平台动作**：`workspace_edit` 落盘瞬间触发写后多语言语法闸，若缩进或引号出错直接定位行号当轮修好；执行 Windows 命令时，`workspace_run` 自动检测 UTF-8 替换符超标并透明切换 `gb18030` 解码，同时通过 Windows Job Object 完整回收进程树，不留僵尸子进程。

### 案例 3：聊天框内的零凭据沙箱试跑与一键审批上线
- **场景**：让 AI 给一个现有项目修 Bug 或沉淀可复用技能，但不想给它主分支写权限或宿主机密钥。
- **跨平台动作**：管理员在聊天内执行 `/wse status` 确认强沙箱就绪 → 模型调用 `workspace_subagent { sandbox: true, sandboxNetwork: "none", tests: "node --test" }` 在断网沙箱里改代码并跑完测试 → 管理员执行 `/wse inspect <laneId>` 查看变更文件、实测退出码、`rlimit` 生效状态与 64 位 `bundleHash` → 确认无误后执行 `/wse approve <laneId> <bundleHash>` 安全合入主仓。

### 案例 4：本地技能沉淀与双哈希防注入（`allowSkills`）
- **场景**：把反复要做的审计或巡检流程固化成可复用技能，又担心外部文本诱导篡改脚本。
- **跨平台动作**：按「软外壳 `SKILL.md` + 硬内核 `run.mjs`」拆分落地（带 `--check` / `--selftest` / `--dry-run`），开启 `requireSkillApproval: true` 后仅 `SKILL.md` 与 `entry` 脚本双 SHA-256 校验通过的技能才会进入 `<= 1 KB` 精简提示词索引，被篡改立即标为 `tampered` 拒载，且自带独立 Git 历史随时一键回滚。

---

## 五、工具与常用 CLI 速查

- **LLM 工具（最多 6 个）**：`workspace_read`、`workspace_write`、`workspace_edit`、`workspace_run`、`workspace_job`、`workspace_subagent`
- **人类运维 CLI（`cortico-wse`）**：
  - `cortico-wse sandbox probe [--json]` — 探测宿主机 Tier A/B/C 沙箱引擎与修复指引
  - `cortico-wse lane list / inspect / apply --approve-hash <hash> / discard` — 审查、核对哈希并上线或丢弃沙箱支线
  - `cortico-wse mcp --root <dir> --data-dir <dir> [--sandbox-only]` — 启动零依赖 stdio MCP Server

---

<a id="english-documentation"></a>

# Super Agent? — English Documentation

> **Why the question mark in "Super Agent?"**
>
> Plenty of projects promise an "all-powerful super agent." We keep the trailing **`?`** on purpose: whether an AI becomes a trustworthy engineering partner depends not on hype, but on **minimal footprint, physical OS-level isolation, verifiable sandbox trials, and a strict human-only release gate**.

**Super Agent?** is a **zero-dependency** Node.js `24+` workspace, command, and OS-sandbox execution substrate for **Cortico / Coopanion** (World API 6) and any standard **stdio MCP host** (including **AstrBot `>= 4.30.0`**), licensed under **AGPL-3.0-or-later**.

---

## Highlights at a Glance

| Pillar | What Actually Ships |
|---|---|
| **Tiny Footprint** | Built strictly on Node.js `24+` built-ins (`node:*`), **0 third-party npm dependencies**, ~**170 KB** tarball, compact 3 / 5 / 6 tool surface with an ultra-thin prompt footprint |
| **Sandbox Trial → Verify → Ship** | Runs isolated code changes & test suites inside a network-isolated, zero-credential OS sandbox lane (`lane-runner.mjs`), captures host-verified test evidence (`hostVerified`), seals a deterministic SHA-256 `bundleHash`, and requires **human-only approval** before applying to production |
| **Cross-Platform Ready** | Runs natively on **Linux** and **Windows** (with automatic `gb18030` decoding & Job Object process-tree cleanup), and pairs seamlessly with **Android phones** via mobile companion/chat clients or MCP bridges (trigger from mobile, execute asynchronously on host, receive concise summaries back; strong OS sandboxes run on Linux / WSL2 / container hosts) |
| **Audited Security Defense-in-Depth** | Safe-by-default `workspace-write`, compile-time `MAX_PROFILE = 'public'` ceiling, deployment/Memory guardrails, multi-hardlink blocking (`WORKSPACE_HARDLINK_DENIED`), `.env`/token redaction, post-write syntax gate, **180+ automated tests & multi-round red-team audits** |

---

## 1. Quick Start (1 Minute)

### Requirements
- **Node.js `>= 24`** (zero runtime npm dependencies)
- **Host**: **Cortico / Coopanion** (World API 6), **AstrBot `>= 4.30.0`**, or any **stdio MCP** client

### Option A: Cortico / Coopanion Marketplace
1. Search **`Super Agent?`** (or **`超级智能体？`**) in **Extensions → Marketplace**, install, and restart the host — or run inside your host `extensions/` folder:
   ```sh
   pnpm add cortico-world-super-agent
   ```
2. Enable **World → Super Agent?** in the WebUI and restart the World.
3. **Safe by Default**: Starts in `workspace-write` scoped to `<dataDir>/workspace` with only 3 file tools (`workspace_read`, `workspace_write`, `workspace_edit`). Host shell execution and coding subagents stay off until explicitly opted in.

### Option B: Standalone stdio MCP Server / AstrBot
Run the built-in zero-dependency JSON-RPC 2.0 stdio server (`cortico-wse mcp`, supporting both NDJSON and `Content-Length` framing):

```json
{
  "mcpServers": {
    "super_agent_sandbox": {
      "active": true,
      "command": "npx",
      "args": [
        "-y", "cortico-world-super-agent", "mcp",
        "--root", "/path/to/workspace",
        "--data-dir", "/path/to/wse-data",
        "--profile", "public",
        "--mode", "workspace-write",
        "--max-wait-ms", "25000"
      ],
      "env": { "CORTICO_WSE_PROFILE": "public" }
    }
  }
}
```

For **AstrBot `>= 4.30.0`**, install the companion admin bridge plugin `astrbot_plugin_self_evolution_bridge` and run `/wse status` → `/wse register` (or `/wse register sandbox-subagent`) in chat.

---

## 2. Core Architecture: Isolated Sandbox Trial Before Production

Instead of letting an agent mutate your live repository directly or carry secrets into untrusted test runs, Super Agent? separates trial execution from production rollout:

1. **Clean Tracked Snapshot (No Shared `.git` Worktree)**:
   - Exports only tracked files into `<dataDir>/lanes/<laneId>/work/` (skipping `.env*`, `node_modules/`, and escaping symlinks), preventing malicious `.git/hooks` or `core.fsmonitor` from executing on the host.
   - Diff generation runs on a host-owned read-only `baseline.git` with hooks/fsmonitor disabled.
2. **Tiered OS Sandbox + Zero-Credential Runner**:
   - **Tier A**: Rootless **Podman** (preferred) or **Docker** (`--network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 1g`, never mounting `docker.sock`).
   - **Tier B**: Linux **`bwrap`** or Windows **`wsl-bwrap`** with built-in `prlimit`/POSIX `ulimit` enforcement (`RLIMIT_CORE=0`, `CPU`, `FSIZE`, `NOFILE`, `NPROC`) and fail-closed `CORTICO_WSE_BWRAP_PATH` for Ubuntu AppArmor hosts.
   - **Tier C**: Fails closed (`WORKSPACE_SANDBOX_UNAVAILABLE`) when no strong OS sandbox is available unless weak isolation is explicitly opted in.
   - Inside the sandbox runs only a ~315-line zero-dependency `lane-runner.mjs` that scrubs and refuses credential-like environment variables (`WORKSPACE_SANDBOX_CREDENTIAL_LEAK`). **API keys never enter the sandbox.**
3. **Trust-Separated Evidence & Deterministic Bundle**:
   - Produces `patch.diff`, `artifacts/`, `evidence.json` (strictly separating host-captured `hostVerified.trusted = true` from `sandboxReported.trusted = false`), and a deterministic 64-hex SHA-256 `bundleHash`.
4. **Human-Only Apply Gate**:
   - `lane apply` is **never** exposed to any LLM or MCP tool.
   - Humans inspect the diff, exit code, and `bundleHash`, then apply explicitly:
     ```sh
     cortico-wse sandbox probe
     cortico-wse lane list
     cortico-wse lane inspect <laneId>
     cortico-wse lane apply <laneId> --approve-hash <bundleHash> --target /path/to/repo
     ```

---

## 3. Selected Security & Audit Capabilities

- **Compile-Time Policy Ceiling (`src/policy/`)**: Public builds hard-lock `MAX_PROFILE = 'public'`; workspace configs can only tighten permissions, never escalate them.
- **Deployment & Memory Guardrails**: Blocks reads/writes against `.env`, `config.json`, `memory/`, `providers/`, `dataDir`, and the extension directory by default (`allowDeploymentAccess: false`).
- **Multi-Hardlink & Symlink Defense**: Consistently rejects `nlink > 1` (`WORKSPACE_HARDLINK_DENIED`) across file tools, `lane-runner.mjs`, and `ApplyGate`, enforces `O_NOFOLLOW` + per-segment `lstat`, and rejects `..`, `.git/`, `120000` symlinks, and unauthorized `+x` changes in patches.
- **Automatic Secret Redaction**: Scrubs `Bearer`, `sk-`, `ghp_`, `github_pat_`, `AKIA`, `AIza`, JWT, PEM, and real host `.env` values from tool receipts, `0o600` job logs, and wake events.
- **Non-Blocking Post-Write Syntax Gate**: Automatically checks `.json`, `.js`/`.mjs`/`.cjs`, `.ts`, `.py`, `.sh`, `.xml`, `.toml`, and `.yaml`/`.yml` (including multi-document YAML) right after `workspace_write` / `workspace_edit`, reporting exact line numbers on syntax errors.

---

## 4. Cross-Platform Workflows & Real-World Cases

1. **Android Phone → Linux Host Async Build & Wake-Up**:
   Send a one-line request from an Android companion/chat client; the Linux host runs long tests asynchronously via `workspace_run` without blocking chat or polling loops, then pushes back a concise `~2 KiB` redacted completion summary on `workspace.job` (with a gentle non-killing stall notice after 10 minutes of silence).
2. **Windows Config Edit + Automatic `gb18030` Decoding**:
   Edit a YAML/JSON/PowerShell file on Windows with instant post-write syntax line diagnostics; when legacy Windows console tools emit GBK/GB18030 output, `workspace_run` detects UTF-8 replacement drift and seamlessly switches to `gb18030` while reclaiming child process trees via Windows Job Objects.
3. **Chat-Driven Sandbox Trial & Hash-Pinned Rollout**:
   Admin checks host readiness with `/wse status` → agent runs `workspace_subagent { sandbox: true, sandboxNetwork: "none", tests: "node --test" }` → admin verifies diff, exit code, `rlimit` status, and 64-hex `bundleHash` via `/wse inspect <laneId>` → ships cleanly with `/wse approve <laneId> <bundleHash>`.
4. **Local Skill Graduation with Dual SHA-256 Pinning (`allowSkills`)**:
   Split reusable routines into a soft `SKILL.md` wrapper and deterministic `run.mjs` (`--check` / `--selftest` / `--dry-run`). With `requireSkillApproval: true`, only skills whose `SKILL.md` and `entry` hashes both match `approved-skills.json` enter the `<= 1 KB` prompt index; tampered skills are immediately blocked.

---

## 5. Verification & License

```sh
# 1. Verify describe.json & ENV_PROMPT.md parity (prepack gate)
node scripts/describe.mjs --check

# 2. Build & verify isolated public/unbound profile packages
node scripts/build-profiles.mjs --verify

# 3. Run full regression test suite
node --test
```

Licensed under **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)**. See [LICENSE](LICENSE) and [SECURITY.md](SECURITY.md) for full threat model and audit references.
