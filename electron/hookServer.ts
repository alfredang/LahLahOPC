// The incoming-webhook listener (spec section 1): plain HTTP on 127.0.0.1 only, never another interface.
// It only parses the request; what a request means is decided by shared/workforce/webhooks.ts.
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { IncomingRequest } from "../shared/workforce/webhooks";

const HOST = "127.0.0.1";
const MAX_BODY = 1_000_000;

export interface HookServer { port: number; address: string; close(): Promise<void> }
export type HookHandler = (req: IncomingRequest) => { status: number; json?: unknown } | Promise<{ status: number; json?: unknown }>;

export function startHookServer(port: number, handle: HookHandler): Promise<HookServer> {
  const server = http.createServer((req, res) => {
    const end = (status: number, json?: unknown) => {
      const body = json === undefined ? "" : JSON.stringify(json);
      res.writeHead(status, { "Content-Length": Buffer.byteLength(body), ...(body ? { "Content-Type": "application/json" } : {}), "Cache-Control": "no-store", Connection: "close" });
      res.end(body);
    };
    // A page in a browser can only reach this port under another host name (DNS rebinding): refuse those.
    const host = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    if (host !== "127.0.0.1" && host !== "localhost") {
      req.resume();
      return end(404);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        if (!tooBig) end(413);
        tooBig = true;
        req.destroy();
      } else chunks.push(chunk);
    });
    req.on("error", () => {});
    req.on("end", async () => {
      if (tooBig) return;
      try {
        const result = await handle({
          method: req.method ?? "",
          path: (req.url ?? "").split("?")[0],
          authorization: typeof req.headers.authorization === "string" ? req.headers.authorization : undefined,
          body: Buffer.concat(chunks).toString("utf8"),
        });
        end(result.status, result.json);
      } catch {
        end(404);
      }
    });
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, () => {
      server.removeListener("error", reject);
      server.on("error", () => {});
      const at = server.address() as AddressInfo;
      resolve({ port: at.port, address: at.address, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) });
    });
  });
}
