# Changelog

## [4.0.0] — 2026-12-24

The first Windows release under the name **LahLah OPC** (One Person Company).

### Added
- Workforce: a team of AI agents and humans with an org chart. Drag a member onto another to change who
  it reports to.
- Member editor: identity, instructions, model, tools, skills, schedules, webhooks and contact.
- Work screen with three collaboration modes: Hub & Spoke, Kanban (drag cards between columns) and A2A.
- Runs history with each run's steps and the runs it handed off to, nested.
- Model providers with your own API key: Claude, OpenAI, DeepSeek, GLM, Kimi and OpenRouter, each with an
  optional base URL and "Load models".
- Connectors: remote MCP servers (Streamable HTTP) as agent tools, with a Test button.
- Skills: reusable instructions you switch on per agent.
- Schedules (interval, daily, weekly, cron) and webhooks (outgoing with an HMAC signature, incoming on
  127.0.0.1 with a bearer secret).
- Agents can read the planner and add to-dos and appointments.
- Export and import of the team file (`workforce.json`), shared with the iPhone, iPad, Mac and Android
  editions. A starter team of a coordinator, a researcher and a writer.
- The app stays in the tray when its window is closed, with Open and Quit, and a setting to turn this off.
- A consent question before the first model call, and "Report a problem with this answer" on every answer.
- About links: Privacy, Terms and Tertiary Infotech Academy.

- The planner: to-dos, appointments, lists, a calendar, reminders, and backup to a file.
- Installer `LahLah-OPC-Setup.exe` (Windows 10 and 11, 64-bit, per-user, not code-signed), built by GitHub
  Actions. Data is kept in `%APPDATA%\LahLah OPC`.

### Security
- API keys, connector tokens and webhook secrets are encrypted with Windows secure storage and are never
  sent to the window, the team file, an export or a log.
- The window is sandboxed, has no network access of its own and can open only `https` links.
