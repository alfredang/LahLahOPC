// Slides, pictures and videos an agent makes (spec section 58): the vectors, the deck file, the disk with a fake
// drawer, and runs against a fake provider.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatFiles } from "../electron/chatFiles";
import type { Fit } from "../electron/readable";
import { FADE, inOrder, makeDeck, withFade } from "../electron/slides";
import { Engine, SAID_NO, type SubscriptionJob } from "../shared/workforce/engine";
import { attachedText, opens, type AttachedAt } from "../shared/workforce/files";
import { NOT_OPENED, WEBM_INSTEAD, about, checkName, cleanText, fitBox, frameAt, frameCount, h264Codec, outputTools, pageOf, pictureSize, picturesIn, readDeck, readFilm, readPage, videoBitrate, withPictures } from "../shared/workforce/outputs";
import type { Ask } from "../shared/workforce/types";
import { fakeHost, say, serve, systemOf, toolCall, toolMessages, trio, type Stub } from "./stub";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const fit: Fit = (bytes, mime) => ({ picture: { mime, data: bytes.toString("base64") }, width: 1, height: 1 });
const slide = (title: string, more: Record<string, unknown> = {}) => ({ title, ...more });

describe("what a tool is given (the vectors of spec section 58)", () => {
  it("names end in the kind's own extension", () => {
    expect(() => checkName("slides", "deck.PPTX")).not.toThrow();
    for (const name of ["deck.ppt", "deck", "deck.pptx.txt", ""]) expect(() => checkName("slides", name), name).toThrow("Give the deck a name that ends in .pptx, such as outputs/deck/kopi-kaki.pptx.");
    expect(() => checkName("picture", "post.png")).not.toThrow();
    expect(() => checkName("picture", "post.jpg")).toThrow("Give the picture a name that ends in .png, such as outputs/social/post.png.");
    expect(() => checkName("video", "launch.mp4")).not.toThrow();
    expect(() => checkName("video", "launch.mov")).toThrow("Give the video a name that ends in .mp4, such as outputs/video/launch.mp4.");
  });
  it("reads a deck and says what is wrong with one", () => {
    const deck = readDeck({ title: " Kopi Kaki ", slides: [slide("Why", { bullets: ["One", "", 3, "Two"], notes: "Say hello" }), slide("How", { text: "A\r\nB" })] });
    expect(deck).toEqual({ title: "Kopi Kaki", subtitle: "", theme: "ember", slides: [{ title: "Why", bullets: ["One", "Two"], text: "", notes: "Say hello", picture: "" }, { title: "How", bullets: [], text: "A\nB", notes: "", picture: "" }] });
    expect(readDeck({ title: "x", slides: [slide("a")], theme: "DARK" }).theme).toBe("dark");
    expect(() => readDeck({ slides: [slide("a")] })).toThrow("A deck needs a title.");
    expect(() => readDeck({ title: "x", slides: [] })).toThrow("A deck needs at least one slide.");
    expect(() => readDeck({ title: "x", slides: Array.from({ length: 52 }, () => slide("a")) })).toThrow("A deck has at most 40 slides: this one has 52. Make two decks.");
    expect(() => readDeck({ title: "x", slides: [slide("a"), slide("b"), {}] })).toThrow("Slide 3 needs a title.");
    expect(() => readDeck({ title: "x", slides: [slide("a"), slide("b"), slide("c", { bullets: Array.from({ length: 11 }, (_, i) => `b${i}`) })] })).toThrow("Slide 3 has 11 bullets. At most 8 fit: make two slides of it.");
    expect(() => readDeck({ title: "x", slides: [slide("a")], theme: "pink" })).toThrow("The theme is ember, dark or light.");
    expect(cleanText("Kopi & <Kaki>\u000b", 200)).toBe("Kopi & <Kaki>");
  });
  it("sizes", () => {
    expect(readPage({ html: "<p>Hi</p>" })).toEqual({ html: "<p>Hi</p>", width: 1080, height: 1080 });
    expect(readFilm({ scenes: [{ html: "a", seconds: 2 }] })).toMatchObject({ width: 1080, height: 1920 });
    for (const side of [199, 2161, "wide"]) expect(() => readPage({ html: "x", width: side }), String(side)).toThrow("The width and the height are from 200 to 2160 pixels.");
    expect(readFilm({ scenes: [{ html: "a", seconds: 2 }], width: 1081, height: 1921 })).toMatchObject({ width: 1080, height: 1920 });
    expect(() => readPage({ html: "  " })).toThrow("Give the page as html.");
    expect(() => readPage({ html: "x".repeat(500_001) })).toThrow("The page is too long: at most 500,000 characters.");
  });
  it("scenes", () => {
    expect(() => readFilm({ scenes: [] })).toThrow("A video needs at least one scene.");
    expect(() => readFilm({ scenes: Array.from({ length: 24 }, () => ({ html: "a", seconds: 1 })) })).toThrow("A video has at most 20 scenes: this one has 24.");
    expect(() => readFilm({ scenes: [{ html: "a", seconds: 2 }, { seconds: 2 }] })).toThrow("Scene 2 needs its html.");
    for (const seconds of [0.5, 16, "long"]) expect(() => readFilm({ scenes: [{ html: "a", seconds: 2 }, { html: "b", seconds }] }), String(seconds)).toThrow("Scene 2: a scene lasts from 1 to 15 seconds.");
    expect(() => readFilm({ scenes: Array.from({ length: 7 }, () => ({ html: "a", seconds: 15 })) })).toThrow("A video is at most 90 seconds long: these scenes add up to 105.");
    expect(readFilm({ scenes: [{ html: "a", seconds: 2.04 }] }).scenes[0].seconds).toBe(2);
  });
  it("what the CEO is shown, and what the answer says", () => {
    expect(about({ kind: "slides", deck: readDeck({ title: "Kopi Kaki launch", slides: [slide("a"), slide("b"), slide("c")] }) })).toEqual({ ask: "A deck of 4 slides: Kopi Kaki launch", said: "4 slides" });
    expect(about({ kind: "picture", page: readPage({ html: "x" }) })).toEqual({ ask: "A picture of 1080 × 1080 pixels", said: "1080 × 1080" });
    expect(about({ kind: "video", film: readFilm({ scenes: [{ html: "a", seconds: 5 }, { html: "b", seconds: 7 }] }) })).toEqual({ ask: "A video of 12 seconds, 1080 × 1920 pixels", said: "1080 × 1920, 12 seconds" });
  });
  it("a page, and the pictures it names", () => {
    const page = pageOf("<p>Hi</p>", 1080, 1080);
    expect(page.startsWith("<!doctype html>")).toBe(true);
    expect(page).toContain("html, body { margin: 0; width: 1080px; height: 1080px; overflow: hidden; }");
    for (const whole of ["<html><body>x</body></html>", "<!DOCTYPE html><p>x</p>"]) expect(pageOf(whole, 1080, 1080)).toBe(whole);
    expect(picturesIn(`<img src="logo.png"><img alt="x" src='kopi-kaki/logo.png'><IMG SRC=logo.png><img src="data:image/png;base64,AAAA">`)).toEqual(["logo.png", "kopi-kaki/logo.png"]);
    for (const src of ["https://example.com/a.png", "//example.com/a.png", "file:///etc/passwd"]) expect(() => picturesIn(`<img src="${src}">`), src).toThrow(`A page cannot load anything from the web: "${src}". Use a picture from an attached folder, or draw it with CSS or SVG.`);
    const data = new Map([["logo.png", "data:image/png;base64,AAAA"]]);
    expect(withPictures(`<img src="logo.png" alt="a"><IMG SRC=logo.png><img src='other.png'>`, data)).toBe(`<img src="data:image/png;base64,AAAA" alt="a"><IMG SRC="data:image/png;base64,AAAA"><img src='other.png'>`);
  });
  it("the size of a picture, and how it fits a box", () => {
    expect(pictureSize(PNG)).toEqual({ width: 1, height: 1, type: "png" });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x03, 0x84, 0x06, 0x40, 3, 0, 0, 0]);
    expect(pictureSize(jpeg)).toEqual({ width: 1600, height: 900, type: "jpeg" });
    expect(pictureSize(Buffer.from("name,price\n"))).toBeNull();
    const wide = fitBox(1600, 900, 5.8, 5.1), tall = fitBox(900, 1600, 5.8, 5.1);
    expect([wide.w, wide.h]).toEqual([5.8, expect.closeTo(3.2625, 6)]);
    expect([tall.w, tall.h]).toEqual([expect.closeTo(2.86875, 6), 5.1]);
  });
  it("what each picture of a film shows", () => {
    const seconds = [2, 3];
    expect(frameCount(seconds)).toBe(150);
    expect(frameAt(seconds, 0)).toEqual({ a: 0, zoomA: 1, b: null, zoomB: 1, mix: 0 });
    expect(frameAt(seconds, 48)).toMatchObject({ a: 0, b: 1, mix: expect.closeTo(0, 6), zoomB: expect.closeTo(1, 6) });
    expect(frameAt(seconds, 54)).toMatchObject({ a: 0, b: 1, mix: expect.closeTo(0.5, 6) });
    expect(frameAt(seconds, 60)).toMatchObject({ a: 1, b: null, zoomA: expect.closeTo(1.0047, 4) });
    expect(frameAt(seconds, 149)).toMatchObject({ a: 1, b: null, zoomA: expect.closeTo(1.0396, 4) });
    expect(frameAt([4], 60)).toMatchObject({ a: 0, b: null, zoomA: expect.closeTo(1.02, 6) });
    expect([h264Codec(1080, 1920), h264Codec(2160, 2160)]).toEqual(["avc1.640028", "avc1.640033"]);
    expect(videoBitrate(1080, 1920)).toBe(4_147_200);
  });
  it("the tools a chat has, and what the agent is told", () => {
    const folder: AttachedAt[] = [{ id: "1", name: "kopi-kaki", kind: "folder", path: "/u/kopi-kaki" }], file: AttachedAt[] = [{ id: "2", name: "brief.md", kind: "file", path: "/u/brief.md" }];
    const all = ["slides", "picture", "video"] as const;
    expect(outputTools(folder, { makes: all, open: true }).map((t) => t.name)).toEqual(["slides_write", "picture_write", "video_write", "file_open"]);
    expect(outputTools(folder, { makes: all }).map((t) => t.name)).toEqual(["slides_write", "picture_write", "video_write"]);
    expect(outputTools(folder, { makes: ["slides"], open: true }).map((t) => t.name)).toEqual(["slides_write", "file_open"]);
    expect(outputTools(file, { makes: all, open: true }).map((t) => t.name)).toEqual(["file_open"]);
    expect(outputTools([], { makes: all, open: true })).toEqual([]);
    const told = attachedText(folder, false, { make: true, open: true });
    expect(told).toContain("Make a presentation with slides_write, a picture with picture_write and a short video with video_write: each saves its file in an attached folder.");
    expect(told).toContain("When the CEO asks to see a file, open it for them with file_open.");
    expect(told).toContain("Never say a file was saved or opened unless the tool said so.");
    expect(attachedText(folder, false, { make: true })).toContain("Never say a file was saved unless the tool said so.");
    expect(attachedText(folder)).not.toContain("slides_write");
    expect(attachedText(file, false, { make: true, open: true })).not.toContain("slides_write");
    expect(attachedText(file, false, { open: true })).toContain("Never say a file was opened unless the tool said so.");
    expect(attachedText(file)).not.toContain("Never say");
    expect(["a.mp4", "a.WEBM", "a.mov", "a.pptx", "a.png", "a.exe"].map(opens)).toEqual([true, true, true, true, true, false]);
  });
});

describe("the deck file", () => {
  const parts = async (bytes: Buffer) => {
    const zip = await JSZip.loadAsync(bytes);
    return { names: Object.keys(zip.files), text: (name: string) => zip.file(name)!.async("string") };
  };
  it("is a title slide and one slide for each entry, with notes, and nothing PowerPoint asks to repair", async () => {
    const deck = readDeck({ title: "Kopi & <Kaki>\u000b", subtitle: "Launch 1 Feb", slides: [slide("Why now", { bullets: ["Kopi at S$2.50", "Open 7 to 7"], notes: "Say hello first." }), slide("The ask", { text: "Two shops by June." })] });
    const { names, text } = await parts(await makeDeck(deck));
    expect(names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(3);
    expect(await text("ppt/slides/slide1.xml")).toContain("Kopi &amp; &lt;Kaki&gt;");
    const second = await text("ppt/slides/slide2.xml");
    for (const words of ["Why now", "Kopi at S$2.50", "Open 7 to 7"]) expect(second).toContain(words);
    expect(await text("ppt/notesSlides/notesSlide2.xml")).toContain("Say hello first.");
    for (const n of [1, 2, 3]) expect(await text(`ppt/slides/slide${n}.xml`)).toContain(FADE);
    // The three faults PowerPoint repairs in a file as the library writes it.
    const presentation = await text("ppt/presentation.xml");
    expect(presentation.indexOf("<p:notesMasterIdLst>")).toBeGreaterThan(presentation.indexOf("</p:sldMasterIdLst>"));
    expect(presentation.indexOf("<p:notesMasterIdLst>")).toBeLessThan(presentation.indexOf("<p:sldIdLst>"));
    expect(await text("ppt/notesMasters/_rels/notesMaster1.xml.rels")).toContain("../theme/theme2.xml");
    expect(names).toContain("ppt/theme/theme2.xml");
    expect(await text("[Content_Types].xml")).toContain('PartName="/ppt/theme/theme2.xml"');
    // Text boxes, rectangles and pictures only.
    expect(names.filter((n) => /^ppt\/(charts|embeddings|media)\/.+/.test(n) && !n.endsWith("/"))).toEqual([]);
    for (const n of [1, 2, 3]) expect(await text(`ppt/slides/slide${n}.xml`)).not.toMatch(/graphicFrame|<a:tbl|hlinkClick/);
  });
  it("puts a picture on a slide, and each theme has its colours", async () => {
    const deck = readDeck({ title: "x", slides: [slide("With a picture", { bullets: ["a"], picture: "logo.png" })], theme: "dark" });
    const { names, text } = await parts(await makeDeck(deck, new Map([[0, { bytes: PNG, type: "png" as const, width: 1, height: 1 }]])));
    expect(names.some((n) => /^ppt\/media\/.+\.png$/.test(n))).toBe(true);
    expect(await text("ppt/slides/slide2.xml")).toContain("<p:pic>");
    expect(await text("ppt/slides/slide1.xml")).toContain("17171A");
    expect(await (await parts(await makeDeck({ ...deck, theme: "ember" }))).text("ppt/slides/slide1.xml")).toContain("E8743B");
  });
  it("the order of a presentation's parts, and the fade", () => {
    expect(inOrder("<p:sldMasterIdLst><a/></p:sldMasterIdLst><p:sldIdLst/><p:sldSz/><p:notesMasterIdLst><b/></p:notesMasterIdLst><p:notesSz/>")).toBe("<p:sldMasterIdLst><a/></p:sldMasterIdLst><p:notesMasterIdLst><b/></p:notesMasterIdLst><p:sldIdLst/><p:sldSz/><p:notesSz/>");
    expect(inOrder("<p:sldIdLst/>")).toBe("<p:sldIdLst/>");
    expect(withFade("<p:sld><p:cSld/><p:clrMapOvr><a/></p:clrMapOvr></p:sld>")).toBe(`<p:sld><p:cSld/><p:clrMapOvr><a/></p:clrMapOvr>${FADE}</p:sld>`);
    expect(withFade(`<p:sld>${FADE}</p:sld>`)).toBe(`<p:sld>${FADE}</p:sld>`);
  });
});

let root: string, lab: string, stubs: Stub[] = [];
const drawn: { html: string; width: number; height: number }[] = [], opened: string[] = [];
let webm = false;
const render = {
  picture: async (html: string, width: number, height: number) => { drawn.push({ html, width, height }); return PNG; },
  video: async (stills: Buffer[], seconds: number[]) => ({ bytes: Buffer.from(`video ${stills.length} ${seconds.join("+")}`), webm }),
};
const chat = (more: { render?: typeof render | null; open?: boolean } = {}) => {
  const files = new ChatFiles({ dir: path.join(root, "data", "company"), data: path.join(root, "data"), fit, changed: () => {}, ...(more.render === null ? {} : { render }), ...(more.open === false ? {} : { open: async (file: string) => void opened.push(file) }) });
  files.add([lab]);
  return files;
};
const put = (name: string, text: string | Buffer) => { const f = path.join(lab, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "outputs-")));
  lab = path.join(root, "kopi-kaki");
  fs.mkdirSync(path.join(root, "data", "company"), { recursive: true });
  fs.mkdirSync(lab);
  drawn.length = 0; opened.length = 0; webm = false;
});
afterEach(async () => {
  fs.rmSync(root, { recursive: true, force: true });
  await Promise.all(stubs.map((s) => s.close()));
  stubs = [];
});
const never = async () => { throw new Error("It must not ask."); };
const deckOf = (more: Record<string, unknown> = {}) => ({ kind: "slides" as const, deck: readDeck({ title: "Kopi Kaki", slides: [slide("One", more), slide("Two")] }) });

describe("the disk", () => {
  it("saves a deck, a picture and a video, and says what each is", async () => {
    const space = chat().space();
    expect(space.makes).toEqual(["slides", "picture", "video"]);
    const deck = await space.make!("outputs/deck/kopi-kaki.pptx", deckOf(), never);
    expect(deck).toMatchObject({ name: "kopi-kaki/outputs/deck/kopi-kaki.pptx", text: expect.stringMatching(/^Saved kopi-kaki\/outputs\/deck\/kopi-kaki\.pptx \(3 slides, \d+ KB\)\.$/) });
    expect(Object.keys((await JSZip.loadAsync(fs.readFileSync(path.join(lab, "outputs/deck/kopi-kaki.pptx")))).files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(3);
    expect(await space.make!("outputs/social/post.png", { kind: "picture", page: readPage({ html: "<h1>Kopi</h1>" }) }, never)).toEqual({ name: "kopi-kaki/outputs/social/post.png", text: "Saved kopi-kaki/outputs/social/post.png (1080 × 1080, 70 B)." });
    expect(fs.readFileSync(path.join(lab, "outputs/social/post.png")).equals(PNG)).toBe(true);
    const video = await space.make!("outputs/video/launch.mp4", { kind: "video", film: readFilm({ scenes: [{ html: "<h1>A</h1>", seconds: 2 }, { html: "<h1>B</h1>", seconds: 3 }], width: 720, height: 1280 }) }, never);
    expect(video).toEqual({ name: "kopi-kaki/outputs/video/launch.mp4", text: "Saved kopi-kaki/outputs/video/launch.mp4 (720 × 1280, 5 seconds, 11 B)." });
    expect(fs.readFileSync(path.join(lab, "outputs/video/launch.mp4"), "utf8")).toBe("video 2 2+3");
    expect(drawn.map((d) => [d.width, d.height])).toEqual([[1080, 1080], [720, 1280], [720, 1280]]);
    expect(drawn[0].html).toContain("<body><h1>Kopi</h1></body>");
  });
  it("puts an attached picture into the page, and refuses one from the web before anything is drawn or asked", async () => {
    put("assets/logo.png", PNG); put("menu.csv", "a,b"); put("old.png", "mine");
    const space = chat().space();
    await space.make!("post.png", { kind: "picture", page: readPage({ html: `<img src="assets/logo.png">` }) }, never);
    expect(drawn[0].html).toContain(`<img src="data:image/png;base64,${PNG.toString("base64")}">`);
    await expect(space.make!("old.png", { kind: "picture", page: readPage({ html: `<img src="https://example.com/a.png">` }) }, never)).rejects.toThrow('A page cannot load anything from the web: "https://example.com/a.png".');
    await expect(space.make!("v.mp4", { kind: "video", film: readFilm({ scenes: [{ html: "ok", seconds: 1 }, { html: `<img src="//example.com/a.png">`, seconds: 1 }] }) }, never)).rejects.toThrow("A page cannot load anything from the web");
    await expect(space.make!("p2.png", { kind: "picture", page: readPage({ html: `<img src="menu.csv">` }) }, never)).rejects.toThrow("kopi-kaki/menu.csv is not a picture a page can show. Use PNG, JPEG, GIF, WebP or SVG.");
    await expect(space.make!("p3.png", { kind: "picture", page: readPage({ html: `<img src="nope.png">` }) }, never)).rejects.toThrow('There is no "nope.png".');
    expect(drawn).toHaveLength(1);
    expect(fs.existsSync(path.join(lab, "p2.png"))).toBe(false);
  });
  it("a slide's picture must be a PNG or JPEG that is attached", async () => {
    put("logo.png", PNG); put("menu.csv", "a,b");
    const space = chat().space();
    const made = await space.make!("deck.pptx", deckOf({ picture: "logo.png" }), never);
    expect("name" in made && made.name).toBe("kopi-kaki/deck.pptx");
    expect(Object.keys((await JSZip.loadAsync(fs.readFileSync(path.join(lab, "deck.pptx")))).files).some((n) => /^ppt\/media\/.+\.png$/.test(n))).toBe(true);
    await expect(space.make!("deck2.pptx", { kind: "slides", deck: readDeck({ title: "x", slides: [slide("a"), slide("b", { picture: "menu.csv" })] }) }, never)).rejects.toThrow("Slide 2: kopi-kaki/menu.csv is not a PNG or JPEG picture.");
    await expect(space.make!("deck.ppt", deckOf(), never)).rejects.toThrow("Give the deck a name that ends in .pptx");
    await expect(space.make!("../deck.pptx", deckOf(), never)).rejects.toThrow();
  });
  it("asks before it replaces a file that was there, and not for one it made", async () => {
    put("post.png", "mine");
    const space = chat().space(), asked: string[] = [], page = { kind: "picture" as const, page: readPage({ html: "x" }) };
    expect(await space.make!("post.png", page, async (name) => { asked.push(name); return "no"; })).toEqual({ refused: "no" });
    expect(fs.readFileSync(path.join(lab, "post.png"), "utf8")).toBe("mine");
    expect(drawn).toHaveLength(0);
    expect(await space.make!("post.png", page, async (name) => { asked.push(name); return "yes"; })).toMatchObject({ text: "Replaced kopi-kaki/post.png (1080 × 1080, 70 B)." });
    expect(await space.make!("post.png", page, never)).toMatchObject({ text: "Replaced kopi-kaki/post.png (1080 × 1080, 70 B)." });
    expect(asked).toEqual(["kopi-kaki/post.png", "kopi-kaki/post.png"]);
  });
  it("a computer without H.264 makes a WebM file with the same name, and says so", async () => {
    webm = true;
    put("launch.webm", "mine");
    const space = chat().space(), film = { kind: "video" as const, film: readFilm({ scenes: [{ html: "a", seconds: 1 }] }) }, asked: string[] = [];
    const made = await space.make!("launch.mp4", film, async (name) => { asked.push(name); return "yes"; });
    expect(made).toEqual({ name: "kopi-kaki/launch.webm", text: `${WEBM_INSTEAD} Replaced kopi-kaki/launch.webm (1080 × 1920, 1 seconds, 9 B).` });
    expect(asked).toEqual(["kopi-kaki/launch.webm"]);
    expect(fs.existsSync(path.join(lab, "launch.mp4"))).toBe(false);
  });
  it("without a drawer there is a deck only; without an opener no file_open", async () => {
    const space = chat({ render: null, open: false }).space();
    expect(space.makes).toEqual(["slides"]);
    expect(space.open).toBeUndefined();
    await expect(space.make!("post.png", { kind: "picture", page: readPage({ html: "x" }) }, never)).rejects.toThrow("This computer cannot make a picture.");
  });
  it("opens a file of a kind the app opens, and nothing else", async () => {
    put("outputs/index.html", "<h1>x</h1>"); put("run.command", "rm -rf /"); put("outputs/deck.pptx", "x");
    const space = chat().space();
    expect(await space.open!("outputs/index.html")).toBe("kopi-kaki/outputs/index.html");
    expect(await space.open!("kopi-kaki/outputs/deck.pptx")).toBe("kopi-kaki/outputs/deck.pptx");
    expect(opened).toEqual([path.join(lab, "outputs/index.html"), path.join(lab, "outputs/deck.pptx")]);
    await expect(space.open!("run.command")).rejects.toThrow(NOT_OPENED);
    await expect(space.open!("outputs")).rejects.toThrow("kopi-kaki/outputs is a folder. Name a file in it.");
    await expect(space.open!("nope.html")).rejects.toThrow('There is no "nope.html".');
    await expect(space.open!("../x.html")).rejects.toThrow();
    await expect(space.open!("/etc/hosts")).rejects.toThrow();
    expect(opened).toHaveLength(2);
  });
});

describe("a chat that makes things", () => {
  const provider = async (handler: Parameters<typeof serve>[0]) => { const s = await serve(handler); stubs.push(s); return s; };
  const toolsOf = (req: { body: any }): string[] => req.body.tools.map((t: any) => t.function.name);
  it("makes a deck, a picture and a video, opens one, and keeps what was saved on the run", async () => {
    const { team, atlas } = trio();
    const replies = [
      toolCall("slides_write", { path: "outputs/deck/kopi-kaki.pptx", title: "Kopi Kaki", slides: [{ title: "Why", bullets: ["a", "b"] }] }),
      toolCall("picture_write", { path: "outputs/social/post.png", html: "<h1>Kopi</h1>" }),
      toolCall("video_write", { path: "outputs/video/launch.mp4", scenes: [{ html: "<h1>A</h1>", seconds: 2 }] }),
      toolCall("file_open", { path: "outputs/deck/kopi-kaki.pptx" }),
      say("All three are in outputs."),
    ];
    const stub = await provider((_req, n) => ({ json: replies[n - 1] }));
    const run = await new Engine(fakeHost(team, stub.url, { ask: never })).start(atlas.id, "Make the launch kit", "chat", { direct: true, files: chat().space() }).done;
    expect(run).toMatchObject({ status: "succeeded", saved: ["kopi-kaki/outputs/deck/kopi-kaki.pptx", "kopi-kaki/outputs/social/post.png", "kopi-kaki/outputs/video/launch.mp4"] });
    expect(run.steps.map((s) => s.title)).toEqual(["Made kopi-kaki/outputs/deck/kopi-kaki.pptx", "Made kopi-kaki/outputs/social/post.png", "Made kopi-kaki/outputs/video/launch.mp4", "Opened kopi-kaki/outputs/deck/kopi-kaki.pptx"]);
    expect(toolMessages(stub.seen[1])[0].content).toMatch(/^Saved kopi-kaki\/outputs\/deck\/kopi-kaki\.pptx \(2 slides, \d+ KB\)\.$/);
    expect(toolMessages(stub.seen[4]).at(-1).content).toBe("Opened kopi-kaki/outputs/deck/kopi-kaki.pptx.");
    expect(opened).toEqual([path.join(lab, "outputs/deck/kopi-kaki.pptx")]);
    expect(toolsOf(stub.seen[0])).toEqual(expect.arrayContaining(["files_list", "file_read", "file_write", "slides_write", "picture_write", "video_write", "file_open"]));
    expect(systemOf(stub.seen[0])).toContain("Make a presentation with slides_write");
    expect(systemOf(stub.seen[0])).toContain("open it for them with file_open");
  });
  it("an agent that is handed a part makes things too, and cannot open them", async () => {
    const { team, atlas } = trio();
    const stub = await provider((req) => {
      const done = toolMessages(req).length > 0;
      if (systemOf(req).startsWith("You are Nova,")) return { json: done ? say("Done.") : toolCall("picture_write", { path: "nova.png", html: "x" }) };
      return { json: done ? say("Nova made it.") : toolCall("delegate_task", { to: "Nova", task: "Make nova.png" }) };
    });
    const host = fakeHost(team, stub.url);
    const run = await new Engine(host).start(atlas.id, "Go", "chat", { files: chat().space() }).done;
    expect(run.saved).toEqual(["kopi-kaki/nova.png"]);
    const nova = stub.seen.find((r) => systemOf(r).startsWith("You are Nova,"))!;
    expect(toolsOf(nova)).toEqual(expect.arrayContaining(["file_write", "slides_write", "picture_write", "video_write"]));
    expect(toolsOf(nova)).not.toContain("file_open");
    expect(systemOf(nova)).toContain("Never say a file was saved unless the tool said so.");
    expect(systemOf(nova)).not.toContain("file_open");
  });
  it("work that did not come from the CEO's own words has no file_open; a chat with one file has it and no makers", async () => {
    const { team, atlas } = trio();
    const stub = await provider(() => ({ json: say("Ok.") }));
    const engine = new Engine(fakeHost(team, stub.url));
    await engine.start(atlas.id, "From a webhook", "webhook", { files: chat().space() }).done;
    expect(toolsOf(stub.seen[0])).toContain("slides_write");
    expect(toolsOf(stub.seen[0])).not.toContain("file_open");
    const one = new ChatFiles({ dir: path.join(root, "data", "company"), data: path.join(root, "data"), fit, changed: () => {}, render, open: async () => {} });
    one.clear();
    one.add([put("brief.md", "Brief")]);
    await engine.start(atlas.id, "Open the brief", "chat", { files: one.space() }).done;
    expect(toolsOf(stub.seen[1])).toEqual(expect.arrayContaining(["files_list", "file_read", "file_open"]));
    for (const name of ["file_write", "slides_write", "picture_write", "video_write"]) expect(toolsOf(stub.seen[1])).not.toContain(name);
  });
  it("an agent on a subscription gets the same tools, and they save through the app", async () => {
    const { team, atlas } = trio();
    team.members = team.members.map((m) => (m.id === atlas.id ? { ...m, runner: "claude-code" as const } : m));
    let offered: string[] = [], system = "";
    const host = fakeHost(team, "http://127.0.0.1:9", {
      subscription: async (job: SubscriptionJob) => {
        offered = job.tools.map((x) => x.name); system = job.system;
        const made = await job.call("picture_write", { path: "outputs/social/post.png", html: "<h1>Kopi</h1>" });
        return `${made.text} ${(await job.call("file_open", { path: "outputs/social/post.png" })).text}`;
      },
    });
    const run = await new Engine(host).start(atlas.id, "Make a post", "chat", { direct: true, files: chat().space() }).done;
    expect(offered).toEqual(expect.arrayContaining(["file_write", "slides_write", "picture_write", "video_write", "file_open"]));
    expect(system).toContain("Make a presentation with slides_write");
    expect(run).toMatchObject({ status: "succeeded", output: "Saved kopi-kaki/outputs/social/post.png (1080 × 1080, 70 B). Opened kopi-kaki/outputs/social/post.png.", saved: ["kopi-kaki/outputs/social/post.png"] });
  });
  it("says what is wrong, and a no leaves the file as it was", async () => {
    put("post.png", "mine");
    const { team, atlas } = trio(), asks: Omit<Ask, "id" | "at">[] = [];
    const replies = [
      toolCall("slides_write", { path: "deck.ppt", title: "x", slides: [{ title: "a" }] }),
      toolCall("slides_write", { path: "deck.pptx", title: "x", slides: [] }),
      toolCall("video_write", { path: "v.mp4", scenes: [{ html: "a", seconds: 30 }] }),
      toolCall("picture_write", { path: "post.png", html: "<b>new</b>" }),
      toolCall("file_open", { path: "nope.html" }),
      say("Nothing was made."),
    ];
    const stub = await provider((_req, n) => ({ json: replies[n - 1] }));
    const run = await new Engine(fakeHost(team, stub.url, { ask: async (a) => { asks.push(a); return "no"; } })).start(atlas.id, "Go", "chat", { direct: true, files: chat().space() }).done;
    const said = toolMessages(stub.seen[5]).map((m) => m.content);
    expect(said).toEqual([
      "Give the deck a name that ends in .pptx, such as outputs/deck/kopi-kaki.pptx.", "A deck needs at least one slide.", "Scene 1: a scene lasts from 1 to 15 seconds.", SAID_NO,
      'There is no "nope.html". Use files_list to see what is there.',
    ]);
    expect(asks).toMatchObject([{ agent: "Atlas", tool: "picture_write", replaces: "kopi-kaki/post.png", details: [{ name: "kopi-kaki/post.png", value: "A picture of 1080 × 1080 pixels" }] }]);
    expect(run.saved).toBeUndefined();
    expect(fs.readFileSync(path.join(lab, "post.png"), "utf8")).toBe("mine");
  });
});
