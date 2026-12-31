// What an agent reads of a file (spec section 57): its text, or a picture for the model to look at. PDF through unpdf;
// Word, Excel and PowerPoint files are zip files of XML, read here without another library.
import zlib from "node:zlib";
import { FileProblem, NOT_READABLE, OLD_OFFICE, extensionOf, type Picture } from "../shared/workforce/files";

/** A picture made to fit, or null when it is not one the system can open. */
export type Fit = (bytes: Buffer, mime: string) => { picture: Picture; width: number; height: number } | null;
export type Readable = { text: string } | { picture: Picture; about: string };

const TEXT_MAX = 5_000_000;
const ENTRY_MAX = 200 * 1024 * 1024;
const RAW_PICTURE_MAX = 3.5 * 1024 * 1024;
const DAMAGED = "This file is damaged or protected with a password, so it could not be read.";
const PICTURES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

export async function readable(name: string, bytes: Buffer, fit: Fit): Promise<Readable> {
  const ext = extensionOf(name);
  if (PICTURES[ext]) return picture(bytes, PICTURES[ext], fit);
  if (["doc", "xls", "ppt"].includes(ext)) throw new FileProblem(OLD_OFFICE);
  try {
    if (ext === "pdf") return { text: await pdf(bytes) };
    if (ext === "docx") return { text: docx(bytes) };
    if (ext === "pptx") return { text: pptx(bytes) };
    if (ext === "xlsx") return { text: xlsx(bytes) };
  } catch (e) {
    throw e instanceof FileProblem ? e : new FileProblem(DAMAGED);
  }
  return { text: plainText(bytes) };
}

function picture(bytes: Buffer, mime: string, fit: Fit): Readable {
  if (mime === "image/png" || mime === "image/jpeg") {
    const made = fit(bytes, mime);
    if (!made) throw new FileProblem(DAMAGED);
    return { picture: made.picture, about: `${made.width} × ${made.height}` };
  }
  if (bytes.length > RAW_PICTURE_MAX) throw new FileProblem("This picture is too large. Save it as PNG or JPEG and attach that.");
  return { picture: { mime, data: bytes.toString("base64") }, about: mime.slice(6).toUpperCase() };
}

/** UTF-8, UTF-16 with its mark, or Windows-1252. A file with a zero byte in it is not text. */
export function plainText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.subarray(0, 65536).includes(0)) throw new FileProblem(NOT_READABLE);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

async function pdf(bytes: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false });
  if (!text.some((page) => page.trim())) throw new FileProblem("This PDF has no text in it: it is a scan. Attach a picture of the page instead.");
  return text.map((page, i) => `## Page ${i + 1}\n${page.trim()}`).join("\n\n");
}

// ---- zip ----

/** The files in a zip, by name; each is unpacked when it is asked for. */
export function unzip(bytes: Buffer): { names: string[]; text(name: string): string | null; /** Unpacked, as the zip says. */ size(name: string): number } {
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new FileProblem(DAMAGED);
  const entries = new Map<string, { method: number; size: number; whole: number; at: number }>();
  let at = bytes.readUInt32LE(end + 16);
  for (let left = bytes.readUInt16LE(end + 10); left > 0 && bytes.readUInt32LE(at) === 0x02014b50; left--) {
    const length = bytes.readUInt16LE(at + 28);
    entries.set(bytes.toString("utf8", at + 46, at + 46 + length), { method: bytes.readUInt16LE(at + 10), size: bytes.readUInt32LE(at + 20), whole: bytes.readUInt32LE(at + 24), at: bytes.readUInt32LE(at + 42) });
    at += 46 + length + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
  }
  return {
    names: [...entries.keys()],
    size: (name) => entries.get(name)?.whole ?? 0,
    text(name) {
      const e = entries.get(name);
      if (!e) return null;
      const from = e.at + 30 + bytes.readUInt16LE(e.at + 26) + bytes.readUInt16LE(e.at + 28), packed = bytes.subarray(from, from + e.size);
      return (e.method === 0 ? packed : zlib.inflateRawSync(packed, { maxOutputLength: ENTRY_MAX })).toString("utf8");
    },
  };
}

// ---- Office files ----

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (xml: string) => xml.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, code: string) => {
  if (code[0] !== "#") return NAMED[code] ?? all;
  const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
});
const attribute = (tag: string, name: string) => plain(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "");
/** The text of runs, with tabs and line breaks; `t` is the tag that holds text. */
const runs = (xml: string, t: string) => plain([...xml.matchAll(new RegExp(`<${t}(?:\\s[^>]*)?>([^<]*)</${t}>|<(?:w:tab|w:br|w:cr|a:br)\\b[^>]*/>`, "g"))].map((m) => m[1] ?? (m[0].startsWith("<w:tab") ? "\t" : "\n")).join(""));

function docx(bytes: Buffer): string {
  const xml = unzip(bytes).text("word/document.xml");
  if (xml === null) throw new FileProblem(DAMAGED);
  const lines = (part: string) => [...part.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)].map((m) => {
    const text = runs(m[1], "w:t"), level = /<w:pStyle w:val="Heading(\d)"/.exec(m[1])?.[1];
    return level && text.trim() ? `${"#".repeat(Number(level))} ${text}` : /<w:numPr>/.test(m[1]) && text.trim() ? `- ${text}` : text;
  });
  // A table is one line a row, its cells between bars.
  const out = xml.split(/(<w:tbl>[\s\S]*?<\/w:tbl>)/).flatMap((part) => (part.startsWith("<w:tbl>")
    ? [...part.matchAll(/<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g)].map((row) => `| ${[...row[1].matchAll(/<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g)].map((c) => lines(c[1]).join(" ").trim()).join(" | ")} |`)
    : lines(part)));
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function pptx(bytes: Buffer): string {
  const zip = unzip(bytes);
  const slides = zip.names.flatMap((n) => { const m = /^ppt\/slides\/slide(\d+)\.xml$/.exec(n); return m ? [{ n, at: Number(m[1]) }] : []; }).sort((a, b) => a.at - b.at);
  if (!slides.length) throw new FileProblem(DAMAGED);
  return slides.map(({ n }, i) => {
    const text = [...zip.text(n)!.matchAll(/<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g)].map((m) => runs(m[1], "a:t").trim()).filter(Boolean).join("\n");
    return `## Slide ${i + 1}\n${text || "(no text)"}`;
  }).join("\n\n");
}

/** A date in Excel is a number of days with a date format. */
const DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
function dateText(days: number, old: boolean): string {
  const at = new Date(Math.round((days + (old ? 1462 : 0) - 25569) * 86_400_000));
  if (Number.isNaN(at.getTime())) return String(days);
  const iso = at.toISOString();
  return days < 1 ? iso.slice(11, 16) : days % 1 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}

function xlsx(bytes: Buffer): string {
  const zip = unzip(bytes), book = zip.text("xl/workbook.xml");
  if (book === null) throw new FileProblem(DAMAGED);
  const old = /date1904="(1|true)"/.test(book);
  const shared = [...(zip.text("xl/sharedStrings.xml") ?? "").matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((m) => runs(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, ""), "t"));
  const styles = zip.text("xl/styles.xml") ?? "";
  const own = new Map([...styles.matchAll(/<numFmt\s[^>]*>/g)].map((m) => [Number(attribute(m[0], "numFmtId")), attribute(m[0], "formatCode").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "")]));
  const isDate = [...(/<cellXfs[\s\S]*?<\/cellXfs>/.exec(styles)?.[0] ?? "").matchAll(/<xf\s[^>]*>/g)].map((m) => { const id = Number(attribute(m[0], "numFmtId")); return DATES.has(id) || /[ymdhs]/i.test(own.get(id) ?? ""); });
  const targets = new Map([...(zip.text("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attribute(m[0], "Id"), attribute(m[0], "Target")]));
  let out = "";
  for (const [tag] of book.matchAll(/<sheet\s[^>]*>/g)) {
    const target = targets.get(attribute(tag, "r:id")) ?? "";
    const xml = zip.text(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    if (xml === null) continue;
    out += `${out ? "\n\n" : ""}## Sheet: ${attribute(tag, "name")}`;
    for (const row of xml.matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g)) {
      const cells: string[] = [];
      for (const c of row[1].matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const has = c[1] ?? "", type = attribute(has, "t"), raw = plain(/<v[^>]*>([^<]*)<\/v>/.exec(c[2] ?? "")?.[1] ?? "");
        const column = [.../^[A-Z]+/.exec(attribute(has, "r"))?.[0] ?? ""].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0);
        // Empty cells are left out of the file: the text keeps its column.
        while (column && cells.length < Math.min(column, 200) - 1) cells.push("");
        cells.push(type === "s" ? shared[Number(raw)] ?? "" : type === "inlineStr" ? runs(c[2] ?? "", "t") : type === "b" ? (raw === "1" ? "TRUE" : "FALSE") : raw && !type && isDate[Number(attribute(has, "s"))] ? dateText(Number(raw), old) : raw);
      }
      if (cells.some(Boolean)) out += `\n${cells.map((v) => v.replace(/\s*\n\s*/g, " ")).join("\t")}`;
      if (out.length > TEXT_MAX) return `${out.slice(0, TEXT_MAX)}\n(The rest was left out.)`;
    }
  }
  return out;
}
