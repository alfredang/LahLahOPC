// Company Ontology: an agent reads email, files and the other sources, and proposes pages (spec sections 74 and 78). The sheet that authorises a
// scan, the proposals that wait for the CEO's yes or no, and the record of every scan. Nothing here reads anything:
// the main process does, and only after the press on the sheet.
import { useEffect, useState, type ReactNode } from "react";
import type { ScanSheet as Sheet, WorkforceState } from "../../shared/bridge";
import type { Attached } from "../../shared/workforce/files";
import { ONTOLOGY_TEXT_MAX, ONTOLOGY_TITLE_MAX } from "../../shared/workforce/ontology";
import {
  CONNECTOR_SOURCES, EVERY_TITLE, KIND_TITLE, PERIOD_TITLE, SCAN, SCAN_EVERY, SCAN_LIMITS, SCAN_PERIODS, acceptAllQuestion, canScan, fromLine, givenLine, recordLines, scanDay, scanProvider, scanStatement, scanTime,
  standingLine, standingNote, standingState, waitingProposals, whyNot, type ConnectorSource, type ScanEvery, type ScanProposal, type ScanRecord,
} from "../../shared/workforce/ontologyScan";
import { Modal, Switch, attempt } from "./ui";

const DAY = 86_400_000;
/** `YYYY-MM-DD` of a day on this computer's clock, as a date field wants it. */
const dayField = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Only macOS offers folders and files in one dialog. */
const ONE_DIALOG = /Mac/i.test(navigator.userAgent);

/** The sheet. Cancel reads nothing; only the press on the last button starts a scan. */
export function ScanSheet({ state, onClose, onStarted }: { state: WorkforceState; onClose(): void; onStarted(): void }) {
  const agents = state.team.members.filter(canScan);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  /** The sources that are switched on, and the connector of each. */
  const [on, setOn] = useState<Partial<Record<ConnectorSource | "work", boolean>>>({});
  const [through, setThrough] = useState<Partial<Record<ConnectorSource, string>>>({});
  const [days, setDays] = useState<number>(SCAN_PERIODS[0]);
  const [phrase, setPhrase] = useState("");
  const [picked, setPicked] = useState<Attached[]>([]);
  const [agentId, setAgentId] = useState(agents.length === 1 ? agents[0].id : "");
  const [repeats, setRepeats] = useState(false);
  const [every, setEvery] = useState<ScanEvery>("daily");
  const today = new Date(), first = dayField(new Date(today.getTime() + DAY)), last = dayField(new Date(today.getTime() + SCAN_LIMITS.standingDays * DAY));
  const [until, setUntil] = useState(last);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // What the sheet starts with: the connectors connected in this app, and nothing chosen.
  useEffect(() => {
    let gone = false;
    void window.workforce.scanSheet().then((s) => {
      if (gone) return;
      setSheet(s);
      setThrough(Object.fromEntries(CONNECTOR_SOURCES.map((k) => [k, s.connectors[k][0]?.id])));
    }).catch(() => { if (!gone) setSheet({ connectors: { email: [], calendar: [], documents: [], accounts: [] }, picked: [] }); });
    return () => { gone = true; };
  }, []);

  const chosen = (k: ConnectorSource) => (on[k] && through[k] ? { connectorId: through[k] } : undefined);
  const [email, calendar, documents, accounts] = CONNECTOR_SOURCES.map(chosen);
  const agent = agents.find((a) => a.id === agentId);
  const reads = !!(email || calendar || documents || accounts || on.work) || picked.length > 0;
  const pick = async (kind?: "folder" | "file") => {
    setChoosing(false);
    const list = await attempt(window.workforce.scanPick(kind), setError);
    if (Array.isArray(list)) setPicked(list);
  };
  const remove = async (id: string) => {
    const list = await attempt(window.workforce.scanRemove(id), setError);
    if (Array.isArray(list)) setPicked(list);
  };
  const authorise = async () => {
    if (!reads || !agent || busy) return;
    setBusy(true);
    const run = await attempt(window.workforce.scanAuthorise({
      agentId: agent.id,
      days,
      ...(email ? { email: { ...email, phrase } } : {}), ...(calendar ? { calendar } : {}), ...(documents ? { documents } : {}), ...(accounts ? { accounts } : {}), ...(on.work ? { work: true } : {}),
      ...(repeats ? { standing: { every, until } } : {}),
    }), setError);
    setBusy(false);
    if (run) onStarted();
  };

  /** The switch of one source, and when it is on the connector it is read through. */
  const source = (k: ConnectorSource, more?: ReactNode) => {
    const list = sheet?.connectors[k] ?? [];
    return (
      <div className="scan-source" data-source={k}>
        <div className="setting">
          <span>{SCAN[k]}</span>
          <Switch label={SCAN[k]} checked={!!on[k] && list.length > 0} disabled={list.length === 0} onChange={(next) => setOn((o) => ({ ...o, [k]: next }))} />
        </div>
        {sheet && list.length === 0 && <p className="hint" {...(k === "email" ? { "data-scan-no-email": true } : { "data-scan-no-connector": k })}>{k === "email" ? SCAN.noEmail : SCAN.noConnector}</p>}
        {on[k] && list.length > 0 && (
          <div className="scan-fields">
            <label>{SCAN.through}
              <select className="field" aria-label={`${SCAN[k]}: ${SCAN.through}`} value={through[k]} onChange={(e) => setThrough((t) => ({ ...t, [k]: e.target.value }))}>
                {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            {more}
          </div>
        )}
      </div>
    );
  };

  return (
    <Modal title={SCAN.sheetTitle} wide onClose={onClose}>
      <form className="scan-sheet" data-scan-sheet onSubmit={(e) => { e.preventDefault(); void authorise(); }}>
        <section aria-label={SCAN.whatToRead}>
          <h3>{SCAN.whatToRead}</h3>
          {source("email", (
            <label>{SCAN.searchWords}
              <input className="field" aria-label={SCAN.searchWords} maxLength={SCAN_LIMITS.phrase} placeholder={SCAN.phraseHint} value={phrase} onChange={(e) => setPhrase(e.target.value)} />
            </label>
          ))}
          {source("calendar")}
          {source("documents")}
          {source("accounts")}
          <div className="setting" data-source="work">
            <span>{SCAN.work}</span>
            <Switch label={SCAN.work} checked={!!on.work} onChange={(work) => setOn((o) => ({ ...o, work }))} />
          </div>
          {(email || calendar || documents || on.work) && (
            <div className="scan-fields">
              <label>{SCAN.period}
                <select className="field" aria-label={SCAN.period} value={days} onChange={(e) => setDays(Number(e.target.value))}>
                  {SCAN_PERIODS.map((d) => <option key={d} value={d}>{PERIOD_TITLE(d)}</option>)}
                </select>
              </label>
            </div>
          )}
          {picked.length > 0 && (
            <ul className="scan-places" aria-label="Chosen folders and files">
              {picked.map((p) => (
                <li key={p.id} data-scan-place={p.name}>
                  <span className="clip">{p.name}{p.kind === "folder" ? "/" : ""}</span>
                  <button type="button" className="link" onClick={() => void remove(p.id)}>{SCAN.remove}</button>
                </li>
              ))}
            </ul>
          )}
          <span className="menu-holder">
            <button type="button" className="btn" data-scan-pick aria-expanded={ONE_DIALOG ? undefined : choosing} disabled={picked.length >= SCAN_LIMITS.folders} onClick={() => (ONE_DIALOG ? void pick() : setChoosing(!choosing))}>{SCAN.addPlaces}</button>
            {choosing && (
              <span className="menu" role="menu" aria-label={SCAN.addPlaces}>
                <button type="button" role="menuitem" onClick={() => void pick("folder")}>Folders…</button>
                <button type="button" role="menuitem" onClick={() => void pick("file")}>Files…</button>
              </span>
            )}
          </span>
          <p className="hint" data-scan-lead>{SCAN.sheetLead}</p>
        </section>

        <section aria-label={SCAN.whoReads}>
          <h3>{SCAN.whoReads}</h3>
          {agents.length === 0 ? <p className="hint" data-scan-no-agent>{SCAN.noAgent}</p> : (
            <label>{SCAN.agent}
              <select className="field" aria-label={SCAN.agent} value={agentId} onChange={(e) => setAgentId(e.target.value)}>
                <option value="">Pick an agent</option>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.role ? `, ${a.role}` : ""}</option>)}
              </select>
            </label>
          )}
        </section>

        <section aria-label={SCAN.whatHappens}>
          <h3>{SCAN.whatHappens}</h3>
          <ul className="scan-statement" data-scan-statement>{scanStatement(agent ? scanProvider(agent) : "").map((line) => <li key={line}>{line}</li>)}</ul>
        </section>

        <section aria-label={SCAN.repeat}>
          <div className="setting">
            <span>{SCAN.repeat}</span>
            <Switch label={SCAN.repeat} checked={repeats} onChange={setRepeats} />
          </div>
          {repeats && (
            <div className="scan-fields">
              <label>{SCAN.howOften}
                <select className="field" aria-label={SCAN.howOften} value={every} onChange={(e) => setEvery(e.target.value as ScanEvery)}>
                  {SCAN_EVERY.map((v) => <option key={v} value={v}>{EVERY_TITLE[v]}</option>)}
                </select>
              </label>
              <label>{SCAN.until}
                <input type="date" className="field" aria-label={SCAN.until} min={first} max={last} required value={until} onChange={(e) => setUntil(e.target.value)} />
              </label>
            </div>
          )}
          <p className="hint" data-scan-repeat-note>{repeats ? standingNote(every) : SCAN.repeatOff}</p>
        </section>

        {error && <p className="run-error" role="alert">{error}</p>}
        <div className="buttons">
          <button type="button" className="btn" data-scan-cancel onClick={onClose}>{SCAN.cancel}</button>
          <button className="btn primary" data-scan-authorise disabled={!reads || !agent || busy || (repeats && (until < first || until > last))}>{repeats ? SCAN.authoriseStanding : SCAN.authorise}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Every proposal that waits, the newest scan first. Nothing is in the ontology until the CEO accepts it. */
export function Proposals({ state }: { state: WorkforceState }) {
  const waiting = waitingProposals(state.team);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ scan: ScanRecord; proposal: ScanProposal } | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const scan = state.scan;

  const decide = async (scanId: string, proposal: ScanProposal, accept: boolean) => {
    const r = await window.workforce.scanDecide({ scanId, proposalId: proposal.id, accept }).catch(() => ({ ok: false as const, error: "That did not work. Try again." }));
    setProblems((p) => { const { [proposal.id]: _gone, ...rest } = p; return r.ok ? rest : { ...rest, [proposal.id]: r.error }; });
  };
  const acceptAll = async () => {
    setAsking(false);
    const left = await attempt(window.workforce.scanAcceptAll(), setError);
    if (left && typeof left === "object") setProblems(left);
  };

  return (
    <article className="card onto-page" data-proposals-open>
      <header className="onto-head">
        <h2>{SCAN.proposalsTitle}</h2>
        <small data-proposals-count>{waiting.length} waiting</small>
        <button type="button" className="btn" data-accept-all disabled={waiting.length === 0} onClick={() => setAsking(true)}>{SCAN.acceptAll}</button>
      </header>
      <p className="hint">{SCAN.proposalsLead}</p>
      {scan?.busy && (
        <p className="hint" role="status" data-scan-reading>{SCAN.reading} <button type="button" className="link" onClick={() => void attempt(window.workforce.scanStop(), setError)}>{SCAN.stop}</button></p>
      )}
      {!scan?.busy && scan?.problem && <p className="run-error" role="alert">{SCAN.lastFailed} {scan.problem}</p>}
      {error && <p className="run-error" role="alert">{error}</p>}
      {asking && (
        <div className="wf-bar notice-bar" role="alertdialog" aria-label={SCAN.acceptAll}>
          <p><b>{acceptAllQuestion(waiting.length)}</b> {SCAN.acceptAllDetail}</p>
          <button type="button" className="btn primary" data-accept-all-yes onClick={() => void acceptAll()}>{SCAN.acceptAll}</button>
          <button type="button" className="btn" onClick={() => setAsking(false)}>{SCAN.cancel}</button>
        </div>
      )}
      {waiting.length === 0 ? <p data-no-proposals>{SCAN.noProposals}</p> : (
        <ul className="scan-proposals">
          {waiting.map(({ scan: record, proposal }) => (
            <li key={proposal.id} data-proposal={proposal.page}>
              <p className="scan-kind"><span className="tag">{KIND_TITLE[proposal.kind]}</span> <b>{proposal.page}</b></p>
              {proposal.reason && <p className="hint">{proposal.reason}</p>}
              {proposal.kind === "replace" && <p className="scan-find">In place of: {proposal.find}</p>}
              <pre className="scan-text">{proposal.text}</pre>
              <p className="hint">{fromLine(proposal, record, scanTime(record.at))}</p>
              {problems[proposal.id] && <p className="run-error" role="alert">{problems[proposal.id]}</p>}
              <div className="buttons">
                <button type="button" className="btn primary" data-accept onClick={() => void decide(record.id, proposal, true)}>{SCAN.accept}</button>
                <button type="button" className="btn" data-edit-accept onClick={() => setEditing({ scan: record, proposal })}>{SCAN.editAccept}</button>
                <button type="button" className="btn" data-reject onClick={() => void decide(record.id, proposal, false)}>{SCAN.reject}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <EditProposal scan={editing.scan} proposal={editing.proposal} onClose={() => setEditing(null)} />}
    </article>
  );
}

/** Edit Then Accept: the page's title, for a replace the line to replace, and the text. What is accepted is what the CEO left there. */
function EditProposal({ scan, proposal, onClose }: { scan: ScanRecord; proposal: ScanProposal; onClose(): void }) {
  const [page, setPage] = useState(proposal.page);
  const [find, setFind] = useState(proposal.find ?? "");
  const [text, setText] = useState(proposal.text);
  const [error, setError] = useState("");
  const accept = async () => {
    if (await attempt(window.workforce.scanDecide({ scanId: scan.id, proposalId: proposal.id, accept: true, edited: { page, text, ...(proposal.kind === "replace" ? { find } : {}) } }), setError)) onClose();
  };
  return (
    <Modal title={SCAN.editAccept} wide onClose={onClose}>
      <form className="scan-sheet" data-edit-proposal onSubmit={(e) => { e.preventDefault(); void accept(); }}>
        <p className="hint">{KIND_TITLE[proposal.kind]}</p>
        <label>Page<input className="field" aria-label="Page" maxLength={ONTOLOGY_TITLE_MAX} value={page} onChange={(e) => setPage(e.target.value)} /></label>
        {proposal.kind === "replace" && <label>The line to replace<input className="field" aria-label="The line to replace" value={find} onChange={(e) => setFind(e.target.value)} /></label>}
        <label>Text<textarea className="field onto-text" aria-label="Text" rows={10} maxLength={ONTOLOGY_TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} /></label>
        {error && <p className="run-error" role="alert">{error}</p>}
        <div className="buttons">
          <button type="button" className="btn" onClick={onClose}>{SCAN.cancel}</button>
          <button className="btn primary" disabled={!page.trim() || !text.trim() || (proposal.kind === "replace" && !find.trim())}>{SCAN.accept}</button>
        </div>
      </form>
    </Modal>
  );
}

/** The standing authorisation, then every scan, the newest first: who let which agent read what, when, and what came of it. */
export function Scans({ state, onScan }: { state: WorkforceState; onScan(): void }) {
  const scans = state.team.ontologyScans ?? [], standing = state.team.ontologyScanStanding;
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const stands = standingState(standing, new Date(), state.deviceName, state.team.members);
  const agent = standing ? state.team.members.find((m) => m.id === standing.agentId)?.name ?? "" : "";
  return (
    <article className="card onto-page" data-scans-open>
      <header className="onto-head">
        <h2>{SCAN.recordsTitle}</h2>
        <button type="button" className="btn" onClick={onScan}>{SCAN.button}</button>
      </header>
      <p className="hint">{SCAN.scansLead}</p>
      {error && <p className="run-error" role="alert">{error}</p>}
      <section className="scan-standing" data-standing aria-label={SCAN.standingTitle}>
        <h3>{SCAN.standingTitle}</h3>
        {!standing ? <p>{SCAN.noStanding}</p> : (
          <>
            <p>{stands.kind === "stands" ? standingLine(standing, agent, scanDay(standing.until)) : whyNot(stands, stands.kind === "ended" ? scanDay(stands.at) : "")}</p>
            <p className="hint">{givenLine(standing, scanDay(standing.at))}</p>
            {asking ? (
              <div className="wf-bar notice-bar" role="alertdialog" aria-label={SCAN.withdraw}>
                <p><b>{SCAN.withdrawQuestion}</b> {SCAN.withdrawDetail}</p>
                <button type="button" className="btn danger" data-withdraw-yes onClick={() => { setAsking(false); void attempt(window.workforce.scanWithdraw(), setError); }}>{SCAN.withdraw}</button>
                <button type="button" className="btn" onClick={() => setAsking(false)}>{SCAN.cancel}</button>
              </div>
            ) : <button type="button" className="btn" data-withdraw onClick={() => setAsking(true)}>{SCAN.withdraw}</button>}
          </>
        )}
      </section>
      {scans.length === 0 ? <p data-no-scans>{SCAN.noScans}</p> : (
        <ul className="scan-records">
          {scans.map((r) => {
            const [first, second, third] = recordLines(r, scanTime(r.at));
            return <li key={r.id} data-scan-record={r.status}><b>{first}</b><span>{second}</span><span>{third}</span></li>;
          })}
        </ul>
      )}
    </article>
  );
}
