import { useEffect, useState } from "react";
import { DOWNLOAD_PAGE, noUpdate, updateText, type UpdateState } from "../shared/appUpdate";
import type { WorkforceState } from "../shared/bridge";
import type { PlannerData, Settings } from "../shared/types";
import { thisComputer, tray, versionLabel } from "./platform";
import { optionInUse, optionState } from "../shared/workforce/aiChoice";
import { AiModels } from "./workforce/AiModels";
import { AgentSettings, TeamFile } from "./workforce/WorkforceSettings";
import { Toggle } from "./workforce/ui";

const site = "https://www.tertiaryinfotech.com";

/** Where the app's own update stands, kept in step with the main process. */
export function useUpdate(): UpdateState {
  const [state, setState] = useState<UpdateState>(noUpdate());
  useEffect(() => {
    void window.planner.update.state().then(setState);
    return window.planner.update.onChange(setState);
  }, []);
  return state;
}

/** Spec section 45: the version, the switch, the state in words and what the person can do next. */
function Updates({ auto, setAuto }: { auto: boolean; setAuto(on: boolean): void }) {
  const update = useUpdate();
  const busy = update.status === "checking" || update.status === "downloading";
  return (
    <section>
      <h2>Updates</h2>
      <div className="card" data-updates>
        <p data-version>{versionLabel}</p>
        {update.status !== "unsupported" && (
          <Toggle label="Update LahLah OPC automatically" hint="A newer version is downloaded in the background. It is installed when you press Restart to update, or when you quit. Off, the app only tells you that one is available." checked={auto} onChange={setAuto} />
        )}
        <p role="status" data-update-status>{updateText(update) || "LahLah OPC checks for a newer version when it starts and every 4 hours."}</p>
        <div className="buttons">
          {update.status === "ready" && <button className="btn primary" data-update-install onClick={() => void window.planner.update.install()}>Restart to update</button>}
          {update.status === "available" && <button className="btn primary" data-update-download onClick={() => void window.planner.update.download()}>Download and install</button>}
          {update.status !== "unsupported" && update.status !== "ready" && <button className="btn" disabled={busy} onClick={() => void window.planner.update.check()}>Check for updates</button>}
          {update.status === "error" && <button className="btn" onClick={() => void window.planner.openLink(DOWNLOAD_PAGE)}>Open the download page</button>}
        </div>
        {update.status === "ready" && <p>Restarting stops runs that are still going. The update is also installed when you quit LahLah OPC.</p>}
      </div>
    </section>
  );
}

/** The tabs of Settings (spec section 50). The one last opened stays open until the app is closed. */
export const SETTINGS_TABS = [["ai", "AI models"], ["agents", "Agents"], ["general", "General"], ["data", "Data"], ["about", "About"]] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number][0];
let lastTab: SettingsTab = "ai";

export function SettingsView({ data, commit, workforce }: { data: PlannerData; commit(next: PlannerData, text?: string): void; workforce: WorkforceState }) {
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState<SettingsTab>(lastTab);
  const pick = (next: SettingsTab) => { lastTab = next; setTab(next); };
  const update = useUpdate();
  const { device } = workforce;
  const setup = { defaultRunner: device.defaultRunner, defaultModel: device.defaultModel, secrets: workforce.secrets, subscriptions: workforce.subscriptions };
  // A tab with something to do has a dot: no AI that works yet, or a new version.
  const todo: Partial<Record<SettingsTab, string>> = {
    ...(optionState(optionInUse(setup), setup).ready ? {} : { ai: "not connected yet" }),
    ...(update.status === "ready" || update.status === "available" ? { about: "a new version" } : {}),
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const i = (SETTINGS_TABS.findIndex(([id]) => id === tab) + step + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    pick(SETTINGS_TABS[i][0]);
    (e.currentTarget.children[i] as HTMLElement).focus();
  };
  const s = data.settings;
  const set = (patch: Partial<Settings>) => commit({ ...data, settings: { ...s, ...patch } });
  const open = (url: string) => () => void window.planner.openLink(url);
  const seg = <T extends string | number>(label: string, value: T, options: [T, string][], onPick: (v: T) => void) => (
    <div className="setting">
      <span>{label}</span>
      <div className="seg" role="radiogroup" aria-label={label}>
        {options.map(([v, name]) => <button key={v} role="radio" aria-checked={v === value} onClick={() => onPick(v)}>{name}</button>)}
      </div>
    </div>
  );

  return (
    <div className="settings" data-settings-tab={tab}>
      <div className="tabs" role="tablist" aria-label="Providers" onKeyDown={onKey}>
        {SETTINGS_TABS.map(([id, name]) => (
          <button key={id} type="button" role="tab" id={`settings-${id}`} aria-selected={tab === id} aria-controls="settings-page" tabIndex={tab === id ? 0 : -1} onClick={() => pick(id)}>
            {name}{todo[id] && <span className="tab-dot" role="img" aria-label={todo[id]} title={todo[id]} />}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="settings-page" aria-labelledby={`settings-${tab}`} className={tab === "ai" ? undefined : "settings-grid"}>
        {tab === "ai" && <AiModels state={workforce} />}
        {tab === "agents" && <AgentSettings state={workforce} />}
        {tab === "general" && <>
          <section>
      <h2>Appearance</h2>
      <div className="card">
        {seg("Theme", s.theme, [["dark", "Dark"], ["light", "Light"], ["system", "System"]], (theme) => set({ theme }))}
        {seg("Week starts on", s.weekStart, [[1, "Monday"], [0, "Sunday"]], (weekStart) => set({ weekStart }))}
      </div>
          </section>
          <section>
      <h2>Reminders</h2>
      <div className="card">
        {seg("Notifications", s.reminders ? "on" : "off", [["on", "On"], ["off", "Off"]], (v) => set({ reminders: v === "on" }))}
        <label className="setting"><span>Before an appointment</span>
          <select className="field" disabled={!s.reminders} value={s.leadMinutes} onChange={(e) => set({ leadMinutes: Number(e.target.value) })}>
            {[0, 5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m === 0 ? "At the start" : m === 60 ? "1 hour" : `${m} minutes`}</option>)}
          </select>
        </label>
        <p>Reminders appear while LahLah OPC is open, minimised or in the {tray}. A task reminds you when it is due.</p>
      </div>
          </section>
        </>}
        {tab === "data" && <>
          <TeamFile state={workforce} />
          <section>
      <h2>Planner data</h2>
      <div className="card">
        <p>Your planner is kept on {thisComputer}. Agents with the Planner tool can read it and add to it; what they read goes to their model provider as part of the task. This app does not sync with LahLah OPC on other devices: move your team with the team file.</p>
        <div className="buttons">
          <button className="btn" onClick={async () => {
            try {
              const file = await window.planner.exportBackup();
              if (file) setMessage(`Saved ${file}`);
            } catch { setMessage("The backup could not be saved there."); }
          }}>Save a backup…</button>
          <button className="btn" onClick={async () => {
            try {
              const next = await window.planner.importBackup();
              if (next) commit(next, `Opened a backup with ${next.items.length} items`);
            } catch { setMessage("That file is not a planner backup."); }
          }}>Open a backup…</button>
        </div>
        <p role="status">{message || "Opening a backup replaces everything in the planner. You can undo it straight after."}</p>
      </div>
          </section>
        </>}
        {tab === "about" && <>
          <Updates auto={device.autoUpdate} setAuto={(autoUpdate) => void window.workforce.setDevice({ autoUpdate })} />
          <section>
      <h2>About</h2>
      <div className="card">
        <p>LahLah OPC. {versionLabel}. Run a One Person Company: you, with a team of AI agents that plan, research, write and hand work to each other.</p>
        <p>By Tertiary Infotech Academy Pte Ltd. AI answers can be wrong: check anything important.</p>
        <div className="buttons">
          <button className="btn" onClick={open(`${site}/privacy`)}>Privacy</button>
          <button className="btn" onClick={open(`${site}/terms`)}>Terms</button>
          <button className="btn" onClick={open(site)}>Tertiary Infotech Academy</button>
          <button className="btn" onClick={open(`${site}/contact-us`)}>Send feedback</button>
        </div>
      </div>
          </section>
        </>}
      </div>
    </div>
  );
}
