import { Archive, CalendarDays, CalendarHeart, ChevronRight, Network, Search, Settings as Gear, Sun, X } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { parseEntry } from "../shared/parser";
import { TASK_SHOWS, addDays, isOverdue, itemsFor, searchItems, startOfDay, tasksFor, type TaskShow, type View } from "../shared/planner";
import type { Item, Kind, PlannerData } from "../shared/types";
import { Calendar } from "./Calendar";
import { Editor } from "./Editor";
import { ItemRow } from "./ItemRow";
import { SettingsView, useUpdate } from "./SettingsView";
import { ThemeButton } from "./ThemeButton";
import { when } from "./format";
import { AREA_VIEWS, CEO_VIEWS, COMPANY_VIEWS, PLUGIN_VIEWS, SCHEDULE_VIEWS, WORKFLOW_VIEWS, WORKFORCE_VIEWS, WORK_VIEWS, WorkforceScreen, WorkforceShell, type WorkforceView } from "./workforce/Workforce";
import { groupsOf } from "../shared/workforce/team";
import { optionInUse, optionState } from "../shared/workforce/aiChoice";
import { versionLabel } from "./platform";
import { CompanySwitch } from "./workforce/Companies";
import { GiveToTeam } from "./workforce/GiveToTeam";
import { TaskMarks, TaskPage } from "./workforce/TaskPage";
import { TaskExecutions } from "./workforce/TaskExecutions";
import { taskFacts, taskRuns } from "../shared/workforce/given";
import { AssistantButton, AssistantPanel, AssistantStrip, useAssistantOpen } from "./workforce/Assistant";
import { BuildTeam, TASKS_VIEWS, ViewSwitch, type TasksView } from "./workforce/Tasks";
import { useWorkforce } from "./workforce/ui";
import { useOpenedUpdates } from "./workforce/CeoUpdate";
import { jobsNow, unopenedToday, updateEntries } from "../shared/workforce/update";
import { goalsWaiting } from "../shared/workforce/goalLoop";

const views = [
  { type: "appointments", title: "Appointments", icon: CalendarHeart },
  { type: "today", title: "Today", icon: Sun },
  { type: "calendar", title: "Calendar", icon: CalendarDays },
  { type: "archive", title: "Archive", icon: Archive },
] as const;

const empty: Record<string, string> = {
  today: "No appointments today. Type below to add one.",
  appointments: "No appointments yet. Try “Lunch with Sam tomorrow at 1pm”.",
  all: "No tasks. Try “Prepare the launch poster by Friday”.",
  pinned: "No pinned tasks. Pin one to keep it here.",
  due: "No task is due today.",
  done: "Tasks you tick off are kept here.",
  archive: "Appointments you tick off are kept here.",
};

export function App() {
  const [data, setData] = useState<PlannerData | null>(null);
  const update = useUpdate();
  const [view, setView] = useState<View>({ type: "today" });
  // The Company or Workforce screen in front, or null while a planner view is.
  const [area, setArea] = useState<WorkforceView | null>("tasks");
  // Tasks: the view last picked (kept on this computer), a task to open it on, which tasks to list, and the one whose executions show.
  const [pickedView, setPickedView] = useState(() => TASKS_VIEWS.find(([v]) => v === localStorage.getItem("tasks.view"))?.[0] ?? "todo");
  const [tasksRun, setTasksRun] = useState<string | null>(null);
  const [show, setShow] = useState<TaskShow>("all");
  const [execOf, setExecOf] = useState("");
  /** The task whose own page is open (spec section 33). */
  const [openTask, setOpenTask] = useState("");
  // On the Human and Agent pages: the one group to show, or null for all of them.
  const [group, setGroup] = useState<string | null>(null);
  // What is folded in the sidebar: headings ("head:…"), Human and Agent. Kept on this computer.
  const [folded, setFolded] = useState<string[]>(() => (localStorage.getItem("side.folded") ?? "").split(",").filter(Boolean));
  const workforce = useWorkforce();
  // The AI assistant's panel (spec section 38): open or closed, kept on this computer.
  const [assistant, setAssistant] = useAssistantOpen();
  const openedUpdates = useOpenedUpdates();
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ item: Item; isNew: boolean } | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: PlannerData } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [draft, setDraft] = useState("");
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
    // An agent added a task or an appointment.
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
    // Light until the owner chooses (spec section 62); only System follows the computer.
    if (theme === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme === "dark" ? "dark" : "light";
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

  // A company that was just chosen starts on its profile (spec section 64).
  useEffect(() => { void window.workforce.startOnProfile().then((yes) => yes && openArea("company")); }, [openArea]);

  const fold = (id: string) => {
    const next = folded.includes(id) ? folded.filter((f) => f !== id) : [...folded, id];
    localStorage.setItem("side.folded", next.join(","));
    setFolded(next);
  };

  // Leaving the Tasks list closes the task's page.
  const onTasks = area === "tasks" && pickedView === "todo";
  useEffect(() => { if (!onTasks) setOpenTask(""); }, [onTasks]);

  if (!data || !workforce) return null;

  const change = (item: Item, patch: Partial<Item>, text?: string) =>
    commit({ ...data, items: data.items.map((i) => (i.id === item.id ? { ...i, ...patch } : i)) }, text);
  const toggle = (item: Item) =>
    change(item, { done: !item.done, doneAt: item.done ? null : Date.now() }, item.done ? "Restored" : item.kind === "task" ? "Done. It is under Done" : "Done. Moved to Archive");
  const remove = (item: Item) => commit({ ...data, items: data.items.filter((i) => i.id !== item.id) }, "Deleted");
  const blank = (patch: Partial<Item>): Item => ({
    id: crypto.randomUUID(), title: "", notes: "", kind: "task", date: null, done: false, pinned: false, priority: "none",
    listId: null, createdAt: Date.now(), doneAt: null, ...patch,
  });

  // Tasks holds tasks only and the CEO's diary appointments only (spec section 31): the page decides what a typed line becomes.
  const todo = area === "tasks" && pickedView === "todo";
  const kindHere: Kind | null = todo ? "task" : !area && ["appointments", "today", "calendar", "archive"].includes(view.type) ? "appointment" : null;
  const read = parseEntry(draft, new Date(now));
  const parsed = read && kindHere ? { ...read, kind: kindHere } : read;
  /** An appointment needs a time: without one, the form opens to ask for it. */
  const needsTime = (entry: { kind: Kind; date: number | null }) => entry.kind === "appointment" && entry.date === null;
  const capture = () => {
    if (!parsed) return;
    if (needsTime(parsed)) setEditing({ item: blank({ ...parsed, date: startOfDay(now) + 33 * 3_600_000 }), isNew: true });
    else commit({ ...data, items: [...data.items, blank(parsed)] }, `Added ${parsed.kind}: ${parsed.title}`);
    setDraft("");
  };

  const go = (v: View) => {
    setView(v);
    setArea(null);
    setQuery("");
  };
  const openGroup = area === "human" || area === "agent" ? groupsOf(workforce.team, area).find((g) => g.id === group) : undefined;
  const title = area ? openGroup?.name ?? AREA_VIEWS.find((v) => v.id === area)!.title : query ? "Search" : view.type === "settings" ? "Company Setting" : views.find((v) => v.type === view.type)?.title ?? "";
  const todos = tasksFor("all", data.items, now);
  const projects = (workforce.team.projects ?? []).filter((p) => !p.archived);
  const projectName = (i: Item) => (i.kind === "task" ? taskFacts(i, workforce).project ?? "No project" : undefined);
  const pageTask = todo ? data.items.find((i) => i.id === openTask && i.kind === "task") : undefined;
  const shown = query ? searchItems(data.items, projectName, query, kindHere ?? undefined) : todo ? tasksFor(show, data.items, now) : itemsFor(view, data.items, now);
  const rows = (items: Item[]) => (
    <ul className="rows">
      {items.map((i) => {
        const open = execOf === i.id;
        return (
          <Fragment key={i.id}>
            <ItemRow item={i} now={now} project={projectName(i)}
              marks={i.kind === "task" && <TaskMarks item={i} state={workforce} />}
              onEdit={i.kind === "task" ? () => setEditing({ item: i, isNew: false }) : undefined}
              team={i.kind === "task" && <>
                <button type="button" className="btn slim execs" data-executions aria-expanded={open} aria-label={`Executions of ${i.title}`} title={open ? "Hide the executions" : "Show every time this task was run"}
                  onClick={() => setExecOf(open ? "" : i.id)}>Executions<span className="count">{taskRuns(workforce.runs, i.id).length}</span></button>
                {!i.done && <GiveToTeam itemId={i.id} title={i.title} projectId={i.projectId} state={workforce} onError={(text) => setToast({ text })} />}
              </>}
              onToggle={() => toggle(i)} onPin={() => change(i, { pinned: !i.pinned })} onOpen={() => (i.kind === "task" ? setOpenTask(i.id) : setEditing({ item: i, isNew: false }))} />
            {open && i.kind === "task" && <li className="row-exec" data-executions-of={i.title}><TaskExecutions state={workforce} itemId={i.id} title={i.title} /></li>}
          </Fragment>
        );
      })}
    </ul>
  );
  const search = (
    <label className="search">
      <Search size={15} />
      <input ref={searchRef} aria-label="Search" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
      {query && <button className="icon" aria-label="Clear search" onClick={() => setQuery("")}><X size={14} /></button>}
    </label>
  );
  const plannerRow = ({ type, title, icon: Icon }: (typeof views)[number]) => {
    const count = type === "calendar" || type === "archive" ? 0 : itemsFor({ type }, data.items, now).length;
    return (
      <button key={type} className="nav" aria-current={!area && !query && view.type === type ? "page" : undefined} onClick={() => go({ type })}>
        <Icon size={16} />{title}{count > 0 && <span className="count">{count}</span>}
      </button>
    );
  };
  const areaRow = ({ id, title, icon: Icon }: (typeof AREA_VIEWS)[number]) => (
    <button key={id} className="nav" aria-current={area === id && !openGroup ? "page" : undefined} onClick={() => openArea(id)}>
      <Icon size={16} />{title}{id === "tasks" && todos.length > 0 && <span className="count">{todos.length}</span>}
      {id === "goal" && waiting > 0 && <span className="count" data-goals-waiting title="Goals that wait for you: a plan to approve, a report to review, or a problem">{waiting}</span>}
      {id === "providers" && aiTodo && <span className="tab-dot" role="img" aria-label="not connected yet" title="not connected yet" data-ai-dot />}
      {id === "update" && unread > 0 && <span className="count" data-unopened title="Today's entries you have not opened yet">{unread}</span>}
    </button>
  );
  const unread = unopenedToday(updateEntries(workforce.runs, jobsNow(workforce.team)), openedUpdates, now);
  const waiting = goalsWaiting(workforce.team.goalLoops, workforce.team.goals ?? []);
  const aiSetup = { defaultRunner: workforce.device.defaultRunner, defaultModel: workforce.device.defaultModel, secrets: workforce.secrets, subscriptions: workforce.subscriptions };
  const aiTodo = !optionState(optionInUse(aiSetup), aiSetup).ready;
  const newVersion = update.status === "ready" || update.status === "available";
  const onSettings = !area && !query && view.type === "settings";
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
    <div className={`titlebar${mac ? " mac" : ""}`} data-titlebar>LahLah OPC<ThemeButton theme={data.settings.theme} onPick={(theme) => commit({ ...data, settings: { ...data.settings, theme } })} /><AssistantButton open={assistant} onToggle={() => setAssistant(!assistant)} /></div>
    <div className={`app${assistant ? " with-assistant" : " with-strip"}`}>
      <nav className="side" aria-label="Views">
        <div className="wordmark">
          <span className="disc"><Network size={14} strokeWidth={2.6} /></span>LahLah OPC
        </div>
        <CompanySwitch name={workforce.team.company.name} onProfile={() => openArea("company")} />
        <div className="side-scroll">
        {heading("Company")}
        {unfolded("Company") && COMPANY_VIEWS.map(areaRow)}
        {/* Company Setting is the last row of Company (spec section 65). */}
        {unfolded("Company") && <button className="nav" data-settings-row aria-current={onSettings ? "page" : undefined} onClick={() => go({ type: "settings" })}><Gear size={16} />Company Setting{newVersion && <span className="tab-dot" role="img" aria-label="a new version" title="a new version" />}</button>}
        {heading("CEO")}
        {unfolded("CEO") && CEO_VIEWS.map(areaRow)}
        {/* The CEO's own diary: appointments, today and the calendar (spec section 36). */}
        {unfolded("CEO") && views.filter((v) => v.type !== "archive").map(plannerRow)}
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
        {heading("Work")}
        {unfolded("Work") && WORK_VIEWS.map(areaRow)}
        {unfolded("Work") && views.filter((v) => v.type === "archive").map(plannerRow)}
        {heading("Routines")}
        {unfolded("Routines") && SCHEDULE_VIEWS.map(areaRow)}
        {heading("Workflows")}
        {unfolded("Workflows") && WORKFLOW_VIEWS.map(areaRow)}
        {heading("Plugins")}
        {unfolded("Plugins") && PLUGIN_VIEWS.map(areaRow)}
        </div>
        <div className="version">{versionLabel}</div>
        {update.status === "ready" && <div className="update-note" role="status" data-update-note>New version {update.version} is available.</div>}
        {update.status === "ready" && <button className="btn primary update-ready" data-update-ready title={`New version ${update.version} is available. Restarting stops runs that are still going.`} onClick={() => void window.planner.update.install()}>Restart to update</button>}
      </nav>

      <main>
        <header>
          <h1>{title}</h1>
          {!area && !query && view.type === "appointments" && <button className="btn" onClick={() => setEditing({ item: blank({ kind: "appointment", date: startOfDay(now) + 33 * 3_600_000 }), isNew: true })}>New appointment</button>}
          {!area && view.type !== "settings" && search}
          {area === "tasks" && <ViewSwitch view={pickedView} onView={setTasksView} />}
        </header>
        {workforce.warning && area && <div className="notice" role="alert">{workforce.warning}</div>}
        {error && <div className="notice" role="alert">{error}<button className="icon" aria-label="Dismiss" onClick={() => setError(null)}><X size={14} /></button></div>}

        <section className="content">
          {pageTask ? (
            <TaskPage item={pageTask} state={workforce} now={now} onBack={() => setOpenTask("")} onEdit={() => setEditing({ item: pageTask, isNew: false })} onError={(text) => setToast({ text })} />
          ) : todo ? (
            <div className="wf">
              {workforce.team.members.length === 0 && <BuildTeam />}
              <div className="wf-bar">
                {TASK_SHOWS.map(([id, name]) => (
                  <button key={id} type="button" className="pill" data-task-show={id} aria-pressed={show === id && !query} onClick={() => { setShow(id); setQuery(""); }}>{name}<span className="count">{tasksFor(id, data.items, now).length}</span></button>
                ))}
                {search}
              </div>
              {shown.length ? rows(shown) : <p className="empty">{query ? "No matches." : empty[show === "today" ? "due" : show]}</p>}
            </div>
          ) : area ? <WorkforceScreen view={area} group={openGroup?.id ?? null} state={workforce} tasks={{ view: pickedView, run: tasksRun, onView: setTasksView }} /> : query || !["calendar", "settings", "appointments", "today"].includes(view.type) ? (
            shown.length ? rows(shown) : <p className="empty">{query ? "No matches." : empty[view.type]}</p>
          ) : view.type === "calendar" ? (
            <Calendar items={data.items.filter((i) => i.kind === "appointment")} now={now} weekStart={data.settings.weekStart} rows={rows}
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
              {parsed && <><b>{parsed.kind === "task" ? "Task" : "Appointment"}</b> {parsed.title}{parsed.date !== null && <span> · {when(parsed.date, now)}</span>}</>}
            </div>
            <div className="bar">
              <input ref={captureRef} autoFocus aria-label={kindHere === "task" ? "Add a task" : kindHere === "appointment" ? "Add an appointment" : "Add an item"} placeholder={kindHere === "task" ? "Prepare the launch poster by Friday" : "Lunch with Sam tomorrow at 1pm"} maxLength={500} value={draft} onChange={(e) => setDraft(e.target.value)} />
              <button type="button" className="btn" disabled={!parsed} onClick={() => { if (parsed) { setEditing({ item: blank(parsed), isNew: true }); setDraft(""); } }}>Details</button>
              <button className="btn primary" disabled={!parsed}>Add</button>
            </div>
          </form>
        )}
      </main>
      <AssistantPanel state={workforce} open={assistant} onClose={() => { setAssistant(false); document.querySelector<HTMLElement>("[data-assistant-button]")?.focus(); }} />
      {!assistant && <AssistantStrip onOpen={() => setAssistant(true)} />}

      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.undo && <button onClick={() => { commit({ ...toast.undo!, settings: { ...toast.undo!.settings, theme: data.settings.theme } }); setToast(null); }}>Undo</button>}
        </div>
      )}
      {editing && (
        <Editor item={editing.item} isNew={editing.isNew} projects={projects} onClose={() => setEditing(null)}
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
