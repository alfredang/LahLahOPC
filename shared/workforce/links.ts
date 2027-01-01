// The shape of a report and the links in it (spec section 53).

/** Goes with a job's task when its reports show in CEO Update, after the rule for the `CEO:` lines. */
export const SHAPE_RULE = "Write the full report so that the CEO can act from it, without headings, in this shape. First one point for each thing that needs somebody to act, the most urgent first. A point starts with `• `, then the thing in bold with a colon (who or what, in a few words), then when it is due in bold when it has a time (`**Today.**`, `**As soon as possible.**`, `**By Mon 4 Jan.**`), then in one or two sentences what happened and who does what next. Then one short paragraph for what is settled or only to know. Then one last paragraph on the CEO's own day: what is on, and what to check before it. A point or a sentence that comes from an email ends with `Email`, a space and the email's address in round brackets. The address is the one the tool gave for that email. When the tool gave none it is `https://mail.google.com/mail/u/?authuser=<the mailbox the email is in, with %40 for @>#all/<the id of the email or of its thread>`. Use only an id and a mailbox that a tool gave you; without them leave the link out. Never write `/mail/u/0/`. For example: `• **Hall booking:** **Today.** The venue holds Friday only with the deposit; Finance pays it and sends the slip. Email (https://mail.google.com/mail/u/?authuser=office%40example.com#all/18c2f0a1b2c3d4e5)`. This goes before what the job's instructions say about the shape of the answer. What they say about content, sources and files still holds.";

const ADDRESS = "[\\x21\\x23-\\x27\\x2A-\\x3B\\x3D\\x3F-\\x7E]";
const WORD = "[^\\s()\\[\\]{}（）.,;:!?。，；：！？、]+";
/** 1: what stays as it is. 2 and 3: a word and its address in brackets. 4: any other address. */
const FOUND = new RegExp(
  "(`[^`\\n]*`|\\[[^\\]\\n]+\\]\\([^)\\s]*\\)|<https?://[^>\\s]+>)"
  + `|(${WORD}) ?[(（](https://${ADDRESS}+(?:\\(${ADDRESS}*\\)${ADDRESS}*)*)[)）]`
  + "|(https://[\\x21\\x23-\\x3B\\x3D\\x3F-\\x7E]+)", "g");
const LAST = new RegExp(`\\s*${WORD} ?[(（]https://[^\\s（）]*[)）]\\s*$`);
const safe = (address: string) => address.replace(/\(/g, "%28").replace(/\)/g, "%29");
const count = (text: string, mark: string) => text.split(mark).length - 1;

/** The report as Markdown in which every address is a link. */
export function linked(text: string): string {
  return text.replace(FOUND, (all: string, _kept: string | undefined, word: string | undefined, inBrackets: string | undefined, bare: string | undefined) => {
    if (word && inBrackets) return `[${word}](${safe(inBrackets)})`;
    if (!bare) return all;
    let address = bare;
    while (/[.,;:!?'"]$/.test(address) || (address.endsWith(")") && count(address, ")") > count(address, "("))) address = address.slice(0, -1);
    let site = "";
    try { site = new URL(address).hostname.replace(/^www\./, ""); } catch { /* not an address after all */ }
    return site ? `[${site}](${safe(address)})${bare.slice(address.length)}` : all;
  });
}

/**
 * An answer in a chat in which an `https` address written alone is a link that shows the address (spec section 71).
 * What is in back-ticks, and a link that is one already, stay as they are. Any other kind of address stays plain words.
 */
export function bareLinked(text: string): string {
  const link = (address: string) => (/[\[\]]/.test(address) ? address : `[${address}](${safe(address)})`);
  return text.replace(FOUND, (all: string, _kept: string | undefined, word: string | undefined, inBrackets: string | undefined, bare: string | undefined) => {
    if (word && inBrackets) return all.replace(inBrackets, link(inBrackets));
    if (!bare) return all;
    let address = bare;
    while (/[.,;:!?'"]$/.test(address) || (address.endsWith(")") && count(address, ")") > count(address, "("))) address = address.slice(0, -1);
    try { new URL(address); } catch { return all; }
    return `${link(address)}${bare.slice(address.length)}`;
  });
}

/** A line without the `Word (address)` at its end: in a title that is a source, not part of the sentence. */
export const withoutLastLink = (line: string) => line.replace(LAST, "");

/** Only `https` links open. An agent's report is material: it cannot start another program or open a file. */
export function opensLink(link: string): boolean {
  try { return new URL(link).protocol === "https:"; } catch { return false; }
}
