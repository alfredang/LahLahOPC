import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { monthDays, startOfDay } from "../shared/planner";
import type { Item } from "../shared/types";
import { time } from "./format";

interface Props {
  items: Item[];
  now: number;
  weekStart: 0 | 1;
  rows(items: Item[]): ReactNode;
  onAdd(day: number): void;
}

export function Calendar({ items, now, weekStart, rows, onAdd }: Props) {
  const today = startOfDay(now);
  const [selected, setSelected] = useState(today);
  const [month, setMonth] = useState(() => new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1));
  const days = monthDays(month.getFullYear(), month.getMonth(), weekStart);
  const on = (day: number) => items.filter((i) => i.date !== null && !(i.done && i.kind === "task") && startOfDay(i.date) === day).sort((a, b) => a.date! - b.date!);
  const move = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const chosen = on(selected);

  return (
    <div className="calendar">
      <div className="cal-head">
        <h2>{month.toLocaleDateString([], { month: "long", year: "numeric" })}</h2>
        <button className="btn" onClick={() => { setSelected(today); setMonth(new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1)); }}>Today</button>
        <button className="btn" aria-label="Previous month" onClick={() => move(-1)}><ChevronLeft size={16} /></button>
        <button className="btn" aria-label="Next month" onClick={() => move(1)}><ChevronRight size={16} /></button>
      </div>
      <div className="grid">
        {days.slice(0, 7).map((d) => <div key={d} className="dow">{new Date(d).toLocaleDateString([], { weekday: "short" })}</div>)}
        {days.map((d) => {
          const list = on(d);
          const cls = ["day", new Date(d).getMonth() !== month.getMonth() && "out", d === today && "today"].filter(Boolean).join(" ");
          return (
            <button key={d} className={cls} aria-pressed={d === selected} onClick={() => setSelected(d)} onDoubleClick={() => onAdd(d)}
              aria-label={`${new Date(d).toLocaleDateString([], { day: "numeric", month: "long" })}, ${list.length} ${list.length === 1 ? "item" : "items"}`}>
              <span className="num">{new Date(d).getDate()}</span>
              {list.slice(0, 2).map((i) => <span key={i.id} className={`chip ${i.kind}${i.done ? " done" : ""}`}>{i.kind === "appointment" && `${time(i.date!)} `}{i.title}</span>)}
              {list.length > 2 && <span className="more">{list.length - 2} more</span>}
            </button>
          );
        })}
      </div>
      <div className="cal-head">
        <h2>{new Date(selected).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</h2>
        <button className="btn" onClick={() => onAdd(selected)}><Plus size={15} />Add appointment</button>
      </div>
      {chosen.length ? rows(chosen) : <p className="empty">Nothing on this day.</p>}
    </div>
  );
}
