// An agent's knowledge base: texts a person gave it. The prompt lists the titles; the agent opens or searches them.
import { cut, type Knowledge } from "./types";

export const KNOWLEDGE_MAX = 30, KNOWLEDGE_TEXT_MAX = 20_000, KNOWLEDGE_TITLE_MAX = 120;
const PASSAGE = 600, HITS = 5;

const line = (v: unknown) => (typeof v === "string" ? v : "").replace(/\s+/g, " ").trim();
/** As it is stored: a title (else the first words of the text), and nothing without a text. */
export function cleanKnowledge(all: Knowledge[]): Knowledge[] {
  return all.filter((k) => typeof k.text === "string" && k.text.trim())
    .map((k) => ({ ...k, title: cut(line(k.title) || line(k.text).slice(0, 60), KNOWLEDGE_TITLE_MAX), text: cut(k.text, KNOWLEDGE_TEXT_MAX) })).slice(0, KNOWLEDGE_MAX);
}

export function findKnowledge(all: Knowledge[], who: string): Knowledge | undefined {
  const key = line(who).toLowerCase();
  if (!key) return undefined;
  return all.find((k) => k.id.toLowerCase() === key) ?? all.find((k) => k.title.toLowerCase() === key) ?? all.find((k) => k.title.toLowerCase().includes(key));
}

/** The text in pieces of at most 600 characters, cut at a paragraph, else a line, else a space. */
export function passages(text: string): string[] {
  const out: string[] = [];
  let rest = text.replace(/\r\n?/g, "\n").trim();
  while (rest.length > PASSAGE) {
    const head = rest.slice(0, PASSAGE);
    const at = ["\n\n", "\n", " "].map((s) => head.lastIndexOf(s)).find((i) => i > PASSAGE / 3) ?? PASSAGE;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** The five passages that match best: the whole query counts most, then how many of its words are there. */
export function searchKnowledge(all: Knowledge[], query: string): { title: string; text: string }[] {
  const whole = line(query).toLowerCase();
  if (!whole) return [];
  const words = [...new Set(whole.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 || /[^a-z]/.test(w)))];
  const hits = all.flatMap((k) => passages(k.text).map((text) => {
    const body = text.replace(/\s+/g, " ").toLowerCase(), title = k.title.toLowerCase();
    const score = (body.includes(whole) ? 100 : 0) + words.reduce((n, w) => n + (body.includes(w) ? 2 : 0) + (title.includes(w) ? 1 : 0), 0);
    return { title: k.title, text, score };
  }));
  return hits.filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, HITS).map(({ title, text }) => ({ title, text }));
}
