// Files and folders in the chat (spec section 57): names, the disk, the readers, and runs against a fake provider.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatFiles } from "../electron/chatFiles";
import { plainText, readable, type Fit } from "../electron/readable";
import { openTeamEndpoint } from "../electron/subscriptionRunner";
import { newlyAttached, readTurns, sendCheck } from "../shared/workforce/assistant";
import { Engine, SAID_NO } from "../shared/workforce/engine";
import { NOTHING_ATTACHED, NO_PICTURES, attachedText, fileTools, newPlace, opens, partOf, placeName, placesOf, sizeText, uniqueName, type AttachedAt } from "../shared/workforce/files";
import type { Ask } from "../shared/workforce/types";
import { claude, fakeHost, say, serve, systemOf, toolCall, toolMessages, trio, type Stub } from "./stub";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const fit: Fit = (bytes, mime) => ({ picture: { mime, data: bytes.toString("base64") }, width: 1, height: 1 });

/** A zip as Office writes one: packed entries and a directory at the end. */
function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [], directory: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const packed = zlib.deflateRawSync(Buffer.from(text)), title = Buffer.from(name);
    const local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(packed.length, 18); local.writeUInt16LE(title.length, 26);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20); entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, title, packed); directory.push(entry, title);
    at += 30 + title.length + packed.length;
  }
  const end = Buffer.alloc(22), dir = Buffer.concat(directory);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

describe("names (the vectors of spec section 57)", () => {
  const attached: AttachedAt[] = [{ id: "1", name: "kopi-kaki", kind: "folder", path: "/u/kopi-kaki" }, { id: "2", name: "brief.md", kind: "file", path: "/u/docs/brief.md" }];
  const first = (name: string) => placeName(placesOf(attached, name)[0]);
  it("finds what a name means", () => {
    for (const name of ["brief.md", "Brief.MD", "/u/docs/brief.md"]) expect(first(name)).toBe("brief.md");
    for (const name of ["kopi-kaki/menu.csv", "menu.csv", ".\\menu.csv", "/u/kopi-kaki/menu.csv"]) expect(first(name)).toBe("kopi-kaki/menu.csv");
    expect(first("kopi-kaki")).toBe("kopi-kaki");
    const windows: AttachedAt[] = [{ id: "1", name: "lab", kind: "folder", path: "C:\\Users\\Sam\\Desktop\\lab" }];
    expect(placeName(placesOf(windows, "c:\\users\\sam\\desktop\\LAB\\a\\b.md")[0])).toBe("lab/a/b.md");
  });
  it("refuses what is not attached", () => {
    for (const name of ["../x", "kopi-kaki/../x", ".env", "a/.git/config", "/etc/passwd", "/u/kopi-kaki-old/x", "/u/kopi-kaki/../docs/x"]) expect(() => placesOf(attached, name), name).toThrow();
  });
  it("refuses names a file cannot have", () => {
    for (const name of ["a:b.md", "con.txt", "end.", "nul", "a|b"]) expect(() => placesOf(attached, name, true), name).toThrow(/cannot be the name/);
    expect(() => newPlace(placesOf(attached, "brief.md", true), "brief.md")).toThrow(/attached by itself/);
    expect(placeName(newPlace(placesOf(attached, "outputs/a.md", true), "outputs/a.md"))).toBe("kopi-kaki/outputs/a.md");
    expect(() => newPlace(placesOf(attached, "kopi-kaki", true), "kopi-kaki")).toThrow(/Give the file a name/);
  });
  it("asks which folder when there are several", () => {
    const two: AttachedAt[] = [{ id: "1", name: "a", kind: "folder", path: "/x/a" }, { id: "2", name: "b", kind: "folder", path: "/x/b" }];
    expect(() => newPlace(placesOf(two, "new.md", true), "new.md")).toThrow("Say which folder: a/… or b/….");
    expect(placeName(newPlace(placesOf(two, "b/new.md", true), "b/new.md"))).toBe("b/new.md");
    expect(placeName(newPlace(placesOf(two, "/x/b/new.md", true), "/x/b/new.md"))).toBe("b/new.md");
  });
  it("names, sizes and parts", () => {
    const names: string[] = [];
    for (const n of ["notes.md", "notes.md", "Notes.md", "lab", "lab"]) names.push(uniqueName(n, names));
    expect(names).toEqual(["notes.md", "notes (2).md", "Notes (3).md", "lab", "lab (2)"]);
    expect([900, 2048, 1_572_864].map(sizeText)).toEqual(["900 B", "2 KB", "1.5 MB"]);
    const long = "x".repeat(45_000);
    expect(partOf(long)).toContain("(Characters 1 to 20,000 of 45,000. Read on with from: 20001.)");
    expect(partOf(long, 20_001)).toContain("(Characters 20,001 to 40,000 of 45,000. Read on with from: 40001.)");
    expect(partOf(long, 40_001)).toMatch(/\(Characters 40,001 to 45,000 of 45,000\.\)$/);
    expect(() => partOf(long, 50_000)).toThrow("The file has 45,000 characters.");
    expect([opens("a.HTML"), opens("a.command"), opens("a.bat"), opens("a")]).toEqual([true, false, false, false]);
  });
  it("tells the agent, and offers file_write only with a folder", () => {
    expect(attachedText(attached)).toMatch(/\n- kopi-kaki \(folder\)\n- brief\.md$/);
    expect(attachedText(attached)).not.toContain("/u/");
    expect(attachedText(attached, true)).toContain("- kopi-kaki (folder): /u/kopi-kaki");
    expect(attachedText([attached[1]])).not.toContain("file_write");
    expect(fileTools([attached[1]]).map((t) => t.name)).toEqual(["files_list", "file_read"]);
    expect(fileTools([])).toEqual([]);
  });
  it("the chat keeps the names with its turns", () => {
    const chips = [{ id: "1", name: "a.md", kind: "file" as const }, { id: "2", name: "b", kind: "folder" as const }];
    expect(newlyAttached(chips, [{ owner: true, text: "Hi", files: ["a.md"] }])).toEqual(["b"]);
    expect(readTurns(JSON.stringify([{ owner: true, text: "Hi", files: ["a.md", 3] }, { owner: false, text: "Yes", files: [] }]))).toEqual([{ owner: true, text: "Hi", files: ["a.md"] }, { owner: false, text: "Yes" }]);
    expect(sendCheck({ text: " ", files: true, agent: true, busy: false, consent: true })).toBe("send");
    expect(sendCheck({ text: " ", files: false, agent: true, busy: false, consent: true })).toBe("nothing");
  });
});

let root: string, lab: string, files: ChatFiles, stubs: Stub[] = [];
const put = (name: string, text: string | Buffer) => { const f = path.join(lab, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const open = () => new ChatFiles({ dir: path.join(root, "data", "company"), data: path.join(root, "data"), fit, changed: () => {} });
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "chat-files-")));
  lab = path.join(root, "kopi-kaki");
  fs.mkdirSync(path.join(root, "data", "company"), { recursive: true });
  fs.mkdirSync(lab);
  files = open();
});
afterEach(async () => {
  fs.rmSync(root, { recursive: true, force: true });
  await Promise.all(stubs.map((s) => s.close()));
  stubs = [];
});
const yes = async () => "yes" as const;
const never = async () => { throw new Error("It must not ask."); };

describe("the disk", () => {
  it("lists nearest first, without hidden names and node_modules", async () => {
    put("website-brief.md", "Brief"); put("menu.csv", "x".repeat(2048)); put("assets/logo.png", PNG); put(".env", "SECRET"); put("node_modules/a/index.js", "x"); put(".git/config", "x");
    files.add([lab]);
    expect(await files.space().list("")).toBe(["kopi-kaki/", "kopi-kaki/assets/", "kopi-kaki/menu.csv (2 KB)", "kopi-kaki/website-brief.md (5 B)", "kopi-kaki/assets/logo.png (70 B)"].join("\n"));
    expect(await files.space().list("assets")).toBe("kopi-kaki/assets/logo.png (70 B)");
    fs.mkdirSync(path.join(lab, "outputs"));
    expect(await files.space().list("outputs")).toBe("kopi-kaki/outputs/ is empty.");
    await expect(files.space().list("nope")).rejects.toThrow('There is no "nope". Use files_list to see what is there.');
    for (let i = 0; i < 310; i++) put(`many/${i}.txt`, "x");
    expect((await files.space().list("many")).split("\n")).toHaveLength(301);
  });
  it("reads, saves, and makes the folders on the way", async () => {
    put("website-brief.md", "# Brief\nWarm colours.");
    files.add([lab]);
    const space = files.space();
    expect((await space.read("website-brief.md", 1)).text).toBe("# Brief\nWarm colours.");
    expect(await space.write("outputs/website/index.html", "<h1>咖啡</h1>", never)).toEqual({ name: "kopi-kaki/outputs/website/index.html", text: "Saved kopi-kaki/outputs/website/index.html (15 B)." });
    expect(fs.readFileSync(path.join(lab, "outputs/website/index.html"), "utf8")).toBe("<h1>咖啡</h1>");
    // Its own file again: no question, until the person changes it.
    expect(await space.write("outputs/website/index.html", "<h1>2</h1>", never)).toMatchObject({ text: expect.stringContaining("Replaced") });
    expect(fs.readdirSync(path.join(lab, "outputs/website"))).toEqual(["index.html"]);
    put("outputs/website/index.html", "<h1>Mine, and longer</h1>");
    expect(await space.write("outputs/website/index.html", "x", async () => "no")).toEqual({ refused: "no" });
    expect(fs.readFileSync(path.join(lab, "outputs/website/index.html"), "utf8")).toBe("<h1>Mine, and longer</h1>");
    expect(await files.saved("kopi-kaki/outputs/website/index.html")).toEqual({ file: path.join(lab, "outputs/website/index.html"), open: true });
  });
  it("asks before it replaces a file that was there", async () => {
    put("menu.csv", "mine");
    files.add([lab]);
    const asked: string[] = [];
    await files.space().write("menu.csv", "new", async (name) => { asked.push(name); return "yes"; });
    expect(asked).toEqual(["kopi-kaki/menu.csv"]);
    await expect(files.space().write("menu.csv/a.md", "x", yes)).rejects.toThrow(/is a file, not a folder/);
    fs.mkdirSync(path.join(lab, "assets"));
    await expect(files.space().write("assets", "x", yes)).rejects.toThrow(/is a folder/);
  });
  it.skipIf(process.platform === "win32")("does not follow a link out of the folder", async () => {
    fs.mkdirSync(path.join(root, "private"));
    fs.writeFileSync(path.join(root, "private", "secret.txt"), "SECRET");
    fs.symlinkSync(path.join(root, "private"), path.join(lab, "way-out"));
    fs.symlinkSync(path.join(root, "private", "secret.txt"), path.join(lab, "secret.txt"));
    put(".env", "SECRET"); fs.symlinkSync(path.join(lab, ".env"), path.join(lab, "env.txt"));
    files.add([lab]);
    const space = files.space();
    expect(await space.list("")).toBe("kopi-kaki/\nkopi-kaki/env.txt (6 B)");
    for (const name of ["secret.txt", "way-out/secret.txt", "env.txt"]) await expect(space.read(name, 1), name).rejects.toThrow();
    await expect(space.write("way-out/new.md", "x", yes)).rejects.toThrow(/not attached/);
    await expect(space.write("way-out/deep/new.md", "x", yes)).rejects.toThrow(/not attached/);
    expect(fs.readdirSync(path.join(root, "private"))).toEqual(["secret.txt"]);
  });
  it("what is attached is kept, limited and taken off without touching the files", () => {
    const a = put("a.md", "A"), b = put("sub/a.md", "B");
    files.add([a, b, a]);
    expect(open().attached.map((x) => x.name)).toEqual(["a.md", "a (2).md"]);
    files.remove(files.attached[0].id);
    expect(files.attached.map((x) => x.name)).toEqual(["a (2).md"]);
    expect(() => files.add([root])).toThrow(/app's own data/);
    expect(() => files.add([path.join(root, "data", "company")])).toThrow(/app's own data/);
    expect(() => files.add(Array.from({ length: 20 }, (_, i) => put(`${i}.txt`, "x")))).toThrow(/At most 20/);
    expect(files.attached).toHaveLength(1);
    files.paste(PNG); files.paste(PNG);
    expect(files.attached.map((x) => x.name)).toEqual(["a (2).md", "Pasted picture 1.png", "Pasted picture 2.png"]);
    files.clear();
    expect(open().attached).toEqual([]);
    expect(fs.existsSync(a) && fs.existsSync(b)).toBe(true);
    expect(fs.existsSync(path.join(root, "data", "company", "chat-pictures"))).toBe(false);
  });
});

describe("the readers", () => {
  const textOf = async (name: string, bytes: Buffer) => { const r = await readable(name, bytes, fit); return "text" in r ? r.text : r.about; };
  it("text in its usual codes", () => {
    expect(plainText(Buffer.from("\ufeffKopi 咖啡"))).toBe("Kopi 咖啡");
    expect(plainText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Kopi", "utf16le")]))).toBe("Kopi");
    expect(plainText(Buffer.from([0x63, 0x61, 0x66, 0xe9]))).toBe("café");
    expect(() => plainText(Buffer.from([1, 0, 2]))).toThrow("This kind of file cannot be read.");
  });
  it("Word, PowerPoint and Excel", async () => {
    expect(await textOf("a.docx", zip({ "word/document.xml": `<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Plan &amp; menu</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">One </w:t></w:r><w:r><w:t>two</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Kopi</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1.80</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>` }))).toBe("# Plan & menu\nOne two\n| Kopi | 1.80 |");
    expect(await textOf("a.pptx", zip({ "ppt/slides/slide10.xml": "<a:p><a:r><a:t>Last</a:t></a:r></a:p>", "ppt/slides/slide2.xml": "<a:p><a:r><a:t>First</a:t></a:r></a:p>" }))).toBe("## Slide 1\nFirst\n\n## Slide 2\nLast");
    expect(await textOf("a.xlsx", zip({
      "xl/workbook.xml": `<workbook><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>`, "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/sharedStrings.xml": "<sst><si><t>Day</t></si><si><r><t>Cu</t></r><r><t>ps</t></r></si></sst>", "xl/styles.xml": `<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
      "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" s="1"><v>46387</v></c><c r="B2"/><c r="C2"><v>42</v></c></row></sheetData></worksheet>`,
    }))).toBe("## Sheet: Sales\nDay\t\tCups\n2026-12-31\t\t42");
    await expect(textOf("a.docx", Buffer.from("not a zip"))).rejects.toThrow(/damaged/);
    await expect(textOf("a.xls", Buffer.from("x"))).rejects.toThrow(/Save it as .docx/);
  });
  it("PDF", async () => {
    const content = "BT /F1 24 Tf 20 100 Td (Kopi Kaki price list) Tj ET";
    const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
    let text = "%PDF-1.4\n"; const at: number[] = [];
    objects.forEach((o, i) => { at.push(text.length); text += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const start = text.length;
    text += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
    expect(await textOf("a.pdf", Buffer.from(text, "latin1"))).toBe("## Page 1\nKopi Kaki price list");
  });
});

describe("a chat with files", () => {
  const provider = async (handler: Parameters<typeof serve>[0]) => { const s = await serve(handler); stubs.push(s); return s; };
  it("reads the brief, saves the page, and keeps what was saved on the run", async () => {
    put("website-brief.md", "Warm colours."); files.add([lab]);
    const { team, atlas } = trio();
    const replies = [toolCall("file_read", { path: "website-brief.md" }), toolCall("file_write", { path: "outputs/index.html", text: "<h1>Kopi</h1>" }), say("Saved it.")];
    const stub = await provider((_req, n) => ({ json: replies[n - 1] }));
    const host = fakeHost(team, stub.url, { ask: async () => { throw new Error("It must not ask."); } });
    const run = await new Engine(host).start(atlas.id, "Build the page", "chat", { direct: true, files: files.space() }).done;
    expect(run).toMatchObject({ status: "succeeded", output: "Saved it.", saved: ["kopi-kaki/outputs/index.html"] });
    expect(run.steps.map((s) => s.title)).toEqual(["Read website-brief.md", "Saved kopi-kaki/outputs/index.html"]);
    expect(systemOf(stub.seen[0])).toContain("## Attached files");
    expect(systemOf(stub.seen[0])).not.toContain(root);
    expect(toolMessages(stub.seen[1])[0].content).toBe("Warm colours.");
  });
  it("an agent that is handed a part reaches the files, and what it saves is on the first run", async () => {
    put("a.md", "A"); files.add([lab]);
    const { team, atlas } = trio();
    const stub = await provider((req) => {
      const done = toolMessages(req).length > 0;
      if (systemOf(req).startsWith("You are Nova,")) return { json: done ? say("Done.") : toolCall("file_write", { path: "nova.md", text: "By Nova" }) };
      return { json: done ? say("Nova saved it.") : toolCall("delegate_task", { to: "Nova", task: "Write nova.md" }) };
    });
    const host = fakeHost(team, stub.url);
    const run = await new Engine(host).start(atlas.id, "Go", "chat", { files: files.space() }).done;
    expect(run.saved).toEqual(["kopi-kaki/nova.md"]);
    expect(host.runs.find((r) => r.parentRunId === run.id)?.saved).toBeUndefined();
    expect(fs.readFileSync(path.join(lab, "nova.md"), "utf8")).toBe("By Nova");
  });
  it("a no leaves the file as it was", async () => {
    put("menu.csv", "mine"); files.add([lab]);
    const { team, atlas } = trio(), asks: Omit<Ask, "id" | "at">[] = [];
    const stub = await provider((req) => ({ json: toolMessages(req).length ? say("I did not change it.") : toolCall("file_write", { path: "menu.csv", text: "new" }) }));
    const host = fakeHost(team, stub.url, { ask: async (a) => { asks.push(a); return "no"; } });
    const run = await new Engine(host).start(atlas.id, "Change it", "chat", { files: files.space() }).done;
    expect(asks).toMatchObject([{ agent: "Atlas", replaces: "kopi-kaki/menu.csv", details: [{ name: "kopi-kaki/menu.csv", value: "new" }] }]);
    expect(toolMessages(stub.seen[1])[0].content).toBe(SAID_NO);
    expect(run.saved).toBeUndefined();
    expect(fs.readFileSync(path.join(lab, "menu.csv"), "utf8")).toBe("mine");
  });
  it("a chat with nothing attached says how to attach; other work says nothing", async () => {
    const { team, atlas } = trio();
    const stub = await provider(() => ({ json: say("Press +.") }));
    const engine = new Engine(fakeHost(team, stub.url));
    await engine.start(atlas.id, "Read C:\\lab", "chat", { files: files.space() }).done;
    await engine.start(atlas.id, "Read C:\\lab", "task").done;
    expect(systemOf(stub.seen[0])).toContain(NOTHING_ATTACHED);
    expect(systemOf(stub.seen[1])).not.toContain(NOTHING_ATTACHED);
    for (const req of stub.seen) expect(req.body.tools.map((t: any) => t.function.name)).not.toContain("file_read");
  });
  it("a picture follows the tool results in the OpenAI format, and is left out when the model refuses it", async () => {
    put("logo.png", PNG); files.add([lab]);
    const { team, atlas } = trio();
    let refuse = false;
    const stub = await provider((req) => {
      const text = JSON.stringify(req.body.messages);
      if (refuse && text.includes("image_url")) return { status: 400, json: { error: { message: "No images." } } };
      return { json: toolMessages(req).length ? say("A cup.") : toolCall("file_read", { path: "logo.png" }) };
    });
    const engine = new Engine(fakeHost(team, stub.url));
    expect((await engine.start(atlas.id, "Look", "chat", { files: files.space() }).done).output).toBe("A cup.");
    const messages = stub.seen[1].body.messages;
    expect(messages.map((m: any) => m.role)).toEqual(["system", "user", "assistant", "tool", "user"]);
    expect(messages[4].content[1]).toEqual({ type: "image_url", image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` } });
    refuse = true;
    expect((await engine.start(atlas.id, "Look", "chat", { files: files.space() }).done).output).toBe("A cup.");
    expect(stub.seen.at(-1)!.body.messages.at(-1)).toEqual({ role: "user", content: NO_PICTURES });
  });
  it("a picture is in the tool result for Claude and in the answer to the subscription programs", async () => {
    put("logo.png", PNG); files.add([lab]);
    const { team, atlas } = trio("anthropic", "claude-haiku-5-5");
    const stub = await provider((_req, n) => ({ json: n === 1 ? claude("tool_use", [{ type: "tool_use", id: "t1", name: "file_read", input: { path: "logo.png" } }]) : claude("end_turn", [{ type: "text", text: "A cup." }]) }));
    await new Engine(fakeHost(team, stub.url)).start(atlas.id, "Look", "chat", { files: files.space() }).done;
    expect(stub.seen[1].body.messages[2].content[0]).toEqual({ type: "tool_result", tool_use_id: "t1", is_error: false, content: [{ type: "text", text: "The picture kopi-kaki/logo.png (1 × 1)." }, { type: "image", source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") } }] });
    const endpoint = await openTeamEndpoint([], async () => ({ text: "Here", isError: false, picture: { mime: "image/png", data: "AAAA" } }), "1");
    const res = await fetch(endpoint.url, { method: "POST", headers: { Authorization: `Bearer ${endpoint.token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "file_read", arguments: {} } }) });
    expect((await res.json()).result.content).toEqual([{ type: "text", text: "Here" }, { type: "image", data: "AAAA", mimeType: "image/png" }]);
    await endpoint.close();
  });
});
