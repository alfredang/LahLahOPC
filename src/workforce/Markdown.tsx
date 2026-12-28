// A small reader for the Markdown of the Company Ontology: headings, lists, paragraphs, bold, italic and code.
// It builds elements, never HTML, so nothing a page holds can run.
import { Fragment, type ReactNode } from "react";

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g).filter(Boolean).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong>
      : part.startsWith("`") && part.endsWith("`") && part.length > 2 ? <code key={i}>{part.slice(1, -1)}</code>
        : part.startsWith("*") && part.endsWith("*") && part.length > 2 ? <em key={i}>{part.slice(1, -1)}</em> : <Fragment key={i}>{part}</Fragment>);
}

export function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null, para: string[] = [];
  const flush = () => {
    if (para.length) out.push(<p key={out.length}>{inline(para.join(" "))}</p>);
    if (list) { const L = list.ordered ? "ol" : "ul"; out.push(<L key={out.length}>{list.items.map((t, i) => <li key={i}>{inline(t)}</li>)}</L>); }
    para = [];
    list = null;
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    const head = /^(#{1,4})\s+(.*)$/.exec(line), item = /^([-*\u2022]|\d+[.)])\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (head) { flush(); const H = (["h2", "h3", "h4", "h5"] as const)[head[1].length - 1]; out.push(<H key={out.length}>{inline(head[2])}</H>); }
    else if (item) {
      const ordered = /\d/.test(item[1]);
      if (para.length || (list && list.ordered !== ordered)) flush();
      list ??= { ordered, items: [] };
      list.items.push(item[2]);
    } else if (list) list.items[list.items.length - 1] += ` ${line}`;
    else para.push(line);
  }
  flush();
  return <div className="md">{out}</div>;
}
