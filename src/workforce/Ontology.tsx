// Company Ontology, under Company (spec section 26): the company described in pages. It is what a new agent reads first:
// each one knows which pages there are and opens the ones its task touches. Only the CEO writes it.
import { BookOpen, FileDown, FileUp, Pencil, Plus, UserRound } from "lucide-react";
import { useRef, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { ONTOLOGY_MAX, ONTOLOGY_TEXT_MAX, ONTOLOGY_TITLE_MAX, pageSummary, startersLeft, titleOfFile } from "../../shared/workforce/ontology";
import type { TeamOp } from "../../shared/workforce/ops";
import { ceoOf, newId } from "../../shared/workforce/team";
import type { OntologyPage } from "../../shared/workforce/types";
import { ConfirmButton } from "./ConfirmButton";
import { Markdown } from "./Markdown";
import { Memory } from "./Memory";
import { attempt, clock } from "./ui";

interface Incoming { title: string; text: string }

export function Ontology({ state }: { state: WorkforceState }) {
  const pages = state.team.ontology ?? [];
  const [openId, setOpenId] = useState("");
  /** "About the CEO", the first row: the CEO's memory, which is not a page of the ontology. */
  const [aboutCeo, setAboutCeo] = useState(false);
  const ceo = ceoOf(state.team);
  const [draft, setDraft] = useState<{ id: string; title: string; text: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [clash, setClash] = useState<Incoming[]>([]);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const files = useRef<HTMLInputElement>(null);
  const edit = (op: TeamOp) => attempt(window.workforce.edit(op), setError);
  const open = pages.find((p) => p.id === openId) ?? pages[0];
  const say = (text: string) => { setNote(text); setTimeout(() => setNote(""), 4000); };

  const addPage = async (title: string, text: string, write: boolean) => {
    setAdding(false);
    const id = newId();
    if (!title) { setAboutCeo(false); setDraft({ id, title: "", text: "" }); return; }
    if (await edit({ type: "ontology.save", page: { id, title, text } })) { setOpenId(id); setAboutCeo(false); if (write) setDraft({ id, title, text }); }
  };
  const save = async () => {
    if (draft && (await edit({ type: "ontology.save", page: draft }))) { setOpenId(draft.id); setAboutCeo(false); setDraft(null); }
  };
  const bringIn = async (list: FileList | null) => {
    setError("");
    const read: Incoming[] = [];
    for (const f of Array.from(list ?? [])) {
      if (f.size > ONTOLOGY_TEXT_MAX * 4) { setError(`${f.name} is too large for a page.`); continue; }
      const title = titleOfFile(f.name);
      if (title) read.push({ title, text: await f.text() });
    }
    if (files.current) files.current.value = "";
    const there = (t: string) => pages.some((p) => p.title.toLowerCase() === t.toLowerCase());
    let added = 0;
    for (const f of read.filter((f) => !there(f.title))) if (await edit({ type: "ontology.save", page: { id: newId(), ...f } })) added++;
    setClash(read.filter((f) => there(f.title)));
    if (added) say(`${added} ${added === 1 ? "page" : "pages"} brought in.`);
  };
  const replace = async () => {
    for (const f of clash) {
      const old = pages.find((p) => p.title.toLowerCase() === f.title.toLowerCase());
      if (old) await edit({ type: "ontology.save", page: { id: old.id, title: old.title, text: f.text } });
    }
    say(`${clash.length} ${clash.length === 1 ? "page" : "pages"} replaced.`);
    setClash([]);
  };
  const saveAll = async () => {
    const n = await attempt(window.workforce.saveOntology(), setError);
    if (typeof n === "number") say(`${n} ${n === 1 ? "page" : "pages"} saved as Markdown files.`);
  };
  const starters = startersLeft(pages);

  return (
    <div className="wf" data-ontology>
      <div className="wf-bar">
        <p>The company in pages: its customers, suppliers, processes and policies. It is what a new agent reads first. Every agent sees the list of pages and opens the ones its task touches. Only you change them.</p>
        <span className="menu-holder">
          <button type="button" className="btn primary" aria-expanded={adding} disabled={pages.length >= ONTOLOGY_MAX} onClick={() => setAdding(!adding)}><Plus size={14} />Add page</button>
          {adding && (
            <span className="menu" role="menu" aria-label="Add page">
              {starters.map((s) => <button key={s.title} type="button" role="menuitem" onClick={() => void addPage(s.title, s.text, true)}>{s.title}</button>)}
              <button type="button" role="menuitem" onClick={() => void addPage("", "", true)}>Empty page</button>
            </span>
          )}
        </span>
        <button type="button" className="btn" title="Each Markdown file becomes a page, named after the file" onClick={() => files.current?.click()}><FileUp size={13} />Bring in files…</button>
        <button type="button" className="btn" disabled={pages.length === 0} title="Every page as a Markdown file, in a folder you choose" onClick={() => void saveAll()}><FileDown size={13} />Save all as files…</button>
        <input ref={files} type="file" hidden multiple accept=".md,.markdown,.txt,text/markdown,text/plain" aria-label="Markdown files" onChange={(e) => void bringIn(e.target.files)} />
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {note && <p className="hint" role="status">{note}</p>}
      {clash.length > 0 && (
        <div className="wf-bar notice-bar" role="alertdialog" aria-label="Replace pages">
          <p>{clash.length === 1 ? `There is already a page “${clash[0].title}”. Replace it with the file?` : `These pages are already there: ${clash.map((c) => c.title).join(", ")}. Replace them with the files?`}</p>
          <button type="button" className="btn" onClick={() => void replace()}>Replace</button>
          <button type="button" className="btn" onClick={() => setClash([])}>Keep mine</button>
        </div>
      )}
      {(
        <div className="onto">
          <ul className="onto-list" aria-label="Pages">
            <li>
              <button type="button" data-about-ceo aria-current={!draft && aboutCeo ? "page" : undefined} onClick={() => { setAboutCeo(true); setDraft(null); }}>
                <b className="clip"><UserRound size={13} /> About the CEO</b><small className="clip">What your agents know about you</small>
              </button>
            </li>
            {pages.map((p) => (
              <li key={p.id}>
                <button type="button" data-page={p.title} aria-current={!draft && !aboutCeo && open?.id === p.id ? "page" : undefined} onClick={() => { setOpenId(p.id); setAboutCeo(false); setDraft(null); }}>
                  <b className="clip">{p.title}</b><small className="clip">{pageSummary(p.text) || "Nothing written yet"}</small>
                </button>
              </li>
            ))}
            <li className="onto-count">{pages.length} of {ONTOLOGY_MAX} pages</li>
          </ul>
          {draft ? (
            <form className="card onto-page" data-page-editor onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <label>Title<input className="field" aria-label="Page title" autoFocus={!draft.title} maxLength={ONTOLOGY_TITLE_MAX} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
              <label>Text, in Markdown<textarea className="field onto-text" aria-label="Page text" autoFocus={!!draft.title} rows={18} maxLength={ONTOLOGY_TEXT_MAX} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} /></label>
              <div className="buttons">
                <button className="btn primary" disabled={!draft.title.trim()}>Save page</button>
                <button type="button" className="btn" onClick={() => setDraft(null)}>Cancel</button>
                <small className="hint">{draft.text.length.toLocaleString()} of {ONTOLOGY_TEXT_MAX.toLocaleString()} characters</small>
              </div>
            </form>
          ) : aboutCeo ? (
            <article className="card onto-page" data-about-ceo-open>
              <header className="onto-head"><h2>About the CEO</h2></header>
              <p className="hint">What your agents know about you: what you told all of them, and what they noted about how you work. Every agent follows it in every task. It is kept as your memory in the team file, not as a page.</p>
              {ceo ? <Memory team={state.team} keeper={ceo.id} of="handbook" /> : <p className="hint">Put a person at the top of the org chart, and what you tell all agents is kept here.</p>}
            </article>
          ) : pages.length === 0 ? (
            <div className="empty onto-empty"><BookOpen size={28} /><p>No pages yet. Start with a page such as Customers or Policies: press “Add page”.</p></div>
          ) : open && <Page page={open} onEdit={() => setDraft({ id: open.id, title: open.title, text: open.text })} onDelete={() => void edit({ type: "ontology.delete", id: open.id })} />}
        </div>
      )}
    </div>
  );
}

function Page({ page, onEdit, onDelete }: { page: OntologyPage; onEdit(): void; onDelete(): void }) {
  return (
    <article className="card onto-page" data-page-open={page.title}>
      <header className="onto-head">
        <h2>{page.title}</h2>
        <small>Updated {clock(page.updatedAt)}</small>
        <button type="button" className="btn" onClick={onEdit}><Pencil size={13} />Edit</button>
        <ConfirmButton label="Delete page" onConfirm={onDelete} />
      </header>
      {page.text.trim() ? <Markdown text={page.text} /> : <p className="hint">Nothing written yet. Press Edit.</p>}
    </article>
  );
}
