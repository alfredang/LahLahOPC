// The AI assistant (spec section 38): a button in the top bar, and a panel at the right of the window with a chat
// with one of the company's own agents. The chat is kept on this computer, not in the team file.
import { Mic, Plus, Sparkles, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { ASSISTANT_NAME, EMPTY_TITLE, NO_AGENT, SPEAK_WINDOWS, STARTERS, VOICE_PAGE, assistantInput, chatModels, chatTargets, emptyHint, isAssistantKey, keepTurns, pickModel, readTarget, readTurns, sendCheck, teamBoxHint, teamEmptyHint, teamLabel, teamTarget, voiceText, type ChatTurn, type VoiceState } from "../../shared/workforce/assistant";
import { Avatar } from "./Avatar";
import { Markdown } from "./Markdown";
import { useShell } from "./ui";

const KEY = { open: "assistant.open", agent: "assistant.agent", turns: "assistant.turns", run: "assistant.run" };
const mac = window.planner.platform === "darwin";
export const ASSISTANT_SHORTCUT = mac ? "⌘J" : "Ctrl+J";

/** Opens the panel with one agent (its id) or one team (`team:<id>`) as the one who answers (spec section 44). */
const WITH = "assistant:with";
export const chatWith = (target: string) => { window.dispatchEvent(new CustomEvent<string>(WITH, { detail: target })); };
export const chatWithTeam = (crewId: string) => chatWith(teamTarget(crewId));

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
    const onWith = () => set(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(WITH, onWith);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(WITH, onWith); };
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

  // On a Mac the microphone starts and stops LahLah Voice; on Windows it shows the keys to hold (spec section 44).
  const [speaking, setSpeaking] = useState(false);
  const [voice, setVoice] = useState<VoiceState>("idle");
  useEffect(() => window.planner.voice.onChange(setVoice), []);
  const speak = () => {
    box.current?.focus();
    if (!mac) return setSpeaking(!speaking);
    void window.planner.voice.toggle().then(setVoice, () => setVoice("noAnswer"));
  };
  const said = mac ? voiceText(voice) : speaking ? SPEAK_WINDOWS : "";
  const micOn = mac ? voice === "listening" || voice === "working" : speaking;
  const { agents, crews } = chatTargets(team);
  const target = readTarget(team, picked);
  const agent = target?.member ?? null, crew = target?.kind === "team" ? target.crew : null;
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

  // Another agent or team starts a new chat too.
  const pick = (id: string) => {
    localStorage.setItem(KEY.agent, id);
    setPicked(id);
    newChat();
  };
  // Chat on a card or a team: the panel turns to it, unless an answer is still being made.
  const now = useRef({ busy: !!pending, id: target?.id ?? "", pick });
  now.current = { busy: !!pending, id: target?.id ?? "", pick };
  useEffect(() => {
    const onWith = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (!now.current.busy && id !== now.current.id) now.current.pick(id);
      setTimeout(() => box.current?.focus());
    };
    window.addEventListener(WITH, onWith);
    return () => window.removeEventListener(WITH, onWith);
  }, []);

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
    if (check === "nothing" || !target) return;
    setError("");
    setSending(true);
    try {
      // Nothing is sent before the AI data notice is accepted: this opens it first.
      if (check === "notice" && !(await shell.consent())) return;
      const said = text.trim();
      const started = await window.workforce.chat(target.id, assistantInput(said, turns));
      if (!started.ok) return setError(started.error);
      keep([...turns, { owner: true, text: said }]);
      wait(started.value);
      setText("");
    } finally {
      setSending(false);
    }
  };

  // A pick is saved on the agent, as on its profile.
  const pickAgentModel = async (model: string) => {
    const changed = agent && pickModel(agent, model);
    if (!changed) return;
    setError("");
    const saved = await window.workforce.edit({ type: "member.save", member: changed });
    if (!saved.ok) setError(saved.error);
  };

  if (!open) return null;
  const step = run?.steps.at(-1)?.title;
  return (
    <aside id="assistant" className="assistant" aria-label={ASSISTANT_NAME} data-assistant>
      <div className="as-head">
        {agent && <Avatar team={team} member={agent} size={24} />}
        {agents.length > 0 ? (
          <select className="field" aria-label="Agent that answers" value={target?.id ?? ""} disabled={!!pending} onChange={(e) => pick(e.target.value)}>
            {agents.map((m) => <option key={m.id} value={m.id}>{m.name}{m.role ? `, ${m.role}` : ""}</option>)}
            {crews.length > 0 && <optgroup label="Teams">{crews.map((c) => <option key={c.id} value={teamTarget(c.id)}>{teamLabel(c)}</option>)}</optgroup>}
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
                <p data-assistant-hint>{crew ? teamEmptyHint(crew) : emptyHint(agent.name)}</p>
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
            <textarea ref={box} rows={2} aria-label={crew ? `Message to the ${crew.name} team` : `Message to ${agent.name}`} placeholder={`${crew ? teamBoxHint(crew) : `Ask ${agent.name}.`} Enter sends, Shift+Enter makes a new line.`} value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                void send();
              }} />
            <select className="as-model" aria-label="Model" title={`The model ${agent.name} uses, here and in its other work`} value={agent.model.model} disabled={!!pending} onChange={(e) => void pickAgentModel(e.target.value)}>
              {chatModels(agent).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
            <button type="button" className="icon as-mic" data-assistant-mic data-voice={voice} aria-label="Speak" aria-pressed={micOn} title={micOn ? "Stop and type what you said" : "Speak into the box"} disabled={voice === "starting"} onMouseDown={(e) => e.preventDefault()} onClick={speak}><Mic size={16} /></button>
            <button className="as-send" title="Send (Enter)" disabled={!text.trim() || !!pending || sending}>Send</button>
          </form>
          {said && (
            <p className="hint as-speak" role="status" data-assistant-speak>
              {said} {(!mac || voice === "missing" || voice === "noAnswer") && <button type="button" className="link" onClick={() => void window.planner.openLink(VOICE_PAGE)}>Get LahLah Voice</button>}
            </p>
          )}
        </>
      )}
    </aside>
  );
}
