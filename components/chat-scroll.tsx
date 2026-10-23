"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

export function ChatScroll({ children, enabled }: { children: ReactNode; enabled: boolean }) {
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ above: false, below: false });

  useEffect(() => {
    const element = scroll.current;
    const contents = content.current;
    if (!element || !contents || !enabled) return;

    const update = () => {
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
