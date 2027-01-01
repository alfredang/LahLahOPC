// Spec section 75: the Prompt Library, the CEO's prompt templates with {{blanks}}.
import { describe, expect, it } from "vitest";
import { applyOp, type TeamOp } from "../shared/workforce/ops";
import {
  PROMPTS, STARTERS, addStarters, allBlanks, blanks, blanksLine, blanksTag, bringIn, broughtLine, builtinValues, cardLine, charsLine, countLine,
  duplicatePrompt, fillPrompt, fromJob, groupNames, groupedPrompts, isReady, jobPrompts, missingLine, readPrompts, receiver, receiverName,
  receiverTag, receivers, samplePrompts, savePrompt, startersLine, withPrompts, type Prompt,
} from "../shared/workforce/prompts";
import { emptyTeam, newMember, newSchedule, parseTeam, readTeam, serializeTeam } from "../shared/workforce/team";
import { SAMPLES, sampleCompany } from "../shared/workforce/templates";
import type { Team } from "../shared/workforce/types";

const NOW = "2026-12-31T16:30:00Z", SG = "Asia/Singapore";
const ceo = newMember("human", { name: "You", role: "CEO" });
const atlas = newMember("agent", { name: "Atlas", role: "Coordinator", managerId: ceo.id });
const off = newMember("agent", { name: "Nova", role: "Growth", managerId: ceo.id, enabled: false });
const base = (): Team => ({ ...emptyTeam(), company: { name: "Sunrise Bakes", mission: "" }, members: [ceo, atlas, off] });
const apply = (team: Team, ...ops: TeamOp[]): Team => ops.reduce((t, op) => { const r = applyOp(t, op); if (!r.ok) throw new Error(r.error); return r.team; }, team);
const names = (text: string) => blanks(text).map((b) => b.name);
const one = (id: string, title: string, more: Partial<Prompt> = {}): Prompt => ({ id, title, text: "Do it.", updatedAt: NOW, ...more });
const builtins = builtinValues(base(), atlas.id, new Date(NOW), SG);

describe("spec section 75: blanks", () => {
  it("reads the names, in the order of first appearance, each once", () => {
    expect(names("Write about {{topic}} for {{ audience }}.")).toEqual(["topic", "audience"]);
    expect(names("{{Topic}} and {{topic}} and {{ TOPIC }}")).toEqual(["Topic"]);
    expect(names("{{days ahead}} {{my_goal}} {{week-2}} {{课程}} {{Q4 2027}}")).toEqual(["days ahead", "my_goal", "week-2", "课程", "Q4 2027"]);
    expect(names("{{days   ahead}}")).toEqual(["days ahead"]);
  });

  it("leaves what is not a blank as plain text", () => {
    for (const text of ["{{}}", "{{ }}", "{{a.b}}", "{{a/b}}", "{{|x}}", "{{topic} {topic}}", "{{open", "{{top\nic}}", "{{top\r\nic}}"]) expect(allBlanks(text), text).toEqual([]);
    expect(names(`{{${"a".repeat(41)}}}`)).toEqual([]);
    expect(names(`{{${"a".repeat(40)}}}`)).toEqual(["a".repeat(40)]);
    expect(names("{{{topic}}} {{ {{tone}}")).toEqual(["topic", "tone"]);
    expect(fillPrompt("{{{topic}}} {{ {{tone}}", { topic: "A", tone: "B" }, {}).text).toBe("{A} {{ B");
  });

  it("reads the ready answers: the first one written that is not empty", () => {
    const found = blanks("{{hours|24}} {{tone| warm and clear }} {{topic}} {{topic|AI}} {{a|b|c}} {{empty|}}");
    expect(found.map((b) => [b.name, b.fallback])).toEqual([["hours", "24"], ["tone", "warm and clear"], ["topic", "AI"], ["a", "b|c"], ["empty", ""]]);
  });

  it("never asks for what the app fills in", () => {
    expect(names("Today is {{today}}, {{Weekday}}. {{company}} {{CEO}} {{agent}} {{topic}}")).toEqual(["topic"]);
  });

  it("the app's own answers on 1 January 2027, a Friday, in Singapore", () => {
    expect(builtins).toEqual({ today: "1 January 2027", weekday: "Friday", company: "Sunrise Bakes", ceo: "the CEO", agent: "Atlas" });
    expect(builtinValues(base(), "team:", new Date(NOW), SG).agent).toBe("the Everyone team");
    const bare = builtinValues({ ...base(), company: { name: "  ", mission: "" } }, "", new Date(NOW), SG);
    expect([bare.company, bare.agent]).toEqual(["the company", "the agent"]);
    const named = { ...base(), members: [{ ...ceo, name: "Sam" }, atlas] };
    expect(builtinValues(named, undefined, new Date(NOW), SG).ceo).toBe("Sam");
  });

  it("fills every place of a blank with the same answer", () => {
    const filled = fillPrompt("Today is {{today}}. Write {{words|100}} words about {{topic}} for {{audience|managers}}. {{Topic}} again. Sign as {{agent}}.", { topic: " oat milk ", words: "" }, builtins);
    expect(filled).toEqual({ text: "Today is 1 January 2027. Write 100 words about oat milk for managers. oat milk again. Sign as Atlas.", missing: [] });
    expect(isReady(filled)).toBe(true);
  });

  it("a blank without an answer is missing and stays as it was written", () => {
    const filled = fillPrompt("About {{topic}} for {{audience}} and {{topic}}, {{tone|kind}}.", { audience: "  " }, builtins);
    expect(filled).toEqual({ text: "About {{topic}} for {{audience}} and {{topic}}, kind.", missing: ["topic", "audience"] });
    expect(missingLine(filled.missing)).toBe("Fill in: topic, audience.");
    expect(isReady(filled)).toBe(false);
  });

  it("an answer is put in as it is, and a ready answer for one of the app's own is ignored", () => {
    expect(fillPrompt("{{today|never}} {{a}}", { a: "{{b}} {{today}}", today: "x" }, builtins)).toEqual({ text: "1 January 2027 {{b}} {{today}}", missing: [] });
    expect(fillPrompt("Cost: {{}} and {{a.b}} {{x}}", { x: "1" }, builtins)).toEqual({ text: "Cost: {{}} and {{a.b}} 1", missing: [] });
    expect(isReady(fillPrompt("  ", {}, builtins))).toBe(false);
  });

  it("the editor's line", () => {
    expect(blanksLine("{{topic}} {{today}} {{tone|kind}}")).toBe("Blanks you fill in: topic, tone. Filled in by the app: today.");
    expect(blanksLine("{{today}}")).toBe("Filled in by the app: today.");
    expect(blanksLine("Plain words.")).toBe("No blanks yet.");
    expect(charsLine("abc")).toBe("3 of 8,000 characters");
  });
});

describe("spec section 75: the library in the team file", () => {
  it("a saved template is tidied, and saved again it is still one", () => {
    const saved = savePrompt([], { id: "p1", title: "  Social   post ", text: "  Write about {{topic}}.\n", about: " ", group: "", updatedAt: "" }, NOW);
    if (!saved.ok) throw new Error(saved.error);
    expect(JSON.stringify(saved.prompts[0])).toBe('{"id":"p1","title":"Social post","text":"Write about {{topic}}.","updatedAt":"2026-12-31T16:30:00Z"}');
    const again = savePrompt(saved.prompts, { ...saved.prompts[0], group: "  Content  team " }, NOW);
    expect(again.ok && again.prompts.map((p) => [p.id, p.group])).toEqual([["p1", "Content team"]]);
    expect(savePrompt([], one("x", "  "), NOW)).toEqual({ ok: false, error: "Give the template a title." });
    expect(savePrompt([], one("x", "T", { text: " \n " }), NOW)).toEqual({ ok: false, error: "Write the prompt." });
    const full = Array.from({ length: 300 }, (_, i) => one(`p${i}`, `T${i}`));
    expect(savePrompt(full, one("new", "New"), NOW)).toEqual({ ok: false, error: "The library is full. It holds 300 templates." });
    expect(savePrompt(full, one("p5", "Changed"), NOW).ok).toBe(true);
    expect(duplicatePrompt(full, "p5", "copy", NOW).ok).toBe(false);
    // The limits.
    const long = savePrompt([], one("l", "t".repeat(90), { about: "a".repeat(210), group: "g".repeat(50), text: "x".repeat(8100) }), NOW);
    expect(long.ok && [long.prompts[0].title.length, long.prompts[0].about!.length, long.prompts[0].group!.length, long.prompts[0].text.length]).toEqual([80, 200, 40, 8000]);
  });

  it("a file is read without entries that have no id or an id that came earlier, and unknown fields are kept", () => {
    const file = JSON.parse(serializeTeam(base()));
    expect(serializeTeam(base())).not.toContain("prompt");
    expect(serializeTeam(readTeam({ ...file, prompts: [] }))).toBe(serializeTeam(base()));
    const team = readTeam({ ...file, prompts: [
      { id: "p1", title: " One ", text: "First", updatedAt: NOW, pinned: true }, { title: "No id", text: "x" }, { id: "p1", title: "Twice", text: "y" },
      { id: "p2", title: "Two", text: "Second", updatedAt: NOW, to: "gone" }, "x",
    ] });
    expect(team.prompts!.map((p) => [p.id, p.title])).toEqual([["p1", "One"], ["p2", "Two"]]);
    const written = JSON.parse(serializeTeam(team));
    expect(written.prompts[0]).toEqual({ id: "p1", title: "One", text: "First", updatedAt: NOW, pinned: true });
    // A `to` that names someone who is gone stays in the file.
    expect(written.prompts[1].to).toBe("gone");
    expect(written.promptStarters).toBeUndefined();
    expect(serializeTeam(parseTeam(serializeTeam(team)))).toBe(serializeTeam(team));
    expect(readPrompts("no list")).toEqual([]);
    expect(readTeam({ ...file, promptStarters: true }).promptStarters).toBe(true);
    expect(readTeam({ ...file, promptStarters: "yes" }).promptStarters).toBeUndefined();
  });

  it("the starters come once; a deleted one comes back only when asked for", () => {
    expect(base().promptStarters).toBeUndefined();
    const first = apply(base(), { type: "prompt.starters" });
    expect(first.prompts).toHaveLength(15);
    expect(JSON.parse(serializeTeam(first)).promptStarters).toBe(true);
    const less = apply(first, { type: "prompt.delete", id: "starter-social-post" }, { type: "prompt.delete", id: "starter-weekly-report" });
    expect(less.prompts).toHaveLength(13);
    expect(apply(less, { type: "prompt.starters" }).prompts).toHaveLength(13);
    const again = addStarters(less, true, NOW);
    expect([again.added, again.team.prompts!.length, startersLine(again.added)]).toEqual([2, 15, "Added 2 starter templates."]);
    const once = addStarters(again.team, true, NOW);
    expect([once.added, startersLine(once.added)]).toEqual([0, "All the starter templates are in the library."]);
    expect(startersLine(1)).toBe("Added 1 starter template.");
    expect(apply(less, { type: "prompt.starters", again: true }).prompts).toHaveLength(15);
    // Deleting every template leaves no list in the file, and the starters stay away.
    const none = apply(first, ...first.prompts!.map((p): TeamOp => ({ type: "prompt.delete", id: p.id })));
    expect(JSON.parse(serializeTeam(none)).prompts).toBeUndefined();
    expect(apply(none, { type: "prompt.starters" }).prompts).toBeUndefined();
  });

  it("the fifteen starters, in their groups", () => {
    expect(STARTERS.map((s) => s.id)).toEqual([
      "starter-daily-alerts", "starter-follow-up", "starter-meeting-prep", "starter-daily-opportunities", "starter-competitor-check",
      "starter-trending-ai-projects", "starter-research-brief", "starter-short-video", "starter-social-post", "starter-blog-article",
      "starter-course-outline", "starter-reply-customer-email", "starter-corporate-proposal", "starter-weekly-report", "starter-ontology-pages",
    ]);
    const grouped = groupedPrompts(addStarters(base(), false, NOW).team.prompts!);
    expect(grouped.map((g) => [g.group, g.prompts.length])).toEqual([["Company", 1], ["Content", 3], ["Courses", 1], ["Daily", 3], ["Growth", 2], ["Reports", 1], ["Research", 2], ["Sales", 2]]);
    const alerts = STARTERS.find((s) => s.title === "Daily Alerts From Email and Calendar")!;
    expect(blanks(alerts.text).map((b) => [b.name, b.fallback])).toEqual([["hours", "24"], ["days ahead", "2"]]);
    // Every starter can be kept as it is: a title, a text, a line and a group within the limits.
    for (const s of STARTERS) {
      const saved = savePrompt([], { ...s, updatedAt: NOW }, NOW);
      expect(saved.ok && { ...saved.prompts[0] }, s.id).toEqual({ ...s, updatedAt: NOW });
    }
  });

  it("Duplicate makes a copy directly after the template", () => {
    const list = [one("a", "Social post"), one("b", "Other")];
    const copied = duplicatePrompt(list, "a", "c", NOW);
    expect(copied.ok && copied.prompts.map((p) => [p.id, p.title])).toEqual([["a", "Social post"], ["c", "Social post copy"], ["b", "Other"]]);
    const long = duplicatePrompt([one("a", "t".repeat(80))], "a", "c", NOW);
    expect(long.ok && long.prompts[1].title).toBe(`${"t".repeat(75)} copy`);
    const team = apply(withPrompts(base(), list), { type: "prompt.duplicate", id: "a", newId: "c" });
    expect(team.prompts!.map((p) => p.id)).toEqual(["a", "c", "b"]);
    expect(applyOp(team, { type: "prompt.duplicate", id: "a", newId: "c" }).ok).toBe(false);
  });

  it("the ops save, change and delete", () => {
    const team = apply(base(), { type: "prompt.save", prompt: { id: "p1", title: " Post ", text: " Write. ", group: "Content", to: atlas.id } });
    expect(team.prompts).toEqual([{ id: "p1", title: "Post", text: "Write.", group: "Content", to: atlas.id, updatedAt: team.prompts![0].updatedAt }]);
    const kept = apply(withPrompts(team, [{ ...team.prompts![0], pinned: true }]), { type: "prompt.save", prompt: { id: "p1", title: "Post 2", text: "Write.", group: "", to: "" } });
    expect(kept.prompts![0]).toMatchObject({ id: "p1", title: "Post 2", pinned: true });
    expect(kept.prompts![0].group).toBeUndefined();
    expect(kept.prompts![0].to).toBeUndefined();
    expect(applyOp(team, { type: "prompt.save", prompt: { id: "p2", title: "", text: "x" } })).toMatchObject({ ok: false, error: "Give the template a title." });
    expect(apply(team, { type: "prompt.delete", id: "p1" }).prompts).toBeUndefined();
  });
});

describe("spec section 75: the page", () => {
  const list = [one("1", "Zebra", { group: "sales" }), one("2", "apple"), one("3", "Mango", { group: "Content", text: "about oat milk" }), one("4", "Banana", { group: "Sales" }), one("5", "Cherry")];
  const shown = (search = "") => groupedPrompts(list, search).map((g) => [g.group, g.prompts.map((p) => p.title)]);

  it("groups by name and sorts by title, without regard to capitals", () => {
    expect(shown()).toEqual([["Content", ["Mango"]], ["sales", ["Banana", "Zebra"]], ["No Group", ["apple", "Cherry"]]]);
    expect(groupNames(list)).toEqual(["Content", "sales"]);
  });

  it("a search must find each of its words", () => {
    expect(shown(" MILK oat ")).toEqual([["Content", ["Mango"]]]);
    expect(shown("sales z")).toEqual([["sales", ["Zebra"]]]);
    expect(shown("nothing")).toEqual([]);
  });

  it("says the counts and the tags", () => {
    expect([countLine(0), countLine(1), countLine(15)]).toEqual(["0 templates", "1 template", "15 templates"]);
    expect([blanksTag(0), blanksTag(1), blanksTag(3)]).toEqual(["No blanks", "1 blank", "3 blanks"]);
    expect(cardLine(one("x", "T", { about: "What it is for." }))).toBe("What it is for.");
    expect(cardLine(one("x", "T", { text: "First line.\n\nSecond." }))).toBe("First line. Second.");
    expect(PROMPTS.empty).toBe("No templates yet. Add one, or add the starter templates.");
  });

  it("who a template goes to", () => {
    const team = base();
    expect(receiver(team, atlas.id)).toMatchObject({ kind: "agent", member: { name: "Atlas" } });
    expect(receiver(team, "team:")).toMatchObject({ kind: "team", crew: { name: "Everyone" } });
    for (const to of ["", undefined, "gone", "team:gone", ceo.id, off.id]) expect(receiver(team, to), String(to)).toBeNull();
    expect([receiverName(team, "team:"), receiverTag(team, "team:"), receiverTag(team, atlas.id), receiverTag(team, "gone")]).toEqual(["the Everyone team", "Everyone team", "Atlas", null]);
    const choice = receivers(team);
    expect([choice.teams[0].name, choice.agents.map((m) => m.name)]).toEqual(["Everyone", ["Atlas"]]);
  });
});

describe("spec section 75: Bring In From Scheduled Jobs", () => {
  const job = { id: "morning-brief", name: "Morning Brief", instructions: "  Read the inbox.\nList what is urgent. ", memberId: atlas.id };

  it("a scheduled job that an agent does gives one template", () => {
    expect(fromJob(job, NOW)).toEqual({ cut: false, prompt: {
      id: "job-morning-brief", title: "Morning Brief", text: "Read the inbox.\nList what is urgent.", about: "From the scheduled job Morning Brief.", group: "Scheduled Jobs", to: atlas.id, updatedAt: NOW,
    } });
    expect(fromJob({ ...job, instructions: "  " }, NOW)).toBeNull();
    expect(fromJob({ ...job, memberId: null }, NOW)).toBeNull();
    const long = fromJob({ ...job, instructions: "x".repeat(8001) }, NOW)!;
    expect([long.cut, long.prompt.text.length]).toEqual([true, 8000]);
  });

  it("a template that is there already is left as it is", () => {
    const first = bringIn([], [fromJob(job, NOW)!]);
    expect([first.added, first.already, broughtLine(first.added, first.already, first.cut)]).toEqual([1, 0, "Added 1 template to the group Scheduled Jobs."]);
    const mine = first.prompts.map((p) => ({ ...p, text: "Mine now." }));
    const second = bringIn(mine, [fromJob(job, NOW)!, fromJob({ ...job, id: "evening", name: "Evening" }, NOW)!]);
    expect([second.added, second.already, second.prompts[0].text, second.prompts.map((p) => p.id)]).toEqual([1, 1, "Mine now.", ["job-morning-brief", "job-evening"]]);
    const third = bringIn(second.prompts, [fromJob(job, NOW)!]);
    expect(broughtLine(third.added, third.already, third.cut)).toBe("Nothing new. Every scheduled job with instructions is in the library already.");
    expect(broughtLine(0, 0, 0)).toBe("No scheduled job has an agent and instructions.");
    expect(broughtLine(3, 0, 1)).toBe("Added 3 templates to the group Scheduled Jobs. 1 was cut to 8,000 characters.");
    expect(broughtLine(3, 0, 2)).toBe("Added 3 templates to the group Scheduled Jobs. 2 were cut to 8,000 characters.");
  });

  it("reads this team's own scheduled jobs, and changes none", () => {
    const busy = { ...atlas, schedules: [{ ...newSchedule(), id: "morning-brief", name: "Morning Brief", prompt: job.instructions }, { ...newSchedule(), id: "empty", name: "Empty", prompt: " " }] };
    const person = { ...ceo, schedules: [{ ...newSchedule(), id: "mine", name: "Mine", prompt: "Do it." }] };
    const team = { ...base(), members: [person, busy] };
    expect(jobPrompts(team, NOW).map((j) => j.prompt.id)).toEqual(["job-morning-brief"]);
    const after = apply(team, { type: "prompt.bringIn" });
    expect(after.prompts!.map((p) => [p.id, p.to])).toEqual([["job-morning-brief", atlas.id]]);
    expect(after.members).toEqual(team.members);
    expect(apply(after, { type: "prompt.bringIn" }).prompts).toHaveLength(1);
  });
});

describe("spec section 75: the sample companies", () => {
  it("a name becomes a member's id, else a department's team", () => {
    const members = [{ id: "m-you", name: "You" }, { id: "m-mia", name: "Mia" }, { id: "m-sasha", name: "Sasha", department: "Marketing" }];
    let n = 0;
    const loaded = samplePrompts([
      { title: "Post", text: "Write.", to: "Sasha" }, { title: "Plan", text: "Plan.", to: "Marketing" }, { title: "Other", text: "Other.", to: "Nobody" },
    ], members, () => `id-${++n}`, NOW);
    expect(loaded.map((p) => [p.id, p.title, p.to, p.updatedAt])).toEqual([["id-1", "Post", "m-sasha", NOW], ["id-2", "Plan", "team:dept:marketing", NOW], ["id-3", "Other", undefined, NOW]]);
  });

  it("each sample loads with its six templates, every one with someone who is there, and no starters", () => {
    for (const sample of SAMPLES) {
      const old = withPrompts(base(), [one("old", "Old")]);
      const team = sampleCompany(old, sample, NOW);
      expect(team.promptStarters, sample.id).toBe(true);
      expect(team.prompts!.map((p) => p.title), sample.id).toEqual(sample.prompts!.map((p) => p.title));
      expect(team.prompts, sample.id).toHaveLength(6);
      for (const [i, p] of team.prompts!.entries()) {
        expect(p.id).toMatch(/^[0-9a-f-]{36}$/);
        if (sample.prompts![i].to) expect(receiver(team, p.to), `${sample.id}: ${p.title}`).not.toBeNull();
        else expect(p.to).toBeUndefined();
        expect(p.text).toBe(sample.prompts![i].text);
      }
      expect(apply(team, { type: "prompt.starters" }).prompts).toHaveLength(6);
      expect(parseTeam(serializeTeam(team)).prompts).toEqual(team.prompts);
    }
    const kopi = sampleCompany(base(), SAMPLES.find((s) => s.id === "kopi-kakis")!, NOW);
    expect(kopi.prompts!.find((p) => p.title === "Fifteen-Second Drink Video")!.to).toBe("team:dept:video production");
  });
});
