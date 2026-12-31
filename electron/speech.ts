// The computer's own voice says a scene's words into a WAV file (spec section 58): `say` on a Mac, the speech engine of
// Windows through PowerShell. Nothing goes to the web and no key is needed. The words are given in a file, never on the
// command line, so nothing in them is read as a command.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SPEAK_MS = 60_000;
const run = (file: string, args: string[]) => new Promise<void>((resolve, reject) => {
  execFile(file, args, { timeout: SPEAK_MS, windowsHide: true }, (error) => (error ? reject(error) : resolve()));
});
// The words are read from the file as UTF-8, and the paths arrive as arguments of the script.
const WINDOWS = "param($words, $out) Add-Type -AssemblyName System.Speech; $voice = New-Object System.Speech.Synthesis.SpeechSynthesizer; $voice.SetOutputToWaveFile($out); $voice.Speak([System.IO.File]::ReadAllText($words, [System.Text.Encoding]::UTF8)); $voice.Dispose()";

/** The words as a WAV file's bytes. It throws on a computer without a voice. */
export async function speak(words: string): Promise<Buffer> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "lahlah-voice-")), text = path.join(dir, "words.txt"), out = path.join(dir, "voice.wav");
  try {
    await fs.promises.writeFile(text, words, "utf8");
    if (process.platform === "darwin") await run("/usr/bin/say", ["-f", text, "-o", out, "--file-format=WAVE", "--data-format=LEI16@48000"]);
    else if (process.platform === "win32") {
      const script = path.join(dir, "speak.ps1");
      await fs.promises.writeFile(script, WINDOWS, "utf8");
      await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, text, out]);
    } else throw new Error("This computer has no voice.");
    return await fs.promises.readFile(out);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
