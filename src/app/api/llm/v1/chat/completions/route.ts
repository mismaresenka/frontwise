import { proxyChatCompletions } from "@/lib/ai/proxy";

// The AI proxy for n8n (src/lib/ai/proxy.ts). A POST handler is never cached; it streams when asked to.
export const POST = (request: Request) => proxyChatCompletions(request);
