// The files and folders attached to the chat (spec section 57). This is the only place that knows their paths: the
// window gets names, and an agent reaches nothing that is not in the list.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ATTACH_MAX, FILE_MAX, FileProblem, LIST_MAX, TOO_MANY_ATTACHED, TOO_WIDE, WRITE_MAX, extensionOf, newPlace, opens, partOf, placeName, placesOf, sizeText, uniqueName,
  type Attached, type AttachedAt, type FileSpace, type Place,
} from "../shared/workforce/files";
import { INLINE_MAX, NOT_OPENED, PICTURE_TYPES, WEBM_INSTEAD, about, checkName, pageOf, pictureSize, picturesIn, whatOf, withPictures, type Output, type OutputKind, type Page } from "../shared/workforce/outputs";
import { SCAN, SCAN_LIMITS, pathInside, scanOpens, type ScanFiles } from "../shared/workforce/ontologyScan";
import { NOT_SAID, NOT_SAID_SILENT, NO_SOUND, mix, pcm16, readWav, toRate, trimmed, type Voice } from "../shared/workforce/sound";
import { readJson, replaceFile, writeAtomic } from "./files";
import { readable, type Fit } from "./readable";
import { makeDeck, type SlidePicture } from "./slides";

const SKIP = new Set(["node_modules"]);
const inside = (root: string, file: string) => file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const GONE = new Set(["ENOENT", "ENOTDIR"]);
const noSuch = (name: string) => `There is no "${name}". Use files_list to see what is there.`;
const code = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? "";
/** What went wrong with the disk, in words. */
function trouble(e: unknown, name: string): FileProblem {
  if (e instanceof FileProblem) return e;
  if (GONE.has(code(e))) return new FileProblem(noSuch(name));
  if (code(e) === "EPERM" || code(e) === "EACCES") return new FileProblem(`This computer does not let the app open "${name}".`);
  if (code(e) === "EBUSY") return new FileProblem(`"${name}" is open in another program. Close it there and try again.`);
  if (code(e) === "ENOSPC") return new FileProblem("The disk is full.");
  return new FileProblem(`"${name}" could not be opened.`);
}

/**
 * What the CEO may choose for a scan of the Company Ontology (spec section 74): not the whole disk, the home folder, a
 * folder above it, or the Library. These hold far more than the company. Both paths are real ones, links followed.
 */
export function mayScan(real: string, home: string, p: Pick<typeof path, "sep" | "parse" | "join"> = path): boolean {
  const within = (root: string, file: string) => file === root || file.startsWith(root.endsWith(p.sep) ? root : root + p.sep);
  return p.parse(real).root !== real && !within(real, home) && !within(p.join(home, "Library"), real);
}

export interface ChatFilesDeps {
  /** Where the list is kept, and pasted pictures. In the company's own folder on this device. */
  dir: string;
  /** The app's own data: no folder that holds it, or is in it, can be attached. */
  data: string;
  fit: Fit;
  changed(): void;
  /** Says words into a WAV file with the computer's own voice. Without it a video has music only. */
  speak?: (words: string) => Promise<Buffer>;
  /** Draws a page and puts pictures together as a video (spec section 58). Without it there is no picture_write or video_write. */
  render?: { picture(html: string, width: number, height: number): Promise<Buffer>; video(stills: Buffer[], seconds: number[], width: number, height: number, sound?: Int16Array): Promise<{ bytes: Buffer; webm: boolean; sound?: "aac" | "opus" | null }> };
  /** Opens a file with its own app. Without it there is no file_open. */
  open?(file: string): Promise<void>;
}
type Replace = (name: string) => Promise<"yes" | "no" | "late">;
/** The bytes of a new file. `ext` when the file had to be of another kind than its name says. */
type Made = { bytes: Buffer | string; ext?: string; note?: string; /** What is said of the file, in place of what was worked out before it was made. */ about?: string };

export class ChatFiles {
  private list: AttachedAt[] = [];
  /** The files agents wrote in this chat, as they left them. */
  private written = new Map<string, string>();
  private file: string;
  private pasted: string;

  constructor(private deps: ChatFilesDeps) {
    this.file = path.join(deps.dir, "chat-files.json");
    this.pasted = path.join(deps.dir, "chat-pictures");
    const { value } = readJson(this.file);
    if (Array.isArray(value)) this.list = value.filter((a): a is AttachedAt => !!a && ["id", "name", "path"].every((k) => typeof a[k] === "string") && (a.kind === "file" || a.kind === "folder")).slice(0, ATTACH_MAX);
  }

  get attached(): Attached[] {
    return this.list.map(({ id, name, kind }) => ({ id, name, kind }));
  }

  private save(list: AttachedAt[]) {
    this.list = list;
    writeAtomic(this.file, JSON.stringify(list));
    this.deps.changed();
  }

  /** Adds what the person chose. Either all of it, or nothing and the reason. */
  add(paths: string[]): void {
    const next = [...this.list];
    for (const given of paths) {
      const full = path.resolve(given);
      let real: string, stat: fs.Stats;
      try {
        real = fs.realpathSync.native(full);
        stat = fs.statSync(real);
      } catch (e) {
        throw trouble(e, path.basename(full));
      }
      if (next.some((a) => a.path === full)) continue;
      const kind = stat.isDirectory() ? "folder" as const : "file" as const;
      if (kind === "file" && !stat.isFile()) throw new FileProblem(`"${path.basename(full)}" is not a file.`);
      if (kind === "file" && stat.size > FILE_MAX) throw new FileProblem(`${path.basename(full)} is larger than ${sizeText(FILE_MAX)}.`);
      const data = fs.realpathSync.native(this.deps.data);
      if (kind === "folder" ? inside(real, data) || inside(data, real) : inside(data, real) && !inside(fs.existsSync(this.pasted) ? fs.realpathSync.native(this.pasted) : this.pasted, real)) throw new FileProblem(TOO_WIDE);
      if (next.length >= ATTACH_MAX) throw new FileProblem(TOO_MANY_ATTACHED);
      next.push({ id: crypto.randomUUID(), name: uniqueName(path.basename(full), next.map((a) => a.name)), kind, path: full });
    }
    if (next.length !== this.list.length) this.save(next);
  }

  /** A picture from the clipboard is kept as a file of its own until the chat ends. */
  paste(bytes: Buffer): void {
    if (bytes.length > FILE_MAX) throw new FileProblem(`The picture is larger than ${sizeText(FILE_MAX)}.`);
    const ext = bytes.subarray(1, 4).toString("latin1") === "PNG" ? "png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpg" : "";
    if (!ext) throw new FileProblem("This picture could not be read. Save it as a file and attach that.");
    fs.mkdirSync(this.pasted, { recursive: true });
    let n = 1;
    while (["png", "jpg"].some((e) => fs.existsSync(path.join(this.pasted, `Pasted picture ${n}.${e}`)))) n++;
    const file = path.join(this.pasted, `Pasted picture ${n}.${ext}`);
    fs.writeFileSync(file, bytes);
    this.add([file]);
  }

  /** Takes one off the chat. The person's own files are never touched. */
  remove(id: string): void {
    if (this.list.some((a) => a.id === id)) this.save(this.list.filter((a) => a.id !== id));
  }

  /** A new chat. */
  clear(): void {
    this.written.clear();
    if (this.list.length) this.save([]);
    fs.rmSync(this.pasted, { recursive: true, force: true });
  }

  /** What a run may use: the attachments as they are now. */
  space(): FileSpace {
    const attached = [...this.list];
    return {
      attached,
      list: (name) => this.listing(attached, name),
      read: (name, from) => this.read(attached, name, from),
      write: (name, text, replace) => this.write(attached, name, text, replace),
      makes: ["slides", ...(this.deps.render ? ["picture", "video"] as OutputKind[] : [])],
      make: (name, what, replace) => this.make(attached, name, what, replace),
      ...(this.deps.open ? { open: (name: string) => this.open(attached, name) } : {}),
    };
  }

  // ---- A scan for the Company Ontology (spec section 74) ----

  private scanFile = () => path.join(this.deps.dir, "ontology-scan-places.json");

  /** The places of the standing authorisation, with their paths: in this file on this computer only, never in the team file. */
  get scanPlaces(): AttachedAt[] {
    const { value } = readJson(this.scanFile());
    return Array.isArray(value) ? value.filter((a): a is AttachedAt => !!a && ["id", "name", "path"].every((k) => typeof a[k] === "string") && (a.kind === "file" || a.kind === "folder")).slice(0, SCAN_LIMITS.folders) : [];
  }
  keepScanPlaces(places: AttachedAt[] | null): void {
    if (places?.length) writeAtomic(this.scanFile(), JSON.stringify(places));
    else fs.rmSync(this.scanFile(), { force: true });
  }

  /** What the CEO chose for a scan, added to what was chosen before. Either all of it, or nothing and the reason. */
  scanAdd(have: AttachedAt[], paths: string[], home = os.homedir()): AttachedAt[] {
    const next = [...have];
    for (const given of paths) {
      const full = path.resolve(given);
      let real: string, stat: fs.Stats, realHome: string, data: string;
      try {
        real = fs.realpathSync.native(full);
        stat = fs.statSync(real);
        realHome = fs.realpathSync.native(home);
        data = fs.realpathSync.native(this.deps.data);
      } catch (e) {
        throw trouble(e, path.basename(full));
      }
      if (next.some((a) => a.path === full)) continue;
      const kind = stat.isDirectory() ? "folder" as const : "file" as const;
      if (kind === "file" && !stat.isFile()) throw new FileProblem(`"${path.basename(full)}" is not a file.`);
      if (kind === "file" && stat.size > FILE_MAX) throw new FileProblem(`${path.basename(full)} is larger than ${sizeText(FILE_MAX)}.`);
      // Nor a folder that holds the app's own data, or anything in it.
      if (!mayScan(real, realHome) || inside(data, real) || (kind === "folder" && inside(real, data))) throw new FileProblem(SCAN.tooWide);
      if (next.length >= SCAN_LIMITS.folders) throw new FileProblem(SCAN.tooMany);
      next.push({ id: crypto.randomUUID(), name: uniqueName(path.basename(full), next.map((a) => a.name)), kind, path: full });
    }
    return next;
  }

  /**
   * The files of a scan: the places the CEO picked, and nothing else. The same listing and reading as in a chat, held
   * once more to those places: every link is followed first and the real path must be in one of them.
   */
  scanFiles(picked: AttachedAt[]): ScanFiles {
    const words = (text: string) => text.replace(/\bfiles_list\b/g, "scan_files_list").replace(/\bfile_read\b/g, "scan_file_read");
    const said = (e: unknown) => new FileProblem(words(e instanceof FileProblem ? e.message : "It could not be opened."));
    return {
      list: async (name) => {
        try {
          return words(await this.listing(picked, name));
        } catch (e) {
          throw said(e);
        }
      },
      read: async (name) => {
        try {
          const places = placesOf(picked, name);
          if (!places.length) throw new FileProblem(SCAN.whichFile);
          const { place, file } = await this.find(places, name);
          const roots = (await Promise.all(picked.map((p) => fs.promises.realpath(p.path).catch(() => "")))).filter(Boolean);
          if (!pathInside(file, roots)) throw new FileProblem(`"${placeName(place)}" is a link to something that was not chosen.`);
          // The real file's own name decides too: a link called notes.txt does not open a key.
          const root = await fs.promises.realpath(place.at.path);
          if (!scanOpens(path.relative(root, file).split(path.sep).join("/") || path.basename(file))) throw new FileProblem(SCAN.notGiven);
          const read = await this.read(picked, name, 1);
          if ("picture" in read) throw new FileProblem(SCAN.notGiven);
          return read.text;
        } catch (e) {
          throw said(e);
        }
      },
    };
  }

  /** Where a file an agent saved is, to open it for the person, and whether the app opens that kind. */
  async saved(name: string): Promise<{ file: string; open: boolean }> {
    const { file } = await this.find(placesOf(this.list, name), name);
    return { file, open: opens(file) };
  }

  /** The real file of a place, checked: it is still in what is attached, whatever links are on the way. */
  private async real(place: Place): Promise<string> {
    const root = await fs.promises.realpath(place.at.path);
    const file = place.parts.length ? await fs.promises.realpath(path.join(root, ...place.parts)) : root;
    if (!inside(root, file)) throw new FileProblem(`"${placeName(place)}" is a link to something that is not attached.`);
    if (path.relative(root, file).split(path.sep).some((p) => p.startsWith("."))) throw new FileProblem("Files and folders whose name starts with a dot are left alone.");
    return file;
  }

  /** The first place that is there, or null. */
  private async look(places: Place[], name: string): Promise<{ place: Place; file: string } | null> {
    for (const place of places) {
      try {
        return { place, file: await this.real(place) };
      } catch (e) {
        if (!GONE.has(code(e))) throw trouble(e, name);
      }
    }
    return null;
  }

  private async find(places: Place[], name: string): Promise<{ place: Place; file: string }> {
    const found = await this.look(places, name);
    if (!found) throw new FileProblem(noSuch(name));
    return found;
  }

  private async listing(attached: AttachedAt[], name: string): Promise<string> {
    const places = placesOf(attached, name);
    const lines: string[] = [], queue: { root: string; folder: string; shown: string }[] = [];
    let more = false;
    if (places.length) {
      const { place, file } = await this.find(places, name);
      if (!(await fs.promises.stat(file)).isDirectory()) return `${placeName(place)} is a file. Open it with file_read.`;
      queue.push({ root: await fs.promises.realpath(place.at.path), folder: file, shown: `${placeName(place)}/` });
    } else {
      for (const at of attached) {
        try {
          const file = await fs.promises.realpath(at.path);
          if (at.kind === "file") lines.push(`${at.name} (${sizeText((await fs.promises.stat(file)).size)})`);
          else {
            lines.push(`${at.name}/`);
            queue.push({ root: file, folder: file, shown: `${at.name}/` });
          }
        } catch {
          lines.push(`${at.name} (it is no longer there)`);
        }
      }
    }
    const empty = queue.length === 1 && !lines.length ? `${queue[0].shown} is empty.` : "";
    for (let i = 0; i < queue.length && !more; i++) {
      const { root, folder, shown } = queue[i];
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(folder, { withFileTypes: true });
      } catch (e) {
        if (i === 0 && places.length) throw trouble(e, name);
        continue;
      }
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
        if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
        const full = path.join(folder, entry.name);
        let stat: fs.Stats;
        try {
          if (entry.isSymbolicLink() && !inside(root, await fs.promises.realpath(full))) continue;
          stat = await fs.promises.stat(full);
        } catch {
          continue;
        }
        if (!stat.isDirectory() && !stat.isFile()) continue;
        if (lines.length >= LIST_MAX) {
          more = true;
          break;
        }
        lines.push(`${shown}${entry.name}${stat.isDirectory() ? "/" : ` (${sizeText(stat.size)})`}`);
        // A link to a folder is shown but not followed, so a circle ends.
        if (stat.isDirectory() && !entry.isSymbolicLink()) queue.push({ root, folder: full, shown: `${shown}${entry.name}/` });
      }
    }
    return lines.length ? `${lines.join("\n")}${more ? `\n(Only the first ${LIST_MAX}. Give the path of a folder to see more of it.)` : ""}` : empty || "Nothing is there.";
  }

  private async read(attached: AttachedAt[], name: string, from: number) {
    const places = placesOf(attached, name);
    if (!places.length) throw new FileProblem("Say which file.");
    const { place, file } = await this.find(places, name), shown = placeName(place);
    try {
      const stat = await fs.promises.stat(file);
      if (stat.isDirectory()) throw new FileProblem(`${shown} is a folder. See what is in it with files_list.`);
      if (!stat.isFile()) throw new FileProblem(`"${shown}" is not a file.`);
      if (stat.size > FILE_MAX) throw new FileProblem(`${shown} is larger than ${sizeText(FILE_MAX)}.`);
      const what = await readable(file, await fs.promises.readFile(file), this.deps.fit);
      if ("picture" in what) return { text: `The picture ${shown} (${what.about}).`, picture: what.picture };
      return { text: what.text.trim() ? partOf(what.text, from) : `${shown} is empty.` };
    } catch (e) {
      throw trouble(e, shown);
    }
  }

  private mark = (stat: fs.Stats) => `${stat.mtimeMs} ${stat.size}`;

  private async write(attached: AttachedAt[], name: string, text: string, replace: Replace) {
    if (Buffer.byteLength(text) > WRITE_MAX) throw new FileProblem(`The text is too long: at most ${sizeText(WRITE_MAX)}.`);
    return this.put(attached, name, async () => ({ bytes: text }), replace);
  }

  /**
   * Saves a file in an attached folder. A file that is there, and that no agent of this chat left as it is, is only
   * replaced after the CEO's yes; `bytes` is asked for after that, so nothing is made for a no.
   */
  private async put(attached: AttachedAt[], name: string, bytes: () => Promise<Made>, replace: Replace, about = ""): Promise<{ name: string; text: string } | { refused: "no" | "late" }> {
    try {
      /** Where the name leads, after the CEO's yes when a file is there. */
      const settle = async (given: string): Promise<{ refused: "no" | "late" } | { place: Place; shown: string; file: string; mode: number; old: boolean }> => {
        const places = placesOf(attached, given, true);
        const old = await this.look(places.filter((p) => p.at.kind === "folder" && p.parts.length), given);
        const place = old?.place ?? newPlace(places, given), shown = placeName(place);
        if (!old) return { place, shown, file: "", mode: 0o644, old: false };
        const stat = await fs.promises.stat(old.file);
        if (!stat.isFile()) throw new FileProblem(`${shown} is a folder. Give the file another name.`);
        if (this.written.get(old.file) !== this.mark(stat)) {
          const answer = await replace(shown);
          if (answer !== "yes") return { refused: answer };
        }
        return { place, shown, file: old.file, mode: stat.mode & 0o777, old: true };
      };
      let at = await settle(name);
      if ("refused" in at) return { refused: at.refused };
      const made = await bytes();
      // A video this computer cannot make as its name says: the same name with the other ending.
      if (made.ext && made.ext !== extensionOf(name)) {
        at = await settle(name.replace(/\.[^./\\]+$/, `.${made.ext}`));
        if ("refused" in at) return { refused: at.refused };
      }
      const { place, shown, mode, old } = at;
      let file = at.file;
      if (!old) {
        // The folders that are there already must be in the attached folder, whatever links are on the way.
        let there = await fs.promises.realpath(place.at.path), below = [...place.parts];
        while (below.length > 1) {
          const next = path.join(there, below[0]);
          if (!fs.existsSync(next)) break;
          there = await this.real({ at: place.at, parts: place.parts.slice(0, place.parts.length - below.length + 1) });
          below = below.slice(1);
        }
        file = path.join(there, ...below);
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
      }
      const tmp = path.join(path.dirname(file), `.${crypto.randomUUID()}.tmp`);
      try {
        await fs.promises.writeFile(tmp, made.bytes, { flag: "wx", mode });
        replaceFile(tmp, file);
      } finally {
        await fs.promises.rm(tmp, { force: true });
      }
      const stat = await fs.promises.stat(file);
      this.written.set(await fs.promises.realpath(file), this.mark(stat));
      return { name: shown, text: `${made.note ? `${made.note} ` : ""}${old ? "Replaced" : "Saved"} ${shown} (${made.about ?? about ? `${made.about ?? about}, ` : ""}${sizeText(stat.size)}).` };
    } catch (e) {
      throw code(e) === "EEXIST" || code(e) === "ENOTDIR" ? new FileProblem(`A part of "${name}" is a file, not a folder.`) : trouble(e, name);
    }
  }

  // ---- slides, pictures and videos (spec section 58) ----

  /** The bytes of an attached file, or of one in an attached folder, that is at most `max` long. */
  private async bytesOf(attached: AttachedAt[], name: string, max: number): Promise<{ bytes: Buffer; shown: string }> {
    const places = placesOf(attached, name);
    if (!places.length) throw new FileProblem("Say which file.");
    const { place, file } = await this.find(places, name), shown = placeName(place);
    try {
      const stat = await fs.promises.stat(file);
      if (!stat.isFile()) throw new FileProblem(`${shown} is a folder. Name a picture in it.`);
      if (stat.size > max) throw new FileProblem(`${shown} is larger than ${sizeText(max)}.`);
      return { bytes: await fs.promises.readFile(file), shown };
    } catch (e) {
      throw trouble(e, shown);
    }
  }

  /** The page with every picture it names from what is attached put into it. */
  private async whole(attached: AttachedAt[], { html, width, height }: Page): Promise<string> {
    const data = new Map<string, string>();
    for (const src of picturesIn(html)) {
      const { bytes, shown } = await this.bytesOf(attached, src, INLINE_MAX), type = PICTURE_TYPES[extensionOf(shown)];
      if (!type) throw new FileProblem(`${shown} is not a picture a page can show. Use PNG, JPEG, GIF, WebP or SVG.`);
      data.set(src, `data:${type};base64,${bytes.toString("base64")}`);
    }
    return pageOf(withPictures(html, data), width, height);
  }

  private async make(attached: AttachedAt[], name: string, what: Output, replace: Replace) {
    checkName(what.kind, name);
    const render = this.deps.render;
    if (what.kind !== "slides" && !render) throw new FileProblem(`This computer cannot make a ${whatOf(what.kind)}.`);
    // What can be refused is refused before the CEO is asked anything, and before anything is drawn.
    if (what.kind === "picture") picturesIn(what.page.html);
    if (what.kind === "video") for (const scene of what.film.scenes) picturesIn(scene.html);
    const bytes = async (): Promise<Made> => {
      if (what.kind === "slides") {
        const pictures = new Map<number, SlidePicture>();
        for (const [i, slide] of what.deck.slides.entries()) {
          if (!slide.picture) continue;
          const found = await this.bytesOf(attached, slide.picture, INLINE_MAX), size = pictureSize(found.bytes);
          if (!size || !size.width || !size.height) throw new FileProblem(`Slide ${i + 1}: ${found.shown} is not a PNG or JPEG picture.`);
          pictures.set(i, { bytes: found.bytes, ...size });
        }
        return { bytes: await makeDeck(what.deck, pictures) };
      }
      if (what.kind === "picture") return { bytes: await render!.picture(await this.whole(attached, what.page), what.page.width, what.page.height) };
      const { scenes, width, height } = what.film, stills: Buffer[] = [];
      for (const scene of scenes) stills.push(await render!.picture(await this.whole(attached, { html: scene.html, width, height }), width, height));
      const seconds = scenes.map((x) => x.seconds), notes: string[] = [];
      // The words of each scene, said by this computer. One that cannot be said leaves the film its music.
      const voices: Voice[] = [];
      try {
        for (const [scene, x] of scenes.entries()) if (x.voice) { if (!this.deps.speak) throw new Error("no voice"); const wav = readWav(await this.deps.speak(x.voice)); voices.push({ scene, samples: trimmed(toRate(wav.samples, wav.rate)) }); }
      } catch {
        voices.length = 0;
        notes.push(what.film.music === "none" ? NOT_SAID_SILENT : NOT_SAID);
      }
      const sound = voices.length || what.film.music !== "none" ? pcm16(mix(seconds, what.film.music, voices)) : undefined;
      const made = await render!.video(stills, seconds, width, height, sound);
      if (made.webm) notes.unshift(WEBM_INSTEAD);
      if (sound && !made.sound) notes.push(NO_SOUND);
      return { bytes: made.bytes, ...(made.webm ? { ext: "webm" } : {}), ...(notes.length ? { note: notes.join(" ") } : {}), about: `${about(what).said}, ${made.sound ? (voices.length ? "with a voice" : "with music") : "without sound"}` };
    };
    return this.put(attached, name, bytes, replace, about(what).said);
  }

  private async open(attached: AttachedAt[], name: string): Promise<string> {
    const places = placesOf(attached, name);
    if (!places.length) throw new FileProblem("Say which file.");
    const { place, file } = await this.find(places, name), shown = placeName(place);
    if ((await fs.promises.stat(file).catch((e) => { throw trouble(e, shown); })).isDirectory()) throw new FileProblem(`${shown} is a folder. Name a file in it.`);
    if (!opens(file)) throw new FileProblem(NOT_OPENED);
    await this.deps.open!(file);
    return shown;
  }
}
