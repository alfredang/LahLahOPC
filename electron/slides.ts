// A PowerPoint deck from what an agent wrote (spec section 58). Text boxes, plain rectangles and pictures only: no
// chart, table, link or animation, so PowerPoint opens the file without a Repair question.
import JSZip from "jszip";
import pptxgen from "pptxgenjs";
import { fitBox, type Deck, type Theme } from "../shared/workforce/outputs";

/** A slide's picture, as the app read it from an attached folder. */
export interface SlidePicture { bytes: Buffer; type: "png" | "jpeg"; width: number; height: number }

const FONT = "Arial";
/** 16:9 in inches. */
const W = 13.333, H = 7.5, EDGE = 0.75;
const LOOKS: Record<Theme, { bg: string; accent: string; ink: string; muted: string }> = {
  ember: { bg: "FFFBF5", accent: "E8743B", ink: "2B2622", muted: "6F655D" },
  dark: { bg: "17171A", accent: "E8743B", ink: "F4F1EC", muted: "A8A29A" },
  light: { bg: "FFFFFF", accent: "1D4ED8", ink: "111827", muted: "6B7280" },
};

/** The file's bytes. `pictures` are by the slide's place in `deck.slides`. */
export async function makeDeck(deck: Deck, pictures: Map<number, SlidePicture> = new Map()): Promise<Buffer> {
  // The package is CommonJS underneath: bundled, the class is the default; loaded by Node's own import, it is one level down.
  const Pptx = ((pptxgen as unknown as { default?: typeof pptxgen }).default ?? pptxgen);
  const file = new Pptx(), look = LOOKS[deck.theme];
  file.layout = "LAYOUT_WIDE";
  file.title = deck.title;
  file.author = "LahLah OPC";
  file.company = "LahLah OPC";
  const bar = (slide: pptxgen.Slide, x: number, y: number, w: number, h: number) => slide.addShape("rect", { x, y, w, h, fill: { color: look.accent }, line: { color: look.accent, width: 0 } });

  const first = file.addSlide();
  first.background = { color: look.bg };
  bar(first, 0, 0, 0.35, H);
  first.addText(deck.title, { x: EDGE + 0.35, y: 2.1, w: W - 2 * EDGE - 0.35, h: 1.9, fontFace: FONT, fontSize: 44, bold: true, color: look.ink, valign: "bottom", fit: "shrink", margin: 0 });
  bar(first, EDGE + 0.35, 4.2, 1.2, 0.08);
  if (deck.subtitle) first.addText(deck.subtitle, { x: EDGE + 0.35, y: 4.5, w: W - 2 * EDGE - 0.35, h: 1.2, fontFace: FONT, fontSize: 22, color: look.muted, valign: "top", margin: 0 });

  deck.slides.forEach((one, i) => {
    const slide = file.addSlide(), picture = pictures.get(i);
    slide.background = { color: look.bg };
    const wide = W - 2 * EDGE, words = picture ? 5.7 : wide;
    slide.addText(one.title, { x: EDGE, y: 0.5, w: wide, h: 1, fontFace: FONT, fontSize: 30, bold: true, color: look.ink, valign: "bottom", fit: "shrink", margin: 0 });
    bar(slide, EDGE, 1.62, 0.9, 0.07);
    const lines = [
      ...one.text.split("\n").filter((line) => line.trim()).map((line) => ({ text: line, options: { breakLine: true, paraSpaceAfter: 10 } })),
      ...one.bullets.map((b) => ({ text: b, options: { bullet: { indent: 18 }, breakLine: true, paraSpaceAfter: 8 } })),
    ];
    // More words on the slide: smaller letters, so that they stay on it.
    const load = one.text.length / 90 + one.bullets.length + (picture ? 2 : 0), size = load <= 5 ? 22 : load <= 8 ? 19 : 16;
    if (lines.length) slide.addText(lines, { x: EDGE, y: 1.95, w: words, h: H - 1.95 - 0.9, fontFace: FONT, fontSize: size, color: look.ink, valign: "top", fit: "shrink", margin: 0 });
    if (picture) {
      const box = { x: EDGE + words + 0.4, y: 1.95, w: wide - words - 0.4, h: H - 1.95 - 0.9 }, fit = fitBox(picture.width, picture.height, box.w, box.h);
      slide.addImage({ data: `image/${picture.type};base64,${picture.bytes.toString("base64")}`, x: box.x + (box.w - fit.w) / 2, y: box.y + (box.h - fit.h) / 2, w: fit.w, h: fit.h });
    }
    slide.addText(String(i + 2), { x: W - EDGE - 1, y: H - 0.65, w: 1, h: 0.35, fontFace: FONT, fontSize: 11, color: look.muted, align: "right", margin: 0 });
    if (one.notes) slide.addNotes(one.notes);
  });
  return repaired(Buffer.from(await file.write({ outputType: "nodebuffer" }) as Uint8Array));
}

// ---- what PowerPoint asks to repair in a file as the library writes it ----

/** The list of notes masters belongs right after the slide masters, before the slides. */
export function inOrder(presentation: string): string {
  const notes = /<p:notesMasterIdLst>[\s\S]*?<\/p:notesMasterIdLst>/.exec(presentation)?.[0];
  return notes && presentation.includes("</p:sldMasterIdLst>") ? presentation.replace(notes, "").replace("</p:sldMasterIdLst>", `</p:sldMasterIdLst>${notes}`) : presentation;
}
/** Every slide comes in with a plain fade, on a click. It goes after the colour map, where the format wants it. */
export const FADE = '<p:transition spd="fast" advClick="1"><p:fade/></p:transition>';
export const withFade = (slide: string): string => (slide.includes("<p:transition") ? slide : slide.includes("</p:clrMapOvr>") ? slide.replace("</p:clrMapOvr>", `</p:clrMapOvr>${FADE}`) : slide.replace("</p:cSld>", `</p:cSld>${FADE}`));

const NOTES_RELS = "ppt/notesMasters/_rels/notesMaster1.xml.rels", THEME = "ppt/theme/theme1.xml", OWN = "ppt/theme/theme2.xml", TYPES = "[Content_Types].xml";
/** The file with its parts in the order PowerPoint wants, a theme of its own for the notes master, and the fades. */
async function repaired(bytes: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(bytes);
  const text = (name: string) => zip.file(name)?.async("string") ?? Promise.resolve(null);
  const change = async (name: string, how: (xml: string) => string) => {
    const xml = await text(name);
    if (xml !== null) zip.file(name, how(xml));
  };
  await change("ppt/presentation.xml", inOrder);
  // Two masters cannot share one theme: the notes master gets a copy.
  const rels = await text(NOTES_RELS), theme = await text(THEME), types = await text(TYPES);
  if (rels?.includes("../theme/theme1.xml") && theme !== null && types !== null && !zip.file(OWN)) {
    zip.file(OWN, theme);
    zip.file(NOTES_RELS, rels.replace("../theme/theme1.xml", "../theme/theme2.xml"));
    zip.file(TYPES, types.replace("</Types>", '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>'));
  }
  for (const name of Object.keys(zip.files)) if (/^ppt\/slides\/slide\d+\.xml$/.test(name)) await change(name, withFade);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
