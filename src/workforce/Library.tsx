// Connectors (MCP servers the agents can use as tools) and Skills (reusable instructions).
import { BookOpen, Bug, Cable, RefreshCw, UserRound, CalendarDays, Cpu, CreditCard, Database, DatabaseZap, Flame, FolderGit2, HardDrive, IdCard, Inbox, LayoutPanelTop, ListChecks, Lock, LockOpen, Mail, Megaphone, NotebookText, Palette, Pencil, Search, Send, Smile, Table2, Telescope, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { Result, WorkforceState } from "../../shared/bridge";
import { ACCOUNT_SCHEME, accountOnly, accountUrl, accountWords, accountsWith, isAccount, ownConnection } from "../../shared/workforce/accounts";
import { signInSteps } from "../../shared/workforce/agentAccounts";
import { GALLERY, OTHER_GROUP, galleryGroups, galleryItem, type GalleryItem } from "../../shared/workforce/gallery";
import { LIBRARY, SKILL_TEXT_MAX, WHOLE_SKILLS, type SkillText } from "../../shared/workforce/library";
import { SHOP_NOTE, SOURCE_HELP, readSkillSource, type FoundSkills } from "../../shared/workforce/skillsShop";
import { PROGRAM_SCHEME, isProgram } from "../../shared/workforce/program";
import { newConnector, newSkill } from "../../shared/workforce/team";
import type { Connector, Skill } from "../../shared/workforce/types";
import { toolList } from "./AgentAccount";
import { ConfirmButton } from "./ConfirmButton";
import { secureStorage, thisComputer } from "../platform";
import { Modal, SecretInput, Seg, Switch, Toggle, attempt } from "./ui";

/** What the last test or sign-in of a connector said. `code`: a program gave a link and a code, and waits for Check. */
interface Note { text: string; state?: "sign-in" | "waiting" | "code" }
type Target = Pick<Connector, "id" | "url">;
interface Actions { test(c: Target, token?: string): Promise<void>; signIn(c: Target): Promise<void>; check(c: Target): Promise<void>; signOut(c: Target): void }

/** What testing and signing in a connector say, and the three things a connector dialog can do. */
function useConnecting() {
  const [notes, setNotes] = useState<Record<string, Note | undefined>>({});
  const [error, setError] = useState("");
  const note = (id: string, n?: Note) => setNotes((all) => ({ ...all, [id]: n }));
  const actions: Actions = {
    async test({ id, url }, token) {
      note(id, { text: isProgram(url) ? "Starting… The first time can take a few minutes." : "Connecting…" });
      const r = await attempt(window.workforce.testConnector({ id, url, token }), (e) => e && note(id, { text: e }));
      if (r) note(id, "signIn" in r ? { text: r.signIn, state: "sign-in" } : { text: toolList(r.tools) });
    },
    async signIn(c) {
      // A program that signs in by itself gives a link and a code (spec section 54).
      if (galleryItem(c.url)?.signIn) {
        note(c.id, { text: "Starting… The first time can take a few minutes." });
        const r = await attempt(window.workforce.programSignIn(c.id), (e) => e && note(c.id, { text: e, state: "sign-in" }));
        if (r) note(c.id, "who" in r ? { text: `Signed in as ${r.who || "your account"}.` } : { text: signInSteps(r.link, r.code, r.text), state: "code" });
        return;
      }
      note(c.id, { text: "Waiting for your browser…", state: "waiting" });
      if (await attempt(window.workforce.signIn(c.id), (e) => e && note(c.id, { text: e, state: "sign-in" }))) await actions.test(c);
    },
    async check(c) {
      note(c.id, { text: "Checking…", state: "code" });
      const r = await attempt(window.workforce.programCheck(c.id), (e) => e && note(c.id, { text: e, state: "code" }));
      if (r) note(c.id, { text: `Signed in as ${r.who || "your account"}.` });
    },
    signOut(c) {
      note(c.id);
      void attempt(window.workforce.signOut(c.id), setError);
    },
  };
  return { notes, note, actions, error, setError };
}

export function Connectors({ state }: { state: WorkforceState }) {
  const { team } = state;
  const [editing, setEditing] = useState<{ connector: Connector; isNew: boolean } | null>(null);
  const { notes, note, actions, error, setError } = useConnecting();
  const open = (connector: Connector, isNew: boolean) => {
    if (notes[connector.id]?.state !== "waiting") note(connector.id);
    setEditing({ connector, isNew });
  };
  const add = (patch: Partial<Connector> = {}) => open({ ...newConnector(), ...patch }, true);
  const has = (kind: "connector" | "signin" | "env", id: string) => state.secrets.includes(`${kind}:${id}`);
  const { programs } = state.device;
  // A program that signs in by itself is ready once somebody is signed in.
  const ready = (item: GalleryItem, c: Connector) => (item.connect === "program" ? !!programs[c.id] && (!item.signIn || has("signin", c.id)) : item.connect === "none" || has("connector", c.id) || has("signin", c.id));
  const ownAccounts = (c: Connector) => team.members.filter((m) => m.accounts?.[c.id]).length;
  // Spec section 52: without a sign-in or key of its own, a connector is reached through each agent's own AI account.
  const { accounts } = state;
  const own = (c: Connector) => ownConnection(c, has("connector", c.id) || has("signin", c.id));
  const through = (c: Pick<Connector, "name" | "url">) => accountsWith(c, accounts);
  const [checking, setChecking] = useState(false);
  const checkAccounts = async () => {
    setChecking(true);
    await attempt(window.workforce.checkAccounts(), setError);
    setChecking(false);
  };
  const addNow = (name: string, url: string) => void attempt(window.workforce.edit({ type: "connector.save", connector: { ...newConnector(), name, url } }), setError);
  const signedInTo = (["claude-code", "codex"] as const).filter((kind) => state.subscriptions[kind].state === "ready");
  const extras = accountOnly(accounts, team.connectors, GALLERY.map((g) => g.name));
  return (
    <div className="wf">
      <div className="wf-bar">
        <p>Services and programs your agents can use as tools. Switch them on per agent in the member editor. Anything that sends, changes or deletes waits for your yes.</p>
        <button className="btn" onClick={() => add()}>Add connector</button>
      </div>
      {signedInTo.length > 0 && (
        <p className="hint" data-accounts>
          An agent on a Claude or OpenAI subscription uses the connectors of that account by itself: no sign-in here. To use another account for a connector, press Use another account on its card.{" "}
          <button type="button" className="link" disabled={checking} onClick={() => void checkAccounts()}><RefreshCw size={12} /> {checking ? "Checking… this can take a minute" : "Check again"}</button>
        </p>
      )}
      {error && <p className="run-error" role="alert">{error}</p>}
      {team.connectors.length === 0 ? <p data-no-connectors>No connectors yet. Pick one below, or add your own.</p> : (
        <ul className="rows cards" aria-label="Connectors">
          {team.connectors.map((c) => (
            <li key={c.id} className={`row member${c.enabled ? "" : " off"}`} data-connector={c.name}>
              <button type="button" className="body" onClick={() => open(c, false)}>
                <span className="title">{c.name}{has("connector", c.id) && <span className="tag">Token set</span>}{has("signin", c.id) && <span className="tag good">Signed in</span>}
                  {!own(c) && through(c).length > 0 && <span className="tag good" data-through-account>Through {accountWords(through(c))}</span>}
                  {ownAccounts(c) > 0 && <span className="tag" data-own-accounts title="Agents that work with an account of their own here. Set it in the member editor, under Tools.">{ownAccounts(c) === 1 ? "1 agent with its own account" : `${ownAccounts(c)} agents with their own account`}</span>}</span>
                <span className="meta"><span className="clip">{isAccount(c.url) ? (through(c).length ? `From ${accountWords(through(c))}. Agents on that subscription can use it.` : "From an AI account that does not have it now. Connect it there, then press Check again.")
                  : isProgram(c.url) ? programs[c.id] ?? `A program that is not set up on ${thisComputer}.` : c.url}</span></span>
                {notes[c.id] && <span className="meta" role="status"><span className="wrap">{notes[c.id]!.text}</span></span>}
              </button>
              <Switch label={`${c.name} enabled`} checked={c.enabled} onChange={(enabled) => void attempt(window.workforce.edit({ type: "connector.save", connector: { ...c, enabled } }), setError)} />
              {!isAccount(c.url) && <ConnectButtons note={notes[c.id]} signedIn={has("signin", c.id)} offer={!!galleryItem(c.url)?.signIn && !!programs[c.id] && !has("signin", c.id)} onTest={() => void actions.test(c)} onSignIn={() => void actions.signIn(c)} onCheck={() => void actions.check(c)} onSignOut={() => actions.signOut(c)} />}
              <button type="button" className="icon" aria-label={`Edit ${c.name}`} title="Edit" onClick={() => open(c, false)}><Pencil size={15} /></button>
              <ConfirmButton label="Delete" onConfirm={() => void attempt(window.workforce.edit({ type: "connector.delete", id: c.id }), setError)} />
            </li>
          ))}
        </ul>
      )}
      <h2>Ready to connect</h2>
      {galleryGroups().map((group) => (
        <section key={group.title} className="gallery-group" data-gallery-group={group.title}>
          <h3>{group.title}</h3>
          <ul className="gallery cards" aria-label={group.title}>
            {group.cards.map((item) => {
          const Icon = ICONS[item.id] ?? Cable;
              // A LahLah app is downloaded, not connected (spec section 63). This app cannot tell whether it is installed.
              if (item.connect === "app") return (
                <li key={item.id} data-gallery={item.name} data-app>
                  <Icon size={18} />
                  <div><b>{item.name}</b><p>{item.about}</p></div>
                  <button type="button" className="btn" aria-label={`Download ${item.name}`} title="Opens its download page in the browser" onClick={() => void window.planner.openLink(item.download)}>Download</button>
                </li>
              );
              const c = team.connectors.find((x) => x.url === item.url);
              return (
                <li key={item.id} data-gallery={item.name}>
                  <Icon size={18} />
                  <div><b>{item.name}</b><p>{item.about}</p></div>
                  {c && ready(item, c) ? (
                    // A connected card can be pressed again: to change the key or the address, or to disconnect.
                    <span className="gallery-connected">
                      <span className="tag good">Connected</span>
                      <button type="button" className="btn" aria-label={`Change ${item.name}`} title="Change the API key, the address or who may use it" onClick={() => open(c, false)}>Change…</button>
                      <span data-gallery-disconnect title={`Removes ${item.name} and its key from this company. Agents can no longer use it.`}>
                        <ConfirmButton label="Disconnect" onConfirm={() => void attempt(window.workforce.edit({ type: "connector.delete", id: c.id }), setError)} />
                      </span>
                    </span>
                  ) : through(item).length > 0 ? (
                    // The agent's own AI account has it: no sign-in here. A sign-in or key of the app's own takes its place.
                    <span className="gallery-connected" data-gallery-account>
                      <span className="tag good">{c ? `Through ${accountWords(through(item))}` : `In ${accountWords(through(item))}`}</span>
                      {!c && <button type="button" className="btn primary" aria-label={`Add ${item.name}`} title="Adds it without a sign-in. Then switch it on for an agent in the member editor." onClick={() => addNow(item.name, item.url)}>Add</button>}
                      <button type="button" className="btn" aria-label={`Use another account for ${item.name}`} title="Sign in here with another account, or paste a key. It is then used in place of the AI account's." onClick={() => (c ? open(c, false) : add({ name: item.name, url: item.url }))}>Use another account…</button>
                      {c && <span data-gallery-disconnect title={`Removes ${item.name} from this company. Agents can no longer use it.`}>
                        <ConfirmButton label="Remove" onConfirm={() => void attempt(window.workforce.edit({ type: "connector.delete", id: c.id }), setError)} />
                      </span>}
                    </span>
                  )
                    : <button type="button" className="btn" aria-label={`${c ? "Finish" : "Connect"} ${item.name}`} onClick={() => (c ? open(c, false) : add({ name: item.name, url: item.url }))}>{c ? "Finish" : "Connect"}</button>}
                </li>
              );
            })}
            {group.title === OTHER_GROUP && (
              <>
                {extras.map((x) => (
                  <li key={`account-${x.name}`} data-gallery-extra={x.name}>
                    <UserRound size={18} />
                    <div><b>{x.name}</b><p>From {accountWords(x.kinds)}. Agents on that subscription can use it; reading runs, a change waits for your yes.</p></div>
                    <button type="button" className="btn" aria-label={`Add ${x.name}`} onClick={() => addNow(x.name, accountUrl(x.name))}>Add</button>
                  </li>
                ))}
                <li data-gallery="own">
                  <Cable size={18} />
                  <div><b>Your own</b><p>Any MCP server by its address, or a program on {thisComputer}.</p></div>
                  <button type="button" className="btn" onClick={() => add()}>Add your own</button>
                </li>
              </>
            )}
          </ul>
        </section>
      ))}
      {editing && (
        <ConnectorEditor key={editing.connector.id} {...editing} state={state} saved={team.connectors.find((c) => c.id === editing.connector.id)} hasToken={has("connector", editing.connector.id)}
          signedIn={has("signin", editing.connector.id)} note={notes[editing.connector.id]} clearNote={() => note(editing.connector.id)} actions={actions} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

const ICONS: Record<string, LucideIcon> = { resend: Send, outlook: Inbox, sharepoint: LayoutPanelTop, gmail: Mail, calendar: CalendarDays, drive: HardDrive, github: FolderGit2, tavily: Search, firecrawl: Flame, notion: NotebookText, canva: Palette, stripe: CreditCard, linear: ListChecks, airtable: Table2, huggingface: Smile, context7: BookOpen, exa: Telescope, "lahlah-post": Megaphone, "lahlah-card": IdCard, neon: Database, supabase: DatabaseZap, apify: Bug, rea: Cpu };

/** Test, and what a service with a sign-in needs around it. */
function ConnectButtons({ note, signedIn, offer, disabled, onTest, onSignIn, onCheck, onSignOut }: { note?: Note; signedIn: boolean; offer?: boolean; disabled?: boolean; onTest(): void; onSignIn(): void; onCheck?(): void; onSignOut(): void }) {
  if (note?.state === "waiting") return <button type="button" className="btn" onClick={() => void window.workforce.cancelSignIn()}>Cancel sign-in</button>;
  const code = note?.state === "code";
  return (
    <>
      {code && onCheck && <button type="button" className="btn primary" onClick={onCheck}>Check</button>}
      {(offer || code || note?.state === "sign-in") && <button type="button" className={`btn${code ? "" : " primary"}`} onClick={onSignIn}>Sign in</button>}
      <button type="button" className="btn" disabled={disabled} onClick={onTest}>Test</button>
      {signedIn && !note?.state && <button type="button" className="btn" onClick={onSignOut}>Sign out</button>}
    </>
  );
}

export const Link = ({ url, children }: { url: string; children: string }) => <button type="button" className="link" onClick={() => void window.planner.openLink(url)}>{children}</button>;

/** Where the person's own Google client comes from. Google offers no other way for an app like this. */
function GoogleSteps() {
  return (
    <details className="steps-google" open>
      <summary>Google needs a client of your own. You make it once, for Gmail, Calendar and Drive.</summary>
      <ol>
        <li>Open <Link url="https://console.cloud.google.com/projectcreate">Google Cloud console</Link> and create a project.</li>
        <li>Under APIs &amp; Services ▸ Library, enable the Gmail, Google Calendar and Google Drive APIs, and the Gmail MCP, Calendar MCP and Drive MCP APIs.</li>
        <li>Open <Link url="https://console.cloud.google.com/auth/overview">Google Auth Platform</Link>, press Get started and give the app a name. Choose Internal if you can. With External, add your own email under Audience ▸ Test users; Google then asks you to sign in again every 7 days.</li>
        <li>Under Clients, create a client of the type <b>Desktop app</b> and tick <b>Use this client for an AI-powered agent</b>. Google refuses the sign-in without it. Copy its client ID and client secret into the fields here.</li>
      </ol>
    </details>
  );
}

function ConnectorEditor({ connector, isNew, saved, state, hasToken, signedIn, note, clearNote, actions, onClose }: {
  connector: Connector; isNew: boolean; saved?: Connector; state: WorkforceState; hasToken: boolean; signedIn: boolean; note?: Note; clearNote(): void; actions: Actions; onClose(): void;
}) {
  const [draft, setDraft] = useState(connector);
  const [token, setToken] = useState("");
  const [removed, setRemoved] = useState(false);
  const [command, setCommand] = useState(state.device.programs[connector.id] ?? galleryItem(connector.url)?.command ?? "");
  // A ready-made program names the keys it needs; the person types the values.
  const [env, setEnv] = useState(() => (state.secrets.includes(`env:${connector.id}`) ? "" : galleryItem(connector.url)?.env ?? ""));
  const [client, setClient] = useState({ id: "", secret: "" });
  const [kept, setKept] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<Connector>) => setDraft({ ...draft, ...patch });
  const item = galleryItem(draft.url);
  const program = isProgram(draft.url), google = item?.connect === "google", account = isAccount(draft.url);
  const kinds = accountsWith(draft, state.accounts);
  const hasClient = state.secrets.includes("client:google"), hasEnv = state.secrets.includes(`env:${draft.id}`);
  const allowed = state.device.allowedTools[draft.id] ?? [];
  const waiting = note?.state === "waiting";
  // A sign-in belongs to one address, so it does not count for an address just typed.
  const here = signedIn && saved?.url === draft.url;
  const call = (r: Promise<Result>) => attempt(r, setError);
  const store = async () => {
    if (!(await call(window.workforce.edit({ type: "connector.save", connector: draft })))) return false;
    if (program && !(await call(window.workforce.setProgram(draft.id, command)))) return false;
    if (program && env.trim() && env.trim() !== (item?.env ?? "").trim() && !(await call(window.workforce.setSecret(`env:${draft.id}`, env)))) return false;
    if (google && (client.id || client.secret) && !(await call(window.workforce.setSecret("client:google", JSON.stringify({ id: client.id.trim(), secret: client.secret.trim() }))))) return false;
    setEnv("");
    setClient({ id: "", secret: "" });
    return true;
  };
  const test = async () => {
    // A program is only started once its command is saved here.
    if (program) {
      if (!(await store())) return;
      setKept(true);
    }
    void actions.test(draft, token || undefined);
  };
  const signIn = async () => {
    // A sign-in is kept with a saved connector.
    if (!(await store())) return;
    setKept(true);
    setToken("");
    void actions.signIn(draft);
  };
  const save = async () => {
    if (!(await store())) return;
    if (token.trim() || removed) {
      if (!(await call(window.workforce.setSecret(`connector:${draft.id}`, token.trim())))) return;
    }
    onClose();
  };
  const cancel = () => {
    if (!kept) clearNote();
    onClose();
  };
  return (
    <Modal title={!isNew ? `Edit ${connector.name}` : item ? `Connect ${item.name}` : "New connector"} onClose={cancel}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {item && <p>{item.about}</p>}
        {isNew && !galleryItem(connector.url) && !kept && (
          <Seg label="Where it runs" value={program ? "program" : "web"} options={[["web", "On the web"], ["program", `On ${thisComputer}`]]}
            onPick={(v) => { clearNote(); set({ url: v === "web" ? "" : `${PROGRAM_SCHEME}program-${draft.id.slice(0, 8)}` }); }} />
        )}
        <label>Name<input className="field" autoFocus maxLength={80} placeholder={program ? "e.g. My notes" : "e.g. Team notes"} value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
        {account && <p data-account-connector>{draft.url.slice(ACCOUNT_SCHEME.length)} comes from {kinds.length ? accountWords(kinds) : "an AI account"}. There is nothing to sign in to here: an agent on that subscription uses it through its own account.</p>}
        {!account && item && item.connect !== "none" && item.connect !== "program" && !hasToken && !here && kinds.length > 0 && (
          <p className="hint" data-account-hint>Agents on a subscription already reach {item.name} through {accountWords(kinds)}. Sign in or add a key below only to use another account: it then takes the place of the AI account's for every agent.</p>
        )}
        {account ? null : program ? (
          <>
            <label>Command<textarea className="field mono" rows={3} spellCheck={false} placeholder="npx -y some-mcp-server" value={command} onChange={(e) => { clearNote(); setCommand(e.target.value.replace(/\n/g, " ")); }} />
              <small>LahLah OPC starts this program on {thisComputer}, with your rights, when an agent uses it. Only add programs you trust. It is kept on {thisComputer}, never in the team file.</small>
            </label>
            <label>Keys and settings (optional)<textarea className="field mono" rows={2} spellCheck={false} autoComplete="off" placeholder={hasEnv ? "Saved. Type new ones to replace them" : "NAME=value, one per line"} value={env} onChange={(e) => setEnv(e.target.value)} />
              <small className={hasEnv ? "good" : undefined}>Kept in {secureStorage}.</small>
            </label>
          </>
        ) : !google && (
          <label>Server URL<input className="field" type="url" spellCheck={false} placeholder="https://mcp.example.com/mcp" disabled={waiting} value={draft.url} onChange={(e) => { clearNote(); set({ url: e.target.value.trim() }); }} /></label>
        )}
        {google && !hasClient && (
          <>
            <GoogleSteps />
            <label>Client ID<input className="field" spellCheck={false} placeholder="….apps.googleusercontent.com" value={client.id} onChange={(e) => setClient({ ...client, id: e.target.value })} /></label>
            <SecretInput label="Client secret" isSet={false} value={client.secret} onChange={(secret) => setClient({ ...client, secret })} />
          </>
        )}
        {google && hasClient && <p>Your Google client is saved in {secureStorage}. <button type="button" className="link" onClick={() => void call(window.workforce.setSecret("client:google", ""))}>Use another one</button></p>}
        {!program && !google && !account && <SecretInput label={item?.connect === "token" ? "Token" : "Bearer token (optional)"} isSet={hasToken && !removed} value={token} onChange={setToken} onRemove={() => setRemoved(true)} />}
        {item?.note && <p className="hint" data-connector-note>{item.note}</p>}
        {item?.help && <p><Link url={item.help.url}>{item.help.label}</Link></p>}
        <Toggle label="Enabled" checked={draft.enabled} onChange={(enabled) => set({ enabled })} />
        {allowed.length > 0 && <p data-allowed>Runs without asking you: {allowed.join(", ")}. <button type="button" className="link" onClick={() => void call(window.workforce.askAgain(draft.id))}>Ask me again</button></p>}
        <div className="buttons">
          {!account && <ConnectButtons note={note} signedIn={here} offer={!here && (google || !!item?.signIn || (item?.connect === "browser" && !hasToken && !token))} disabled={program ? !command.trim() : !draft.url}
            onTest={() => void test()} onSignIn={() => void signIn()} onCheck={() => void actions.check(draft)} onSignOut={() => actions.signOut(draft)} />}
          {here && <span className="tag good">Signed in</span>}
        </div>
        {note && <p role="status" data-test-result ref={(el) => el?.scrollIntoView({ block: "nearest" })}>{note.text}</p>}
        <footer>
          <span className="problem" role="alert">{error}</span>
          <button type="button" className="btn" onClick={cancel}>{kept ? "Close" : "Cancel"}</button>
          <button className="btn primary">Save</button>
        </footer>
      </form>
    </Modal>
  );
}

export function Skills({ state }: { state: WorkforceState }) {
  const { team } = state;
  const [editing, setEditing] = useState<{ skill: Skill; isNew: boolean } | null>(null);
  const [picking, setPicking] = useState(false);
  const [shopping, setShopping] = useState(false);
  const [error, setError] = useState("");
  const importOne = async () => {
    const text = await attempt(window.workforce.importSkill(), setError);
    if (text) setEditing({ skill: { ...newSkill(), ...text, source: "imported" }, isNew: true });
  };
  return (
    <div className="wf">
      <div className="wf-bar">
        <p>A skill is a set of instructions you give to any agent. It is added to that agent's instructions. An agent with more than {WHOLE_SKILLS} skills opens those from the library or a folder when it needs them. A skill an agent learned from its own work is marked with the agent's name: it belongs to that agent, and a lock keeps agents from changing it.</p>
        <button className="btn" onClick={() => setPicking(true)}>Add from library</button>
        <button className="btn" data-skills-shop onClick={() => setShopping(true)}>Add from skills.sh…</button>
        <button className="btn" onClick={() => void importOne()}>Import a skill folder…</button>
        <button className="btn" onClick={() => setEditing({ skill: newSkill(), isNew: true })}>Add skill</button>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {team.skills.length === 0 ? <p className="empty">No skills yet. Add one from the library, or write your own: your house style is a good first one.</p> : (
        <ul className="rows cards" aria-label="Skills">
          {team.skills.map((s) => {
            const users = team.members.filter((m) => m.skillIds.includes(s.id)).length;
            return (
              <li key={s.id} className="row member" data-skill={s.name}>
                <button type="button" className="body" onClick={() => setEditing({ skill: s, isNew: false })}>
                  <span className="title">{s.name}{s.source && <span className="tag">{s.source === "library" ? "Library" : "Imported"}</span>}{s.learnedBy && <span className="tag good" data-learned-by>Learned by {team.members.find((m) => m.id === s.learnedBy)?.name ?? "a removed agent"}</span>}{s.locked && <span className="tag" data-locked>Locked</span>}</span>
                  <span className="meta"><span className="clip">{s.description || "No description"}</span><span>{users === 1 ? "1 agent" : `${users} agents`}</span></span>
                </button>
                {s.learnedBy && (
                  <button type="button" className="icon" aria-label={`${s.locked ? "Unlock" : "Lock"} ${s.name}`} aria-pressed={s.locked === true} title={s.locked ? "Locked: agents can read it and not change it. Click to unlock." : "Lock it, so agents cannot change it"}
                    onClick={() => { const { locked: _old, ...rest } = s; void attempt(window.workforce.edit({ type: "skill.save", skill: { ...rest, ...(s.locked ? {} : { locked: true }) } }), setError); }}>{s.locked ? <Lock size={15} /> : <LockOpen size={15} />}</button>
                )}
                <button type="button" className="icon" aria-label={`Edit ${s.name}`} title="Edit" onClick={() => setEditing({ skill: s, isNew: false })}><Pencil size={15} /></button>
                <ConfirmButton label="Delete" onConfirm={() => void attempt(window.workforce.edit({ type: "skill.delete", id: s.id }), setError)} />
              </li>
            );
          })}
        </ul>
      )}
      {editing && <SkillEditor key={editing.skill.id} {...editing} onClose={() => setEditing(null)} />}
      {shopping && <SkillsShop skills={team.skills} onClose={() => setShopping(false)} />}
      {picking && (
        <Modal title="Skills library" wide onClose={() => setPicking(false)}>
          <p>Add the ones you need, then switch them on per agent in the member editor. Each becomes your own copy to change.</p>
          <ul className="gallery" aria-label="Skills library">
            {LIBRARY.map(({ id, ...text }) => (
              <li key={id} data-library={text.name}>
                <div><b>{text.name}</b><p>{text.description}</p></div>
                {team.skills.some((s) => s.source === "library" && s.name === text.name) ? <span className="tag good">Added</span>
                  : <button type="button" className="btn" aria-label={`Add ${text.name}`} onClick={() => void attempt(window.workforce.edit({ type: "skill.save", skill: { ...newSkill(), ...text, source: "library" } }), setError)}>Add</button>}
              </li>
            ))}
          </ul>
          <footer><span className="problem" role="alert">{error}</span><button type="button" className="btn primary" onClick={() => setPicking(false)}>Done</button></footer>
        </Modal>
      )}
    </div>
  );
}

/** Skills from skills.sh (spec section 59): a public GitHub repository is fetched, and only each SKILL.md is read. */
function SkillsShop({ skills, onClose }: { skills: Skill[]; onClose(): void }) {
  const [source, setSource] = useState("");
  const [found, setFound] = useState<FoundSkills | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const has = (name: string) => skills.some((s) => s.source === "imported" && s.name.trim().toLowerCase() === name.trim().toLowerCase());
  const find = async () => {
    if (!readSkillSource(source)) return setError(SOURCE_HELP);
    setError("");
    setFound(null);
    setBusy(true);
    const got = await attempt(window.workforce.findSkills(source), setError);
    setBusy(false);
    if (got) setFound(got);
  };
  // One after the other: each is a change to the team file.
  const add = async (list: SkillText[]) => {
    setError("");
    for (const text of list) if (!(await attempt(window.workforce.edit({ type: "skill.save", skill: { ...newSkill(), name: text.name, description: text.description.slice(0, 500), instructions: text.instructions, source: "imported", ...(text.files?.length ? { files: text.files } : {}) } }), setError))) return;
  };
  const left = found?.skills.filter((s) => !has(s.name)) ?? [];
  return (
    <Modal title="Skills from skills.sh" wide onClose={onClose}>
      <form data-skills-shop-form onSubmit={(e) => { e.preventDefault(); void find(); }}>
        <label>Skill or repository<input className="field" autoFocus maxLength={400} placeholder="owner/repo, a skills.sh link, or npx skills add owner/repo" value={source} onChange={(e) => setSource(e.target.value)} /></label>
        <div className="buttons">
          <button className="btn primary" disabled={busy || !source.trim()}>{busy ? "Looking…" : "Find skills"}</button>
          {found && found.skills.length > 1 && <button type="button" className="btn" data-add-all disabled={left.length === 0} onClick={() => void add(left)}>Add all</button>}
        </div>
        <p className="hint">{SHOP_NOTE}</p>
      </form>
      {found && (
        <>
          <p role="status" data-found>{found.skills.length === 1 ? "1 skill" : `${found.skills.length} skills`} in {found.from}. Add the ones you need, then switch them on per agent in the member editor.</p>
          <ul className="gallery" aria-label="Skills found">
            {found.skills.map((text) => (
              <li key={text.name} data-found-skill={text.name}>
                <div><b>{text.name}</b><p>{text.description || "No description"}</p></div>
                {has(text.name) ? <span className="tag good">Added</span> : <button type="button" className="btn" aria-label={`Add ${text.name}`} onClick={() => void add([text])}>Add</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      <footer><span className="problem" role="alert">{error}</span><button type="button" className="btn primary" onClick={onClose}>Done</button></footer>
    </Modal>
  );
}

function SkillEditor({ skill, isNew, onClose }: { skill: Skill; isNew: boolean; onClose(): void }) {
  const [draft, setDraft] = useState(skill);
  const [error, setError] = useState("");
  const set = (patch: Partial<Skill>) => setDraft({ ...draft, ...patch });
  return (
    <Modal title={isNew ? "New skill" : `Edit ${skill.name}`} wide onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); if (await attempt(window.workforce.edit({ type: "skill.save", skill: draft }), setError)) onClose(); }}>
        <label>Name<input className="field" autoFocus maxLength={80} placeholder="e.g. House style" value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Description<input className="field" maxLength={500} placeholder="One line" value={draft.description} onChange={(e) => set({ description: e.target.value })} /></label>
        <label>Instructions<textarea className="field" rows={9} maxLength={SKILL_TEXT_MAX} placeholder="Markdown is fine." value={draft.instructions} onChange={(e) => set({ instructions: e.target.value })} /></label>
        {draft.learnedBy && <Toggle label="Locked" hint="An agent learned this skill. Locked, agents can read it and not change it." checked={draft.locked === true} onChange={(on) => { const { locked: _old, ...rest } = draft; setDraft({ ...rest, ...(on ? { locked: true } : {}) }); }} />}
        <footer>
          <span className="problem" role="alert">{error}</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary">Save</button>
        </footer>
      </form>
    </Modal>
  );
}
