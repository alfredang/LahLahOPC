// Workforce settings: what runs on this computer, consent and incoming webhooks (Company Setting ▸ Agents), and the team file (Company Setting ▸ Data).
import { useState } from "react";
import type { ImportPreview, WorkforceState } from "../../shared/bridge";
import { coordinator, enabledAgent, isNewTeam } from "../../shared/workforce/team";
import { SAMPLES } from "../../shared/workforce/templates";
import { isMac, thisComputer, tray } from "../platform";
import { ClearSample, LoadSample } from "./SampleLoader";
import { Modal, StartTeam, Toggle, attempt, clock } from "./ui";

export const CONSENT_TEXT = "Agents send the task, their instructions and tool results to the model provider you choose (Claude, OpenAI, DeepSeek, GLM, Kimi, MiniMax or OpenRouter) using your own API key. Nothing is sent to Tertiary Infotech.";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Company Setting ▸ Agents: what runs on this computer, consent and incoming webhooks. */
export function AgentSettings({ state }: { state: WorkforceState }) {
  const { team, device, listener } = state;
  const [message, setMessage] = useState("");
  const [port, setPort] = useState(String(device.incoming.port));
  const device_ = (patch: Parameters<typeof window.workforce.setDevice>[0]) => void attempt(window.workforce.setDevice(patch), setMessage);
  const leads = team.members.filter(enabledAgent), lead = coordinator(team);

  return (
    <>
      <section>
      <h2>Agents on {thisComputer}</h2>
      <div className="card">
        <Toggle label={`Run agents on ${thisComputer}`} hint={`With this on, ${thisComputer} works the board's cards and fires schedules while LahLah OPC is running.`} checked={device.runOnThisDevice} onChange={(runOnThisDevice) => device_({ runOnThisDevice })} />
        <Toggle label="Keep running when the window is closed" hint={`Agents, schedules, reminders and webhooks go on, and LahLah OPC stays in the ${tray}. Quit it there${isMac ? " or with ⌘Q" : ""}.`} checked={device.keepInBackground} onChange={(keepInBackground) => device_({ keepInBackground })} />
        <Toggle label="Agents on a subscription may use the shell and edit files" hint={`For agents on Claude Code and Codex. Off, they use the team's tools and their connectors only. On, they can also run commands and change files on ${thisComputer} without asking.`} checked={device.subscriptionFullAccess} onChange={(subscriptionFullAccess) => device_({ subscriptionFullAccess })} />
        <Toggle label="Agents learn from their work" hint="After a longer task, or when you correct an agent, it looks back once: it saves what you want to its memory, and turns a way of working that will be needed again into a skill. Each look back is one more run of its model, at most 10 a day for each agent. You can read, change and lock what it learned on the Skills page." checked={device.agentsLearn} onChange={(agentsLearn) => device_({ agentsLearn })} />
        <div className="setting" data-coordinator={lead?.id ?? ""}>
          <span>Coordinator<small>The coordinator gets new work in Hub & Spoke and sorts new cards in Kanban.</small></span>
          <select className="field narrow-select" aria-label="Coordinator" value={lead?.id ?? ""} disabled={leads.length === 0}
            onChange={(e) => void attempt(window.workforce.edit({ type: "settings", patch: { coordinatorId: e.target.value || null } }), setMessage)}>
            {leads.length === 0 && <option value="">No active AI agent</option>}
            {leads.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
        <Toggle label="A person approves finished cards" hint="A finished Kanban card waits in Review for you instead of going straight to Done." checked={team.reviewBeforeDone}
          onChange={(reviewBeforeDone) => void attempt(window.workforce.edit({ type: "settings", patch: { reviewBeforeDone } }), setMessage)} />
        <div className="setting stacked" data-consent={device.consent}>
          <span>{device.consent ? `You agreed to send tasks to your model providers${device.consentAt ? ` on ${clock(device.consentAt)}` : ""}.` : "You have not agreed to send tasks to model providers yet, so no agent can call a model."}
            <small>{CONSENT_TEXT}</small>
          </span>
          {device.consent ? <button className="btn" onClick={() => device_({ consent: false })}>Withdraw agreement to send data to model providers</button> : <button className="btn primary" onClick={() => device_({ consent: true })}>Agree</button>}
        </div>
        {message && <p role="status" className="problem" data-agents-message>{message}</p>}
      </div>
      </section>

      <section>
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
      </section>
    </>
  );
}

/** Company Setting ▸ Data: the team file and the sample company. */
export function TeamFile({ state }: { state: WorkforceState }) {
  const { team } = state;
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  return (
    <section>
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
          {team.members.length === 0 || isNewTeam(team) ? <StartTeam onError={setMessage} /> : <LoadSample team={team} onMessage={setMessage} />}
        </div>
        {team.sample && (
          <div className="buttons" data-sample-loaded={team.sample}>
            <span>Sample company loaded: {SAMPLES.find((x) => x.id === team.sample)?.title ?? team.sample}</span>
            <ClearSample onMessage={setMessage} />
          </div>
        )}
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
    </section>
  );
}
