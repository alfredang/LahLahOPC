// A stand-in for the process that holds the WhatsApp link (app-dist/whatsapp.mjs), for the end-to-end test. It
// never loads the library and never reaches WhatsApp. It shows a made-up code, then says what appears as lines in
// <user data>/whatsapp/in.jsonl, and writes what the app asks of it to <user data>/whatsapp/out.jsonl.
import fs from "node:fs";
import path from "node:path";

const folder = process.env.LAHLAH_OPC_WHATSAPP_DIR, port = process.parentPort;
const dir = path.dirname(folder), input = path.join(dir, "in.jsonl"), output = path.join(dir, "out.jsonl");
fs.mkdirSync(folder, { recursive: true });
let read = fs.existsSync(input) ? fs.readFileSync(input, "utf8").split("\n").filter(Boolean).length : 0;
port.on("message", (e) => {
  const request = e.data;
  fs.appendFileSync(output, `${JSON.stringify(request)}\n`);
  if (request.op === "send") port.postMessage({ id: request.id });
  if (request.op === "logout") {
    fs.rmSync(folder, { recursive: true, force: true });
    port.postMessage({ event: "loggedOut" });
    setTimeout(() => process.exit(0), 100);
  }
});
port.postMessage({ event: "qr", qr: "2@LAHLAH-OPC-TEST,this-is-not-a-real-link,made-up-for-the-test,0000" });
setInterval(() => {
  const lines = fs.existsSync(input) ? fs.readFileSync(input, "utf8").split("\n").filter(Boolean) : [];
  for (const line of lines.slice(read)) {
    const event = JSON.parse(line);
    if (event.event === "open") fs.writeFileSync(path.join(folder, "creds.json"), JSON.stringify({ me: { id: `${event.number}:1@s.whatsapp.net` } }));
    port.postMessage(event);
  }
  read = lines.length;
}, 20);
