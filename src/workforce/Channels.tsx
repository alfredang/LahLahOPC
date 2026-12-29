// Channels: chatting with the agents from the owner's phone. In Telegram every agent has a bot of its own; in Discord,
// Slack, Matrix, Mattermost and Signal the chosen agents share one bot (spec section 28).
import { AtSign, Hash, MessageCircle, MessagesSquare, Network, Send, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChannelInput, WorkforceState } from "../../shared/bridge";
import { CHANNELS, CHANNEL_KINDS, SHARED, WEBHOOK_ONLY, botLink, channelKey, discordInvite, isShared, readChannelKey, slackSetup, type ChannelKind, type ChannelLink, type ChannelStatus, type ChannelTokens, type SharedKind } from "../../shared/workforce/channels";
import { secureStorage, thisComputer } from "../platform";
import { ConfirmButton } from "./ConfirmButton";
import { Link } from "./Library";
import { Modal, SecretInput, Toggle, attempt, useNow, useShell } from "./ui";

const ICONS: Record<ChannelKind, LucideIcon> = { telegram: Send, discord: MessagesSquare, slack: Hash, matrix: Network, mattermost: AtSign, signal: MessageCircle };
const stateWord = (status: ChannelStatus, link: ChannelLink) => (status.state === "failed" ? "Not working" : status.state === "connecting" ? "Connecting…" : link.user ? "Connected" : "Waiting for you");

export function Channels({ state }: { state: WorkforceState }) {
  const shell = useShell();
  const agents = state.team.members.filter((m) => m.kind === "agent");
  const [open, setOpen] = useState<{ kind: ChannelKind; memberId?: string } | null>(null);
  const [error, setError] = useState("");
  /** The chat app whose connected agents are shown under the cards. */
  const [detail, setDetail] = useState<ChannelKind | "">(() => { const first = Object.keys(state.device.channels).map(readChannelKey).find(Boolean); return first ? first.kind : ""; });
  const now = useNow(Object.values(state.channels).some((s) => s.code));
  const linked = Object.entries(state.device.channels).flatMap(([key, link]) => {
    const at = readChannelKey(key), agent = agents.find((m) => m.id === at?.memberId);
    return at && agent ? [{ key, link, agent, ...at, status: state.channels[key] ?? ({ state: "connecting" } as ChannelStatus) }] : [];
  });
  // A chat that has just been connected opens its app's details, so its code is in view.
  const keys = linked.map((l) => l.key).join("|");
  const known = useRef(keys);
  useEffect(() => {
    const before = known.current.split("|"), added = linked.find((l) => !before.includes(l.key));
    known.current = keys;
    if (added) setDetail(added.kind);
  }, [keys]); // eslint-disable-line react-hooks/exhaustive-deps
  // The first message is a task, so the question about what agents send comes before it.
  const connect = async (kind: ChannelKind, memberId?: string) => {
    if (await shell.consent()) setOpen({ kind, memberId });
  };
  return (
    <div className="wf">
      <div className="wf-bar">
        <p>Chat with your agents from your phone. In Telegram every agent has a bot of its own; in the other services the agents you choose share one. They answer only you, with the same memory and tools as here, and ask in the chat before they send, change or delete something. It works only while LahLah OPC is open and {thisComputer} is awake.</p>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {Object.keys(state.device.channels).length === 0 && <p data-no-channels>{agents.length ? "No chats yet. Pick an app below." : "No agents yet. Add one on the Agent page first."}</p>}
      <ul className="gallery cards" aria-label="Chat apps">
        {CHANNEL_KINDS.map((kind) => {
          const Icon = ICONS[kind];
          const shared = isShared(kind) ? state.device.channels[channelKey(kind, SHARED)] : undefined;
          // A shared bot: the agents chosen for it. Telegram: the agents that have a bot.
          const on = isShared(kind) ? agents.filter((m) => shared?.agents?.includes(m.id)).map((agent) => ({ agent })) : linked.filter((l) => l.kind === kind);
          const tag = isShared(kind) ? (shared ? stateWord(state.channels[channelKey(kind, SHARED)] ?? { state: "connecting" }, shared) : "Not connected") : on.length ? `${on.length} connected` : "Not connected";
          return (
            <li key={kind} data-chat-app={kind} className={detail === kind ? "picked" : undefined}>
              <Icon size={18} />
              <div>
                <b>{CHANNELS[kind].label}</b><span className={`tag${tag === "Connected" || /^\d/.test(tag) ? " good" : ""}`} data-chat-count>{tag}</span>
                <p>{CHANNELS[kind].about}</p>
                <p data-chat-agents>{isShared(kind) && !shared ? "No agent connected." : on.length > 3 ? `${on.length} agents connected.` : on.length ? `Connected: ${on.map((l) => l.agent.name).join(", ")}` : "No agent connected."}</p>
              </div>
              <span className="buttons">
                <button type="button" className="btn" aria-label={`Connect ${CHANNELS[kind].label}`} disabled={!agents.length} onClick={() => { if (isShared(kind)) setDetail(kind); void connect(kind, isShared(kind) ? SHARED : undefined); }}>{shared ? "Connect again" : "Connect"}</button>
                <button type="button" className="btn" aria-label={`${detail === kind ? "Hide details of" : "Details of"} ${CHANNELS[kind].label}`} aria-expanded={detail === kind} onClick={() => setDetail(detail === kind ? "" : kind)}>{detail === kind ? "Hide details" : "Details"}</button>
              </span>
            </li>
          );
        })}
      </ul>
      {detail && isShared(detail) && <SharedDetails kind={detail} state={state} now={now} onConnect={() => void connect(detail, SHARED)} onError={setError} />}
      {detail && !isShared(detail) && (
        <section data-channel-details={detail}>
          <h2>{CHANNELS[detail].label}: agents connected</h2>
          {linked.every((l) => l.kind !== detail) ? <p className="hint">No agent is connected to {CHANNELS[detail].label} yet. Connect one on its card.</p> : (
        <ul className="rows" aria-label="Channels">
          {linked.filter((l) => l.kind === detail).map(({ key, kind, memberId, agent, link, status }) => {
            const { label } = CHANNELS[kind], channel = { kind, memberId };
            return (
              <li key={key} className="row member channel" data-channel={`${agent.name} ${label}`}>
                <div className="body">
                  <span className="title">{agent.name} on {label}
                    <span className={`tag${status.state === "on" && link.user ? " good" : ""}`}>{stateWord(status, link)}</span>
                  </span>
                  <span className="meta"><span className="clip">@{link.bot}{link.user && link.name ? `, with ${link.name}` : ""}</span></span>
                </div>
                <span className="buttons">
                  {status.state === "failed" && <button type="button" className="btn" onClick={() => void connect(kind, memberId)}>Connect again</button>}
                  {link.user && !status.code && <button type="button" className="btn" onClick={() => void attempt(window.workforce.pairChannel(channel), setError)}>Use another account</button>}
                  <ConfirmButton label="Disconnect" onConfirm={() => void attempt(window.workforce.disconnectChannel(channel), setError)} />
                </span>
                {status.problem && <p className="run-error" role="status">{status.problem}</p>}
                {(!link.user || status.code) && <Pairing channel={channel} name={agent.name} link={link} status={status} now={now} onError={setError} />}
                {link.user && <Toggle label="Send the results of its scheduled jobs here" checked={link.sendsScheduled} onChange={(sendsScheduled) => void attempt(window.workforce.setChannel(channel, { sendsScheduled }), setError)} />}
              </li>
            );
          })}
        </ul>
          )}
        </section>
      )}
      <section className="card not-possible" data-not-possible>
        <b>Not possible from a desk computer</b>
        <p>{WEBHOOK_ONLY.join(", ")} deliver messages only to a public web address, which {thisComputer} does not have. They would need a server of your own on the internet.</p>
      </section>
      {open && <Connector {...open} state={state} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** The code that proves the phone is the owner's. */
function Pairing({ channel, name, link, status, now, onError }: { channel: ChannelInput; name: string; link: ChannelLink; status: ChannelStatus; now: number; onError(e: string): void }) {
  const { kind } = channel, { label } = CHANNELS[kind];
  const code = status.code && (status.until ?? 0) > now ? status.code : "";
  if (!code) return <p>The code has run out. <button type="button" className="link" onClick={() => void attempt(window.workforce.pairChannel(channel), onError)}>New code</button></p>;
  const chat = botLink(kind, link, code);
  return (
    <div className="pairing" data-pairing>
      <code>{code}</code>
      <div>
        <p>On your phone, open @{link.bot} in Telegram and send it this code.{" "}
          {chat && <Link url={chat}>{`Open in ${label} on ${thisComputer}`}</Link>}
        </p>
        <p>It tells {name} that the chat is yours. Everyone else who writes there gets no answer. It works once, for 15 minutes; do not share it.</p>
      </div>
    </div>
  );
}

/** One shared bot: how it is doing, the code that pairs it, who can be reached there, and where their scheduled reports go. */
function SharedDetails({ kind, state, now, onConnect, onError }: { kind: SharedKind; state: WorkforceState; now: number; onConnect(): void; onError(e: string): void }) {
  const { label, setup } = CHANNELS[kind], channel = { kind, memberId: SHARED }, key = channelKey(kind, SHARED);
  const link = state.device.channels[key], status = state.channels[key] ?? ({ state: "connecting" } as ChannelStatus);
  const agents = state.team.members.filter((m) => m.kind === "agent");
  const code = status.code && (status.until ?? 0) > now ? status.code : "";
  const chosen = link?.agents ?? [];
  const reached = agents.filter((m) => chosen.includes(m.id));
  return (
    <section data-channel-details={kind}>
      <h2>{label}: agents connected</h2>
      {!link ? (
        <>
          <p className="hint">No agent is connected to {label} yet. Connect it on its card.</p>
          <p data-channel-setup>{setup}</p>
        </>
      ) : (
        <ul className="rows" aria-label="Channels">
          <li className="row member channel" data-channel={label}>
            <div className="body">
              <span className="title">{label}
                <span className={`tag${status.state === "on" && link.user ? " good" : ""}`}>{stateWord(status, link)}</span>
              </span>
              <span className="meta"><span className="clip">{link.bot}{link.user && link.name ? `, with ${link.name}` : ""}</span></span>
            </div>
            <span className="buttons">
              {status.state === "failed" && <button type="button" className="btn" onClick={onConnect}>Connect again</button>}
              {link.user && !code && <button type="button" className="btn" onClick={() => void attempt(window.workforce.pairChannel(channel), onError)}>Pair another account</button>}
              <ConfirmButton label="Disconnect" onConfirm={() => void attempt(window.workforce.disconnectChannel(channel), onError)} />
            </span>
            {status.problem && <p className="run-error" role="status">{status.problem}</p>}
            {code ? (
              <div className="pairing" data-pairing>
                <code>{code}</code>
                <div>
                  <p><b>Send this code to the bot in a direct message:</b>{" "}
                    {kind === "discord" && <Link url={discordInvite(link.botId)}>Add the bot to a server</Link>}
                  </p>
                  <p>This tells the bot that the chat is yours. Everyone else who writes to it gets no answer. The code works once, for 15 minutes.</p>
                </div>
              </div>
            ) : !link.user && <p>The code has run out. <button type="button" className="link" onClick={() => void attempt(window.workforce.pairChannel(channel), onError)}>New code</button></p>}
            <div className="reach" role="group" aria-label={`Who can be reached on ${label}`}>
              <b>Who can be reached there</b>
              {agents.length === 0 && <p className="hint">No agents yet. Add one on the Agent page first.</p>}
              <span className="reach-list">
                {agents.map((m) => (
                  <label key={m.id}><input type="checkbox" checked={chosen.includes(m.id)} onChange={(e) => void attempt(window.workforce.setChannel(channel, { agents: e.target.checked ? [...chosen, m.id] : chosen.filter((id) => id !== m.id) }), onError)} />{m.name}</label>
                ))}
              </span>
              <p className="hint" data-reach-hint>{reached.length ? `Start a message with a name to choose the agent, such as “${reached[0].name}, what is on today?”. Without a name, the last one answers.` : "Start a message with a name to choose the agent."}</p>
            </div>
            <Toggle label="Send the results of their scheduled jobs here" checked={link.sendsScheduled} onChange={(sendsScheduled) => void attempt(window.workforce.setChannel(channel, { sendsScheduled }), onError)} />
          </li>
        </ul>
      )}
    </section>
  );
}

function Steps({ name }: { name: string }) {
  return (
    <ol>
      <li>Open <Link url="https://t.me/BotFather">BotFather</Link> in Telegram and send /newbot.</li>
      <li>Give the bot a name, such as {name}, and a username that ends in bot.</li>
      <li>Paste the token it gives you here.</li>
    </ol>
  );
}

function Connector({ kind, memberId, state, onClose }: { kind: ChannelKind; memberId?: string; state: WorkforceState; onClose(): void }) {
  const { label, tokens: fields } = CHANNELS[kind];
  const agents = state.team.members.filter((m) => m.kind === "agent");
  const taken = (id: string) => state.device.channels[channelKey(kind, id)] !== undefined;
  const shared = isShared(kind);
  const [who, setWho] = useState(shared ? SHARED : memberId ?? (agents.find((m) => !taken(m.id)) ?? agents[0]).id);
  const [tokens, setTokens] = useState<ChannelTokens>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = agents.find((m) => m.id === who)?.name ?? "the agent";
  const connect = async () => {
    setBusy(true);
    const r = await window.workforce.connectChannel({ kind, memberId: who }, tokens);
    setBusy(false);
    if (r.ok) onClose();
    else setError(r.error);
  };
  return (
    <Modal title={`Connect ${label}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (!busy) void connect(); }}>
        {!shared && <label>Agent<select className="field" value={who} disabled={memberId !== undefined} onChange={(e) => setWho(e.target.value)}>
          {agents.map((m) => <option key={m.id} value={m.id}>{m.name}{m.role ? `, ${m.role}` : ""}{taken(m.id) ? " (has a bot)" : ""}</option>)}
        </select></label>}
        {shared ? <p data-channel-setup>{CHANNELS[kind].setup}{kind === "slack" && <>{" "}<Link url={slackSetup("LahLah OPC")}>Create the app in Slack with these settings filled in</Link></>}</p> : <div className="steps-chat"><Steps name={name} /></div>}
        {fields.map((f) => f.open
          ? <label key={f.key}>{f.label}<input className="field" type="text" autoComplete="off" spellCheck={false} placeholder={f.hint} value={tokens[f.key] ?? ""} onChange={(e) => setTokens({ ...tokens, [f.key]: e.target.value })} /></label>
          : <SecretInput key={f.key} label={f.label} isSet={false} value={tokens[f.key] ?? ""} onChange={(v) => setTokens({ ...tokens, [f.key]: v })} />)}
        <p>{shared ? `What you and your agents write goes through ${label}.${fields.every((f) => f.open) ? ` The number is kept in ${secureStorage} on ${thisComputer}, never in the team file.` : ""}` : `What you and ${name} write goes through ${label}.`}</p>
        <footer>
          <span className="problem" role="alert">{error}</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || fields.some((f) => !tokens[f.key]?.trim())}>{busy ? "Checking…" : "Connect"}</button>
        </footer>
      </form>
    </Modal>
  );
}
