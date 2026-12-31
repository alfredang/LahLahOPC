// Slides, pictures and videos an agent makes (spec section 58): the tools, what they take, and what is worked out
// before anything is drawn. Pure: electron/slides.ts writes the deck, electron/render.ts draws pages and makes the video.
import { FileProblem, extensionOf, type Attached } from "./files";
import type { ToolDef } from "./providers";
import { MUSICS, VOICE_MAX, voiceSeconds, type Music } from "./sound";

export const SLIDES_MAX = 40;
export const BULLETS_MAX = 8;
export const HTML_MAX = 500_000;
export const SIDE_MIN = 200, SIDE_MAX = 2160;
export const SCENES_MAX = 20;
export const SCENE_MIN = 1, SCENE_MAX = 15;
export const VIDEO_MAX = 90;
export const FPS = 30;
/** The last part of a scene fades into the next one. */
export const FADE = 0.4;
/** A scene grows from 100% to this much more while it shows. */
export const ZOOM = 0.04;
export const INLINE_MAX = 10 * 1024 * 1024;
export const NO_VIDEO = "This computer cannot make a video.";
export const NOT_DRAWN = "The page could not be drawn. Make it simpler.";
export const WEBM_INSTEAD = "This computer cannot make H.264 video, so it is a WebM file.";
export const NOT_OPENED = "The app does not open this kind of file. The CEO finds it in the attached folder.";

export const THEMES = ["ember", "dark", "light"] as const;
export type Theme = (typeof THEMES)[number];
export interface Slide { title: string; bullets: string[]; text: string; notes: string; /** The name of a picture in what is attached. */ picture: string }
export interface Deck { title: string; subtitle: string; slides: Slide[]; theme: Theme }
export interface Page { html: string; width: number; height: number }
export interface Film { scenes: { html: string; seconds: number; /** The words said while it shows; "" when none. */ voice: string }[]; music: Music; width: number; height: number }
/** A film has sound when a scene has words, or when it has music. */
export const hasSound = (film: Film) => film.music !== "none" || film.scenes.some((x) => x.voice);
export type Output = { kind: "slides"; deck: Deck } | { kind: "picture"; page: Page } | { kind: "video"; film: Film };
export type OutputKind = Output["kind"];

const s = (description: string) => ({ type: "string", description });
const side = (what: string, usual: number) => ({ type: "integer", description: `${what} in pixels, ${SIDE_MIN} to ${SIDE_MAX}. Default ${usual}.` });
const HTML = "HTML with its CSS inline: a whole page, or a part of one. No JavaScript runs and nothing is loaded from the web. <img src> may name a picture in an attached folder. Use SVG and CSS for shapes, and the computer's own fonts.";
export const OUTPUT_TOOLS = {
  slides_write: {
    name: "slides_write", description: `Make a PowerPoint deck (.pptx, 16:9) and save it in an attached folder: a title slide, then one slide for each entry. At most ${SLIDES_MAX} slides, and ${BULLETS_MAX} bullets on a slide. Replacing a file you did not make asks the CEO first.`,
    schema: {
      type: "object", required: ["path", "title", "slides"],
      properties: {
        path: s("Where to save it, such as outputs/deck/kopi-kaki.pptx."), title: s("The deck's title, for the first slide."), subtitle: s("A line under the title."),
        slides: { type: "array", description: "The slides after the title slide, in order.", items: { type: "object", required: ["title"], properties: { title: s("The slide's title."), bullets: { type: "array", items: { type: "string" }, description: "Short points." }, text: s("A paragraph, in place of bullets or above them."), notes: s("Speaker notes."), picture: s("A PNG or JPEG in an attached folder, such as outputs/social/post.png. It is placed on the right half.") } } },
        theme: { type: "string", enum: [...THEMES], description: "ember: warm white with ember accents (default). dark: near black. light: white." },
      },
    },
  },
  picture_write: {
    name: "picture_write", description: "Make a picture (.png) from HTML and save it in an attached folder, for a social media post, a poster or a diagram. Replacing a file you did not make asks the CEO first.",
    schema: { type: "object", required: ["path", "html"], properties: { path: s("Where to save it, such as outputs/social/post.png."), html: s(HTML), width: side("Width", 1080), height: side("Height", 1080) } },
  },
  video_write: {
    name: "video_write", description: `Make a short video (.mp4) with sound and save it in an attached folder. Each scene is a still page shown with a slow zoom, and one scene fades into the next. Give each scene the words to say as voice: the computer says them over the music. At most ${SCENES_MAX} scenes and ${VIDEO_MAX} seconds. Replacing a file you did not make asks the CEO first.`,
    schema: {
      type: "object", required: ["path", "scenes"],
      properties: {
        path: s("Where to save it, such as outputs/video/launch.mp4."),
        scenes: { type: "array", description: "The scenes, in order.", items: { type: "object", required: ["html", "seconds"], properties: { html: s(HTML), seconds: { type: "number", description: `How long it shows, ${SCENE_MIN} to ${SCENE_MAX}.` }, voice: s(`The words said while the scene shows, at most ${VOICE_MAX} characters. A voice says about 2 words a second: 5 seconds take about 10 words.`) } } },
        music: { type: "string", enum: [...MUSICS], description: "The music under the words. calm (default), upbeat, or none." },
        width: side("Width", 1080), height: side("Height", 1920),
      },
    },
  },
  file_open: { name: "file_open", description: "Open a file that is attached, or in an attached folder, on the CEO's screen with its own app: a page in the browser, a deck in PowerPoint, a picture or a video. Use it when the CEO asks to see or open a file.", schema: { type: "object", required: ["path"], properties: { path: s("The file's name, such as outputs/website/index.html.") } } },
} satisfies Record<string, ToolDef>;

/** Opens a web page in the CEO's browser (spec section 58): only an https address, and the CEO is asked each time. */
export const PAGE_OPEN: ToolDef = {
  name: "page_open", description: "Open a web page in the CEO's browser: a site, a social network, a page you were given. Only an https address. The CEO is asked first. Use it when the CEO asks to see or open a page on the web; a file you made is opened with file_open.",
  schema: { type: "object", required: ["url"], properties: { url: s("The page's address, such as https://www.linkedin.com/feed/.") } },
};
export const LINK_HELP = "Give the page as an https address, such as https://www.linkedin.com/.";
/** The address as the browser will get it, or null when it is not a plain https page. A bare name such as linkedin.com gets https:// in front. */
export function readLink(raw: unknown): string | null {
  const given = str(raw).trim();
  if (!given || given.length > 2000 || /\s/.test(given)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(given) ? given : `https://${given}`);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".") || /^[\d.]+$|^\[/.test(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

const MAKES: Record<OutputKind, { tool: ToolDef; ext: string; what: string; example: string }> = {
  slides: { tool: OUTPUT_TOOLS.slides_write, ext: "pptx", what: "deck", example: "outputs/deck/kopi-kaki.pptx" },
  picture: { tool: OUTPUT_TOOLS.picture_write, ext: "png", what: "picture", example: "outputs/social/post.png" },
  video: { tool: OUTPUT_TOOLS.video_write, ext: "mp4", what: "video", example: "outputs/video/launch.mp4" },
};
export const extensionFor = (kind: OutputKind) => MAKES[kind].ext;
export const whatOf = (kind: OutputKind) => MAKES[kind].what;

/** The tools of this section for a chat: the makers with a folder attached, and file_open for the agent the CEO wrote to. */
export function outputTools(attached: Attached[], can: { makes?: readonly OutputKind[]; open?: boolean }): ToolDef[] {
  const folder = attached.some((a) => a.kind === "folder");
  return [...(folder ? (can.makes ?? []).map((kind) => MAKES[kind].tool) : []), ...(can.open && attached.length ? [OUTPUT_TOOLS.file_open] : [])];
}

/** The name must end in the kind's own extension. */
export function checkName(kind: OutputKind, path: string): void {
  const { ext, what, example } = MAKES[kind];
  if (extensionOf(path.trim()) !== ext) throw new FileProblem(`Give the ${what} a name that ends in .${ext}, such as ${example}.`);
}

// ---- what a tool was given ----

const str = (v: unknown) => (typeof v === "string" ? v : "");
/** Characters a file of XML cannot hold are taken out; a line break and a tab stay. */
export const cleanText = (v: unknown, max: number) => str(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").replace(/\r\n?/g, "\n").trim().slice(0, max);
const count = (n: number) => n.toLocaleString("en-US");

export function readDeck(input: Record<string, unknown>): Deck {
  const title = cleanText(input.title, 200);
  if (!title) throw new FileProblem("A deck needs a title.");
  const given = Array.isArray(input.slides) ? input.slides : [];
  if (!given.length) throw new FileProblem("A deck needs at least one slide.");
  if (given.length > SLIDES_MAX) throw new FileProblem(`A deck has at most ${SLIDES_MAX} slides: this one has ${given.length}. Make two decks.`);
  const theme = str(input.theme).trim().toLowerCase() || "ember";
  if (!(THEMES as readonly string[]).includes(theme)) throw new FileProblem("The theme is ember, dark or light.");
  const slides = given.map((raw, i): Slide => {
    const one = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const slide = { title: cleanText(one.title, 200), bullets: (Array.isArray(one.bullets) ? one.bullets : []).map((b) => cleanText(b, 400)).filter(Boolean), text: cleanText(one.text, 2000), notes: cleanText(one.notes, 6000), picture: str(one.picture).trim() };
    if (!slide.title) throw new FileProblem(`Slide ${i + 1} needs a title.`);
    if (slide.bullets.length > BULLETS_MAX) throw new FileProblem(`Slide ${i + 1} has ${slide.bullets.length} bullets. At most ${BULLETS_MAX} fit: make two slides of it.`);
    return slide;
  });
  return { title, subtitle: cleanText(input.subtitle, 300), slides, theme: theme as Theme };
}

function readSide(v: unknown, usual: number): number {
  if (v === undefined || v === null || v === "") return usual;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < SIDE_MIN || n > SIDE_MAX) throw new FileProblem(`The width and the height are from ${SIDE_MIN} to ${SIDE_MAX} pixels.`);
  return n;
}
function readHtml(v: unknown, missing: string): string {
  const html = str(v);
  if (!html.trim()) throw new FileProblem(missing);
  if (html.length > HTML_MAX) throw new FileProblem(`The page is too long: at most ${count(HTML_MAX)} characters.`);
  return html;
}

export function readPage(input: Record<string, unknown>): Page {
  return { html: readHtml(input.html, "Give the page as html."), width: readSide(input.width, 1080), height: readSide(input.height, 1080) };
}

export function readFilm(input: Record<string, unknown>): Film {
  const given = Array.isArray(input.scenes) ? input.scenes : [];
  if (!given.length) throw new FileProblem("A video needs at least one scene.");
  if (given.length > SCENES_MAX) throw new FileProblem(`A video has at most ${SCENES_MAX} scenes: this one has ${given.length}.`);
  const scenes = given.map((raw, i) => {
    const one = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const html = readHtml(one.html, `Scene ${i + 1} needs its html.`), seconds = Math.round(Number(one.seconds) * 10) / 10;
    if (!Number.isFinite(seconds) || seconds < SCENE_MIN || seconds > SCENE_MAX) throw new FileProblem(`Scene ${i + 1}: a scene lasts from ${SCENE_MIN} to ${SCENE_MAX} seconds.`);
    const voice = cleanText(one.voice, VOICE_MAX + 1).replace(/\s+/g, " ");
    if (voice.length > VOICE_MAX) throw new FileProblem(`Scene ${i + 1}: the words are at most ${VOICE_MAX} characters.`);
    const needs = voice ? voiceSeconds(voice) : 0;
    if (needs > seconds) throw new FileProblem(`Scene ${i + 1}: its words take about ${needs} seconds to say. Give the scene ${needs} seconds or more, or fewer words.`);
    return { html, seconds, voice };
  });
  const music = str(input.music).trim().toLowerCase() || "calm";
  if (!(MUSICS as readonly string[]).includes(music)) throw new FileProblem("The music is calm, upbeat or none.");
  const total = filmSeconds(scenes.map((x) => x.seconds));
  if (total > VIDEO_MAX) throw new FileProblem(`A video is at most ${VIDEO_MAX} seconds long: these scenes add up to ${total}.`);
  // H.264 takes even sides only.
  const even = (n: number) => n - (n % 2);
  return { scenes, music: music as Music, width: even(readSide(input.width, 1080)), height: even(readSide(input.height, 1920)) };
}

export const filmSeconds = (seconds: number[]) => Math.round(seconds.reduce((a, b) => a + b, 0) * 10) / 10;

/** What the CEO is shown before a file is replaced, and what the answer says of the new one. */
export function about(what: Output): { ask: string; said: string } {
  if (what.kind === "slides") {
    const n = what.deck.slides.length + 1;
    return { ask: `A deck of ${n} slides: ${what.deck.title}`, said: `${n} slides` };
  }
  if (what.kind === "picture") return { ask: `A picture of ${what.page.width} × ${what.page.height} pixels`, said: `${what.page.width} × ${what.page.height}` };
  const seconds = filmSeconds(what.film.scenes.map((x) => x.seconds));
  return { ask: `A video of ${seconds} seconds, ${what.film.width} × ${what.film.height} pixels`, said: `${what.film.width} × ${what.film.height}, ${seconds} seconds` };
}

// ---- a page ----

/** A part of a page is put in a page without margins; a whole page is left as it is. */
export function pageOf(html: string, width: number, height: number): string {
  if (/<!doctype|<html[\s>]/i.test(html)) return html;
  return `<!doctype html><html><head><meta charset="utf-8"><style>html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; }</style></head><body>${html}</body></html>`;
}

const IMG = /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const decoded = (v: string) => v.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();
/** The pictures a page names, each once. One from the web is refused here, before anything is drawn. */
export function picturesIn(html: string): string[] {
  const found = new Set<string>();
  for (const m of html.matchAll(IMG)) {
    const src = decoded(m[1] ?? m[2] ?? m[3] ?? "");
    if (!src || /^data:/i.test(src)) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^[a-z]:[\\/]/i.test(src) || src.startsWith("//")) throw new FileProblem(`A page cannot load anything from the web: "${src.slice(0, 200)}". Use a picture from an attached folder, or draw it with CSS or SVG.`);
    found.add(src);
  }
  return [...found];
}
/** The page with each named picture in it, as the app read it. */
export const withPictures = (html: string, data: Map<string, string>): string => html.replace(IMG, (all: string, a?: string, b?: string, c?: string) => {
  const raw = a ?? b ?? c ?? "", uri = data.get(decoded(raw));
  // The value goes with its quotes, when it has them.
  return uri ? `${all.slice(0, all.length - raw.length - (c === undefined ? 2 : 0))}"${uri}"` : all;
});

export const PICTURE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };

/** The size of a PNG or JPEG from its first bytes; null for anything else. */
export function pictureSize(bytes: Uint8Array): { width: number; height: number; type: "png" | "jpeg" } | null {
  const at = (i: number) => bytes[i] ?? 0, be16 = (i: number) => (at(i) << 8) | at(i + 1), be32 = (i: number) => be16(i) * 65536 + be16(i + 2);
  if (be32(0) === 0x89504e47 && be32(12) === 0x49484452) return { width: be32(16), height: be32(20), type: "png" };
  if (at(0) !== 0xff || at(1) !== 0xd8) return null;
  for (let i = 2; i + 9 < bytes.length;) {
    if (at(i) !== 0xff) return null;
    const mark = at(i + 1);
    if (mark === 0xff) { i++; continue; }
    // A start of frame holds the size; C4, C8 and CC are tables.
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return { width: be16(i + 7), height: be16(i + 5), type: "jpeg" };
    i += 2 + be16(i + 2);
  }
  return null;
}

/** A picture as large as fits a box, keeping its shape. */
export function fitBox(width: number, height: number, boxW: number, boxH: number): { w: number; h: number } {
  const ratio = width / height;
  return ratio > boxW / boxH ? { w: boxW, h: boxW / ratio } : { w: boxH * ratio, h: boxH };
}

// ---- a video ----

export const frameCount = (seconds: number[]) => Math.round(filmSeconds(seconds) * FPS);
/** What one picture of the film shows: scene `a` at its zoom, and scene `b` over it at `mix` while one fades into the next. */
export interface Frame { a: number; zoomA: number; b: number | null; zoomB: number; mix: number }
export function frameAt(seconds: number[], frame: number): Frame {
  const t = frame / FPS, starts: number[] = [];
  seconds.reduce((at, x, i) => (starts[i] = at) + x, 0);
  /** A scene shows from where it starts to fade in to its own end. */
  const zoom = (k: number) => {
    const from = k > 0 ? starts[k] - FADE : 0, to = starts[k] + seconds[k];
    return 1 + ZOOM * Math.min(1, Math.max(0, (t - from) / (to - from)));
  };
  let a = seconds.length - 1;
  while (a > 0 && t < starts[a]) a--;
  const fadeFrom = starts[a] + seconds[a] - FADE;
  const fading = a < seconds.length - 1 && t >= fadeFrom - 1e-9;
  return { a, zoomA: zoom(a), b: fading ? a + 1 : null, zoomB: fading ? zoom(a + 1) : 1, mix: fading ? Math.min(1, Math.max(0, (t - fadeFrom) / FADE)) : 0 };
}

/** The H.264 level a size needs: 4.0 up to 1080 × 1920, 5.1 above. */
export const h264Codec = (width: number, height: number) => (Math.ceil(width / 16) * Math.ceil(height / 16) <= 8192 ? "avc1.640028" : "avc1.640033");
/** About two bits for each pixel in a second: 4 Mbit/s at 1080 × 1920. */
export const videoBitrate = (width: number, height: number) => Math.round(Math.max(1_000_000, width * height * 2));
