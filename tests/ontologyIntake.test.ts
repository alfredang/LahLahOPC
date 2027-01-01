// Spec section 26: the intake address of the Company Ontology.
import { describe, expect, it } from "vitest";
import { INTAKE_REPLACES, intakeDetail, intakeIn, intakeInto, intakeMessage, intakePreview, intakeSaved, intakeSender, placeIntake, readIntake } from "../shared/workforce/ontologyIntake";
import { emptyTeam, parseTeam, serializeTeam } from "../shared/workforce/team";
import type { OntologyPage } from "../shared/workforce/types";

const SENT = "lahlahopc://ontology/add?title=Meeting%20Minutes%202027%2001&text=%23%20Test%0AHello&from=LahLah%20Transcript";
const customers: OntologyPage = { id: "p1", title: "Customers", text: "Cafes.", updatedAt: "2026-12-01T00:00:00Z" };
const NOW = "2027-01-01T04:00:00Z";

describe("spec section 26: the intake address", () => {
  it("test vector: reads the address, and ignores every other scheme, host and path", () => {
    expect(readIntake(SENT)).toEqual({ title: "Meeting Minutes 2027 01", text: "# Test\nHello", from: "LahLah Transcript" });
    expect(readIntake("LAHLAHOPC://Ontology/add?title=A&text=B")).toEqual({ title: "A", text: "B", from: "" });
    for (const other of ["planner://ontology/add?title=A&text=B", "lahlahopc://ontology/delete?title=A", "lahlahopc://ontology/add/more?title=A&text=B",
      "lahlahopc://memory/add?title=A&text=B", "lahlahopc://ontology?title=A&text=B", "https://ontology/add?title=A&text=B", "lahlahopc:ontology/add?title=A&text=B", "", 7, null]) {
      expect(readIntake(other)).toBeNull();
    }
  });

  it("test vector: cuts to the limits of a page and cleans the title and the text", () => {
    const long = readIntake(`lahlahopc://ontology/add?title=${"t".repeat(90)}&text=${"x".repeat(20_050)}&from=${"f".repeat(70)}`)!;
    expect([long.title.length, long.text.length, long.from.length]).toEqual([80, 20_000, 60]);
    expect(readIntake("lahlahopc://ontology/add?title=%20%20Board%0A%20%20meeting%20&text=%0D%0A%0D%0AOne%0D%0ATwo%0A%0A&title=Second&from=%20A%20%20B%20"))
      .toEqual({ title: "Board meeting", text: "One\nTwo", from: "A B" });
    expect(readIntake("lahlahopc://ontology/add?title=A%2BB%20%26%20C&text=1%2B1%3D2%20%26%20ok")).toEqual({ title: "A+B & C", text: "1+1=2 & ok", from: "" });
    // A key is read by nobody here: this app has no token, so nothing is verified and the CEO is always asked.
    expect(readIntake(`${SENT}&key=AwoRGB8mLTQ7QklQV15lbHN6gYiPlp2kq7K5wMfO1dw`)).toEqual(readIntake(SENT));
    expect(readIntake("lahlahopc://ontology/add?title=%E0%A4%A&text=B")).toEqual({ title: "", text: "B", from: "" });
  });

  it("test vector: a new title is a new page at the end, the same title replaces the text", () => {
    const first = placeIntake(readIntake(SENT)!, [customers], "p2", NOW);
    expect(first.outcome).toEqual({ kind: "added", title: "Meeting Minutes 2027 01" });
    expect(intakeMessage(first.outcome)).toBe("Added to Company Ontology: Meeting Minutes 2027 01");
    expect(first.pages).toEqual([customers, { id: "p2", title: "Meeting Minutes 2027 01", text: "# Test\nHello", updatedAt: NOW }]);
    const second = placeIntake({ title: "meeting minutes 2027 01", text: "Second", from: "" }, first.pages, "p3", "2027-01-01T04:01:00Z");
    expect(intakeMessage(second.outcome)).toBe("Updated in Company Ontology: Meeting Minutes 2027 01");
    expect(second.pages).toEqual([customers, { id: "p2", title: "Meeting Minutes 2027 01", text: "Second", updatedAt: "2027-01-01T04:01:00Z" }]);
    // The page keeps its own title and the fields of a newer app.
    const kept = placeIntake({ title: "CUSTOMERS", text: "Offices.", from: "" }, [{ ...customers, later: "x" } as OntologyPage], "p9", NOW).pages[0];
    expect(kept).toEqual({ ...customers, later: "x", text: "Offices.", updatedAt: NOW });
  });

  it("test vector: at 40 pages nothing new is saved, and a request without a title or a text saves nothing", () => {
    const full = Array.from({ length: 40 }, (_, i): OntologyPage => ({ id: `p${i + 1}`, title: `Page ${i + 1}`, text: "t", updatedAt: NOW }));
    const blocked = placeIntake({ title: "One more", text: "t", from: "" }, full, "x", NOW);
    expect([blocked.pages, intakeSaved(blocked.outcome)]).toEqual([full, false]);
    expect(intakeMessage(blocked.outcome)).toBe("Nothing was added. The ontology has 40 pages, the most there can be. Delete a page first.");
    expect(placeIntake({ title: "page 7", text: "new", from: "" }, full, "x", NOW).outcome).toEqual({ kind: "updated", title: "Page 7" });
    expect(intakeMessage(placeIntake({ title: "", text: "t", from: "" }, [], "x").outcome)).toBe("Nothing was added. The page has no title.");
    expect(intakeMessage(placeIntake({ title: "T", text: "", from: "" }, [], "x").outcome)).toBe("Nothing was added. The page has no text.");
  });

  it("puts the page into the team file with the four fields, and leaves the team alone on a failure", () => {
    const team = emptyTeam();
    const added = intakeInto(team, readIntake(SENT)!, "p2", NOW);
    expect(parseTeam(serializeTeam(added.team)).ontology).toEqual([{ id: "p2", title: "Meeting Minutes 2027 01", text: "# Test\nHello", updatedAt: NOW }]);
    expect(intakeInto(team, { title: "", text: "x", from: "" }, "p3").team).toBe(team);
  });

  it("names the sender as not verified and shows the first 2 000 characters", () => {
    const request = readIntake(SENT)!;
    expect(intakeSender(request)).toBe("From LahLah Transcript (not verified)");
    expect(intakeSender({ ...request, from: "" })).toBe("Sender not verified");
    expect(intakePreview({ ...request, text: "x".repeat(2_001) })).toBe(`${"x".repeat(2_000)}…`);
    expect(intakeDetail(request, [customers])).toBe("Meeting Minutes 2027 01\nFrom LahLah Transcript (not verified)\n\n# Test\nHello");
    expect(intakeDetail({ ...request, title: "customers" }, [customers])).toBe(`customers\nFrom LahLah Transcript (not verified)\n${INTAKE_REPLACES}\n\n# Test\nHello`);
  });

  it("finds the address among the words the app was started with", () => {
    expect(intakeIn(["C:\\Program Files\\LahLah OPC\\LahLah OPC.exe", "--flag", SENT])).toBe(SENT);
    expect(intakeIn(["app", "--lahlahopc"])).toBeUndefined();
  });
});
