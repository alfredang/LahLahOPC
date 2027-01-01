// What an agent keeps for itself (spec section 17): its standing instructions and notes, and the skills it learned.
// The same list on the CEO is the handbook, which holds for every agent; a project and a team keep one too (spec section 20).
import { Bookmark, BookmarkCheck, Lock, LockOpen, Pencil, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MEMORY_FILE_MAX, importSaid, memoryFile, planImport, readMemoryFile } from "../../shared/workforce/memoryFile";
import { AGENTS_FILE_LINE, deleteAllAsk } from "../../shared/workforce/agentsFile";
import type { TeamOp } from "../../shared/workforce/ops";
import { goesSoon, monthsFor } from "../../shared/workforce/memoryRules";
import { allLearnedSkills, memoryOf } from "../../shared/workforce/team";
import { INSTRUCTION_MAX, LEARNED_MAX, LEARNED_TEXT_MAX, MEMORY_MAX_NOTES, PARTS, partOf, type Keeper, type Member, type MemoryNote, type Part, type Skill, type Team } from "../../shared/workforce/types";
import { ConfirmButton } from "./ConfirmButton";
import { attempt } from "./ui";

/** Rows of a part before "Show all". */
const SHOWN = 6;
const day = (at: string | number) => { const d = new Date(at); return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); };

const PART: Record<Part, { tab: string; one: string; example: string }> = {
  instruction: { tab: "Instructions", one: "instruction", example: "Add an instruction, e.g. Keep reports to one page" },
  fact: { tab: "Facts", one: "fact", example: "Add a fact, e.g. The office is in Singapore" },
  preference: { tab: "Preferences", one: "preference", example: "Add a preference, e.g. I like short emails" },
  commitment: { tab: "Commitments", one: "commitment", example: "Add a commitment, e.g. Send the quote by Friday" },
};
/** A part as an operation takes it: an instruction is a kind, the rest are notes with a section. */
const asOp = (part: Part) => (part === "instruction" ? { kind: part } : { section: part });

/** Whose list it is: an agent's own, the handbook, a project's or a team's. */
export type MemoryOf = "agent" | "handbook" | "project" | "team";
const TOLD: Record<MemoryOf, string> = {
  agent: "What you told this agent to do from now on. It follows them in every task.",
  handbook: "What every agent follows in every task.",
  project: "What every agent follows in a task of this project.",
  team: "How this team works. Every agent follows them in a task of this team.",
};
const KNOWN: Record<Exclude<Part, "instruction">, string> = {
  fact: "What is true. Background, not instructions.",
  preference: "What you like. Background, not instructions.",
  commitment: "What was promised, and by when. Background, not instructions.",
};

/** One memory list, the same as in TIA LahLah OPC (spec section 56), read live from the team: an agent may save an entry while it is open. */
export function Memory({ team, keeper, of = "agent" }: { team: Team; keeper: Keeper; of?: MemoryOf }) {
  const handbook = of === "handbook";
  const [text, setText] = useState("");
  const [why, setWhy] = useState("");
  const [part, setPart] = useState<Part>("instruction");
  const [editing, setEditing] = useState<{ note: MemoryNote; text: string; why: string; part: Part } | null>(null);
  const [all, setAll] = useState(false);
  const [error, setError] = useState("");
  // An agent's own memory may have a time of its own; every other has the company's.
  const months = monthsFor(team, typeof keeper === "string" ? team.members.find((m) => m.id === keeper) : null);
  const edit = (op: TeamOp) => attempt(window.workforce.edit(op), setError);
  const memory = [...(memoryOf(team, keeper) ?? [])].reverse();
  const inPart = (p: Part) => memory.filter((n) => partOf(n) === p);
  const shown = inPart(part);
  const add = async () => {
    if (await edit({ type: "memory.add", id: keeper, text, why, ...asOp(part) })) { setText(""); setWhy(""); }
  };
  const save = async () => {
    if (editing && (await edit({ type: "memory.edit", id: keeper, note: editing.note, text: editing.text, why: editing.why, ...asOp(editing.part) }))) setEditing(null);
  };
  // The agent's own memory as a file (spec section 48): memory.md with the four parts.
  const [said, setSaid] = useState("");
  const fileBox = useRef<HTMLInputElement>(null);
  const name = typeof keeper === "string" ? team.members.find((m) => m.id === keeper)?.name ?? "" : "";
  const exportFile = async () => {
    setSaid("");
    const file = await attempt(window.workforce.exportMemory(name, memoryFile(name, memoryOf(team, keeper) ?? [])), setError);
    if (typeof file === "string") setSaid(`Saved ${file}`);
  };
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    if (file.size > MEMORY_FILE_MAX) return setSaid("That file is over 200 KB. A memory.md is a page or two of text.");
    try {
      const entries = readMemoryFile(await file.text());
      if (!entries.length) return setSaid("No entries were found. A memory.md has the headings Instructions, Facts, Preferences and Commitments, each with lines that start with \"- \".");
      const plan = planImport(memoryOf(team, keeper) ?? [], entries, INSTRUCTION_MAX);
      if (plan.add.length === 0 || (await edit({ type: "memory.import", id: keeper, entries: plan.add }))) setSaid(importSaid(plan));
    } catch {
      setSaid("That file could not be read.");
    }
  };
  // Delete all memory asks first (spec section 68).
  const [deleting, setDeleting] = useState(false);
  const ask = deleteAllAsk(name, memory.length, memory.filter((n) => n.keep).length);
  const deleteAll = async () => {
    setDeleting(false);
    if (typeof keeper === "string") await edit({ type: "memory.deleteAll", id: keeper });
  };
  const showFile = async () => {
    setSaid("");
    if (typeof keeper === "string") await attempt(window.workforce.showAgentsFile(keeper), setError);
  };
  const same = (a: MemoryNote, b: MemoryNote) => a.at === b.at && a.text === b.text;
  const ends = (n: MemoryNote) => {
    const end = goesSoon(n, months, Date.now());
    return end === null ? null : <span className="goes"> · Goes on {day(end)}</span>;
  };
  const row = (n: MemoryNote, i: number) => (editing && same(editing.note, n) ? (
    <li key={`${n.at}-${i}`} className="memory-edit">
      <input className="field" aria-label="Entry" maxLength={500} autoFocus value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} />
      <input className="field" aria-label="Why" maxLength={500} placeholder="Why (optional)" value={editing.why} onChange={(e) => setEditing({ ...editing, why: e.target.value })} />
      <span className="sub-row">
        <select className="field pick" aria-label="Part of the memory" value={editing.part} onChange={(e) => setEditing({ ...editing, part: e.target.value as Part })}>
          {PARTS.map((p) => <option key={p} value={p}>{PART[p].tab}</option>)}
        </select>
        <button type="button" className="btn primary" disabled={!editing.text.trim()} onClick={() => void save()}>Save entry</button>
        <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
      </span>
    </li>
  ) : (
    <li key={`${n.at}-${i}`}>
      <span>
        {n.text}
        {n.why && <small data-why>Why: {n.why}</small>}
        <small data-from>{[n.by ? `Saved by ${n.by}` : "You", day(n.at)].filter(Boolean).join(" · ")}{ends(n)}</small>
      </span>
      <button type="button" className={`btn slim keep${n.keep ? " on" : ""}`} aria-pressed={n.keep === true} title={n.keep ? "Kept: not deleted by age, and no agent can change it. Press to let it go by age again." : "Keep this entry for good"}
        onClick={() => void edit({ type: "memory.keep", id: keeper, note: n, keep: !n.keep })}>{n.keep ? <BookmarkCheck size={13} /> : <Bookmark size={13} />}{n.keep ? "Kept" : "Keep"}</button>
      <button type="button" className="icon" aria-label="Edit note" title="Edit" onClick={() => setEditing({ note: n, text: n.text, why: n.why ?? "", part: partOf(n) })}><Pencil size={15} /></button>
      <button type="button" className="icon" aria-label="Delete note" title={n.keep ? "Kept. Switch Keep off first." : "Delete"} disabled={n.keep} onClick={() => void edit({ type: "memory.drop", id: keeper, note: n })}><Trash2 size={15} /></button>
    </li>
  ));
  return (
    <>
      <div className="seg memory-parts" role="tablist" aria-label="Parts of the memory">
        {PARTS.map((p) => (
          <button key={p} type="button" role="tab" data-part={p} aria-selected={p === part} onClick={() => { setPart(p); setAll(false); }}>
            {PART[p].tab}{inPart(p).length > 0 && <span className="count">{inPart(p).length}</span>}
          </button>
        ))}
      </div>
      <section role="tabpanel" aria-label={PART[part].tab} data-panel={part}>
        <p>{part === "instruction"
          ? <>{TOLD[of]} They are never dropped to make room. <span data-room>{shown.length} of {INSTRUCTION_MAX}</span></>
          : <>{KNOWN[part]} With more than {MEMORY_MAX_NOTES} entries in all, the oldest that are not kept go.</>}</p>
        <div className="memory-add">
          <span className="secret">
            <input className="field" aria-label="New memory note" maxLength={500} placeholder={PART[part].example}
              value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
            <button type="button" className="btn" disabled={!text.trim()} onClick={() => void add()}>Add {PART[part].one}</button>
          </span>
          {text.trim() && <input className="field" aria-label="Why (optional)" maxLength={500} placeholder="Why (optional). The reason helps in cases the words do not cover." value={why} onChange={(e) => setWhy(e.target.value)} />}
        </div>
        {shown.length > 0 && <ul className="memory entries">{(all ? shown : shown.slice(0, SHOWN)).map(row)}</ul>}
        {shown.length > SHOWN && !all && <div className="buttons"><button type="button" className="btn" onClick={() => setAll(true)}>Show all {shown.length}</button></div>}
      </section>
      <div className="buttons">
        {of === "agent" && (
          <>
            <button type="button" className="btn" data-memory-import title="Add the entries of a memory.md. What is there already is left out." onClick={() => fileBox.current?.click()}>Import memory.md…</button>
            <button type="button" className="btn" data-memory-export title="Save this memory as a file to read, keep or give to another agent" disabled={memory.length === 0} onClick={() => void exportFile()}>Export memory.md…</button>
            <input ref={fileBox} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden data-memory-file onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ""; }} />
          </>
        )}
        {memory.some((n) => !n.keep) && <ConfirmButton label={`${handbook ? "Clear whole handbook" : "Clear all memory"}${memory.some((n) => n.keep) ? " but the kept" : ""}`} onConfirm={() => void edit({ type: "memory.drop", id: keeper, note: null })} />}
        {of === "agent" && <button type="button" className="btn danger" data-memory-delete-all disabled={memory.length === 0} onClick={() => setDeleting(true)}>Delete all memory</button>}
        {said && <span className="hint" role="status" data-memory-said>{said}</span>}
      </div>
      {of === "agent" && deleting && (
        <div className="wf-bar notice-bar" role="alertdialog" aria-label={ask.title} data-memory-delete-ask>
          <p><b>{ask.title}</b> {ask.text}</p>
          <button type="button" className="btn danger" onClick={() => void deleteAll()}>Delete</button>
          <button type="button" className="btn" onClick={() => setDeleting(false)}>Cancel</button>
        </div>
      )}
      {of === "agent" && (
        <div className="buttons" data-agents-file>
          <span className="hint">{AGENTS_FILE_LINE}</span>
          <button type="button" className="btn" onClick={() => void showFile()}>Show AGENTS.md</button>
        </div>
      )}
      {error && <p className="run-error" role="alert">{error}</p>}
    </>
  );
}

function LearnedSkill({ skill }: { skill: Skill }) {
  const [draft, setDraft] = useState(skill);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  // The agent may improve the skill while it is open here: show the stored text again.
  useEffect(() => setDraft(skill), [skill.updatedAt]);
  const changed = draft.description !== skill.description || draft.instructions !== skill.instructions;
  const save = async (next: Skill, said: string) => {
    if (await attempt(window.workforce.edit({ type: "skill.save", skill: next }), setError)) setNote(said);
  };
  // The lock is saved at once, with the text as it is stored: an agent may have improved it meanwhile.
  const lock = (locked: boolean) => { const { locked: _old, ...rest } = skill; void save({ ...rest, ...(locked ? { locked } : {}) }, locked ? "Locked. Agents can read it and not change it." : "Unlocked."); };
  return (
    <details className="sub" data-learned={skill.name}>
      <summary><b className="clip">{skill.name}</b>{skill.locked && <span className="tag">Locked</span>} <small>{skill.description || "No description"}</small></summary>
      <label>When to use it<input className="field" maxLength={200} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
      <label>Steps<textarea className="field" rows={6} maxLength={LEARNED_TEXT_MAX} value={draft.instructions} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} /></label>
      <div className="buttons">
        <button type="button" className="btn" disabled={!changed} onClick={() => void save({ ...skill, description: draft.description, instructions: draft.instructions }, "Saved.")}>Save skill</button>
        <button type="button" className="btn" aria-pressed={skill.locked === true} title="A locked skill can be read by agents and not changed by them" onClick={() => lock(!skill.locked)}>
          {skill.locked ? <LockOpen size={13} /> : <Lock size={13} />}{skill.locked ? "Unlock" : "Lock"}
        </button>
        <ConfirmButton label="Delete skill" onConfirm={() => void attempt(window.workforce.edit({ type: "skill.delete", id: skill.id }), setError)} />
        <span className="hint" role="status">{note}</span>
      </div>
      {error && <p className="run-error" role="alert">{error}</p>}
    </details>
  );
}

/** The skills an agent wrote from its own work. They are not company skills: only this agent has them. */
export function LearnedSkills({ team, member }: { team: Team; member: Member }) {
  const live = team.members.find((m) => m.id === member.id);
  const skills = live ? allLearnedSkills(team, live) : [];
  return (
    <section data-learned-skills>
      <h3>Skills it learned <span className="tag">{skills.length} of {LEARNED_MAX}</span></h3>
      <p>Ways of working this agent wrote down from its own tasks. It sees their names and opens one when a task needs it. Lock one to keep it as it is.</p>
      {skills.map((s) => <LearnedSkill key={s.id} skill={s} />)}
      {skills.length === 0 && <p className="hint">None yet. It saves one when a way of working proved itself.</p>}
    </section>
  );
}
