// The Workforce area: its screens, the member editor and the consent question, shared by every screen.
import { Building2, Cable, GitFork, History, Kanban, Sparkles, Users } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { WorkforceState } from "../../shared/bridge";
import type { Member } from "../../shared/workforce/types";
import { Company } from "./Company";
import { Connectors, Skills } from "./Library";
import { MemberEditor } from "./MemberEditor";
import { OrgChart } from "./OrgChart";
import { Runs } from "./Runs";
import { Team } from "./Team";
import { Work } from "./Work";
import { CONSENT_TEXT } from "./WorkforceSettings";
import { Modal, ShellContext, attempt, type Shell } from "./ui";

/** The Company section, above Workforce in the sidebar. */
export const COMPANY_VIEWS = [{ id: "company", title: "Company profile", icon: Building2 }] as const;
export const WORKFORCE_VIEWS = [
  { id: "work", title: "Work", icon: Kanban },
  { id: "team", title: "Team", icon: Users },
  { id: "org", title: "Org chart", icon: GitFork },
  { id: "runs", title: "Runs", icon: History },
  { id: "connectors", title: "Connectors", icon: Cable },
  { id: "skills", title: "Skills", icon: Sparkles },
] as const;
export const AREA_VIEWS = [...COMPANY_VIEWS, ...WORKFORCE_VIEWS] as const;
export type WorkforceView = (typeof AREA_VIEWS)[number]["id"];

export function WorkforceScreen({ view, state }: { view: WorkforceView; state: WorkforceState }) {
  switch (view) {
    case "company": return <Company state={state} />;
    case "work": return <Work state={state} />;
    case "team": return <Team state={state} />;
    case "org": return <OrgChart state={state} />;
    case "runs": return <Runs state={state} />;
    case "connectors": return <Connectors state={state} />;
    case "skills": return <Skills state={state} />;
  }
}

/** Provides the member editor and the consent question to everything inside it. */
export function WorkforceShell({ state, go, children }: { state: WorkforceState; go(view: string): void; children: ReactNode }) {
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
