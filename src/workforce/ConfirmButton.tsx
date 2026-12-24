import { useEffect, useState } from "react";

/** A delete button that asks once more in place: the second press within a few seconds does it. */
export function ConfirmButton({ label, onConfirm }: { label: string; onConfirm(): void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 5000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button type="button" className="btn danger" onClick={() => { if (armed) onConfirm(); setArmed(!armed); }}>
      {armed ? "Press again to confirm" : label}
    </button>
  );
}
