// The microphone on a Mac (spec section 44): one press starts LahLah Voice's dictation, the next one ends it.
import { describe, expect, it } from "vitest";
import { VoiceLink, type VoiceDeps } from "../electron/voice";
import type { VoiceState } from "../shared/workforce/assistant";

function link(over: Partial<VoiceDeps> & { answers?: boolean } = {}) {
  let heard: (state: string) => void = () => {}, on = false, up = false;
  const log: string[] = [], states: VoiceState[] = [];
  const voice = new VoiceLink({
    installed: () => true, running: async () => up,
    open: async () => { log.push("open"); up = true; return true; },
    post: () => { log.push("post"); if (over.answers !== false) { on = !on; heard(on ? "listening" : "working"); } },
    listen: (h) => { heard = h; }, wait: async () => {}, ...over,
  }, (s) => states.push(s));
  return { voice, log, states, say: (s: string) => heard(s), start: () => { up = true; } };
}

describe("the LahLah Voice link", () => {
  it("opens a closed LahLah Voice first, then asks it to listen", async () => {
    const { voice, log, states } = link();
    expect(await voice.toggle()).toBe("listening");
    expect([log, states]).toEqual([["open", "post"], ["starting", "listening"]]);
  });

  it("a second press ends the dictation, and LahLah Voice says when it is done", async () => {
    const { voice, log, say, start } = link();
    start();
    await voice.toggle();
    await voice.toggle();
    expect([log, voice.state]).toEqual([["post", "post"], "working"]);
    say("idle");
    expect(voice.state).toBe("idle");
    say("something else");
    expect(voice.state).toBe("idle");
  });

  it("says when it is not installed, cannot be opened, or does not answer", async () => {
    const missing = link({ installed: () => false });
    expect([await missing.voice.toggle(), missing.log]).toEqual(["missing", []]);
    const shut = link({ open: async () => false });
    expect([await shut.voice.toggle(), shut.log]).toEqual(["noAnswer", []]);
    const silent = link({ answers: false });
    silent.start();
    expect([await silent.voice.toggle(), silent.log]).toEqual(["noAnswer", ["post"]]);
    // The next press tries again.
    await silent.voice.toggle();
    expect(silent.log).toEqual(["post", "post"]);
  });
});
