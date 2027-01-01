// The Company screen: who the company is. Every agent reads this at the start of every task.
// The goals are on CEO Goals (spec section 36).
import { useEffect, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { ABOUT_MAX, REVENUE_MAX, VISION_MAX } from "../../shared/workforce/types";
import { Download, Upload } from "lucide-react";
import { CompanyActions, useCompanies } from "./Companies";
import { SampleCards } from "./SampleLoader";
import { attempt } from "./ui";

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
  const all = useCompanies(saved.name);
  const field = (label: string, key: "mission" | "vision" | "revenueModel" | "about", max: number, rows: number, placeholder: string) => (
    <label className="stack">{label}<textarea className="field" rows={rows} maxLength={max} placeholder={placeholder}
      value={company[key] ?? ""} onChange={(e) => setCompany({ ...company, [key]: e.target.value })} onBlur={() => void save()} /></label>
  );
  return (
    <div className="settings company-page" data-company>
      <CompanyActions all={all} name={saved.name} />
      <section data-company-file>
        <div className="section-head">
          <h2>Company profile</h2>
          <span className="buttons">
            <button type="button" className="btn slim" title="Read a profile from a JSON file. You see whose it is before it replaces this one." onClick={async () => {
              const picked = await attempt(window.workforce.importProfile(), setFileMessage);
              if (picked && typeof picked === "object") setIncoming(picked);
            }}><Upload size={14} />Import company profile…</button>
            <button type="button" className="btn slim" title="Save the five fields below as a JSON file, for LahLah OPC on another computer. No people, agents, tasks or keys." onClick={async () => {
              await save();
              const file = await attempt(window.workforce.exportProfile(), setFileMessage);
              if (typeof file === "string") setFileMessage(`Saved to ${file}.`);
            }}><Download size={14} />Export company profile…</button>
          </span>
        </div>
        {incoming && (
          <div className="card asking" data-profile-incoming>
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
        )}
        <p role="status" data-company-file-message>{fileMessage}</p>
        <div className="card">
          <p>Every AI agent reads this before each task, so its plans, research, products and replies fit your business. It is saved as you go.</p>
          <label className="stack">Company name<input className="field" maxLength={200} value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} onBlur={() => void save()} /></label>
          <div className="profile-grid">
            {field("Mission", "mission", 2000, 4, "What the company does, and for whom.")}
            {field("Vision", "vision", VISION_MAX, 4, "Where the company is going: what you want it to become.")}
            {field("Revenue model", "revenueModel", REVENUE_MAX, 8, "How the company earns: what it charges for, who pays, and how often.")}
            {field("About the business", "about", ABOUT_MAX, 8, "What you sell and to whom, how the business earns, what you are working on now.")}
          </div>
          <p role="status" data-company-message>{message}</p>
        </div>
      </section>
      <SampleCards team={team} all={all} />
    </div>
  );
}
