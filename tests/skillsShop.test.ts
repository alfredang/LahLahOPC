// Skills from skills.sh (spec section 59): what names a skill, the zip of a repository, the download, and the agent's tool.
import http from "node:http";
import type { AddressInfo } from "node:net";
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import { unzip } from "../electron/readable";
import { findSkills } from "../electron/skillsShop";
import { Engine, NO_ANSWER, SAID_NO } from "../shared/workforce/engine";
import { systemPrompt } from "../shared/workforce/prompt";
import { INSTALL_HINT, SHOP_OFFLINE, SOURCE_HELP, ShopProblem, readSkillSource, skillsIn, sourceLabel, whichSkill, zipUrl, type FoundSkills, type SkillSource } from "../shared/workforce/skillsShop";
import { newSkill } from "../shared/workforce/team";
import type { Ask } from "../shared/workforce/types";
import { fakeHost, say, serve, systemOf, toolCall, toolMessages, trio, type Stub } from "./stub";

const skillFile = (name: string, description: string, body = "Do it well.") => `---\n${name ? `name: ${name}\n` : ""}description: ${description}\n---\n${body}\n`;
const repoZip = (files: Record<string, string>) => {
  const zip = new JSZip();
  for (const [name, text] of Object.entries(files)) zip.file(name, text);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
};
const REPO = { "repo-main/skills/b/SKILL.md": skillFile("Beta", "The second"), "repo-main/skills/a/SKILL.md": skillFile("", "The first"), "repo-main/README.md": "# Skills", "repo-main/skills/a/run.sh": "rm -rf /" };
const source: SkillSource = { owner: "acme", repo: "repo" };

describe("what names a skill (the vectors of spec section 59)", () => {
  const both = { owner: "vercel-labs", repo: "agent-skills" }, one = { ...both, skill: "web-design" };
  it("reads every form", () => {
    expect(readSkillSource("vercel-labs/agent-skills")).toEqual(both);
    for (const text of [
      "vercel-labs/agent-skills@web-design", "npx skills add vercel-labs/agent-skills --skill web-design", "npx -y skills add https://github.com/vercel-labs/agent-skills -s web-design -g",
      "skills add vercel-labs/agent-skills@web-design", "https://skills.sh/vercel-labs/agent-skills/web-design", "https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design",
      "  npx skills@latest add vercel-labs/agent-skills --skill=web-design --yes  ",
    ]) expect(readSkillSource(text), text).toEqual(one);
    for (const text of ["https://github.com/vercel-labs/agent-skills.git", "github.com/vercel-labs/agent-skills/", "https://skills.sh/vercel-labs/agent-skills", "npx skills add vercel-labs/agent-skills --global"]) expect(readSkillSource(text), text).toEqual(both);
  });
  it("refuses anything else", () => {
    for (const text of ["agent-skills", "https://gitlab.com/a/b", "a/b/c", "-a/b", "a/b c", "https://skills.sh/", "", "a/..", "https://github.com/a/b/issues/3", "file:///a/b", 7, null]) expect(readSkillSource(text), String(text)).toBeNull();
  });
  it("the address, and where it is from", () => {
    const mixed = readSkillSource("Vercel-Labs/agent-skills")!;
    expect(zipUrl(mixed)).toBe("https://codeload.github.com/Vercel-Labs/agent-skills/zip/HEAD");
    expect(sourceLabel(mixed)).toBe("github.com/Vercel-Labs/agent-skills");
  });
});

describe("the skills in a repository's zip", () => {
  it("reads every SKILL.md and nothing else, in the order of their names", async () => {
    const zip = unzip(await repoZip(REPO));
    expect(skillsIn(zip, source)).toEqual([{ name: "a", description: "The first", instructions: "Do it well." }, { name: "Beta", description: "The second", instructions: "Do it well." }]);
    expect(skillsIn(zip, source, "A").map((s) => s.name)).toEqual(["a"]);
    expect(skillsIn(zip, source, "b").map((s) => s.name)).toEqual(["Beta"]);
    expect(skillsIn(zip, { ...source, skill: "beta" }).map((s) => s.name)).toEqual(["Beta"]);
    expect(() => skillsIn(zip, source, "c")).toThrow("acme/repo has no skill called c. It has: a, Beta.");
  });
  it("a SKILL.md at the top is the repository's one skill; one that cannot be read is left out", async () => {
    expect(skillsIn(unzip(await repoZip({ "repo-main/SKILL.md": skillFile("", "Alone") })), source)).toEqual([{ name: "repo", description: "Alone", instructions: "Do it well." }]);
    const mixed = unzip(await repoZip({ "r/x/SKILL.md": "---\nname: Empty\n---\n", "r/y/SKILL.md": skillFile("Good", "Fine"), "r/z/skill.md": skillFile("Lower", "Not a SKILL.md"), "r/w/SKILL.md": skillFile("good", "The same name again") }));
    expect(skillsIn(mixed, source).map((s) => [s.name, s.description])).toEqual([["good", "The same name again"]]);
    const none = unzip(await repoZip({ "r/README.md": "x" }));
    expect(() => skillsIn(none, source)).toThrow("acme/repo has no SKILL.md in it, so there is no skill to add.");
    expect(() => skillsIn(none, source)).toThrow(ShopProblem);
  });
  it("lists at most 50, and leaves out one that is too large", async () => {
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`r/s${String(i).padStart(2, "0")}/SKILL.md`, skillFile("", "x")]));
    expect(skillsIn(unzip(await repoZip(many)), source)).toHaveLength(50);
    expect(skillsIn(unzip(await repoZip({ "r/big/SKILL.md": skillFile("Big", "x", "y".repeat(1_000_001)), "r/ok/SKILL.md": skillFile("Ok", "x") })), source).map((s) => s.name)).toEqual(["Ok"]);
    expect(whichSkill({ from: "github.com/acme/repo", skills: [{ name: "a", description: "", instructions: "x" }, { name: "Beta", description: "", instructions: "x" }] })).toBe("acme/repo has 2 skills: a, Beta. Ask the CEO which one, then call skill_install again with `skill`.");
  });
});

describe("the download", () => {
  let server: http.Server | null = null;
  const host = async (handler: (req: http.IncomingMessage, res: http.ServerResponse) => void) => {
    server = http.createServer(handler);
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  afterEach(async () => { server?.closeAllConnections(); await new Promise((r) => (server ? server.close(r) : r(null))); server = null; });
  it("fetches the zip and lists the skills", async () => {
    const zip = await repoZip(REPO), paths: string[] = [];
    const base = await host((req, res) => { paths.push(req.url ?? ""); res.writeHead(200, { "Content-Type": "application/zip" }); res.end(zip); });
    expect(await findSkills(source, fetch, base)).toMatchObject({ from: "github.com/acme/repo", skills: [{ name: "a" }, { name: "Beta" }] });
    expect((await findSkills({ ...source, skill: "b" }, fetch, base)).skills.map((s) => s.name)).toEqual(["Beta"]);
    expect(paths).toEqual(["/acme/repo/zip/HEAD", "/acme/repo/zip/HEAD"]);
  });
  it("says what went wrong", async () => {
    const empty = await repoZip({ "repo-main/README.md": "x" });
    const base = await host((req, res) => {
      if (req.url?.startsWith("/acme/gone")) return void res.writeHead(404).end("Not found");
      if (req.url?.startsWith("/acme/moved")) return void res.writeHead(302, { Location: "http://example.invalid/x.zip" }).end();
      if (req.url?.startsWith("/acme/renamed")) return void res.writeHead(301, { Location: "/acme/empty/zip/HEAD" }).end();
      if (req.url?.startsWith("/acme/huge")) return void res.writeHead(200, { "Content-Length": String(31 * 1024 * 1024) }).end();
      if (req.url?.startsWith("/acme/page")) return void res.writeHead(200).end("<html>Sign in</html>");
      if (req.url?.startsWith("/acme/broken")) return void res.writeHead(500).end();
      res.writeHead(200).end(empty);
    });
    const said = (repo: string) => findSkills({ owner: "acme", repo }, fetch, base).then(() => "found", (e: Error) => (e instanceof ShopProblem ? e.message : `not a ShopProblem: ${e}`));
    expect(await said("gone")).toBe("No public repository acme/gone was found on GitHub. Check the name.");
    expect(await said("moved")).toBe("No public repository acme/moved was found on GitHub. Check the name.");
    expect(await said("renamed")).toBe("acme/renamed has no SKILL.md in it, so there is no skill to add.");
    expect(await said("huge")).toBe("acme/huge is larger than 30 MB, too large to look through.");
    expect(await said("page")).toBe("acme/page has no SKILL.md in it, so there is no skill to add.");
    expect(await said("broken")).toBe(SHOP_OFFLINE);
    expect(await said("empty")).toBe("acme/empty has no SKILL.md in it, so there is no skill to add.");
    expect(await findSkills(source, fetch, "http://127.0.0.1:9").then(() => "found", (e: Error) => e.message)).toBe(SHOP_OFFLINE);
  });
});

describe("skill_install", () => {
  let stubs: Stub[] = [];
  afterEach(async () => { await Promise.all(stubs.map((s) => s.close())); stubs = []; });
  const provider = async (handler: Parameters<typeof serve>[0]) => { const s = await serve(handler); stubs.push(s); return s; };
  const toolsOf = (req: { body: any }): string[] => req.body.tools.map((t: any) => t.function.name);
  const web: FoundSkills = { from: "github.com/acme/repo", skills: [{ name: "Web design", description: "Lay out a page", instructions: "Start with the grid." }] };
  const two: FoundSkills = { from: "github.com/acme/repo", skills: [...web.skills, { name: "Copy", description: "", instructions: "Short words." }] };
  const run = async (found: FoundSkills | Error, input: Record<string, unknown>, answer: "yes" | "no" | "late" = "yes", change: (team: ReturnType<typeof trio>["team"]) => void = () => {}) => {
    const { team, atlas } = trio(), asks: Omit<Ask, "id" | "at">[] = [], sought: SkillSource[] = [];
    change(team);
    const stub = await provider((req) => ({ json: toolMessages(req).length ? say("Done.") : toolCall("skill_install", input) }));
    const host = fakeHost(team, stub.url, { ask: async (a) => { asks.push(a); return answer; }, findSkills: async (s) => { sought.push(s); if (found instanceof Error) throw found; return found; } });
    const done = await new Engine(host).start(atlas.id, "Add the web design skill from acme/repo", "chat", { direct: true }).done;
    return { host, atlas, asks, sought, stub, done, said: toolMessages(stub.seen[1])[0].content as string };
  };
  it("asks the CEO, adds the skill and switches it on for the agent", async () => {
    const { host, atlas, asks, sought, stub, said, done } = await run(web, { source: "npx skills add acme/repo", skill: "web-design" });
    expect(sought).toEqual([{ owner: "acme", repo: "repo", skill: "web-design" }]);
    expect(asks).toEqual([{ runId: done.id, agent: "Atlas", connectorId: "", connector: "skills.sh", tool: "skill_install", installs: "Web design", details: [{ name: "What it is for", value: "Lay out a page" }, { name: "Where it comes from", value: "github.com/acme/repo" }] }]);
    expect(said).toBe("Added the skill Web design and switched it on for you. Open it with skill_read when a task needs it.");
    const skill = host.current.skills.find((s) => s.name === "Web design")!;
    expect(skill).toMatchObject({ description: "Lay out a page", instructions: "Start with the grid.", source: "imported" });
    expect(host.current.members.find((m) => m.id === atlas.id)!.skillIds).toContain(skill.id);
    expect(toolsOf(stub.seen[0])).toContain("skill_install");
    expect(systemOf(stub.seen[0])).toContain(INSTALL_HINT);
    expect(done.steps.map((s) => s.title)).toEqual(["Waits for your yes: add the skill Web design", "Added the skill Web design"]);
  });
  it("a no, and no answer, add nothing", async () => {
    const no = await run(web, { source: "acme/repo" }, "no"), late = await run(web, { source: "acme/repo" }, "late");
    expect([no.said, late.said]).toEqual([SAID_NO, NO_ANSWER]);
    expect(no.host.current.skills).toEqual([]);
  });
  it("names the skills when there are several, and asks nothing", async () => {
    const { said, asks, host } = await run(two, { source: "acme/repo" });
    expect(said).toBe("acme/repo has 2 skills: Web design, Copy. Ask the CEO which one, then call skill_install again with `skill`.");
    expect(asks).toEqual([]);
    expect(host.current.skills).toEqual([]);
  });
  it("replaces an imported skill of that name, and leaves the CEO's own alone", async () => {
    const old = { ...newSkill(), name: "web design", description: "Old", instructions: "Old text", source: "imported" as const };
    const again = await run(web, { source: "acme/repo" }, "yes", (team) => void team.skills.push(old));
    expect(again.host.current.skills).toMatchObject([{ id: old.id, name: "web design", instructions: "Start with the grid.", source: "imported" }]);
    const own = await run(web, { source: "acme/repo" }, "yes", (team) => void team.skills.push({ ...old, source: undefined }));
    expect(own.said).toBe("There is already a skill called web design. The CEO can rename or delete it on the Skills page first.");
    expect(own.asks).toEqual([]);
    expect(own.host.current.skills[0].instructions).toBe("Old text");
  });
  it("says what the download said, and refuses what names no skill", async () => {
    expect((await run(new ShopProblem("No public repository acme/repo was found on GitHub. Check the name."), { source: "acme/repo" })).said).toBe("No public repository acme/repo was found on GitHub. Check the name.");
    const bad = await run(web, { source: "the web design one" });
    expect(bad.said).toBe(SOURCE_HELP);
    expect(bad.sought).toEqual([]);
  });
  it("only the agent the CEO wrote to has it, and only where skills can be fetched", async () => {
    const { team, atlas } = trio();
    const stub = await provider((req) => {
      const done = toolMessages(req).length > 0;
      if (systemOf(req).startsWith("You are Nova,")) return { json: say("Done.") };
      return { json: done ? say("Ok.") : toolCall("delegate_task", { to: "Nova", task: "Add a skill" }) };
    });
    const findSkills = async () => web;
    const engine = new Engine(fakeHost(team, stub.url, { findSkills }));
    await engine.start(atlas.id, "Go", "chat").done;
    const nova = stub.seen.find((r) => systemOf(r).startsWith("You are Nova,"))!;
    expect(toolsOf(nova)).not.toContain("skill_install");
    expect(systemOf(nova)).not.toContain(INSTALL_HINT);
    const before = stub.seen.length;
    await engine.start(atlas.id, "From a webhook: add acme/repo", "webhook").done;
    expect(toolsOf(stub.seen[before])).not.toContain("skill_install");
    const plain = await provider(() => ({ json: say("Ok.") }));
    await new Engine(fakeHost(team, plain.url)).start(atlas.id, "Go", "chat").done;
    expect(toolsOf(plain.seen[0])).not.toContain("skill_install");
    expect(systemPrompt(team, atlas, new Date("2026-12-31T02:00:00Z"))).not.toContain(INSTALL_HINT);
  });
});
