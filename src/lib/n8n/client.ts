import { env } from "@/env";
import { logger } from "@/lib/logger";

/** Webhooks Next.js and the worker call (BUILD_PLAN §6). */
export type N8nWebhook =
  | "inbox-process"
  | "send-approved-draft"
  | "revise-draft"
  | "assistant-command"
  | "retry-run"
  | "chat-ended";

/** False while N8N_BASE_URL is unset: every webhook call is then mocked. */
export const n8nConfigured = () => Boolean(env.N8N_BASE_URL);

export type WebhookResult = { mocked: true } | { mocked: false; data: unknown };

/**
 * POSTs to an n8n webhook with the x-n8n-secret header. While N8N_BASE_URL is unset (n8n arrives in
 * Phase 3), the call is mocked: logged and reported as { mocked: true } so callers can say so.
 */
export async function callWebhook(
  name: N8nWebhook,
  payload: object,
  config: { baseUrl?: string; secret: string } = { baseUrl: env.N8N_BASE_URL, secret: env.N8N_WEBHOOK_SECRET },
): Promise<WebhookResult> {
  if (!config.baseUrl) {
    logger.warn({ webhook: name }, "n8n not configured; webhook call mocked");
    return { mocked: true };
  }
  const res = await fetch(new URL(`webhook/${name}`, config.baseUrl.replace(/\/?$/, "/")), {
    method: "POST",
    headers: { "content-type": "application/json", "x-n8n-secret": config.secret },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`n8n webhook ${name} failed with HTTP ${res.status}`);
  return { mocked: false, data: await res.json().catch(() => null) };
}
