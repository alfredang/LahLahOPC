// The sound of a video an agent makes (spec section 58): the words of each scene, said by the computer's own voice, over
// music the app makes itself. Pure: electron/speech.ts gets the voice as a WAV file, electron/encoderPage.ts encodes
// what is mixed here. Nothing is loaded: the music is worked out sample by sample.
export const RATE = 48_000;
export const VOICE_MAX = 400;
/** A computer's voice says about this many words in a second. */
export const WORDS_A_SECOND = 2.3;
/** A scene's words start this long after the scene does, and the next ones wait this long after them. */
export const VOICE_LEAD = 0.3, VOICE_GAP = 0.15;
export const MUSICS = ["calm", "upbeat", "none"] as const;
export type Music = (typeof MUSICS)[number];
export const NOT_SAID = "This computer could not say the words, so the video has music only.";
export const NOT_SAID_SILENT = "This computer could not say the words, so the video has no sound.";
export const NO_SOUND = "This computer cannot put sound in a video, so it has none.";

/** Words, with a character of Chinese, Japanese or Korean counted as half a word. */
export const wordCount = (text: string) => text.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, " ").trim().split(/\s+/).filter(Boolean).length + (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g)?.length ?? 0) / 2;
/** How long a scene must be for its words: the time to say them, and a breath before and after. */
export const voiceSeconds = (text: string) => Math.ceil((wordCount(text) / WORDS_A_SECOND + 2 * VOICE_LEAD) * 10) / 10;

/** A WAV file as one channel of samples from -1 to 1. 16-bit and 32-bit float files are read; anything else is refused. */
export function readWav(bytes: Uint8Array): { rate: number; samples: Float32Array } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = (i: number) => String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
  if (bytes.length < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Not a WAV file.");
  let format = 0, channels = 0, rate = 0, bits = 0, at = 12;
  while (at + 8 <= bytes.length) {
    const name = tag(at), size = view.getUint32(at + 4, true), from = at + 8;
    if (name === "fmt ") {
      format = view.getUint16(from, true); channels = view.getUint16(from + 2, true); rate = view.getUint32(from + 4, true); bits = view.getUint16(from + 14, true);
      // An extensible file names its real format further on.
      if (format === 0xfffe && size >= 26) format = view.getUint16(from + 24, true);
    } else if (name === "data") {
      if (!channels || !rate || !((format === 1 && bits === 16) || (format === 3 && bits === 32))) throw new Error("This kind of WAV file is not read.");
      // A file written as it was made can give a length of 0 or one past its end: what is there is read.
      const step = (bits / 8) * channels, length = Math.floor(Math.min(size || bytes.length, bytes.length - from) / step), samples = new Float32Array(length);
      for (let i = 0; i < length; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += bits === 16 ? view.getInt16(from + i * step + c * 2, true) / 32768 : view.getFloat32(from + i * step + c * 4, true);
        samples[i] = sum / channels;
      }
      return { rate, samples };
    }
    at = from + size + (size % 2);
  }
  throw new Error("The WAV file has no sound in it.");
}

/** The same sound at another number of samples a second. */
export function toRate(samples: Float32Array, from: number, to = RATE): Float32Array {
  if (from === to) return samples;
  const out = new Float32Array(Math.round((samples.length * to) / from)), step = from / to;
  for (let i = 0; i < out.length; i++) {
    const x = i * step, k = Math.floor(x), a = samples[k] ?? 0, b = samples[k + 1] ?? a;
    out[i] = a + (b - a) * (x - k);
  }
  return out;
}

/** Silence taken off both ends, and the loudest sample brought to 0.9. */
export function trimmed(samples: Float32Array): Float32Array {
  let from = 0, to = samples.length, peak = 0;
  while (from < to && Math.abs(samples[from]) < 0.004) from++;
  while (to > from && Math.abs(samples[to - 1]) < 0.004) to--;
  const out = samples.slice(from, to);
  for (const x of out) peak = Math.max(peak, Math.abs(x));
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i] = (out[i] * 0.9) / peak;
  return out;
}

const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
// Four chords that go round, as notes of the keyboard (60 is middle C).
const TUNES: Record<Exclude<Music, "none">, { beat: number; chords: number[][]; kick: boolean }> = {
  calm: { beat: 60 / 72, chords: [[48, 52, 55, 59], [45, 48, 52, 55], [41, 45, 48, 52], [43, 47, 50, 52]], kick: false },
  upbeat: { beat: 60 / 112, chords: [[48, 52, 55], [43, 47, 50], [45, 48, 52], [41, 45, 48]], kick: true },
};

/** Music of `seconds`: a soft chord for every four beats, a plucked note on every half beat, and a drum on the beat when it is upbeat. */
export function music(kind: Music, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  if (kind === "none") return out;
  const { beat, chords, kick } = TUNES[kind], bar = beat * 4, tau = 2 * Math.PI;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE, n = Math.floor(t / bar), inBar = t - n * bar, chord = chords[n % chords.length];
    // A chord swells in, and its end runs under the start of the next one.
    const swell = Math.min(1, inBar / 0.5) * Math.min(1, (bar - inBar) / 0.5);
    let pad = 0;
    for (const note of chord) { const f = hz(note); pad += Math.sin(tau * f * t) + 0.3 * Math.sin(tau * 2 * f * t); }
    const half = beat / 2, k = Math.floor(inBar / half), since = inBar - k * half, f = hz(chord[k % chord.length] + 12);
    const pluck = Math.exp(-since * (kick ? 9 : 5)) * (Math.sin(tau * f * t) + 0.4 * Math.sin(tau * 2 * f * t));
    const hit = inBar % beat, drum = kick ? Math.exp(-hit * 18) * Math.sin(tau * (45 * hit + (75 / 22) * (1 - Math.exp(-hit * 22)))) : 0;
    out[i] = (pad / chord.length) * 0.5 * swell + pluck * 0.32 + drum * 0.7;
  }
  return out;
}

export interface Voice { /** The scene's place in the film. */ scene: number; samples: Float32Array }
/** Where each scene's words start: a breath after the scene does, and never before the words of the scene before are done. */
export function voiceStarts(seconds: number[], voices: Voice[]): number[] {
  const starts: number[] = [];
  seconds.reduce((at, x, i) => (starts[i] = at) + x, 0);
  let free = 0;
  return voices.map((v) => {
    const at = Math.max(starts[v.scene] + VOICE_LEAD, free);
    free = at + v.samples.length / RATE + VOICE_GAP;
    return at;
  });
}

/** The film's sound: the music, quieter while somebody speaks, and the words over it. It fades in, and out at the end. */
export function mix(seconds: number[], kind: Music, voices: Voice[]): Float32Array {
  const total = Math.round(seconds.reduce((a, b) => a + b, 0) * RATE), out = music(kind, total / RATE), speaking = new Uint8Array(total);
  const said = new Float32Array(total), starts = voiceStarts(seconds, voices), edge = Math.round(0.25 * RATE);
  voices.forEach((v, n) => {
    const from = Math.round(starts[n] * RATE);
    for (let i = 0; i < v.samples.length && from + i < total; i++) said[from + i] = v.samples[i];
    for (let i = Math.max(0, from - edge); i < Math.min(total, from + v.samples.length + edge); i++) speaking[i] = 1;
  });
  let level = 1;
  const down = 0.3, ease = 1 / (0.12 * RATE), fadeIn = Math.round(0.4 * RATE), fadeOut = Math.round(Math.min(1, total / RATE / 2) * RATE);
  for (let i = 0; i < total; i++) {
    level += ((speaking[i] ? down : 1) - level) * ease;
    const ends = Math.min(1, (total - i) / fadeOut), x = out[i] * 0.3 * level * Math.min(1, i / fadeIn) + said[i];
    out[i] = Math.tanh(x) * ends;
  }
  return out;
}

/** One channel as 16-bit samples for two, left and right the same. */
export function pcm16(mono: Float32Array): Int16Array {
  const out = new Int16Array(mono.length * 2);
  for (let i = 0; i < mono.length; i++) out[2 * i] = out[2 * i + 1] = Math.max(-32768, Math.min(32767, Math.round(mono[i] * 32767)));
  return out;
}
