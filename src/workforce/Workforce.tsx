// The Workforce area: its screens, the member editor and the consent question, shared by every screen.
import { Bot, Brain, Building2, Cable, CalendarClock, GitFork, ListChecks, MessageCircle, Sparkles, UserRound, UsersRound } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { WorkforceState } from "../../shared/bridge";
import type { Member } from "../../shared/workforce/types";
import { Asks } from "./Asks";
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

/** The Company section, above Workforce in the sidebar. */
export const COMPANY_VIEWS = [
  { id: "company", title: "Company profile", icon: Building2 },
  { id: "memory", title: "Memory", icon: Brain },
] as const;
export const WORKFORCE_VIEWS = [
  { id: "human", title: "Human", icon: UserRound },
  { id: "agent", title: "Agent", icon: Bot },
  { id: "teams", title: "Teams", icon: UsersRound },
  { id: "org", title: "Org chart", icon: GitFork },
  { id: "tasks", title: "Tasks", icon: ListChecks },
] as const;
export const PLUGIN_VIEWS = [
  { id: "connectors", title: "Connectors", icon: Cable },
  { id: "skills", title: "Skills", icon: Sparkles },
  { id: "channels", title: "Channels", icon: MessageCircle },
] as const;
/** The top of Schedules; the planner's own views follow it. */
export const SCHEDULE_VIEWS = [{ id: "jobs", title: "Scheduled jobs", icon: CalendarClock }] as const;
export const AREA_VIEWS = [...COMPANY_VIEWS, ...WORKFORCE_VIEWS, ...PLUGIN_VIEWS, ...SCHEDULE_VIEWS] as const;
export type WorkforceView = (typeof AREA_VIEWS)[number]["id"];

export function WorkforceScreen({ view, group, state, tasks }: { view: WorkforceView; group: string | null; state: WorkforceState; tasks: { view: TasksView; run: string | null; onView(v: TasksView, run?: string | null): void } }) {
  switch (view) {
    case "company": return <Company state={state} />;
    case "memory": return <MemoryPage state={state} />;
    case "tasks": return <Tasks state={state} {...tasks} />;
    case "human":
    case "agent": return <Members key={view} state={state} kind={view} group={group} />;
    case "jobs": return <Jobs state={state} />;
    case "teams": return <Teams state={state} />;
    case "org": return <OrgChart state={state} />;
    case "connectors": return <Connectors state={state} />;
    case "skills": return <Skills state={state} />;
    case "channels": return <Channels state={state} />;
  }
}

/** Provides the member editor, the questions of waiting tools and the consent question to everything inside it. */
export function WorkforceShell({ state, go, children }: { state: WorkforceState; go: Shell["go"]; children: ReactNode }) {
  const [editing, setEditing] = useState<{ member: Member; isNew: boolean } | null>(null);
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
    editMember: (member, isNew = false) => setEditing({ member, isNew }),
    go,
  }), [go]);

  return (
    <ShellContext.Provider value={shell}>
      {children}
      <Asks state={state} />
      {editing && <MemberEditor key={editing.member.id} member={editing.member} isNew={editing.isNew} state={state} onClose={() => setEditing(null)} />}
      {asking && (
        <Modal title="Before agents start" onClose={() => answer(false)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            if (await attempt(window.workforce.setDevice({ consent: true }), setError)) answer(true);
          }}>
            <p data-consent-text>{CONSENT_TEXT}</p>
            <p>You can withdraw this in Settings at any time.</p>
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
