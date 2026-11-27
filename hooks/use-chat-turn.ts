import { useCallback, useRef, useState } from "react";
import { RequestError } from "@/lib/client-request";
import { readSSE } from "@/lib/core";
import { DEFAULT_MODEL, type ReasoningOption } from "@/lib/models";
import type { Conversation } from "@/lib/types";

export type TurnScroll = {
  generationId: string;
  responseStarted: boolean;
  userMessageId?: string;
};

type TurnEvent =
  | { type: "start"; generation_id: string; version: number }
  | { type: "delta"; text: string }
  | { type: "error"; message: string }
  | { type: "done" };

interface ChatTurn {
  conversation: Conversation;
  model: string;
  reasoning: ReasoningOption;
  content?: string;
  onStart: (version: number) => void;
  onError: (message: string) => void;
}

export function useChatTurn() {
  const [streaming, setStreaming] = useState(false);
  const [live, setLive] = useState("");
  const [streamModel, setStreamModel] = useState(DEFAULT_MODEL);
  const [generationId, setGenerationId] = useState<string>();
  const [scrollTurn, setScrollTurn] = useState<TurnScroll>();
  const controller = useRef<AbortController | null>(null);
  const generationRef = useRef<string | undefined>(undefined);
  const streamingRef = useRef(false);

  const clearReply = useCallback(() => {
    setLive("");
    setGenerationId(undefined);
    generationRef.current = undefined;
  }, []);

  function clearScroll() {
    setScrollTurn(undefined);
  }

  function cancel() {
    controller.current?.abort();
  }

  async function send({ conversation, model, reasoning, content, onStart, onError }: ChatTurn) {
    const operation = new AbortController();
    controller.current = operation;
    streamingRef.current = true;
    setStreaming(true);
    setStreamModel(model);
    try {
      const response = await fetch("/api/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        signal: operation.signal,
        body: JSON.stringify({
          conversation_id: conversation.id,
          version: conversation.version,
          request_id: crypto.randomUUID(),
          model,
          reasoning,
          content,
        }),
      });
      if (!response.ok) {
        const body = await response.json();
        throw new RequestError(body.error, response.status);
      }
      if (!response.body) throw new Error("No response stream was returned.");
      for await (const raw of readSSE(response.body)) {
        const event: TurnEvent = JSON.parse(raw);
        if (event.type === "start") {
          generationRef.current = event.generation_id;
          setGenerationId(event.generation_id);
          setScrollTurn({ generationId: event.generation_id, responseStarted: false });
          onStart(event.version);
        } else if (event.type === "delta") {
          setLive((text) => text + event.text);
          if (event.text.trim()) {
            setScrollTurn((turn) =>
              turn && !turn.responseStarted ? { ...turn, responseStarted: true } : turn,
            );
          }
        } else if (event.type === "error") {
          onError(event.message);
        }
      }
    } finally {
      streamingRef.current = false;
      setStreaming(false);
      controller.current = null;
    }
  }

  return {
    streaming,
    streamingRef,
    live,
    streamModel,
    generationId,
    generationRef,
    scrollTurn,
    send,
    cancel,
    clearReply,
    clearScroll,
  };
}
