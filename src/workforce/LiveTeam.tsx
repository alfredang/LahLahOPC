// The Live team view of the Tasks page: the team on a floor, laid out by the structure of the task (spec section 22):
// the org chart for the whole company, a hub with its ring, the circle of A2A or the columns of the board, with work
// travelling along the lines as it is handed over and back; then the flow of the task, the answer of the step
// you pick, and what happened in order. All of it is read from the run records (shared/workforce/live.ts).
import { Check, Flag, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { activity, bossOf, botStatus, duration, floorPlan, runTree, seconds, type Activity, type BotState } from "../../shared/workforce/live";
import { castOf, layoutOf, ringPlan } from "../../shared/workforce/steps";
import type { Crew } from "../../shared/workforce/teams";
import { STATUSES, id8, type Member, type Run } from "../../shared/workforce/types";
import { Flow } from "./Flow";
import { Avatar, Figure } from "./Avatar";
import { STATUS_NAME } from "./Board";
import { topRuns } from "./Runs";
import { nameOf, reportProblem, useNow } from "./ui";

/** The floor in pixels: the narrowest slot, a layer, the space above the first, and the middle of a figure. */
const SLOT = 88, ROW = 134, HEAD = 26, MID = 33;
const short = (s: string, n: number) => { const line = s.replace(/\s+/g, " ").trim(); return line.length > n ? `${line.slice(0, n - 1)}…` : line; };
const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
const STARTED: Partial<Record<Run["origin"], string>> = { schedule: "A schedule started it", webhook: "A webhook started it", a2a: "Another A2A agent started it", card: "From the board" };

/** The app's own tools in plain words. A connector's tool keeps its name. */
const TOOL: Record<string, string> = { planner_list: "read the planner", planner_add: "added to the planner", board_list: "read the board", board_add: "added a card to the board", board_update: "updated a card", "Saved to memory": "saved a note to memory" };
const plain = (title: string) => TOOL[title] ?? title;

interface Packet { key: string; from: string; to: string; label: string; bad?: boolean }

/** `show` is a run picked in History, to open on it. With `only` it stays on that task: no picker, and a newer task does not take the floor (a task's own page, spec section 33). */
export function LiveTeam({ state, show = null, only = false }: { state: WorkforceState; show?: string | null; only?: boolean }) {
  const { team, runs } = state;
  const [picked, setPicked] = useState<string | null>(show);
  const [chosen, setChosen] = useState<string | null>(null);
  const all = topRuns(runs);
  const tops = all.filter((r, i) => i < 12 || r.id === picked);
  const newest = tops[0]?.id;
  // A new task takes the floor.
  const last = useRef(newest);
  useEffect(() => {
    if (last.current === newest) return;
    last.current = newest;
    if (only) return;
    setPicked(null);
    setChosen(null);
  }, [newest, only]);
  // A task's page follows the task: given again, its newest execution is shown.
  useEffect(() => { if (only) { setPicked(show); setChosen(null); } }, [only, show]);
  const top = tops.find((r) => r.id === picked) ?? tops[0];
  const tree = top ? runTree(runs, top) : [];
  const name = (id: string) => nameOf(team, id) || "A removed member";
  const live = tree.filter((r) => r.status === "running");
  // While someone works, the durations count up.
  const now = useNow(live.length > 0);
  const took = (r: Run) => duration(seconds(r.startedAt, r.endedAt ?? now));

  const working = live.filter((r) => !live.some((c) => c.parentRunId === r.id)).map((r) => name(r.memberId));
  const headline = !top ? "Ready. Give the team a task."
    : top.status === "running" ? `${[...new Set(working)].join(" and ")} ${new Set(working).size > 1 ? "are" : "is"} working`
    : top.status === "failed" ? "This task could not be finished" : `Finished in ${took(top)}`;
  // Until you pick a step, the panel shows whoever is working, then the answer.
  const open = tree.find((r) => r.id === chosen) ?? (top?.status === "running" ? live.at(-1) : top);

  return (
    <div className="live" data-live={top?.status ?? "empty"}>
      <div className="stage-head">
        <span className={`live-dot${live.length ? " on" : ""}`} />
        <b role="status" data-headline>{headline}</b>
        {tops.length > 1 && !only && (
          <select className="field pick" aria-label="Task shown" value={top!.id} onChange={(e) => { setPicked(e.target.value); setChosen(null); }}>
            {tops.map((r) => <option key={r.id} value={r.id}>{time(r.startedAt)} · {short(r.input, 48)}</option>)}
          </select>
        )}
      </div>
      <Floor state={state} tree={tree} top={top} name={name} onPick={setChosen} />
      {top && open && (
        <>
          <Flow state={state} top={top} now={now} open={open.id} onPick={setChosen} />
          <div className="live-panels">
            <section className="panel" aria-label="Answer" data-answer>
              <h3>{name(open.memberId)}{open.id === top.id && top.status === "succeeded" ? ": the answer" : ""}</h3>
              <p className="panel-task">{short(open.input, 400)}</p>
              {open.status === "running" && <p className="run-wait">{live.some((c) => c.parentRunId === open.id) ? "Waiting for the team…" : tree.some((c) => c.parentRunId === open.id) ? "Checking the answers and putting them together…" : "Working…"}</p>}
              {open.error && <p className="run-error" role="alert">{open.error}</p>}
              {open.output && <div className="output">{open.output}</div>}
              {open.output && <button type="button" className="link" onClick={() => reportProblem(open.id)}><Flag size={12} />Report a problem with this answer</button>}
            </section>
            <Log items={activity(runs, top, name)} name={name} origin={top.origin} />
          </div>
        </>
      )}
    </div>
  );
}

const CHIP: Record<BotState, string> = { idle: "Idle", thinking: "Working…", waiting: "Waiting", done: "Done", failed: "Problem" };

function Floor({ state, tree, top, name, onPick }: { state: WorkforceState; tree: Run[]; top: Run | undefined; name(id: string): string; onPick(id: string): void }) {
  const { team, runs } = state;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current!;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    setWidth(el.clientWidth);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const involved = new Set(tree.map((r) => r.memberId));
  const { layout, crew } = layoutOf(team, top);
  type Line = { from: string; to: string; state: string; back: boolean };
  let cast: Member[], wide: number, inner: number, height: number;
  const at = new Map<string, { x: number; y: number }>();
  // Lines: those of the layout, plus any two members who talked without one.
  const lines = new Map<string, Line>();
  if (layout === "hub" || layout === "a2a") {
    // A hub has whoever took the task in the middle and the others on a ring; in A2A everyone is on the circle.
    const members = castOf(team, crew, tree);
    const centre = layout === "hub" ? (members.find((m) => m.id === top?.memberId) ?? members.find((m) => m.id === crew.lead?.id))?.id ?? null : null;
    const ring = ringPlan(members, centre), around = ring.length - (centre ? 1 : 0);
    wide = 116;
    const ry = Math.max(158, Math.min(250, (around * 120) / (2 * Math.PI)));
    inner = Math.max(width, 2 * ry + wide + 24);
    const rx = Math.max(ry, Math.min(inner / 2 - wide / 2 - 12, ry * 1.7));
    height = HEAD + 2 * ry + ROW;
    for (const s of ring) at.set(s.member.id, { x: inner / 2 + s.x * rx, y: HEAD + ry + s.y * ry });
    if (centre) for (const s of ring) if (s.member.id !== centre) lines.set(`${centre}>${s.member.id}`, { from: centre, to: s.member.id, state: "", back: false });
    cast = ring.map((s) => s.member);
  } else {
    const { spots, slots, layers } = floorPlan(team.members, (m) => m.enabled || involved.has(m.id));
    const slot = Math.max(SLOT, Math.min(230, width / slots));
    wide = Math.min(124, slot - 4);
    inner = Math.max(width, slot * slots);
    const left = (inner - slot * slots) / 2;
    height = HEAD + layers * ROW;
    for (const s of spots) at.set(s.member.id, { x: left + s.x * slot, y: HEAD + s.layer * ROW });
    for (const s of spots) if (s.managerId) lines.set(`${s.managerId}>${s.member.id}`, { from: s.managerId, to: s.member.id, state: "", back: false });
    cast = spots.map((s) => s.member);
  }
  for (const r of tree) {
    const from = tree.find((p) => p.id === r.parentRunId)?.memberId;
    if (!from || from === r.memberId || !at.has(from) || !at.has(r.memberId)) continue;
    const line = lines.get(`${from}>${r.memberId}`) ?? lines.get(`${r.memberId}>${from}`) ?? { from, to: r.memberId, state: "", back: false };
    // Work going out runs towards the member; once it has answered, the line points back to whoever asked.
    if (line.state !== "on") {
      line.state = r.status === "running" ? "on" : r.status === "failed" ? "bad" : "back";
      line.back = (r.status === "running") === (line.from !== from);
    }
    lines.set(`${line.from}>${line.to}`, line);
  }
  // The task itself comes from the human the first agent reports to, when there is one.
  const boss = (top && bossOf(team.members, top)) ?? undefined;
  const { packets, landed } = usePackets(tree, top, boss);

  if (layout === "kanban") return <div className="stage" ref={box} aria-label="The team at work" data-layout="kanban"><KanbanStage state={state} crew={crew} top={top} /></div>;
  return (
    <div className="stage" ref={box} aria-label="The team at work" data-layout={layout}>
      <div className="floor" style={{ width: inner, height }}>
        <svg className="wires" width={inner} height={height} aria-hidden="true">
          <defs>{["on", "back", "bad"].map((k) => <marker key={k} id={`head-${k}`} className={k} viewBox="0 0 10 10" refX="6" refY="5" markerWidth="15" markerHeight="15" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1 L9 5 L1 9 Z" /></marker>)}</defs>
          {[...lines].map(([key, l]) => {
            const [a, b] = [at.get(l.back ? l.to : l.from)!, at.get(l.back ? l.from : l.to)!];
            const p = (t: number) => `${a.x + (b.x - a.x) * t},${a.y + MID + (b.y - a.y) * t}`;
            return <polyline key={key} className={l.state || undefined} points={`${p(0)} ${p(0.5)} ${p(1)}`} markerMid={l.state ? `url(#head-${l.state})` : undefined} />;
          })}
        </svg>
        {cast.map((m) => {
          const s = botStatus(m.id, tree, runs);
          const human = m.kind === "human", p = at.get(m.id)!;
          const mine = s.run && tree.includes(s.run) ? s.run : null;
          const last = s.run?.steps.at(-1);
          const back = last?.kind === "handoff" ? tree.findLast((r) => r.parentRunId === s.run!.id && r.status !== "running") : undefined;
          return (
            <button key={m.id} type="button" className={`bot ${s.state}`} data-bot={m.name} data-state={s.state} style={{ left: p.x, top: p.y, width: wide, marginLeft: -wide / 2 }} disabled={!mine}
              title={mine ? `See what ${m.name} did` : m.role} onClick={() => mine && onPick(mine.id)}>
              {s.state === "thinking" && <span className="bubble">{back ? short(`checking ${name(back.memberId)}'s answer`, 30) : last ? short(plain(last.title), 26) : short(s.run!.input, 26)}</span>}
              <span className="figure">
                <Figure team={team} member={m} />
                {s.state === "done" && <span className="mark good"><Check size={12} strokeWidth={3.5} /></span>}
                {s.state === "failed" && <span className="mark bad"><X size={12} strokeWidth={3.5} /></span>}
              </span>
              <span className="bot-name">{m.name}</span>
              <span className="bot-role clip">{m.role || (human ? "Human" : "AI agent")}</span>
              <span className="bot-chip clip">{human && s.state === "idle" ? "Human" : s.waitingFor ? `Waiting for ${name(s.waitingFor)}` : CHIP[s.state]}</span>
            </button>
          );
        })}
        {packets.map((p) => at.has(p.from) && at.has(p.to) && <Flying key={p.key} packet={p} from={at.get(p.from)!} to={at.get(p.to)!} onLand={landed} />)}
      </div>
    </div>
  );
}

/**
 * Kanban: the columns of the board with the team's cards. A card carries the avatar of who has it and slides to its
 * new column when its status changes; the avatar of an agent that is working on a card types.
 */
function KanbanStage({ state, crew, top }: { state: WorkforceState; crew: Crew; top: Run | undefined }) {
  const { team } = state;
  const cards = team.cards.filter((c) => (c.teamId ?? "") === crew.id);
  const places = useRef(new Map<string, { left: number; top: number }>());
  const board = useRef<HTMLDivElement>(null);
  // Slide: each card starts where it was and moves to where it is now.
  // The place is the card's place in the board's layout (offsetLeft, offsetTop), which a running slide and a scrolled
  // page leave alone. Measured on screen, a card drawn again in the middle of its slide looked moved, slid again from
  // further away, and so on: the cards flew out of sight and the board looked empty.
  useLayoutEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, { left: number; top: number }>();
    for (const el of board.current!.querySelectorAll<HTMLElement>("[data-kan-card]")) {
      const now = { left: el.offsetLeft, top: el.offsetTop }, was = places.current.get(el.dataset.kanId!);
      next.set(el.dataset.kanId!, now);
      if (!still && was && (Math.abs(was.left - now.left) > 2 || Math.abs(was.top - now.top) > 2)) {
        for (const running of el.getAnimations()) running.cancel();
        el.animate([{ transform: `translate(${was.left - now.left}px, ${was.top - now.top}px)` }, { transform: "none" }], { duration: 650, easing: "ease-in-out" });
      }
    }
    places.current = next;
  });
  return (
    <div className="kan-stage" ref={board}>
      {STATUSES.map((status) => {
        const here = cards.filter((c) => c.status === status).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        return (
          <section key={status} className="kan-col" aria-label={STATUS_NAME[status]} data-kan-status={status}>
            <h3>{STATUS_NAME[status]}<span className="count">{here.length || ""}</span></h3>
            {here.map((c) => {
              const who = team.members.find((m) => m.id === c.assigneeId);
              const working = c.status === "running" && who?.kind === "agent";
              return (
                <div key={c.id} className={`kan-card${top?.input.startsWith(`Card ${id8(c.id)}:`) ? " shown" : ""}`} data-kan-card={c.title} data-kan-id={c.id}>
                  <span className={`kan-face${working ? " typing" : ""}`} data-typing={working || undefined} title={who ? who.name : "No one yet"}>
                    {who ? <Avatar team={team} member={who} size={28} /> : <span className="avatar" style={{ width: 28, height: 28 }} />}
                    {working && <span className="kan-dots" aria-hidden="true"><i /><i /><i /></span>}
                  </span>
                  <span className="kan-text"><b>{c.title}</b><small className="clip">{who ? who.name : "No one yet"}</small></span>
                </div>
              );
            })}
          </section>
        );
      })}
      {cards.length === 0 && <p className="hint kan-none">No cards for {crew.name} yet.</p>}
    </div>
  );
}

/** A note flies when a run starts (the task, down) and when it ends (the answer, back). Only for changes seen live. */
function usePackets(tree: Run[], top: Run | undefined, boss: string | undefined) {
  const [packets, setPackets] = useState<Packet[]>([]);
  const seen = useRef<{ top?: string; status: Map<string, Run["status"]> }>({ status: new Map() });
  useEffect(() => {
    const before = seen.current;
    seen.current = { top: top?.id, status: new Map(tree.map((r) => [r.id, r.status])) };
    // A task picked from the past, or already finished when first seen, has nothing to fly.
    const fresh = before.top !== top?.id;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || (fresh && top?.status !== "running")) return;
    const add: Packet[] = [];
    for (const r of tree) {
      const from = r === top ? boss : tree.find((p) => p.id === r.parentRunId)?.memberId;
      if (!from) continue;
      const was = fresh ? undefined : before.status.get(r.id);
      if (was === undefined) add.push({ key: `${r.id}:task`, from, to: r.memberId, label: "Task" });
      if (was === "running" && r.status !== "running") add.push({ key: `${r.id}:answer`, from: r.memberId, to: from, label: r.status === "failed" ? "Problem" : "Answer", bad: r.status === "failed" });
    }
    if (add.length) setPackets((p) => [...p.filter((x) => !add.some((a) => a.key === x.key)), ...add]);
  });
  return { packets, landed: (key: string) => setPackets((p) => p.filter((x) => x.key !== key)) };
}

function Flying({ packet, from, to, onLand }: { packet: Packet; from: { x: number; y: number }; to: { x: number; y: number }; onLand(key: string): void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const land = useRef(onLand);
  land.current = onLand;
  useEffect(() => {
    const at = (x: number, y: number) => `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    const a = at(from.x, from.y + MID), b = at(to.x, to.y + MID);
    const flight = ref.current!.animate([{ transform: a, opacity: 0 }, { transform: a, opacity: 1, offset: 0.12 }, { transform: b, opacity: 1, offset: 0.88 }, { transform: b, opacity: 0 }], { duration: packet.label === "Task" ? 1300 : 1900, easing: "ease-in-out", fill: "both" });
    flight.onfinish = () => land.current(packet.key);
    return () => flight.cancel();
  }, []);
  return <span ref={ref} className={`packet${packet.bad ? " bad" : packet.label === "Answer" ? " good" : ""}`} aria-hidden="true">{packet.label}</span>;
}

function Log({ items, name, origin }: { items: Activity[]; name(id: string): string; origin: Run["origin"] }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => { list.current!.scrollTop = list.current!.scrollHeight; }, [items.length]);
  const line = (a: Activity) => {
    const who = <b>{name(a.memberId)}</b>;
    if (a.kind === "start") return a.fromId ? <><b>{name(a.fromId)}</b> asked {who}: {short(a.detail, 110)}</> : <>{STARTED[origin] ? "The task went" : "You gave the task"} to {who}</>;
    if (a.kind === "done") return a.fromId ? <>{who} reported back to <b>{name(a.fromId)}</b></> : STARTED[origin] ? <>{who} finished</> : <>{who} gave you the answer</>;
    if (a.kind === "failed") return <>{who} could not finish: {short(a.detail, 160)}</>;
    return TOOL[a.text] ? <>{who} {TOOL[a.text]}</> : <>{who}: {a.text}</>;
  };
  return (
    <section className="panel" aria-label="Live activity">
      <h3>Live activity</h3>
      <ol className="log" ref={list}>
        {items.map((a) => <li key={a.key} className={a.kind}><time>{time(a.at)}</time><span>{line(a)}</span></li>)}
      </ol>
    </section>
  );
}
