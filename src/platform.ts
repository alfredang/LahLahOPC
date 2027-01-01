// The one place that knows which computer the window runs on. Windows and Mac are the same app; only
// these words differ.
const mac = window.planner.platform === "darwin";

export const isMac = mac;
export const systemName = mac ? "Mac" : "Windows";
/** "this PC" or "this Mac", in the middle of a sentence. */
export const thisComputer = mac ? "this Mac" : "this PC";
export const secureStorage = mac ? "the Mac Keychain" : "Windows secure storage";
/** Where the icon sits while the window is closed. */
export const tray = mac ? "menu bar" : "tray";
/** As shown under the sidebar and in Company Setting ▸ About. */
export const versionLabel = `Version ${window.planner.version} for ${systemName}`;
