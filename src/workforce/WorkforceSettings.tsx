// Workforce settings: AI models (keys and the default model), what runs on this PC, consent, incoming webhooks and the team file.
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import type { ImportPreview, WorkforceState } from "../../shared/bridge";
import { FEATURED, FEATURED_PROVIDERS, MORE_PROVIDERS, PROVIDERS, providerInfo, type ProviderInfo } from "../../shared/workforce/providers";
import { agentsOffModel, isNewTeam } from "../../shared/workforce/team";
import { SAMPLES } from "../../shared/workforce/templates";
import { defaultModel, modelChoices, modelName, newAgentModel, type DefaultModel, type ProviderId } from "../../shared/workforce/types";
import { secureStorage, thisComputer, tray } from "../platform";
import { Modal, SecretInput, Seg, StartTeam, Toggle, attempt, clock } from "./ui";

/** What "Clear sample data" asks first (spec section 37), word for word. */
export const CLEAR_SAMPLE_TEXT = "This removes the sample company: its profile, goals and their loops, projects, pages, memory, CEO notes, teams, members, cards, skills, connectors, scheduled jobs, the finished work and the sample's tasks and appointments. Your settings, API keys and default model stay.";
export const CONSENT_TEXT = "Agents send the task, their instructions and tool results to the model provider you choose (Claude, OpenAI, DeepSeek, GLM, Kimi or OpenRouter) using your own API key. Nothing is sent to Tertiary Infotech.";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const modelLabel = (m: { provider: string; model: string }) => `${providerInfo(m.provider)?.label ?? m.provider} · ${m.model ? modelName(m.provider, m.model) : "no model chosen"}`;

/** One provider's key, base URL and test. A featured provider is shown open with a "Get a key" link; the rest are collapsed as before. */
function Provider({ info, state, featured }: { info: ProviderInfo; state: WorkforceState; featured?: boolean }) {
  const saved = state.device.baseUrls[info.id] ?? "";
  const isSet = state.secrets.includes(`provider:${info.id}`);
  const [key, setKey] = useState("");
  const [url, setUrl] = useState(saved);
  const [note, setNote] = useState("");
  const saveUrl = async (value: string) => {
    setUrl(value);
    const ok = await attempt(window.workforce.setDevice({ baseUrls: { ...state.device.baseUrls, [info.id]: value } }), setNote);
    if (ok) setNote(value ? "Base URL saved." : "Using the default address.");
    return !!ok;
  };
  const saveKey = async (value: string) => {
    const ok = await attempt(window.workforce.setSecret(`provider:${info.id}`, value), setNote);
    if (ok) {
      setKey("");
      setNote(value ? "Key saved." : "Key removed.");
    }
    return !!ok;
  };
  const save = async () => (url === saved || (await saveUrl(url))) && (!key.trim() || (await saveKey(key.trim())));
  const test = async () => {
    // "Test key" tests what was just typed: it is saved first, exactly as Save does.
    if (featured && !(await save())) return;
    setNote(featured ? "Testing the key…" : "Loading models…");
    const models = await attempt(window.workforce.loadModels(info.id), setNote);
    if (models) setNote(`It works: ${plural(models.length, "model")} available.`);
  };
  const status = <><span className={isSet ? "tag good" : "tag"} data-key-status>{isSet ? "Key set" : "No key"}</span>{saved && <span className="tag">Custom address</span>}</>;
  const keyField = <SecretInput label={`${info.label} API key`} isSet={isSet} value={key} onChange={setKey} onRemove={() => void saveKey("")} />;
  const urlField = (
    <label>Base URL
      <span className="secret">
        <input className="field" type="url" spellCheck={false} aria-label={`${info.label} base URL`} placeholder={info.baseUrl} value={url} onChange={(e) => setUrl(e.target.value.trim())} />
        {info.alternatives?.map((a) => <button key={a.url} type="button" className="btn" onClick={() => void saveUrl(a.url)}>Use {a.label}</button>)}
        {saved && <button type="button" className="btn" onClick={() => void saveUrl("")}>Default</button>}
      </span>
      <small>Leave empty for {info.baseUrl}.</small>
    </label>
  );
  const buttons = (
    <div className="buttons">
      <button type="button" className="btn primary" disabled={!key.trim() && url === saved} onClick={() => void save()}>Save</button>
      <button type="button" className="btn" data-test-key onClick={() => void test()}>{featured ? "Test key" : "Load models"}</button>
    </div>
  );
  const result = note && <p role="status" data-provider-note>{note}</p>;
  if (!featured) {
    return (
      <details className="provider" data-provider={info.id}>
        <summary><b>{info.label}</b>{status}</summary>
        <div className="provider-body">{keyField}{urlField}{buttons}{result}</div>
      </details>
    );
  }
  return (
    <section className="provider" data-provider={info.id} data-featured aria-label={info.label}>
      <div className="provider-head">
        <b>{info.label}</b>{status}
        {info.keyUrl && <button type="button" className="link" data-get-key aria-label={`Get a ${info.label} API key`} onClick={() => void window.planner.openLink(info.keyUrl!)}>Get a key<ExternalLink size={13} /></button>}
      </div>
      <div className="provider-body">
        {keyField}{buttons}{result}
        <details data-advanced>
          <summary>Advanced</summary>
          {urlField}
        </details>
      </div>
    </section>
  );
}

/** The device's default model for new agents (spec section 12), and "use it for all AI agents" behind a confirmation. */
function DefaultModelPicker({ state }: { state: WorkforceState }) {
  const { team, device, secrets } = state;
  const current = newAgentModel(device.defaultModel);
  // A provider with no built-in choices, picked but not stored yet: it needs a typed model id first.
  const [pending, setPending] = useState<ProviderId | null>(null);
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const provider = pending ?? current.provider;
  const hasKey = (id: string) => secrets.includes(`provider:${id}`);
  const offered = PROVIDERS.filter((p) => FEATURED.includes(p.id) || hasKey(p.id) || p.id === provider);
  const choices = modelChoices(provider);
  const agents = team.members.filter((m) => m.kind === "agent");
  const changing = agentsOffModel(team, current);
  const from = [...changing.reduce((seen, m) => {
    const label = `${modelLabel(m.model)}${m.model.effort ? ` (effort ${m.model.effort})` : ""}`;
    return seen.set(label, (seen.get(label) ?? 0) + 1);
  }, new Map<string, number>())].map(([label, n]) => `${n} on ${label}`).join(", ");

  const store = async (model: DefaultModel) => {
    if (!(await attempt(window.workforce.setDevice({ defaultModel: model }), setNote))) return;
    setPending(null);
    setTyped("");
  };
  const pickProvider = (id: ProviderId) => {
    setNote("");
    setTyped("");
    const first = defaultModel(id);
    if (first) void store({ provider: id, model: first });
    else setPending(id === current.provider ? null : id);
  };

  return (
    <div className="sub" data-default-model={`${current.provider}/${current.model}`}>
      <b>Default model for new agents</b>
      <label className="stack">Provider
        <select className="field" aria-label="Default model provider" value={provider} onChange={(e) => pickProvider(e.target.value as ProviderId)}>
          {offered.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      </label>
      {choices.length > 0 ? (
        <div className="days" role="group" aria-label="Default model choices">
          {choices.map((c) => <button key={c.id} type="button" title={c.id} aria-pressed={current.provider === provider && current.model === c.id} onClick={() => void store({ provider, model: c.id })}>{c.label}</button>)}
        </div>
      ) : (
        <label className="stack">Model id
          <span className="secret">
            <input className="field" spellCheck={false} maxLength={200} aria-label="Default model id" placeholder={pending ? "Type a model id" : current.model} value={typed} onChange={(e) => setTyped(e.target.value.trim())} />
            <button type="button" className="btn" disabled={!typed} onClick={() => void store({ provider, model: typed })}>Set</button>
          </span>
          <small>{providerInfo(provider)?.label ?? provider} has no built-in choices. Use “Load models” in an agent's editor to see its ids.</small>
        </label>
      )}
      <p role="status" data-default-note>
        {note || `${pending ? `Type a model id to switch to ${providerInfo(pending)?.label}. Until then new` : "New"} AI agents start on ${modelLabel(current)}.${device.defaultModel ? "" : " This is the built-in choice until you pick one."}${hasKey(current.provider) ? "" : ` Add a ${providerInfo(current.provider)?.label ?? current.provider} API key above so they can run.`} Kept on ${thisComputer}, not in the team file.`}
      </p>
      <div className="buttons">
        <button type="button" className="btn" data-use-for-all disabled={agents.length === 0} title={agents.length ? `Put every AI agent on ${modelLabel(current)}` : "There are no AI agents yet"} onClick={() => setAsking(true)}>Use this model for all AI agents</button>
      </div>
      {asking && (
        <Modal title="Use this model for all AI agents?" onClose={() => setAsking(false)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const done = await attempt(window.workforce.edit({ type: "members.model", model: { provider: current.provider, model: current.model } }), setNote);
            if (done) setNote(`${plural(changing.length, "AI agent")} now ${changing.length === 1 ? "uses" : "use"} ${modelLabel(current)}.`);
            setAsking(false);
          }}>
            <p data-apply-all-preview>
              {changing.length
                ? `This changes ${plural(changing.length, "AI agent")} to ${modelLabel(current)}. Now: ${from}.${agents.length > changing.length ? ` ${agents.length - changing.length} already on it.` : ""} Each changed agent's effort goes back to the default. Humans are not changed.`
                : `All ${plural(agents.length, "AI agent")} already use ${modelLabel(current)}. Nothing will change.`}
            </p>
            <footer>
              <span className="problem" />
              <button type="button" className="btn" onClick={() => setAsking(false)}>Cancel</button>
              <button className="btn primary" disabled={!changing.length}>Change {plural(changing.length, "agent")}</button>
            </footer>
          </form>
        </Modal>
      )}
    </div>
  );
}

/** Settings ▸ AI models: the keys and the default model. Settings opens on this. */
export function AiModels({ state }: { state: WorkforceState }) {
  const moreKeys = MORE_PROVIDERS.filter((p) => state.secrets.includes(`provider:${p.id}`)).length;
  return (
    <>
      <h2>AI models</h2>
      <div className="card" data-ai-models>
        <p>Paste an API key for one provider, press Test key, then choose the default model. Agents use your own API keys. A key is encrypted with {secureStorage} on {thisComputer} and is never shown again, exported or put in the team file.</p>
        {FEATURED_PROVIDERS.map((p) => <Provider key={p.id} info={p} state={state} featured />)}
        <details className="provider" data-more-providers>
          <summary><b>More providers</b><span className="tag">{MORE_PROVIDERS.map((p) => p.label).join(", ")}</span>{moreKeys > 0 && <span className="tag good">{plural(moreKeys, "key")} set</span>}</summary>
          <div className="provider-body">{MORE_PROVIDERS.map((p) => <Provider key={p.id} info={p} state={state} />)}</div>
        </details>
        <DefaultModelPicker state={state} />
      </div>
    </>
  );
}

/** Settings ▸ what runs on this computer, consent, incoming webhooks and the team file. */
export function WorkforceSettings({ state }: { state: WorkforceState }) {
  const { team, device, listener } = state;
  const [message, setMessage] = useState("");
  const [port, setPort] = useState(String(device.incoming.port));
  const [sampling, setSampling] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const device_ = (patch: Parameters<typeof window.workforce.setDevice>[0]) => void attempt(window.workforce.setDevice(patch), setMessage);

  return (
    <>
      <h2>Agents on {thisComputer}</h2>
      <div className="card">
        <Toggle label={`Run agents on ${thisComputer}`} hint={`Schedules and Kanban cards run here while LahLah OPC is open or in the ${tray}.`} checked={device.runOnThisDevice} onChange={(runOnThisDevice) => device_({ runOnThisDevice })} />
        <Toggle label="Review before done" hint="A finished Kanban card waits in Review for you instead of going straight to Done." checked={team.reviewBeforeDone}
          onChange={(reviewBeforeDone) => void attempt(window.workforce.edit({ type: "settings", patch: { reviewBeforeDone } }), setMessage)} />
        <Toggle label="Agents learn from their work" hint={`After a task an agent may look back once and improve its own memory and skills: at most 10 times a day each, one at a time. That is one more model call. Kept on ${thisComputer}; switch it off for one agent in its editor.`} checked={device.agentsLearn} onChange={(agentsLearn) => device_({ agentsLearn })} />
        <Toggle label="Keep running in the background" hint={`Closing the window keeps LahLah OPC in the ${tray} so schedules and webhooks still run. Quit from the ${tray} icon.`} checked={device.keepInBackground} onChange={(keepInBackground) => device_({ keepInBackground })} />
        <div className="setting" data-consent={device.consent}>
          <span>Sending tasks to model providers
            <small>{device.consent ? `You agreed${device.consentAt ? ` on ${clock(device.consentAt)}` : ""}. ` : "Not agreed yet, so no agent can call a model. "}{CONSENT_TEXT}</small>
          </span>
          {device.consent ? <button className="btn" onClick={() => device_({ consent: false })}>Withdraw</button> : <button className="btn primary" onClick={() => device_({ consent: true })}>Agree</button>}
        </div>
      </div>

      <h2>Incoming webhooks</h2>
      <div className="card">
        <Toggle label="Listen for incoming webhooks" hint={`Other apps on ${thisComputer} can start an agent by posting to 127.0.0.1. Nothing outside ${thisComputer} can reach it.`} checked={device.incoming.enabled}
          onChange={(enabled) => device_({ incoming: { enabled, port: device.incoming.port } })} />
        <div className="setting">
          <span>Port<small>1024 to 65535. The default is 8765.</small></span>
          <span className="secret">
            <input className="field narrow" aria-label="Port" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, "").slice(0, 5))} />
            <button className="btn" disabled={Number(port) === device.incoming.port} onClick={() => device_({ incoming: { enabled: device.incoming.enabled, port: Number(port) } })}>Set</button>
          </span>
        </div>
        <p role="status" data-listener>{listener.error ?? (listener.running ? `Listening on http://127.0.0.1:${listener.port}. Each incoming webhook has its own address and secret in the member editor.` : "The listener is off.")}</p>
      </div>

      <h2>Team file</h2>
      <div className="card">
        <p>The team file (workforce.json) holds your members, connectors, skills and board. It works in LahLah OPC on iPhone, iPad, Mac and Android too. API keys, tokens and webhook secrets are never in it.</p>
        <div className="buttons">
          <button className="btn" onClick={async () => {
            const file = await attempt(window.workforce.exportTeam(), setMessage);
            if (typeof file === "string") setMessage(`Saved ${file}`);
          }}>Export team file…</button>
          <button className="btn" onClick={async () => {
            const picked = await attempt(window.workforce.importPick(), setMessage);
            if (picked && typeof picked === "object") setPreview(picked);
          }}>Import team file…</button>
          {team.members.length === 0 || isNewTeam(team) ? <StartTeam onError={setMessage} /> : <button className="btn" onClick={() => setSampling(SAMPLES[0].id)}>Load a sample company…</button>}
        </div>
        {team.sample && (
          <div className="buttons" data-sample-loaded={team.sample}>
            <span>Sample company loaded: {SAMPLES.find((x) => x.id === team.sample)?.title ?? team.sample}</span>
            <button className="btn danger" onClick={() => setClearing(true)}>Clear sample data</button>
          </div>
        )}
        {message && <p role="status" data-team-message>{message}</p>}
      </div>

      {clearing && (
        <Modal title="Clear sample data" onClose={() => setClearing(false)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            if (await attempt(window.workforce.clearSample(), setMessage)) setMessage("The sample company was cleared.");
            setClearing(false);
          }}>
            <p data-clear-warning>{CLEAR_SAMPLE_TEXT}</p>
            <footer>
              <span className="problem" />
              <button type="button" className="btn" onClick={() => setClearing(false)}>Cancel</button>
              <button className="btn primary">Clear sample data</button>
            </footer>
          </form>
        </Modal>
      )}
      {sampling && (
        <Modal title="Load a sample company" onClose={() => setSampling(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            if (await attempt(window.workforce.edit({ type: "team.sample", sample: sampling, replace: true }), setMessage)) setMessage(`Loaded ${SAMPLES.find((x) => x.id === sampling)!.title}.`);
            setSampling(null);
          }}>
            <Seg label="Sample company" value={sampling} options={SAMPLES.map((x) => [x.id, x.title] as [string, string])} onPick={setSampling} />
            <p>{SAMPLES.find((x) => x.id === sampling)!.company.mission}</p>
            <p data-sample-warning>
              This replaces your company profile, goals, projects, ontology pages, company and team memory, CEO notes, teams, {plural(team.members.length, "member")}, {plural(team.cards.length, "card")}, skills and connectors. API keys on {thisComputer} are kept, and the planner is changed only if it is empty.
              Export your team file first if you may want it back.
            </p>
            <footer>
              <span className="problem" />
              <button type="button" className="btn" onClick={() => setSampling(null)}>Cancel</button>
              <button className="btn primary">Replace team</button>
            </footer>
          </form>
        </Modal>
      )}
      {preview && (
        <Modal title="Replace your team?" onClose={() => setPreview(null)}>
          <form onSubmit={async (e) => {
            e.preventDefault();
            const done = await attempt(window.workforce.importApply(preview.token), setMessage);
            if (done) setMessage(`Imported ${plural(preview.incoming.members, "member")} and ${plural(preview.incoming.cards, "card")} from ${preview.file}.`);
            setPreview(null);
          }}>
            <p data-import-preview>
              This replaces your {plural(preview.replaces.members, "member")} and {plural(preview.replaces.cards, "card")} with the {plural(preview.incoming.members, "member")} and {plural(preview.incoming.cards, "card")} in {preview.file}.
              API keys and secrets on {thisComputer} are kept. Export your current team first if you may want it back.
            </p>
            <footer>
              <span className="problem" />
              <button type="button" className="btn" onClick={() => setPreview(null)}>Cancel</button>
              <button className="btn primary">Replace team</button>
            </footer>
          </form>
        </Modal>
      )}
    </>
  );
}
