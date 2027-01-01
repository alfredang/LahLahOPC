// The Prompt Library, under CEO (spec section 75): the CEO's prompt templates with {{blanks}}. A template is filled in
// and sent as a task, the way the task box on Tasks does, or put in a chat box. The rules are in shared/workforce/prompts.ts.
import { Copy, Library, Pencil, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { WorkforceState } from "../../shared/bridge";
import type { TeamOp } from "../../shared/workforce/ops";
import {
  PROMPTS, PROMPT_LIMITS, TEAM_PREFIX, addStarters, blanks, blanksLine, blanksTag, bringIn, broughtLine, builtinValues, cardLine, charsLine, countLine, deleteQuestion,
  fillPrompt, groupNames, groupedPrompts, isReady, jobPrompts, missingLine, receiver, receiverTag, receivers, startersLine, type Prompt,
} from "../../shared/workforce/prompts";
import { newId } from "../../shared/workforce/team";
import { iso, type Team } from "../../shared/workforce/types";
import { Modal, attempt, useShell } from "./ui";

const capital = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
const linesOf = (text: string) => Math.min(6, Math.max(1, text.split("\n").length));

/** The menu of Send To and Usually Sent To: the teams (Everyone first), then the agents that are switched on. */
function ReceiverOptions({ team }: { team: Team }) {
  const { teams, agents } = receivers(team);
  return (
    <>
      <optgroup label={PROMPTS.teams}>{teams.map((c) => <option key={c.id} value={TEAM_PREFIX + c.id}>{c.name}</option>)}</optgroup>
      {agents.length > 0 && <optgroup label={PROMPTS.agents}>{agents.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>}
    </>
  );
}

export function Prompts({ state }: { state: WorkforceState }) {
  const { team } = state;
  const prompts = team.prompts ?? [];
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  /** What the page says after More ▸ Add the Starter Templates Again or Bring In From Scheduled Jobs. */
  const [said, setSaid] = useState("");
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<Prompt | "new" | null>(null);
  const [using, setUsing] = useState<Prompt | null>(null);
  const [deleting, setDeleting] = useState<Prompt | null>(null);
  const [bringing, setBringing] = useState(false);
  const holder = useRef<HTMLSpanElement>(null);
  const edit = (op: TeamOp) => attempt(window.workforce.edit(op), setError);

  // A library that never had the starter templates gets them when the page is first opened.
  const asked = useRef(false);
  useEffect(() => {
    if (team.promptStarters === true || asked.current) return;
    asked.current = true;
    void edit({ type: "prompt.starters" });
  }, [team.promptStarters]);
  useEffect(() => {
    if (!more) return;
    const away = (e: PointerEvent) => { if (!holder.current?.contains(e.target as Node)) setMore(false); };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [more]);

  const full = prompts.length >= PROMPT_LIMITS.count;
  const groups = groupedPrompts(prompts, query);
  const startersAgain = async () => {
    setMore(false);
    const added = addStarters(team, true, iso()).added;
    if (await edit({ type: "prompt.starters", again: true })) setSaid(startersLine(added));
  };
  const bring = async () => {
    setBringing(false);
    const found = bringIn(prompts, jobPrompts(team, iso()));
    if (found.added === 0 || (await edit({ type: "prompt.bringIn" }))) setSaid(broughtLine(found.added, found.already, found.cut));
  };

  return (
    <div className="wf prompts" data-prompts>
      <div className="wf-bar">
        <p>{PROMPTS.intro}</p>
        <label className="search">
          <Search size={15} />
          <input aria-label={PROMPTS.search} placeholder={PROMPTS.search} value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" className="icon" aria-label="Clear search" onClick={() => setQuery("")}><X size={14} /></button>}
        </label>
        <span className="menu-holder" ref={holder} onKeyDown={(e) => { if (e.key === "Escape") setMore(false); }}>
          <button type="button" className="btn" data-prompts-more aria-haspopup="menu" aria-expanded={more} onClick={() => setMore(!more)}>{PROMPTS.more}</button>
          {more && (
            <span className="menu" role="menu" aria-label={PROMPTS.more}>
              <button type="button" role="menuitem" onClick={() => void startersAgain()}>{PROMPTS.startersAgain}</button>
              <button type="button" role="menuitem" onClick={() => { setMore(false); setBringing(true); }}>{PROMPTS.bringIn}</button>
            </span>
          )}
        </span>
        <button type="button" className="btn primary" data-prompts-add disabled={full} title={full ? PROMPTS.full : undefined} onClick={() => setEditing("new")}><Plus size={14} />{PROMPTS.add}</button>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
      {said && <p className="hint" role="status" data-prompts-said>{said}</p>}
      {prompts.length === 0 ? <p className="empty">{PROMPTS.empty}</p> : groups.length === 0 && <p className="empty">{PROMPTS.nothingFound}</p>}
      {groups.map((g) => (
        <section key={g.group} data-prompt-group={g.group}>
          <div className="group-head"><h2>{g.group}</h2><span className="tag">{g.prompts.length}</span></div>
          <ul className="gallery cards prompt-cards" aria-label={g.group}>
            {g.prompts.map((p) => {
              const to = receiverTag(team, p.to), title = p.title || "Template";
              return (
                <li key={p.id} data-prompt={title} data-prompt-id={p.id}>
                  <div className="prompt-title"><b>{title}</b><span className="tag" data-prompt-blanks>{blanksTag(blanks(p.text).length)}</span>{to && <span className="tag" data-prompt-to>{to}</span>}</div>
                  <p className="prompt-line">{cardLine(p)}</p>
                  <div className="buttons">
                    <button type="button" className="btn primary slim" aria-label={`${PROMPTS.use} ${title}`} onClick={() => setUsing(p)}>{PROMPTS.use}</button>
                    <button type="button" className="icon" aria-label={`${PROMPTS.edit} ${title}`} title={PROMPTS.edit} onClick={() => setEditing(p)}><Pencil size={14} /></button>
                    <button type="button" className="icon" aria-label={`${PROMPTS.duplicate} ${title}`} title={full ? PROMPTS.full : PROMPTS.duplicate} disabled={full} onClick={() => void edit({ type: "prompt.duplicate", id: p.id, newId: newId() })}><Copy size={14} /></button>
                    <button type="button" className="btn danger slim" aria-label={`${PROMPTS.delete} ${title}`} onClick={() => setDeleting(p)}>{PROMPTS.delete}</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {editing && <PromptEditor team={team} prompt={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {using && <UsePrompt team={team} prompt={using} onClose={() => setUsing(null)} />}
      {deleting && (
        <Modal title={deleteQuestion(deleting.title)} onClose={() => setDeleting(null)}>
          <p>{PROMPTS.deleteNote}</p>
          <footer>
            <button type="button" className="btn" onClick={() => setDeleting(null)}>{PROMPTS.cancel}</button>
            <button type="button" className="btn danger" data-prompt-delete onClick={() => { const id = deleting.id; setDeleting(null); void edit({ type: "prompt.delete", id }); }}>{PROMPTS.deleteButton}</button>
          </footer>
        </Modal>
      )}
      {bringing && (
        <Modal title={PROMPTS.bringInQuestion} onClose={() => setBringing(false)}>
          <p>{PROMPTS.bringInNote}</p>
          <footer>
            <button type="button" className="btn" onClick={() => setBringing(false)}>{PROMPTS.cancel}</button>
            <button type="button" className="btn primary" data-prompts-bring onClick={() => void bring()}>{PROMPTS.bringInButton}</button>
          </footer>
        </Modal>
      )}
    </div>
  );
}

/** The form New Template or Edit Template. */
function PromptEditor({ team, prompt, onClose }: { team: Team; prompt: Prompt | null; onClose(): void }) {
  const [title, setTitle] = useState(prompt?.title ?? "");
  const [group, setGroup] = useState(prompt?.group ?? "");
  // A `to` that names someone who is gone counts as empty on screen, and stays in the file until another is chosen.
  const [to, setTo] = useState(receiver(team, prompt?.to) ? prompt!.to! : "");
  const [about, setAbout] = useState(prompt?.about ?? "");
  const [text, setText] = useState(prompt?.text ?? "");
  const [error, setError] = useState("");
  const groups = groupNames(team.prompts ?? []);
  const save = async () => {
    if (!title.trim()) return setError(PROMPTS.noTitle);
    if (!text.trim()) return setError(PROMPTS.noText);
    if (!prompt && (team.prompts?.length ?? 0) >= PROMPT_LIMITS.count) return setError(PROMPTS.full);
    const kept = to || (prompt?.to && !receiver(team, prompt.to) ? prompt.to : "");
    if (await attempt(window.workforce.edit({ type: "prompt.save", prompt: { id: prompt?.id ?? newId(), title, text, about, group, to: kept } }), setError)) onClose();
  };
  return (
    <Modal title={prompt ? PROMPTS.editTitle : PROMPTS.newTitle} wide onClose={onClose}>
      <form data-prompt-editor onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <label>{PROMPTS.fieldTitle}<input className="field" autoFocus maxLength={PROMPT_LIMITS.title} placeholder={PROMPTS.hintTitle} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <div className="prompt-two">
          <label>{PROMPTS.fieldGroup}
            <span className="prompt-group">
              <input className="field" maxLength={PROMPT_LIMITS.group} placeholder={PROMPTS.hintGroup} value={group} onChange={(e) => setGroup(e.target.value)} />
              <select className="field" aria-label={PROMPTS.choose} value="" disabled={groups.length === 0} onChange={(e) => { if (e.target.value) setGroup(e.target.value); }}>
                <option value="">{PROMPTS.choose}</option>
                {groups.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </span>
          </label>
          <label>{PROMPTS.fieldTo}
            <select className="field" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">{PROMPTS.nobody}</option>
              <ReceiverOptions team={team} />
            </select>
          </label>
        </div>
        <label>{PROMPTS.fieldAbout}<input className="field" maxLength={PROMPT_LIMITS.about} placeholder={PROMPTS.hintAbout} value={about} onChange={(e) => setAbout(e.target.value)} /></label>
        <label>{PROMPTS.fieldText}<textarea className="field mono" rows={10} maxLength={PROMPT_LIMITS.text} value={text} onChange={(e) => setText(e.target.value)} /></label>
        <p className="hint" data-prompt-blanks-line>{blanksLine(text)}</p>
        <p className="hint">{PROMPTS.blanksHint}</p>
        {error && <p className="problem" role="alert">{error}</p>}
        <footer>
          <small className="prompt-chars">{charsLine(text)}</small>
          <button type="button" className="btn" onClick={onClose}>{PROMPTS.cancel}</button>
          <button className="btn primary">{PROMPTS.save}</button>
        </footer>
      </form>
    </Modal>
  );
}

/**
 * The form of Use: a field for each blank, who it goes to, and the finished prompt. From a chat box (`chat`) it has no
 * Send To: `{{agent}}` is who the chat is with, and the finished prompt is put in the box.
 */
export function UsePrompt({ team, prompt, chat, onClose }: { team: Team; prompt: Prompt; chat?: { to: string; onPut(text: string): void }; onClose(): void }) {
  const shell = useShell();
  const asked = blanks(prompt.text);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(asked.map((b) => [b.key, b.fallback])));
  const [to, setTo] = useState(chat ? chat.to : receiver(team, prompt.to) ? prompt.to! : "");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const filled = fillPrompt(prompt.text, values, builtinValues(team, to));
  /** False, with the form saying why, while a blank is missing. */
  const ready = () => {
    if (filled.missing.length) { setError(missingLine(filled.missing)); return false; }
    return isReady(filled);
  };
  const copy = async () => {
    if (!ready()) return;
    setError("");
    await navigator.clipboard.writeText(filled.text).then(() => setCopied(true), () => setError("Could not copy."));
  };
  const send = async () => {
    if (busy || !ready()) return;
    const who = receiver(team, to);
    if (!who) return setError(PROMPTS.chooseWho);
    setBusy(true);
    try {
      // Nothing is sent before the AI data notice is accepted.
      if (!(await shell.consent())) return setError("Nothing was sent. Agents wait until you agree.");
      const run = await attempt(window.workforce.giveTask({ ...(who.kind === "agent" ? { to: who.member.id } : { teamId: who.crew.id }), text: filled.text }), setError);
      if (run === undefined) return;
      onClose();
      // A run opens Tasks ▸ Live team; a task that became a card opens Tasks ▸ Board.
      if (typeof run === "string") shell.go("tasks", "live", run);
      else shell.go("tasks", "board");
    } finally {
      setBusy(false);
    }
  };
  const put = () => {
    if (!ready()) return;
    chat!.onPut(filled.text);
    onClose();
  };
  const keys = (e: KeyboardEvent) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (chat) put(); else void send(); } };
  return (
    <Modal title={prompt.title || "Template"} wide onClose={onClose}>
      <form className="prompt-use" data-prompt-use onKeyDown={keys} onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (chat) put(); else void send(); }}>
        <p className="hint prompt-line">{cardLine(prompt)}</p>
        <div className="prompt-sides">
          <div className="prompt-fields">
            {asked.length === 0 && <p className="hint">{PROMPTS.noBlanks}</p>}
            {asked.map((b, i) => (
              <label key={b.key}>{capital(b.name)}
                <textarea className="field" data-blank={b.key} autoFocus={i === 0} rows={linesOf(values[b.key] ?? "")} placeholder={b.fallback ? b.fallback : PROMPTS.needed} value={values[b.key] ?? ""}
                  onChange={(e) => { setCopied(false); setError(""); setValues({ ...values, [b.key]: e.target.value }); }} />
              </label>
            ))}
            {!chat && (
              <label>{PROMPTS.sendTo}
                <select className="field" data-prompt-send-to value={to} onChange={(e) => { setError(""); setCopied(false); setTo(e.target.value); }}>
                  <option value="">{PROMPTS.chooseReceiver}</option>
                  <ReceiverOptions team={team} />
                </select>
              </label>
            )}
          </div>
          <div className="prompt-finished">
            <b>{PROMPTS.finished}</b>
            <pre data-prompt-preview tabIndex={0}>{filled.text}</pre>
          </div>
        </div>
        {error && <p className="problem" role="alert">{error}</p>}
        <footer>
          <button type="button" className="btn" onClick={onClose}>{PROMPTS.cancel}</button>
          {chat ? <button className="btn primary" data-prompt-put>{PROMPTS.put}</button> : (
            <>
              <button type="button" className="btn" data-prompt-copy onClick={() => void copy()}>{copied ? PROMPTS.copied : PROMPTS.copy}</button>
              <button className="btn primary" data-prompt-send title="Send (Ctrl or ⌘ and Enter)" disabled={busy}>{PROMPTS.send}</button>
            </>
          )}
        </footer>
      </form>
    </Modal>
  );
}

/** The button of a chat box: a menu of the templates in their groups; picking one opens the form of Use for this chat. */
export function ChatPrompts({ team, to, disabled, onPut }: { team: Team; /** Who the chat is with. */ to: string; disabled: boolean; onPut(text: string): void }) {
  const [open, setOpen] = useState(false);
  const [using, setUsing] = useState<Prompt | null>(null);
  const holder = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    holder.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: PointerEvent) => { if (!holder.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);
  const keys = (e: KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); button.current?.focus(); }
    if (e.key === "Tab") setOpen(false);
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = [...(holder.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    rows[(rows.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length]?.focus();
  };
  const groups = groupedPrompts(team.prompts ?? []);
  return (
    <span className="menu-holder as-prompts" ref={holder} onKeyDown={keys}>
      <button ref={button} type="button" className="icon" data-assistant-prompts aria-label={PROMPTS.chatHelp} title={PROMPTS.chatHelp} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}><Library size={16} /></button>
      {open && (
        <span className="menu prompt-menu" role="menu" aria-label={PROMPTS.page}>
          {groups.length === 0 && <small>{PROMPTS.chatEmpty}</small>}
          {groups.map((g) => (
            <span key={g.group} role="group" aria-label={g.group}>
              <small aria-hidden="true">{g.group.toUpperCase()}</small>
              {g.prompts.map((p) => <button key={p.id} type="button" role="menuitem" data-chat-prompt={p.title} onClick={() => { setOpen(false); setUsing(p); }}>{p.title || "Template"}</button>)}
            </span>
          ))}
        </span>
      )}
      {/* Outside the chat box's own form: a form may not stand in a form. */}
      {using && createPortal(<UsePrompt team={team} prompt={using} chat={{ to, onPut }} onClose={() => setUsing(null)} />, document.body)}
    </span>
  );
}
