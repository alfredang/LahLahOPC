// An agent's own account for a connector (spec section 54). The CEO gives an agent a mailbox of its own: the name
// of the account is in the team file, and its sign-in or key stays on this device, for this agent and this
// connector only. An agent with an account of its own never uses the company's in its place.
import { isAccount } from "./accounts";
import { galleryItem, type GalleryItem } from "./gallery";
import { isProgram } from "./program";
import { cut, type Connector, type Member } from "./types";

export const ACCOUNT_NAME_MAX = 120;
export type AccountNames = Record<string, string>;

/** True for a connector an agent can have an account of its own for: every one but those of an AI account. */
export const takesAccount = (connector: Pick<Connector, "url">) => !isAccount(connector.url);

/**
 * An agent's accounts as they are kept: by connector id, the name trimmed and cut, only for connectors on the
 * agent's allow list, switched on or not (spec section 56), that take one. A person has none. `undefined` when nothing is left, so the field is left out of the file.
 */
export function cleanAccounts(raw: unknown, member: Pick<Member, "kind" | "connectorIds" | "switchedOff">, connectors: Pick<Connector, "id" | "url">[]): AccountNames | undefined {
  if (member.kind !== "agent" || !raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: AccountNames = {}, has = [...member.connectorIds, ...(member.switchedOff?.connectorIds ?? [])];
  for (const [id, name] of Object.entries(raw as Record<string, unknown>)) {
    const connector = connectors.find((c) => c.id === id);
    if (typeof name !== "string" || !name.trim() || !has.includes(id) || !connector || !takesAccount(connector)) continue;
    out[id] = cut(name.trim(), ACCOUNT_NAME_MAX);
  }
  return Object.keys(out).length ? out : undefined;
}

/** The name of the agent's own account for a connector, or null when it works with the company's. */
export const accountOf = (member: Pick<Member, "kind" | "accounts" | "connectorIds">, connectorId: string): string | null =>
  member.kind === "agent" && member.connectorIds.includes(connectorId) ? member.accounts?.[connectorId]?.trim() || null : null;

/** What one connection in a task is kept under: an account of its own has a connection of its own. */
export const connectionKey = (connectorId: string, memberId?: string) => (memberId ? `${connectorId}:${memberId}` : connectorId);

/** How the owner's question names the connector: `Gmail (sales@kopi.example)`. */
export const askLabel = (connector: string, account: string | null) => (account ? `${connector} (${account})` : connector);

export const ACCOUNTS_INTRO = "These accounts are your own. Work from them as yourself: send from this address, and never from a colleague's.";
/** The part of the system prompt about the agent's own accounts. Empty when it has none on a connector that is on. */
export function accountsText(member: Pick<Member, "kind" | "accounts" | "connectorIds">, connectors: Pick<Connector, "id" | "name" | "enabled">[]): string {
  const lines = connectors.flatMap((c) => {
    const account = c.enabled ? accountOf(member, c.id) : null;
    return account ? [`- ${c.name}: ${account}`] : [];
  });
  return lines.length ? ["## Your accounts", ACCOUNTS_INTRO, ...lines].join("\n") : "";
}

export const NEEDS_SIGN_IN = (connector: string, account: string, agent: string) => `Sign in as ${account} for ${agent}: open the agent, then Tools ▸ ${connector}.`;

/** What the member editor offers for an account of its own. */
export type AccountWay = "google" | "browser" | "token" | "program-sign-in" | "program" | "none";
export function accountWay(connector: Pick<Connector, "url">): AccountWay {
  if (!takesAccount(connector)) return "none";
  const item = galleryItem(connector.url);
  if (isProgram(connector.url)) return item?.signIn ? "program-sign-in" : "program";
  if (item?.connect === "google") return "google";
  // An address the owner typed may take a sign-in or a key: both are offered, as on the Connectors page.
  return !item || item.connect === "browser" ? "browser" : "token";
}

/** The names a secret of an agent's own account goes by. The member's id follows the connector's. */
export const ownSecret = {
  key: (connectorId: string, memberId: string) => `connector:${connectorId}:${memberId}`,
  signIn: (connectorId: string, memberId: string) => `signin:${connectorId}:${memberId}`,
  env: (connectorId: string, memberId: string) => `env:${connectorId}:${memberId}`,
};
/** The state beside an account of its own, from the names of the secrets that are set. */
export function accountState(secrets: string[], connectorId: string, memberId: string): "Signed in" | "Key set" | "Settings saved" | null {
  if (secrets.includes(ownSecret.signIn(connectorId, memberId))) return "Signed in";
  if (secrets.includes(ownSecret.key(connectorId, memberId))) return "Key set";
  return secrets.includes(ownSecret.env(connectorId, memberId)) ? "Settings saved" : null;
}

const json = (text: string): Record<string, any> | null => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};

/** What a program's sign-in tool answered: somebody is signed in already, or the link to open and the code to type there. */
export function readSignIn(answer: string): { signedIn: true } | { signedIn: false; link: string; code: string; text: string } {
  const data = json(answer);
  if (data?.success === true) return { signedIn: true };
  const text = typeof data?.message === "string" ? data.message : typeof data?.error === "string" && !data.message ? data.error : answer;
  const link = /https:\/\/[^\s"'<>\\]+/.exec(text)?.[0].replace(/[.,;:!?)]+$/, "") ?? "";
  const code = /\bcode\s+([A-Z0-9]{6,12})\b/.exec(text)?.[1] ?? "";
  return { signedIn: false, link, code, text: cut(text.replace(/\\n/g, "\n").trim(), 600) };
}

/** Who a program says is signed in, or null when nobody is. */
export function readCheck(answer: string): { who: string } | null {
  const data = json(answer);
  if (data?.success !== true) return null;
  const user = data.userData && typeof data.userData === "object" ? data.userData : {};
  const who = [user.userPrincipalName, user.displayName].find((v) => typeof v === "string" && v.trim());
  return { who: who ? cut(String(who).trim(), ACCOUNT_NAME_MAX) : "" };
}

const isAddress = (name: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(name);
/** The address in an account's name: `sales@kopi.example`, also from `Sales <sales@kopi.example>`. Empty when it has none. */
export const addressIn = (account: string) => {
  const inner = /<([^<>]+)>\s*$/.exec(account)?.[1]?.trim() ?? account.trim();
  return isAddress(inner) ? inner : "";
};
export const WRONG_ACCOUNT = (who: string, account: string) => `Signed in as ${who}, but this account is ${account}. Sign in again as ${account}, or change the account's name.`;
/** Null when a checked sign-in may be kept for the account; else the sentence that says why not. A name without an address is not compared. */
export function wrongAccount(who: string, account: string | null): string | null {
  const address = account ? addressIn(account) : "";
  return address && who.trim().toLowerCase() !== address.toLowerCase() ? WRONG_ACCOUNT(who || "somebody else", account!) : null;
}

/**
 * What the app keeps once somebody is signed in to a program that signs in by itself: the connector's address and
 * who it is. Never a token: the program keeps its own sign-in, in the folder the app gives it.
 */
export const signInMark = (url: string, who: string) => JSON.stringify({ program: true, url, who });
export function readMark(text: string | null): { url: string; who: string } | null {
  const mark = json(text ?? "");
  return mark?.program === true && typeof mark.url === "string" && typeof mark.who === "string" ? { url: mark.url, who: mark.who } : null;
}

/** Beside an account of its own whose sign-in or key is not on this device. */
export const NOT_SIGNED_IN = "Not signed in on this computer";
/** Under "The company's" while the company has not connected the connector. */
export const NOT_CONNECTED = "Not connected yet. Connect it under Plugins ▸ Connectors, or choose Its own.";
/** What the owner does with the link and the code a program gave. */
export const signInSteps = (link: string, code: string, text: string) => (code ? `Open ${link} and type the code ${code}. Then press Check.` : text);
export const NOBODY_SIGNED_IN = "Nobody is signed in yet. Open the link, type the code there, then press Check again.";
export const TYPE_NAME_FIRST = "Type the account's name first: an email address, or any name.";

/** The tools of a program's own sign-in. An agent never gets them. */
export const signInTools = (item: GalleryItem | undefined): string[] => (item?.signIn ? [item.signIn.tool, item.signIn.check, item.signIn.out, ...item.signIn.hide] : []);
