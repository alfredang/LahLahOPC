// The read-only parts of an agent's page in five groups (spec section 61): the tabs, the shared memories, usage, providers and channels.
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { CHANNELS, CHANNEL_KINDS, channelKey, isShared } from "../../shared/workforce/channels";
import { projectMembers } from "../../shared/workforce/project";
import { PROVIDERS } from "../../shared/workforce/providers";
import { AGENT_GROUPS, type AgentGroup } from "../../shared/workforce/style";
import { SUBSCRIPTIONS, SUBSCRIPTION_KINDS, statusText } from "../../shared/workforce/subscriptions";
import { ceoOf } from "../../shared/workforce/team";
import { PARTS, partOf, type Member, type MemoryNote, type Part, type Team } from "../../shared/workforce/types";
import { USAGE_DAYS, byAgent, byDay, shortTokens, usageTotal } from "../../shared/workforce/usage";
import { thisComputer } from "../platform";
import { Seg } from "./ui";

const PART_TITLE: Record<Part, string> = { instruction: "Instructions", fact: "Facts", preference: "Preferences", commitment: "Commitments" };

export function GroupTabs({ group, onPick }: { group: AgentGroup; onPick(group: AgentGroup): void }) {
  return (
    <div className="seg agent-groups" role="tablist" aria-label="Groups of the agent's page">
      {AGENT_GROUPS.map(([id, title]) => <button key={id} type="button" role="tab" data-group={id} aria-selected={id === group} onClick={() => onPick(id)}>{title}</button>)}
    </div>
  );
}

/** The count of each part, and the newest entries. */
function MemorySummary({ memory, newest }: { memory: MemoryNote[]; newest: number }) {
  if (!memory.length) return <p>Nothing yet.</p>;
  return (
    <>
      <p data-memory-counts>{PARTS.map((part) => `${PART_TITLE[part]} ${memory.filter((n) => partOf(n) === part).length}`).join(" · ")}</p>
      <ul className="fact-lines">
        {[...memory].reverse().slice(0, newest).map((n, i) => <li key={i}><span>{n.text}<small>{PART_TITLE[partOf(n)]} · {n.at.slice(0, 10)}</small></span></li>)}
      </ul>
    </>
  );
}

export function SharedMemory({ team, member }: { team: Team; member: Member }) {
  const projects = (team.projects ?? []).filter((p) => projectMembers(team, p).some((m) => m.id === member.id));
  return (
    <>
      <fieldset data-company-memory>
        <legend>Company memory</legend>
        <MemorySummary memory={ceoOf(team)?.memory ?? []} newest={5} />
        <small>Shared by every agent of the company. Change it in Company ▸ Memory.</small>
      </fieldset>
      <fieldset data-project-memory>
        <legend>Project memory</legend>
        {projects.length === 0 && <p>Not in a project yet.</p>}
        {projects.map((p) => {
          const memory = p.memory ?? [];
          return (
            <section key={p.id} data-project={p.name}>
              <h3>{p.name} <small>{memory.length === 1 ? "1 entry" : `${memory.length} entries`}</small></h3>
              {memory.length > 0 && <ul className="fact-lines">{[...memory].reverse().slice(0, 3).map((n, i) => <li key={i}><span>{n.text}</span></li>)}</ul>}
            </section>
          );
        })}
        <small>Shared by the members of each project this agent is in.</small>
      </fieldset>
    </>
  );
}

const COLOURS = ["#e8743b", "#3b82f6", "#10b981", "#a855f7", "#eab308", "#94a3b8"];

function Bars({ days }: { days: { day: string; tokens: number }[] }) {
  const most = Math.max(1, ...days.map((d) => d.tokens)), w = 560, h = 120, slot = w / days.length;
  return (
    <svg className="usage-bars" viewBox={`0 0 ${w} ${h + 18}`} role="img" aria-label={`Tokens for each of the last ${USAGE_DAYS} days`}>
      <line x1="0" y1={h} x2={w} y2={h} stroke="var(--line)" />
      {days.map((d, i) => {
        const tall = d.tokens > 0 ? Math.max(2, (d.tokens / most) * (h - 14)) : 0;
        return (
          <g key={d.day} data-day={d.day} data-tokens={d.tokens}>
            <title>{`${d.day}: ${shortTokens(d.tokens)}`}</title>
            <rect x={i * slot + slot * 0.18} y={h - tall} width={slot * 0.64} height={tall} rx="3" fill="var(--ember)" />
            {d.tokens > 0 && <text x={i * slot + slot / 2} y={h - tall - 3} textAnchor="middle" fontSize="9" fill="var(--muted)">{shortTokens(d.tokens)}</text>}
            <text x={i * slot + slot / 2} y={h + 13} textAnchor="middle" fontSize="9" fill="var(--muted)">{Number(d.day.slice(8))}</text>
          </g>
        );
      })}
    </svg>
  );
}

function Pie({ slices }: { slices: { id: string; name: string; tokens: number }[] }) {
  const sum = slices.reduce((total, s) => total + s.tokens, 0), r = 40, around = 2 * Math.PI * r;
  let before = 0;
  return (
    <svg className="usage-pie" viewBox="0 0 120 120" role="img" aria-label="Tokens by agent">
      {slices.map((s, i) => {
        const part = (s.tokens / sum) * around, at = before;
        before += part;
        return <circle key={s.id || "others"} cx="60" cy="60" r={r} fill="none" stroke={COLOURS[i % COLOURS.length]} strokeWidth="22" strokeDasharray={`${part} ${around - part}`} strokeDashoffset={-at} transform="rotate(-90 60 60)" />;
      })}
    </svg>
  );
}

export function Usage({ state, member }: { state: WorkforceState; member: Member }) {
  const [show, setShow] = useState<"one" | "all">("one");
  const now = new Date();
  const days = byDay(state.runs, show === "all" ? null : member.id, now);
  const names = new Map(state.team.members.map((m) => [m.id, m.name]));
  const slices = byAgent(state.runs, (id) => names.get(id) ?? "Former agent", now);
  const own = slices.find((s) => s.id === member.id);
  return (
    <fieldset data-usage>
      <legend>Usage</legend>
      <Seg<"one" | "all"> label="Show" value={show} options={[["one", "This agent"], ["all", "All agents"]]} onPick={setShow} />
      <Bars days={days} />
      <p data-usage-total><b>{usageTotal(days)}</b></p>
      {slices.length > 0 && (
        <div className="usage-by-agent">
          <Pie slices={slices} />
          <ul className="fact-lines">
            {slices.map((s, i) => <li key={s.id || "others"} data-slice={s.name}><span><i className="dot" style={{ background: COLOURS[i % COLOURS.length] }} />{s.id === member.id ? <b>{s.name}</b> : s.name}</span><small>{shortTokens(s.tokens)}</small></li>)}
          </ul>
        </div>
      )}
      {show === "one" && slices.length > 0 && <p data-usage-own>{own ? `${member.name}: ${shortTokens(own.tokens)} of the tokens by agent.` : `${member.name} is ${slices.some((s) => !s.id) ? "among Others, or " : ""}not in the chart: no tokens counted for it yet.`}</p>}
      <small>On this device: tokens in and out, as the model reported them, for the last {USAGE_DAYS} days. Work on a subscription counts towards the plan's limits.</small>
    </fieldset>
  );
}

export function Providers({ state }: { state: WorkforceState }) {
  return (
    <fieldset data-providers>
      <legend>Providers</legend>
      <ul className="fact-lines">
        {SUBSCRIPTION_KINDS.map((kind) => {
          const status = state.subscriptions[kind];
          return <li key={kind} data-provider={kind}><span>{SUBSCRIPTIONS[kind].title}<small>Subscription, through {SUBSCRIPTIONS[kind].app} on {thisComputer}</small></span><small className={status?.state === "ready" ? "on" : undefined}>{statusText(kind, status)}</small></li>;
        })}
        {PROVIDERS.map((p) => {
          const saved = state.secrets.includes(`provider:${p.id}`);
          return <li key={p.id} data-provider={p.id}><span>{p.label}<small>API key</small></span><small className={saved ? "on" : undefined}>{saved ? "Key saved" : "No key"}</small></li>;
        })}
      </ul>
      <small>Change them in Providers ▸ AI models.</small>
    </fieldset>
  );
}

/** One row for each chat service, with whether this agent can be reached on it. */
export function AgentChannels({ state, member }: { state: WorkforceState; member: Member }) {
  return (
    <fieldset data-agent-channels>
      <legend>Channels</legend>
      <ul className="fact-lines">
        {CHANNEL_KINDS.map((kind) => {
          const link = state.device.channels[channelKey(kind, member.id)];
          const on = !!link && (!isShared(kind) || (link.agents ?? []).includes(member.id));
          return <li key={kind} data-channel={kind}><span>{CHANNELS[kind].label}{on && link.bot && <small>{link.bot}</small>}</span><small className={on ? "on" : undefined}>{on ? "Connected" : "Not connected"}</small></li>;
        })}
      </ul>
      <small>Set them up in Plugins ▸ Channels.</small>
    </fieldset>
  );
}
