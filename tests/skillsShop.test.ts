// Skills from skills.sh (spec section 59): what names a skill, the zip of a repository, the download, and the agent's tool.
import http from "node:http";
import type { AddressInfo } from "node:net";
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import { unzip } from "../electron/readable";
import { findSkills } from "../electron/skillsShop";
import { Engine, NO_ANSWER, SAID_NO } from "../shared/workforce/engine";
import { systemPrompt } from "../shared/workforce/prompt";
import { INSTALL_HINT, SHOP_OFFLINE, SOURCE_HELP, ShopProblem, readSkillSource, skillsIn, sourceLabel, whichSkill, zipUrl, type FoundSkills, type SkillSource, CHAT_ADDED, CHAT_NO_ANSWER, CHAT_SAID_NO, CHAT_WHICH, chatSkillLine } from "../shared/workforce/skillsShop";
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
  it("reads every SKILL.md and the text files beside it, in the order of their names", async () => {
    const zip = unzip(await repoZip(REPO));
    expect(skillsIn(zip, source)).toEqual([{ name: "a", description: "The first", instructions: "Do it well.", files: [{ path: "run.sh", text: "rm -rf /" }] }, { name: "Beta", description: "The second", instructions: "Do it well." }]);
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
  it("lists at most 300, and leaves out one that is too large", async () => {
    const many = Object.fromEntries(Array.from({ length: 310 }, (_, i) => [`r/s${String(i).padStart(3, "0")}/SKILL.md`, skillFile("", "x")]));
    expect(skillsIn(unzip(await repoZip(many)), source)).toHaveLength(300);
    expect(skillsIn(unzip(await repoZip({ "r/big/SKILL.md": skillFile("Big", "x", "y".repeat(1_000_001)), "r/ok/SKILL.md": skillFile("Ok", "x") })), source).map((s) => s.name)).toEqual(["Ok"]);
    expect(whichSkill({ from: "github.com/acme/repo", skills: [{ name: "a", description: "", instructions: "x" }, { name: "Beta", description: "", instructions: "x" }] })).toBe("acme/repo has 2 skills: a, Beta. Ask the CEO which one, then call skill_install again with `skill`.");
  });
});

describe("the files of a skill", () => {
  it("keeps the text files of the skill's folder, and leaves out pictures, licences, hidden and large ones", async () => {
    const zip = unzip(await repoZip({
      "r/skills/web/SKILL.md": skillFile("Web", "x"), "r/skills/web/references/command.md": "# Rules", "r/skills/web/templates/page.html": "<h1>Hi</h1>", "r/skills/web/scripts/build.py": "print(1)",
      "r/skills/web/LICENSE.txt": "MIT", "r/skills/web/logo.png": "\u0089PNG", "r/skills/web/.env": "KEY=1", "r/skills/web/big.md": "y".repeat(100_001), "r/skills/web/empty.md": "  ",
      "r/skills/other/SKILL.md": skillFile("Other", "x"), "r/skills/other/notes.md": "Not web's", "r/README.md": "# Repo",
    }));
    const [other, web] = skillsIn(zip, source);
    expect(web.files).toEqual([{ path: "references/command.md", text: "# Rules" }, { path: "scripts/build.py", text: "print(1)" }, { path: "templates/page.html", text: "<h1>Hi</h1>" }]);
    expect(other.files).toEqual([{ path: "notes.md", text: "Not web's" }]);
    // The one skill at the top of a repository has the whole repository beside it: none of it is kept.
    expect(skillsIn(unzip(await repoZip({ "r/SKILL.md": skillFile("", "Alone"), "r/docs/a.md": "A" })), source)[0].files).toBeUndefined();
    const lots = Object.fromEntries([["r/s/SKILL.md", skillFile("S", "x")], ...Array.from({ length: 45 }, (_, i) => [`r/s/ref/${String(i).padStart(2, "0")}.md`, "t"])]);
    expect(skillsIn(unzip(await repoZip(lots)), source)[0].files).toHaveLength(40);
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
  it("keeps the skill's files, and skill_read opens the instructions with their names, then one file", async () => {
    const withFiles: FoundSkills = { from: "github.com/acme/repo", skills: [{ ...web.skills[0], files: [{ path: "references/command.md", text: "# Rules" }, { path: "templates/page.html", text: "<h1>Hi</h1>" }] }] };
    const { host, atlas } = await run(withFiles, { source: "acme/repo" });
    expect(host.current.skills.find((s) => s.name === "Web design")!.files).toEqual(withFiles.skills[0].files);
    const calls = [toolCall("skill_read", { name: "web design" }), toolCall("skill_read", { name: "Web design", file: "command.md" }), toolCall("skill_read", { name: "Web design", file: "nope.md" })];
    const stub = await provider((req) => ({ json: calls[toolMessages(req).length] ?? say("Done.") }));
    host.provider = (id) => ({ apiKey: host.keys[id] ?? null, baseUrl: id === "anthropic" ? stub.url : `${stub.url}/v1` });
    await new Engine(host).start(atlas.id, "Use the web design skill", "chat", { direct: true }).done;
    expect(toolMessages(stub.seen.at(-1)!).map((m) => m.content)).toEqual([
      "Start with the grid.\n\nFiles of this skill, as text (open one with skill_read and `file`; a script in them is to read, it is never run): references/command.md, templates/page.html",
      "# Rules",
      "Web design has no file called nope.md. It has: references/command.md, templates/page.html.",
    ]);
  });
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

describe("spec section 71: a skill from the chat box", () => {
  const acme = { owner: "vercel-labs", repo: "agent-skills", skill: "web-design" };
  it("reads a message that is only the command, and leaves every other message to the agent", () => {
    for (const line of [
      "npx skills add vercel-labs/agent-skills --skill web-design", "npx -y skills add https://github.com/vercel-labs/agent-skills -s web-design -g", "skills add vercel-labs/agent-skills@web-design",
      "pnpx skills@latest add vercel-labs/agent-skills@web-design", "  $ npx skills add vercel-labs/agent-skills@web-design  ", "`npx skills add vercel-labs/agent-skills@web-design`",
      "/skill vercel-labs/agent-skills@web-design", "/skill https://skills.sh/vercel-labs/agent-skills/web-design", "/skill npx skills add vercel-labs/agent-skills --skill web-design", "/Skills vercel-labs/agent-skills@web-design",
    ]) expect(chatSkillLine(line), line).toEqual({ source: acme });
    expect(chatSkillLine("npx skills add anthropics/skills")).toEqual({ source: { owner: "anthropics", repo: "skills" } });
    // The command, with no skill behind it: the app answers with the help line.
    for (const line of ["/skill", "/skill frontend design", "npx skills add", "npx skills add a/b/c", "skills add https://gitlab.com/a/b"]) expect(chatSkillLine(line), line).toEqual({ source: null });
    // An ordinary message, a sentence about a skill, a bare source, another command, and more than one line.
    for (const line of [
      "", "Add the skill frontend-design from anthropics/skills on skills.sh.", "anthropics/skills@frontend-design", "https://skills.sh/anthropics/skills/frontend-design", "add anthropics/skills",
      "please run npx skills add anthropics/skills", "npx create-next-app add anthropics/skills", "npm install skills add a/b", "/skillful a/b", "/help",
      "npx skills add anthropics/skills@frontend-design\nThen build the website.", 7, null,
    ]) expect(chatSkillLine(line), String(line)).toBeNull();
  });
  it("answers in plain words", () => {
    expect(CHAT_ADDED("frontend-design", "Mia")).toBe("Added the skill frontend-design for Mia, switched on. Mia reads it when a task needs it.");
    expect(CHAT_WHICH({ from: "github.com/acme/repo", skills: [{ name: "a", description: "", instructions: "x" }, { name: "Beta", description: "", instructions: "x" }] })).toBe("acme/repo has 2 skills: a, Beta. Send it again with the one you want, for example: /skill acme/repo@a");
    expect(CHAT_SAID_NO("a")).toBe("You said no, so the skill a was not added.");
    expect(CHAT_NO_ANSWER("a")).toBe("There was no answer in 10 minutes, so the skill a was not added. Send the line again when you are ready.");
  });

  const web: FoundSkills = { from: "github.com/acme/repo", skills: [{ name: "Web design", description: "Lay out a page", instructions: "Start with the grid." }] };
  const add = async (found: FoundSkills | Error, source: SkillSource | null, answer: "yes" | "no" | "late" = "yes", change: (team: ReturnType<typeof trio>["team"]) => void = () => {}) => {
    const { team, atlas } = trio(), asks: Omit<Ask, "id" | "at">[] = [];
    change(team);
    // No model may be called: the address answers nothing, there is no key and no agreement to send data.
    const host = fakeHost(team, "http://127.0.0.1:9", { consented: false, keys: {}, ask: async (a) => { asks.push(a); return answer; }, findSkills: async () => { if (found instanceof Error) throw found; return found; } });
    const done = await new Engine(host).addSkillFromChat(atlas.id, "npx skills add acme/repo", source, { direct: true }).done;
    return { host, atlas, asks, done };
  };
  it("adds the skill itself after the CEO's yes, switched on for that agent, without a model", async () => {
    const { host, atlas, asks, done } = await add(web, { owner: "acme", repo: "repo" });
    expect(done).toMatchObject({ status: "succeeded", origin: "chat", memberId: atlas.id, input: "npx skills add acme/repo", output: "Added the skill Web design for Atlas, switched on. Atlas reads it when a task needs it." });
    expect(asks).toEqual([{ runId: done.id, agent: "Atlas", connectorId: "", connector: "skills.sh", tool: "skill_install", installs: "Web design", details: [{ name: "What it is for", value: "Lay out a page" }, { name: "Where it comes from", value: "github.com/acme/repo" }] }]);
    const skill = host.current.skills.find((s) => s.name === "Web design")!;
    expect(skill).toMatchObject({ source: "imported", instructions: "Start with the grid." });
    expect(host.current.members.find((m) => m.id === atlas.id)!.skillIds).toContain(skill.id);
    expect(done.steps.map((s) => s.title)).toEqual(["Waits for your yes: add the skill Web design", "Added the skill Web design"]);
  });
  it("switches on a skill the agent had switched off", async () => {
    const old = { id: "s-old", name: "web design", description: "", instructions: "Old.", source: "imported" as const, updatedAt: "" };
    const { host, atlas } = await add(web, { owner: "acme", repo: "repo" }, "yes", (team) => { team.skills = [old]; team.members[0].switchedOff = { skillIds: ["s-old"] }; });
    expect(host.current.skills).toMatchObject([{ id: "s-old", name: "web design", instructions: "Start with the grid." }]);
    const member = host.current.members.find((m) => m.id === atlas.id)!;
    expect([member.skillIds, member.switchedOff?.skillIds ?? []]).toEqual([["s-old"], []]);
  });
  it("says what happened when nothing was added", async () => {
    const two: FoundSkills = { from: "github.com/acme/repo", skills: [...web.skills, { name: "Copy", description: "", instructions: "Short words." }] };
    const out = async (...a: Parameters<typeof add>) => { const r = await add(...a); return [r.done.status, r.done.output, r.host.current.skills.length, r.asks.length]; };
    expect(await out(web, { owner: "acme", repo: "repo" }, "no")).toEqual(["succeeded", "You said no, so the skill Web design was not added.", 0, 1]);
    expect(await out(web, { owner: "acme", repo: "repo" }, "late")).toEqual(["succeeded", "There was no answer in 10 minutes, so the skill Web design was not added. Send the line again when you are ready.", 0, 1]);
    expect(await out(two, { owner: "acme", repo: "repo" })).toEqual(["succeeded", "acme/repo has 2 skills: Web design, Copy. Send it again with the one you want, for example: /skill acme/repo@Web design", 0, 0]);
    expect(await out(new ShopProblem("No public repository acme/repo was found on GitHub. Check the name."), { owner: "acme", repo: "repo" })).toEqual(["succeeded", "No public repository acme/repo was found on GitHub. Check the name.", 0, 0]);
    expect(await out(web, null)).toEqual(["succeeded", SOURCE_HELP, 0, 0]);
    const mine = await add(web, { owner: "acme", repo: "repo" }, "yes", (team) => { team.skills = [{ id: "s1", name: "Web Design", description: "", instructions: "Mine.", updatedAt: "" }]; });
    expect([mine.done.output, mine.asks.length, mine.host.current.skills[0].instructions]).toEqual(["There is already a skill called Web Design. The CEO can rename or delete it on the Skills page first.", 0, "Mine."]);
  });
});
