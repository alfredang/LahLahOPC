// The ready-made connectors on the Connectors page, and what each needs before it works. Nothing here is
// anyone's key, client or account: those are entered by the person and kept in secure storage.

export interface GalleryItem {
  id: string;
  name: string;
  about: string;
  url: string;
  /** What it takes: nothing, a sign-in in the browser, a token, a sign-in through the person's own Google client, or a program on this computer. */
  connect: "none" | "browser" | "token" | "google" | "program";
  /** Google: what the sign-in asks for. Reading, plus the changes that wait for a yes; never full access. */
  scope?: string;
  /** Google lists its tools to anyone, so only a call shows that the sign-in works. This one changes nothing. */
  probe?: { tool: string; input: Record<string, unknown> };
  command?: string;
  help?: { label: string; url: string };
}

// Google's "v1self" address leaves out what needs Google's own approval form (sending email, deleting events, sharing files). This app asks the person itself.
const google = (id: string, name: string, about: string, host: string, scopes: string[], probe: GalleryItem["probe"]): GalleryItem =>
  ({ id, name, about, url: `https://${host}.googleapis.com/mcp/v1self`, connect: "google", scope: scopes.map((s) => `https://www.googleapis.com/auth/${s}`).join(" "), probe });

export const GALLERY: GalleryItem[] = [
  google("gmail", "Gmail", "Searches and reads your email, and writes drafts once you say yes. You send them yourself.", "gmailmcp", ["gmail.readonly", "gmail.compose"], { tool: "list_labels", input: {} }),
  google("calendar", "Google Calendar", "Reads your calendars, finds free times, and changes events once you say yes.", "calendarmcp", ["calendar.calendarlist.readonly", "calendar.events.freebusy", "calendar.events"], { tool: "list_calendars", input: { pageSize: 1 } }),
  google("drive", "Google Drive", "Finds and reads your files, and creates new ones once you say yes.", "drivemcp", ["drive.readonly", "drive.file"], { tool: "list_recent_files", input: { pageSize: 1 } }),
  { id: "github", name: "GitHub", about: "Works with your repositories, issues and pull requests.", url: "https://api.githubcopilot.com/mcp/", connect: "token", help: { label: "Create a token on GitHub", url: "https://github.com/settings/personal-access-tokens/new" } },
  { id: "tavily", name: "Tavily", about: "Searches the web and reads pages. Sign in, or paste an API key.", url: "https://mcp.tavily.com/mcp/", connect: "browser", help: { label: "Get a Tavily API key", url: "https://app.tavily.com" } },
  { id: "deepwiki", name: "DeepWiki", about: "Answers questions about public GitHub projects. No sign-in needed.", url: "https://mcp.deepwiki.com/mcp", connect: "none" },
  { id: "rea", name: "REA", about: "Takes programs apart to see how they work, with Ghidra. Needs Node.js.", url: "mac://rea", connect: "program", command: "REA_GHIDRA_STARTUP_TIMEOUT_MS=900000 npx -y rea-agents@6.7.0 mcp", help: { label: "Get Node.js", url: "https://nodejs.org" } },
  {
    id: "blender", name: "Blender", about: "Builds and changes 3D scenes. Needs uv, and Blender open with its MCP add-on.", url: "mac://blender", connect: "program",
    command: "BLENDER_MCP_HOST=127.0.0.1 BLENDER_MCP_PORT=9876 uv tool run --from git+https://projects.blender.org/lab/blender_mcp.git@2cea8d566dde07fbac28a61d698909d69724e853#subdirectory=mcp blender-mcp --transport stdio",
    help: { label: "Get uv", url: "https://docs.astral.sh/uv/" },
  },
];
export const galleryItem = (url: string) => GALLERY.find((g) => g.url === url);

export interface GoogleClient { id: string; secret: string }
export function readGoogleClient(text: string | null): GoogleClient | null {
  try {
    const c = JSON.parse(text ?? "");
    return typeof c?.id === "string" && /^[\w-]+\.apps\.googleusercontent\.com$/.test(c.id) && typeof c.secret === "string" && c.secret && !/\s/.test(c.secret) ? { id: c.id, secret: c.secret } : null;
  } catch {
    return null;
  }
}
