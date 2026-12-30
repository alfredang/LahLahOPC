import { useEffect, useState } from "react";
import { DOWNLOAD_PAGE, noUpdate, updateText, type UpdateState } from "../shared/appUpdate";
import type { WorkforceState } from "../shared/bridge";
import type { PlannerData, Settings } from "../shared/types";
import { thisComputer, tray, versionLabel } from "./platform";
import { AiModels, WorkforceSettings } from "./workforce/WorkforceSettings";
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
    <>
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
    </>
  );
}

export function SettingsView({ data, commit, workforce }: { data: PlannerData; commit(next: PlannerData, text?: string): void; workforce: WorkforceState }) {
  const [message, setMessage] = useState("");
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
    <div className="settings">
      <AiModels state={workforce} />
      <h2>Appearance</h2>
      <div className="card">
        {seg("Theme", s.theme, [["system", "System"], ["light", "Light"], ["dark", "Dark"]], (theme) => set({ theme }))}
        {seg("Week starts on", s.weekStart, [[1, "Monday"], [0, "Sunday"]], (weekStart) => set({ weekStart }))}
      </div>
      <WorkforceSettings state={workforce} />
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
      <h2>Planner data</h2>
      <div className="card">
        <p>Your planner is kept on {thisComputer}. Agents with the Planner tool can read it and add to it; what they read goes to their model provider as part of the task. This app does not sync with LahLah OPC on other devices: move your team with the team file above.</p>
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
      <Updates auto={workforce.device.autoUpdate} setAuto={(autoUpdate) => void window.workforce.setDevice({ autoUpdate })} />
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
    </div>
  );
}
