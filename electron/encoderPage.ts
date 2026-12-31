// The script of the window that puts a video together (spec section 58). It is the app's own and the only script that
// runs there: the scenes arrive as finished pictures, each picture of the film is drawn on a canvas and encoded as it is
// drawn, and the file goes back as bytes. No network, no Node. Bundled by scripts/build-main.mjs into app-dist/encoder.js.
import { ArrayBufferTarget as Mp4Target, Muxer as Mp4Muxer } from "mp4-muxer";
import { ArrayBufferTarget as WebmTarget, Muxer as WebmMuxer } from "webm-muxer";
import { FPS, NO_VIDEO, frameAt, frameCount, h264Codec, videoBitrate } from "../shared/workforce/outputs";

export interface EncodeJob { seconds: number[]; width: number; height: number; /** Tests only: as on a computer without H.264. */ noH264?: boolean }
/** `sound` is how the sound was encoded, or null when the film has none or this computer encodes none. */
export interface Encoded { bytes: ArrayBuffer; webm: boolean; sound: "aac" | "opus" | null }
const RATE = 48_000, BLOCK = 4_800;

const stills: Blob[] = [];
const pcm: Uint8Array[] = [];
/** A part of the film's sound: base64 of 16-bit samples, left and right in turn, 48,000 a second. */
function sound(part: string) {
  pcm.push(Uint8Array.from(atob(part), (c) => c.charCodeAt(0)));
}

type Chunk = { chunk: EncodedAudioChunk; meta?: EncodedAudioChunkMetadata };
/** The sound, encoded: AAC for an MP4 file where this computer makes it, and Opus otherwise. */
async function encodeSound(webm: boolean): Promise<{ codec: "aac" | "opus"; chunks: Chunk[] } | null> {
  const parts = pcm.splice(0), length = parts.reduce((n, p) => n + p.length, 0);
  if (!length || typeof AudioEncoder === "undefined") return null;
  const all = new Uint8Array(length);
  parts.reduce((at, p) => (all.set(p, at), at + p.length), 0);
  const samples = new Int16Array(all.buffer, 0, Math.floor(length / 2)), frames = Math.floor(samples.length / 2);
  const config = (codec: string): AudioEncoderConfig => ({ codec, sampleRate: RATE, numberOfChannels: 2, bitrate: 128_000 });
  const can = async (codec: string) => (await AudioEncoder.isConfigSupported(config(codec)).catch(() => null))?.supported === true;
  const codec = !webm && (await can("mp4a.40.2")) ? "aac" : (await can("opus")) ? "opus" : null;
  if (!codec) return null;
  const chunks: Chunk[] = [];
  let failed: Error | null = null;
  const encoder = new AudioEncoder({ output: (chunk, meta) => chunks.push({ chunk, meta }), error: (e) => { failed = e; } });
  encoder.configure(config(codec === "aac" ? "mp4a.40.2" : "opus"));
  for (let at = 0; at < frames && !failed; at += BLOCK) {
    const n = Math.min(BLOCK, frames - at);
    const data = new AudioData({ format: "s16", sampleRate: RATE, numberOfChannels: 2, numberOfFrames: n, timestamp: Math.round((at * 1_000_000) / RATE), data: samples.subarray(at * 2, (at + n) * 2) });
    encoder.encode(data);
    data.close();
  }
  if (!failed) await encoder.flush().catch((e) => { failed = e; });
  encoder.close();
  return failed || !chunks.length ? null : { codec, chunks };
}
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
  // The sound is encoded first, so the file knows from its first byte whether it has a second track.
  const heard = await encodeSound(webm), audio = heard ? { numberOfChannels: 2, sampleRate: RATE } : null;
  const mp4 = webm ? null : new Mp4Muxer({ target: new Mp4Target(), video: { codec: "avc", ...video }, ...(audio ? { audio: { codec: heard!.codec, ...audio } } : {}), fastStart: "in-memory" });
  const mkv = webm ? new WebmMuxer({ target: new WebmTarget(), video: { codec: "V_VP9", ...video }, ...(audio ? { audio: { codec: "A_OPUS", ...audio } } : {}) }) : null;
  let failed: Error | null = null;
  // Sound goes into the file beside the pictures of the same moment.
  let next = 0;
  const soundUpTo = (micros: number) => {
    for (; heard && next < heard.chunks.length && heard.chunks[next].chunk.timestamp <= micros; next++) (mp4 ?? mkv!).addAudioChunk(heard.chunks[next].chunk, heard.chunks[next].meta);
  };
  const encoder = new VideoEncoder({ output: (chunk, meta) => { soundUpTo(chunk.timestamp); (mp4 ?? mkv!).addVideoChunk(chunk, meta); }, error: (e) => { failed = e; } });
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
  soundUpTo(Infinity);
  (mp4 ?? mkv!).finalize();
  return { bytes: (mp4 ?? mkv!).target.buffer, webm, sound: heard?.codec ?? null };
}

Object.assign(window, { lahlahEncoder: { add, sound, run } });
