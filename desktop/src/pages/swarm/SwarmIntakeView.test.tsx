import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedbackProvider } from "../../features/feedback";
import { SwarmIntakeView } from "./SwarmIntakeView";

vi.mock("../../features/speech/useSpeechInput", () => ({
  useSpeechInput: () => ({ state: "idle", active: false, toggle: vi.fn(), finish: vi.fn() }),
}));
vi.mock("../../features/speech/speech-context", () => ({
  useSpeech: () => ({ settings: { autoPlay: false } }),
}));
vi.mock("../../shared/ui/prompt-editor", () => ({
  usePromptCapabilities: () => [],
  PromptEditor: ({
    value,
    onChange,
    onSubmit,
    disabled,
    ariaLabel,
  }: {
    value: string;
    onChange(v: string): void;
    onSubmit(): void;
    disabled: boolean;
    ariaLabel: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onSubmit();
      }}
    />
  ),
}));

afterEach(cleanup);

beforeEach(() => {
  Object.defineProperty(window, "ohmycode", {
    configurable: true,
    value: {
      conversations: {
        onThreadEvent: () => () => {},
        history: vi.fn().mockResolvedValue({ id: "conv-1", title: "Swarm", messages: [], createdAt: "", updatedAt: "" }),
        threadSnapshot: vi.fn().mockResolvedValue(null),
      },
      capabilities: {
        listSkills: vi.fn().mockResolvedValue([]),
        listMcp: vi.fn().mockResolvedValue([]),
        onChanged: () => () => {},
      },
      speech: {
        getSettings: vi.fn().mockResolvedValue({ enabled: false, autoPlay: false, provider: "openai", model: "", voice: "" }),
        onSettingsChanged: () => () => {},
      },
    },
  });
});

describe("SwarmIntakeView", () => {
  it("renders interactive clarifying options and submits user selections", async () => {
    const onAnswerQuestions = vi.fn().mockResolvedValue(undefined);
    const task = {
      id: "task-1",
      projectId: "proj-1",
      workspacePath: "/demo/project",
      title: "Refactor Auth",
      goal: "Refactor authentication module",
      status: "clarifying" as const,
      coordinatorModelId: "model-1",
      reasoningEffort: "",
      decisionMode: "user" as const,
      enabledSkillIds: [],
      enabledMcpIds: [],
      maxConcurrency: 4,
      plan: null,
      pendingQuestions: [
        { id: "auth_mode", question: "Select token format", options: ["JWT", "Opaque"], multiSelect: false },
      ],
      pendingDecision: null,
      baseTree: "",
      summary: null,
      errorCode: null,
      agents: [
        {
          id: "coord-1",
          taskId: "task-1",
          parentAgentId: null,
          conversationId: "conv-1",
          role: "Coordinator",
          prompt: "Refactor authentication module",
          isCoordinator: true,
          needsBrowser: false,
          modelId: "model-1",
          status: "idle" as const,
          sandboxPath: "",
          baseTree: "",
          afterTree: "",
          changedFiles: [],
          merged: false,
          summary: null,
          errorCode: null,
          createdAt: new Date().toISOString(),
          completedAt: null,
        },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    render(
      <FeedbackProvider>
        <SwarmIntakeView
            task={task}
            workspacePath="/demo/project"
            models={[]}
            skills={[]}
            mcps={[]}
            onSelectWorkspace={async () => "/demo/project"}
            onCreateTask={async () => {}}
            onAnswerQuestions={onAnswerQuestions}
            onSteerCoordinator={async () => {}}
            onConfirmPlan={async () => {}}
          onStopTask={async () => {}}
        />
      </FeedbackProvider>,
    );

    expect(screen.queryByText(/任务配置|Configure/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "JWT" }));
    fireEvent.click(screen.getByRole("button", { name: /提交确认|Submit answers/i }));

    await waitFor(() => {
      expect(onAnswerQuestions).toHaveBeenCalledWith({ auth_mode: "JWT" });
    });
  });

  it("submits selected maxConcurrency when creating a new collaboration", async () => {
    const onCreateTask = vi.fn().mockResolvedValue(undefined);

    render(
      <FeedbackProvider>
        <SwarmIntakeView
          task={null}
          workspacePath="/demo/project"
          models={[{ id: "m-1", name: "Claude", baseUrl: "", model: "claude", contextLength: 128000, supportsVision: false }]}
          skills={[]}
          mcps={[]}
          onSelectWorkspace={async () => "/demo/project"}
          onCreateTask={onCreateTask}
          onAnswerQuestions={async () => {}}
          onSteerCoordinator={async () => {}}
          onConfirmPlan={async () => {}}
          onStopTask={async () => {}}
        />
      </FeedbackProvider>,
    );

    const concurrencyTrigger = screen.getByRole("button", { name: /最大并行子 Agent 数|Max parallel workers/i });
    fireEvent.click(concurrencyTrigger);
    fireEvent.click(screen.getByRole("option", { name: /6/ }));

    const editor = screen.getByRole("textbox");
    fireEvent.change(editor, { target: { value: "Implement parallel feature" } });
    fireEvent.keyDown(editor, { key: "Enter" });

    await waitFor(() => {
      expect(onCreateTask).toHaveBeenCalledWith(
        expect.objectContaining({
          goal: "Implement parallel feature",
          workspacePath: "/demo/project",
          maxConcurrency: 6,
        }),
      );
    });
  });

  it("renders proposed plan steps and confirms execution", async () => {
    const onConfirmPlan = vi.fn().mockResolvedValue(undefined);
    const task = {
      id: "task-2",
      projectId: "proj-1",
      workspacePath: "/demo/project",
      title: "Build Dashboard",
      goal: "Build metrics dashboard",
      status: "ready_to_run" as const,
      coordinatorModelId: "model-1",
      reasoningEffort: "",
      decisionMode: "coordinator" as const,
      enabledSkillIds: [],
      enabledMcpIds: [],
      maxConcurrency: 4,
      plan: { summary: "Two parallel workstreams", steps: ["Backend endpoints", "Frontend charts"] },
      pendingQuestions: null,
      pendingDecision: null,
      baseTree: "",
      summary: null,
      errorCode: null,
      agents: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    render(
      <FeedbackProvider>
        <SwarmIntakeView
            task={task}
            workspacePath="/demo/project"
            models={[]}
            skills={[]}
            mcps={[]}
            onSelectWorkspace={async () => "/demo/project"}
            onCreateTask={async () => {}}
            onAnswerQuestions={async () => {}}
            onSteerCoordinator={async () => {}}
            onConfirmPlan={onConfirmPlan}
          onStopTask={async () => {}}
        />
      </FeedbackProvider>,
    );

    expect(screen.getByText("Backend endpoints")).toBeTruthy();
    expect(screen.getByText("Frontend charts")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /确认并开始并行执行|Confirm & launch canvas/i }));

    await waitFor(() => {
      expect(onConfirmPlan).toHaveBeenCalledTimes(1);
    });
  });
});
