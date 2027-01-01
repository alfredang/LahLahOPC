// The theme switch in the top bar (spec section 55): it sets the same setting as Company Setting ▸ General ▸ Theme.
import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import type { Settings } from "../shared/types";
import { otherTheme } from "../shared/workforce/companies";

const DARK = "(prefers-color-scheme: dark)";

export function ThemeButton({ theme, onPick }: { theme: Settings["theme"]; onPick(theme: Settings["theme"]): void }) {
  const [systemIsDark, setSystemIsDark] = useState(() => matchMedia(DARK).matches);
  useEffect(() => {
    const query = matchMedia(DARK), read = () => setSystemIsDark(query.matches);
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);
  const next = otherTheme(theme, systemIsDark), label = `Switch to the ${next} theme`;
  return (
    <button type="button" className="tb-btn theme" data-theme-button={next} aria-label={label} title={label} onClick={() => onPick(next)}>
      {next === "light" ? <Sun size={14} /> : <Moon size={14} />}
    </button>
  );
}
