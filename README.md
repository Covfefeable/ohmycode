![OhMyCode · An open workspace for coding agents](docs/images/readme-header.svg)

<p align="center"><strong>简体中文</strong> · <a href="./README.en.md">English</a></p>

让 Agent 写代码、操作浏览器，也能连接你的 Android 设备。

OhMyCode 是一个桌面优先的开源 Agent 工作空间，支持自选 OpenAI-compatible 模型、
本地工具和主控调度的并行多 Agent 协作。桌面端支持 Windows 和 macOS。

[下载客户端](https://github.com/Covfefeable/ohmycode/releases/latest) · [本地开发](#开发环境) · [架构说明](docs/architecture.md)

![OhMyCode 浅色界面：并行多 Agent 协作画布](docs/images/multi-agent-chat.png)

## 核心能力

- **代码与终端**：Ripgrep 搜索、有界文件读取、严格补丁编辑和持久 PTY 终端，支持流式 Markdown、任务清单和上下文压缩。
- **浏览器操作**：内置 Chromium，支持页面快照、点击输入、脚本执行、截图及网络诊断；面板可拉伸或切换独立窗口。
- **Android 操控**：通过 ADB 连接真机或外部模拟器，也可按需安装内置模拟器。支持实时投屏、节点定位、中文输入和条件等待；设备按会话独占，每轮结束 3 分钟后自动释放，期间同一会话继续使用可复用连接。
- **并行 Agent 协作**：主控先澄清目标、提出方案，确认后派发子 Agent 到隔离工作区；画布展示依赖关系、状态和最近活动，抽屉查看对话、文件变更与浏览器。
- **引导与决策**：用户可向运行中的主控补充要求，主控与子 Agent 可交换中途消息，在下一次模型请求前注入，不中断当前工具；关键分歧可交由用户决策。
- **审批与恢复**：普通会话支持“始终需要批准 / 帮我批准 / 无需批准”；文件快照按轮次组织，可预览差异、选择性恢复或恢复整轮，恢复前检查后续修改。
- **模型与思考强度**：为模型配置可用档位和参数 key，在会话、协作主控和背景任务中选择；未启用时不发送思考强度参数。
- **语音与扩展**：实时语音输入、自动朗读、聊天模式与自定义音色，以及 MCP 接入、Skill 安装和同步。

### 在浏览器中执行任务

网页和对话并排展示，可查看 Agent 的操作过程，也可以直接接管页面。

![Agent 在内置浏览器中操作页面](docs/images/browser-use.png)

### 在画布中协调并行任务

主控按任务需要派发并行子 Agent，子 Agent 在独立工作区执行并回报结果。完成的文件变更可合并到主工作区，后续批次基于已合并的状态继续工作。

![并行协作画布与子 Agent 节点](docs/images/multi-agent-chat.png)

<details>
<summary>更多界面：工作空间、协作配置、运行详情、Android 与设置</summary>

### 工作空间

![OhMyCode 工作空间与 Agent 对话](docs/images/workspace-chat.png)

### 协作配置

输入目标、选择工作目录、主控模型、思考强度、并行上限和决策方式。

![并行协作任务入口](docs/images/multi-agent-config.png)

### 运行详情

点开节点查看对话和工具活动，切换文件变更或该 Agent 的浏览器；画布节点保留最近两条活动摘要。

![Agent Run 运行详情](docs/images/multi-agent-run-detail.png)

### Android 操控

![Agent 对话与 Android 实时投屏](docs/images/android-use.png)

### 个人设置

![个人设置，账户与使用记录已遮挡](docs/images/settings-profile.png)

</details>

仓库同时包含 Expo 移动端、独立 Flask API 与生产 Compose。Android 镜像兼容性、
桌面分发签名等边界见 [架构文档](docs/architecture.md) 与 [待办清单](docs/issues.md)；操作批准和恢复范围见 [操作批准](docs/operation-approval.md) 与 [文件快照](docs/workspace-snapshots.md)。

## 技术栈

- 客户端：Electron、React、TypeScript、Vite、react-i18next
- Agent Runtime：Electron Main 常驻运行时、PTY 终端、文件工具
- 服务端：Python 3.12、Flask、SQLAlchemy、JWT
- 基础设施：PostgreSQL、Redis、Docker Compose
- 检索与异步任务：pgvector、Celery、MinIO
- 模型协议：OpenAI-compatible Chat Completions，SSE 流式响应

## 目录结构

```text
api/
  app/routes/          HTTP 路由，只处理协议适配
  app/services/        业务逻辑、模型请求、上下文与协作调度
  app/models/          PostgreSQL 数据模型
  migrations/          Flask-Migrate / Alembic 迁移
  tests/               服务端测试

desktop/
  electron/runtime/    常驻 Agent Runtime、事件 Journal
  electron/terminal/   持久 PTY 终端管理
  electron/files/      文件读写、严格补丁与工具结果保存
  electron/ipc/        Renderer 与 Electron Main 的窄 IPC 边界
  src/pages/           页面组合
  src/features/        业务功能组件
  src/shared/          通用 UI、国际化与基础能力

mobile/
  src/app/             Expo Router 路由与导航边界
  src/features/        移动端认证与聊天功能
  src/shared/          API、SecureStore、主题与国际化适配

packages/
  design-tokens/       桌面与移动端共享的语义设计变量
  web-effects/         桌面与移动 Web 共享的 Three.js 视觉效果
  browser-use/         内置浏览器会话、页面工具与截图能力
  android-use/         ADB 设备连接、实时投屏与 UIAutomator 控件操作
  protocol/            Thread / Turn / Item 事件协议
  tool-contracts/      平台无关工具定义与执行契约
  agent-runtime/       平台无关事件 Journal、流式解析、Tool Loop 与 Turn 执行

docker/                完整与依赖服务 Compose 配置
```

## 整体架构

```mermaid
flowchart LR
    UI[React Renderer<br/>页面与流式时间线]
    IPC[Preload / IPC<br/>受限客户端接口]
    RT[Desktop Runtime Host<br/>共享 Thread / Turn / Item Runtime]
    JOURNAL[Event Journal<br/>顺序、订阅与重放]
    TOOLS[本地工具<br/>Terminal / Files / Browser / Android]
    API[Flask API<br/>业务服务与 SSE 订阅]
    MODEL[OpenAI-compatible LLM]
    DB[(PostgreSQL)]
    CACHE[(Redis)]
    OBJECT[(MinIO)]
    WORKER[Celery Worker / Beat]
    MOBILE[Expo Mobile<br/>移动安全工具]

    UI <--> IPC
    IPC <--> RT
    RT <--> JOURNAL
    RT <--> TOOLS
    RT <-->|HTTP + SSE| API
    WORKER <-->|Streaming| MODEL
    API <--> DB
    API <--> CACHE
    API <--> OBJECT
    WORKER <--> DB
    WORKER <--> CACHE
    MOBILE <-->|HTTP + SSE| API
```

职责边界：

- React Renderer 只负责展示与用户交互，不拥有正在执行任务的真实状态。
- 共享 Agent Runtime 负责 Turn 与 Tool Loop；Desktop Runtime Host 绑定 IPC、本地工具和终端会话。
- Desktop/Mobile Runtime Registry 是工具能力和 Schema 的唯一来源；Flask 仅校验、
  持久化并转发每个 Run 的工具快照。
- Event Journal 为每个 Turn 分配单调递增序号，支持重新订阅和增量重放。
- Flask 负责认证、配置、项目数据、模型请求入队与 SSE 订阅；Worker 负责上下文构造、
  单次模型请求和输出持久化，客户端 Runtime 继续掌管工具循环。
- PostgreSQL 保存用户、项目、会话、消息、运行记录和协作数据。
- Redis 提供健康检查、Celery broker/result transport，以及 Capability Embedding
  补偿任务的分布式锁。
- MinIO 保存头像和同步 Skill 等对象；pgvector 保存 Capability Embedding 并支持检索。
- 移动端复用共享 Runtime，但只注册任务计划、Skill、HTTP MCP 和长工具结果读取等
  移动安全能力，不暴露本地文件、终端或 stdio MCP。

## Thread / Turn / Item

运行协议统一使用三个核心概念：

- `Thread`：一段可持续恢复的会话，对应当前持久层的 Conversation。
- `Turn`：一次用户请求到最终完成、失败或停止的完整执行，对应 AgentRun。
- `Item`：Turn 内的原子活动，例如思考、Agent 消息、命令或文件修改，对应 AgentEvent 语义。

```mermaid
stateDiagram-v2
    [*] --> TurnStarted: turn.started
    TurnStarted --> ItemRunning: item.started
    ItemRunning --> ItemRunning: item.delta
    ItemRunning --> ItemCompleted: item.completed
    ItemCompleted --> ItemRunning: 下一项活动
    ItemCompleted --> TurnCompleted: turn.completed
    TurnStarted --> TurnFailed: turn.failed
    ItemRunning --> TurnFailed: turn.failed
    TurnStarted --> TurnInterrupted: turn.interrupted
    ItemRunning --> TurnInterrupted: turn.interrupted
    TurnCompleted --> [*]
    TurnFailed --> [*]
    TurnInterrupted --> [*]
```

所有 Runtime 事件都包含 `threadId`、`turnId` 和 `sequence`。Item 使用
`started → delta → completed` 生命周期，前端不再分别猜测思考、消息和工具的状态。

## Agent 执行流程

```mermaid
sequenceDiagram
    participant U as User
    participant UI as React Renderer
    participant R as Agent Runtime
    participant A as Flask Agent Service
    participant W as Celery Worker
    participant L as LLM Provider
    participant T as Local Tools

    U->>UI: 发送任务
    UI->>R: startTurn(threadId, content)
    R-->>UI: turnId
    R->>A: 创建同 ID 的 AgentRun
    A->>W: 提交持久化的模型请求
    W->>L: 流式模型请求
    L-->>W: reasoning / content / tool call
    W-->>A: 持久化流事件，供订阅与重放
    A-->>R: SSE 事件
    R-->>UI: Item 事件
    alt 模型请求工具
        R->>T: 执行命令或文件操作
        T-->>R: 工具结果
        R->>A: resume(turnId, results)
        A->>W: 携带工具结果提交下一次模型请求
    else 模型给出最终回答
        A-->>R: 完成并持久化消息
        R-->>UI: turn.completed
    end
```

Runtime 在 Electron Main 进程中常驻。切换页面或会话只会取消 Renderer 的订阅，
不会取消 Turn。再次进入 Thread 时，客户端先订阅实时频道，再读取 Snapshot，并按
`sequence` 去重和重放，因此不会丢失切换期间产生的事件。Runtime 事件先写入本地
SQLite 再发布；Electron 进程重启后，未结束的 Turn 会恢复为明确的中断状态，并尝试
取消服务端对应的 AgentRun。

用户停止任务时，Runtime 先将 Turn 标记为正在中断，再取消模型流、停止该 Turn 启动的
终端、通知 Flask 持久化部分输出，最后发布 `turn.interrupted`，避免停止和自然完成互相竞争。

## Multi-Agent

Multi-Agent 采用主控与并行子 Agent 的协作方式，复用普通会话的 Agent Runtime、Turn、工具与事件时间线。

1. 输入目标和工作目录，主控澄清必要信息并提出方案，由用户确认执行。
2. 主控按并行上限派发子任务；各子 Agent 使用独立工作区，可按需使用独立浏览器标签页。
3. 用户引导、主控补充指令和子 Agent 中途回报在下一次模型请求前注入，正在执行的工具继续运行；空闲的主控收到消息后唤醒。
4. 主控通过 `list_agents` 查看耗时、Item 数、工具调用数和当前活动；Item 数不等于模型请求轮数。
5. 子 Agent 完成后回传结果，主控审阅并合并文件变更；有冲突或关键分歧时按决策模式处理，验收后结束任务。

协作模式固定直接允许工具操作，不会弹出人工审批；隔离工作区也不等于操作系统沙箱。普通会话的三种批准模式见 [操作批准](docs/operation-approval.md)。

## 开发环境

### 前置要求

- Python 3.12 与 `uv`
- Node.js 22+ 与 pnpm
- Docker Desktop

复制本地环境配置，真实 `.env` 不得提交：

```bash
cp docker/.env.example docker/.env
cp api/.env.example api/.env
cp desktop/.env.example desktop/.env
```

从仓库根目录安装 JavaScript workspace 依赖：

```bash
pnpm install --frozen-lockfile
```

`api/.env` 中的 `MINIO_ACCESS_KEY` / `MINIO_SECRET_KEY` 必须分别与
`docker/.env` 中的 `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` 保持一致；否则头像和 Skill
对象上传会返回 `object_storage_unavailable`。复制示例后如果修改了一侧，也要同步修改另一侧。

启动 PostgreSQL、Redis 和 MinIO：

```bash
docker compose --env-file docker/.env -f docker/docker-compose.dev.yml up -d
```

初始化 API：

```bash
cd api
uv sync
uv run flask --app manage:app db upgrade
```

分别在独立终端中启动 API、Celery Worker 和 Celery Beat。

API：

```bash
cd api
uv run flask --app manage:app run --host 0.0.0.0 --port 8765 --debug
```

Celery Worker（macOS / Linux）：

```bash
cd api
uv run celery -A celery_app:celery worker --loglevel=info
```

Celery Worker（Windows PowerShell）：

```powershell
cd api
uv run celery -A celery_app:celery worker --loglevel=info --pool=solo
```

Celery Beat：

```bash
cd api
uv run celery -A celery_app:celery beat --loglevel=info
```

Worker 负责模型请求和其他异步任务，聊天也必须启动 Worker。HTTP 断线不会终止推理，
重连会重放当前请求，客户端按事件 ID 去重。Beat 负责模型任务补发、租约检查、存量
Capability Embedding 补偿和 AgentEvent 清理；两者都依赖前面启动的 Redis。AgentEvent 默认至少保留
90 天，且只会清理已有完整运行摘要、摘要覆盖到最后事件并且没有任何持久化内容引用
其 `resultRef/runId` 的历史。可通过 `AGENT_EVENT_RETENTION_DAYS` 延长保留期，但不能缩短到
90 天以下。

启动桌面客户端：

```bash
cd desktop
pnpm dev
```

开发模式下 Electron 连接已经运行且能力兼容的 `127.0.0.1:8765` API，不会自行启动 Flask。
打包后的客户端只连接外部 API，不捆绑 Python 服务端。

### 移动端

移动端使用 Expo SDK 54，可直接使用应用商店版 Expo Go 调试。开发模式默认从 Expo
开发服务器地址推导电脑的局域网 IP，并连接同一台电脑的 `8765` 端口；也可以在
`mobile/.env` 显式覆盖 API 地址：

```dotenv
EXPO_PUBLIC_API_URL=http://192.168.1.10:8765
```

手机调试时不能填写 `127.0.0.1`，应填写开发电脑的局域网 IP，并确保手机与电脑处于同一网络。
启动移动端：

```bash
pnpm --dir mobile start
```

需要清理 Metro 缓存时：

```bash
pnpm --dir mobile exec expo start --clear
```

浏览器调试使用：

```bash
pnpm --dir mobile web
```

Web 开发请求直接访问 `EXPO_PUBLIC_API_URL`，不经过前端代理。Flask 的 `CORS_ORIGINS`
需要包含 Expo Web 的来源，例如 `http://localhost:8081`。

Windows 与 WSL 创建的 `.venv` 不能混用。如果切换运行环境，请执行：

```bash
uv venv --clear .venv
uv sync
```

## 客户端打包

客户端包含 `node-pty` 原生模块，应当在目标操作系统上安装依赖并打包：Windows 安装包在
Windows 上构建，macOS 安装包在 macOS 上构建。不要在不同操作系统之间复制
`desktop/node_modules`。

### Windows x64

在 Windows PowerShell 中执行：

```powershell
cd desktop
pnpm install --frozen-lockfile
pnpm dist:win
```

该命令会先完成 TypeScript、Renderer 和 Electron Main 构建，再生成 NSIS 安装程序：

```text
desktop/release/OhMyCode-Setup-<version>-x64.exe
```

### macOS（Apple Silicon / Intel）

在 Mac 的终端中执行：

```bash
cd desktop
pnpm install --frozen-lockfile
pnpm dist:mac
```

该命令生成 Apple Silicon arm64 和 Intel x86_64 两种 DMG：

```text
desktop/release/OhMyCode-Setup-<version>-arm64.dmg
desktop/release/OhMyCode-Setup-<version>-x64.dmg
```

当前构建没有配置 Windows 代码签名或 Apple Developer ID 签名与公证，因此分发给其他设备
时可能触发 SmartScreen 或 Gatekeeper 提示。正式公开发布前应配置对应平台的签名证书；
不要把证书、密码或 Apple 凭据写入仓库。

如果 macOS 提示应用“已损坏”，先核对 Release 附带的 SHA-256，将应用移入“应用程序”，
再仅对可信的 OhMyCode 执行：

```bash
xattr -dr com.apple.quarantine "/Applications/OhMyCode.app"
```

此操作不会关闭系统全局安全检查；应用路径不同时需替换为实际路径。

### GitHub Release

推送与 `desktop/package.json` 版本一致的 Tag 后，`.github/workflows/release.yml` 会使用
GitHub Actions 自带的 `GITHUB_TOKEN`，分别构建 Windows x64、macOS arm64 和 macOS x64 安装包，
生成 SHA-256 校验文件并发布到当前仓库的 GitHub Releases：

```bash
git tag v1.2.1
git push origin v1.2.1
```

Tag 与客户端版本不一致时，Release workflow 会立即失败，不会发布错误版本。

打包客户端默认连接 `desktop/electron/config.ts` 中的生产 API 地址。安装包不包含 Flask API、
Celery Worker、Celery Beat、PostgreSQL、Redis 或 MinIO。

## 服务端部署

当前桌面客户端默认通过 Nginx 连接 `http://ai.llmol.com:8765`，也可以通过
`OHMYCODE_API_URL` 覆盖。远程地址不会触发 Electron 的本地 API Sidecar。

在服务器上复制并修改生产环境文件：

```bash
cp docker/.env.example docker/.env
```

必须为 `SECRET_KEY`、`JWT_SECRET_KEY` 和 `DB_PASSWORD` 生成独立的随机值；两个应用密钥
少于 32 个字符或仍为示例值时，生产 API 会拒绝启动。然后执行：

```bash
docker compose --env-file docker/.env -f docker/docker-compose.yml up -d --build
docker compose --env-file docker/.env -f docker/docker-compose.yml ps
curl http://127.0.0.1:${EXPOSE_HTTP_PORT:-8765}/api/health
```

生产 Compose 只通过 Nginx 暴露 HTTP/HTTPS，API、PostgreSQL、Redis 和 MinIO 均不直接
暴露到宿主机。服务器防火墙只需放行配置的 `EXPOSE_HTTP_PORT` 和
`EXPOSE_HTTPS_PORT`。SSE 流式响应已关闭代理缓冲，并使用可配置的长连接超时。

正式部署应将证书和私钥放入 `docker/nginx/ssl/`，设置 `ENABLE_SSL=true`，并把客户端
生产地址切换为 HTTPS。证书文件、私钥和 `docker/volumes/` 数据都不得提交。详细说明见
`docker/README.md`。

## 验证

GitHub Actions 会在推送到 `main` 或创建 Pull Request 时并行执行 API、客户端、空库迁移和
Compose 校验。正式安装包签名与发布仍使用独立的发布流程，不在普通 CI 中生成。

```bash
cd api
uv run ruff check app tests evals integration
uv run pytest

cd ..
pnpm check:boundaries
pnpm typecheck
pnpm --dir desktop test:runtime
pnpm --dir desktop test:file-tools
pnpm --dir desktop test:ui
pnpm --dir desktop lint
pnpm --dir desktop build
pnpm --dir mobile lint

docker compose --env-file docker/.env.example -f docker/docker-compose.yml config
docker compose --env-file docker/.env.example -f docker/docker-compose.dev.yml config
```

根目录 `pnpm typecheck` 已覆盖共享 packages、Desktop 和 Mobile 的类型检查；涉及运行时、
持久化、IPC、认证、迁移或文件工具的变更，还应执行相应专项测试和受影响应用的完整检查。

固定任务、真实运行记录评分和版本对比见 [Harness 评测](./docs/harness-evals.md)。
CI 会保存 API 测试报告；评分器测试通过不等同于真实模型任务通过。

测试分层、临时 PostgreSQL schema、统一命令和未覆盖的整机边界见
[自动化测试说明](./docs/testing.md)。CI 还会在 Windows、macOS 上执行 Runtime 与文件工具回归。

## 开发约束

仓库级开发规则位于 [AGENTS.md](./AGENTS.md)。修改某个目录前，还应继续查找该目录到目标文件
路径上的更深层 `AGENTS.md`，更具体的规则优先。
