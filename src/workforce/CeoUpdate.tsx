// CEO Update (spec sections 23 and 39): what the agents report to the CEO, newest first and by day.
// An entry opens in a panel docked at the side of the list, never in a window of its own (spec section 32).
import { ArrowRight, Search, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { TOPICS } from "../../shared/workforce/telling";
import { byDay, dayOf, filterUpdates, jobsNow, showsIn, updateEntries, type UpdateEntry, type UpdateShow } from "../../shared/workforce/update";
import { Avatar } from "./Avatar";
import { Report } from "./Markdown";
import { nameOf, useShell } from "./ui";

// Which entries were opened is kept on this computer, never in the team file.
const KEY = "update.opened", KEEP = 500;
const read = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };
const watchers = new Set<() => void>();
function markOpened(id: string) {
  const all = read();
  if (all.includes(id)) return;
  localStorage.setItem(KEY, JSON.stringify([...all, id].slice(-KEEP)));
  for (const tell of watchers) tell();
}
/** The ids of the entries opened on this computer. The sidebar and the page share it. */
export function useOpenedUpdates(): ReadonlySet<string> {
  const [opened, setOpened] = useState(() => new Set(read()));
  useEffect(() => {
    const tell = () => setOpened(new Set(read()));
    watchers.add(tell);
    return () => void watchers.delete(tell);
  }, []);
  return opened;
}

const SHOWS: [UpdateShow, string][] = [["all", "All"], ["opportunity", "Opportunities"], ["risk", "Risks"], ["schedule", "Schedules"], ["tasks", "Tasks"]];
const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function dayName(day: string, now: number): string {
  if (day === dayOf(now)) return "Today";
  if (day === dayOf(now - 86_400_000)) return "Yesterday";
  const d = new Date(`${day}T12:00:00`);
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric" });
}

export function CeoUpdate({ state }: { state: WorkforceState }) {
  const { team, runs } = state;
  const shell = useShell();
  const opened = useOpenedUpdates();
  const [show, setShow] = useState<UpdateShow>("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const now = Date.now();
  const entries = updateEntries(runs, jobsNow(team));
  const name = (id: string) => nameOf(team, id) || "A removed member";
  const shown = filterUpdates(entries, show, query, name);
  /** The entry in the side panel. One that is filtered away or cleared closes the panel. */
  const reading = entries.find((e) => e.id === open);
  const toggle = (e: UpdateEntry) => {
    setOpen(open === e.id ? null : e.id);
    markOpened(e.id);
  };
  return (
    <div className={`wf up-page${reading ? " reading" : ""}`} data-ceo-update>
      <div className="up-main">
      <p className="lede">Opportunities, risks and important schedules from your agents, and the answers to your tasks. The other runs of your jobs are under Agentic workflows ▸ Execution.</p>
      <div className="wf-bar ex-bar">
        <div className="seg" role="radiogroup" aria-label="Show">
          {SHOWS.map(([id, label]) => (
            <button key={id} type="button" role="radio" data-show={id} aria-checked={show === id} onClick={() => setShow(id)}>{label}<span className="count">{entries.filter((e) => showsIn(e, id)).length}</span></button>
          ))}
        </div>
        <label className="search">
          <Search size={15} />
          <input aria-label="Search CEO Update" placeholder="Search updates" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" className="icon" aria-label="Clear search" onClick={() => setQuery("")}><X size={14} /></button>}
        </label>
      </div>
      {shown.length === 0 && <p className="empty">{entries.length === 0 ? "Nothing to report yet. When an agent finishes a task or a scheduled job, its answer is here." : "No matches."}</p>}
      {byDay(shown).map(([day, list]) => (
        <details key={day} className="up-day" data-day={day} open={day === dayOf(now) || query !== "" || undefined}>
          <summary><h2>{dayName(day, now)}</h2><span className="count">{list.length}</span></summary>
          <ul className="up-list">
            {list.map((e) => {
              const member = team.members.find((m) => m.id === e.run.memberId);
              const isOpen = open === e.id;
              return (
                <li key={e.id} className={`up-entry${e.problem ? " problem" : ""}`} data-update={e.title} data-kind={e.kind} data-new={!opened.has(e.id) || undefined}>
                  <button type="button" className="up-head" aria-expanded={isOpen} onClick={() => toggle(e)}>
                    <Avatar team={team} member={member ?? null} size={34} />
                    <span className="up-text">
                      <b className="up-title">{e.title}</b>
                      {e.preview && <span className="up-preview">{e.preview}</span>}
                      <span className="up-meta">
                        {e.problem && <span className="tag bad"><TriangleAlert size={11} />Problem</span>}
                        {TOPICS.filter(([id]) => e.topics.includes(id) && !(e.problem && id === "risk")).map(([id, label]) => <span key={id} className="tag" data-topic={id}>{label}</span>)}
                        <small className="clip">{name(e.run.memberId)} · {e.source || (e.kind === "report" ? "Scheduled report" : "Task")}</small>
                        <small>{time(e.at)}{e.more > 0 && ` · +${e.more} more`}</small>
                      </span>
                    </span>
                    {!opened.has(e.id) && <span className="up-dot" title="Not opened yet" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </details>
      ))}
      </div>
      {reading && (
        <aside className="up-panel" aria-label={`Update: ${reading.title}`} data-update-panel={reading.title}>
          <header>
            <Avatar team={team} member={team.members.find((m) => m.id === reading.run.memberId) ?? null} size={34} />
            <span className="up-text">
              <b>{reading.title}</b>
              <small>{name(reading.run.memberId)} · {dayName(dayOf(reading.at), now)}, {time(reading.at)}{reading.source && ` · ${reading.source}`}</small>
            </span>
            <button type="button" className="icon" aria-label="Close the update" title="Close" onClick={() => setOpen(null)}><X size={16} /></button>
          </header>
          <div className="up-body">
            {reading.problem && <p className="run-error" role="alert">{reading.run.error || "It failed."}</p>}
            {reading.text && <Report text={reading.text} />}
            <button type="button" className="link" onClick={() => shell.go("tasks", "log", reading.run.id)}>Open the task in Tasks<ArrowRight size={12} /></button>
          </div>
        </aside>
      )}
    </div>
  );
}
