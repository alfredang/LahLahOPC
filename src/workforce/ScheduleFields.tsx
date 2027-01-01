// One schedule's fields: its name, what the agent should do and when. Used by the member editor and by Scheduled Jobs.
import { Trash2 } from "lucide-react";
import { nextRun, scheduleProblem } from "../../shared/workforce/schedule";
import { TELLINGS, tellingOf } from "../../shared/workforce/telling";
import type { Schedule, Team } from "../../shared/workforce/types";
import { ProjectPick, Seg, Toggle } from "./ui";

const DAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]];
export const toggled = <T,>(list: T[], item: T, on: boolean) => (on ? [...list.filter((x) => x !== item), item] : list.filter((x) => x !== item));
export const runTime = (d: Date) => d.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** `team` gives the Project menu: a job can be part of a project, and its runs then read that project. */
export function ScheduleFields({ schedule: s, team, onChange, onRemove }: { schedule: Schedule; team: Team; onChange(patch: Partial<Schedule>): void; onRemove?(): void }) {
  const problem = scheduleProblem(s);
  const next = problem ? null : nextRun(s, new Date());
  return (
    <div className="sub" data-schedule>
      <div className="sub-head">
        <input className="field" aria-label="Schedule name" placeholder="Name, e.g. Morning brief" maxLength={80} value={s.name} onChange={(e) => onChange({ name: e.target.value })} />
        <Toggle label="On" checked={s.enabled} onChange={(enabled) => onChange({ enabled })} />
        {onRemove && <button type="button" className="icon" aria-label="Remove schedule" title="Remove" onClick={onRemove}><Trash2 size={15} /></button>}
      </div>
      <label>What the agent should do<textarea className="field" rows={3} maxLength={8000} value={s.prompt} onChange={(e) => onChange({ prompt: e.target.value })} /></label>
      <div className="sub-row">
        <Seg label="Repeats" value={s.kind} options={[["interval", "Every…"], ["daily", "Daily"], ["weekly", "Weekly"], ["cron", "Cron"]]} onPick={(kind) => onChange({ kind })} />
        {s.kind === "interval" && <label className="inline">minutes<input className="field narrow" type="number" min={5} max={10080} value={s.everyMinutes} onChange={(e) => onChange({ everyMinutes: Number(e.target.value) })} /></label>}
        {(s.kind === "daily" || s.kind === "weekly") && <label className="inline">at<input className="field narrow" type="time" value={s.time} onChange={(e) => onChange({ time: e.target.value })} /></label>}
        {s.kind === "cron" && <input className="field" aria-label="Cron line" spellCheck={false} placeholder="m h dom mon dow, e.g. 0 7 * * 1-5" value={s.cron} onChange={(e) => onChange({ cron: e.target.value })} />}
      </div>
      <label className="to">What it tells me
        <select className="field" aria-label="What it tells me" value={tellingOf(s)} onChange={(e) => onChange({ tells: e.target.value })}>
          {TELLINGS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <ProjectPick team={team} value={s.projectId} onPick={(projectId) => onChange({ projectId })} />
      {s.kind === "weekly" && (
        <div className="days" role="group" aria-label="Weekdays">
          {DAYS.map(([n, name]) => (
            <button key={n} type="button" aria-pressed={s.weekdays.includes(n)} onClick={() => onChange({ weekdays: toggled(s.weekdays, n, !s.weekdays.includes(n)).sort() })}>{name}</button>
          ))}
        </div>
      )}
      <p role="status">{problem ? `Not ready: ${problem}` : next ? `Next run ${runTime(next)}, while LahLah OPC is running.` : "This schedule never runs."}</p>
    </div>
  );
}
