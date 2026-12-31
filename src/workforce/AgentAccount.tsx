// An agent's own account for a connector, in the member editor (spec section 54): the CEO types the account's name,
// then signs in or pastes a key for this agent alone. The name is in the team file; the sign-in or key stays here.
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { accountsWith } from "../../shared/workforce/accounts";
import { ACCOUNT_NAME_MAX, NOT_CONNECTED, NOT_SIGNED_IN, TYPE_NAME_FIRST, accountState, accountWay, ownSecret, signInSteps } from "../../shared/workforce/agentAccounts";
import { galleryItem } from "../../shared/workforce/gallery";
import { isProgram } from "../../shared/workforce/program";
import type { Connector } from "../../shared/workforce/types";
import { secureStorage, thisComputer } from "../platform";
import { Seg, attempt } from "./ui";

export const toolList = (names: string[]) => `Connected. ${names.length} ${names.length === 1 ? "tool" : "tools"}${names.length ? `: ${names.slice(0, 12).join(", ")}${names.length > 12 ? "…" : ""}` : ""}`;

interface Note { text: string; state?: "waiting" | "code" }

export function AgentAccount({ state, connector, memberId, saved, account, onAccount }: {
  state: WorkforceState; connector: Connector; memberId: string;
  /** False while the agent is new: a sign-in belongs to an agent that exists. */
  saved: boolean;
  /** The name in the editor. `undefined` is the company's account. */
  account: string | undefined;
  onAccount(name: string | undefined): void;
}) {
  const [note, setNote] = useState<Note | null>(null);
  const [key, setKey] = useState("");
  const [env, setEnv] = useState("");
  const [busy, setBusy] = useState(false);
  const way = accountWay(connector);
  if (way === "none") return null;
  const item = galleryItem(connector.url);
  const own = account !== undefined;
  const has = (name: string) => state.secrets.includes(name);
  const kept = accountState(state.secrets, connector.id, memberId);
  const say = (text: string) => setNote(text ? { text } : null);
  // What the company's account needs, so that the choice between the two is an informed one.
  const companyReady = !item || (isProgram(connector.url) ? (item.signIn ? has(`signin:${connector.id}`) : !!state.device.programs[connector.id])
    : item.connect === "none" || has(`connector:${connector.id}`) || has(`signin:${connector.id}`) || accountsWith(connector, state.accounts).length > 0);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  /** The name is saved before a sign-in or key is made, so that they belong to an account that exists. */
  const keep = async () => {
    const name = account?.trim();
    if (!name) return say(TYPE_NAME_FIRST), false;
    return !!(await attempt(window.workforce.edit({ type: "member.account", id: memberId, connectorId: connector.id, account: name }), say));
  };
  const test = async () => {
    setNote({ text: isProgram(connector.url) ? "Starting… The first time can take a few minutes." : "Connecting…" });
    const r = await attempt(window.workforce.testConnector({ id: connector.id, url: connector.url, memberId }), say);
    if (r) say("signIn" in r ? r.signIn : toolList(r.tools));
  };
  const signIn = () => run(async () => {
    if (!(await keep())) return;
    setNote({ text: "Waiting for your browser…", state: "waiting" });
    if (await attempt(window.workforce.signIn(connector.id, memberId), say)) await test();
  });
  const saveKey = () => run(async () => {
    if (!key.trim() || !(await keep())) return;
    if (!(await attempt(window.workforce.setSecret(ownSecret.key(connector.id, memberId), key.trim()), say))) return;
    setKey("");
    await test();
  });
  const saveEnv = () => run(async () => {
    if (!env.trim() || !(await keep())) return;
    if (!(await attempt(window.workforce.setSecret(ownSecret.env(connector.id, memberId), env), say))) return;
    setEnv("");
    await test();
  });
  const programSignIn = () => run(async () => {
    if (!(await keep())) return;
    setNote({ text: "Starting… The first time can take a few minutes." });
    const r = await attempt(window.workforce.programSignIn(connector.id, memberId), say);
    if (r) setNote("who" in r ? { text: `Signed in as ${r.who || "this account"}.` } : { text: signInSteps(r.link, r.code, r.text), state: "code" });
  });
  const check = () => run(async () => {
    if (!(await keep())) return;
    setNote({ text: "Checking…", state: "code" });
    const r = await attempt(window.workforce.programCheck(connector.id, memberId), (e) => e && setNote({ text: e, state: "code" }));
    if (r) say(`Signed in as ${r.who || "this account"}.`);
  });
  const signOut = () => run(async () => {
    await attempt(window.workforce.signOut(connector.id, memberId), say);
    setNote(null);
  });
  const remove = (name: string) => run(async () => void (await attempt(window.workforce.setSecret(name, ""), say)));
  const signedIn = kept === "Signed in";

  return (
    <div className="sub account" data-account={connector.name}>
      <div className="sub-row">
        <b>Account</b>
        <Seg label={`Account for ${connector.name}`} value={own ? "own" : "company"} options={[["company", "The company's"], ["own", "Its own"]]} onPick={(v) => { setNote(null); onAccount(v === "own" ? account ?? "" : undefined); }} />
        {own && saved && <span className={`tag${kept ? " good" : ""}`} data-account-state>{kept ?? NOT_SIGNED_IN}</span>}
      </div>
      {!own && !companyReady && <small data-account-company>{NOT_CONNECTED}</small>}
      {own && (
        <>
          <label>Account
            <input className="field" maxLength={ACCOUNT_NAME_MAX} spellCheck={false} autoComplete="off" aria-label={`${connector.name} account`} placeholder="sales@example.com, or a name" value={account} onChange={(e) => onAccount(e.target.value)} />
            <small>The name is saved with the agent. Its sign-in or key stays in {secureStorage} on {thisComputer}, for this agent and this connector only.</small>
          </label>
          {!saved ? <p>Save this agent first. Then sign in here.</p> : (
            <>
              {way === "google" && !has("client:google") && <p>Google needs a client of your own. Make it once under Plugins ▸ Connectors ▸ {connector.name}, then sign in here.</p>}
              {(way === "browser" || way === "token") && (
                <label>{way === "token" ? "API key" : "API key (in place of a sign-in)"}
                  <span className="secret">
                    <input className="field" type="password" autoComplete="off" spellCheck={false} aria-label={`${connector.name} key of its own`} placeholder={kept === "Key set" ? "Saved. Type a new one to replace it" : "Not set"} value={key} onChange={(e) => setKey(e.target.value)} />
                    <button type="button" className="btn" disabled={busy || !key.trim()} onClick={() => void saveKey()}>Save key</button>
                    {kept === "Key set" && <button type="button" className="btn" disabled={busy} onClick={() => void remove(ownSecret.key(connector.id, memberId))}>Remove</button>}
                  </span>
                </label>
              )}
              {way === "program" && (
                <label>Keys and settings of its own
                  <textarea className="field mono" rows={2} spellCheck={false} autoComplete="off" aria-label={`${connector.name} settings of its own`} placeholder={kept === "Settings saved" ? "Saved. Type new ones to replace them" : "NAME=value, one per line"} value={env} onChange={(e) => setEnv(e.target.value)} />
                  <small>They go over the company's for this agent.</small>
                </label>
              )}
              <div className="buttons">
                {note?.state === "waiting" ? <button type="button" className="btn" onClick={() => void window.workforce.cancelSignIn()}>Cancel sign-in</button> : (
                  <>
                    {(way === "browser" || (way === "google" && has("client:google"))) && !signedIn && <button type="button" className="btn primary" disabled={busy} onClick={() => void signIn()}>Sign in</button>}
                    {way === "program-sign-in" && note?.state === "code" && <button type="button" className="btn primary" disabled={busy} onClick={() => void check()}>Check</button>}
                    {way === "program-sign-in" && !signedIn && <button type="button" className={`btn${note?.state === "code" ? "" : " primary"}`} disabled={busy} onClick={() => void programSignIn()}>Sign in</button>}
                    {way === "program-sign-in" && signedIn && <button type="button" className="btn" disabled={busy} onClick={() => void check()}>Check</button>}
                    {way === "program" && <button type="button" className="btn" disabled={busy || !env.trim()} onClick={() => void saveEnv()}>Save settings</button>}
                    {way === "program" && kept === "Settings saved" && <button type="button" className="btn" disabled={busy} onClick={() => void remove(ownSecret.env(connector.id, memberId))}>Remove</button>}
                    {kept && way !== "program-sign-in" && <button type="button" className="btn" disabled={busy} onClick={() => void run(test)}>Test</button>}
                    {signedIn && <button type="button" className="btn" disabled={busy} onClick={() => void signOut()}>Sign out</button>}
                  </>
                )}
              </div>
            </>
          )}
          {note && <p role="status" data-account-note>{note.text}</p>}
        </>
      )}
    </div>
  );
}
