// The AI assistant (spec section 38): a button in the top bar, and a panel at the right of the window with a chat
// with one of the company's own agents. The chat is kept on this computer, not in the team file.
import { Plus, Send, Sparkles, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { ASSISTANT_NAME, EMPTY_TITLE, NO_AGENT, STARTERS, assistantInput, emptyHint, isAssistantKey, keepTurns, readTurns, sendCheck, type ChatTurn } from "../../shared/workforce/assistant";
import { loopAgents } from "../../shared/workforce/goalLoop";
import { coordinator } from "../../shared/workforce/team";
import { Avatar } from "./Avatar";
import { Markdown } from "./Markdown";
import { useShell } from "./ui";

const KEY = { open: "assistant.open", agent: "assistant.agent", turns: "assistant.turns", run: "assistant.run" };
const mac = window.planner.platform === "darwin";
export const ASSISTANT_SHORTCUT = mac ? "⌘J" : "Ctrl+J";

/** Open or closed, remembered on this computer. Ctrl+J (⌘J on a Mac) opens and closes it from every page. */
export function useAssistantOpen(): [boolean, (next: boolean) => void] {
  const [open, setOpen] = useState(() => localStorage.getItem(KEY.open) === "1");
  const set = (next: boolean) => {
    localStorage.setItem(KEY.open, next ? "1" : "0");
    setOpen(next);
  };
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isAssistantKey(e, mac) || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      set(!latest.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return [open, set];
}

/** The button at the right of the top bar. The bar drags the window, so the button is taken out of that. */
export function AssistantButton({ open, onToggle }: { open: boolean; onToggle(): void }) {
  return (
    <button type="button" className="tb-btn" data-assistant-button aria-label={ASSISTANT_NAME} aria-pressed={open} aria-expanded={open} aria-controls="assistant" title={`${ASSISTANT_NAME} (${ASSISTANT_SHORTCUT})`} onClick={onToggle}>
      <Sparkles size={14} />AI assistant
    </button>
  );
}

/** The strip at the right edge of the window while the panel is closed: a press opens it, like the button in the top bar. */
export function AssistantStrip({ onOpen }: { onOpen(): void }) {
  return (
    <button type="button" className="as-strip" data-assistant-strip aria-label={`Open the ${ASSISTANT_NAME}`} aria-controls="assistant" title={`${ASSISTANT_NAME} (${ASSISTANT_SHORTCUT})`} onClick={onOpen}>
      <Sparkles size={15} /><span>AI assistant</span>
    </button>
  );
}

/**
 * The panel. It is always there, so that an answer is taken in while the panel is closed; closed, it draws nothing.
 */
export function AssistantPanel({ state, open, onClose }: { state: WorkforceState; open: boolean; onClose(): void }) {
  const { team } = state;
  const shell = useShell();
  const [picked, setPicked] = useState(() => localStorage.getItem(KEY.agent) ?? "");
  const [turns, setTurns] = useState<ChatTurn[]>(() => readTurns(localStorage.getItem(KEY.turns)));
  // A run that was going when the app closed has ended by now: without it in the history there is nothing to wait for.
  const [pending, setPending] = useState(() => {
    const id = localStorage.getItem(KEY.run) ?? "";
    return id && state.runs.some((r) => r.id === id) ? id : "";
  });
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  const agents = loopAgents(team, coordinator(team)?.id);
  const agent = agents.find((m) => m.id === picked) ?? agents[0] ?? null;
  const run = pending ? state.runs.find((r) => r.id === pending) : undefined;
  const keep = (next: ChatTurn[]) => {
    const kept = keepTurns(next);
    localStorage.setItem(KEY.turns, JSON.stringify(kept));
    setTurns(kept);
  };
  const wait = (id: string) => {
    if (id) localStorage.setItem(KEY.run, id); else localStorage.removeItem(KEY.run);
    setPending(id);
  };
  const newChat = () => {
    keep([]);
    wait("");
    setError("");
    box.current?.focus();
  };

  // The answer, or the error, of the run that was started for the newest message.
  const ended = run && run.status !== "running" ? run.id : "";
  useEffect(() => {
    if (!ended || !run) return;
    keep([...turns, run.status === "succeeded" ? { owner: false, text: run.output.trim() || "(No answer.)" } : { owner: false, text: run.error || "The run failed.", failed: true }]);
    wait("");
  }, [ended]);
  useEffect(() => { if (open) box.current?.focus(); }, [open]);
  // The newest turn is in view; an empty chat starts at its top.
  useEffect(() => { if (open && (turns.length > 0 || pending)) end.current?.scrollIntoView({ block: "end" }); }, [open, turns.length, pending]);

  const send = async () => {
    const check = sendCheck({ text, agent: !!agent, busy: !!pending || sending, consent: state.device.consent });
    if (check === "nothing" || !agent) return;
    setError("");
    setSending(true);
    try {
      // Nothing is sent before the AI data notice is accepted: this opens it first.
      if (check === "notice" && !(await shell.consent())) return;
      const said = text.trim();
      const started = await window.workforce.chat(agent.id, assistantInput(said, turns));
      if (!started.ok) return setError(started.error);
      keep([...turns, { owner: true, text: said }]);
      wait(started.value);
      setText("");
    } finally {
      setSending(false);
    }
  };

  if (!open) return null;
  const step = run?.steps.at(-1)?.title;
  return (
    <aside id="assistant" className="assistant" aria-label={ASSISTANT_NAME} data-assistant>
      <div className="as-head">
        {agent && <Avatar team={team} member={agent} size={24} />}
        {agents.length > 0 ? (
          <select className="field" aria-label="Agent that answers" value={agent?.id ?? ""} disabled={!!pending}
            onChange={(e) => {
              // Another agent starts a new chat too.
              localStorage.setItem(KEY.agent, e.target.value);
              setPicked(e.target.value);
              newChat();
            }}>
            {agents.map((m) => <option key={m.id} value={m.id}>{m.name}{m.role ? `, ${m.role}` : ""}</option>)}
          </select>
        ) : <b className="as-title">{ASSISTANT_NAME}</b>}
        <button type="button" className="btn slim" disabled={!!pending || turns.length === 0} onClick={newChat}><Plus size={12} />New chat</button>
        <button type="button" className="icon" aria-label="Close the AI assistant" title={`Close (${ASSISTANT_SHORTCUT})`} onClick={onClose}><X size={15} /></button>
      </div>

      {!agent ? <p className="empty as-none" data-assistant-none>{NO_AGENT}</p> : (
        <>
          <div className="as-scroll">
            {turns.length === 0 && !pending ? (
              <div className="as-empty" data-assistant-empty>
                <h2>{EMPTY_TITLE}</h2>
                <p>{emptyHint(agent.name)}</p>
                {STARTERS.map((g) => (
                  <section key={g.group} aria-label={g.group}>
                    <h3>{g.group}</h3>
                    {g.items.map((s) => <button key={s} type="button" className="as-starter" data-starter onClick={() => { setText(s); box.current?.focus(); }}>{s}</button>)}
                  </section>
                ))}
              </div>
            ) : (
              <ol className="as-turns" aria-label="The chat" aria-live="polite">
                {turns.map((t, i) => (
                  <li key={i} className={`as-turn ${t.owner ? "owner" : "agent"}`} data-turn={t.owner ? "owner" : t.failed ? "error" : "agent"}>
                    {t.owner ? t.text : t.failed ? <p className="run-error" role="alert">{t.text}</p> : <Markdown text={t.text} />}
                  </li>
                ))}
              </ol>
            )}
            {pending && (
              <div className="as-working" role="status" data-assistant-working>
                <span className="as-dot" aria-hidden="true" />
                <span className="clip" data-assistant-step>{step || `${agent.name} is thinking…`}</span>
                <button type="button" className="btn slim" onClick={() => void window.workforce.stopRun(pending).then((r) => { if (!r.ok) setError(r.error); })}><Square size={11} />Stop</button>
              </div>
            )}
            {error && <p className="run-error" role="alert">{error}</p>}
            <div ref={end} />
          </div>
          <form className="as-box" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <textarea ref={box} className="field" rows={3} aria-label={`Message to ${agent.name}`} placeholder={`Ask ${agent.name}. Enter sends, Shift+Enter makes a new line.`} value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                void send();
              }} />
            <button className="btn primary" aria-label="Send" title="Send (Enter)" disabled={!text.trim() || !!pending || sending}><Send size={14} /></button>
          </form>
        </>
      )}
    </aside>
  );
}
