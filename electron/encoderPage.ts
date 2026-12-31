// The script of the window that puts a video together (spec section 58). It is the app's own and the only script that
// runs there: the scenes arrive as finished pictures, each picture of the film is drawn on a canvas and encoded as it is
// drawn, and the file goes back as bytes. No network, no Node. Bundled by scripts/build-main.mjs into app-dist/encoder.js.
import { ArrayBufferTarget as Mp4Target, Muxer as Mp4Muxer } from "mp4-muxer";
import { ArrayBufferTarget as WebmTarget, Muxer as WebmMuxer } from "webm-muxer";
import { FPS, NO_VIDEO, frameAt, frameCount, h264Codec, videoBitrate } from "../shared/workforce/outputs";

export interface EncodeJob { seconds: number[]; width: number; height: number; /** Tests only: as on a computer without H.264. */ noH264?: boolean }
export interface Encoded { bytes: ArrayBuffer; webm: boolean }

const stills: Blob[] = [];
/** One scene's picture, as base64 of its PNG. */
function add(png: string) {
  stills.push(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: "image/png" }));
}

async function run({ seconds, width, height, noH264 }: EncodeJob): Promise<Encoded> {
  const pictures = await Promise.all(stills.splice(0).map((blob) => createImageBitmap(blob)));
  const config = (codec: string): VideoEncoderConfig => ({ codec, width, height, bitrate: videoBitrate(width, height), framerate: FPS, latencyMode: "quality", ...(codec.startsWith("avc") ? { avc: { format: "avc" } } : {}) });
  const can = async (codec: string) => (await VideoEncoder.isConfigSupported(config(codec)).catch(() => null))?.supported === true;
  const h264 = h264Codec(width, height), vp9 = "vp09.00.10.08";
  const webm = noH264 === true || !(await can(h264));
  if (webm && !(await can(vp9))) throw new Error(NO_VIDEO);
  const video = { width, height, frameRate: FPS };
  const mp4 = webm ? null : new Mp4Muxer({ target: new Mp4Target(), video: { codec: "avc", ...video }, fastStart: "in-memory" });
  const mkv = webm ? new WebmMuxer({ target: new WebmTarget(), video: { codec: "V_VP9", ...video } }) : null;
  let failed: Error | null = null;
  const encoder = new VideoEncoder({ output: (chunk, meta) => (mp4 ?? mkv!).addVideoChunk(chunk, meta), error: (e) => { failed = e; } });
  encoder.configure(config(webm ? vp9 : h264));
  const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext("2d", { alpha: false })!;
  pen.imageSmoothingQuality = "high";
  const draw = (scene: number, zoom: number, alpha: number) => {
    const w = width * zoom, h = height * zoom;
    pen.globalAlpha = alpha;
    pen.drawImage(pictures[scene], (width - w) / 2, (height - h) / 2, w, h);
  };
  const total = frameCount(seconds);
  for (let i = 0; i < total && !failed; i++) {
    const at = frameAt(seconds, i);
    draw(at.a, at.zoomA, 1);
    if (at.b !== null && at.mix > 0) draw(at.b, at.zoomB, at.mix);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1_000_000) / FPS), duration: Math.round(1_000_000 / FPS) });
    encoder.encode(frame, { keyFrame: i % (2 * FPS) === 0 });
    frame.close();
    // The encoder is slower than the canvas: wait for it, so the pictures do not pile up in memory.
    if (encoder.encodeQueueSize > 6) await new Promise<void>((next) => encoder.addEventListener("dequeue", () => next(), { once: true }));
  }
  if (!failed) await encoder.flush();
  encoder.close();
  for (const picture of pictures) picture.close();
  if (failed) throw failed;
  (mp4 ?? mkv!).finalize();
  return { bytes: (mp4 ?? mkv!).target.buffer, webm };
}

Object.assign(window, { lahlahEncoder: { add, run } });
