// The process that holds the WhatsApp link (a utility process of Electron). It is built into app-dist/whatsapp.mjs
// with the library inside, so nothing is downloaded on the person's computer. The folder of the sign-in comes in
// the environment; requests and events go over the port to the main process (electron/whatsappBridge.ts).
import * as baileys from "@whiskeysockets/baileys";
import { whatsAppBridge, type BridgeRequest, type WhatsAppLibrary } from "./whatsappBridge";

interface ParentPort { postMessage(message: unknown): void; on(event: "message", listener: (e: { data: BridgeRequest }) => void): void }
const port = (process as unknown as { parentPort?: ParentPort }).parentPort, folder = process.env.LAHLAH_OPC_WHATSAPP_DIR;
if (!port || !folder) {
  process.stderr.write("This runs inside LahLah OPC only.\n");
  process.exit(1);
}
// The sign-in is for this user only (Windows keeps the user's folder to the user by itself).
if (process.platform !== "win32") process.umask(0o077);
// The library prints to the console; none of it is kept.
console.log = console.info = console.debug = console.warn = () => {};
const bridge = whatsAppBridge(baileys as unknown as WhatsAppLibrary, folder, (message) => port.postMessage(message), {
  // A moment for the last message to reach the app.
  exit: (code) => void setTimeout(() => process.exit(code), 200),
});
port.on("message", (e) => void bridge.request(e.data));
process.on("unhandledRejection", (error) => process.stderr.write(`${(error as Error)?.message || String(error)}\n`));
void bridge.start();
