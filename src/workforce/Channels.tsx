// Channels: chatting with the agents from the owner's phone. A bot of its own for each agent, in Telegram, Discord or Slack.
import { Hash, MessagesSquare, Send, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChannelInput, WorkforceState } from "../../shared/bridge";
import { CHANNELS, CHANNEL_KINDS, botLink, channelKey, discordInvite, readChannelKey, slackSetup, type ChannelKind, type ChannelLink, type ChannelStatus, type ChannelTokens } from "../../shared/workforce/channels";
import { thisComputer } from "../platform";
import { ConfirmButton } from "./ConfirmButton";
import { Link } from "./Library";
import { Modal, SecretInput, Toggle, attempt, useNow, useShell } from "./ui";

const ICONS: Record<ChannelKind, LucideIcon> = { telegram: Send, discord: MessagesSquare, slack: Hash };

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
        <p>Chat with your agents from your phone. They answer only you, with the same memory and tools as here, and ask in the chat before they send, change or delete something. It works only while LahLah OPC is open and {thisComputer} is awake.</p>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {linked.length === 0 && <p data-no-channels>{agents.length ? "No chats yet. Pick an app below." : "No agents yet. Add one on the Agent page first."}</p>}
      <ul className="gallery cards" aria-label="Chat apps">
        {CHANNEL_KINDS.map((kind) => {
          const Icon = ICONS[kind];
          const on = linked.filter((l) => l.kind === kind);
          return (
            <li key={kind} data-chat-app={kind} className={detail === kind ? "picked" : undefined}>
              <Icon size={18} />
              <div>
                <b>{CHANNELS[kind].label}</b><span className={`tag${on.length ? " good" : ""}`} data-chat-count>{on.length ? `${on.length} connected` : "Not connected"}</span>
                <p>{CHANNELS[kind].about}</p>
                <p data-chat-agents>{on.length ? `Connected: ${on.map((l) => l.agent.name).join(", ")}` : "No agent connected."}</p>
              </div>
              <span className="buttons">
                <button type="button" className="btn" aria-label={`Connect ${CHANNELS[kind].label}`} disabled={!agents.length} onClick={() => void connect(kind)}>Connect</button>
                <button type="button" className="btn" aria-label={`${detail === kind ? "Hide details of" : "Details of"} ${CHANNELS[kind].label}`} aria-expanded={detail === kind} onClick={() => setDetail(detail === kind ? "" : kind)}>{detail === kind ? "Hide details" : "Details"}</button>
              </span>
            </li>
          );
        })}
      </ul>
      {detail && (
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
                    <span className={`tag${status.state === "on" && link.user ? " good" : ""}`}>{status.state === "failed" ? "Not working" : status.state === "connecting" ? "Connecting…" : link.user ? "Connected" : "Waiting for you"}</span>
                  </span>
                  <span className="meta"><span className="clip">{kind === "slack" ? link.bot : `@${link.bot}`}{link.user && link.name ? `, with ${link.name}` : ""}</span></span>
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
        <p>{kind === "telegram" ? `On your phone, open @${link.bot} in Telegram and send it this code.` : kind === "discord" ? `Add the bot to a server you are on, then send it this code in a direct message.` : `In Slack, open ${link.bot} under Apps and send it this code on its Messages tab.`}{" "}
          {kind === "discord" && <><Link url={discordInvite(link.botId)}>Add it to a server</Link>{" · "}</>}
          {chat && <Link url={chat}>{`Open in ${label} on ${thisComputer}`}</Link>}
        </p>
        <p>It tells {name} that the chat is yours. Everyone else who writes there gets no answer. It works once, for 15 minutes; do not share it.</p>
      </div>
    </div>
  );
}

function Steps({ kind, name }: { kind: ChannelKind; name: string }) {
  if (kind === "telegram") return (
    <ol>
      <li>Open <Link url="https://t.me/BotFather">BotFather</Link> in Telegram and send /newbot.</li>
      <li>Give the bot a name, such as {name}, and a username that ends in bot.</li>
      <li>Paste the token it gives you here.</li>
    </ol>
  );
  if (kind === "discord") return (
    <ol>
      <li>Open the <Link url="https://discord.com/developers/applications">Discord Developer Portal</Link>, press New Application and name it {name}.</li>
      <li>On its Bot page, press Reset Token and copy the token.</li>
      <li>Paste it here. Next you add the bot to a server of yours, so that you can write to it.</li>
    </ol>
  );
  return (
    <ol>
      <li><Link url={slackSetup(name)}>Create the app in Slack</Link>. The settings are filled in; pick your workspace and press Create.</li>
      <li>Under Basic Information ▸ App-Level Tokens, generate a token with the scope connections:write. It starts with xapp-.</li>
      <li>Under Install App, install it to your workspace and copy the bot token. It starts with xoxb-.</li>
    </ol>
  );
}

function Connector({ kind, memberId, state, onClose }: { kind: ChannelKind; memberId?: string; state: WorkforceState; onClose(): void }) {
  const { label, tokens: fields } = CHANNELS[kind];
  const agents = state.team.members.filter((m) => m.kind === "agent");
  const taken = (id: string) => state.device.channels[channelKey(kind, id)] !== undefined;
  const [who, setWho] = useState(memberId ?? (agents.find((m) => !taken(m.id)) ?? agents[0]).id);
  const [tokens, setTokens] = useState<ChannelTokens>({ token: "" });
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
        <label>Agent<select className="field" value={who} disabled={memberId !== undefined} onChange={(e) => setWho(e.target.value)}>
          {agents.map((m) => <option key={m.id} value={m.id}>{m.name}{m.role ? `, ${m.role}` : ""}{taken(m.id) ? " (has a bot)" : ""}</option>)}
        </select></label>
        <div className="steps-chat"><Steps kind={kind} name={name} /></div>
        {fields.map((f) => <SecretInput key={f.key} label={f.label} isSet={false} value={tokens[f.key] ?? ""} onChange={(v) => setTokens({ ...tokens, [f.key]: v })} />)}
        <p>What you and {name} write goes through {label}.</p>
        <footer>
          <span className="problem" role="alert">{error}</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || fields.some((f) => !tokens[f.key]?.trim())}>{busy ? "Checking…" : "Connect"}</button>
        </footer>
      </form>
    </Modal>
  );
}
