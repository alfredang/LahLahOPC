// The microphone button on a Mac (spec section 44): starts and stops dictation in LahLah Voice, which types into the
// box in front. LahLah Voice hears one notification and answers with its state. A closed LahLah Voice is opened first,
// in the background, so this app stays in front: LahLah Voice listens only to the app in front.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { VoiceState } from "../shared/workforce/assistant";

export const VOICE_TOGGLE = "com.tertiaryinfotech.lahlahvoice.toggleDictation";
export const VOICE_STATE = "com.tertiaryinfotech.lahlahvoice.state";
const VOICE_BUNDLE = "com.tertiaryinfotech.novavoice.mac";

export interface VoiceDeps {
  installed(): boolean;
  running(): Promise<boolean>;
  open(): Promise<boolean>;
  post(): void;
  /** Called with "listening", "working" or "idle". */
  listen(heard: (state: string) => void): void;
  wait(ms: number): Promise<void>;
}

export class VoiceLink {
  state: VoiceState = "idle";
  private heard = 0;
  private busy = false;

  constructor(private deps: VoiceDeps, private changed: (state: VoiceState) => void) {
    deps.listen((state) => {
      if (state !== "listening" && state !== "working" && state !== "idle") return;
      this.heard++;
      this.set(state);
    });
  }

  private set(state: VoiceState) {
    if (state === this.state) return;
    this.state = state;
    this.changed(state);
  }

  /** One press: starts dictation, or ends it. */
  async toggle(): Promise<VoiceState> {
    if (this.busy) return this.state;
    this.busy = true;
    try {
      if (this.state === "listening" || this.state === "working") {
        this.deps.post();
        return this.state;
      }
      if (!this.deps.installed()) {
        this.set("missing");
        return this.state;
      }
      this.set("starting");
      if (!(await this.deps.running())) {
        let up = await this.deps.open();
        for (let i = 0; up && i < 40 && !(await this.deps.running()); i++) {
          await this.deps.wait(250);
          if (i === 39) up = false;
        }
        if (!up) {
          this.set("noAnswer");
          return this.state;
        }
        // The program is there before it listens.
        await this.deps.wait(1500);
      }
      const before = this.heard;
      this.deps.post();
      for (let i = 0; i < 10 && this.heard === before; i++) await this.deps.wait(250);
      if (this.heard === before) this.set("noAnswer");
      return this.state;
    } finally {
      this.busy = false;
    }
  }
}

/** The real LahLah Voice, through the system's own notifications. */
export function macVoice(system: Pick<Electron.SystemPreferences, "postNotification" | "subscribeNotification">): VoiceDeps {
  const run = (command: string, args: string[]) => new Promise<boolean>((done) => execFile(command, args, (error) => done(!error)));
  return {
    installed: () => ["/Applications", path.join(os.homedir(), "Applications")].some((dir) => fs.existsSync(path.join(dir, "LahLah Voice.app"))),
    running: () => run("/usr/bin/pgrep", ["-x", "LahLah Voice"]),
    open: () => run("/usr/bin/open", ["-g", "-b", VOICE_BUNDLE]),
    post: () => system.postNotification(VOICE_TOGGLE, {}, true),
    listen: (heard) => { system.subscribeNotification(VOICE_STATE, (_event, _info, object) => heard(String(object ?? ""))); },
    wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  };
}

/** A stand-in for the end-to-end tests: it answers as LahLah Voice does and never starts it. */
export function fakeVoice(kind: string): VoiceDeps {
  let heard: (state: string) => void = () => {}, on = false;
  return {
    installed: () => kind !== "missing", running: async () => true, open: async () => true,
    post: () => {
      if (kind === "silent") return;
      on = !on;
      heard(on ? "listening" : "idle");
    },
    listen: (h) => { heard = h; },
    wait: (ms) => new Promise((done) => setTimeout(done, ms / 10)),
  };
}
