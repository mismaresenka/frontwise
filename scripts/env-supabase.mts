// Copies this machine's local Supabase keys into .env (each machine's Supabase has its own keys).
// Usage: pnpm env:supabase   (Supabase must be running: pnpm supabase start)
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// `supabase status -o env` name -> our .env name
const KEY_MAP = {
  ANON_KEY: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  SERVICE_ROLE_KEY: "SUPABASE_SERVICE_ROLE_KEY",
} as const;

/** Returns the .env text with the Supabase keys from `statusText` set, and the names that changed. */
export function applySupabaseKeys(envText: string, statusText: string) {
  const status = new Map<string, string>();
  for (const m of statusText.matchAll(/^([A-Z_]+)="?([^"\r\n]*)"?\r?$/gm)) status.set(m[1]!, m[2]!);

  let text = envText;
  const changed: string[] = [];
  for (const [from, to] of Object.entries(KEY_MAP)) {
    const value = status.get(from);
    if (!value) throw new Error(`${from} not found in \`supabase status -o env\`. Is Supabase running?`);
    const line = new RegExp(`^${to}=.*$`, "m");
    if (line.test(text)) {
      if (text.match(line)![0] === `${to}=${value}`) continue;
      text = text.replace(line, () => `${to}=${value}`);
    } else {
      text = `${text.replace(/\n?$/, "\n")}${to}=${value}\n`;
    }
    changed.push(to);
  }
  return { text, changed };
}

if (import.meta.url === pathToFileURL(process.argv[1]!).href) {
  if (!existsSync(".env")) {
    console.error("No .env yet. Run: cp .env.example .env");
    process.exit(1);
  }
  const statusText = execSync("supabase status -o env", { encoding: "utf8" });
  const { text, changed } = applySupabaseKeys(readFileSync(".env", "utf8"), statusText);
  if (changed.length) writeFileSync(".env", text);
  console.log(changed.length ? `Updated in .env: ${changed.join(", ")}` : ".env already has this machine's Supabase keys.");
}
