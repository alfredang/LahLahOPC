import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { WorkforceHost } from "../electron/workforceHost";
import { WorkforceStore, secretName, trimRuns, type Cipher } from "../electron/workforceStore";
import { emptyData } from "../shared/planner";
import { FEATURED, FEATURED_PROVIDERS, MORE_PROVIDERS } from "../shared/workforce/providers";
import {
  TeamFileError, addCard, allowedUrl, capCards, cardText, chartProblem, coordinator, deleteMember, duplicateMember, emptyTeam, managersAbove, memberProblem,
  addMemory, newCard, newConnector, newMember, newSchedule, newWebhook, parseTeam, serializeTeam, setManager, starterTeam,
} from "../shared/workforce/team";
import { companyTeam, ROLE_TEMPLATES } from "../shared/workforce/templates";
import { MODEL_CHOICES, SCHEMA, defaultModel, modelName, newAgentModel, readDefaultModel, type Run, type Team } from "../shared/workforce/types";

const team3 = () => {
  const a = newMember("agent", { name: "A" });
  const b = newMember("agent", { name: "B", managerId: a.id });
  const c = newMember("agent", { name: "C", managerId: b.id });
  return { a, b, c, team: { ...emptyTeam(), members: [a, b, c] } as Team };
};
// A stand-in for Electron safeStorage: reversible, and visibly not the plain text.
const cipher: Cipher = { available: () => true, encrypt: (t) => Buffer.from(`enc:${Buffer.from(t).toString("hex")}`), decrypt: (d) => Buffer.from(d.toString().slice(4), "hex").toString() };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-opc-"));

describe("spec section 10: org chart", () => {
  it("refuses A.manager = B when B's chain already leads to A, and says why", () => {
    const { a, b, c, team } = team3();
    const direct = setManager(team, a.id, b.id);
    expect(direct).toEqual({ ok: false, error: expect.stringContaining("A cannot report to B") });
    const chain = setManager(team, a.id, c.id); // C → B → A
    expect(chain.ok).toBe(false);
    expect(setManager(team, a.id, a.id).ok).toBe(false);
    const fine = setManager(team, c.id, a.id);
    expect(fine.ok && fine.team.members.find((m) => m.id === c.id)!.managerId).toBe(a.id);
    expect(team.members.find((m) => m.id === a.id)!.managerId).toBeNull(); // the refused edit changed nothing
  });
  it("has no limit on layers: a chain of 12 is built one drag at a time, saved and read back", () => {
    let team: Team = { ...emptyTeam(), members: Array.from({ length: 12 }, (_, i) => newMember("agent", { name: `L${i + 1}` })) };
    for (let i = 1; i < 12; i++) {
      const r = setManager(team, team.members[i].id, team.members[i - 1].id);
      if (!r.ok) throw new Error(r.error);
      team = r.team;
    }
    const back = parseTeam(serializeTeam(team));
    expect(managersAbove(back.members, back.members[11].id).size).toBe(11);
    expect(setManager(back, back.members[0].id, back.members[11].id).ok).toBe(false);
  });
  it("deleting a middle manager re-parents its reports to its manager and clears it from cards", () => {
    const { a, b, c, team } = team3();
    const withCard = addCard({ ...team, coordinatorId: b.id }, newCard({ title: "x", assigneeId: b.id, status: "todo" }));
    const next = deleteMember(withCard, b.id);
    expect(next.members.map((m) => m.name)).toEqual(["A", "C"]);
    expect(next.members.find((m) => m.id === c.id)!.managerId).toBe(a.id);
    expect(next.cards[0].assigneeId).toBeNull();
    expect(next.coordinatorId).toBeNull();
    // deleting the top makes its reports the new top
    expect(deleteMember(team, a.id).members.find((m) => m.id === b.id)!.managerId).toBeNull();
  });
});

describe("spec section 10: import and export", () => {
  const good = () => JSON.parse(serializeTeam(starterTeam()));
  it("rejects a manager cycle, a duplicate id and the wrong schema", () => {
    const cycle = good();
    cycle.members[0].managerId = cycle.members[2].id; // You → Nova → Atlas → You
    expect(() => parseTeam(JSON.stringify(cycle))).toThrow(TeamFileError);
    const dup = good();
    dup.members[3].id = dup.members[2].id;
    expect(() => parseTeam(JSON.stringify(dup))).toThrow(/used twice/);
    const dupCard = good();
    dupCard.cards = [newCard({ id: "1" }), newCard({ id: "1" })];
    expect(() => parseTeam(JSON.stringify(dupCard))).toThrow(/used twice/);
    expect(() => parseTeam(JSON.stringify({ ...good(), schema: "lahlah.workforce/2" }))).toThrow(/schema/);
    const orphan = good();
    orphan.members[1].managerId = "00000000-0000-4000-8000-000000000000";
    expect(() => parseTeam(JSON.stringify(orphan))).toThrow(/not in the file/);
    expect(() => parseTeam("not json")).toThrow(TeamFileError);
    expect(() => parseTeam("[]")).toThrow(TeamFileError);
  });
  it("a rejected import changes nothing on disk or in memory", () => {
    const dir = tmp();
    const store = new WorkforceStore(dir, cipher);
    store.load();
    store.setTeam(starterTeam());
    const before = fs.readFileSync(path.join(dir, "workforce.json"), "utf8");
    const bad = good();
    bad.members[0].managerId = bad.members[1].id;
    for (const text of [JSON.stringify(bad), JSON.stringify({ ...good(), schema: "other" }), "{"]) {
      expect(() => store.checkImport(text)).toThrow(TeamFileError);
    }
    expect(fs.readFileSync(path.join(dir, "workforce.json"), "utf8")).toBe(before);
    expect(store.exportText()).toBe(before);
    fs.rmSync(dir, { recursive: true });
  });
  it("keeps an unknown top-level field and an unknown member field through import and export", () => {
    const file = good();
    file.futureTopLevel = { anything: [1, 2, 3] };
    file.members[1].futureMemberField = "kept";
    file.members[1].model.futureModelField = 7;
    file.company.futureCompanyField = true;
    file.cards = [{ ...newCard({ title: "c" }), futureCardField: "x" }];
    const dir = tmp();
    const store = new WorkforceStore(dir, cipher);
    store.load();
    store.setTeam(store.checkImport(JSON.stringify(file)));
    // an edit in the app must not lose them either
    const edited = setManager(store.team, store.team.members[3].id, store.team.members[0].id);
    if (!edited.ok) throw new Error(edited.error);
    store.setTeam(edited.team);
    const reopened = new WorkforceStore(dir, cipher);
    reopened.load();
    const out = JSON.parse(reopened.exportText());
    expect(out.futureTopLevel).toEqual({ anything: [1, 2, 3] });
    expect(out.members[1].futureMemberField).toBe("kept");
    expect(out.members[1].model.futureModelField).toBe(7);
    expect(out.company.futureCompanyField).toBe(true);
    expect(out.cards[0].futureCardField).toBe("x");
    expect(out.schema).toBe(SCHEMA);
    fs.rmSync(dir, { recursive: true });
  });
  it("the file written matches the spec's shape", () => {
    const out = JSON.parse(serializeTeam(starterTeam()));
    expect(Object.keys(out)).toEqual(["schema", "company", "mode", "coordinatorId", "reviewBeforeDone", "members", "connectors", "skills", "cards"]);
    expect(out.members[1]).toMatchObject({ kind: "agent", name: "Atlas", role: "Coordinator", enabled: true, runner: "api", model: { provider: "anthropic", model: "claude-haiku-5-5", effort: "" }, builtinTools: ["planner", "board"] });
    expect(out.members[1].id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(out.members[1].updatedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });
});

describe("spec section 11: business profile, soul, memory, model choices, templates", () => {
  it("writes a team that uses none of them exactly as 4.0 did, and keeps them when they are set", () => {
    const plain = JSON.parse(serializeTeam(parseTeam(serializeTeam(starterTeam()))));
    expect(["about" in plain.company, "vision" in plain.company]).toEqual([false, false]);
    expect(plain.members.some((m: any) => "soul" in m || "memory" in m)).toBe(false);
    // Empty values in a file are dropped too, and unknown fields beside them survive.
    const raw = JSON.parse(serializeTeam(starterTeam()));
    Object.assign(raw.company, { about: "", vision: "  " });
    Object.assign(raw.members[1], { soul: "  ", memory: [], futureField: 7 });
    const tidy = JSON.parse(serializeTeam(parseTeam(JSON.stringify(raw))));
    expect("vision" in tidy.company).toBe(false);
    expect(["about" in tidy.company, "soul" in tidy.members[1], "memory" in tidy.members[1], tidy.members[1].futureField]).toEqual([false, false, false, 7]);

    Object.assign(raw.company, { about: "We sell kites.", vision: "A kite in every school." });
    Object.assign(raw.members[1], { soul: "# Atlas\nCalm.", memory: [{ at: "2026-12-20T03:00:00Z", text: "Short reports", later: true }] });
    const back = JSON.parse(serializeTeam(parseTeam(JSON.stringify(raw))));
    expect([back.company.about, back.company.vision]).toEqual(["We sell kites.", "A kite in every school."]);
    raw.company.vision = "x".repeat(2500);
    expect(parseTeam(JSON.stringify(raw)).company.vision).toHaveLength(2000);
    // Spec section 41: the revenue model is kept and cut in the same way, and left out when blank.
    Object.assign(raw.company, { revenueModel: "r".repeat(2500) });
    expect(parseTeam(JSON.stringify(raw)).company.revenueModel).toHaveLength(2000);
    Object.assign(raw.company, { revenueModel: "  " });
    expect("revenueModel" in parseTeam(JSON.stringify(raw)).company).toBe(false);
    expect([back.members[1].soul, back.members[1].memory]).toEqual(["# Atlas\nCalm.", [{ at: "2026-12-20T03:00:00Z", text: "Short reports", later: true }]]);
  });

  it("keeps at most 100 memory notes, dropping the oldest, each cut to 500 characters", () => {
    let t = starterTeam();
    const id = t.members[1].id;
    for (let i = 1; i <= 101; i++) t = (addMemory(t, id, i === 101 ? "x".repeat(600) : `note ${i}`, "2026-12-24T02:00:00Z") as { team: Team }).team;
    const notes = t.members[1].memory!;
    expect([notes.length, notes[0].text, notes[99].text.length]).toEqual([100, "note 2", 500]);
    expect(addMemory(t, id, " \n ", "2026-12-24T02:00:00Z")).toBeNull();
    expect(addMemory(t, "nobody", "x", "2026-12-24T02:00:00Z")).toBeNull();
  });

  it("offers the model choices of the spec, default first", () => {
    expect(MODEL_CHOICES.anthropic!.map((c) => c.id)).toEqual(["claude-haiku-5-5", "claude-opus-5-6", "claude-sonnet-5-6", "claude-fable-5-2"]);
    expect(MODEL_CHOICES.openai!.map((c) => c.id)).toEqual(["gpt-6.2-sol", "gpt-6.3-astra", "gpt-6.1-terra", "gpt-6-luna"]);
    expect(MODEL_CHOICES.deepseek!.map((c) => c.id)).toEqual(["deepseek-flash", "deepseek-v4-pro"]);
    expect([defaultModel("openai"), defaultModel("deepseek"), defaultModel("kimi")]).toEqual(["gpt-6.2-sol", "deepseek-flash", ""]);
    expect([modelName("deepseek", "deepseek-flash"), modelName("openai", "my-own-id")]).toEqual(["DeepSeek V4.1 Flash (1214)", "my-own-id"]);
  });

  it("has the eight role templates in order, and the company team has you as CEO at the top (spec section 16)", () => {
    expect(ROLE_TEMPLATES.map((t) => t.name)).toEqual(["Atlas", "Oracle", "Nova", "Forge", "Echo", "Muse", "Mercury", "Ledger"]);
    expect(ROLE_TEMPLATES.every((t) => t.soul.startsWith(`# ${t.name}`) && t.systemPrompt.length > 80)).toBe(true);
    const ai = companyTeam(emptyTeam());
    expect([ai.members.length, ai.members.filter((m) => m.kind === "human").length, coordinator(ai)?.name, chartProblem(ai.members)]).toEqual([6, 1, "Atlas", null]);
    expect(parseTeam(serializeTeam(companyTeam(emptyTeam()))).members[0]).toMatchObject({ kind: "human", name: "You", role: "CEO", managerId: null });
  });
});

describe("team rules", () => {
  it("builds the 4.0 starter team the tests use as a fixture", () => {
    const t = starterTeam();
    const [you, atlas, nova, quill] = t.members;
    expect([you.kind, you.name, you.role, you.managerId]).toEqual(["human", "You", "Owner", null]);
    expect([atlas.name, atlas.role, atlas.managerId]).toEqual(["Atlas", "Coordinator", you.id]);
    expect([nova.role, nova.managerId, quill.role, quill.managerId]).toEqual(["Researcher", atlas.id, "Writer", atlas.id]);
    expect(t.coordinatorId).toBe(atlas.id);
    expect(coordinator(t)?.name).toBe("Atlas");
    for (const m of [atlas, nova, quill]) expect(m.systemPrompt.split(/(?<=\.)\s+/)).toHaveLength(2);
    expect(chartProblem(t.members)).toBeNull();
  });
  it("picks a coordinator when none is chosen: the first enabled agent with no manager", () => {
    const { a, b, team } = team3();
    expect(coordinator(team)?.id).toBe(a.id);
    expect(coordinator({ ...team, members: team.members.map((m) => (m.id === a.id ? { ...m, enabled: false } : m)) })?.id).toBe(b.id);
    expect(coordinator({ ...starterTeam(), coordinatorId: null })?.name).toBe("Atlas"); // top of the chart is a human
    expect(coordinator(emptyTeam())).toBeNull();
  });
  it("keeps at most 300 cards, dropping the oldest finished cards first", () => {
    const cards = Array.from({ length: 305 }, (_, i) => newCard({ title: String(i), status: i < 10 ? "done" : "todo", createdAt: `2026-01-01T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z` }));
    const kept = capCards(cards);
    expect(kept).toHaveLength(300);
    expect(kept.filter((c) => c.status === "done").map((c) => c.title)).toEqual(["5", "6", "7", "8", "9"]);
  });
  it("only allows https, or http to this PC", () => {
    expect(allowedUrl("https://hooks.example.com/x")).toBe(true);
    expect(allowedUrl("http://localhost:8080/x")).toBe(true);
    expect(allowedUrl("http://127.0.0.1/x")).toBe(true);
    for (const bad of ["http://example.com", "http://localhost.evil.com", "file:///etc/passwd", "javascript:alert(1)", "https://user:pw@example.com", "nope", ""]) expect(allowedUrl(bad), bad).toBe(false);
  });
  it("checks a member before saving, and duplicates with new ids", () => {
    const m = newMember("agent", { name: "A", schedules: [{ ...newSchedule(), prompt: "p", kind: "cron", cron: "61 * * * *" }], webhooks: [{ ...newWebhook("out"), url: "https://x.example/h" }] });
    expect(memberProblem(m)).toMatch(/cron/);
    expect(memberProblem({ ...m, schedules: [], webhooks: [{ ...newWebhook("out"), url: "http://example.com" }] })).toMatch(/https/);
    expect(memberProblem({ ...m, schedules: [], name: " " })).toMatch(/name/);
    const copy = duplicateMember({ ...m, schedules: [{ ...m.schedules[0], lastRunAt: "2026-01-01T00:00:00Z" }] });
    expect(copy.id).not.toBe(m.id);
    expect(copy.schedules[0].id).not.toBe(m.schedules[0].id);
    expect(copy.schedules[0].lastRunAt).toBeNull();
    expect(copy.webhooks[0].id).not.toBe(m.webhooks[0].id);
  });
  it("writes a card as text for an agent", () => {
    const { a, team } = team3();
    const card = newCard({ id: "abcdef12-0000-4000-8000-000000000000", title: "Write the brief", detail: "Two pages", comments: [{ by: "admin", at: "2026-12-24T01:00:00Z", text: "By Friday" }, { by: a.id, at: "2026-12-24T02:00:00Z", text: "On it" }] });
    expect(cardText(team, card)).toBe("Card abcdef12: Write the brief\nTwo pages\n\nComments:\n- Admin (2026-12-24T01:00:00Z): By Friday\n- A (2026-12-24T02:00:00Z): On it");
  });
});

describe("device-local store", () => {
  it("keeps secrets out of the team file and encrypted on disk, and forgets those of deleted things", () => {
    const dir = tmp();
    const store = new WorkforceStore(dir, cipher);
    store.load();
    const connector = { ...newConnector(), name: "Wiki", url: "https://mcp.example.com/mcp" };
    const hook = { ...newWebhook("in"), name: "In" };
    const base = starterTeam();
    store.setTeam({ ...base, connectors: [connector], members: base.members.map((m, i) => (i === 1 ? { ...m, webhooks: [hook] } : m)) });
    store.setSecret(secretName.provider("openai"), "sk-very-secret-key");
    store.setSecret(secretName.connector(connector.id), "tok-connector");
    store.setSecret(secretName.webhook(hook.id), "hook-secret");
    for (const f of fs.readdirSync(dir)) {
      const text = fs.readFileSync(path.join(dir, f), "utf8");
      for (const secret of ["sk-very-secret-key", "tok-connector", "hook-secret"]) expect(text.includes(secret), `${f} holds ${secret}`).toBe(false);
    }
    expect(store.exportText()).not.toMatch(/secret|tok-connector/);
    const again = new WorkforceStore(dir, cipher);
    again.load();
    expect(again.getSecret(secretName.provider("openai"))).toBe("sk-very-secret-key");
    expect(again.secretNames()).toHaveLength(3);
    again.setTeam(base); // the connector and the webhook are gone
    expect(again.secretNames()).toEqual([secretName.provider("openai")]);
    again.setSecret(secretName.provider("openai"), "");
    expect(again.hasSecret(secretName.provider("openai"))).toBe(false);
    fs.rmSync(dir, { recursive: true });
  });
  it("refuses to store a secret when the OS cannot encrypt it", () => {
    const dir = tmp();
    const store = new WorkforceStore(dir, { ...cipher, available: () => false });
    store.load();
    expect(() => store.setSecret(secretName.provider("openai"), "k")).toThrow(/secure storage/);
    expect(fs.existsSync(path.join(dir, "secrets.json"))).toBe(false);
    fs.rmSync(dir, { recursive: true });
  });
  it("keeps 200 run records as whole trees, newest first, and closes runs left open by a crash", () => {
    const run = (id: string, parentRunId: string | null = null): Run => ({ id, parentRunId, memberId: "m", origin: "task", input: "", output: "", status: "succeeded", error: "", steps: [], startedAt: "2026-12-24T00:00:00Z", endedAt: "2026-12-24T00:00:01Z" });
    const runs: Run[] = [];
    for (let i = 0; i < 180; i++) runs.unshift(run(`child-a-${i}`, `top-${i}`), run(`child-b-${i}`, `top-${i}`), run(`top-${i}`));
    const kept = trimRuns(runs);
    expect(kept.length).toBeLessThanOrEqual(500);
    expect(kept.length).toBe(498);
    expect(kept.every((r) => !r.parentRunId || kept.some((p) => p.id === r.parentRunId))).toBe(true);
    expect(kept.some((r) => r.id === "top-179") && !kept.some((r) => r.id === "top-0")).toBe(true);
    // One that still runs is never dropped, however old.
    const old = trimRuns(runs.map((r) => (r.id === "top-0" ? { ...r, status: "running" as const } : r)));
    expect(old.length).toBeLessThanOrEqual(500);
    expect(old.filter((r) => r.id.endsWith("-0"))).toHaveLength(3);

    const dir = tmp();
    const store = new WorkforceStore(dir, cipher);
    store.load();
    store.addRun({ ...run("open"), status: "running", endedAt: null });
    store.flush();
    const again = new WorkforceStore(dir, cipher);
    again.load();
    expect(again.runs[0]).toMatchObject({ id: "open", status: "failed", error: expect.stringContaining("closed") });
    fs.rmSync(dir, { recursive: true });
  });
  it("recovers from a damaged team file using the previous save", () => {
    const dir = tmp();
    const store = new WorkforceStore(dir, cipher);
    store.load();
    store.setTeam(starterTeam());
    store.setTeam({ ...store.team, mode: "kanban" });
    fs.writeFileSync(path.join(dir, "workforce.json"), "{ damaged");
    const again = new WorkforceStore(dir, cipher);
    expect(again.load()).toMatch(/previous save/);
    expect(again.team.members).toHaveLength(4);
    expect(fs.readFileSync(path.join(dir, "workforce.unreadable.json"), "utf8")).toBe("{ damaged");
    fs.rmSync(dir, { recursive: true });
  });
  it("keeps the default model for new agents on this device, checked, and never in the team file (spec section 12)", async () => {
    expect(newAgentModel(null)).toEqual({ provider: "anthropic", model: "claude-haiku-5-5", effort: "" });
    expect(newAgentModel({ provider: "deepseek", model: "deepseek-v4-pro" })).toEqual({ provider: "deepseek", model: "deepseek-v4-pro", effort: "" });
    expect(readDefaultModel({ provider: "glm", model: " glm-5 ", effort: "high", extra: 1 })).toEqual({ provider: "glm", model: "glm-5" });
    for (const bad of [undefined, null, "openai", [], {}, { provider: "openai" }, { provider: "openai", model: 5 }, { provider: "openai", model: " " }, { provider: "gemini", model: "x" }, { provider: "openai", model: "x".repeat(201) }]) {
      expect(readDefaultModel(bad)).toBeNull();
    }
    expect([FEATURED, FEATURED_PROVIDERS.map((p) => p.keyUrl), MORE_PROVIDERS.map((p) => [p.id, p.keyUrl])]).toEqual([
      ["anthropic", "openai", "deepseek"],
      ["https://platform.claude.com/settings/keys", "https://platform.openai.com/api-keys", "https://platform.deepseek.com/api_keys"],
      [["glm", undefined], ["kimi", undefined], ["openrouter", undefined]],
    ]);

    const dir = tmp();
    const open = () => {
      const store = new WorkforceStore(dir, cipher);
      store.load();
      let planner = emptyData();
      const host = new WorkforceHost({ store, planner: { get: () => planner, set: (d) => void (planner = d) }, fetch, openBrowser: async () => {}, appVersion: "0", deviceName: "test", send: () => {}, warning: null });
      return { store, host };
    };
    const device = () => JSON.parse(fs.readFileSync(path.join(dir, "device.json"), "utf8"));
    let { store, host } = open();
    expect(store.device.defaultModel).toBeNull();
    expect(await host.setDevice({ defaultModel: { provider: "openai", model: "gpt-6.3-astra" } })).toEqual({ ok: true, value: undefined });
    expect(device().defaultModel).toEqual({ provider: "openai", model: "gpt-6.3-astra" });
    for (const bad of [{ provider: "openai", model: "" }, { provider: "nope", model: "x" }, "gpt"]) {
      expect(await host.setDevice({ defaultModel: bad as never })).toEqual({ ok: false, error: "Choose a provider and a model first." });
    }
    expect(store.device.defaultModel).toEqual({ provider: "openai", model: "gpt-6.3-astra" });
    // Another setting saved later keeps it.
    await host.setDevice({ keepInBackground: false });
    expect(device().defaultModel).toEqual({ provider: "openai", model: "gpt-6.3-astra" });

    // The sample company and a template take it; "use for all" goes through the same edit path.
    expect(host.edit({ type: "team.sample", sample: "kopi-kakis" }).ok).toBe(true);
    expect(store.team.members.filter((m) => m.kind === "agent").map((m) => `${m.model.provider}/${m.model.model}`)).toEqual(Array(16).fill("openai/gpt-6.3-astra"));
    await host.setDevice({ defaultModel: { provider: "deepseek", model: "deepseek-flash" } });
    expect(host.edit({ type: "member.template", template: "finance" }).ok).toBe(true);
    expect(store.team.members.at(-1)!.model).toEqual({ provider: "deepseek", model: "deepseek-flash", effort: "" });
    expect(store.team.members.filter((m) => m.model.provider === "deepseek")).toHaveLength(1); // setting a default changes no existing agent
    const human = JSON.stringify(store.team.members.find((m) => m.kind === "human"));
    expect(host.edit({ type: "members.model", model: { provider: "deepseek", model: "deepseek-flash" } }).ok).toBe(true);
    expect(store.team.members.filter((m) => m.kind === "agent").every((m) => m.model.provider === "deepseek" && m.model.model === "deepseek-flash")).toBe(true);
    expect(JSON.stringify(store.team.members.find((m) => m.kind === "human"))).toBe(human);
    expect(fs.readFileSync(path.join(dir, "workforce.json"), "utf8")).not.toContain("defaultModel");
    expect(store.exportText()).not.toContain("defaultModel");
    await host.stop();

    // A restart keeps it; a damaged value falls back to the built-in model; null clears it.
    ({ store, host } = open());
    expect(store.device.defaultModel).toEqual({ provider: "deepseek", model: "deepseek-flash" });
    await host.setDevice({ defaultModel: null });
    expect(device().defaultModel).toBeNull();
    await host.stop();
    fs.writeFileSync(path.join(dir, "device.json"), JSON.stringify({ ...device(), defaultModel: { provider: "gemini", model: "g" } }));
    ({ store, host } = open());
    expect([store.device.defaultModel, store.device.keepInBackground]).toEqual([null, false]);
    expect(host.edit({ type: "member.template", template: "sales" }).ok).toBe(true);
    expect(store.team.members.at(-1)!.model).toEqual({ provider: "anthropic", model: "claude-haiku-5-5", effort: "" });
    await host.stop();
    fs.rmSync(dir, { recursive: true });
  });
});
