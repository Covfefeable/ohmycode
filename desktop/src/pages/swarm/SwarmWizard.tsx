import { useState } from "react";
import { Button } from "../../shared/ui/button";
import styles from "./SwarmWizard.module.css";

export type SwarmWizardStep = "configure" | "clarify" | "confirm";

export type SwarmCapabilityOption = { id: string; name: string };
export type SwarmQuestionItem = { id: string; question: string; options: string[]; multiSelect?: boolean };
export type SwarmPlanPreview = { summary: string; steps: string[] };

type SwarmWizardProps = {
  step: SwarmWizardStep;
  workspacePath: string;
  models: SwarmCapabilityOption[];
  skills: SwarmCapabilityOption[];
  mcps: SwarmCapabilityOption[];
  questions?: SwarmQuestionItem[] | null;
  plan?: SwarmPlanPreview | null;
  onSelectWorkspace: () => void;
  onSubmitConfig: (config: {
    goal: string;
    coordinatorModelId: string;
    enabledSkillIds: string[];
    enabledMcpIds: string[];
    decisionMode: "user" | "coordinator";
  }) => void;
  onSubmitAnswers: (answers: Record<string, string | string[]>, freeText: string) => void;
  onConfirmPlan: () => void;
  onRevisePlan: (note: string) => void;
};

export function SwarmWizard({
  step,
  workspacePath,
  models,
  skills,
  mcps,
  questions,
  plan,
  onSelectWorkspace,
  onSubmitConfig,
  onSubmitAnswers,
  onConfirmPlan,
  onRevisePlan,
}: SwarmWizardProps) {
  const [goal, setGoal] = useState("");
  const [modelId, setModelId] = useState(models[0]?.id ?? "");
  const [skillIds, setSkillIds] = useState<string[]>([]);
  const [mcpIds, setMcpIds] = useState<string[]>([]);
  const [decisionMode, setDecisionMode] = useState<"user" | "coordinator">("user");
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [freeText, setFreeText] = useState("");
  const [reviseNote, setReviseNote] = useState("");

  const toggle = (list: string[], id: string, setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  return (
    <div className={styles.wizard}>
      <div className={styles.stepBar}>
        <span className={`${styles.stepPill} ${step === "configure" ? styles.active : ""}`}>1. 任务配置</span>
        <span className={`${styles.stepPill} ${step === "clarify" ? styles.active : ""}`}>2. 信息澄清</span>
        <span className={`${styles.stepPill} ${step === "confirm" ? styles.active : ""}`}>3. 方案确认</span>
      </div>

      {step === "configure" && (
        <div className={styles.card}>
          <div className={styles.field}>
            <label className={styles.label}>目标描述</label>
            <textarea
              className={styles.textarea}
              rows={4}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="描述你希望多 Agent 协作完成的目标..."
            />
          </div>

          <div className={styles.field}>
            <label className={styles.label}>工作区</label>
            <div className={styles.optionGroup}>
              <input className={styles.input} value={workspacePath} readOnly placeholder="请选择项目目录" />
              <Button variant="secondary" onClick={onSelectWorkspace}>选择目录</Button>
            </div>
          </div>

          <div className={styles.field}>
            <label className={styles.label}>主控模型</label>
            <div className={styles.optionGroup}>
              {models.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`${styles.optionChip} ${modelId === m.id ? styles.selected : ""}`}
                  onClick={() => setModelId(m.id)}
                >
                  {m.name}
                </button>
              ))}
            </div>
          </div>

          {skills.length > 0 && (
            <div className={styles.field}>
              <label className={styles.label}>可用 Skill</label>
              <div className={styles.optionGroup}>
                {skills.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`${styles.optionChip} ${skillIds.includes(s.id) ? styles.selected : ""}`}
                    onClick={() => toggle(skillIds, s.id, setSkillIds)}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {mcps.length > 0 && (
            <div className={styles.field}>
              <label className={styles.label}>可用 MCP 工具</label>
              <div className={styles.optionGroup}>
                {mcps.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`${styles.optionChip} ${mcpIds.includes(m.id) ? styles.selected : ""}`}
                    onClick={() => toggle(mcpIds, m.id, setMcpIds)}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className={styles.field}>
            <label className={styles.label}>执行中决策方式</label>
            <div className={styles.optionGroup}>
              <button
                type="button"
                className={`${styles.optionChip} ${decisionMode === "user" ? styles.selected : ""}`}
                onClick={() => setDecisionMode("user")}
              >
                由用户决策
              </button>
              <button
                type="button"
                className={`${styles.optionChip} ${decisionMode === "coordinator" ? styles.selected : ""}`}
                onClick={() => setDecisionMode("coordinator")}
              >
                由 Coordinator 自行处理
              </button>
            </div>
          </div>

          <div className={styles.actions}>
            <Button
              variant="primary"
              disabled={!goal.trim() || !workspacePath}
              onClick={() => onSubmitConfig({ goal: goal.trim(), coordinatorModelId: modelId, enabledSkillIds: skillIds, enabledMcpIds: mcpIds, decisionMode })}
            >
              下一步：开始澄清
            </Button>
          </div>
        </div>
      )}

      {step === "clarify" && (
        <div className={styles.card}>
          {(questions ?? []).map((q) => (
            <div key={q.id} className={styles.field}>
              <label className={styles.label}>{q.question}</label>
              <div className={styles.optionGroup}>
                {q.options.map((opt) => {
                  const cur = answers[q.id];
                  const active = Array.isArray(cur) ? cur.includes(opt) : cur === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      className={`${styles.optionChip} ${active ? styles.selected : ""}`}
                      onClick={() => {
                        if (q.multiSelect) {
                          const prev = Array.isArray(cur) ? cur : [];
                          setAnswers({ ...answers, [q.id]: prev.includes(opt) ? prev.filter((x) => x !== opt) : [...prev, opt] });
                        } else {
                          setAnswers({ ...answers, [q.id]: opt });
                        }
                      }}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <div className={styles.field}>
            <label className={styles.label}>补充说明（可选）</label>
            <textarea
              className={styles.textarea}
              rows={3}
              value={freeText}
              onChange={(e) => setFreeText(e.target.value)}
              placeholder="也可以自行输入补充要求..."
            />
          </div>
          <div className={styles.actions}>
            <Button variant="primary" onClick={() => { onSubmitAnswers(answers, freeText); setFreeText(""); }}>
              提交回答
            </Button>
          </div>
        </div>
      )}

      {step === "confirm" && plan && (
        <div className={styles.card}>
          <div className={styles.field}>
            <label className={styles.label}>执行方案摘要</label>
            <p>{plan.summary}</p>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>拆解步骤</label>
            <ol className={styles.planSteps}>
              {plan.steps.map((item, idx) => <li key={idx}>{item}</li>)}
            </ol>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>如需调整方案，输入修改意见</label>
            <input
              className={styles.input}
              value={reviseNote}
              onChange={(e) => setReviseNote(e.target.value)}
              placeholder="例如：把前端测试拆成独立并行任务..."
            />
          </div>
          <div className={styles.actions}>
            {reviseNote.trim() && (
              <Button variant="secondary" onClick={() => { onRevisePlan(reviseNote.trim()); setReviseNote(""); }}>
                调整方案
              </Button>
            )}
            <Button variant="primary" onClick={onConfirmPlan}>确认并进入画布执行</Button>
          </div>
        </div>
      )}
    </div>
  );
}
