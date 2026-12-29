// The Workflow tab of a job (spec section 40): its flow from top to bottom, with the other ways it can go at the right.
// What is drawn is worked out by flowChart() in shared/workforce/workflow.ts; this only draws.
import { CalendarClock, Check, Ellipsis, X } from "lucide-react";
import type { FlowNode } from "../../shared/workforce/workflow";
import type { Member, Team } from "../../shared/workforce/types";
import { Avatar } from "./Avatar";

const MARK = { done: <Check size={13} strokeWidth={3.5} />, failed: <X size={13} strokeWidth={3.5} />, running: <Ellipsis size={14} strokeWidth={3.5} />, none: null };
const MARK_NAME = { done: "Done in the last run", failed: "The last run stopped here", running: "Running now", none: "Not run yet" };

export function FlowChart({ nodes, team, agent }: { nodes: FlowNode[]; team: Team; agent: Member }) {
  let alerts = 0;
  return (
    <div className="fc-wrap">
      <p className="fc-heads" aria-hidden="true"><span>Automatic flow</span><span>Alerts and other ways</span></p>
      <ol className="fc" aria-label="Steps of the workflow">
        {nodes.map((n, i) => {
          const before = nodes[i - 1], moves = before?.mark === "done", way = n.branch;
          const number = way?.alert ? ++alerts : 0;
          return (
            <li key={i} className={`fc-row ${n.kind} ${n.mark}`} data-box={n.title} data-kind={n.kind} data-mark={n.mark}>
              {before && (
                <span className={`fc-join${moves ? " moves" : ""}`}>
                  <i aria-hidden="true" />
                  {before.branch && <b>{before.branch.label === "Yes" ? "No" : "Yes"}</b>}
                </span>
              )}
              {way ? (
                <div className={`fc-decide${way.alert ? " alert" : ""}${way.taken ? " taken" : ""}`}>
                  <div className={`fc-diamond${n.mark === "done" ? " moves" : ""}`}>
                    <svg viewBox="0 0 270 124" aria-hidden="true"><polygon points="135,2 268,62 135,122 2,62" /></svg>
                    <b>{n.title}</b>
                  </div>
                  <span className="fc-way"><b>{way.label}</b></span>
                  <div className="fc-card" data-way={way.title} data-taken={way.taken}>
                    <b>{number > 0 && <span className="fc-no">E{number}</span>}{way.title}</b>
                    {way.lines.map((line) => <span key={line}>{line}</span>)}
                    {way.taken && <small>The last run went this way</small>}
                  </div>
                </div>
              ) : (
                <div className="fc-box">
                  {n.kind === "trigger" && n.mark === "none" ? <span className="fc-clock"><CalendarClock size={18} /></span>
                    : <i className="fc-mark" role="img" aria-label={MARK_NAME[n.mark]} title={MARK_NAME[n.mark]}>{MARK[n.mark]}</i>}
                  <div className="fc-text">
                    <b>{n.title}</b>
                    {n.points.length > 0 && <ul>{n.points.map((p, k) => <li key={k}>{p}</li>)}</ul>}
                  </div>
                  <span className="fc-tag">{n.kind === "step" && <Avatar team={team} member={agent} size={18} />}<span className="clip" data-tag>{n.tag}</span></span>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
