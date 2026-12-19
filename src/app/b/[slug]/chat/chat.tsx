"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { ChatCitationView, ChatErrorBody, ChatHistoryResponse, ChatUIMessage } from "@/lib/contracts/chat";
import { MAX_MESSAGE_CHARS } from "@/lib/frontdesk/limits";

const REF = /\s*\[(S\d+(?:\s*,\s*S\d+)*)\]/g;
const storageKey = (slug: string) => `frontwise-chat:${slug}`;

/** The reply with "[S1]" markers turned into footnote numbers; markers without a citation are dropped. */
function withFootnotes(text: string, citations: ChatCitationView[]): string {
  return text.replace(REF, (_, refs: string) => {
    const numbers = refs
      .split(",")
      .map((r) => citations.findIndex((c) => c.ref === r.trim()) + 1)
      .filter((n) => n > 0);
    return numbers.map((n) => `[${n}]`).join("");
  });
}

function parseError(error: Error | undefined): ChatErrorBody | null {
  if (!error) return null;
  try {
    return JSON.parse(error.message) as ChatErrorBody;
  } catch {
    return { error: { code: "error", message: "Sorry, something went wrong. Please try again." } };
  }
}

export function Offline({ contactEmail }: { contactEmail: string | null }) {
  return (
    <div role="status" className="rounded-xl bg-[#2A2D34] p-6">
      <p className="font-semibold">Our chat is offline right now.</p>
      <p className="mt-1 text-sm text-[#F4F4F2]/80">
        {contactEmail ? (
          <>
            Email us at{" "}
            <a href={`mailto:${contactEmail}`} className="text-[#C6F432] underline underline-offset-4">
              {contactEmail}
            </a>{" "}
            and we&apos;ll get back to you.
          </>
        ) : (
          "Please try again later."
        )}
      </p>
    </div>
  );
}

export function Chat({ slug, businessName, contactEmail }: { slug: string; businessName: string; contactEmail: string | null }) {
  const conversationId = useRef<string | undefined>(undefined);
  const [input, setInput] = useState("");
  const { messages, sendMessage, setMessages, status, error } = useChat<ChatUIMessage>({
    transport: new DefaultChatTransport({
      api: "/api/chat",
      // Only the new message goes up: the server loads the history from its own database.
      prepareSendMessagesRequest: ({ messages: all }) => {
        const last = all[all.length - 1];
        const message = last?.parts.map((p) => (p.type === "text" ? p.text : "")).join("") ?? "";
        return { body: { slug, conversationId: conversationId.current, message } };
      },
    }),
    onData: (part) => {
      if (part.type !== "data-conversation") return;
      conversationId.current = part.data.conversationId;
      localStorage.setItem(storageKey(slug), part.data.conversationId);
    },
  });

  // A refresh keeps the chat: the id lives in localStorage, the messages on the server.
  useEffect(() => {
    const saved = localStorage.getItem(storageKey(slug));
    if (!saved) return;
    conversationId.current = saved;
    void fetch(`/api/chat?${new URLSearchParams({ slug, conversationId: saved })}`)
      .then((res) => (res.ok ? (res.json() as Promise<ChatHistoryResponse>) : null))
      .then((history) => {
        if (!history) return;
        setMessages(
          history.messages.map((m) => ({
            id: m.id,
            role: m.role,
            parts: [{ type: "text", text: m.text }, ...(m.role === "assistant" ? [{ type: "data-citations" as const, data: m.citations }] : [])],
          })),
        );
      });
  }, [slug, setMessages]);

  const problem = parseError(error);
  const busy = status === "submitted" || status === "streaming";

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    void sendMessage({ text });
    setInput("");
  }

  function startOver() {
    localStorage.removeItem(storageKey(slug));
    conversationId.current = undefined;
    setMessages([]);
  }

  if (problem?.offline) return <Offline contactEmail={problem.offline.contactEmail ?? contactEmail} />;

  return (
    <section aria-label={`Chat with ${businessName}`} className="flex flex-1 flex-col gap-4">
      <ol role="log" aria-live="polite" className="flex flex-1 flex-col gap-3">
        {messages.length === 0 && (
          <li className="rounded-xl bg-[#2A2D34] p-4 text-sm">Hey! I&apos;m the {businessName} front desk. What can I help you with?</li>
        )}
        {messages.map((m) => {
          const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
          const citations = m.parts.find((p) => p.type === "data-citations")?.data ?? [];
          const mine = m.role === "user";
          return (
            <li key={m.id} className={mine ? "self-end max-w-[85%]" : "self-start max-w-[85%]"}>
              <span className="sr-only">{mine ? "You said:" : `${businessName} said:`}</span>
              <div className={mine ? "rounded-xl bg-[#C6F432] p-3 text-[#0E0F12]" : "rounded-xl bg-[#2A2D34] p-3"}>
                <p className="whitespace-pre-wrap">{mine ? text : withFootnotes(text, citations)}</p>
                {citations.length > 0 && (
                  <ol className="mt-3 grid gap-1 border-t border-[#F4F4F2]/15 pt-2 text-xs text-[#F4F4F2]/70">
                    {citations.map((c, i) => (
                      <li key={c.ref}>
                        [{i + 1}] {c.documentTitle}: &ldquo;{c.quote.length > 120 ? `${c.quote.slice(0, 120)}…` : c.quote}&rdquo;
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </li>
          );
        })}
        {status === "submitted" && <li className="self-start text-sm text-[#F4F4F2]/60">Typing…</li>}
      </ol>

      {problem && (
        <p role="alert" className="rounded-xl border border-[#F4F4F2]/20 p-3 text-sm">
          {problem.error.message}
        </p>
      )}

      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Your message
        </label>
        <input
          id="chat-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={MAX_MESSAGE_CHARS}
          placeholder="Ask about classes, prices, a free trial…"
          autoComplete="off"
          className="h-11 flex-1 rounded-xl border border-[#F4F4F2]/20 bg-[#2A2D34] px-3 text-[#F4F4F2] placeholder:text-[#F4F4F2]/50 focus:outline-2 focus:outline-[#C6F432]"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="h-11 rounded-xl bg-[#C6F432] px-5 font-semibold text-[#0E0F12] disabled:opacity-50"
        >
          Send
        </button>
      </form>
      <div className="flex justify-between text-xs text-[#F4F4F2]/60">
        <span>Answers come from our own info. Please don&apos;t share card details here.</span>
        <button type="button" onClick={startOver} className="underline underline-offset-4">
          Start over
        </button>
      </div>
    </section>
  );
}
