// Spec section 64: signing in to a subscription from the app, and MiniMax.
import { describe, expect, it } from "vitest";
import { pastedCode, readSignIn, signInArgs } from "../shared/workforce/subscriptions";
import { aiOption, connectDefault } from "../shared/workforce/aiChoice";
import { noSubscriptions } from "../shared/workforce/subscriptions";

const esc = "\u001b";

describe("spec section 64: signing in from the app", () => {
  it("starts the program's own sign-in", () => {
    expect(signInArgs("claude-code")).toEqual(["auth", "login"]);
    expect(signInArgs("codex")).toEqual(["login", "--device-auth"]);
  });

  it("reads Codex's link and one-time code through its colours", () => {
    const out = `1. Open this link\n   ${esc}[94mhttps://auth.openai.com/codex/device${esc}[0m\n\n2. Enter this one-time code ${esc}[90m(expires in 15 minutes)${esc}[0m\n   ${esc}[94mX8OU-OVZAQ${esc}[0m\n`;
    expect(readSignIn("codex", out)).toEqual({ url: "https://auth.openai.com/codex/device", code: "X8OU-OVZAQ" });
    expect(readSignIn("codex", out.slice(0, 40))).toEqual({ url: "", code: "" });
  });

  it("reads Claude Code's link, and takes no other site's", () => {
    expect(readSignIn("claude-code", "If the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?code=true&x=1\nPaste code here if prompted > "))
      .toEqual({ url: "https://claude.ai/oauth/authorize?code=true&x=1", code: "" });
    for (const bad of ["https://evil.example/claude.ai", "https://claude.ai.evil.example/x", "http://claude.ai/x", "https://a@claude.ai/x"])
      expect(readSignIn("claude-code", `visit: ${bad}\n`).url).toBe("");
  });

  it("takes a pasted code only when it is one", () => {
    expect(pastedCode(" abc#def ")).toBe("abc#def");
    for (const bad of ["", "a b", "x".repeat(2001), 7]) expect(pastedCode(bad)).toBeNull();
  });

  it("connects a MiniMax key with MiniMax M4", () => {
    const setup = { secrets: ["provider:minimax"], subscriptions: noSubscriptions() };
    expect(connectDefault(aiOption("minimax"), setup)).toEqual({ defaultRunner: "api", defaultModel: { provider: "minimax", model: "MiniMax-M4" } });
  });
});
