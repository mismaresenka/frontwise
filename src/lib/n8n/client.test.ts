import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { callWebhook } from "./client";

const received: { url: string; secret: string | null; body: unknown }[] = [];
const server = setupServer(
  http.post("http://n8n.test:5678/webhook/retry-run", async ({ request }) => {
    received.push({ url: request.url, secret: request.headers.get("x-n8n-secret"), body: await request.json() });
    return HttpResponse.json({ accepted: true });
  }),
  http.post("http://n8n.test:5678/webhook/revise-draft", () => new HttpResponse(null, { status: 500 })),
);

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterAll(() => server.close());

const config = { baseUrl: "http://n8n.test:5678", secret: "s3cret-s3cret-s3cret" };

describe("callWebhook", () => {
  it("is mocked while n8n isn't configured", async () => {
    expect(await callWebhook("retry-run", { runId: "r1" }, { secret: "x" })).toEqual({ mocked: true });
    expect(received).toHaveLength(0);
  });

  it("posts the payload with the shared secret header", async () => {
    const result = await callWebhook("retry-run", { runId: "r1" }, config);
    expect(result).toEqual({ mocked: false, data: { accepted: true } });
    expect(received).toEqual([
      { url: "http://n8n.test:5678/webhook/retry-run", secret: config.secret, body: { runId: "r1" } },
    ]);
  });

  it("throws when n8n answers with an error", async () => {
    await expect(callWebhook("revise-draft", {}, config)).rejects.toThrow(/HTTP 500/);
  });
});
