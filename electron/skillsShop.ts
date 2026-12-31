// Fetches a public GitHub repository as one zip and reads the skills in it (spec section 59). Only the text of each
// SKILL.md is read: nothing in the repository is run or kept.
import { FileProblem } from "../shared/workforce/files";
import { SHOP_MAX_BYTES, SHOP_OFFLINE, SHOP_SECONDS, SHOP_SLOW, ShopProblem, noSkills, notFound, skillsIn, sourceLabel, tooLarge, zipUrl, type FoundSkills, type SkillSource } from "../shared/workforce/skillsShop";
import { unzip } from "./readable";

/** `base` is for tests only: the app that people install asks codeload.github.com. */
export async function findSkills(source: SkillSource, fetcher: typeof fetch, base?: string): Promise<FoundSkills> {
  const url = zipUrl(source, base), stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), SHOP_SECONDS * 1000);
  const get = (to: string) => fetcher(to, { redirect: "manual", signal: stop.signal, headers: { Accept: "application/zip" } });
  try {
    let res = await get(url);
    if (res.status >= 300 && res.status < 400) {
      // Never to another host.
      const to = res.headers.get("location"), next = to ? new URL(to, url) : null;
      if (!next || next.origin !== new URL(url).origin) throw new ShopProblem(notFound(source));
      res = await get(next.href);
    }
    if (res.status === 404 || res.status === 0 || (res.status >= 300 && res.status < 400)) throw new ShopProblem(notFound(source));
    if (!res.ok || !res.body) throw new ShopProblem(SHOP_OFFLINE);
    if (Number(res.headers.get("content-length") ?? 0) > SHOP_MAX_BYTES) throw new ShopProblem(tooLarge(source));
    const chunks: Uint8Array[] = [], reader = res.body.getReader();
    for (let size = 0; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.byteLength) > SHOP_MAX_BYTES) {
        void reader.cancel().catch(() => {});
        throw new ShopProblem(tooLarge(source));
      }
      chunks.push(value);
    }
    return { from: sourceLabel(source), skills: skillsIn(unzip(Buffer.concat(chunks)), source) };
  } catch (e) {
    if (e instanceof ShopProblem) throw e;
    // What came is not a zip.
    if (e instanceof FileProblem || e instanceof RangeError) throw new ShopProblem(noSkills(source));
    throw new ShopProblem(stop.signal.aborted ? SHOP_SLOW : SHOP_OFFLINE);
  } finally {
    clearTimeout(timer);
  }
}
