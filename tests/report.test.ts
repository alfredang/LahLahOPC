// Spec section 53: how a report is drawn. Elements only, so nothing a report holds can run.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Report } from "../src/workforce/Markdown";

const draw = (text: string) => renderToStaticMarkup(createElement(Report, { text }));

describe("spec section 53: a report on the page", () => {
  it("draws the word before an address as a link that opens in the browser, and keeps the lines", () => {
    expect(draw("• **Hall booking:** **Today.** Pay it. Email (https://mail.google.com/mail/u/?authuser=office%40example.com#all/18c2)\nNext line"))
      .toBe('<div class="output">• <strong>Hall booking:</strong> <strong>Today.</strong> Pay it. <a href="https://mail.google.com/mail/u/?authuser=office%40example.com#all/18c2" target="_blank" rel="noreferrer">Email</a>\nNext line</div>');
  });
  it("draws no link that is not https, and no markup from the report", () => {
    expect(draw("[Open](planner://todo/1) [x](javascript:alert(1)) <b>hi</b> `a [b](https://example.com)`"))
      .toBe('<div class="output">Open x) &lt;b&gt;hi&lt;/b&gt; <code>a [b](https://example.com)</code></div>');
  });
});
