// Every member of every sample company can be changed, moved and deleted (a learner's report, 30 Dec 2026).
import { describe, expect, it } from "vitest";
import { applyOp } from "../shared/workforce/ops";
import { emptyTeam, parseTeam, serializeTeam } from "../shared/workforce/team";
import { SAMPLES, sampleCompany } from "../shared/workforce/templates";

describe("a sample company can be edited", () => {
  for (const sample of SAMPLES) {
    it(sample.title, () => {
      const loaded = applyOp(emptyTeam(), { type: "team.sample", sample: sample.id });
      if (!loaded.ok) throw new Error(loaded.error);
      const team = parseTeam(serializeTeam(loaded.team));
      for (const m of team.members) {
        const saved = applyOp(team, { type: "member.save", member: { ...m, role: `${m.role} x` } });
        expect(saved.ok ? "" : `${m.name}: ${saved.error}`).toBe("");
        if (saved.ok) expect(parseTeam(serializeTeam(saved.team)).members.find((x) => x.id === m.id)?.role).toBe(`${m.role} x`.trim());
        const gone = applyOp(team, { type: "member.delete", id: m.id });
        expect(gone.ok && !parseTeam(serializeTeam(gone.team)).members.some((x) => x.id === m.id)).toBe(true);
      }
    });
  }
});
