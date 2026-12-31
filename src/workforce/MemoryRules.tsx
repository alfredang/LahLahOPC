// The rules for the memory (spec section 56): how long entries are kept, and the CEO's own words. One form for the
// company, on the Company Memory page, and the same for one agent.
import { useEffect, useState } from "react";
import { MEMORY_RULES_MAX, MONTH_CHOICES, SOON_DAYS, companyMonths, goingSoon, goneWith, monthsFor, monthsText } from "../../shared/workforce/memoryRules";
import type { Member, Team } from "../../shared/workforce/types";
import { attempt } from "./ui";

/** What the choice of the company's time is called in an agent's menu. */
const COMPANY = "company";
export const entries = (n: number) => (n === 1 ? "1 entry" : `${n} entries`);

export function MemoryRules({ team, member = null }: { team: Team; member?: Member | null }) {
  const rules = member ? member.memoryRules : team.memoryRules;
  const [text, setText] = useState(rules?.text ?? "");
  // A shorter time that deletes entries at once is asked first.
  const [asking, setAsking] = useState<{ months: number | null; gone: number } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => setText(rules?.text ?? ""), [rules?.text]);
  const id = member?.id ?? null, company = companyMonths(team);
  const now = member ? rules?.months : company;
  const choices = [...new Set([...MONTH_CHOICES, ...(now === undefined ? [] : [now])])].sort((a, b) => a - b);
  const setMonths = (months: number | null) => attempt(window.workforce.edit({ type: "memory.rules", id, months }), setError);
  const pick = (value: string) => {
    const months = value === COMPANY ? null : Number(value), gone = goneWith(team, id, months, Date.now());
    setError("");
    if (gone) setAsking({ months, gone });
    else { setAsking(null); void setMonths(months); }
  };
  const soon = member ? 0 : goingSoon(team, Date.now());
  const label = member ? "Rules for this agent's memory" : "Your own rules for the memory";
  return (
    <div className="memory-rules" data-memory-rules={member?.name ?? ""}>
      <label className="inline-pick">Delete old entries after
        <select className="field pick" value={asking ? String(asking.months ?? COMPANY) : now === undefined ? COMPANY : String(now)} onChange={(e) => pick(e.target.value)}>
          {member && <option value={COMPANY}>The company's rule ({company ? monthsText(company) : "never"})</option>}
          {choices.map((n) => <option key={n} value={n}>{monthsText(n)}</option>)}
        </select>
      </label>
      {asking && (
        <div className="sub" role="alert" data-rules-warning>
          <p>{entries(asking.gone)} {asking.gone === 1 ? "is" : "are"} older than {monthsText(asking.months ?? company)}. {asking.gone === 1 ? "It is" : "They are"} deleted now, and this cannot be undone.</p>
          <div className="buttons">
            <button type="button" className="btn danger" onClick={() => { void setMonths(asking.months); setAsking(null); }}>Delete {entries(asking.gone)}</button>
            <button type="button" className="btn" onClick={() => setAsking(null)}>Cancel</button>
          </div>
        </div>
      )}
      <label>{label}
        <textarea className="field" rows={2} maxLength={MEMORY_RULES_MAX} placeholder={member ? "e.g. Keep what customers told you about prices. Do not note small talk." : "e.g. Save decisions with their reason. Never save a customer's phone number."}
          value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {text.trim() !== (rules?.text ?? "") && <div className="buttons"><button type="button" className="btn primary" onClick={() => void attempt(window.workforce.edit({ type: "memory.rules", id, text }), setError)}>Save rules</button></div>}
      {!member && (
        <ul className="rules-list">
          <li>Every agent reads the company's memory before every task. Each agent also has its own, below.</li>
          <li>{company ? `Facts, preferences and commitments are deleted ${monthsText(company)} after they were saved. Saved again, their time starts again.` : "Nothing is deleted because of its age."}</li>
          <li>Instructions are never deleted by age, and neither is an entry you press Keep on. No agent can change or delete a kept entry.</li>
          <li>Agents follow the rules you write here whenever they save something.</li>
        </ul>
      )}
      {!member && soon > 0 && <p data-going-soon>{entries(soon)} {soon === 1 ? "goes" : "go"} in the next {SOON_DAYS} days. Press Keep on the ones that matter.</p>}
      {error && <p className="run-error" role="alert">{error}</p>}
    </div>
  );
}

/** An agent's rules, folded: most agents follow the company's. */
export function AgentMemoryRules({ team, member }: { team: Team; member: Member }) {
  const n = monthsFor(team, member);
  return (
    <details className="sub" data-agent-rules={member.name}>
      <summary><b>Rules for this memory</b> <small>{member.memoryRules?.months === undefined ? "The company's rule: " : ""}{n ? `deleted after ${monthsText(n)}` : "never deleted by age"}{member.memoryRules?.text ? ", and your own rules" : ""}</small></summary>
      <MemoryRules team={team} member={member} />
    </details>
  );
}
