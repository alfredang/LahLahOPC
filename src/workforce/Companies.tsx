// The companies on this computer (spec sections 42 and 50): the menu under the wordmark, the window that lists them, and
// New company and Remove company on Company Profile (section 64).
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronsUpDown, Plus, Trash2 } from "lucide-react";
import type { CompaniesView, Result } from "../../shared/bridge";
import { COMPANY_NAME_MAX, MAIN_COMPANY, ownCompanies, sampleEntry } from "../../shared/workforce/companies";
import { SAMPLES } from "../../shared/workforce/templates";
import { ConfirmButton } from "./ConfirmButton";
import { Modal, attempt } from "./ui";

/** The list, what can be done with it, and what to say about it. */
export function useCompanies(name: string) {
  const [view, setView] = useState<CompaniesView | null>(null);
  const [message, setMessage] = useState("");
  const [opening, setOpening] = useState(false);
  const load = () => void window.workforce.companies().then(setView);
  useEffect(load, [name]);
  const open = async (id: string) => {
    setOpening(true);
    if (await attempt(window.workforce.openCompany(id), setMessage)) setMessage("Opening the company. LahLah OPC starts again in a moment.");
    else setOpening(false);
  };
  /** A sample company opens as a company of its own (spec section 42), already filled. */
  const openSample = async (sample: string, called: string) => {
    setOpening(true);
    if (await attempt(window.workforce.openSample(sample), setMessage)) setMessage(`Opening ${called}. LahLah OPC starts again in a moment.`);
    else setOpening(false);
  };
  const add = async (called: string, keepSetup: boolean) => {
    const id = await attempt(window.workforce.addCompany(called, keepSetup), setMessage);
    if (id) load();
    return id;
  };
  const remove = async (id: string, called: string) => {
    if (!(await attempt(window.workforce.removeCompany(id), setMessage))) return;
    setMessage(`Removed ${called}. Its files were moved to the folder “removed companies” in the app's data folder.`);
    load();
  };
  const removeOpen = async (called: string) => {
    setOpening(true);
    if (await attempt(window.workforce.removeOpenCompany(), setMessage)) setMessage(`Removing ${called}. LahLah OPC starts again in a moment.`);
    else setOpening(false);
  };
  return { view, message, setMessage, opening, open, openSample, add, remove, removeOpen };
}
type Companies = ReturnType<typeof useCompanies>;

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase() || "?";

function CompanyRows({ all }: { all: Companies }) {
  return (
    <ul className="company-list">
      {all.view?.companies.map((c) => {
        const now = c.id === all.view?.active;
        return (
          <li key={c.id} data-company-row={c.name} className={now ? "now" : undefined}>
            <span className="company-mark" aria-hidden>{initials(c.name)}</span>
            <strong title={c.name}>{c.name}</strong>
            {c.sample && <span className="tag">Sample</span>}
            {now ? <span className="tag good">Open now</span> : (
              <span className="buttons">
                <button type="button" className="btn slim" disabled={all.opening} onClick={() => void all.open(c.id)}>Open</button>
                {c.id !== MAIN_COMPANY && <ConfirmButton label="Remove" onConfirm={() => void all.remove(c.id, c.name)} />}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function AddCompany({ all, onClose, closeLabel }: { all: Companies; onClose(): void; closeLabel: string }) {
  const [name, setName] = useState("");
  const [keepSetup, setKeepSetup] = useState(true);
  return (
    <form className="company-add" onSubmit={async (e) => {
      e.preventDefault();
      const id = await all.add(name, keepSetup);
      if (!id) return;
      all.setMessage(`Added ${name.trim()}. Press Open to set up its CEO and workforce.`);
      setName("");
    }}>
      <label className="stack">New company<input className="field" autoFocus maxLength={COMPANY_NAME_MAX} placeholder="Name of the company" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="inline"><input type="checkbox" checked={keepSetup} onChange={(e) => setKeepSetup(e.target.checked)} /> Use the AI model keys and default model of the open company</label>
      <footer>
        <span className="problem" role="status" data-companies-message>{all.message}</span>
        <button type="button" className="btn" onClick={onClose}>{closeLabel}</button>
        <button className="btn primary" disabled={!name.trim() || all.opening}>Add company</button>
      </footer>
    </form>
  );
}

function CompaniesWindow({ name, onClose }: { name: string; onClose(): void }) {
  const all = useCompanies(name);
  return (
    <Modal title="Companies" onClose={onClose}>
      <div data-companies>
        <p>Each company has its own CEO, workforce, projects, tasks, memory, settings and API keys. One company is open at a time, and only its agents and scheduled jobs run.</p>
        <CompanyRows all={all} />
        <AddCompany all={all} onClose={onClose} closeLabel="Close" />
      </div>
    </Modal>
  );
}

/** Under the wordmark: the open company's name. A press drops down your companies and the sample companies; choosing one opens it. */
export function CompanySwitch({ name, onProfile }: { name: string; onProfile(): void }) {
  const [menu, setMenu] = useState(false);
  const [managing, setManaging] = useState(false);
  const [view, setView] = useState<CompaniesView | null>(null);
  const [message, setMessage] = useState("");
  const [opening, setOpening] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => { setMenu(false); setMessage(""); };

  useEffect(() => {
    if (!menu) return;
    void window.workforce.companies().then(setView);
    const outside = (e: PointerEvent) => { if (!holder.current?.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menu]);
  // The keyboard starts at the open company.
  useEffect(() => {
    if (menu && view) (holder.current?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]') ?? holder.current?.querySelector<HTMLElement>('[role^="menuitem"]'))?.focus();
  }, [menu, view]);

  const keys = (e: KeyboardEvent) => {
    if (!menu) return;
    if (e.key === "Escape") { e.preventDefault(); close(); button.current?.focus(); return; }
    if (e.key === "Tab") { close(); return; }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const rows = [...(holder.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : e.key === "ArrowDown" ? (at + 1) % rows.length : (at <= 0 ? rows.length : at) - 1;
    rows[to]?.focus();
  };
  const choose = async (label: string, isOpen: boolean, call: () => Promise<Result>) => {
    if (isOpen) { close(); onProfile(); return; }
    if (opening) return;
    setOpening(true);
    if (await attempt(call(), setMessage)) setMessage(`Opening ${label}. LahLah OPC starts again in a moment.`);
    else setOpening(false);
  };
  const row = (key: string, label: string, isOpen: boolean, call: () => Promise<Result>, hint?: string) => (
    <button key={key} type="button" role="menuitemradio" aria-checked={isOpen} title={hint} data-company-pick={label} aria-disabled={opening} onClick={() => void choose(label, isOpen, call)}>
      <span>{label}</span>{isOpen && <Check size={14} />}
    </button>
  );
  const own = view ? ownCompanies(view.companies, SAMPLES.map((x) => x.id)) : [];

  return (
    <div className="company-holder" ref={holder} onKeyDown={keys}>
      <button ref={button} type="button" className="company-switch" data-company-switch aria-haspopup="menu" aria-expanded={menu} title="Open another company or a sample company" onClick={() => (menu ? close() : setMenu(true))}>
        <span>{name.trim() || "My company"}</span><ChevronsUpDown size={14} />
      </button>
      {menu && view && (
        <div className="menu company-menu" role="menu" aria-label="Companies">
          {own.length > 0 && (
            <div role="group" aria-label="Your companies">
              <small aria-hidden="true">Your companies</small>
              {own.map((c) => row(c.id, c.name, c.id === view.active, () => window.workforce.openCompany(c.id)))}
            </div>
          )}
          <div role="group" aria-label="Sample companies">
            <small aria-hidden="true">Sample companies</small>
            {SAMPLES.map((x) => row(x.id, x.title, sampleEntry(view.companies, x.id)?.id === view.active, () => window.workforce.openSample(x.id), `${x.title}, ${x.summary}. It opens as a company of its own; yours stays as it is.`))}
          </div>
          <button type="button" role="menuitem" onClick={() => { close(); setManaging(true); }}><span>Add or manage companies…</span></button>
          <p role="status" data-company-menu-message>{message}</p>
        </div>
      )}
      {managing && <CompaniesWindow name={name} onClose={() => setManaging(false)} />}
    </div>
  );
}

/** At the top of Company Profile (spec section 64): New company and, beside it, Remove company for the open one. */
export function CompanyActions({ all, name }: { all: Companies; name: string }) {
  const [asking, setAsking] = useState<"new" | "remove" | null>(null);
  const [called, setCalled] = useState("");
  const [keepSetup, setKeepSetup] = useState(true);
  const [busy, setBusy] = useState(false);
  const first = !all.view || all.view.active === MAIN_COMPANY;
  const open = name.trim() || "this company";
  const shut = () => { setAsking(null); setCalled(""); all.setMessage(""); };
  return (
    <section className="company-actions" data-company-actions>
      <div className="buttons">
        <button type="button" className="btn slim" data-company-new aria-expanded={asking === "new"} onClick={() => (asking === "new" ? shut() : setAsking("new"))}><Plus size={14} />New company</button>
        {/* The span keeps the hint when the button cannot be pressed. */}
        <span title={first ? "The first company cannot be removed." : undefined}>
          <button type="button" className="btn slim danger" data-company-remove disabled={first || all.opening} onClick={() => setAsking("remove")}><Trash2 size={14} />Remove company</button>
        </span>
      </div>
      {asking === "new" && (
        <form className="card company-add" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const id = await all.add(called, keepSetup);
          setBusy(false);
          // A new company is chosen at once, and starts on its profile.
          if (id) await all.open(id);
        }}>
          <label className="stack">New company<input className="field" autoFocus maxLength={COMPANY_NAME_MAX} placeholder="Name of the company" value={called} onChange={(e) => setCalled(e.target.value)} /></label>
          <label className="inline"><input type="checkbox" checked={keepSetup} onChange={(e) => setKeepSetup(e.target.checked)} /> Use the AI model keys and default model of the open company</label>
          <footer>
            <button type="button" className="btn" onClick={shut}>Cancel</button>
            <button className="btn primary" disabled={!called.trim() || busy || all.opening}>Add company</button>
          </footer>
        </form>
      )}
      {asking === "remove" && !first && (
        <div className="card asking" data-company-removing>
          <p>Remove <strong>{open}</strong>? Its CEO, workforce, projects, tasks, memory and settings leave the app, and the first company opens. The files are kept in the folder “removed companies” in the app's data folder.</p>
          <div className="buttons">
            <button type="button" className="btn danger" data-company-remove-yes disabled={all.opening} onClick={() => void all.removeOpen(open)}>Remove {open}</button>
            <button type="button" className="btn" onClick={shut}>Cancel</button>
          </div>
        </div>
      )}
      {all.message && <p role="status" data-company-others-message>{all.message}</p>}
    </section>
  );
}
