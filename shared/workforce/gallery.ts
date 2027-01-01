// The ready-made connectors on the Connectors page, and what each needs before it works. Nothing here is
// anyone's key, client or account: those are entered by the person and kept in secure storage.

export interface GalleryItem {
  id: string;
  name: string;
  about: string;
  url: string;
  /** What it takes: nothing (a token is optional then), a sign-in in the browser, a token, a sign-in through the person's own Google client, or a program on this computer. */
  connect: "none" | "browser" | "token" | "google" | "program";
  /** Google: what the sign-in asks for. Reading, plus the changes that wait for a yes; never full access. */
  scope?: string;
  /** Google lists its tools to anyone, so only a call shows that the sign-in works. This one changes nothing. */
  probe?: { tool: string; input: Record<string, unknown> };
  command?: string;
  /** A program's keys and settings to fill in, as NAME= lines without a value. The person types the value; it is kept in secure storage. */
  env?: string;
  /** One line on what to do before it works. */
  note?: string;
  help?: { label: string; url: string };
  /** A program that signs in by itself (spec section 54): the app starts its sign-in, shows the link and the code, and asks it who is signed in. */
  signIn?: ProgramSignIn;
}

/** The tools of a program's own sign-in, and where it keeps it. Agents never get `tool`, `check`, `out` or `hide`. */
export interface ProgramSignIn {
  tool: string;
  check: string;
  out: string;
  hide: string[];
  /** Settings that take a file of the app's own: one folder for each connector and each account, so two agents never share a sign-in. */
  files: Record<string, string>;
  /** Settings the app always gives it, over anything typed. */
  env: Record<string, string>;
}

/** One open-source program for Microsoft 365 (MIT, github.com/Softeria/ms-365-mcp-server). The version is fixed, so an update of it is a choice made here. */
const MICROSOFT = "npx -y @softeria/ms-365-mcp-server@0.209.1";
const MICROSOFT_SIGN_IN: ProgramSignIn = {
  tool: "login", check: "verify-login", out: "logout", hide: ["list-accounts", "select-account", "remove-account"],
  files: { MS365_MCP_TOKEN_CACHE_PATH: "token-cache.json", MS365_MCP_SELECTED_ACCOUNT_PATH: "selected-account.json" },
  // With the system keychain every copy of the program would share one sign-in: each keeps its own in its folder.
  env: { MS365_MCP_USE_KEYTAR: "0" },
};
const MICROSOFT_HELP = { label: "Get Node.js", url: "https://nodejs.org" };

// Google's "v1self" address leaves out what needs Google's own approval form (sending email, deleting events, sharing files). This app asks the person itself.
const google = (id: string, name: string, about: string, host: string, scopes: string[], probe: GalleryItem["probe"]): GalleryItem =>
  ({ id, name, about, url: `https://${host}.googleapis.com/mcp/v1self`, connect: "google", scope: scopes.map((s) => `https://www.googleapis.com/auth/${s}`).join(" "), probe });

export const GALLERY: GalleryItem[] = [
  google("gmail", "Gmail", "Searches and reads your email, and writes drafts once you say yes. You send them yourself.", "gmailmcp", ["gmail.readonly", "gmail.compose"], { tool: "list_labels", input: {} }),
  { id: "resend", name: "Resend", about: "Sends email from your own domain, and reads the email it receives. Sign in, or paste an API key.", url: "https://mcp.resend.com/mcp", connect: "browser",
    note: "Resend sends from a domain you verified there. Give an agent an account of its own in the member editor to let it send from its own address.",
    help: { label: "Create a Resend API key", url: "https://resend.com/api-keys" } },
  { id: "outlook", name: "Microsoft Outlook", about: "Reads and writes the mail, calendar and contacts of a Microsoft account. Sending waits for your yes. Needs Node.js.", url: "mac://outlook", connect: "program",
    command: `${MICROSOFT} --preset outlook`, env: "MS365_MCP_TENANT_ID=", signIn: MICROSOFT_SIGN_IN,
    note: "Save, then press Sign in. For a personal Outlook.com account put consumers after MS365_MCP_TENANT_ID=; for a work or school account leave it empty. Your organisation may have to allow the program first.",
    help: MICROSOFT_HELP },
  google("calendar", "Google Calendar", "Reads your calendars, finds free times, and changes events once you say yes.", "calendarmcp", ["calendar.calendarlist.readonly", "calendar.events.freebusy", "calendar.events"], { tool: "list_calendars", input: { pageSize: 1 } }),
  google("drive", "Google Drive", "Finds and reads your files, and creates new ones once you say yes.", "drivemcp", ["drive.readonly", "drive.file"], { tool: "list_recent_files", input: { pageSize: 1 } }),
  { id: "sharepoint", name: "Microsoft SharePoint", about: "Finds and reads SharePoint sites, lists and pages, and changes list items once you say yes. Needs a work or school account, and Node.js.", url: "mac://sharepoint", connect: "program",
    command: `${MICROSOFT} --org-mode --enabled-tools "sharepoint|site|login|logout"`, signIn: MICROSOFT_SIGN_IN,
    note: "Save, then press Sign in with your work or school account. Your organisation may have to allow the program first.",
    help: MICROSOFT_HELP },
  { id: "github", name: "GitHub", about: "Works with your repositories, issues and pull requests.", url: "https://api.githubcopilot.com/mcp/", connect: "token", help: { label: "Create a token on GitHub", url: "https://github.com/settings/personal-access-tokens/new" } },
  { id: "tavily", name: "Tavily", about: "Searches the web and reads pages. Sign in, or paste an API key.", url: "https://mcp.tavily.com/mcp/", connect: "browser", help: { label: "Get a Tavily API key", url: "https://app.tavily.com" } },
  { id: "firecrawl", name: "Firecrawl", about: "Searches the web and turns pages into clean text. Works without a key; an API key gives you more.", url: "https://mcp.firecrawl.dev/v2/mcp", connect: "none", help: { label: "Get a Firecrawl API key", url: "https://www.firecrawl.dev/app/api-keys" } },
  { id: "notion", name: "Notion", about: "Finds, reads and writes your Notion pages and databases.", url: "https://mcp.notion.com/mcp", connect: "browser" },
  { id: "canva", name: "Canva", about: "Finds, creates and exports your Canva designs.", url: "https://mcp.canva.com/mcp", connect: "browser" },
  { id: "stripe", name: "Stripe", about: "Looks up customers, payments and invoices in your Stripe account.", url: "https://mcp.stripe.com", connect: "browser" },
  { id: "linear", name: "Linear", about: "Works with your Linear issues, projects and comments.", url: "https://mcp.linear.app/mcp", connect: "browser" },
  { id: "airtable", name: "Airtable", about: "Reads and changes the records in your Airtable bases.", url: "https://mcp.airtable.com/mcp", connect: "browser" },
  { id: "huggingface", name: "Hugging Face", about: "Searches models, datasets, Spaces and papers. Works without a token; your own token is optional.", url: "https://huggingface.co/mcp", connect: "none", help: { label: "Get a Hugging Face token", url: "https://huggingface.co/settings/tokens" } },
  { id: "context7", name: "Context7", about: "Looks up the current documentation of code libraries.", url: "https://mcp.context7.com/mcp", connect: "none" },
  // The five TIA LahLah OPC also offers (4.13.0). Each takes a key of the person's own; Exa also works without one.
  { id: "exa", name: "Exa", about: "Searches the web by meaning, for research. Works without a key; an API key gives you more.", url: "https://mcp.exa.ai/mcp", connect: "none", help: { label: "Get an Exa API key", url: "https://dashboard.exa.ai/api-keys" } },
  { id: "lahlah-post", name: "LahLah Post", about: "Writes, schedules and publishes social media posts. Paste an API key from its API keys page.", url: "https://lahlahpost.tertiaryinfotech.com/api/mcp", connect: "token" },
  { id: "neon", name: "Neon", about: "Works with your Postgres databases: projects, branches and queries.", url: "https://mcp.neon.tech/mcp", connect: "token", help: { label: "Create a Neon API key", url: "https://console.neon.tech/app/settings/api-keys" } },
  { id: "supabase", name: "Supabase", about: "Works with the databases, sign-in and storage of your apps.", url: "https://mcp.supabase.com/mcp", connect: "token", help: { label: "Create a Supabase access token", url: "https://supabase.com/dashboard/account/tokens" } },
  { id: "apify", name: "Apify", about: "Runs ready-made scrapers for websites and social media.", url: "https://mcp.apify.com", connect: "token", help: { label: "Get an Apify API token", url: "https://console.apify.com/settings/integrations" } },
  { id: "rea", name: "REA", about: "Takes programs apart to see how they work, with Ghidra. Needs Node.js.", url: "mac://rea", connect: "program", command: "REA_GHIDRA_STARTUP_TIMEOUT_MS=900000 npx -y rea-agents@6.7.0 mcp", help: { label: "Get Node.js", url: "https://nodejs.org" } },
  { id: "notion-token", name: "Notion with a token", about: "Reads and writes the pages and databases of your Notion workspace, with an integration token. Needs Node.js.", url: "mac://notion", connect: "program",
    command: "npx -y @notionhq/notion-mcp-server", env: "NOTION_TOKEN=",
    note: "Put your token after NOTION_TOKEN=. Make an internal integration in Notion, copy its token, then share the pages it may read with it in Notion.",
    help: { label: "Make a Notion integration token", url: "https://www.notion.so/profile/integrations" } },
  // The cards of spec section 63. Some services must know the app first; the card says so.
  { id: "microsoft-365", name: "Microsoft 365", about: "Outlook mail and calendar, Teams and SharePoint. Your Microsoft 365 administrator must allow it first.", url: "https://workiq.svc.cloud.microsoft/mcp", connect: "browser" },
  { id: "jira", name: "Jira", about: "Finds, creates and updates your Jira issues.", url: "https://mcp.atlassian.com/v2/mcp", connect: "browser" },
  { id: "clickup", name: "ClickUp", about: "Works with your ClickUp tasks, lists and docs.", url: "https://mcp.clickup.com/mcp", connect: "browser" },
  { id: "asana", name: "Asana", about: "Works with your Asana tasks and projects. Asana must know the app first: an app registered in its developer console.", url: "https://mcp.asana.com/v2/mcp", connect: "browser" },
  { id: "todoist", name: "Todoist", about: "Reads and adds your Todoist tasks.", url: "https://ai.todoist.net/mcp", connect: "browser" },
  // Jira and Confluence are one connection at one address: `galleryItem` gives Jira for it.
  { id: "confluence", name: "Confluence", about: "Finds, reads and writes your Confluence pages.", url: "https://mcp.atlassian.com/v2/mcp", connect: "browser" },
  { id: "box", name: "Box", about: "Finds and reads the files in your Box. Your Box administrator must allow it first.", url: "https://mcp.box.com", connect: "browser" },
  { id: "dropbox", name: "Dropbox", about: "Finds and reads the files in your Dropbox. Dropbox must know the app first.", url: "https://mcp.dropbox.com/mcp", connect: "browser" },
  { id: "pandadoc", name: "PandaDoc", about: "Makes, sends and tracks documents for signing.", url: "https://mcp.pandadoc.com/v1/mcp", connect: "browser" },
  { id: "higgsfield", name: "Higgsfield", about: "Makes pictures and videos with AI.", url: "https://mcp.higgsfield.ai/mcp", connect: "browser" },
  { id: "shopify", name: "Shopify", about: "Sets up a new Shopify store. It does not open a store you already have.", url: "https://mcp.shopify.com", connect: "none" },
  { id: "plaid", name: "Plaid", about: "Checks how your Plaid integration is doing. It does not read bank accounts.", url: "https://api.dashboard.plaid.com/mcp/", connect: "browser" },
  // The CEO's contacts and leads (spec section 77).
  { id: "lahlah-card", name: "LahLah Card", about: "Saves people to your LahLah Card contacts and leads, from an email, a signature or a business card.", url: "https://lahlahcard.tertiaryinfotech.com/api/mcp", connect: "token",
    note: "Then switch it on for an agent, paste a signature or a business card into the chat, and write: Add this lead to LahLah Card.",
    help: { label: "Create a LahLah Card API key", url: "https://lahlahcard.tertiaryinfotech.com/settings#api-keys" } },
];
/** The card of an address. Jira and Confluence share one: the first is given. */
export const galleryItem = (url: string) => GALLERY.find((g) => g.url === url);

/** A LahLah app the owner downloads (spec section 63). It is no connector: the card opens its download page. */
export interface AppCard { id: string; name: string; about: string; connect: "app"; url: ""; download: string }
export const LAHLAH_APPS: AppCard[] = [
  { id: "lahlah-voice", name: "LahLah Voice", about: "Speak instead of typing: your words are typed into the chat.", connect: "app", url: "", download: "https://alfredang.github.io/LahLahVoice/" },
  { id: "lahlah-drama", name: "LahLah Drama", about: "Makes short drama videos on this computer.", connect: "app", url: "", download: "https://github.com/alfredang/LahLahDrama/releases/latest" },
  { id: "lahlah-video", name: "LahLah Video", about: "Makes and edits videos on this computer.", connect: "app", url: "", download: "https://github.com/alfredang/LahLahVideo/releases/latest" },
];
export type GalleryCard = GalleryItem | AppCard;
/** Every card of Ready to connect, by its name. */
export const galleryCard = (name: string): GalleryCard | undefined => [...GALLERY, ...LAHLAH_APPS].find((c) => c.name === name);

/** The groups of Ready to connect in order, each with the names of its cards in order. `Other` holds every card no group names. */
export const OTHER_GROUP = "Other";
export const CONNECTOR_GROUPS: [title: string, names: string[]][] = [
  ["Google", ["Google Workspace", "Gmail", "Google Calendar", "Google Drive"]],
  ["Microsoft", ["Microsoft 365", "Microsoft Outlook", "Microsoft SharePoint"]],
  ["Communication", ["Resend", "LahLah Post", "LahLah Card", "LahLah Voice"]],
  ["Productivity", ["Linear", "Jira", "ClickUp", "Asana", "Todoist"]],
  ["Documents and files", ["Notion", "Airtable", "Confluence", "Box", "Dropbox", "PandaDoc"]],
  ["Design", ["Canva", "Higgsfield", "LahLah Drama", "LahLah Video"]],
  ["Payments", ["Stripe", "Shopify", "Plaid"]],
  ["Research and web", ["Firecrawl", "Exa", "Tavily", "Apify", "Context7", "Hugging Face"]],
  ["Developer and data", ["GitHub", "Neon", "Supabase"]],
  [OTHER_GROUP, []],
];
export const connectorGroup = (name: string): string => CONNECTOR_GROUPS.find(([, names]) => names.includes(name))?.[0] ?? OTHER_GROUP;
/** Where a card stands in its group, from 1; 0 for a name no group has. */
export const connectorPlace = (name: string): number => Math.max(0, ...CONNECTOR_GROUPS.map(([, names]) => names.indexOf(name) + 1));
/** The cards sorted into their groups. A group without a card is left out, but `Other` stays: the cards that add the owner's own follow there. */
export function galleryGroups(cards: GalleryCard[] = [...GALLERY, ...LAHLAH_APPS]): { title: string; cards: GalleryCard[] }[] {
  return CONNECTOR_GROUPS.map(([title]) => ({ title, cards: cards.filter((c) => connectorGroup(c.name) === title).sort((a, b) => connectorPlace(a.name) - connectorPlace(b.name)) }))
    .filter((g) => g.cards.length > 0 || g.title === OTHER_GROUP);
}
/** The ready-made connectors a company does not have yet, in their usual order (spec section 54). */
export const readyToAdd = (connectors: { url: string }[]): GalleryItem[] => GALLERY.filter((g) => !connectors.some((c) => c.url === g.url));

export interface GoogleClient { id: string; secret: string }
export function readGoogleClient(text: string | null): GoogleClient | null {
  try {
    const c = JSON.parse(text ?? "");
    return typeof c?.id === "string" && /^[\w-]+\.apps\.googleusercontent\.com$/.test(c.id) && typeof c.secret === "string" && c.secret && !/\s/.test(c.secret) ? { id: c.id, secret: c.secret } : null;
  } catch {
    return null;
  }
}
