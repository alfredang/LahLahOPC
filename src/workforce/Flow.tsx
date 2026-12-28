// How a task moved through the team: one column per member, one line per hand-over. Work goes out with a solid
// arrow and every answer comes back with a dashed one, to the agent that asked, until the first agent answers you.
import { Check, CircleAlert, CornerDownLeft, CornerDownRight, Ellipsis, Hourglass } from "lucide-react";
import type { WorkforceState } from "../../shared/bridge";
import { bossOf, duration, flow, seconds, type FlowStep } from "../../shared/workforce/live";
import { isReview, type Run } from "../../shared/workforce/types";
import { Person, Robot } from "./Robot";
import { nameOf } from "./ui";

const LANE = 104;
const short = (s: string, n: number) => { const line = s.replace(/\s+/g, " ").trim(); return line.length > n ? `${line.slice(0, n - 1)}…` : line; };
const STARTED: Partial<Record<Run["origin"], string>> = { schedule: "Schedule", webhook: "Webhook", card: "Board card" };

export function Flow({ state, top, now, open, onPick }: { state: WorkforceState; top: Run; now: number; open?: string; onPick?(id: string): void }) {
  const { team, runs } = state;
  const boss = bossOf(team.members, top);
  const steps = flow(runs, top, boss);
  const outside = STARTED[top.origin] ?? "You";
  const name = (id: string | null) => (id === null ? outside : nameOf(team, id) || "A removed member");
  // A person who gave the task is "You" here, whatever the box on the chart is called; a trigger keeps its own column.
  const started = STARTED[top.origin] !== undefined;
  const lanes = [...new Set(steps.flatMap((s) => [s.from, s.to]))];
  const col = (id: string | null) => lanes.indexOf(id);
  const took = (r: Run) => duration(seconds(r.startedAt, r.endedAt ?? now));
  const busyBelow = (r: Run) => runs.some((c) => c.parentRunId === r.id && c.status === "running" && !isReview(c));
  const answered = (r: Run) => runs.some((c) => c.parentRunId === r.id && !isReview(c));

  const text = (s: FlowStep): [string, string] => {
    const from = name(s.from), to = name(s.to);
    if (s.kind === "task") return [started ? `${STARTED[top.origin]} starts ${to}` : `${from} ${from === "You" ? "give" : "gives"} ${to} the task`, short(top.input, 80)];
    if (s.kind === "ask") return [`${from} asks ${to}`, short(s.run.input, 80)];
    const waits = s.state === "running" && busyBelow(s.run);
    if (s.kind === "back") return s.state === "running"
      ? [`${from} ${waits ? "waits for the team" : "is working"}`, `Then the answer goes back to ${to}`]
      : [s.state === "failed" ? `${from} could not finish, and tells ${to}` : `${from} reports back to ${to}`, `${s.state === "failed" ? "Problem" : "Completed"} · ${took(s.run)}`];
    return s.state === "running"
      ? [`${from} ${waits ? "waits for the team" : answered(s.run) ? "checks the answers and puts them together" : "is working"}`, `Then ${from} answers${started ? "" : ` ${to === "You" ? "you" : to}`}`]
      : [s.state === "failed" ? `${from} could not finish` : started ? `${from} finishes` : `${from} gives ${to === "You" ? "you" : to} the answer`, `${s.state === "failed" ? "Problem" : "Completed"} · ${took(s.run)}`];
  };
  const icon = (s: FlowStep) => s.state === "failed" ? <CircleAlert size={15} />
    : s.state === "running" ? (busyBelow(s.run) ? <Hourglass size={13} /> : <Ellipsis size={15} />)
    : s.kind === "ask" || s.kind === "task" ? <CornerDownRight size={14} /> : s.kind === "answer" ? <Check size={15} strokeWidth={3} /> : <CornerDownLeft size={14} />;
  const chip = (s: FlowStep) => (s.kind === "task" || s.kind === "ask" ? "Task" : s.state === "failed" ? "Problem" : s.state === "running" ? "…" : "Answer");

  return (
    <div className="flowchart" data-flow={top.status}>
      <div className="flowgrid" style={{ gridTemplateColumns: `minmax(210px, 300px) minmax(${lanes.length * LANE}px, 1fr)` }}>
        <p className="flow-key"><span className="key out" />task <span className="key in" />answer back</p>
        <div className="lanes heads" aria-hidden="true">
          {lanes.map((id) => {
            const m = team.members.find((x) => x.id === id);
            return (
              <span key={id ?? "outside"} className="lane-head">
                {id === null || m?.kind === "human" ? <Person /> : <Robot index={Math.max(0, team.members.findIndex((x) => x.id === id))} />}
                <b className="clip">{name(id)}</b>
              </span>
            );
          })}
        </div>
        <ol className="flowsteps" aria-label="How the task moved">
          {steps.map((s, i) => {
            const a = col(s.from), b = col(s.to), n = lanes.length;
            const [title, note] = text(s);
            const left = ((Math.min(a, b) + 0.5) / n) * 100, width = (Math.abs(a - b) / n) * 100;
            const body = (
              <>
                <span className="flow-line">
                  <span className="flow-icon">{icon(s)}</span>
                  <span className="flow-text"><b>{i + 1}. {title}</b><small className="clip">{note}</small></span>
                </span>
                <span className="lanes" aria-hidden="true">
                  {lanes.map((id, l) => <i key={id ?? "outside"} className="life" style={{ left: `${((l + 0.5) / n) * 100}%` }} />)}
                  {a !== b && <span className={`arrow ${b < a ? "to-left" : "to-right"}`} style={{ left: `${left}%`, width: `${width}%` }}><em>{chip(s)}</em></span>}
                </span>
              </>
            );
            const cls = `flow ${s.kind} ${s.state}`;
            return (
              <li key={s.key}>
                {onPick ? <button type="button" className={cls} data-step={s.state} data-kind={s.kind} aria-pressed={open === s.run.id && (s.kind === "back" || s.kind === "answer")} onClick={() => onPick(s.run.id)}>{body}</button>
                  : <div className={cls} data-step={s.state} data-kind={s.kind}>{body}</div>}
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
