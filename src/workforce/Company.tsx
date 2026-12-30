// The Company screen: who the company is. Every agent reads this at the start of every task.
// The goals are on CEO Goal (spec section 36).
import { useEffect, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { ABOUT_MAX, REVENUE_MAX, VISION_MAX } from "../../shared/workforce/types";
import { isNewTeam } from "../../shared/workforce/team";
import { SAMPLES } from "../../shared/workforce/templates";
import { LoadSample } from "./SampleLoader";
import { StartTeam, attempt } from "./ui";

const same = (a: WorkforceState["team"]["company"], b: WorkforceState["team"]["company"]) =>
  a.name === b.name && a.mission === b.mission && (a.vision ?? "") === (b.vision ?? "") && (a.revenueModel ?? "") === (b.revenueModel ?? "") && (a.about ?? "") === (b.about ?? "");

export function Company({ state }: { state: WorkforceState }) {
  const saved = state.team.company;
  const [company, setCompany] = useState(saved);
  const [message, setMessage] = useState("");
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
