import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, sql } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import { stopQueue } from "@/lib/queue";
import { startRun } from "@/lib/runs";
import { resetDb } from "@/test/db";
import { retryRun } from "./actions";

// No browser session in tests: treat the caller as the signed-in owner; no Next.js cache to refresh.
vi.mock("@/lib/supabase/server", () => ({ requireOwner: async () => ({ sub: "owner" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const form = (runId: string) => {
  const fd = new FormData();
  fd.set("runId", runId);
  return fd;
};

beforeEach(resetDb);
afterAll(async () => {
  await stopQueue();
  await sql.end();
});

describe("retryRun (n8n not configured)", () => {
  it("mocks the retry and logs a skipped run pointing at the original", async () => {
    const failed = await startRun({ kind: "inbox_agent", source: "n8n", status: "failed", error: "boom" });
    const state = await retryRun({}, form(failed.id));

    expect(state).toEqual({ ok: true, message: expect.stringContaining("mocked") });
    const [retry] = await db.select().from(runs).where(eq(runs.status, "skipped"));
    expect(retry).toMatchObject({ kind: "inbox_agent", source: "nextjs", payload: { retryOf: failed.id } });
  });

  it("refuses runs that didn't fail", async () => {
    const ok = await startRun({ kind: "briefing", source: "n8n", status: "succeeded" });
    expect(await retryRun({}, form(ok.id))).toEqual({ ok: false, message: "Only failed runs can be retried." });
  });

  it("handles a run that no longer exists", async () => {
    expect((await retryRun({}, form(crypto.randomUUID()))).ok).toBe(false);
  });
});

describe("retryRun input", () => {
  it("rejects a missing or malformed run id", async () => {
    expect((await retryRun({}, new FormData())).ok).toBe(false);
    expect((await retryRun({}, form("not-a-uuid"))).ok).toBe(false);
  });
});

describe("retryRun (failed worker jobs)", () => {
  const queued = (alertId: string) =>
    sql<{ id: string }[]>`select id from pgboss.job where name = 'alerts.notify' and data->>'alertId' = ${alertId}`;

  it("queues the job again on its original queue", async () => {
    const alertId = crypto.randomUUID();
    const failed = await startRun({
      kind: "worker_job",
      source: "worker",
      status: "failed",
      payload: { queue: "alerts.notify", jobId: "j1", data: { alertId }, attempts: 6 },
    });

    const state = await retryRun({}, form(failed.id));
    expect(state).toMatchObject({ ok: true, message: expect.stringContaining("Queued again") });
    expect(await queued(alertId)).toHaveLength(1);
  });

  it("refuses a payload that isn't a valid job", async () => {
    const failed = await startRun({
      kind: "worker_job",
      source: "worker",
      status: "failed",
      payload: { queue: "alerts.notify", data: { alertId: "not-a-uuid" } },
    });
    expect((await retryRun({}, form(failed.id))).ok).toBe(false);
  });
});
