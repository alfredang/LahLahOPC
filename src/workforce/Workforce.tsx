// The Workforce area: its screens, the member editor and the consent question, shared by every screen.
import type { AgentGroup } from "../../shared/workforce/style";
import { BookOpen, Bot, Library as LibraryIcon, Cpu, Target, Brain, Building2, StickyNote, Cable, FolderKanban, Megaphone, CalendarClock, Clock, GitFork, ListChecks, MessageCircle, Sparkles, UserRound, UsersRound } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { WorkforceState } from "../../shared/bridge";
import type { Member } from "../../shared/workforce/types";
import { AiModels } from "./AiModels";
import { Asks } from "./Asks";
import { CeoGoal } from "./CeoGoal";
import { CeoNotes } from "./CeoNotes";
import { CeoUpdate } from "./CeoUpdate";
import { Ontology } from "./Ontology";
import { Projects } from "./Projects";
import { Prompts } from "./Prompts";
import { Channels } from "./Channels";
import { Company } from "./Company";
import { Jobs } from "./Jobs";
import { Connectors, Skills } from "./Library";
import { MemberEditor } from "./MemberEditor";
import { Members } from "./Members";
import { MemoryPage } from "./MemoryPage";
import { OrgChart } from "./OrgChart";
import { Tasks, type TasksView } from "./Tasks";
import { Teams } from "./Teams";
import { CONSENT_TEXT } from "./WorkforceSettings";
import { Modal, ShellContext, attempt, type Shell } from "./ui";

/** The sidebar follows the two ladders (spec section 24). Company holds what is above both; Company Setting is its last row, drawn by App.tsx (spec section 65). */
export const COMPANY_VIEWS = [
  { id: "company", title: "Company Profile", icon: Building2 },
  { id: "ontology", title: "Company Ontology", icon: BookOpen },
  { id: "memory", title: "Company Memory", icon: Brain },
  { id: "providers", title: "AI Providers", icon: Cpu },
] as const;
/** What the CEO reads, wants and writes (spec section 36). */
export const CEO_VIEWS = [
  { id: "update", title: "CEO Update", icon: Megaphone },
  { id: "goal", title: "CEO Goals", icon: Target },
  { id: "notes", title: "CEO Notes", icon: StickyNote },
  { id: "prompts", title: "Prompt Library", icon: LibraryIcon },
] as const;
/** What is done: company goals (on CEO Goals), then projects, then tasks. */
export const WORK_VIEWS = [
  { id: "projects", title: "Projects", icon: FolderKanban },
  { id: "tasks", title: "Tasks", icon: ListChecks },
] as const;
/** Who does it: the org chart, then teams, then people and agents. */
export const WORKFORCE_VIEWS = [
  { id: "org", title: "Org Chart", icon: GitFork },
  { id: "teams", title: "Teams", icon: UsersRound },
  { id: "human", title: "Human", icon: UserRound },
  { id: "agent", title: "Agent", icon: Bot },
] as const;
export const PLUGIN_VIEWS = [
  { id: "connectors", title: "Connectors", icon: Cable },
  { id: "skills", title: "Skills", icon: Sparkles },
  { id: "channels", title: "Channels", icon: MessageCircle },
] as const;
/** Routines (spec section 65): where a job is made and timed. */
export const SCHEDULE_VIEWS = [{ id: "jobs", title: "Scheduled Jobs", icon: Clock }] as const;
/** Every scheduled job as a flow of boxes, after Agent onboarding and Ontology re-training (spec sections 27 and 36). */
export const WORKFLOW_VIEWS = [{ id: "workflows", title: "Agentic Workflows", icon: CalendarClock }] as const;
export const AREA_VIEWS = [...COMPANY_VIEWS, ...CEO_VIEWS, ...WORKFORCE_VIEWS, ...WORK_VIEWS, ...SCHEDULE_VIEWS, ...WORKFLOW_VIEWS, ...PLUGIN_VIEWS] as const;
export type WorkforceView = (typeof AREA_VIEWS)[number]["id"];

export function WorkforceScreen({ view, group, state, tasks }: { view: WorkforceView; group: string | null; state: WorkforceState; tasks: { view: TasksView; run: string | null; onView(v: TasksView, run?: string | null): void } }) {
  switch (view) {
    case "company": return <Company state={state} />;
    case "update": return <CeoUpdate state={state} />;
    case "memory": return <MemoryPage state={state} />;
    case "providers": return <div className="settings" data-ai-providers><AiModels state={state} /></div>;
    case "goal": return <CeoGoal state={state} />;
    case "prompts": return <Prompts state={state} />;
    case "notes": return <CeoNotes state={state} />;
    case "ontology": return <Ontology state={state} />;
    case "projects": return <Projects state={state} />;
    case "tasks": return <Tasks state={state} {...tasks} />;
    case "human":
    case "agent": return <Members key={view} state={state} kind={view} group={group} />;
    case "jobs": return <Jobs key="jobs" state={state} mode="jobs" />;
    case "workflows": return <Jobs key="workflows" state={state} mode="workflows" />;
    case "teams": return <Teams state={state} />;
    case "org": return <OrgChart state={state} />;
    case "connectors": return <Connectors state={state} />;
    case "skills": return <Skills state={state} />;
    case "channels": return <Channels state={state} />;
  }
}

/** Provides the member editor, the questions of waiting tools and the consent question to everything inside it. */
export function WorkforceShell({ state, go, children }: { state: WorkforceState; go: Shell["go"]; children: ReactNode }) {
  const [editing, setEditing] = useState<{ member: Member; isNew: boolean; group?: AgentGroup } | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const waiting = useRef<((agreed: boolean) => void)[]>([]);
  const agreed = useRef(state.device.consent);
  agreed.current = state.device.consent;

  const answer = useCallback((yes: boolean) => {
    setAsking(false);
    for (const resolve of waiting.current.splice(0)) resolve(yes);
  }, []);
  const shell = useMemo<Shell>(() => ({
    consent: () => {
      if (agreed.current) return Promise.resolve(true);
      setAsking(true);
      return new Promise<boolean>((resolve) => waiting.current.push(resolve));
    },
    editMember: (member, isNew = false, group) => setEditing({ member, isNew, group }),
    go,
  }), [go]);

  return (
    <ShellContext.Provider value={shell}>
      {children}
      <Asks state={state} />
      {editing && <MemberEditor key={editing.member.id} member={editing.member} isNew={editing.isNew} group={editing.group} state={state} onClose={() => setEditing(null)} />}
      {asking && (
        <Modal title="Before agents start" onClose={() => answer(false)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            if (await attempt(window.workforce.setDevice({ consent: true }), setError)) answer(true);
          }}>
            <p data-consent-text>{CONSENT_TEXT}</p>
            <p>You can withdraw this in Company Setting ▸ Agents at any time.</p>
            <footer>
              <span className="problem" role="alert">{error}</span>
              <button type="button" className="btn" onClick={() => answer(false)}>Not now</button>
              <button className="btn primary" autoFocus>Agree</button>
            </footer>
          </form>
        </Modal>
      )}
    </ShellContext.Provider>
  );
}
