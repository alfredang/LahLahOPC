import { Check, Pencil, Pin, Video } from "lucide-react";
import type { ReactNode } from "react";
import { isOverdue } from "../shared/planner";
import type { Item } from "../shared/types";
import { firstLink, isMeeting, when } from "./format";

interface Props {
  item: Item;
  now: number;
  /** The project a task belongs to. */
  project?: string;
  /** A task's status and assignee (spec section 33). */
  marks?: ReactNode;
  /** What the team does with it. */
  team?: ReactNode;
  /** A word before the row, such as Task on the CEO's diary (spec section 72). */
  tag?: string;
  /** A task opens its page on a click, so editing it is this button. */
  onEdit?(): void;
  onToggle(): void;
  onPin(): void;
  onOpen(): void;
}

export function ItemRow({ item, now, project, marks, team, tag, onToggle, onPin, onOpen, onEdit }: Props) {
  const link = firstLink(item.notes);
  return (
    <li className={item.done ? "row done" : "row"}>
      {tag && <span className="tag row-tag" data-row-tag>{tag}</span>}
      <button className="check" role="checkbox" aria-checked={item.done} aria-label={`Done: ${item.title}`} onClick={onToggle}>{item.done && <Check size={13} strokeWidth={3} />}</button>
      <button className="body" onClick={onOpen}>
        <span className="title">{item.title}</span>
        <span className="meta">
          {item.date !== null && <span className={isOverdue(item, now) ? "late" : undefined}>{when(item.date, now)}</span>}
          {item.kind === "appointment" && <span>Appointment</span>}
          {item.priority !== "none" && <span className={`prio ${item.priority}`}>{item.priority[0].toUpperCase() + item.priority.slice(1)}</span>}
          {project && <span data-project>{project}</span>}
          {item.notes && <span className="clip">{item.notes}</span>}
        </span>
      </button>
      {marks}
      {team}
      {link && isMeeting(link) && !item.done && <button className="btn" onClick={() => void window.planner.openLink(link)}><Video size={14} />Join</button>}
      {onEdit && <button className="icon" aria-label={`Edit: ${item.title}`} title="Edit" onClick={onEdit}><Pencil size={15} /></button>}
      <button className={item.pinned ? "icon on" : "icon"} aria-pressed={item.pinned} aria-label={item.pinned ? "Unpin" : "Pin"} title={item.pinned ? "Unpin" : "Pin"} onClick={onPin}><Pin size={15} /></button>
    </li>
  );
}
