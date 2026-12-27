import { useState } from "react";
import type { WorkforceState } from "../shared/bridge";
import type { PlannerData, Settings } from "../shared/types";
import { thisComputer, tray, versionLabel } from "./platform";
import { AiModels, WorkforceSettings } from "./workforce/WorkforceSettings";

const site = "https://www.tertiaryinfotech.com";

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
        <p>Reminders appear while LahLah OPC is open, minimised or in the {tray}. A to-do reminds you when it is due.</p>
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
