import { Archive, CalendarDays, CalendarHeart, ChevronRight, List as ListIcon, Network, Plus, Search, Settings as Gear, Sun, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { parseEntry } from "../shared/parser";
import { addDays, isOverdue, itemsFor, searchItems, startOfDay, type View } from "../shared/planner";
import type { Item, List, PlannerData } from "../shared/types";
import { Calendar } from "./Calendar";
import { Editor } from "./Editor";
import { ItemRow } from "./ItemRow";
import { SettingsView } from "./SettingsView";
import { when } from "./format";
import { AREA_VIEWS, COMPANY_VIEWS, PLUGIN_VIEWS, SCHEDULE_VIEWS, WORKFORCE_VIEWS, WORK_VIEWS, WorkforceScreen, WorkforceShell, type WorkforceView } from "./workforce/Workforce";
import { groupsOf } from "../shared/workforce/team";
import { versionLabel } from "./platform";
import { GiveToTeam } from "./workforce/GiveToTeam";
import { BuildTeam, TASKS_VIEWS, ViewSwitch, type TasksView } from "./workforce/Tasks";
import { useWorkforce } from "./workforce/ui";
import { useOpenedUpdates } from "./workforce/CeoUpdate";
import { unopenedToday, updateEntries } from "../shared/workforce/update";

const views = [
  { type: "appointments", title: "Appointments", icon: CalendarHeart },
  { type: "today", title: "Today", icon: Sun },
  { type: "calendar", title: "Calendar", icon: CalendarDays },
  { type: "archive", title: "Archive", icon: Archive },
] as const;

const empty: Record<string, string> = {
  today: "Nothing due today. Type below to add something.",
  appointments: "No appointments yet. Try “Lunch with Sam tomorrow at 1pm”.",
  tasks: "No to-dos. Try “Buy printer paper”.",
  pinned: "No pinned to-dos. Pin one to keep it here.",
  archive: "Items you tick off are kept here.",
  list: "This list has no open items. Type below to add to it.",
};

export function App() {
  const [data, setData] = useState<PlannerData | null>(null);
  const [view, setView] = useState<View>({ type: "today" });
  // The Company or Workforce screen in front, or null while a planner view is.
  const [area, setArea] = useState<WorkforceView | null>("tasks");
  // Tasks: the view last picked (kept on this computer), a task to open it on, and which to-dos to list.
  const [pickedView, setPickedView] = useState(() => TASKS_VIEWS.find(([v]) => v === localStorage.getItem("tasks.view"))?.[0] ?? "todo");
  const [tasksRun, setTasksRun] = useState<string | null>(null);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  // On the Human and Agent pages: the one group to show, or null for all of them.
  const [group, setGroup] = useState<string | null>(null);
  // What is folded in the sidebar: headings ("head:…"), Human and Agent. Kept on this computer.
  const [folded, setFolded] = useState<string[]>(() => (localStorage.getItem("side.folded") ?? "").split(",").filter(Boolean));
  const workforce = useWorkforce();
  const openedUpdates = useOpenedUpdates();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ item: Item; isNew: boolean } | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: PlannerData } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [draft, setDraft] = useState("");
  const [newList, setNewList] = useState<string | null>(null);
  const captureRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const latest = useRef<PlannerData | null>(null);

  const commit = useCallback((next: PlannerData, text?: string) => {
    const before = latest.current;
    latest.current = next;
    setData(next);
    if (text) setToast({ text, undo: before ?? undefined });
    window.planner.save(next).then(
      () => setError(null),
      () => setError("Your last change could not be saved. Check that the disk is not full."),
    );
  }, []);

  useEffect(() => {
    void window.planner.load().then(({ data, warning }) => {
      latest.current = data;
      setData(data);
      setError(warning);
    });
    // An agent added a to-do or an appointment.
    const off = window.planner.onChanged((data) => {
      latest.current = data;
      setData(data);
    });
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearInterval(t);
      off();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  const theme = data?.settings.theme;
  useEffect(() => {
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || document.querySelector("dialog[open]")) return;
      if (e.key === "n") captureRef.current?.focus();
      else if (e.key === "f") searchRef.current?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const setTasksView = useCallback((v: TasksView, run: string | null = null) => {
    localStorage.setItem("tasks.view", v);
    setPickedView(v);
    setTasksRun(run);
    setQuery("");
  }, []);
  /** `sub` is a group on Human and Agent, and a view on Tasks. */
  const openArea = useCallback((name: string, sub: string | null = null, run: string | null = null) => {
    if (name === "tasks" && sub) setTasksView(sub as TasksView, run);
    setGroup(name === "tasks" ? null : sub);
    if (name === "settings") setView({ type: "settings" });
    setArea(name === "settings" ? null : (name as WorkforceView));
    setQuery("");
  }, [setTasksView]);

  const fold = (id: string) => {
    const next = folded.includes(id) ? folded.filter((f) => f !== id) : [...folded, id];
    localStorage.setItem("side.folded", next.join(","));
    setFolded(next);
  };

  if (!data || !workforce) return null;

  const change = (item: Item, patch: Partial<Item>, text?: string) =>
    commit({ ...data, items: data.items.map((i) => (i.id === item.id ? { ...i, ...patch } : i)) }, text);
  const toggle = (item: Item) =>
    change(item, { done: !item.done, doneAt: item.done ? null : Date.now() }, item.done ? "Restored" : "Done. Moved to Archive");
  const remove = (item: Item) => commit({ ...data, items: data.items.filter((i) => i.id !== item.id) }, "Deleted");
  const blank = (patch: Partial<Item>): Item => ({
    id: crypto.randomUUID(), title: "", notes: "", kind: "task", date: null, done: false, pinned: false, priority: "none",
    listId: !area && view.type === "list" ? view.id : null, createdAt: Date.now(), doneAt: null, ...patch,
  });

  const parsed = parseEntry(draft, new Date(now));
  const capture = () => {
    const entry = parseEntry(draft);
    if (!entry) return;
    commit({ ...data, items: [...data.items, blank(entry)] }, `Added ${entry.kind === "task" ? "to-do" : "appointment"}: ${entry.title}`);
    setDraft("");
  };

  const go = (v: View) => {
    setView(v);
    setArea(null);
    setQuery("");
  };
  const addList = () => {
    const name = newList?.trim();
    setNewList(null);
    if (!name) return;
    const list: List = { id: crypto.randomUUID(), name };
    commit({ ...data, lists: [...data.lists, list] });
    go({ type: "list", id: list.id });
  };
  const deleteList = (list: List) => {
    commit(
      { ...data, lists: data.lists.filter((l) => l.id !== list.id), items: data.items.map((i) => (i.listId === list.id ? { ...i, listId: null } : i)) },
      `Deleted the list ${list.name}. Its items were kept`,
    );
    openArea("tasks", "todo");
  };

  const currentList = view.type === "list" ? data.lists.find((l) => l.id === view.id) : undefined;
  const openGroup = area === "human" || area === "agent" ? groupsOf(workforce.team, area).find((g) => g.id === group) : undefined;
  const title = area ? openGroup?.name ?? AREA_VIEWS.find((v) => v.id === area)!.title : query ? "Search" : view.type === "settings" ? "Settings" : currentList?.name ?? views.find((v) => v.type === view.type)?.title ?? "";
  const todo = area === "tasks" && pickedView === "todo";
  const todos = itemsFor({ type: "tasks" }, data.items, now);
  const pinned = todos.filter((i) => i.pinned);
  const shown = query ? searchItems(data.items, data.lists, query) : todo ? (pinnedOnly ? pinned : todos) : itemsFor(view, data.items, now);
  const rows = (items: Item[]) => (
    <ul className="rows">
      {items.map((i) => (
        <ItemRow key={i.id} item={i} now={now} list={data.lists.find((l) => l.id === i.listId)?.name}
          team={i.kind === "task" && !i.done && <GiveToTeam itemId={i.id} title={i.title} state={workforce} onError={(text) => setToast({ text })} />}
          onToggle={() => toggle(i)} onPin={() => change(i, { pinned: !i.pinned })} onOpen={() => setEditing({ item: i, isNew: false })} />
      ))}
    </ul>
  );

  const search = (
    <label className="search">
      <Search size={15} />
      <input ref={searchRef} aria-label="Search" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
      {query && <button className="icon" aria-label="Clear search" onClick={() => setQuery("")}><X size={14} /></button>}
    </label>
  );
  const areaRow = ({ id, title, icon: Icon }: (typeof AREA_VIEWS)[number]) => (
    <button key={id} className="nav" aria-current={area === id && !openGroup ? "page" : undefined} onClick={() => openArea(id)}>
      <Icon size={16} />{title}{id === "tasks" && todos.length > 0 && <span className="count">{todos.length}</span>}
      {id === "update" && unread > 0 && <span className="count" data-unopened title="Today's entries you have not opened yet">{unread}</span>}
    </button>
  );
  const unread = unopenedToday(updateEntries(workforce.runs), openedUpdates, now);
  const mac = window.planner.platform === "darwin";
  const unfolded = (name: string) => !folded.includes(`head:${name}`);
  const heading = (name: string, extra?: ReactNode) => (
    <div className="side-head">
      <button className="side-name" aria-expanded={unfolded(name)} onClick={() => fold(`head:${name}`)}>{name}<ChevronRight size={14} /></button>
      {extra}
    </div>
  );

  return (
    <WorkforceShell state={workforce} go={openArea}>
    <div className={`titlebar${mac ? " mac" : ""}`} data-titlebar>LahLah OPC</div>
    <div className="app">
      <nav className="side" aria-label="Views">
        <div className="wordmark">
          <span className="disc"><Network size={14} strokeWidth={2.6} /></span>LahLah OPC
        </div>
        <div className="side-scroll">
        {heading("Company")}
        {unfolded("Company") && COMPANY_VIEWS.map(areaRow)}
        {heading("Work")}
        {unfolded("Work") && WORK_VIEWS.map(areaRow)}
        {heading("Workforce")}
        {unfolded("Workforce") && WORKFORCE_VIEWS.map((v) => {
          const groups = v.id === "human" || v.id === "agent" ? groupsOf(workforce.team, v.id) : [];
          const open = !folded.includes(v.id);
          return (
            <Fragment key={v.id}>
              {groups.length === 0 ? areaRow(v) : (
                <div className="nav-fold">
                  {areaRow(v)}
                  <button className="icon" aria-expanded={open} aria-label={`${v.title} groups`} title={open ? "Hide groups" : "Show groups"} onClick={() => fold(v.id)}><ChevronRight size={14} /></button>
                </div>
              )}
              {open && groups.map((g) => (
                <button key={g.id} className="nav nav-child" data-side-group={g.name} aria-current={area === v.id && group === g.id ? "page" : undefined} onClick={() => openArea(v.id, g.id)}><span className="clip">{g.name}</span></button>
              ))}
            </Fragment>
          );
        })}
        {heading("Plugins")}
        {unfolded("Plugins") && PLUGIN_VIEWS.map(areaRow)}
        {heading("Schedules")}
        {unfolded("Schedules") && SCHEDULE_VIEWS.map(areaRow)}
        {unfolded("Schedules") && views.map(({ type, title, icon: Icon }) => {
          const count = type === "calendar" || type === "archive" ? 0 : itemsFor({ type }, data.items, now).length;
          return (
            <button key={type} className="nav" aria-current={!area && !query && view.type === type ? "page" : undefined} onClick={() => go({ type })}>
              <Icon size={16} />{title}{count > 0 && <span className="count">{count}</span>}
            </button>
          );
        })}
        {heading("Lists", <button className="icon" aria-label="New list" title="New list of to-dos and appointments" onClick={() => { if (!unfolded("Lists")) fold("head:Lists"); setNewList(""); }}><Plus size={15} /></button>)}
        {unfolded("Lists") && <div className="lists">
          {data.lists.map((l) => (
            <button key={l.id} className="nav" aria-current={!area && !query && view.type === "list" && view.id === l.id ? "page" : undefined} onClick={() => go({ type: "list", id: l.id })}>
              <ListIcon size={16} /><span className="clip">{l.name}</span>
              <span className="count">{itemsFor({ type: "list", id: l.id }, data.items, now).length || ""}</span>
            </button>
          ))}
          {newList !== null && (
            <input className="field" autoFocus aria-label="List name" placeholder="List name" maxLength={80} value={newList}
              onChange={(e) => setNewList(e.target.value)} onBlur={addList}
              onKeyDown={(e) => {
                if (e.key === "Enter") addList();
                if (e.key === "Escape") setNewList(null);
              }} />
          )}
        </div>}
        </div>
        <button className="nav" aria-current={!area && !query && view.type === "settings" ? "page" : undefined} onClick={() => go({ type: "settings" })}><Gear size={16} />Settings</button>
        <div className="version">{versionLabel}</div>
      </nav>

      <main>
        <header>
          <h1>{title}</h1>
          {currentList && !query && !area && <button className="btn" onClick={() => deleteList(currentList)}>Delete list</button>}
          {!area && !query && view.type === "appointments" && <button className="btn" onClick={() => setEditing({ item: blank({ kind: "appointment", date: startOfDay(now) + 33 * 3_600_000 }), isNew: true })}>New appointment</button>}
          {!area && view.type !== "settings" && search}
          {area === "tasks" && <ViewSwitch view={pickedView} onView={setTasksView} />}
        </header>
        {workforce.warning && area && <div className="notice" role="alert">{workforce.warning}</div>}
        {error && <div className="notice" role="alert">{error}<button className="icon" aria-label="Dismiss" onClick={() => setError(null)}><X size={14} /></button></div>}

        <section className="content">
          {todo ? (
            <div className="wf">
              {workforce.team.members.length === 0 && <BuildTeam />}
              <div className="wf-bar">
                {([[false, "All tasks", todos.length], [true, "Pinned tasks", pinned.length]] as const).map(([only, name, count]) => (
                  <button key={name} type="button" className="pill" aria-pressed={pinnedOnly === only && !query} onClick={() => { setPinnedOnly(only); setQuery(""); }}>{name}<span className="count">{count}</span></button>
                ))}
                {search}
              </div>
              {shown.length ? rows(shown) : <p className="empty">{query ? "No matches." : empty[pinnedOnly ? "pinned" : "tasks"]}</p>}
            </div>
          ) : area ? <WorkforceScreen view={area} group={openGroup?.id ?? null} state={workforce} tasks={{ view: pickedView, run: tasksRun, onView: setTasksView }} /> : query || !["calendar", "settings", "appointments", "today"].includes(view.type) ? (
            shown.length ? rows(shown) : <p className="empty">{query ? "No matches." : empty[view.type]}</p>
          ) : view.type === "calendar" ? (
            <Calendar items={data.items} now={now} weekStart={data.settings.weekStart} rows={rows}
              onAdd={(day) => setEditing({ item: blank({ kind: "appointment", date: day + 9 * 3_600_000 }), isNew: true })} />
          ) : view.type === "settings" ? (
            <SettingsView data={data} commit={commit} workforce={workforce} />
          ) : shown.length ? (
            groupByDay(shown, now).map(([label, items]) => (
              <div key={label}><h2 className={label === "Overdue" ? "late" : undefined}>{label}</h2>{rows(items)}</div>
            ))
          ) : (
            <p className="empty">{empty[view.type]}</p>
          )}
        </section>

        {(todo || (view.type !== "settings" && !area)) && (
          <form className="capture" onSubmit={(e) => { e.preventDefault(); capture(); }}>
            <div className="preview" aria-live="polite">
              {parsed && <><b>{parsed.kind === "task" ? "To-do" : "Appointment"}</b> {parsed.title}{parsed.date !== null && <span> · {when(parsed.date, now)}</span>}</>}
            </div>
            <div className="bar">
              <input ref={captureRef} autoFocus aria-label="Add an item" placeholder="Lunch with Sam tomorrow at 1pm" maxLength={500} value={draft} onChange={(e) => setDraft(e.target.value)} />
              <button type="button" className="btn" disabled={!parsed} onClick={() => { if (parsed) { setEditing({ item: blank(parsed), isNew: true }); setDraft(""); } }}>Details</button>
              <button className="btn primary" disabled={!parsed}>Add</button>
            </div>
          </form>
        )}
      </main>

      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.undo && <button onClick={() => { commit(toast.undo!); setToast(null); }}>Undo</button>}
        </div>
      )}
      {editing && (
        <Editor item={editing.item} isNew={editing.isNew} lists={data.lists} onClose={() => setEditing(null)}
          onDelete={() => { remove(editing.item); setEditing(null); }}
          onSave={(item) => {
            if (editing.isNew) commit({ ...data, items: [...data.items, item] }, `Added ${item.title}`);
            else change(item, item);
            setEditing(null);
          }} />
      )}
    </div>
    </WorkforceShell>
  );
}

function groupByDay(items: Item[], now: number): [string, Item[]][] {
  const today = startOfDay(now);
  const groups = new Map<string, Item[]>();
  for (const i of items) {
    const day = startOfDay(i.date!);
    const label = day < today || (isOverdue(i, now) && day === today) ? "Overdue"
      : day === today ? "Today"
      : day === addDays(today, 1) ? "Tomorrow"
      : new Date(day).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: new Date(day).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric" });
    groups.set(label, [...(groups.get(label) ?? []), i]);
  }
  return [...groups].sort(([a], [b]) => Number(b === "Overdue") - Number(a === "Overdue"));
}
