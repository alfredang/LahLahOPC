// The sample companies (spec sections 14, 37 and 50): the cards on Company Profile, the button on Company Setting ▸ Data, and what they ask first.
import { Clapperboard, Coffee } from "lucide-react";
import { useState } from "react";
import type { Team } from "../../shared/workforce/types";
import { sampleEntry } from "../../shared/workforce/companies";
import { isNewTeam } from "../../shared/workforce/team";
import { SAMPLES, type Sample } from "../../shared/workforce/templates";
import { thisComputer } from "../platform";
import type { useCompanies } from "./Companies";
import { Modal, Seg, attempt } from "./ui";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** What "Clear sample data" asks first (spec section 37), word for word. */
export const CLEAR_SAMPLE_TEXT = "This removes the sample company: its profile, goals and their loops, projects, pages, memory, CEO notes, teams, members, cards, skills, connectors, scheduled jobs, the finished work and the sample's tasks and appointments. Your settings, API keys and default model stay.";

/** Asks before a sample takes the place of the open company. */
function SampleWindow({ team, first, onMessage, onClose }: { team: Team; first: string; onMessage(message: string): void; onClose(): void }) {
  const [sampling, setSampling] = useState(first);
  return (
    <Modal title="Load a sample company" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (await attempt(window.workforce.edit({ type: "team.sample", sample: sampling, replace: true }), onMessage)) onMessage(`Loaded ${SAMPLES.find((x) => x.id === sampling)!.title}.`);
        onClose();
      }}>
        <Seg label="Sample company" value={sampling} options={SAMPLES.map((x) => [x.id, x.title] as [string, string])} onPick={setSampling} />
        <p>{SAMPLES.find((x) => x.id === sampling)!.company.mission}</p>
        <p data-sample-warning>
          This replaces your company profile, goals, projects, ontology pages, company and team memory, CEO notes, teams, {plural(team.members.length, "member")}, {plural(team.cards.length, "card")}, skills and connectors. API keys on {thisComputer} are kept, and the planner is changed only if it is empty.
          Export your team file first if you may want it back.
        </p>
        <footer>
          <span className="problem" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">Replace team</button>
        </footer>
      </form>
    </Modal>
  );
}

export function LoadSample({ team, onMessage }: { team: Team; onMessage(message: string): void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>Load a sample company…</button>
      {open && <SampleWindow team={team} first={SAMPLES[0].id} onMessage={onMessage} onClose={() => setOpen(false)} />}
    </>
  );
}

/** "Clear sample data…" and its question. Shown only while a sample is loaded. */
export function ClearSample({ onMessage }: { onMessage(message: string): void }) {
  const [clearing, setClearing] = useState(false);
  return (
    <>
      <button type="button" className="btn danger" onClick={() => setClearing(true)}>Clear sample data</button>
      {clearing && (
        <Modal title="Clear sample data" onClose={() => setClearing(false)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            if (await attempt(window.workforce.clearSample(), onMessage)) onMessage("The sample company was cleared.");
            setClearing(false);
          }}>
            <p data-clear-warning>{CLEAR_SAMPLE_TEXT}</p>
            <footer>
              <span className="problem" />
              <button type="button" className="btn" onClick={() => setClearing(false)}>Cancel</button>
              <button className="btn primary">Clear sample data</button>
            </footer>
          </form>
        </Modal>
      )}
    </>
  );
}

const ICONS: Record<string, typeof Coffee> = { "kopi-kakis": Coffee, "drama-mama": Clapperboard };
const counts = (s: Sample) => {
  const people = s.members.filter((m) => m.kind === "human").length;
  return [plural(s.members.length - people, "AI agent"), people === 1 ? "1 person" : `${people} people`, plural(s.projects?.length ?? 0, "project"), plural(s.planner.items.filter((i) => i.kind === "task").length, "task")];
};

/** The samples on Company Profile: what is in each, and the two ways to open it. */
export function SampleCards({ team, all }: { team: Team; all: ReturnType<typeof useCompanies> }) {
  const [message, setMessage] = useState("");
  const [replacing, setReplacing] = useState("");
  const fresh = team.members.length === 0 || isNewTeam(team);
  return (
    <section data-company-samples>
      <div className="section-head"><h2>Try a sample company</h2></div>
      <div className="sample-cards">
        {SAMPLES.map((s) => {
          const Icon = ICONS[s.id] ?? Coffee;
          const there = all.view && sampleEntry(all.view.companies, s.id);
          const here = team.sample === s.id;
          return (
            <article key={s.id} className="card sample-card" data-sample-card={s.id}>
              <div className="sample-head"><span className="sample-icon" aria-hidden><Icon size={20} /></span><span><b>{s.title}</b><small>{s.summary[0].toUpperCase() + s.summary.slice(1)}</small></span>{here && <span className="tag good">Loaded here</span>}</div>
              <p>{s.company.mission}</p>
              <ul className="sample-counts" aria-label="What is in it">{counts(s).map((c) => <li key={c}>{c}</li>)}</ul>
              <div className="buttons">
                {here ? <ClearSample onMessage={setMessage} /> : fresh ? (
                  <button type="button" className="btn primary" onClick={() => void attempt(window.workforce.edit({ type: "team.sample", sample: s.id, replace: true }), setMessage)}>Load {s.title}</button>
                ) : (
                  <>
                    <button type="button" className="btn primary" data-sample-open disabled={all.opening} title={`${s.title} opens as a company of its own. Yours stays as it is.`} onClick={() => void all.openSample(s.id, s.title)}>{there ? "Open again" : `Open ${s.title}`}</button>
                    <button type="button" className="btn" data-sample-replace onClick={() => setReplacing(s.id)}>Replace this company…</button>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {!fresh && <p>A sample opens as a company of its own, so yours stays as it is. Go back to it under Your companies, or from the menu under the company's name.</p>}
      {message && <p role="status" data-sample-message>{message}</p>}
      {replacing && <SampleWindow team={team} first={replacing} onMessage={setMessage} onClose={() => setReplacing("")} />}
    </section>
  );
}
