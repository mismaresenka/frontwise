import { z } from "zod";
import type { UIMessage } from "ai";
import { MAX_MESSAGE_CHARS } from "@/lib/frontdesk/limits";

// The public front desk chat (BUILD_PLAN Phase 6). No login and no secret: every field is visitor input.

/** POST /api/chat: one visitor message. The history is loaded from the database, never taken from here. */
export const chatRequest = z.object({
  slug: z.string().min(1).max(100),
  conversationId: z.uuid().optional(),
  message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
});
export type ChatRequest = z.infer<typeof chatRequest>;

/** GET /api/chat?slug=…&conversationId=…: the saved conversation, to restore it after a reload. */
export const chatHistoryQuery = z.object({ slug: z.string().min(1).max(100), conversationId: z.uuid() });

export type ChatCitationView = { ref: string; documentTitle: string; quote: string };
export type ChatHistoryResponse = {
  conversationId: string;
  messages: { id: string; role: "user" | "assistant"; text: string; citations: ChatCitationView[] }[];
};

/**
 * Non-2xx answers. `offline` (423 paused, 503 spending cap) means the chat shows the offline notice with the
 * business's email; anything else is a plain error message.
 */
export type ChatErrorBody = { error: { code: string; message: string }; offline?: { reason: "paused" | "spend_cap"; contactEmail: string | null } };

/** The chat's UI messages: text, plus the reply's citations and (transient) the conversation id. */
export type ChatUIMessage = UIMessage<never, { citations: ChatCitationView[]; conversation: { conversationId: string } }>;
