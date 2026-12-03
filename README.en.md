![OhMyCode · An open workspace for coding agents](docs/images/readme-header.svg)

<p align="center"><a href="./README.md">简体中文</a> · <strong>English</strong></p>

Let agents write code, operate a browser, and connect to your Android device.

OhMyCode is an open-source, desktop-first agent workspace with your choice of OpenAI-compatible
models, local tools, and coordinator-led parallel agents. The desktop app runs on Windows and macOS.

[Download](https://github.com/Covfefeable/ohmycode/releases/latest) · [Development](#development-environment) · [Architecture](docs/architecture.md)

![OhMyCode light theme: parallel multi-agent canvas](docs/images/multi-agent-chat.png)

## Highlights

- **Code and terminals**: Ripgrep search, bounded file reads, strict patch editing, persistent PTY terminals, streaming Markdown, task plans, and context compaction.
- **Browser automation**: built-in Chromium with page snapshots, clicks, typing, script execution, screenshots, and network diagnostics; resize the panel or detach it into a separate window.
- **Android control**: connect a physical device or external emulator through ADB, or install the built-in emulator on demand. Live video, node targeting, Unicode input, and condition waits are supported; device ownership is exclusive to a conversation and released 3 minutes after a turn ends, unless the same conversation starts another turn.
- **Parallel agents**: clarify the goal and approve a plan before a coordinator dispatches workers into isolated workspaces. The canvas shows relationships, status, and recent activity; the inspector provides conversations, file changes, and the agent's browser.
- **Guidance and decisions**: send instructions to a running coordinator or exchange intermediate worker messages. Inputs arrive before the next model request without cancelling active tools; consequential disagreements can be referred to the user.
- **Approval and recovery**: ordinary conversations offer Always approve manually, Approve for me, and No approval modes. Turn-based file snapshots support diff previews, selective restore, and whole-turn restore with checks for subsequent edits.
- **Models and reasoning effort**: configure level names and parameter keys per model, then select effort for conversations, coordinators, and background tasks. Disabled configurations send no reasoning-effort parameter.
- **Voice and extensions**: streaming speech input, automatic read-aloud, voice chat, custom voices, MCP connections, and Skill installation and synchronization.

### Work in the browser

Keep the page beside the conversation, follow the agent's actions, or interact with the page yourself.

![Agent operating a page in the built-in browser](docs/images/browser-use.png)

### Coordinate parallel tasks on a canvas

The coordinator dispatches workers into separate workspaces and reviews their results. Completed changes can be merged into the main workspace; later batches inherit the merged state.

![Parallel collaboration canvas and worker nodes](docs/images/multi-agent-chat.png)

<details>
<summary>More screenshots: workspace, task setup, run details, Android, and settings</summary>

### Workspace

![OhMyCode workspace and agent conversation](docs/images/workspace-chat.png)

### Collaboration setup

Choose the goal, workspace, coordinator model and reasoning effort, concurrency limit, and decision mode.

![Parallel collaboration setup](docs/images/multi-agent-config.png)

### Run details

Open a node to inspect its conversation and tool activity, file changes, or browser. Canvas nodes retain the latest two activity summaries.

![Agent Run details](docs/images/multi-agent-run-detail.png)

### Android control

![Agent conversation with live Android video](docs/images/android-use.png)

### Personal settings

![Personal settings with account and usage information redacted](docs/images/settings-profile.png)

</details>

The repository also includes an Expo mobile app, a standalone Flask API, and production Compose.
See the [architecture](docs/architecture.md) and [backlog](docs/issues.md) for boundaries such as Android
image compatibility and desktop signing. See [operation approval](docs/operation-approval.md) and [workspace snapshots](docs/workspace-snapshots.md) for approval behavior and restore coverage.

## Technology Stack

- Client: Electron, React, TypeScript, Vite, react-i18next
- Agent Runtime: persistent Electron Main runtime, PTY terminals, and file tools
- Server: Python 3.12, Flask, SQLAlchemy, JWT
- Infrastructure: PostgreSQL, Redis, Docker Compose
- Retrieval and asynchronous jobs: pgvector, Celery, MinIO
- Model protocol: OpenAI-compatible Chat Completions with SSE streaming

## Repository Layout

```text
api/
  app/routes/          HTTP routes and protocol adaptation only
  app/services/        Business logic, model requests, context, and collaboration orchestration
  app/models/          PostgreSQL persistence models
  migrations/          Flask-Migrate / Alembic migrations
  tests/               Server tests

desktop/
  electron/runtime/    Persistent Agent Runtime and event Journal
  electron/terminal/   Persistent PTY terminal management
  electron/files/      File operations, strict patches, and tool-result storage
  electron/ipc/        Narrow Renderer to Electron Main IPC boundary
  src/pages/           Page composition
  src/features/        Feature components
  src/shared/          Shared UI, localization, and foundations

mobile/
  src/app/             Expo Router routes and navigation boundary
  src/features/        Mobile authentication and chat features
  src/shared/          API, SecureStore, theme, and localization adapters

packages/
  design-tokens/       Shared semantic design variables for desktop and mobile
  web-effects/         Shared Three.js effects for desktop and mobile web
  browser-use/         Built-in browser sessions, page tools, and screenshots
  android-use/         ADB device connections, live video, and UIAutomator actions
  protocol/            Thread / Turn / Item event protocol
  tool-contracts/      Platform-independent tool definitions and execution contracts
  agent-runtime/       Platform-independent event Journal, stream parsing, Tool Loop, and Turn execution

docker/                Full and dependency-only Compose configurations
```

## Architecture

```mermaid
flowchart LR
    UI[React Renderer<br/>UI and streaming timeline]
    IPC[Preload / IPC<br/>Restricted client interface]
    RT[Desktop Runtime Host<br/>Shared Thread / Turn / Item Runtime]
    JOURNAL[Event Journal<br/>Ordering, subscriptions, and replay]
    TOOLS[Local tools<br/>Terminal / Files / Browser / Android]
    API[Flask API<br/>Application services and SSE subscriptions]
    MODEL[OpenAI-compatible LLM]
    DB[(PostgreSQL)]
    CACHE[(Redis)]
    OBJECT[(MinIO)]
    WORKER[Celery Worker / Beat]
    MOBILE[Expo Mobile<br/>Mobile-safe tools]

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

Responsibility boundaries:

- The React Renderer owns presentation and interaction, not the authoritative state of active tasks.
- The shared Agent Runtime owns Turns and the Tool Loop. Desktop Runtime Host binds IPC, local tools,
  and terminal sessions.
- Desktop and Mobile Runtime Registries are the source of truth for tool capabilities and schemas.
  Flask validates, persists, and forwards the tool snapshot for each Run.
- Event Journal assigns monotonically increasing sequence numbers per Turn and supports resubscription
  and incremental replay.
- Flask owns authentication, configuration, project data, model request submission and SSE subscriptions.
  Workers construct context, execute individual model requests and persist output; the client Runtime
  continues to own the tool loop.
- PostgreSQL stores users, projects, conversations, messages, runs, and collaboration data.
- Redis provides health checks, Celery broker and result transport, and distributed locks for
  Capability Embedding reconciliation.
- MinIO stores avatars and synchronized Skills. pgvector stores Capability Embeddings for retrieval.
- Mobile reuses the shared Runtime but registers only mobile-safe capabilities such as task planning,
  Skills, HTTP MCP, and long tool-result reads. It does not expose local files, terminals, or stdio MCP.

## Thread / Turn / Item

The runtime protocol uses three core concepts:

- `Thread`: a resumable conversation, corresponding to a persisted Conversation.
- `Turn`: one complete user request through completion, failure, or interruption, corresponding to an AgentRun.
- `Item`: an atomic activity inside a Turn, such as reasoning, an agent message, a command, or a file edit.

```mermaid
stateDiagram-v2
    [*] --> TurnStarted: turn.started
    TurnStarted --> ItemRunning: item.started
    ItemRunning --> ItemRunning: item.delta
    ItemRunning --> ItemCompleted: item.completed
    ItemCompleted --> ItemRunning: next activity
    ItemCompleted --> TurnCompleted: turn.completed
    TurnStarted --> TurnFailed: turn.failed
    ItemRunning --> TurnFailed: turn.failed
    TurnStarted --> TurnInterrupted: turn.interrupted
    ItemRunning --> TurnInterrupted: turn.interrupted
    TurnCompleted --> [*]
    TurnFailed --> [*]
    TurnInterrupted --> [*]
```

Every Runtime event includes `threadId`, `turnId`, and `sequence`. Items follow the
`started → delta → completed` lifecycle, so the UI does not need separate state heuristics for
reasoning, messages, and tools.

## Agent Execution Flow

```mermaid
sequenceDiagram
    participant U as User
    participant UI as React Renderer
    participant R as Agent Runtime
    participant A as Flask Agent Service
    participant W as Celery Worker
    participant L as LLM Provider
    participant T as Local Tools

    U->>UI: Submit task
    UI->>R: startTurn(threadId, content)
    R-->>UI: turnId
    R->>A: Create AgentRun with the same ID
    A->>W: Submit durable model request
    W->>L: Start streaming model request
    L-->>W: reasoning / content / tool call
    W-->>A: Persist stream events for subscription and replay
    A-->>R: SSE events
    R-->>UI: Item events
    alt Model requests a tool
        R->>T: Execute command or file operation
        T-->>R: Tool result
        R->>A: resume(turnId, results)
        A->>W: Submit next model request with tool results
    else Model returns a final answer
        A-->>R: Complete and persist message
        R-->>UI: turn.completed
    end
```

The Runtime remains alive in Electron Main. Switching pages or conversations only removes the
Renderer subscription and does not cancel the Turn. When a Thread is reopened, the client first
subscribes to the live channel, then reads a Snapshot and deduplicates replayed events by `sequence`.
Runtime events are written to local SQLite before publication. After Electron restarts, unfinished
Turns become explicitly interrupted and the client attempts to cancel their server-side AgentRuns.

When the user stops a task, the Runtime first marks the Turn as interrupting, then cancels the model
stream, stops terminals started by that Turn, asks Flask to persist partial output, and finally emits
`turn.interrupted`. This avoids races between interruption and natural completion.

## Multi-Agent

Multi-Agent uses a coordinator and parallel workers, sharing the Agent Runtime, Turn, tools, and event timeline used by ordinary conversations.

1. Submit a goal and workspace. The coordinator clarifies missing information and proposes a plan for user confirmation.
2. Dispatch workers up to the concurrency limit, each with an isolated workspace and an optional independent browser tab.
3. User guidance, coordinator instructions, and intermediate worker reports arrive before the next model request without interrupting active tools. Messages wake an idle coordinator.
4. Use `list_agents` to inspect elapsed time, Item counts, tool-call counts, and current activity. Item counts are not model-request counts.
5. Review worker results and merge completed changes. Resolve conflicts and consequential disagreements according to the selected decision mode, then finish after acceptance.

Collaboration automatically allows tool operations without manual approval. An isolated workspace is not an operating-system sandbox. See [operation approval](docs/operation-approval.md) for the three modes used by ordinary conversations.

## Development Environment

### Prerequisites

- Python 3.12 with `uv`
- Node.js 22+ with pnpm
- Docker Desktop

Copy local environment files. Never commit real `.env` files:

```bash
cp docker/.env.example docker/.env
cp api/.env.example api/.env
cp desktop/.env.example desktop/.env
```

Install JavaScript workspace dependencies from the repository root:

```bash
pnpm install --frozen-lockfile
```

`MINIO_ACCESS_KEY` and `MINIO_SECRET_KEY` in `api/.env` must match `MINIO_ROOT_USER` and
`MINIO_ROOT_PASSWORD` in `docker/.env`. Otherwise avatar and Skill uploads return
`object_storage_unavailable`. Keep both files synchronized if you change either side.

Start PostgreSQL, Redis, and MinIO:

```bash
docker compose --env-file docker/.env -f docker/docker-compose.dev.yml up -d
```

Initialize the API:

```bash
cd api
uv sync
uv run flask --app manage:app db upgrade
```

Run the API, Celery Worker, and Celery Beat in separate terminals.

API:

```bash
cd api
uv run flask --app manage:app run --host 0.0.0.0 --port 8765 --debug
```

Celery Worker on macOS or Linux:

```bash
cd api
uv run celery -A celery_app:celery worker --loglevel=info
```

Celery Worker on Windows PowerShell:

```powershell
cd api
uv run celery -A celery_app:celery worker --loglevel=info --pool=solo
```

Celery Beat:

```bash
cd api
uv run celery -A celery_app:celery beat --loglevel=info
```

Worker executes model requests and other asynchronous tasks; chat requires a running Worker.
HTTP disconnects do not stop inference. Reconnection replays the current request with client-side
event-ID deduplication. Beat republishes queued model requests, checks execution leases, and schedules
Capability Embedding reconciliation and AgentEvent cleanup. Both require Redis. AgentEvents are retained for at least 90 days and are
removed only when a complete run summary covers the final event and no persisted content references
their `resultRef/runId`. `AGENT_EVENT_RETENTION_DAYS` may extend retention but cannot reduce it below
90 days.

Start the desktop app:

```bash
cd desktop
pnpm dev
```

In development, Electron connects to an already running and compatible API at `127.0.0.1:8765`.
It never starts Flask automatically. Packaged clients connect only to the external API and do not
bundle the Python server.

### Mobile

The mobile app uses Expo SDK 54 and works with the App Store version of Expo Go. Development mode
derives the computer's LAN address from the Expo development server and connects to port `8765` on
that computer. You may explicitly override it in `mobile/.env`:

```dotenv
EXPO_PUBLIC_API_URL=http://192.168.1.10:8765
```

For device testing, do not use `127.0.0.1`. Use the development computer's LAN address and keep both
devices on the same network.

Start mobile development:

```bash
pnpm --dir mobile start
```

Clear the Metro cache when needed:

```bash
pnpm --dir mobile exec expo start --clear
```

Run in a browser:

```bash
pnpm --dir mobile web
```

Web development requests access `EXPO_PUBLIC_API_URL` directly without a frontend proxy. Flask
`CORS_ORIGINS` must include the Expo Web origin, such as `http://localhost:8081`.

Windows and WSL virtual environments are not interchangeable. Recreate `.venv` after switching
environments:

```bash
uv venv --clear .venv
uv sync
```

## Packaging the Client

The client includes the native `node-pty` module. Install dependencies and package on the target
operating system: build Windows installers on Windows and macOS installers on macOS. Do not copy
`desktop/node_modules` between operating systems.

### Windows x64

Run in Windows PowerShell:

```powershell
cd desktop
pnpm install --frozen-lockfile
pnpm dist:win
```

The command builds TypeScript, the Renderer, and Electron Main before creating an NSIS installer:

```text
desktop/release/OhMyCode-Setup-<version>-x64.exe
```

### macOS (Apple Silicon / Intel)

Run on a Mac:

```bash
cd desktop
pnpm install --frozen-lockfile
pnpm dist:mac
```

The command creates Apple Silicon arm64 and Intel x86_64 DMGs:

```text
desktop/release/OhMyCode-Setup-<version>-arm64.dmg
desktop/release/OhMyCode-Setup-<version>-x64.dmg
```

The current build does not configure Windows code signing or Apple Developer ID signing and
notarization. Distribution may therefore trigger SmartScreen or Gatekeeper warnings. Configure the
appropriate platform certificates before a broader public release, and never commit certificates,
passwords, or Apple credentials.

If macOS reports that the app is damaged, verify the release SHA-256 checksum, move the app to
Applications, and run this only for your trusted OhMyCode installation:

```bash
xattr -dr com.apple.quarantine "/Applications/OhMyCode.app"
```

This removes quarantine only for this app, not system-wide security checks. Adjust the path if needed.

### GitHub Release

Push a tag that matches the version in `desktop/package.json`. `.github/workflows/release.yml` uses
the GitHub Actions `GITHUB_TOKEN` to build Windows x64, macOS arm64 and macOS x64 installers, generate SHA-256
checksums, and publish them to GitHub Releases:

```bash
git tag v1.2.1
git push origin v1.2.1
```

The workflow fails immediately when the tag and client version differ.

Packaged clients use the production API address in `desktop/electron/config.ts`. Installers do not
contain the Flask API, Celery Worker, Celery Beat, PostgreSQL, Redis, or MinIO.

## Server Deployment

The desktop client currently connects through Nginx at `http://ai.llmol.com:8765` by default. Override
the address with `OHMYCODE_API_URL` when needed. A remote address never triggers a local Flask sidecar.

Copy and edit the production environment file on the server:

```bash
cp docker/.env.example docker/.env
```

Generate unique random values for `SECRET_KEY`, `JWT_SECRET_KEY`, and `DB_PASSWORD`. The production
API refuses to start if either application key is shorter than 32 characters or retains an example
value. Then run:

```bash
docker compose --env-file docker/.env -f docker/docker-compose.yml up -d --build
docker compose --env-file docker/.env -f docker/docker-compose.yml ps
curl http://127.0.0.1:${EXPOSE_HTTP_PORT:-8765}/api/health
```

Production Compose exposes HTTP and HTTPS only through Nginx. API, PostgreSQL, Redis, and MinIO are
not directly published to the host. The firewall only needs the configured `EXPOSE_HTTP_PORT` and
`EXPOSE_HTTPS_PORT`. Proxy buffering is disabled for SSE streams, with configurable long-connection
timeouts.

For production, place the certificate and private key in `docker/nginx/ssl/`, set `ENABLE_SSL=true`,
and switch the client production address to HTTPS. Never commit certificates, private keys, or data
under `docker/volumes/`. See `docker/README.md` for details.

## Validation

GitHub Actions runs API, client, empty-database migration, and Compose validation in parallel for
pushes to `main` and Pull Requests. Installer signing and publishing use a separate release workflow.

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

Root `pnpm typecheck` covers shared packages, Desktop, and Mobile. Changes involving runtime,
persistence, IPC, authentication, migrations, or file tools should also run the relevant focused tests
and the complete checks for the affected application.

See [automated testing](./docs/testing.md) for test layers, isolated PostgreSQL schemas, commands,
and device-level limitations. CI also runs Runtime and file-tool regression on Windows and macOS.

## Development Rules

Repository-wide development rules live in [AGENTS.md](./AGENTS.md). Before changing a file, continue
searching from its directory for deeper `AGENTS.md` files. The most specific instructions apply.
