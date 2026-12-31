// The files and folders attached to the chat (spec section 57). This is the only place that knows their paths: the
// window gets names, and an agent reaches nothing that is not in the list.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  ATTACH_MAX, FILE_MAX, FileProblem, LIST_MAX, TOO_MANY_ATTACHED, TOO_WIDE, WRITE_MAX, newPlace, opens, partOf, placeName, placesOf, sizeText, uniqueName,
  type Attached, type AttachedAt, type FileSpace, type Place,
} from "../shared/workforce/files";
import { readJson, replaceFile, writeAtomic } from "./files";
import { readable, type Fit } from "./readable";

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

export interface ChatFilesDeps {
  /** Where the list is kept, and pasted pictures. In the company's own folder on this device. */
  dir: string;
  /** The app's own data: no folder that holds it, or is in it, can be attached. */
  data: string;
  fit: Fit;
  changed(): void;
}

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

  private async write(attached: AttachedAt[], name: string, text: string, replace: (name: string) => Promise<"yes" | "no" | "late">) {
    if (Buffer.byteLength(text) > WRITE_MAX) throw new FileProblem(`The text is too long: at most ${sizeText(WRITE_MAX)}.`);
    const places = placesOf(attached, name, true);
    try {
      const old = await this.look(places.filter((p) => p.at.kind === "folder" && p.parts.length), name);
      const place = old?.place ?? newPlace(places, name), shown = placeName(place);
      const root = await fs.promises.realpath(place.at.path);
      let file: string, mode = 0o644;
      if (old) {
        file = old.file;
        const stat = await fs.promises.stat(file);
        if (!stat.isFile()) throw new FileProblem(`${shown} is a folder. Give the file another name.`);
        mode = stat.mode & 0o777;
        if (this.written.get(file) !== this.mark(stat)) {
          const answer = await replace(shown);
          if (answer !== "yes") return { refused: answer };
        }
      } else {
        // The folders that are there already must be in the attached folder, whatever links are on the way.
        let there = root, below = [...place.parts];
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
        await fs.promises.writeFile(tmp, text, { flag: "wx", mode });
        replaceFile(tmp, file);
      } finally {
        await fs.promises.rm(tmp, { force: true });
      }
      const stat = await fs.promises.stat(file);
      this.written.set(await fs.promises.realpath(file), this.mark(stat));
      return { name: shown, text: `${old ? "Replaced" : "Saved"} ${shown} (${sizeText(stat.size)}).` };
    } catch (e) {
      throw code(e) === "EEXIST" || code(e) === "ENOTDIR" ? new FileProblem(`A part of "${name}" is a file, not a folder.`) : trouble(e, name);
    }
  }
}
