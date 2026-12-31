// The question an agent's tool call waits on when it may send, change or delete something. It is not a
// dialog: it must not catch a key press meant for something else.
import type { WorkforceState } from "../../shared/bridge";

export function Asks({ state }: { state: WorkforceState }) {
  const ask = state.asks[0];
  if (!ask) return null;
  const answer = (a: "once" | "always" | "no") => void window.workforce.answerAsk(ask.id, a);
  // Replacing a file is asked each time: there is no "always" (spec section 57).
  if (ask.replaces) return (
    <section className="ask-box" role="alert" aria-label="Waiting for your yes" data-ask={ask.tool} key={ask.id}>
      <h2>{ask.agent} wants to replace {ask.replaces}</h2>
      <p>The file is there already, and what is in it now would be gone. Nothing happens until you say yes; after 10 minutes the answer is no.</p>
      <dl>{ask.details.map((d) => <div key={d.name}><dt>{ask.tool === "file_write" ? "The new text" : "What it will be"}</dt><dd>{d.value}</dd></div>)}</dl>
      <div className="buttons">
        <button type="button" className="btn primary" onClick={() => answer("once")}>Replace</button>
        <button type="button" className="btn danger" onClick={() => answer("no")}>No</button>
        {state.asks.length > 1 && <small>{state.asks.length - 1} more waiting</small>}
      </div>
    </section>
  );
  // Opening a page on the web is asked each time too (spec section 58).
  if (ask.visits) return (
    <section className="ask-box" role="alert" aria-label="Waiting for your yes" data-ask={ask.tool} key={ask.id}>
      <h2>{ask.agent} wants to open {ask.visits}</h2>
      <p>The page opens in your browser. Nothing is sent to it but its address. Nothing happens until you say yes; after 10 minutes the answer is no.</p>
      <dl>{ask.details.map((d) => <div key={d.name}><dt>{d.name}</dt><dd>{d.value}</dd></div>)}</dl>
      <div className="buttons">
        <button type="button" className="btn primary" onClick={() => answer("once")}>Open page</button>
        <button type="button" className="btn danger" onClick={() => answer("no")}>No</button>
        {state.asks.length > 1 && <small>{state.asks.length - 1} more waiting</small>}
      </div>
    </section>
  );
  // Adding a skill from skills.sh is asked each time too (spec section 59).
  if (ask.installs) return (
    <section className="ask-box" role="alert" aria-label="Waiting for your yes" data-ask={ask.tool} key={ask.id}>
      <h2>{ask.agent} wants to add the skill {ask.installs}</h2>
      <p>Only text is added, to the company's skills and to {ask.agent}: the skill's SKILL.md and the text files in its folder. Nothing in the repository is run. Nothing happens until you say yes; after 10 minutes the answer is no.</p>
      <dl>{ask.details.map((d) => <div key={d.name}><dt>{d.name}</dt><dd>{d.value}</dd></div>)}</dl>
      <div className="buttons">
        <button type="button" className="btn primary" onClick={() => answer("once")}>Add skill</button>
        <button type="button" className="btn danger" onClick={() => answer("no")}>No</button>
        {state.asks.length > 1 && <small>{state.asks.length - 1} more waiting</small>}
      </div>
    </section>
  );
  return (
    <section className="ask-box" role="alert" aria-label="Waiting for your yes" data-ask={ask.tool} key={ask.id}>
      <h2>{ask.agent} wants to use {ask.connector}</h2>
      <p><b>{ask.tool}</b> may send, change or delete something. Nothing happens until you say yes; after 10 minutes the answer is no.</p>
      {ask.details.length > 0 && <dl>{ask.details.map((d) => <div key={d.name}><dt>{d.name}</dt><dd>{d.value}</dd></div>)}</dl>}
      <div className="buttons">
        <button type="button" className="btn primary" onClick={() => answer("once")}>Allow once</button>
        <button type="button" className="btn" title={`Every agent may use ${ask.tool} without asking. You can take this back in the connector.`} onClick={() => answer("always")}>Always allow this tool</button>
        <button type="button" className="btn danger" onClick={() => answer("no")}>No</button>
        {state.asks.length > 1 && <small>{state.asks.length - 1} more waiting</small>}
      </div>
    </section>
  );
}
