// Puts the stand-ins for Claude Code and Codex in a folder, the way the real ones are installed: a script that
// starts with `#!` on a Mac, and a `.cmd` file (what `npm install -g` writes) on Windows. The folder's name has a
// space in it on purpose.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "fakeCli.mjs");

/** Returns the file to start for each program, and where the script and the record are. */
export function installFakeCli(parent) {
  const dir = path.join(parent, "fake cli");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(source, path.join(dir, "fakeCli.mjs"));
  const programs = {};
  for (const [kind, name] of [["claude-code", "claude"], ["codex", "codex"]]) {
    if (process.platform === "win32") {
      programs[kind] = path.join(dir, `${name}.cmd`);
      fs.writeFileSync(programs[kind], `@echo off\r\n"${process.execPath}" "%~dp0fakeCli.mjs" ${name} %*\r\n`);
    } else {
      programs[kind] = path.join(dir, name);
      fs.writeFileSync(programs[kind], `#!/usr/bin/env node\nprocess.argv.splice(2, 0, ${JSON.stringify(name)});\nimport(${JSON.stringify(pathToFileURL(path.join(dir, "fakeCli.mjs")).href)});\n`, { mode: 0o755 });
    }
  }
  return {
    dir,
    programs,
    script: (value) => fs.writeFileSync(path.join(dir, "script.json"), JSON.stringify(value)),
    seen: () => (fs.existsSync(path.join(dir, "seen.jsonl")) ? fs.readFileSync(path.join(dir, "seen.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []),
    pids: () => (fs.existsSync(path.join(dir, "pids.json")) ? JSON.parse(fs.readFileSync(path.join(dir, "pids.json"), "utf8")) : null),
  };
}
