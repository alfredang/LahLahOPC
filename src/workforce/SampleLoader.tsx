// "Load a sample company…": the button and what it asks first (spec sections 14 and 37). On Settings ▸ Team file and on Company Profile.
import { useState } from "react";
import type { Team } from "../../shared/workforce/types";
import { SAMPLES } from "../../shared/workforce/templates";
import { thisComputer } from "../platform";
import { Modal, Seg, attempt } from "./ui";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function LoadSample({ team, onMessage }: { team: Team; onMessage(message: string): void }) {
  const [sampling, setSampling] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="btn" onClick={() => setSampling(SAMPLES[0].id)}>Load a sample company…</button>
      {sampling && (
        <Modal title="Load a sample company" onClose={() => setSampling(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            if (await attempt(window.workforce.edit({ type: "team.sample", sample: sampling, replace: true }), onMessage)) onMessage(`Loaded ${SAMPLES.find((x) => x.id === sampling)!.title}.`);
            setSampling(null);
          }}>
            <Seg label="Sample company" value={sampling} options={SAMPLES.map((x) => [x.id, x.title] as [string, string])} onPick={setSampling} />
            <p>{SAMPLES.find((x) => x.id === sampling)!.company.mission}</p>
            <p data-sample-warning>
              This replaces your company profile, goals, projects, ontology pages, company and team memory, CEO notes, teams, {plural(team.members.length, "member")}, {plural(team.cards.length, "card")}, skills and connectors. API keys on {thisComputer} are kept, and the planner is changed only if it is empty.
              Export your team file first if you may want it back.
            </p>
            <footer>
              <span className="problem" />
              <button type="button" className="btn" onClick={() => setSampling(null)}>Cancel</button>
              <button className="btn primary">Replace team</button>
            </footer>
          </form>
        </Modal>
      )}
    </>
  );
}
