import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db, sql } from "@/lib/db/client";
import { alerts, runs } from "@/lib/db/schema";
import { stopQueue } from "@/lib/queue";
import { resetDb } from "@/test/db";
import { errorText, recordFinalFailure, redactSecrets } from "./failures";

beforeEach(resetDb);
afterAll(async () => {
  await stopQueue();
  await sql.end();
});

const TOKEN_URL = "request to https://api.telegram.org/bot9240185254:AAEqbKnbAc-ntu_x/sendMessage failed, reason: ETIMEDOUT";

describe("redactSecrets", () => {
  it("removes a bot token from a Telegram URL and keeps the rest", () => {
    expect(redactSecrets(TOKEN_URL)).toBe(
      "request to https://api.telegram.org/bot<redacted>/sendMessage failed, reason: ETIMEDOUT",
    );
    expect(errorText(new Error(TOKEN_URL))).not.toContain("AAEq");
  });
});

describe("recordFinalFailure", () => {
  it("records a failed worker_job run with a redacted error, stores an alert and queues it", async () => {
    await recordFinalFailure({
      queue: "telegram.send",
      jobId: "job-1",
      data: { kind: "notify", text: "Morning!" },
      attempts: 6,
      error: new Error(TOKEN_URL),
    });

    const [run] = await db.select().from(runs);
    expect(run).toMatchObject({
      kind: "worker_job",
      source: "worker",
      status: "failed",
      payload: { queue: "telegram.send", jobId: "job-1", data: { kind: "notify", text: "Morning!" }, attempts: 6 },
    });
    expect(run?.error).toContain("bot<redacted>");
    expect(run?.error).not.toContain("AAEq");

    const [alert] = await db.select().from(alerts).where(eq(alerts.runId, run!.id));
    expect(alert?.message).toMatch(/^Worker job telegram\.send failed after 6 attempts: /);
    const jobs = await sql`select id from pgboss.job where name = 'alerts.notify' and data->>'alertId' = ${alert!.id}`;
    expect(jobs).toHaveLength(1);
  });

  it("doesn't alert about a failed alert (it would fail the same way)", async () => {
    await recordFinalFailure({ queue: "alerts.notify", jobId: "job-2", data: {}, attempts: 6, error: "Telegram down" });
    expect(await db.select().from(runs)).toHaveLength(1);
    expect(await db.select().from(alerts)).toHaveLength(0);
  });
});
