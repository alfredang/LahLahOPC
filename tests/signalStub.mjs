// A stand-in for `signal-cli -a <number> jsonRpc` on this computer. It prints the lines that appear in
// <folder>/in.jsonl, and writes what it is asked to send to <folder>/out.jsonl. It reaches nothing outside.
import fs from "node:fs";
import path from "node:path";

const [folder, ...args] = process.argv.slice(2);
if (args[0] !== "-a" || args[1] === "+6500000000" || args[2] !== "jsonRpc") {
  process.stderr.write(`User ${args[1]} is not registered.\n`);
  process.exit(1);
}
const input = path.join(folder, "in.jsonl"), output = path.join(folder, "out.jsonl");
let read = 0;
setInterval(() => {
  const lines = fs.existsSync(input) ? fs.readFileSync(input, "utf8").split("\n").filter(Boolean) : [];
  for (const line of lines.slice(read)) process.stdout.write(`${line}\n`);
  read = lines.length;
}, 15);
let buffer = "";
process.stdin.setEncoding("utf8").on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
    fs.appendFileSync(output, `${buffer.slice(0, at)}\n`);
    buffer = buffer.slice(at + 1);
  }
});
process.stdin.on("end", () => process.exit(0));
