// Small pieces the workforce screens share.
import type { AgentGroup } from "../../shared/workforce/style";
import { X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { PlannerBridge, Result, WorkforceBridge, WorkforceState } from "../../shared/bridge";
import { projectTakesMember, projectTakesTeam } from "../../shared/workforce/project";
import { coordinator } from "../../shared/workforce/team";
import { allCrews } from "../../shared/workforce/teams";
import { SAMPLES } from "../../shared/workforce/templates";
import type { Member, Mode, Project, Team } from "../../shared/workforce/types";
import { secureStorage, systemName, thisComputer } from "../platform";

declare global {
  interface Window {
    planner: PlannerBridge;
    workforce: WorkforceBridge;
  }
}

/** The three team structures, as every switch names them. */
export const STRUCTURES: [Mode, string][] = [["hub", "Hub & Spoke"], ["kanban", "Kanban"], ["a2a", "A2A"]];

/** The workforce as the main process holds it, kept current by its change events. */
export function useWorkforce(): WorkforceState | null {
  const [state, setState] = useState<WorkforceState | null>(null);
  useEffect(() => {
    let alive = true;
    const off = window.workforce.onChange((patch) => setState((s) => (s ? { ...s, ...patch } : s)));
    void window.workforce.state().then((s) => alive && setState(s));
    return () => {
      alive = false;
      off();
    };
  }, []);
  return state;
}

export interface Shell {
  /** Shows the consent question when it has not been answered; resolves true once agents may call a model. */
  consent(): Promise<boolean>;
  /** `group` opens an agent's page on that group (spec section 61). */
  editMember(member: Member, isNew?: boolean, group?: AgentGroup): void;
  /** Opens a page; `sub` is a view of Tasks, and `runId` the task to show there. */
  go(view: string, sub?: string, runId?: string | null): void;
}
export const ShellContext = createContext<Shell>({ consent: async () => false, editMember: () => {}, go: () => {} });
export const useShell = () => useContext(ShellContext);

/** Runs a main-process call and returns its value, or shows its error and returns undefined. */
export async function attempt<T>(call: Promise<Result<T>>, onError: (message: string) => void): Promise<T | undefined> {
  try {
    const r = await call;
    if (r.ok) {
      onError("");
      return r.value === undefined ? (true as T) : r.value;
    }
    onError(r.error);
  } catch {
    onError("That did not work. Try again.");
  }
  return undefined;
}

export function Modal({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className={wide ? "wide" : undefined} aria-label={title} onClose={onClose}>
      <div className="modal-head">
        <h2>{title}</h2>
        <button type="button" className="icon" aria-label="Close" onClick={onClose}><X size={16} /></button>
      </div>
      {children}
    </dialog>
  );
}

export function Switch({ label, title, checked, disabled, onChange }: { label: string; title?: string; checked: boolean; disabled?: boolean; onChange(next: boolean): void }) {
  return <button type="button" role="switch" className="switch" aria-label={label} title={title} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>;
}

export function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange(next: boolean): void }) {
  return (
    <div className="setting">
      <span>{label}{hint && <small>{hint}</small>}</span>
      <Switch label={label} checked={checked} disabled={disabled} onChange={onChange} />
    </div>
  );
}

/** Cards, three in a row, or a list (spec section 35): the choice of one page, kept on this device. */
export type Layout = "cards" | "list";
export const LAYOUTS: [Layout, string][] = [["cards", "Cards"], ["list", "List"]];
export function useLayout(key: string): [Layout, (next: Layout) => void] {
  const [layout, set] = useState<Layout>(() => (localStorage.getItem(key) === "list" ? "list" : "cards"));
  return [layout, (next) => { localStorage.setItem(key, next); set(next); }];
}

export function Seg<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick(v: T): void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, name]) => <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onPick(v)}>{name}</button>)}
    </div>
  );
}

/** Whom a task can go to: a team, or one agent or person. The value goes through `assignee`. */
/** With a project that has an assignee, only its team and its members are offered (spec section 34). */
export function AssignOptions({ team, project = null }: { team: Team; project?: Project | null }) {
  const crews = allCrews(team).filter((c) => projectTakesTeam(team, project, c.id));
  const group = (label: string, kind: Member["kind"]) => {
    const members = team.members.filter((m) => m.enabled && m.kind === kind && projectTakesMember(team, project, m.id));
    return members.length > 0 && <optgroup label={label}>{members.map((m) => <option key={m.id} value={`member:${m.id}`}>{m.name}{m.role ? `, ${m.role}` : ""}</option>)}</optgroup>;
  };
  return (
    <>
      {crews.length > 0 && <optgroup label="Teams">{crews.map((c) => <option key={c.id} value={`team:${c.id}`}>{c.name}</option>)}</optgroup>}
      {group("Agents", "agent")}
      {group("People", "human")}
    </>
  );
}
/** The Project menu of a task, a card or a scheduled job. There is none until the company has a project. */
export function ProjectPick({ team, value, onPick }: { team: Team; value: string | undefined; onPick(id: string | undefined): void }) {
  const projects = (team.projects ?? []).filter((p) => !p.archived || p.id === value);
  if (projects.length === 0) return null;
  return (
    <label className="to">Project
      <select className="field" aria-label="Project" value={projects.some((p) => p.id === value) ? value : ""} onChange={(e) => onPick(e.target.value || undefined)}>
        <option value="">No project</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{p.archived ? " (archived)" : ""}</option>)}
      </select>
    </label>
  );
}
/** A task another page starts ("New task" on a project, "Make it a task" on a note): the composer opens with it, once. */
let draft: { text?: string; projectId?: string } = {};
export const draftTask = (next: { text?: string; projectId?: string }) => { draft = next; };
export const takeDraft = () => { const d = draft; draft = {}; return d; };
export const assignee = (value: string): { teamId: string } | { to: string } => (value.startsWith("member:") ? { to: value.slice(7) } : { teamId: value.slice(5) });

/** The time now, every second while something runs. */
export function useNow(ticking: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [ticking]);
  return now;
}

/** A write-only secret: the window can set or remove it, and is only ever told whether one is saved. */
export function SecretInput({ label, isSet, value, onChange, onRemove, onGenerate }: { label: string; isSet: boolean; value: string; onChange(v: string): void; onRemove?(): void; onGenerate?(): void }) {
  return (
    <label>{label}
      <span className="secret">
        <input className="field" type={onGenerate && value ? "text" : "password"} autoComplete="off" spellCheck={false} aria-label={label} value={value}
          placeholder={isSet ? "Saved. Type a new one to replace it" : "Not set"} onChange={(e) => onChange(e.target.value)} />
        {onGenerate && <button type="button" className="btn" onClick={onGenerate}>Generate</button>}
        {isSet && onRemove && <button type="button" className="btn" onClick={onRemove}>Remove</button>}
      </span>
      <small className={isSet ? "good" : undefined}>{isSet ? `Saved in ${secureStorage}. It cannot be shown again.` : `Kept in ${secureStorage} on ${thisComputer}, never in the team file.`}</small>
    </label>
  );
}

/** How a new company starts, and the sample companies to explore (spec sections 11, 14 and 16). Shown only while the team has no members. */
export function StartTeam({ onError }: { onError(message: string): void }) {
  return (
    <>
      <button type="button" className="btn primary" title="You as CEO at the top, with a chief of staff and four AI agents" onClick={() => void attempt(window.workforce.edit({ type: "team.start" }), onError)}>Start with people and AI agents</button>
      {SAMPLES.map((x) => (
        <button key={x.id} type="button" className="btn" title={`${x.title}, ${x.summary}: a team, a business profile, goals, projects and tasks, skills, connectors and workflows to explore`}
          onClick={() => void attempt(window.workforce.edit({ type: "team.sample", sample: x.id }), onError)}>Sample company: {x.title}</button>
      ))}
    </>
  );
}

export const randomSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
export const nameOf = (team: Team, id: string | null) => (id === "admin" ? "Admin" : id === "system" ? "System" : team.members.find((m) => m.id === id)?.name ?? "");
export const isCoordinator = (team: Team, m: Member) => coordinator(team)?.id === m.id;
export const clock = (isoTime: string | null) => (isoTime ? new Date(isoTime).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");

const FEEDBACK = "https://www.tertiaryinfotech.com/contact-us";
/** Opens the feedback page with the run id filled in, and puts the id on the clipboard for the form. */
export function reportProblem(runId: string) {
  void navigator.clipboard?.writeText(`LahLah OPC for ${systemName} ${window.planner.version}, run ${runId}`).catch(() => {});
  void window.planner.openLink(`${FEEDBACK}?app=lahlah-opc-${systemName.toLowerCase()}&run=${encodeURIComponent(runId)}`);
}
