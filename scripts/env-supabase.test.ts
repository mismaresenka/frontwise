import { describe, expect, it } from "vitest";

import { applySupabaseKeys } from "./env-supabase.mjs";

const status = 'API_URL="http://127.0.0.1:54321"\nANON_KEY="anon-new"\nSERVICE_ROLE_KEY="service-new"\n';

describe("applySupabaseKeys", () => {
  it("replaces existing keys and leaves other lines alone", () => {
    const env = "A=1\nNEXT_PUBLIC_SUPABASE_ANON_KEY=old\nSUPABASE_SERVICE_ROLE_KEY=old\nB=2\n";
    const { text, changed } = applySupabaseKeys(env, status);
    expect(text).toBe("A=1\nNEXT_PUBLIC_SUPABASE_ANON_KEY=anon-new\nSUPABASE_SERVICE_ROLE_KEY=service-new\nB=2\n");
    expect(changed).toEqual(["NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"]);
  });

  it("appends missing keys and reports no change when already current", () => {
    const { text } = applySupabaseKeys("A=1", status);
    expect(text).toBe("A=1\nNEXT_PUBLIC_SUPABASE_ANON_KEY=anon-new\nSUPABASE_SERVICE_ROLE_KEY=service-new\n");
    expect(applySupabaseKeys(text, status).changed).toEqual([]);
  });

  it("handles CRLF status output and fails when Supabase is not running", () => {
    expect(applySupabaseKeys("", status.replace(/\n/g, "\r\n")).changed).toHaveLength(2);
    expect(() => applySupabaseKeys("", "")).toThrow(/Is Supabase running/);
  });
});
