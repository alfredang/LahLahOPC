// The computer's own voice (spec section 58), on the computer the tests run on: `say` on a Mac and the speech engine of
// Windows. The Windows build runs these tests, so a release proves that a Windows computer can say a scene's words.
import { describe, expect, it } from "vitest";
import { speak } from "../electron/speech";
import { readWav, toRate, RATE } from "../shared/workforce/sound";

const hasVoice = process.platform === "darwin" || process.platform === "win32";

describe("the computer's own voice", () => {
  it.runIf(hasVoice)("says a line into a WAV file that the video can use", async () => {
    const wav = readWav(new Uint8Array(await speak("Gula Melaka Cold Brew, from the first of February, at Tiong Bahru.")));
    const samples = toRate(wav.samples, wav.rate, RATE);
    expect(samples.length / RATE).toBeGreaterThan(1);
    expect(samples.length / RATE).toBeLessThan(15);
    let loud = 0;
    for (const v of samples) if (Math.abs(v) > 0.02) loud += 1;
    expect(loud / samples.length).toBeGreaterThan(0.05);
  }, 90_000);

  it.runIf(!hasVoice)("refuses on a computer without a voice", async () => {
    await expect(speak("Hello")).rejects.toThrow("This computer has no voice.");
  });
});
