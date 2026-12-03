# Project backlog

This file records current engineering work, not completed issue history. Keep
items outcome-oriented and remove or move them to release notes after delivery.

## Swarm — canvas flickering and blank nodes (P0)

Reported symptom: while a task is running, canvas nodes flicker and sometimes do
not appear at all. Reproduced on task `51e113d4`.

- [ ] **The canvas re-renders the whole graph at token rate, and XYFlow loses its
  measurements.** Four causes share one fix: separate topology from presentation.
  `nodes` / `edges` come straight out of a `useMemo` in `SwarmCanvas.tsx` with no
  `onNodesChange`, so every prop update replaces the array with fresh objects and
  discards the dimension measurements XYFlow reports back — unmeasured nodes
  render hidden, which is the visible flicker. That memo also depends on
  `telemetryMap` and `now`, and it calls `dagre.layout` inside itself, while
  `bindTurnTelemetry` emits on every reasoning delta: a full dagre pass plus a
  re-render of every node runs per token. `fitView` fires 60 ms after
  `task.agents.length` changes, sometimes before nodes are measured, so the
  viewport is fitted to wrong bounds and the canvas looks empty. And `.nodeCard`
  carries `animation: nodeEnter`, replaying the entrance animation on every
  remount. Adopt `useNodesState` + `onNodesChange`, run dagre only when agents are
  added or reparented, patch telemetry via `updateNodeData` instead of rebuilding
  the array, fit once after first measurement, gate the enter animation to new
  agent ids, and coalesce telemetry in the main process before it reaches the
  renderer.

- [ ] **Task subscriptions are never released.** `preload.cts` exposes
  `swarm.subscribe(taskId)` as a one-way `invokeDesktop`, so the `unsubscribe`
  returned by `subscribeSwarmTask` is unreachable from the renderer.
  `SwarmPage` re-subscribes whenever `selectedId` changes, so the main-process
  listener set grows per visited task and events are re-emitted to stale
  closures. Return an unsubscribe channel and track the active task id.

## Swarm — Coordinator cannot observe or steer workers (P0)

Reproduced against task `51e113d4` (status `completed`, two `Browser Probe`
workers). Evidence: `swarm_events` for the task, `messages` rows for each swarm
conversation, and `runtime-events.sqlite` `runtime_turns` / `runtime_events`.

- [ ] **The mailbox drops work: steering input and worker reports are lost
  whenever a Coordinator Turn is live.** One root cause, three symptoms.
  `steerSwarmCoordinator` (`swarm-scheduler.ts:300`) only calls
  `active.mailbox.enqueue(content, phase)` and writes nothing to the server, so
  the text lives in one in-memory queue. `CoordinatorMailbox.drain`
  (`coordinator-mailbox.ts:36-44`) then does `splice(0, queue.length)` **before**
  `await executeTurn(...)` and, on throw, only forwards to `onError` without
  re-queueing. Because `executeTurn` calls `startTurn`, which throws
  `turn_already_running` whenever the Coordinator thread is busy
  (`desktop-runtime-host.ts:116`), anything submitted mid-Turn is dropped.
  Symptoms: (a) steering text typed during a Turn never reaches the Coordinator
  conversation — in the observed run `messages` holds six rows and the only
  `user` rows are the initial brief, the clarifying answer and the plan
  confirmation, while the UI cleared the input box
  (`SwarmCanvas.tsx:374-376`) and reported nothing; (b) the second worker
  completion message (`swarm-scheduler.ts:420`) lands while the first is still
  being executed and is lost the same way; (c) `createActiveTask` returns early
  for `completed` / `cancelled` / `failed` tasks (`swarm-scheduler.ts:128`) but
  the batch is already spliced, so a batch addressed to a finished task vanishes
  without a trace. Fix: `peek` → `executeTurn` → `shift` only on success,
  re-queue with backoff on failure, treat `turn_already_running` as retryable
  rather than fatal, and persist mailbox items server-side (or in
  `runtime_followups`) so a dropped message is at least observable.

- [ ] **No tool lets the Coordinator query worker state.** The running-phase tool
  set (`swarm-plugin.ts:54-108`) is exactly `spawn_agent`, `send_agent_message`,
  `stop_agent`, `merge_agent_changes`, `ask_user_decision`, `complete_task`.
  There is no `list_agents` / `get_agent_status`, so the Coordinator's only way to
  ask "is this worker still working?" is to nudge it and hope for a Turn. Observed
  consequence: the workers finished at 09:06:36 and 09:06:49, yet the Coordinator
  kept nudging them at t+194 s and t+201 s, gave up and called `stop_agent` on
  both at t+453 s, and only completed at 09:14:21 — a 506.9 s Turn, 2 020 events,
  for work that took 45 s. Add a read-only listing tool returning `role`,
  `status`, `changedFiles` and `summary`.

- [ ] **Finished workers are mistaken for live ones and get a new Turn.**
  `sendSwarmWorkerMessage` inspects `activeThreadTurn` only
  (`swarm-scheduler.ts:464`); when the worker has already finished, the message
  starts a *new* Turn on the worker thread. That is why each worker thread in the
  observed run ends with three `completed` Turns: the initial task, a "status
  confirmation" nudge and a "final reminder in 30 seconds" nudge, each doing a
  full model round-trip to restate a result the Coordinator already had. Check
  persisted agent status before reopening a Turn, and refuse to restart a worker
  that is `completed` / `cancelled` / `failed`.

## Swarm — settings that do nothing (P1)

Persisted, shown in the UI, never consumed by the scheduler. Three fields, one
decision each: implement or remove.

- [ ] **`maxConcurrency` is inert.** Clamped 1–8, serialized, read nowhere;
  `spawnSwarmWorker` has no gate, so N `spawn_agent` calls start N Turns at once.
  Cost: unbounded spend and provider rate limiting, sandbox materialisation
  serialised inside the Coordinator's tool call, more `merge-tree` conflicts
  because every worker forks the same `baseTree`, and silent queueing on merge.
  The intake view never submits the field, so it is always the default of 4. Add
  a per-task gate, a selector, and a 409 when the limit is reached.

- [ ] **`enabledSkillIds` / `enabledMcpIds` are inert.** Neither injection nor
  restriction: selected Skills/MCPs are not preloaded (two extra discovery
  round-trips) and unselected ones stay fully usable. The selection is
  task-scoped while the tool set is built per Turn, `SwarmAgent` has no
  capability columns, and no `startTurn` call site passes
  `initialDynamicDefinitions`. Decide task- versus agent-level inheritance, then
  implement or remove the selector.

- [ ] **`needsBrowser` has only its teardown half.** Workers close their browser
  session on completion, but nothing creates the isolated tab.

## Swarm — remove the four-step stepper (P1)

- [ ] **Delete the `1 任务配置 · 2 交互澄清 · 3 方案确认 · 4 画布执行` progress
  strip.** It lives in `SwarmIntakeView.tsx:209-232` and renders four static
  `stepItem` spans (`styles.stepper` / `stepItem` / `stepNum` / `done` / `active`
  in `SwarmIntakeView.module.css`), backed by the `swarm.stepConfigure` /
  `stepClarify` / `stepConfirm` / `stepExecute` keys in `zh-CN.ts` and `en.ts`.
  It duplicates information the page already conveys (the intake form, the
  question card, the plan card and the canvas are themselves the stages) and it
  is wrong in two ways: step 1 is hard-coded as `done` even on the intake form
  where the configuration is still being edited, and step 4 `画布执行` is shown
  inside a view that never renders the canvas. Remove the markup, the stepper
  and step styles, and the four locale keys; keep the title and workspace meta.

## Swarm — route and service validation (P2)

- [ ] **Route-layer input handling diverges from the rest of the app.**
  `handle_create_task` parses `coordinatorModelId` / `maxConcurrency` with
  unguarded `UUID(...)` / `int(...)`, returning 500 instead of 422; builds
  `DeviceContext` inline with a `"default"` fallback while every other route goes
  through `current_device()` / `validate_device()`, so a missing device header
  succeeds here and fails elsewhere; and `_uuid()` maps a malformed id to
  `404 not_found` while other blueprints use the Flask `<uuid:...>` converter.
  Make the parsers return 422, reuse the shared device helpers, and align the id
  converter.

- [ ] **Service mutators accept state they should reject.** There is no
  state-transition guard outside `confirm_plan`: `complete_task`, `stop_task` and
  `fail_task` set a terminal status unconditionally, so a completed or cancelled
  task can be silently overwritten (for example `fail_task` after
  `complete_task`). `update_agent` writes `status`, `sandbox_path`, `base_tree`,
  `changed_files`, `merged` and `summary` straight from the payload via `setattr`
  with no type or enum check, so an unknown `status` string or a non-list
  `changedFiles` is persisted verbatim and only fails later in serialisation or
  in the canvas class lookup. All twelve mutators share the same lock → mutate
  → `_append_event` → commit shape, which is a natural fit for one
  `_transition(task, allowed_from, next_status, event)` helper plus a typed
  agent update.

- [ ] `service._append_event` allocates `MAX(sequence) + 1` under the unique
  constraint. Safe while one process serialises through `_owned_task(lock=True)`,
  but it will race if orchestration becomes multi-process.

- [ ] Orchestration state lives in a module-level `activeTasks` map; an Electron
  restart leaves tasks with server rows only and no resume path.
  `subscribeSwarmTask` replays telemetry but not events.

## Swarm — duplicated declarations and code organisation (P2)

Same fact written more than once, so the copies must be kept in sync by hand and
have already drifted.

- [ ] **The status machine is declared in five places.** `TERMINAL_AGENT_STATES`
  in `api/app/services/swarm/service.py:10`; two independent inline arrays in
  `swarm-scheduler.ts:128` and `:156` (different order); another in
  `SwarmCanvas.tsx:365`; plus the inline `status` unions in `types.ts:33` and
  `:61`, and the `["clarifying", "ready_to_run"]` check in `SwarmPage.tsx:96`.
  Export one enum/constant set per side and derive the TS unions from it.

- [ ] **`swarm-plugin.ts` restates `types.ts` three times.** The JSON Schema
  literals at `:22-35` and `:43-50` repeat the field shapes of
  `SwarmClarifyingQuestion` and `SwarmPlan` (`types.ts:5-15`), and
  `SwarmToolHandlers` (`:5-14`) declares the same payloads a third time. Derive
  the schemas from the types (or the reverse) so a field rename cannot land in
  one place only.

- [ ] **Every `snake_case` → `camelCase` mapping is written out by hand, three
  times over.** `serialize_agent` (`serializers.py:4-25`) has 19 manual pairs,
  `update_agent` (`service.py:277-290`) lists 8 more in a `field, key` loop, and
  `types.ts` declares the result. Replace the hand-written pairs with one
  declarative mapping table shared by both directions.

- [ ] **`_get_or_create_project` is a near-copy of `create_project`.**
  `service.py:20-40` and `projects/commands.py:28-52` both look up a `Project` by
  `(user, device, path)` and create it when absent, differing only in `kind` and
  in the `project_exists` conflict. Parameterise the existing helper and reuse
  it. (The locked-mutator template itself is already covered by the item above
  about state transitions — one `_transition` helper absorbs `complete_task` /
  `stop_task` / `fail_task`'s identical agent-finalisation loops too.)

- [ ] **Route handlers repeat the same three lines.** Eight handlers in
  `routes/swarm.py` open with `payload = request.get_json(silent=True) or {}`
  and then `_uid()` + `_uuid(task_id)`. One `@json_body` decorator plus the
  shared device/id helpers already suggested in the validation item removes the
  boilerplate.

- [ ] **`swarm-scheduler.ts` wraps the same two patterns nine and ten times.**
  `apiRequest(...)` → `emit({type: "task.updated"})` → `return task` appears in
  `askSwarmQuestions`, `answerSwarmQuestions`, `proposeSwarmPlan`,
  `resolveSwarmDecision`, `confirmSwarmPlan`, `steerSwarmCoordinator` and twice
  more inline inside `getSwarmToolHandlers` (`:233-247`) — the inline copies
  duplicate the standalone `askSwarmDecision` / `completeSwarmTask` wrappers that
  already exist. `patchAgentStatus(...)` → `if (updated) emit({type:
  "agent.updated"})` appears ten times (`:130`, `:159`, `:391`, `:406`, `:442`,
  `:475`, `:488`, `:499`). Extract `callTask(...)` and `emitAgentPatch(...)`.

- [ ] **Smaller scheduler duplicates.** The six-line telemetry reset in
  `createActiveTask` (`:152-153`) and `launchWorkerTurn` (`:383-385`) is the same
  block; `sendSwarmWorkerMessage` resolves `sandboxPath` / `baseTree` twice with
  different fallback orders (`:467-468` and `:473-474`).

- [ ] **`swarm-plugin.ts` `execute` is eight straight `if` branches**
  (`:140-172`), each repeating `String(args.x ?? "")`. A
  `Record<toolName, handler>` table removes the chain and the eight casts at
  once.

- [ ] **Dead defensive branches.**
  `_append_event` writes `payload or {}` (`service.py:78`) although the column is
  `nullable=False` with a `dict` default, and `serialize_event`
  (`serializers.py:35`) guards it again; `serialize_agent` repeats the same for
  `changed_files or []`. `_workspace_name` (`service.py:17`) ends with
  `or PurePosixPath(cleaned).name or cleaned` — the third fallback is
  unreachable for a non-empty path, and picking a path flavour by trying both is
  a guess that one normalising expression replaces. `create_task`'s title
  (`service.py:111`) ends with `or "New swarm"` after `goal` was already
  validated non-empty and stripped, so it cannot trigger. `launchWorkerTurn`
  carries a `turnError` sentinel (`:377-389`) that a `catch`-and-return removes.
  `update_agent` special-cases `errorCode` by string comparison inside the loop
  (`service.py:288-289`), re-expressing the terminal-state rule already checked
  above it. `SwarmAgentTelemetry` marks every field optional (`types.ts:92-99`)
  although `bindTurnTelemetry` seeds `startedAt`, `activeTool` and
  `activeTarget` on the first push, forcing `?.` and `?? 0` at every read site.

- [ ] **`swarm-scheduler.ts` is 534 lines serving four unrelated jobs**:
  telemetry binding (`:67-107`), the mailbox executor closure (`:120-181`), nine
  API wrappers (`:201-353`) and turn lifecycle (`:355-534`). Split into
  `swarm-client.ts`, `telemetry.ts` and `turns.ts`. The `createActiveTask`
  executor (`:121-168`) nests `try` / `finally` / `if` / `await` / `if` three
  deep and owns turns cleanup, telemetry cleanup and status fallback — the most
  likely place for the next defect.

- [ ] **`serialize_task` serialises every agent on the list endpoint** while the
  caller passes `include_events=False` (`routes/swarm.py:46`). The task list only
  renders title, status and workspace path, so the lazy `task.agents` load is an
  N+1 query per task. Add a summary serialiser for list responses.

