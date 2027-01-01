// The daily tidy of the memories on the Company Memory page (spec section 67): the switch, when it last ran, Tidy now,
// and what it took out in the last 30 days, each with Put back.
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { tidyCounts, tidyOn, type TidyRecord } from "../../shared/workforce/memoryTidy";
import { memoryOf } from "../../shared/workforce/team";
import { Toggle, attempt } from "./ui";

/** `1 Jan 2027, 04:12` */
const when = (at: string) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** The memory an entry was in, as the page names it. */
const memoryName = (r: TidyRecord) => (r.level === "everyone" ? "Company" : r.level === "project" ? `Project ${r.name}` : r.level === "team" ? `Team ${r.name}` : r.name);

export function MemoryTidy({ state }: { state: WorkforceState }) {
  const { team, tidyLog, tidying } = state;
  const [error, setError] = useState("");
  const last = team.memoryTidiedAt;
  const pass = tidyLog.filter((r) => r.pass === last);
  const went = [...tidyLog].reverse().flatMap((r, i) => [...r.went].reverse().map((w, j) => ({ r, w, key: `${r.at}-${i}-${j}` })));
  return (
    <div className="memory-tidy" data-memory-tidy>
      <Toggle label="Tidy the memories every day" hint="Once a day an agent reads each memory and takes out what is out of date, repeated or too small to matter. Instructions and kept entries are never touched."
        checked={tidyOn(team)} onChange={(tidy) => void attempt(window.workforce.edit({ type: "memory.rules", id: null, tidy }), setError)} />
      <p className="hint" data-tidied>{tidying ? "Tidying…" : last ? `Last tidied ${when(last)}: ${tidyCounts(pass.reduce((n, r) => n + r.removed, 0), pass.reduce((n, r) => n + r.merged, 0))}.` : "Not tidied yet."}</p>
      <div className="buttons"><button type="button" className="btn" data-tidy-now disabled={tidying} onClick={() => { setError(""); void attempt(window.workforce.tidyNow(), setError); }}>{tidying ? "Tidying…" : "Tidy now"}</button></div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {went.length > 0 && (
        <details className="sub" data-tidy-went>
          <summary><b>What the tidy took out</b> <small>{went.length === 1 ? "1 entry" : `${went.length} entries`} in the last 30 days</small></summary>
          <ul className="rules-list">
            {went.map(({ r, w, key }) => {
              const memory = memoryOf(team, r.keeper);
              const there = !memory || memory.some((n) => same(n.text, w.note.text));
              return (
                <li key={key} data-went={w.note.text}>
                  <b>{w.note.text}</b> <small>{memoryName(r)}, {when(r.at)}</small>
                  <div>{w.into !== undefined ? `Merged into: ${w.into}` : `Removed: ${w.why || "no reason given"}`}</div>
                  {!there && <div className="buttons"><button type="button" className="btn" aria-label={`Put back: ${w.note.text}`} onClick={() => { setError(""); void attempt(window.workforce.edit({ type: "memory.putBack", id: r.keeper, note: w.note }), setError); }}>Put back</button></div>}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
