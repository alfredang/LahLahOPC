export function installFakeCli(parent: string): {
  dir: string;
  programs: Record<string, string>;
  script(value: Record<string, { answer?: string; calls?: { name: string; input?: Record<string, unknown> }[]; hang?: boolean; fail?: string; signedOut?: boolean; signInWaits?: boolean }>): void;
  seen(): { kind: string; args: string[]; stdin: string; system: string; task: string; url: string; tools: string[]; cwd: string; cwdEmpty: boolean; hasToken: boolean; tokenInArgs: boolean; apiKeyInEnv: boolean; waitsForTools: boolean }[];
  pids(): number[] | null;
};
