// A small reader for the Markdown of older Company Ontology pages: headings, lists, tables, paragraphs, bold, italic and code.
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
  let list: { ordered: boolean; items: string[] } | null = null, para: string[] = [], table: string[][] = [];
  const cells = (line: string) => line.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  const flush = () => {
    if (para.length) out.push(<p key={out.length}>{inline(para.join(" "))}</p>);
    if (list) { const L = list.ordered ? "ol" : "ul"; out.push(<L key={out.length}>{list.items.map((t, i) => <li key={i}>{inline(t)}</li>)}</L>); }
    if (table.length) {
      const [head, ...body] = table;
      out.push(<div key={out.length} className="md-table"><table><thead><tr>{head.map((c, i) => <th key={i}>{inline(c)}</th>)}</tr></thead>
        <tbody>{body.map((row, r) => <tr key={r}>{head.map((_, i) => <td key={i}>{inline(row[i] ?? "")}</td>)}</tr>)}</tbody></table></div>);
    }
    para = [];
    list = null;
    table = [];
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    const head = /^(#{1,4})\s+(.*)$/.exec(line), item = /^([-*\u2022]|\d+[.)])\s+(.*)$/.exec(line);
    if (!line) flush();
    // A table: rows that start and end with a bar. The row of dashes under the first one is not shown.
    else if (/^\|.*\|$/.test(line)) {
      if (para.length || list) flush();
      if (!/^\|[\s:|-]+\|$/.test(line)) table.push(cells(line));
    } else if (table.length) { flush(); para.push(line); }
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
