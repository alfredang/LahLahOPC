// A2A (spec section 76): the fields of an agent on another A2A server, and the switch that lets other agents on
// this computer reach the agents of the A2A teams.
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { WELL_KNOWN, reachableAgents, type OutsideCard } from "../../shared/workforce/a2a";
import type { Member } from "../../shared/workforce/types";
import { thisComputer } from "../platform";
import { SecretInput, Toggle, attempt, randomSecret } from "./ui";

/** Shown under "Powered by" when the agent answers on another A2A server. */
export function OutsideFields({ draft, onUrl, isSet, token, onToken, onRemove }: { draft: Member; onUrl(url: string): void; isSet: boolean; token: string; onToken(v: string): void; onRemove(): void }) {
  const [card, setCard] = useState<OutsideCard | null>(null);
  const [note, setNote] = useState("");
  const read = async () => {
    setCard(null);
    setNote("Reading the card…");
    const found = await attempt(window.workforce.readAgentCard(draft.a2a?.url ?? ""), setNote);
    if (!found) return;
    setNote("");
    setCard(found);
  };
  return (
    <div data-outside-agent>
      <small>An agent made with other software that speaks the A2A protocol 1.0. It gets the text of each message and nothing else: no company profile, memory, skills or files. Messages to it leave {thisComputer}.</small>
      <label>Address
        <span className="secret">
          <input className="field" aria-label="Address of the outside agent" spellCheck={false} maxLength={2000} placeholder="https://agent.example.com" value={draft.a2a?.url ?? ""} onChange={(e) => { setCard(null); onUrl(e.target.value); }} />
          <button type="button" className="btn" disabled={!draft.a2a?.url.trim()} onClick={() => void read()}>Read Its Card</button>
        </span>
      </label>
      <SecretInput label="Access token" isSet={isSet} value={token} onChange={onToken} onRemove={onRemove} />
      {note && <p role="status" data-card-note>{note}</p>}
      {card && (
        <div className="card" data-agent-card={card.name}>
          <b>{card.name || "No name"}</b>
          {card.description && <p>{card.description}</p>}
          {card.skills.length > 0 && <ul>{card.skills.map((s, i) => <li key={i}><b>{s.name}</b>{s.description && s.description !== s.name ? `: ${s.description}` : ""}</li>)}</ul>}
          <small>Messages go to {card.url}</small>
        </div>
      )}
    </div>
  );
}

/** Company Setting ▸ Agents ▸ A2A. */
export function A2ASettings({ state }: { state: WorkforceState }) {
  const { team, device, listener } = state;
  const [message, setMessage] = useState("");
  const [token, setToken] = useState("");
  const agents = reachableAgents(team), hasToken = state.secrets.includes("a2a:server"), base = `http://127.0.0.1:${device.incoming.port}`;
  const copy = (text: string, what: string) => void navigator.clipboard.writeText(text).then(() => setMessage(`${what} copied.`), () => setMessage("It could not be copied. Select it and copy it by hand."));
  const make = async (): Promise<boolean> => {
    const next = randomSecret();
    if (!(await attempt(window.workforce.setSecret("a2a:server", next), setMessage))) return false;
    setToken(next);
    setMessage("");
    return true;
  };
  const turn = async (a2aServer: boolean) => {
    if (a2aServer && !hasToken && !(await make())) return;
    await attempt(window.workforce.setDevice({ a2aServer }), setMessage);
  };
  return (
    <section data-a2a>
      <h2>A2A</h2>
      <div className="card">
        <Toggle label="Let other A2A agents on this computer reach your A2A teams" hint={`Programs on ${thisComputer} that speak the A2A protocol 1.0 can give work to the agents below, with the access token. Nothing outside ${thisComputer} can reach them. It uses the port of the incoming webhooks.`} checked={device.a2aServer} onChange={(on) => void turn(on)} />
        {(device.a2aServer || hasToken) && (
          <div className="setting stacked">
            <span>Access token<small>{token ? "Copy this token now. It cannot be shown again." : "The token is saved and cannot be shown. Make a new one if you lost it; the old one then stops working."}</small></span>
            <span className="secret">
              {token && <input className="field" readOnly aria-label="Access token for A2A" value={token} onFocus={(e) => e.target.select()} />}
              {token && <button type="button" className="btn" onClick={() => copy(token, "The token is")}>Copy</button>}
              <button type="button" className="btn" onClick={() => void make()}>Make a New Token</button>
            </span>
          </div>
        )}
        {device.a2aServer && (agents.length === 0 ? <p className="empty">No agent can be reached yet: give a team the type A2A on the Teams page.</p> : (
          <ul className="rows" aria-label="Agents that can be reached">
            {agents.map(({ member, crew }) => (
              <li key={member.id} className="setting" data-a2a-agent={member.name}>
                <span>{member.name}<small>{crew.name} · {base}/a2a/{member.id}{WELL_KNOWN}</small></span>
                <button type="button" className="btn" aria-label={`Copy the card address of ${member.name}`} onClick={() => copy(`${base}/a2a/${member.id}${WELL_KNOWN}`, "The card address is")}>Copy</button>
              </li>
            ))}
          </ul>
        ))}
        {device.a2aServer && listener.error && <p className="problem" role="status">{listener.error}</p>}
        {message && <p role="status" data-a2a-message>{message}</p>}
      </div>
    </section>
  );
}
