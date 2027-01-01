// Spec section 71: what the Kopi Kaki sample holds for the course labs, its folder of files, and a group chat that is there already.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { writeSampleFolder } from "../electron/sampleFolder";
import { placeOf } from "../shared/workforce/allowList";
import { sameGroupChat } from "../shared/workforce/assistant";
import { emptyData } from "../shared/planner";
import { SAMPLE_FOLDERS, filesToWrite, safePath, sampleFolderOf, sampleFolderRow } from "../shared/workforce/sampleFolder";
import { emptyTeam } from "../shared/workforce/team";
import { SAMPLES, sampleCompany, sampleInfo, samplePlanner } from "../shared/workforce/templates";

const kopi = sampleInfo("kopi-kakis")!;
const team = sampleCompany(emptyTeam(), kopi);
const idOf = (name: string) => team.members.find((m) => m.name === name)!.id;

describe("spec section 71: the Kopi Kaki sample for the labs", () => {
  it("has the labs' projects and tasks after its own", () => {
    expect([team.members.length, team.projects!.length, team.skills.length, team.connectors.length]).toEqual([19, 7, 4, 2]);
    expect(team.projects!.slice(4).map((p) => p.name)).toEqual(["Kopi Kaki website", "Bank pitch deck", "Launch posts for three networks"]);
    expect(team.projects!.every((p) => p.goal && team.goals!.some((g) => g.name === p.goal) && p.about && p.memory?.length)).toBe(true);
    const items = samplePlanner(emptyData(), Date.now(), kopi, team).items;
    expect([items.length, items.filter((i) => i.kind === "task").length, items.filter((i) => i.kind === "appointment").length]).toEqual([36, 33, 3]);
    const of = (name: string) => items.filter((i) => i.projectId === team.projects!.find((p) => p.name === name)!.id);
    expect([of("Kopi Kaki website").length, of("Bank pitch deck").length, of("Launch posts for three networks").length]).toEqual([5, 4, 6]);
    expect([...of("Kopi Kaki website"), ...of("Bank pitch deck"), ...of("Launch posts for three networks")].every((i) => !i.done && i.sample === "kopi-kakis")).toBe(true);
    // The appointments still come last.
    expect(items.slice(-3).every((i) => i.kind === "appointment")).toBe(true);
    // The names, dates and prices are the labs' own.
    const words = JSON.stringify(kopi);
    for (const exact of ["outputs/website/index.html", "outputs/deck/kopi-kaki-pitch.pptx", "outputs/social/approval-log.md", "SGD 6.80", "1 February 2027", "15 January 2027", "SGD 50,000", "anthropics/skills", "375 px"]) expect(words, exact).toContain(exact);
  });
  it("has the group chat of Lab 4, and what a lab switches on is on the list, switched off", () => {
    expect(team.teams!.filter((t) => t.memberIds.length).map((t) => [t.name, t.mode, t.leadId, t.memberIds])).toEqual([["Kopi Social Team", "hub", idOf("Sasha"), ["Sasha", "Rafi", "Lin", "Farah", "Ivy", "Pixel"].map(idOf)]]);
    const voice = team.skills.find((s) => s.name === "kopi-brand-voice")!.id, member = (name: string) => team.members.find((m) => m.name === name)!;
    expect([placeOf(member("Mia"), "skillIds", voice), placeOf(member("Pixel"), "skillIds", voice), placeOf(member("Ivy"), "skillIds", voice), placeOf(member("Rafi"), "skillIds", voice)]).toEqual(["off", "off", "on", "gone"]);
    expect(team.connectors.map((c) => placeOf(member("Mia"), "connectorIds", c.id))).toEqual(["off", "off"]);
    // What a lab adds by hand is not there yet.
    expect(team.skills.map((s) => s.name)).toEqual(["kopi-brand-voice", "brand-compliance-audit", "short-video-script", "corporate-quote"]);
  });
  it("opens a group chat that is there already, and no other", () => {
    const six = ["Pixel", "Ivy", "Farah", "Lin", "Rafi", "Sasha"].map(idOf), own = team.teams!.find((t) => t.name === "Kopi Social Team")!.id;
    expect(sameGroupChat(team.teams!, " kopi social team ", six, idOf("Sasha"))).toBe(own);
    expect(sameGroupChat(team.teams!, "Kopi Social Team", ["Sasha", "Rafi", "Lin", "Farah", "Ivy", "Pixel"].map(idOf), "")).toBe(own);
    expect(sameGroupChat(team.teams!, "Kopi Social Team", six, idOf("Rafi"))).toBeNull();
    expect(sameGroupChat(team.teams!, "Kopi Social Team", six.slice(1), idOf("Sasha"))).toBeNull();
    expect(sameGroupChat(team.teams!, "Kopi Social Team", six, "")).toBeNull(); // Pixel was ticked first, so Pixel would lead
    expect(sameGroupChat(team.teams!, "Launch crew", six, idOf("Sasha"))).toBeNull();
    // A department has no members of its own, so it is never taken for a group chat.
    expect(sameGroupChat(team.teams!, "Social media marketing", [], "")).toBeNull();
  });
});

describe("spec section 71: the kopi-kaki folder", () => {
  const plan = sampleFolderOf("kopi-kakis")!;
  it("is data: 20 files, three of them pictures, and only Kopi Kaki Co. has one", () => {
    expect(SAMPLES.map((s) => [s.id, s.folder])).toEqual([["kopi-kakis", "kopi-kaki"], ["drama-mama", undefined]]);
    expect(SAMPLE_FOLDERS.map((f) => [f.sample, f.folder])).toEqual([["kopi-kakis", "kopi-kaki"]]);
    expect(sampleFolderOf("drama-mama")).toBeUndefined();
    expect(sampleFolderOf(undefined)).toBeUndefined();
    expect(sampleFolderRow(plan.folder)).toBe("Sample folder: kopi-kaki");
    expect(plan.files.map((f) => f.path)).toEqual([
      "AGENTS.md", "assets/brand-palette.png", "assets/cold-brew-product-card.png", "assets/kopi-kaki-logo.png", "brand-guide.md", "campaign-brief.md", "competitors.csv", "compliance-rules.md",
      "customer-reviews.csv", "mia/memory.md", "mia/soul.md", "mia/system-prompt.md", "product-catalogue.csv", "scene-template.html", "skills/kopi-pitch-deck/SKILL.md", "social-comments.csv",
      "souls/ivy.soul.md", "souls/pixel.soul.md", "video-qa-checklist.md", "website-brief.md",
    ]);
    expect(plan.files.filter((f) => f.base64 !== undefined).map((f) => f.path)).toEqual(["assets/brand-palette.png", "assets/cold-brew-product-card.png", "assets/kopi-kaki-logo.png"]);
    expect(plan.files.every((f) => safePath(f.path) && (f.text === undefined) !== (f.base64 === undefined) && (f.text ?? f.base64)!.length > 0)).toBe(true);
    // Each picture is a PNG, and the texts hold what the labs ask for.
    for (const f of plan.files.filter((x) => x.base64)) expect(Buffer.from(f.base64!, "base64").subarray(1, 4).toString("latin1")).toBe("PNG");
    const text = (p: string) => plan.files.find((f) => f.path === p)!.text!;
    expect(text("product-catalogue.csv")).toMatch(/Gula Melaka Cold Brew,Specialty,6\.8,/);
    expect(text("skills/kopi-pitch-deck/SKILL.md")).toMatch(/^---\nname: kopi-pitch-deck\n/);
    expect(text("AGENTS.md")).toContain("fictional");
    expect(text("customer-reviews.csv").trim().split("\n")).toHaveLength(61);
  });
  it("says which files to write: those that are not there, whatever their case", () => {
    expect(filesToWrite(plan, [])).toHaveLength(20);
    expect(filesToWrite(plan, ["agents.md", "assets/kopi-kaki-logo.png"]).map((f) => f.path)).not.toContain("AGENTS.md");
    expect(filesToWrite(plan, plan.files.map((f) => f.path))).toEqual([]);
    const bad = { sample: "x", folder: "x", files: ["../a.md", "/a.md", "a\\b.md", ".env", "a/.git/config", "a//b", "", "ok/a.md"].map((p) => ({ path: p, text: "x" })) };
    expect(filesToWrite(bad, []).map((f) => f.path)).toEqual(["ok/a.md"]);
  });
  it("is written once, and a file that is there is never replaced", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-sample-"));
    try {
      const root = writeSampleFolder(home, plan);
      expect(root).toBe(path.join(home, "kopi-kaki"));
      const all = () => (fs.readdirSync(root, { recursive: true }) as string[]).filter((p) => fs.statSync(path.join(root, p)).isFile()).map((p) => p.split(path.sep).join("/")).sort();
      expect(all()).toEqual(plan.files.map((f) => f.path).sort());
      expect(fs.readFileSync(path.join(root, "assets", "kopi-kaki-logo.png")).length).toBe(14636);
      // The learner changes one file, deletes another and saves work of their own.
      fs.writeFileSync(path.join(root, "brand-guide.md"), "mine");
      fs.rmSync(path.join(root, "AGENTS.md"));
      fs.mkdirSync(path.join(root, "outputs", "website"), { recursive: true });
      fs.writeFileSync(path.join(root, "outputs", "website", "index.html"), "<h1>Kopi</h1>");
      writeSampleFolder(home, plan);
      expect(fs.readFileSync(path.join(root, "brand-guide.md"), "utf8")).toBe("mine");
      expect(fs.readFileSync(path.join(root, "AGENTS.md"), "utf8")).toBe(plan.files[0].text);
      expect(fs.readFileSync(path.join(root, "outputs", "website", "index.html"), "utf8")).toBe("<h1>Kopi</h1>");
      expect(all()).toHaveLength(21);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("spec section 71: a command at any point of a chat, and links in an answer", () => {
  const turns = [{ owner: true, text: "Hello" }, { owner: false, text: "Hi, I am Mia." }];
  it("sends a command alone, and any other message with what was said before", async () => {
    const { chatMessage, isChatCommand, sendCheck, assistantInput } = await import("../shared/workforce/assistant");
    expect(chatMessage("  npx skills add acme/repo --skill web-design ", turns)).toBe("npx skills add acme/repo --skill web-design");
    expect(chatMessage("/skill acme/repo", turns)).toBe("/skill acme/repo");
    expect(chatMessage("What next?", turns)).toBe(assistantInput("What next?", turns));
    expect(chatMessage("What next?", turns)).toContain("Hi, I am Mia.");
    expect(isChatCommand("please run npx skills add acme/repo")).toBe(false);
    // No model is called, so the AI data notice is not in the way.
    expect(sendCheck({ text: "npx skills add acme/repo", agent: true, busy: false, consent: false })).toBe("send");
    expect(sendCheck({ text: "/skill", agent: true, busy: false, consent: false })).toBe("send");
    expect(sendCheck({ text: "What next?", agent: true, busy: false, consent: false })).toBe("notice");
    expect(sendCheck({ text: "npx skills add acme/repo", agent: true, busy: true, consent: false })).toBe("nothing");
  });
  it("makes an https address written alone a link, and no other kind of address", async () => {
    const { bareLinked, opensLink } = await import("../shared/workforce/links");
    expect(bareLinked("See https://example.com/preorder.")).toBe("See [https://example.com/preorder](https://example.com/preorder).");
    expect(bareLinked("Open (https://example.com/a) now")).toBe("Open ([https://example.com/a](https://example.com/a)) now");
    expect(bareLinked("[here](https://example.com) and `https://example.com/code`")).toBe("[here](https://example.com) and `https://example.com/code`");
    expect(bareLinked("http://example.com file:///etc/hosts planner://open")).toBe("http://example.com file:///etc/hosts planner://open");
    expect(["https://example.com", "http://example.com", "file:///etc/hosts", "planner://open", "javascript:alert(1)"].map(opensLink)).toEqual([true, false, false, false, false]);
  });
});
