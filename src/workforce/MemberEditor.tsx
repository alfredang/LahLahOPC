// The member editor: identity, instructions, model, tools, skills, schedules, webhooks and contact.
import { Trash2 } from "lucide-react";
import { useState } from "react";
import type { WorkforceState } from "../../shared/bridge";
import { PROVIDERS, providerInfo } from "../../shared/workforce/providers";
import { nextRun, scheduleProblem } from "../../shared/workforce/schedule";
import { memberProblem, newSchedule, newWebhook } from "../../shared/workforce/team";
import { CLAUDE_MODELS, EFFORTS, type BuiltinTool, type Member, type ProviderId, type Schedule, type Webhook } from "../../shared/workforce/types";
import { Modal, SecretInput, Seg, Toggle, attempt, isCoordinator, randomSecret } from "./ui";

const DAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]];
const EVENTS: [string, string][] = [["run.succeeded", "A run succeeds"], ["run.failed", "A run fails"]];
const toggled = <T,>(list: T[], item: T, on: boolean) => (on ? [...list.filter((x) => x !== item), item] : list.filter((x) => x !== item));

export function MemberEditor({ member, isNew, state, onClose }: { member: Member; isNew: boolean; state: WorkforceState; onClose(): void }) {
  const { team, device } = state;
  const [draft, setDraft] = useState(member);
  const [lead, setLead] = useState(isCoordinator(team, member) && team.coordinatorId === member.id);
  const [models, setModels] = useState<string[]>([]);
  const [modelNote, setModelNote] = useState("");
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [dropped, setDropped] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Member>) => setDraft((d) => ({ ...d, ...patch }));
  const agent = draft.kind === "agent";
  const claude = draft.model.provider === "anthropic";
  const others = team.members.filter((m) => m.id !== draft.id);
  const setSchedule = (id: string, patch: Partial<Schedule>) => set({ schedules: draft.schedules.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  const setWebhook = (id: string, patch: Partial<Webhook>) => set({ webhooks: draft.webhooks.map((w) => (w.id === id ? { ...w, ...patch } : w)) });
  const hasSecret = (id: string) => state.secrets.includes(`webhook:${id}`) && !dropped.includes(id);

  const loadModels = async () => {
    setModelNote("Loading…");
    const list = await attempt(window.workforce.loadModels(draft.model.provider), setModelNote);
    if (list) {
      setModels(list);
      setModelNote(`${list.length} models loaded. Pick one from the list or type an id.`);
    }
  };

  const save = async () => {
    const problem = memberProblem(draft);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      if (!(await attempt(window.workforce.edit({ type: "member.save", member: draft }), setError))) return;
      const wasLead = team.coordinatorId === draft.id;
      if (agent && lead !== wasLead && !(await attempt(window.workforce.edit({ type: "settings", patch: { coordinatorId: lead ? draft.id : null } }), setError))) return;
      // Secrets go in after the member, so each one belongs to a webhook that exists.
      for (const w of draft.webhooks) {
        const value = secrets[w.id]?.trim();
        if (value) {
          if (!(await attempt(window.workforce.setSecret(`webhook:${w.id}`, value), setError))) return;
        } else if (dropped.includes(w.id)) await attempt(window.workforce.setSecret(`webhook:${w.id}`, ""), setError);
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={isNew ? (agent ? "New agent" : "New human") : `Edit ${member.name}`} wide onClose={onClose}>
      <form className="editor" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <fieldset>
          <legend>Identity</legend>
          <div className="pair">
            <label>Name<input className="field" autoFocus maxLength={80} value={draft.name} onChange={(e) => set({ name: e.target.value })} /></label>
            <label>Role<input className="field" maxLength={120} placeholder="e.g. Researcher" value={draft.role} onChange={(e) => set({ role: e.target.value })} /></label>
          </div>
          <div className="pair">
            <label>Kind<Seg label="Kind" value={draft.kind} options={[["agent", "AI agent"], ["human", "Human"]]} onPick={(kind) => set({ kind })} /></label>
            <label>Reports to
              <select className="field" value={draft.managerId ?? ""} onChange={(e) => set({ managerId: e.target.value || null })}>
                <option value="">No one (top of the chart)</option>
                {others.map((m) => <option key={m.id} value={m.id}>{m.name}{m.role ? `, ${m.role}` : ""}</option>)}
              </select>
            </label>
          </div>
          <Toggle label="Enabled" hint="A member that is off takes no tasks and runs no schedules." checked={draft.enabled} onChange={(enabled) => set({ enabled })} />
          {agent && <Toggle label="Coordinator" hint="Takes tasks in Hub & Spoke and triages the Kanban board." checked={lead} onChange={setLead} />}
        </fieldset>

        {agent && (
          <>
            <fieldset>
              <legend>Instructions</legend>
              <label>System prompt<textarea className="field" rows={5} maxLength={20000} placeholder="What this agent does and how it should work." value={draft.systemPrompt} onChange={(e) => set({ systemPrompt: e.target.value })} /></label>
            </fieldset>

            <fieldset>
              <legend>Model</legend>
              <div className="pair">
                <label>Provider
                  <select className="field" value={draft.model.provider} onChange={(e) => {
                    const provider = e.target.value as ProviderId;
                    setModels([]);
                    setModelNote("");
                    set({ model: { provider, model: provider === "anthropic" ? CLAUDE_MODELS[0] : "", effort: "" } });
                  }}>
                    {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    {!providerInfo(draft.model.provider) && <option value={draft.model.provider}>{draft.model.provider} (not supported here)</option>}
                  </select>
                </label>
                <label>Model
                  <span className="secret">
                    <input className="field" list="model-ids" spellCheck={false} maxLength={200} placeholder={claude ? CLAUDE_MODELS[0] : "Type a model id or load the list"}
                      value={draft.model.model} onChange={(e) => set({ model: { ...draft.model, model: e.target.value.trim() } })} />
                    <button type="button" className="btn" onClick={() => void loadModels()}>Load models</button>
                  </span>
                  <datalist id="model-ids">
                    {[...new Set([...(claude ? CLAUDE_MODELS : []), ...models])].map((id) => <option key={id} value={id} />)}
                  </datalist>
                </label>
              </div>
              {modelNote && <p role="status">{modelNote}</p>}
              {claude && (
                <label>Effort
                  <select className="field narrow" value={draft.model.effort} onChange={(e) => set({ model: { ...draft.model, effort: e.target.value } })}>
                    {EFFORTS.map((x) => <option key={x} value={x}>{x || "Default (not sent)"}</option>)}
                  </select>
                </label>
              )}
            </fieldset>

            <fieldset>
              <legend>Tools</legend>
              {([["planner", "Planner", "Read the planner and add to-dos and appointments."], ["board", "Board", "Read, add and update Kanban cards."]] as [BuiltinTool, string, string][]).map(([id, label, hint]) => (
                <Toggle key={id} label={label} hint={hint} checked={draft.builtinTools.includes(id)} onChange={(on) => set({ builtinTools: toggled(draft.builtinTools, id, on) })} />
              ))}
              {team.connectors.map((c) => (
                <Toggle key={c.id} label={c.name} hint={c.enabled ? c.url : "This connector is switched off."} checked={draft.connectorIds.includes(c.id)}
                  onChange={(on) => set({ connectorIds: toggled(draft.connectorIds, c.id, on) })} />
              ))}
              {team.connectors.length === 0 && <p>Add MCP servers on the Connectors screen to give this agent more tools.</p>}
            </fieldset>

            <fieldset>
              <legend>Skills</legend>
              {team.skills.map((s) => (
                <Toggle key={s.id} label={s.name} hint={s.description} checked={draft.skillIds.includes(s.id)} onChange={(on) => set({ skillIds: toggled(draft.skillIds, s.id, on) })} />
              ))}
              {team.skills.length === 0 && <p>Skills are reusable instructions. Add them on the Skills screen.</p>}
            </fieldset>

            <fieldset>
              <legend>Schedules</legend>
              {draft.schedules.map((s) => {
                const problem = scheduleProblem(s);
                const next = problem ? null : nextRun(s, new Date());
                return (
                  <div key={s.id} className="sub" data-schedule>
                    <div className="sub-head">
                      <input className="field" aria-label="Schedule name" placeholder="Name, e.g. Morning brief" maxLength={80} value={s.name} onChange={(e) => setSchedule(s.id, { name: e.target.value })} />
                      <Toggle label="On" checked={s.enabled} onChange={(enabled) => setSchedule(s.id, { enabled })} />
                      <button type="button" className="icon" aria-label="Remove schedule" title="Remove" onClick={() => set({ schedules: draft.schedules.filter((x) => x.id !== s.id) })}><Trash2 size={15} /></button>
                    </div>
                    <label>What the agent should do<textarea className="field" rows={2} maxLength={8000} value={s.prompt} onChange={(e) => setSchedule(s.id, { prompt: e.target.value })} /></label>
                    <div className="sub-row">
                      <Seg label="Repeats" value={s.kind} options={[["interval", "Every…"], ["daily", "Daily"], ["weekly", "Weekly"], ["cron", "Cron"]]} onPick={(kind) => setSchedule(s.id, { kind })} />
                      {s.kind === "interval" && <label className="inline">minutes<input className="field narrow" type="number" min={5} max={10080} value={s.everyMinutes} onChange={(e) => setSchedule(s.id, { everyMinutes: Number(e.target.value) })} /></label>}
                      {(s.kind === "daily" || s.kind === "weekly") && <label className="inline">at<input className="field narrow" type="time" value={s.time} onChange={(e) => setSchedule(s.id, { time: e.target.value })} /></label>}
                      {s.kind === "cron" && <input className="field" aria-label="Cron line" spellCheck={false} placeholder="m h dom mon dow, e.g. 0 7 * * 1-5" value={s.cron} onChange={(e) => setSchedule(s.id, { cron: e.target.value })} />}
                    </div>
                    {s.kind === "weekly" && (
                      <div className="days" role="group" aria-label="Weekdays">
                        {DAYS.map(([n, name]) => (
                          <button key={n} type="button" aria-pressed={s.weekdays.includes(n)} onClick={() => setSchedule(s.id, { weekdays: toggled(s.weekdays, n, !s.weekdays.includes(n)).sort() })}>{name}</button>
                        ))}
                      </div>
                    )}
                    <p role="status">{problem ? `Not ready: ${problem}` : next ? `Next run ${next.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}, while LahLah OPC is running.` : "This schedule never runs."}</p>
                  </div>
                );
              })}
              <button type="button" className="btn" onClick={() => set({ schedules: [...draft.schedules, newSchedule()] })}>Add schedule</button>
            </fieldset>

            <fieldset>
              <legend>Webhooks</legend>
              {draft.webhooks.map((w) => (
                <div key={w.id} className="sub" data-webhook={w.direction}>
                  <div className="sub-head">
                    <span className="tag">{w.direction === "out" ? "Outgoing" : "Incoming"}</span>
                    <input className="field" aria-label="Webhook name" placeholder={w.direction === "out" ? "Name, e.g. Tell Slack" : "Name, e.g. From my form"} maxLength={80} value={w.name} onChange={(e) => setWebhook(w.id, { name: e.target.value })} />
                    <Toggle label="On" checked={w.enabled} onChange={(enabled) => setWebhook(w.id, { enabled })} />
                    <button type="button" className="icon" aria-label="Remove webhook" title="Remove" onClick={() => set({ webhooks: draft.webhooks.filter((x) => x.id !== w.id) })}><Trash2 size={15} /></button>
                  </div>
                  {w.direction === "out" ? (
                    <>
                      <label>Send to<input className="field" type="url" spellCheck={false} placeholder="https://…" value={w.url} onChange={(e) => setWebhook(w.id, { url: e.target.value.trim() })} /></label>
                      <div className="days" role="group" aria-label="Events">
                        {EVENTS.map(([id, name]) => <button key={id} type="button" aria-pressed={w.events.includes(id)} onClick={() => setWebhook(w.id, { events: toggled(w.events, id, !w.events.includes(id)) })}>{name}</button>)}
                      </div>
                    </>
                  ) : (
                    <>
                      <label>Instructions put before the incoming text<textarea className="field" rows={2} maxLength={8000} value={w.prompt} onChange={(e) => setWebhook(w.id, { prompt: e.target.value })} /></label>
                      <label>Address (this PC only)
                        <span className="secret">
                          <input className="field" readOnly aria-label="Incoming webhook address" value={`http://127.0.0.1:${device.incoming.port}/hooks/${w.id}`} onFocus={(e) => e.target.select()} />
                          <button type="button" className="btn" onClick={() => void navigator.clipboard.writeText(`http://127.0.0.1:${device.incoming.port}/hooks/${w.id}`)}>Copy</button>
                        </span>
                        <small>POST to it with the header “Authorization: Bearer” and the secret. {state.listener.running ? "The listener is on." : "The listener is off: turn it on in Settings ▸ Incoming webhooks."}</small>
                      </label>
                    </>
                  )}
                  <SecretInput label={w.direction === "out" ? "Signing secret (optional)" : "Secret (required)"} isSet={hasSecret(w.id)} value={secrets[w.id] ?? ""}
                    onChange={(v) => setSecrets({ ...secrets, [w.id]: v })} onGenerate={() => setSecrets({ ...secrets, [w.id]: randomSecret() })}
                    onRemove={() => setDropped([...dropped, w.id])} />
                  {secrets[w.id] && <small>Copy this secret now. After you save it cannot be shown again.</small>}
                </div>
              ))}
              <div className="buttons">
                <button type="button" className="btn" onClick={() => set({ webhooks: [...draft.webhooks, newWebhook("out")] })}>Add outgoing webhook</button>
                <button type="button" className="btn" onClick={() => set({ webhooks: [...draft.webhooks, newWebhook("in")] })}>Add incoming webhook</button>
              </div>
            </fieldset>
          </>
        )}

        {!agent && (
          <fieldset>
            <legend>Contact</legend>
            <label>Email or phone<input className="field" maxLength={200} value={draft.contact} onChange={(e) => set({ contact: e.target.value })} /></label>
            <p>Agents see a human's name and role, not this contact.</p>
          </fieldset>
        )}

        <footer>
          <span className="problem" role="alert">{error}</span>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>Save</button>
        </footer>
      </form>
    </Modal>
  );
}
