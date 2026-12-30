// The Company screen: who the company is. Every agent reads this at the start of every task.
// The goals are on CEO Goal (spec section 36).
import { useEffect, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { ABOUT_MAX, REVENUE_MAX, VISION_MAX } from "../../shared/workforce/types";
import { isNewTeam } from "../../shared/workforce/team";
import { SAMPLES } from "../../shared/workforce/templates";
import { CompaniesButton } from "./Companies";
import { LoadSample } from "./SampleLoader";
import { StartTeam, attempt } from "./ui";

const same = (a: WorkforceState["team"]["company"], b: WorkforceState["team"]["company"]) =>
  a.name === b.name && a.mission === b.mission && (a.vision ?? "") === (b.vision ?? "") && (a.revenueModel ?? "") === (b.revenueModel ?? "") && (a.about ?? "") === (b.about ?? "");

export function Company({ state }: { state: WorkforceState }) {
  const saved = state.team.company;
  const [company, setCompany] = useState(saved);
  const [message, setMessage] = useState("");
  const [fileMessage, setFileMessage] = useState("");
  // A profile read from a file waits here until the CEO says it may replace the one on the page.
  const [incoming, setIncoming] = useState<{ file: string; company: WorkforceState["team"]["company"] } | null>(null);
  // A sample company or an imported team file replaces the profile while this page is open; typing is never replaced.
  const team = state.team;
  useEffect(() => setCompany(state.team.company), [team.sample]);
  const save = async () => {
    if (same(company, saved)) return;
    if (await attempt(window.workforce.edit({ type: "settings", patch: { company } }), setMessage)) setMessage("Saved. Agents use this from their next task.");
  };
  return (
    <div className="settings" data-company>
      <div className="card">
        <p>Every AI agent reads this before each task, so its plans, research, products and replies fit your business. It is saved as you go, in the team file.</p>
        <label className="stack">Company name<input className="field" maxLength={200} value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} onBlur={() => void save()} /></label>
        <label className="stack">Mission<textarea className="field" rows={3} maxLength={2000} placeholder="What the company does, and for whom."
          value={company.mission} onChange={(e) => setCompany({ ...company, mission: e.target.value })} onBlur={() => void save()} /></label>
        <label className="stack">Vision<textarea className="field" rows={3} maxLength={VISION_MAX} placeholder="Where the company is going: what you want it to become."
          value={company.vision ?? ""} onChange={(e) => setCompany({ ...company, vision: e.target.value })} onBlur={() => void save()} /></label>
        <label className="stack">Revenue model<textarea className="field" rows={3} maxLength={REVENUE_MAX} placeholder="How the company earns: what it charges for, who pays, and how often."
          value={company.revenueModel ?? ""} onChange={(e) => setCompany({ ...company, revenueModel: e.target.value })} onBlur={() => void save()} /></label>
        <label className="stack">About the business<textarea className="field" rows={8} maxLength={ABOUT_MAX}
          placeholder="What you sell and to whom, how the business earns, what you are working on now."
          value={company.about ?? ""} onChange={(e) => setCompany({ ...company, about: e.target.value })} onBlur={() => void save()} /></label>
        <p role="status" data-company-message>{message}</p>
      </div>
      <div className="card" data-company-file>
        <h2>Company profile file</h2>
        <p>Save this profile (name, mission, vision, revenue model and about the business) as a JSON file, and import it into LahLah OPC on another computer. It holds nothing else: no people, agents, tasks or keys. To move the whole company, use Settings ▸ Team file.</p>
        {incoming ? (
          <div data-profile-incoming>
            <p>Replace the profile on this page with the profile of <strong>{incoming.company.name || "a company with no name"}</strong> from {incoming.file}? The team, projects and tasks stay as they are.</p>
            <div className="buttons">
              <button type="button" className="btn primary" onClick={async () => {
                const next = incoming.company;
                if (await attempt(window.workforce.edit({ type: "settings", patch: { company: next } }), setFileMessage)) {
                  setCompany(next);
                  setFileMessage(`Imported the profile of ${next.name || "the company"}. Agents use it from their next task.`);
                }
                setIncoming(null);
              }}>Replace profile</button>
              <button type="button" className="btn" onClick={() => setIncoming(null)}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="buttons">
            <button type="button" className="btn" onClick={async () => {
              await save();
              const file = await attempt(window.workforce.exportProfile(), setFileMessage);
              if (typeof file === "string") setFileMessage(`Saved to ${file}.`);
            }}>Export company profile…</button>
            <button type="button" className="btn" onClick={async () => {
              const picked = await attempt(window.workforce.importProfile(), setFileMessage);
              if (picked && typeof picked === "object") setIncoming(picked);
            }}>Import company profile…</button>
          </div>
        )}
        <p role="status" data-company-file-message>{fileMessage}</p>
      </div>
      <div className="card" data-company-others>
        <h2>Companies</h2>
        <p>Run more than one company in LahLah OPC, each with its own CEO and workforce. Add one or open another one here, or press the company's name at the top of the sidebar.</p>
        <div className="buttons"><CompaniesButton /></div>
      </div>
      <div className="card" data-company-samples>
        <h2>Sample companies</h2>
        <p>{SAMPLES.map((x) => x.title).join(" and ")} are ready-made companies to explore: a team, a business profile, goals, projects and tasks, skills, connectors and workflows.{team.sample ? ` Loaded now: ${SAMPLES.find((x) => x.id === team.sample)?.title ?? team.sample}.` : ""}</p>
        <div className="buttons">
          {team.members.length === 0 || isNewTeam(team) ? <StartTeam onError={setMessage} /> : <LoadSample team={team} onMessage={setMessage} />}
        </div>
      </div>
    </div>
  );
}
