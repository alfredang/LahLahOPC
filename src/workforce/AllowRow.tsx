// One entry of an agent's allow list (spec section 56): a switch, and Remove to take it off the list.
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Switch } from "./ui";

export function AllowRow({ label, hint, on, onSwitch, onRemove, tag, children }: { label: string; hint?: string; on: boolean; onSwitch(on: boolean): void; /** Left out for what cannot be taken off, such as a skill the agent learned. */ onRemove?(): void; /** Stands in the place of Remove, for a company default (spec section 69). */ tag?: string; children?: ReactNode }) {
  return (
    <div className="tool" data-allowed={label} data-on={on}>
      <div className="setting">
        <span>{label}{hint && <small>{hint}</small>}</span>
        <Switch label={label} title={on ? "Switched on" : "On the list, and switched off"} checked={on} onChange={onSwitch} />
        {tag && !onRemove && <span className="tag" data-default>{tag}</span>}
        {onRemove && <button type="button" className="icon" aria-label={`Remove ${label} from the list`} title="Take it off the list" onClick={onRemove}><X size={15} /></button>}
      </div>
      {children}
    </div>
  );
}
/** One thing that is not on the list. */
export function AddRow({ label, hint, disabled, onAdd }: { label: string; hint?: string; disabled?: boolean; onAdd(): void }) {
  return (
    <div className="setting" data-add={label}>
      <span>{label}{hint && <small>{hint}</small>}</span>
      <button type="button" className="btn slim" aria-label={`Add ${label}`} disabled={disabled} onClick={onAdd}>Add</button>
    </div>
  );
}
