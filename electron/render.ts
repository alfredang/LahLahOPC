// Draws a page an agent wrote as a picture, and puts pictures together as a video (spec section 58). The page is not
// trusted: it is drawn in a window nobody sees, in a session of its own that keeps nothing, with JavaScript off, no Node,
// and every request refused but the page itself. The video is made in a second window of that session by the app's own
// script (electron/encoderPage.ts), which gets finished pictures and never the page.
import { BrowserWindow, nativeImage, session, type Session } from "electron";
import { FileProblem } from "../shared/workforce/files";
import { NOT_DRAWN, NO_VIDEO } from "../shared/workforce/outputs";
import type { EncodeJob, Encoded } from "./encoderPage";

const PARTITION = "lahlah-render";
const HOME = "app://lahlah-render/";
const DRAW_MS = 20_000, ENCODE_MS = 10 * 60_000;
/** A multiple of four bytes, so a part never cuts a sample in two. */
const SOUND_PART = 1_500_000;
/** Nothing but inline styles and pictures that are already in the page. */
const PAGE_RULES = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:";
const SCRIPT_RULES = "default-src 'none'; script-src 'self'";

export interface RenderDeps {
  /** The script of the window that makes a video: app-dist/encoder.js. */
  encoder(): string;
  /** Tests only: as on a computer without H.264. */
  noH264?: boolean;
}

const within = <T>(work: Promise<T>, ms: number, late: string): Promise<T> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new FileProblem(late)), ms); })]).finally(() => clearTimeout(timer));
};

export class Renderer {
  private pages = new Map<string, { body: string; type: string; rules: string }>();
  private ready: Session | null = null;
  private count = 0;
  /** One drawing or video at a time: each takes a window of its own. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(private deps: RenderDeps) {}

  private session(): Session {
    if (this.ready) return this.ready;
    const own = session.fromPartition(PARTITION);
    own.protocol.handle("app", (request) => {
      const page = request.url.startsWith(HOME) ? this.pages.get(new URL(request.url).pathname) : undefined;
      return page ? new Response(page.body, { headers: { "Content-Type": page.type, "Content-Security-Policy": page.rules, "Cache-Control": "no-store" } }) : new Response("Not found", { status: 404 });
    });
    own.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !details.url.startsWith(HOME) && !details.url.startsWith("data:") }));
    own.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    own.setPermissionCheckHandler(() => false);
    return (this.ready = own);
  }

  private window(width: number, height: number, script: boolean): BrowserWindow {
    const win = new BrowserWindow({
      width, height, show: false, frame: false, useContentSize: true, skipTaskbar: true, focusable: false,
      // Off screen a page is drawn at one pixel for a pixel, whatever the screen of this computer is.
      webPreferences: { session: this.session(), javascript: script, offscreen: !script, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false, backgroundThrottling: false, devTools: false },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.setAudioMuted(true);
    return win;
  }

  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.last.then(work, work);
    this.last = next.catch(() => {});
    return next;
  }

  /** The page as a PNG of exactly `width` × `height` pixels. */
  picture(html: string, width: number, height: number): Promise<Buffer> {
    return this.queue(async () => {
      const name = `/page-${++this.count}.html`, win = this.window(width, height, false);
      this.pages.set(name, { body: html, type: "text/html; charset=utf-8", rules: PAGE_RULES });
      try {
        return await within((async () => {
          await win.loadURL(`${HOME}${name.slice(1)}`);
          for (let tries = 0; ; tries++) {
            await new Promise((r) => setTimeout(r, tries ? 300 : 120));
            let image = await win.webContents.capturePage();
            const size = image.getSize();
            if (image.isEmpty() || !size.width) {
              if (tries < 4) continue;
              throw new FileProblem(NOT_DRAWN);
            }
            if (size.width !== width || size.height !== height) image = nativeImage.createFromBuffer(image.resize({ width, height, quality: "best" }).toPNG());
            return image.toPNG();
          }
        })(), DRAW_MS, NOT_DRAWN);
      } catch (e) {
        throw e instanceof FileProblem ? e : new FileProblem(NOT_DRAWN);
      } finally {
        this.pages.delete(name);
        if (!win.isDestroyed()) win.destroy();
      }
    });
  }

  /** The pictures as a video: each for its seconds, with a slow zoom, one fading into the next. */
  video(stills: Buffer[], seconds: number[], width: number, height: number, sound?: Int16Array): Promise<{ bytes: Buffer; webm: boolean; sound: "aac" | "opus" | null }> {
    return this.queue(async () => {
      this.pages.set("/encoder.html", { body: '<!doctype html><meta charset="utf-8"><script src="encoder.js"></script>', type: "text/html; charset=utf-8", rules: SCRIPT_RULES });
      this.pages.set("/encoder.js", { body: this.deps.encoder(), type: "text/javascript; charset=utf-8", rules: SCRIPT_RULES });
      const win = this.window(320, 240, true);
      try {
        return await within((async () => {
          await win.loadURL(`${HOME}encoder.html`);
          for (const still of stills) await win.webContents.executeJavaScript(`lahlahEncoder.add(${JSON.stringify(still.toString("base64"))})`);
          // The sound goes over in parts: one message of a whole film's samples would be too long.
          const heard = sound ? Buffer.from(sound.buffer, sound.byteOffset, sound.byteLength) : Buffer.alloc(0);
          for (let at = 0; at < heard.length; at += SOUND_PART) await win.webContents.executeJavaScript(`lahlahEncoder.sound(${JSON.stringify(heard.subarray(at, at + SOUND_PART).toString("base64"))})`);
          const job: EncodeJob = { seconds, width, height, ...(this.deps.noH264 ? { noH264: true } : {}) };
          const made = await win.webContents.executeJavaScript(`lahlahEncoder.run(${JSON.stringify(job)})`) as Encoded;
          return { bytes: Buffer.from(made.bytes), webm: made.webm, sound: made.sound };
        })(), ENCODE_MS, "The video took too long to make. Use fewer or shorter scenes.");
      } catch (e) {
        if (e instanceof FileProblem) throw e;
        throw new FileProblem(String((e as Error)?.message ?? e).includes(NO_VIDEO) ? NO_VIDEO : "The video could not be made on this computer.");
      } finally {
        this.pages.delete("/encoder.html");
        this.pages.delete("/encoder.js");
        if (!win.isDestroyed()) win.destroy();
      }
    });
  }
}
