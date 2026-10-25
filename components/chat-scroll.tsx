"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export type TurnScroll = {
  generationId: string;
  responseStarted: boolean;
  userMessageId?: string;
};

export function ChatScroll({
  children,
  enabled,
  turn,
}: {
  children: ReactNode;
  enabled: boolean;
  turn?: TurnScroll;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ above: false, below: false });
  const positioned = useRef({ generationId: "", user: false, thinking: false, assistant: false });

  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element || !enabled || !turn) return;
    element.style.setProperty("--chat-viewport-height", `${element.clientHeight}px`);
    if (positioned.current.generationId !== turn.generationId) {
      positioned.current = {
        generationId: turn.generationId,
        user: false,
        thinking: false,
        assistant: false,
      };
    }
    // Wait for the saved user message before positioning either side of the turn:
    // the first streamed text can arrive before the start-of-turn refresh.
    if (!turn.userMessageId) return;
    const user = element.querySelector<HTMLElement>(
      `[data-message-id="${turn.userMessageId}"] .message-content`,
    );
    if (!user) return;
    const viewport = element.getBoundingClientRect();
    if (!positioned.current.user) {
      element.scrollTo({
        top: element.scrollTop + user.getBoundingClientRect().bottom - viewport.bottom + 16,
        behavior: "instant",
      });
      positioned.current.user = true;
    }
    if (!turn.responseStarted && !positioned.current.thinking) {
      const thinking = element.querySelector<HTMLElement>(
        `[data-generation-id="${turn.generationId}"] .thinking`,
      );
      if (thinking) {
        // Reveal the waiting indicator along with the end of the user's text.
        // This is separate from the once-only move to the first answer line.
        element.scrollTo({
          top: element.scrollTop + thinking.getBoundingClientRect().bottom - viewport.bottom + 16,
          behavior: "instant",
        });
        positioned.current.thinking = true;
      }
    }
    if (turn.responseStarted && !positioned.current.assistant) {
      const reply = element.querySelector<HTMLElement>(
        `[data-generation-id="${turn.generationId}"] .message-content`,
      );
      if (!reply) return;
      const firstLine = reply.firstElementChild ?? reply;
      element.scrollTo({
        top: element.scrollTop + firstLine.getBoundingClientRect().top - viewport.top - 16,
        behavior: "instant",
      });
      positioned.current.assistant = true;
    }
  }, [children, enabled, turn]);

  useEffect(() => {
    const element = scroll.current;
    const contents = content.current;
    if (!element || !contents || !enabled) return;

    const update = () => {
      element.style.setProperty("--chat-viewport-height", `${element.clientHeight}px`);
      // Allow for fractional scroll positions and rounding at either edge.
      const above = element.scrollTop > 2;
      const below = element.scrollHeight - element.clientHeight - element.scrollTop > 2;
      setEdges((previous) =>
        previous.above === above && previous.below === below ? previous : { above, below },
      );
    };
    update();
    element.addEventListener("scroll", update, { passive: true });
    // Streaming text, font changes and the growing composer can all move the edges.
    const observer = new ResizeObserver(update);
    observer.observe(element);
    observer.observe(contents);
    return () => {
      element.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [enabled]);

  function jump(bottom: boolean) {
    const element = scroll.current;
    if (!element) return;
    element.scrollTo({
      top: bottom ? element.scrollHeight : 0,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }

  return (
    <div className="chat-viewport">
      <div className="chat-scroll" ref={scroll}>
        <div className="chat-scroll-content" ref={content}>
          {children}
        </div>
      </div>
      {enabled && edges.above && (
        <button
          type="button"
          className="chat-jump chat-jump-top"
          aria-label="Scroll to top"
          title="Scroll to top"
          onClick={() => jump(false)}
        >
          <ArrowUp size={18} aria-hidden="true" />
        </button>
      )}
      {enabled && edges.below && (
        <button
          type="button"
          className="chat-jump chat-jump-bottom"
          aria-label="Scroll to bottom"
          title="Scroll to bottom"
          onClick={() => jump(true)}
        >
          <ArrowDown size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
