// Workforce settings: model providers, what runs on this PC, consent, incoming webhooks and the team file.
import { useState } from "react";
import type { ImportPreview, WorkforceState } from "../../shared/bridge";
import { PROVIDERS, type ProviderInfo } from "../../shared/workforce/providers";
import { Modal, SecretInput, StartTeam, Toggle, attempt, clock } from "./ui";

export const CONSENT_TEXT = "Agents send the task, their instructions and tool results to the model provider you choose (Claude, OpenAI, DeepSeek, GLM, Kimi or OpenRouter) using your own API key. Nothing is sent to Tertiary Infotech.";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function Provider({ info, state }: { info: ProviderInfo; state: WorkforceState }) {
  const saved = state.device.baseUrls[info.id] ?? "";
  const isSet = state.secrets.includes(`provider:${info.id}`);
  const [key, setKey] = useState("");
  const [url, setUrl] = useState(saved);
  const [note, setNote] = useState("");
  const saveUrl = async (value: string) => {
    setUrl(value);
    if (await attempt(window.workforce.setDevice({ baseUrls: { ...state.device.baseUrls, [info.id]: value } }), setNote)) setNote(value ? "Base URL saved." : "Using the default address.");
  };
  const saveKey = async (value: string) => {
    if (await attempt(window.workforce.setSecret(`provider:${info.id}`, value), setNote)) {
      setKey("");
      setNote(value ? "Key saved." : "Key removed.");
    }
  };
  const test = async () => {
    setNote("Loading models…");
    const models = await attempt(window.workforce.loadModels(info.id), setNote);
    if (models) setNote(`It works: ${plural(models.length, "model")} available.`);
  };
  return (
    <details className="provider" data-provider={info.id}>
      <summary><b>{info.label}</b><span className={isSet ? "tag good" : "tag"}>{isSet ? "Key set" : "No key"}</span>{saved && <span className="tag">Custom address</span>}</summary>
      <div className="provider-body">
        <SecretInput label={`${info.label} API key`} isSet={isSet} value={key} onChange={setKey} onRemove={() => void saveKey("")} />
        <label>Base URL
          <span className="secret">
            <input className="field" type="url" spellCheck={false} aria-label={`${info.label} base URL`} placeholder={info.baseUrl} value={url} onChange={(e) => setUrl(e.target.value.trim())} />
            {info.alternatives?.map((a) => <button key={a.url} type="button" className="btn" onClick={() => void saveUrl(a.url)}>Use {a.label}</button>)}
            {saved && <button type="button" className="btn" onClick={() => void saveUrl("")}>Default</button>}
          </span>
          <small>Leave empty for {info.baseUrl}.</small>
        </label>
        <div className="buttons">
          <button type="button" className="btn primary" disabled={!key.trim() && url === saved} onClick={async () => {
            if (url !== saved) await saveUrl(url);
            if (key.trim()) await saveKey(key.trim());
          }}>Save</button>
          <button type="button" className="btn" onClick={() => void test()}>Load models</button>
        </div>
        {note && <p role="status" data-provider-note>{note}</p>}
      </div>
    </details>
  );
}

export function WorkforceSettings({ state }: { state: WorkforceState }) {
  const { team, device, listener } = state;
  const [message, setMessage] = useState("");
  const [company, setCompany] = useState(team.company);
  const [port, setPort] = useState(String(device.incoming.port));
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const device_ = (patch: Parameters<typeof window.workforce.setDevice>[0]) => void attempt(window.workforce.setDevice(patch), setMessage);
  const saveCompany = () => {
    if (company.name !== team.company.name || company.mission !== team.company.mission || (company.about ?? "") !== (team.company.about ?? "")) void attempt(window.workforce.edit({ type: "settings", patch: { company } }), setMessage);
  };

  return (
    <>
      <h2>Company</h2>
      <div className="card">
        <label className="stack">Company name<input className="field" maxLength={200} value={company.name} onChange={(e) => setCompany({ ...company, name: e.target.value })} onBlur={saveCompany} /></label>
        <label className="stack">Mission<textarea className="field" rows={2} maxLength={2000} placeholder="Agents are told this at the start of every task." value={company.mission} onChange={(e) => setCompany({ ...company, mission: e.target.value })} onBlur={saveCompany} /></label>
        <label className="stack">About the business<textarea className="field" rows={5} maxLength={8000} aria-label="About the business"
          placeholder="What you sell and to whom, how the business earns, what you are working on now. Every agent reads this, so it can propose strategy, research, products and customer replies that fit your business."
          value={company.about ?? ""} onChange={(e) => setCompany({ ...company, about: e.target.value })} onBlur={saveCompany} /></label>
      </div>

      <h2>Model providers</h2>
      <div className="card">
        <p>Agents use your own API keys. A key is encrypted with Windows secure storage on this PC and is never shown again, exported or put in the team file.</p>
        {PROVIDERS.map((p) => <Provider key={p.id} info={p} state={state} />)}
      </div>

      <h2>Agents on this PC</h2>
      <div className="card">
        <Toggle label="Run agents on this PC" hint="Schedules and Kanban cards run here while LahLah OPC is open or in the tray." checked={device.runOnThisDevice} onChange={(runOnThisDevice) => device_({ runOnThisDevice })} />
        <Toggle label="Review before done" hint="A finished Kanban card waits in Review for you instead of going straight to Done." checked={team.reviewBeforeDone}
          onChange={(reviewBeforeDone) => void attempt(window.workforce.edit({ type: "settings", patch: { reviewBeforeDone } }), setMessage)} />
        <Toggle label="Keep running in the background" hint="Closing the window keeps LahLah OPC in the tray so schedules and webhooks still run. Quit from the tray menu." checked={device.keepInBackground} onChange={(keepInBackground) => device_({ keepInBackground })} />
        <div className="setting" data-consent={device.consent}>
          <span>Sending tasks to model providers
            <small>{device.consent ? `You agreed${device.consentAt ? ` on ${clock(device.consentAt)}` : ""}. ` : "Not agreed yet, so no agent can call a model. "}{CONSENT_TEXT}</small>
          </span>
          {device.consent ? <button className="btn" onClick={() => device_({ consent: false })}>Withdraw</button> : <button className="btn primary" onClick={() => device_({ consent: true })}>Agree</button>}
        </div>
      </div>

      <h2>Incoming webhooks</h2>
      <div className="card">
        <Toggle label="Listen for incoming webhooks" hint="Other apps on this PC can start an agent by posting to 127.0.0.1. Nothing outside this PC can reach it." checked={device.incoming.enabled}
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
          {team.members.length === 0 && <StartTeam onError={setMessage} />}
        </div>
        {message && <p role="status" data-team-message>{message}</p>}
      </div>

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
              API keys and secrets on this PC are kept. Export your current team first if you may want it back.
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
