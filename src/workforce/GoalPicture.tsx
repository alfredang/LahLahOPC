// The loop picture on CEO Goals (spec section 36): how agents reach a goal for the CEO. An agent recommends actions, the
// CEO approves, the agent acts, the CEO reviews and gives the next actions, until the goal is reached. It plays an example,
// or follows the loop of the goal that is open. What it says is in shared/workforce/goalLoop.ts; this file only draws.
import { Eye, EyeOff, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BEAT_MS, EXAMPLE, NEXT_ACTIONS, PICTURE_LINES, PICTURE_STOPS, livePicture, loopOf, type PictureWho } from "../../shared/workforce/goalLoop";
import { coordinator } from "../../shared/workforce/team";
import type { Goal, Team } from "../../shared/workforce/types";
import { Avatar, RobotHead } from "./Avatar";

interface Box { x: number; y: number; w: number; h: number }
interface Layout { w: number; h: number; stops: Box[]; say: Box; next: { x: number; y: number }; down: number }
/** The ring is at the right with the way in and the way out at its left; on a narrow page they are above and below it. */
const WIDE: Layout = {
  w: 930, h: 268, say: { x: 440, y: 82, w: 262, h: 104 }, next: { x: 318, y: 134 }, down: 822,
  stops: [{ x: 2, y: 4, w: 166, h: 68 }, { x: 212, y: 4, w: 212, h: 68 }, { x: 716, y: 4, w: 212, h: 68 }, { x: 716, y: 196, w: 212, h: 68 }, { x: 212, y: 196, w: 212, h: 68 }, { x: 2, y: 196, w: 166, h: 68 }],
};
const NARROW: Layout = {
  w: 440, h: 462, say: { x: 108, y: 176, w: 280, h: 110 }, next: { x: 52, y: 231 }, down: 400,
  stops: [{ x: 2, y: 4, w: 200, h: 56 }, { x: 2, y: 96, w: 200, h: 68 }, { x: 238, y: 96, w: 200, h: 68 }, { x: 238, y: 298, w: 200, h: 68 }, { x: 2, y: 298, w: 200, h: 68 }, { x: 2, y: 402, w: 200, h: 56 }],
};
const NARROW_UNDER = 760;
const HIDDEN = "goal.picture";

/** The straight line between two stops, edge to edge. The two sides of the ring run where the words between them leave room. */
function lineOf(layout: Layout, from: number, to: number) {
  const a = layout.stops[from], b = layout.stops[to];
  const level = a.y === b.y;
  if (level) { const right = b.x > a.x; return { x1: right ? a.x + a.w : a.x, y1: a.y + a.h / 2, x2: right ? b.x : b.x + b.w, y2: a.y + a.h / 2 }; }
  const down = b.y > a.y, x = from === 4 && to === 1 ? layout.next.x : from === 2 && to === 3 ? layout.down : a.x + a.w / 2;
  return { x1: x, y1: down ? a.y + a.h : a.y, x2: x, y2: down ? b.y : b.y + b.h };
}
type Line = ReturnType<typeof lineOf>;
function tip({ x1, y1, x2, y2 }: Line): string {
  const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1), px = x2 - dx * 9, py = y2 - dy * 9;
  return `${x2},${y2} ${px - dy * 5},${py - dx * 5} ${px + dy * 5},${py + dx * 5}`;
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function GoalPicture({ team, goal }: { team: Team; goal: Goal | null }) {
  const [shown, setShown] = useState(() => localStorage.getItem(HIDDEN) !== "hidden");
  const [paused, setPaused] = useState(reducedMotion);
  const [beat, setBeat] = useState(0);
  const [narrow, setNarrow] = useState(false);
  const stage = useRef<HTMLDivElement>(null);

  const loop = goal ? loopOf(team, goal.id) : null;
  const live = livePicture(loop);
  const now = live ?? EXAMPLE[beat];
  const playing = shown && !paused && !live;

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setBeat((b) => (b + 1) % EXAMPLE.length), BEAT_MS);
    return () => clearTimeout(timer);
  }, [playing, beat]);
  useEffect(() => {
    const box = stage.current;
    if (!box) return;
    const watch = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < NARROW_UNDER));
    watch.observe(box);
    return () => watch.disconnect();
  }, [shown]);

  const show = (on: boolean) => { setShown(on); localStorage.setItem(HIDDEN, on ? "shown" : "hidden"); };
  const layout = narrow ? NARROW : WIDE;
  // The line the dot runs along: the one that leads to the present stop. A loop is followed only while its agent works.
  const from = live ? (live.mark === "working" ? live.stop - 1 : -1) : beat > 0 ? EXAMPLE[beat - 1].stop : -1;
  const active = PICTURE_LINES.findIndex(([a, b]) => a === from && b === now.stop);
  const run = active >= 0 ? lineOf(layout, ...PICTURE_LINES[active]) : null;
  const agent = team.members.find((m) => m.id === loop?.agent) ?? coordinator(team) ?? team.members.find((m) => m.kind === "agent");
  const speaker: PictureWho = live?.who ?? PICTURE_STOPS[now.stop].who;
  const face = (who: PictureWho) => who === "ceo" ? <Avatar team={team} member={null} size={36} />
    : agent ? <Avatar team={team} member={agent} size={36} /> : <span className="avatar face robot" style={{ width: 36, height: 36 }}><RobotHead n={0} /></span>;

  return (
    <section className={`gp${paused ? " paused" : ""}${live ? " gp-live" : ""}`} data-goal-picture={live ? "live" : "example"} data-stop={now.stop} data-round={now.round} aria-label="How agents reach a goal">
      <div className="gp-head">
        <h2>How agents reach a goal</h2>
        {shown && <span className="badge" title={live ? goal!.name : undefined}>{live ? goal!.name : "Example"}</span>}
        <span className="gp-tools">
          {shown && <button type="button" className="btn slim" onClick={() => setPaused(!paused)}>{paused ? <Play size={12} /> : <Pause size={12} />}{paused ? "Play" : "Pause"}</button>}
          <button type="button" className="btn slim" aria-expanded={shown} onClick={() => show(!shown)}>{shown ? <EyeOff size={12} /> : <Eye size={12} />}{shown ? "Hide" : "Show"}</button>
        </span>
      </div>
      {shown && (
        <div className="gp-stage" ref={stage}>
          <svg className="gp-art" viewBox={`0 0 ${layout.w} ${layout.h}`} style={{ maxWidth: layout.w }} role="img"
            aria-label="A loop. The CEO sets a goal. An agent evaluates it and recommends actions, the CEO approves, the agent takes the actions, and the CEO reviews the results and gives the next actions. The loop goes round until the goal is reached.">
            {PICTURE_LINES.map(([a, b], i) => {
              const l = lineOf(layout, a, b);
              return <g key={`${a}-${b}`}><line className="gp-line" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} /><polygon className={`gp-tip${i === active ? " now" : ""}`} points={tip(l)} /></g>;
            })}
            {/* The key starts the movement again at every beat. */}
            {run && <line key={`l${beat}${now.stop}`} className="gp-line now" pathLength={1} x1={run.x1} y1={run.y1} x2={run.x2} y2={run.y2} />}
            {run && <circle key={`d${beat}${now.stop}`} className="gp-dot" r={8} style={{ "--x1": `${run.x1}px`, "--y1": `${run.y1}px`, "--x2": `${run.x2}px`, "--y2": `${run.y2}px` } as React.CSSProperties} />}
            <g className={`gp-next${active === 4 ? " now" : ""}`}>
              <rect x={layout.next.x - 47} y={layout.next.y - 13} width={94} height={26} rx={13} />
              <text x={layout.next.x} y={layout.next.y + 4}>{NEXT_ACTIONS}</text>
            </g>
            {PICTURE_STOPS.map((s, i) => {
              const b = layout.stops[i], on = i === now.stop;
              return (
                <foreignObject key={s.title} x={b.x} y={b.y} width={b.w} height={b.h} style={{ overflow: "visible" }}>
                  <div className={`gp-stop${on ? ` now ${live?.mark ?? (i === 5 ? "reached" : "")}` : ""}`} data-picture-stop={s.title}>
                    {face(s.who)}
                    <span><b>{s.title}</b><small>{s.line}</small></span>
                  </div>
                </foreignObject>
              );
            })}
            <foreignObject x={layout.say.x} y={layout.say.y} width={layout.say.w} height={layout.say.h}>
              <div className="gp-say" key={`${live ? "live" : beat}${now.stop}${now.round}`}>
                <small>{speaker === "ceo" ? "You, the CEO" : agent?.name ?? "Agent"} · Round {now.round}</small>
                <span>{now.text}</span>
              </div>
            </foreignObject>
          </svg>
        </div>
      )}
    </section>
  );
}
