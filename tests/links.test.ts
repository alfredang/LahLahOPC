// Spec section 53: a report in points, and a link that opens the email.
import { describe, expect, it } from "vitest";
import { linked, opensLink, SHAPE_RULE, withoutLastLink } from "../shared/workforce/links";
import { plainLine, readReport, reportRules } from "../shared/workforce/telling";
import { updateEntries } from "../shared/workforce/update";
import type { Run } from "../shared/workforce/types";

const mail = "https://mail.google.com/mail/u/?authuser=office%40example.com#all/18c2f0a1b2c3d4e5";
const point = `• **Hall booking:** **Today.** Finance pays the deposit. Email (${mail})`;

describe("spec section 53: links in a report", () => {
  it("makes the word before an address in brackets the link", () => {
    expect(linked(point)).toBe(`• **Hall booking:** **Today.** Finance pays the deposit. [Email](${mail})`);
    expect(linked("已确认。更正邮件（https://example.com/a）；下一步")).toBe("已确认。[更正邮件](https://example.com/a)；下一步");
    expect(linked("**Email** (https://example.com/5)")).toBe("[**Email**](https://example.com/5)");
  });
  it("shows any other address as the name of its site", () => {
    expect(linked("See https://www.example.com/a_(b).")).toBe("See [example.com](https://www.example.com/a_%28b%29).");
    expect(linked("(https://example.com/x), then")).toBe("([example.com](https://example.com/x)), then");
    expect(linked('Read "https://example.com/q?a=1&b=2", please')).toBe('Read "[example.com](https://example.com/q?a=1&b=2)", please');
  });
  it("leaves the rest as it is", () => {
    for (const same of ["[Email](https://example.com/1)", "<https://example.com/2>", "`curl https://example.com/3`", "ftp://example.com/4", "http://example.com/6", "Email (http://example.com/7)", "Email (later)"]) expect(linked(same)).toBe(same);
  });
  it("opens https links only", () => {
    expect(["https://example.com", "HTTPS://example.com"].every(opensLink)).toBe(true);
    expect(["http://example.com", "planner://todo/1", "file:///etc/hosts", "javascript:alert(1)", "mailto:a@example.com", "not a link"].some(opensLink)).toBe(false);
  });
  it("leaves the link at the end out of a title, a CEO line and the lines under a title", () => {
    expect(plainLine(point)).toBe("Hall booking: Today. Finance pays the deposit.");
    expect(withoutLastLink("Email (later)")).toBe("Email (later)");
    expect(readReport("CEO: risk: The deposit is due today; ask Finance to pay. Email (https://example.com/1)\n\nThe report.").points?.map((p) => p.text)).toEqual(["The deposit is due today; ask Finance to pay."]);
    const run: Run = { id: "r1", parentRunId: null, memberId: "nova", origin: "task", input: "Chase the deposit", output: "Send it today. Email (https://example.com/1)\nThen call https://www.example.com/x.", status: "succeeded", error: "", steps: [], startedAt: "2026-12-28T01:00:00.000Z", endedAt: "2026-12-28T01:01:00.000Z" };
    expect(updateEntries([run])[0].preview).toBe("Send it today.\nThen call example.com.");
  });
  it("tells a job whose reports show in CEO Update the shape and the link", () => {
    expect(SHAPE_RULE).toContain("authuser=");
    expect(reportRules({}, [])).toMatch(/takes them off the report\.\n\nWrite the full report so that the CEO can act from it/);
    expect(reportRules({ tells: "phone" }, [])).not.toContain("authuser=");
  });
});
