// The companies on this computer (spec section 42): the switch under the wordmark, and the window that lists them.
import { useEffect, useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import type { CompaniesView } from "../../shared/bridge";
import { COMPANY_NAME_MAX, MAIN_COMPANY } from "../../shared/workforce/companies";
import { ConfirmButton } from "./ConfirmButton";
import { Modal, attempt } from "./ui";

function CompaniesWindow({ onClose }: { onClose(): void }) {
  const [view, setView] = useState<CompaniesView | null>(null);
  const [name, setName] = useState("");
  const [keepSetup, setKeepSetup] = useState(true);
  const [message, setMessage] = useState("");
  const [opening, setOpening] = useState(false);
  const load = () => void window.workforce.companies().then(setView);
  useEffect(load, []);
  const open = async (id: string) => {
    setOpening(true);
    if (await attempt(window.workforce.openCompany(id), setMessage)) setMessage("Opening the company. LahLah OPC starts again in a moment.");
    else setOpening(false);
  };
  return (
    <Modal title="Companies" onClose={onClose}>
      <div data-companies>
        <p>Each company has its own CEO, workforce, projects, tasks, memory, settings and API keys. One company is open at a time, and only its agents and scheduled jobs run.</p>
        <ul className="company-list">
          {view?.companies.map((c) => (
            <li key={c.id} data-company-row={c.name}>
              <strong>{c.name}</strong>
              {c.id === view.active ? <span className="tag">Open now</span> : (
                <span className="buttons">
                  <button type="button" className="btn" disabled={opening} onClick={() => void open(c.id)}>Open</button>
                  {c.id !== MAIN_COMPANY && <ConfirmButton label="Remove" onConfirm={async () => { if (await attempt(window.workforce.removeCompany(c.id), setMessage)) { setMessage(`Removed ${c.name}. Its files were moved to the folder “removed companies” in the app's data folder.`); load(); } }} />}
                </span>
              )}
            </li>
          ))}
        </ul>
        <form className="company-add" onSubmit={async (e) => {
          e.preventDefault();
          const id = await attempt(window.workforce.addCompany(name, keepSetup), setMessage);
          if (!id) return;
          setMessage(`Added ${name.trim()}. Press Open to set up its CEO and workforce.`);
          setName("");
          load();
        }}>
          <label className="stack">New company<input className="field" maxLength={COMPANY_NAME_MAX} placeholder="Name of the company" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="inline"><input type="checkbox" checked={keepSetup} onChange={(e) => setKeepSetup(e.target.checked)} /> Use the AI model keys and default model of the open company</label>
          <footer>
            <span className="problem" role="status" data-companies-message>{message}</span>
            <button type="button" className="btn" onClick={onClose}>Close</button>
            <button className="btn primary" disabled={!name.trim() || opening}>Add company</button>
          </footer>
        </form>
      </div>
    </Modal>
  );
}

/** Under the wordmark: the open company's name. A press lists the companies. */
export function CompanySwitch({ name }: { name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="company-switch" data-company-switch title="Companies: open another one or add one" onClick={() => setOpen(true)}>
        <span>{name.trim() || "My company"}</span><ChevronsUpDown size={14} />
      </button>
      {open && <CompaniesWindow onClose={() => setOpen(false)} />}
    </>
  );
}

/** The same window from a button on Company Profile. */
export function CompaniesButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" data-companies-open onClick={() => setOpen(true)}>Companies…</button>
      {open && <CompaniesWindow onClose={() => setOpen(false)} />}
    </>
  );
}
