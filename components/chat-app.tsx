"use client";

import { costTotal, money, readSSE } from "@/lib/core";
import {
  DEFAULT_MODEL,
  modelFor,
  MODELS,
  MODEL_PRICE_DESCRIPTION,
  reasoningOptionsFor,
  type ReasoningOption,
} from "@/lib/models";
import { EMPTY, type Message, type Prompt, type State } from "@/lib/types";
import {
  ArrowDownToLine,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  History,
  Leaf,
  Library,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Square,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChatScroll, type TurnScroll } from "./chat-scroll";
import { Markdown } from "./markdown";

type View = "chat" | "prompts" | "prompt-edit" | "settings";
type Gate = "loading" | "login" | "ready" | "recovery";
class RequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
async function request(path: string, body?: unknown) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = await res.json();
  if (!res.ok) throw new RequestError(data.error ?? "Something went wrong.", res.status);
  return data;
}
function download(name: string, data: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand">
      <span className="brand-mark">
        <BookOpen size={20} strokeWidth={1.6} />
      </span>
      {!compact && (
        <span>
          MultiChat<span className="brand-dot">.</span>
        </span>
      )}
    </div>
  );
}

export default function ChatApp() {
  const [gate, setGate] = useState<Gate>("loading");
  const [data, setData] = useState<State>(EMPTY);
  const [view, setView] = useState<View>("chat");
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState("");
  const [{ model, reasoning }, setModelSettings] = useState(() => ({
    model: DEFAULT_MODEL,
    reasoning: reasoningOptionsFor(DEFAULT_MODEL)[0],
  }));
  function setModel(value: string) {
    setModelSettings((current) =>
      current.model === value
        ? current
        : { model: value, reasoning: reasoningOptionsFor(value)[0] },
    );
  }
  const [promptId, setPromptId] = useState<string>();
  const [sidebar, setSidebar] = useState(false);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [live, setLive] = useState("");
  const [streamModel, setStreamModel] = useState<string>(DEFAULT_MODEL);
  const [generationId, setGenerationId] = useState<string>();
  const [scrollTurn, setScrollTurn] = useState<TurnScroll>();
  const [dashboard, setDashboard] = useState("https://supabase.com/dashboard");
  const [configured, setConfigured] = useState(true);
  const [editing, setEditing] = useState<string>();
  const [messageEdit, setMessageEdit] = useState<{
    id: string;
    conversationId: string;
    version: number;
    content: string;
  }>();
  const [confirm, setConfirm] = useState<{
    text: string;
    run: () => void;
  } | null>(null);
  const [fontSize, setFontSize] = useState("normal");
  const controller = useRef<AbortController | null>(null);
  const selectedRef = useRef(selected);
  const generationRef = useRef<string | undefined>(undefined);
  const streamingRef = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const sequence = useRef(0);
  const conversation = data.conversations.find((c) => c.id === selected);
  const currentPrompt = data.prompts.find((p) => p.id === (conversation?.prompt_id ?? promptId));
  const visibleMessages = data.messages.filter((m) => m.conversation_id === selected);
  const scrollReply = visibleMessages.find(
    (m) => m.role === "assistant" && m.generation_id === scrollTurn?.generationId,
  );
  const scrollUser = scrollReply
    ? visibleMessages.filter((m) => m.role === "user" && m.seq < scrollReply.seq).at(-1)
    : undefined;
  const total = costTotal(data.usage, data.generations, selected);
  const hasActive = !!data.generations.find(
    (g) =>
      g.conversation_id === selected &&
      g.purpose !== "title" &&
      ["pending", "streaming"].includes(g.status),
  );
  const problem = useCallback((e: unknown) => {
    const message = e instanceof Error ? e.message : "Something went wrong.";
    setError(message);
    if (e instanceof RequestError) {
      if (e.status === 401) {
        setData(EMPTY);
        setGate("login");
      } else if (e.status === 503) setNotice("Connection unavailable. Your draft is still here.");
    }
  }, []);
  const load = useCallback(
    async (id?: string, initial = false) => {
      const tick = ++sequence.current;
      try {
        const state = await request("/api/data" + (id ? "?conversation_id=" + id : ""));
        if (tick !== sequence.current) return;
        setData(state);
        // Replace the live reply and its saved copy in the same render. Clearing
        // it before this request finishes collapses the page and clamps scrolling.
        // Keep the live text available if a refresh fails.
        if (!streamingRef.current) {
          setLive("");
          setGenerationId(undefined);
          generationRef.current = undefined;
        }
        setGate("ready");
        setError("");
        if (initial) setPromptId(state.prompts.find((p: Prompt) => !p.archived)?.id);
      } catch (e) {
        if (tick !== sequence.current) return;
        if (e instanceof RequestError && e.status === 401) {
          setData(EMPTY);
          setGate("login");
        } else if (initial) {
          setGate("recovery");
          setError(e instanceof Error ? e.message : "Connection unavailable.");
        } else problem(e);
      }
    },
    [problem],
  );
  const loginReady = useCallback(() => {
    void load(selectedRef.current, true);
  }, [load]);
  useEffect(() => {
    request("/api/health")
      .then((h) => {
        setDashboard(h.dashboard);
        setConfigured(h.configured);
      })
      .catch(() => {});
    const chatId = new URL(window.location.href).searchParams.get("chat");
    const initialId = chatId && /^[0-9a-f-]{36}$/i.test(chatId) ? chatId : undefined;
    if (initialId) {
      setSelected(initialId);
      selectedRef.current = initialId;
    }
    void load(initialId, true);
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production")
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    const stored = localStorage.getItem("multichat-font-size");
    if (stored) setFontSize(stored);
  }, [load]);
  useEffect(() => {
    selectedRef.current = selected;
    if (gate === "ready") {
      const url = new URL(window.location.href);
      if (selected) url.searchParams.set("chat", selected);
      else url.searchParams.delete("chat");
      window.history.replaceState(null, "", url);
    }
  }, [selected, gate]);
  useEffect(() => {
    if (conversation) setModel(conversation.model);
  }, [conversation?.id, conversation?.model]);
  useEffect(() => {
    if (messageEdit && !data.messages.some((m) => m.id === messageEdit.id)) {
      setMessageEdit(undefined);
      setNotice("That message was removed on another device.");
    }
  }, [data.messages, messageEdit]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible" && !streamingRef.current)
        void load(selectedRef.current);
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [load]);
  useEffect(() => {
    if (!hasActive || streaming) return;
    const timer = setInterval(() => void load(selectedRef.current), 5000);
    return () => clearInterval(timer);
  }, [hasActive, streaming, load]);
  useEffect(() => {
    if (gate === "ready" && !streaming) {
      request("/api/reconcile", {})
        .then((r) => {
          if (r.reconciled) void load(selectedRef.current);
        })
        .catch(() => {});
    }
  }, [gate, streaming, load]);
  useEffect(() => {
    if (textarea.current) {
      textarea.current.style.height = "auto";
      textarea.current.style.height = Math.min(textarea.current.scrollHeight, 180) + "px";
    }
  }, [draft]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(t);
  }, [notice]);
  async function mutate(body: unknown, reload = true) {
    setBusy(true);
    setError("");
    try {
      const result = await request("/api/data", body);
      if (reload) await load(selectedRef.current);
      return result;
    } catch (e) {
      if (e instanceof RequestError && e.status === 409) await load(selectedRef.current);
      problem(e);
      throw e;
    } finally {
      setBusy(false);
    }
  }
  function choose(id?: string) {
    if (streaming) {
      setNotice("Stop the current response before changing conversations.");
      return;
    }
    setSelected(id);
    setMessageEdit(undefined);
    selectedRef.current = id;
    setView("chat");
    setSidebar(false);
    setDraft("");
    setLive("");
    setGenerationId(undefined);
    generationRef.current = undefined;
    setScrollTurn(undefined);
    void load(id);
    if (!id) setModel(DEFAULT_MODEL);
  }
  function newChat(p?: Prompt) {
    if (streaming) {
      setNotice("Stop the current response before starting another conversation.");
      return;
    }
    choose();
    if (p) {
      setPromptId(p.id);
      setDraft(p.starter);
    } else if (currentPrompt && !currentPrompt.archived) {
      setPromptId(currentPrompt.id);
      setDraft(currentPrompt.starter);
    }
    setTimeout(() => textarea.current?.focus(), 0);
  }
  async function changeModel(value: string) {
    setModel(value);
    if (conversation) {
      try {
        await mutate({
          action: "conversation_update",
          conversation_id: conversation.id,
          version: conversation.version,
          model: value,
        });
      } catch {}
    }
  }
  async function changePrompt(value: string) {
    if (conversation) {
      try {
        await mutate({
          action: "conversation_update",
          conversation_id: conversation.id,
          version: conversation.version,
          prompt_id: value,
        });
      } catch {}
    } else {
      setPromptId(value);
      const p = data.prompts.find((p) => p.id === value);
      if (!draft) setDraft(p?.starter ?? "");
    }
  }
  async function send(regenerate = false) {
    if (streaming || busy || hasActive || messageEdit || (!regenerate && !draft.trim())) return;
    if (!modelFor(model)) {
      setError("Choose a configured model.");
      return;
    }
    setError("");
    let c = conversation;
    let accepted = false;
    const content = draft.trim();
    const originalDraft = draft;
    setBusy(true);
    setLive("");
    setGenerationId(undefined);
    generationRef.current = undefined;
    setScrollTurn(undefined);
    try {
      if (!c) {
        if (!currentPrompt) throw new Error("Choose a prompt first.");
        c = await request("/api/data", {
          action: "conversation_create",
          prompt_id: currentPrompt.id,
          model,
        });
        setSelected(c!.id);
        selectedRef.current = c!.id;
      }
      controller.current = new AbortController();
      setStreamModel(model);
      setStreaming(true);
      streamingRef.current = true;
      setBusy(false);
      const res = await fetch("/api/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        signal: controller.current.signal,
        body: JSON.stringify({
          conversation_id: c!.id,
          version: c!.version,
          request_id: crypto.randomUUID(),
          model,
          reasoning,
          ...(!regenerate ? { content } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.json();
        throw new RequestError(body.error, res.status);
      }
      if (!res.body) throw new Error("No response stream was returned.");
      for await (const raw of readSSE(res.body)) {
        const event = JSON.parse(raw);
        if (event.type === "start") {
          setData((s) => ({
            ...s,
            conversations: s.conversations.map((x) =>
              x.id === c!.id ? { ...x, version: event.version } : x,
            ),
          }));
          accepted = true;
          generationRef.current = event.generation_id;
          setGenerationId(event.generation_id);
          setScrollTurn({ generationId: event.generation_id, responseStarted: false });
          setDraft("");
          void load(c!.id);
        }
        if (event.type === "delta") {
          setLive((s) => s + event.text);
          if (event.text.trim()) {
            setScrollTurn((turn) =>
              turn && !turn.responseStarted ? { ...turn, responseStarted: true } : turn,
            );
          }
        }
        if (event.type === "error") setError(event.message);
      }
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError")
        setNotice("Response stopped. Refreshing saved text…");
      else problem(e);
      if (!accepted) setDraft(originalDraft);
    } finally {
      setBusy(false);
      setStreaming(false);
      streamingRef.current = false;
      controller.current = null;
      await load(selectedRef.current);
    }
  }
  async function stop() {
    const id =
      generationRef.current ??
      data.generations.find(
        (g) =>
          g.conversation_id === selected &&
          g.purpose !== "title" &&
          ["pending", "streaming"].includes(g.status),
      )?.id;
    try {
      if (id) await request("/api/data", { action: "cancel", generation_id: id });
    } catch (e) {
      problem(e);
    }
    controller.current?.abort();
    if (!streaming) await load(selectedRef.current);
  }
  async function rewind(message: Message) {
    if (!conversation) return;
    setConfirm({
      text: "Keep this message and discard everything after it? Spending already incurred will remain in the total.",
      run: () => {
        setConfirm(null);
        setMessageEdit(undefined);
        controller.current?.abort();
        void mutate({
          action: "rewind",
          conversation_id: conversation.id,
          version: conversation.version,
          message_id: message.id,
        }).catch(() => {});
      },
    });
  }
  async function saveMessageEdit() {
    if (!messageEdit || busy || streaming || hasActive) return;
    try {
      await mutate({
        action: "message_edit",
        conversation_id: messageEdit.conversationId,
        version: messageEdit.version,
        message_id: messageEdit.id,
        content: messageEdit.content,
      });
      setMessageEdit(undefined);
      setScrollTurn(undefined);
      setNotice("Message updated. Later messages were removed.");
    } catch {
      // Keep the edit available when saving fails, including a stale-version conflict.
    }
  }
  async function logout() {
    try {
      await request("/api/auth", { action: "logout" });
    } catch {}
    controller.current?.abort();
    setData(EMPTY);
    setMessageEdit(undefined);
    setDraft("");
    setSelected(undefined);
    setGate("login");
  }
  function exportMarkdown() {
    if (!conversation) return;
    const text =
      "# " +
      conversation.title +
      "\n\n" +
      visibleMessages
        .map(
          (m) =>
            "## " +
            (m.role === "user"
              ? "You"
              : (data.generations.find((g) => g.id === m.generation_id)?.model ?? "Assistant")) +
            "\n\n" +
            m.content,
        )
        .join("\n\n");
    download(
      conversation.title.replace(/[^a-z0-9]/gi, "-").slice(0, 60) + ".md",
      text,
      "text/markdown",
    );
  }

  if (gate === "loading")
    return (
      <main className="gate">
        <Brand />
        <LoaderCircle className="spin" size={24} />
        <p>Opening your notebook…</p>
      </main>
    );
  if (gate === "login")
    return <Login onReady={loginReady} dashboard={dashboard} configured={configured} />;
  if (gate === "recovery")
    return (
      <main className="gate">
        <Brand />
        <div className="gate-card">
          <span className="eyebrow">CONNECTION PAUSED</span>
          <h1>A moment to reconnect.</h1>
          <p>
            {error || "Your database is unavailable. It may be paused or temporarily unreachable."}
          </p>
          <p>
            If the project is paused, select <strong>Resume project</strong> in Supabase, then retry
            here.
          </p>
          <a className="primary button" href={dashboard} target="_blank" rel="noopener noreferrer">
            Open Supabase dashboard <ArrowUpRight size={16} />
          </a>
          <button className="secondary" onClick={() => void load(undefined, true)}>
            <RefreshCw size={15} /> Retry connection
          </button>
        </div>
      </main>
    );

  return (
    <div className={"app font-" + fontSize}>
      {sidebar && (
        <button
          aria-label="Close navigation"
          className="sidebar-shade"
          onClick={() => setSidebar(false)}
        />
      )}
      <aside className={"sidebar " + (sidebar ? "open" : "")}>
        <div className="sidebar-top">
          <Brand />
          <button
            className="icon mobile-close"
            aria-label="Close navigation"
            onClick={() => setSidebar(false)}
          >
            <PanelLeftClose size={18} />
          </button>
        </div>
        <button className="new-chat" onClick={() => newChat()}>
          <Plus size={18} /> New conversation <span>↗</span>
        </button>
        <div className="search">
          <Search size={15} />
          <input
            aria-label="Search conversations"
            placeholder="Find a conversation"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="sidebar-label">
          YOUR CONVERSATIONS <span>{data.conversations.length}</span>
        </div>
        <nav className="conversation-list" aria-label="Conversations">
          {data.conversations
            .filter((c) => c.title.toLowerCase().includes(search.toLowerCase()))
            .map((c) => (
              <button
                key={c.id}
                className={
                  "conversation-link " + (selected === c.id && view === "chat" ? "active" : "")
                }
                onClick={() => choose(c.id)}
              >
                <MessageSquare size={15} />
                <span>{c.title}</span>
              </button>
            ))}
          {!data.conversations.length && (
            <p className="empty-sidebar">
              Good conversations start
              <br />
              with a little curiosity.
            </p>
          )}
        </nav>
        <div className="sidebar-bottom">
          <button
            className={
              view === "prompts" || view === "prompt-edit" ? "nav-item active" : "nav-item"
            }
            onClick={() => {
              setView("prompts");
              setSidebar(false);
            }}
          >
            <Library size={18} /> Prompt library{" "}
            <span>{data.prompts.filter((p) => !p.archived).length}</span>
          </button>
          <button
            className={view === "settings" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setView("settings");
              setSidebar(false);
            }}
          >
            <Settings size={17} /> Settings & usage
          </button>
          <div className="owner">
            <span className="avatar">T</span>
            <div>
              <strong>Your private space</strong>
              <small>
                <span className="status-dot" /> Connected securely
              </small>
            </div>
            <LockKeyhole size={14} />
          </div>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="breadcrumbs">
            <button
              className="icon mobile-menu"
              aria-label="Open navigation"
              onClick={() => setSidebar(true)}
            >
              <Menu size={20} />
            </button>
            <ChevronRight size={13} />
            <span>
              {view === "prompts"
                ? "Prompt library"
                : view === "prompt-edit"
                  ? editing
                    ? "Edit prompt"
                    : "New prompt"
                  : view === "settings"
                    ? "Settings & usage"
                    : (conversation?.title ?? "New conversation")}
            </span>
          </div>
          <div className="header-actions">
            {view === "chat" && conversation && (
              <>
                <span className="spend">
                  {money(total.amount)}
                  {total.pending ? " + pending" : ""}
                </span>
                <button
                  className="icon"
                  title="Export conversation as Markdown"
                  aria-label="Export conversation as Markdown"
                  onClick={exportMarkdown}
                >
                  <Download size={17} />
                </button>
              </>
            )}
            <span className="private">
              <LockKeyhole size={12} /> Only you
            </span>
          </div>
        </header>
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button className="text-button" onClick={() => void load(selectedRef.current)}>
              Refresh
            </button>
            <a href={dashboard} target="_blank" rel="noopener noreferrer">
              Dashboard ↗
            </a>
            <button className="icon" aria-label="Dismiss error" onClick={() => setError("")}>
              <X size={14} />
            </button>
          </div>
        )}
        {view === "prompts" ? (
          <PromptLibrary
            data={data}
            onEdit={(id) => {
              setEditing(id);
              setView("prompt-edit");
            }}
          />
        ) : view === "prompt-edit" ? (
          <PromptEditor
            key={editing ?? "new"}
            data={data}
            editing={editing}
            onBack={() => setView("prompts")}
            busy={busy}
            onSave={async (body) => {
              const p = await mutate({ action: "prompt_save", ...body });
              setEditing(p.id);
              setNotice("Prompt saved. Linked conversations will use it on their next turn.");
              return p;
            }}
            onArchive={async (p) => {
              await mutate({
                action: "prompt_archive",
                id: p.id,
                archived: !p.archived,
              });
            }}
            onStart={newChat}
          />
        ) : view === "settings" ? (
          <SettingsView
            data={data}
            dashboard={dashboard}
            fontSize={fontSize}
            setFontSize={(v) => {
              setFontSize(v);
              localStorage.setItem("multichat-font-size", v);
            }}
            onLogout={logout}
            onError={problem}
            onImport={async (value) => {
              await mutate(value);
              setNotice("Backup imported as new prompts and conversations.");
            }}
            onReconcile={async () => {
              await request("/api/reconcile", {});
              await load(selectedRef.current);
              setNotice("Usage refreshed. Unavailable charges remain pending.");
            }}
          />
        ) : (
          <>
            <ChatScroll
              enabled={!!conversation}
              turn={scrollTurn && { ...scrollTurn, userMessageId: scrollUser?.id }}
            >
              {!conversation ? (
                <div className="welcome">
                  <h1>Choose a prompt</h1>
                  <p>Set the tone for your next conversation.</p>
                  <div className="prompt-cards">
                    {data.prompts
                      .filter((p) => !p.archived)
                      .map((p, i) => (
                        <button
                          key={p.id}
                          className={"prompt-card " + (promptId === p.id ? "selected" : "")}
                          onClick={() => {
                            setPromptId(p.id);
                            setDraft(p.starter);
                            textarea.current?.focus();
                          }}
                        >
                          <span className="card-icon">
                            {i === 0 ? (
                              <MessageSquare size={20} />
                            ) : i === 1 ? (
                              <Leaf size={20} />
                            ) : (
                              <FileText size={20} />
                            )}
                          </span>
                          <strong>{p.title}</strong>
                          <span>
                            {p.instructions.slice(0, 85)}
                            {p.instructions.length > 85 ? "…" : ""}
                          </span>
                          <ArrowUpRight className="card-arrow" size={16} />
                        </button>
                      ))}
                  </div>
                  <button className="library-link" onClick={() => setView("prompts")}>
                    Make it your own in the prompt library <ArrowUpRight size={14} />
                  </button>
                </div>
              ) : (
                <div className="messages">
                  <div className="conversation-heading">
                    <span className="eyebrow">A CONVERSATION WITH POSSIBILITIES</span>
                    <h1>{conversation.title}</h1>
                    <span>
                      {currentPrompt?.title} <span className="dot-separator">·</span> Live prompt,
                      version {currentPrompt?.version}
                    </span>
                  </div>
                  {visibleMessages
                    .filter((m) => m.generation_id !== generationId)
                    .map((m) => {
                      const g = data.generations.find((g) => g.id === m.generation_id);
                      const usage = data.usage.find((u) => u.generation_id === m.generation_id);
                      const cumulative = g
                        ? costTotal(data.usage, data.generations, conversation.id, g.created_at)
                        : null;
                      return (
                        <article
                          key={m.id}
                          className={"message " + m.role}
                          data-message-id={m.id}
                          data-generation-id={m.generation_id ?? undefined}
                          data-scroll-reply={
                            scrollTurn?.responseStarted &&
                            m.generation_id === scrollTurn.generationId
                          }
                        >
                          <div className="message-label">
                            {m.role === "user" ? (
                              <>
                                <span className="message-avatar">T</span>You
                              </>
                            ) : (
                              <>
                                <span className="assistant-avatar">
                                  <BookOpen size={14} />
                                </span>
                                {modelFor(g?.model ?? "")?.name ?? g?.model ?? "Assistant"}
                              </>
                            )}
                            <span className="message-tools">
                              <button
                                className="icon"
                                title="Copy message"
                                aria-label="Copy message"
                                onClick={() => {
                                  navigator.clipboard
                                    .writeText(m.content)
                                    .then(() => setNotice("Message copied."))
                                    .catch(() =>
                                      setNotice(
                                        "Clipboard unavailable. Select the text to copy it.",
                                      ),
                                    );
                                }}
                              >
                                <Copy size={14} />
                              </button>
                              <button
                                className="icon"
                                title="Keep through this message"
                                aria-label="Keep through this message"
                                disabled={busy}
                                onClick={() => void rewind(m)}
                              >
                                <RotateCcw size={14} />
                              </button>
                              {m.role === "user" && (
                                <button
                                  className="icon"
                                  title="Edit message"
                                  aria-label="Edit message"
                                  disabled={busy || streaming || hasActive}
                                  onClick={() => {
                                    if (!conversation) return;
                                    setMessageEdit({
                                      id: m.id,
                                      conversationId: conversation.id,
                                      version: conversation.version,
                                      content: m.content,
                                    });
                                  }}
                                >
                                  <Pencil size={14} />
                                </button>
                              )}
                            </span>
                          </div>
                          {messageEdit?.id === m.id ? (
                            <form
                              className="message-editor"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void saveMessageEdit();
                              }}
                            >
                              <label htmlFor="edited-message">Edit message</label>
                              <textarea
                                id="edited-message"
                                autoFocus
                                rows={5}
                                maxLength={100000}
                                value={messageEdit.content}
                                disabled={busy}
                                onChange={(e) =>
                                  setMessageEdit({ ...messageEdit, content: e.target.value })
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Escape" && !busy) setMessageEdit(undefined);
                                }}
                                aria-describedby="message-edit-help"
                              />
                              <p id="message-edit-help">
                                Saving removes all later messages from this conversation and its
                                context. Spending already incurred stays in the total.
                              </p>
                              <div className="message-editor-actions">
                                <button
                                  className="secondary"
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setMessageEdit(undefined)}
                                >
                                  Cancel
                                </button>
                                <button
                                  className="primary"
                                  type="submit"
                                  disabled={
                                    busy || streaming || hasActive || !messageEdit.content.trim()
                                  }
                                >
                                  Save changes
                                </button>
                              </div>
                            </form>
                          ) : (
                            <div className="message-content">
                              {m.role === "user" ? (
                                <p>{m.content}</p>
                              ) : m.content ? (
                                <Markdown>{m.content}</Markdown>
                              ) : (
                                <span className="muted">
                                  {g?.status === "pending" || g?.status === "streaming"
                                    ? "Response in progress…"
                                    : "No response text was saved."}
                                </span>
                              )}
                            </div>
                          )}
                          {m.role === "assistant" && (
                            <div className="turn-footer">
                              <span>
                                {usage?.cost != null
                                  ? `This turn ${money(usage.cost)}`
                                  : "Cost pending"}
                              </span>
                              <span>·</span>
                              <span>
                                Conversation so far {money(cumulative?.amount ?? "0")}
                                {cumulative?.pending ? " + pending" : ""}
                              </span>
                              <span>·</span>
                              <span>
                                Prompt v
                                {data.revisions.find((r) => r.id === g?.prompt_revision_id)
                                  ?.version ?? "?"}
                              </span>
                              {g && g.status !== "completed" && (
                                <span className="turn-status">{g.status}</span>
                              )}
                            </div>
                          )}
                          {g?.error && <p className="turn-error">{g.error}</p>}
                        </article>
                      );
                    })}
                  {(streaming || generationId) && (
                    <article
                      className="message assistant"
                      data-generation-id={generationId}
                      data-scroll-reply={scrollTurn?.responseStarted}
                    >
                      <div className="message-label">
                        <span className="assistant-avatar">
                          <BookOpen size={14} />
                        </span>
                        {modelFor(streamModel)?.name}
                        {streaming && <LoaderCircle size={13} className="spin" />}
                      </div>
                      <div className="message-content live-response">
                        {live ? (
                          <Markdown>{live}</Markdown>
                        ) : (
                          <span className="thinking">
                            Thinking<span>…</span>
                          </span>
                        )}
                      </div>
                      <div className="turn-footer">Cost pending</div>
                    </article>
                  )}
                  {!streaming && visibleMessages.at(-1)?.role === "user" && (
                    <button
                      className="secondary regenerate"
                      disabled={busy || hasActive || !!messageEdit}
                      onClick={() => void send(true)}
                    >
                      <RefreshCw size={15} /> Generate a response
                    </button>
                  )}
                  {!streaming && hasActive && (
                    <button className="secondary" onClick={() => void stop()}>
                      <Square size={13} /> Stop response in progress
                    </button>
                  )}
                  {!streaming &&
                    visibleMessages.at(-1)?.role === "assistant" &&
                    ["failed", "interrupted", "cancelled"].includes(
                      data.generations.find((g) => g.id === visibleMessages.at(-1)?.generation_id)
                        ?.status ?? "",
                    ) && (
                      <p className="retry-hint">
                        To try again, rewind to the preceding user message, then generate a
                        response.
                      </p>
                    )}
                </div>
              )}
            </ChatScroll>
            <div className="composer-area" hidden={!!messageEdit}>
              <div className="composer">
                <textarea
                  ref={textarea}
                  aria-label="Message"
                  placeholder={
                    conversation
                      ? "Keep the conversation going…"
                      : "Ask a question. Follow a thought."
                  }
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  rows={2}
                  maxLength={100000}
                />
                <div className="composer-toolbar">
                  <div className="model-controls">
                    <label className="select-label model-select">
                      <select
                        aria-label="Model"
                        title={MODEL_PRICE_DESCRIPTION}
                        value={model}
                        onChange={(e) => void changeModel(e.target.value)}
                        disabled={busy || (streaming && !generationId)}
                      >
                        {!modelFor(model) && <option value={model}>{model} (unavailable)</option>}
                        {MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} · ${m.estimatedPricePerMillion.toFixed(2)}/Mtok
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={13} />
                    </label>
                    <label className="select-label reasoning-select">
                      <select
                        aria-label="Reasoning"
                        value={reasoning}
                        onChange={(e) =>
                          setModelSettings((current) => ({
                            ...current,
                            reasoning: e.target.value as ReasoningOption,
                          }))
                        }
                        disabled={busy || (streaming && !generationId) || !modelFor(model)}
                      >
                        {reasoningOptionsFor(model).map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                      <ChevronDown size={13} />
                    </label>
                  </div>
                  <div className="send-group">
                    <span className="shortcut">⌘ ↵</span>
                    {streaming || hasActive ? (
                      <button
                        className="send stop"
                        aria-label="Stop response"
                        onClick={() => void stop()}
                      >
                        <Square size={16} fill="currentColor" />
                      </button>
                    ) : (
                      <button
                        className="send"
                        aria-label="Send message"
                        disabled={busy || !!messageEdit || !draft.trim() || !currentPrompt}
                        onClick={() => void send()}
                      >
                        {busy ? <LoaderCircle size={19} className="spin" /> : <ArrowUp size={21} />}
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <div className="composer-caption">
                <div className="prompt-picker">
                  <FileText size={12} />
                  <select
                    aria-label="Conversation prompt"
                    value={currentPrompt?.id ?? ""}
                    onChange={(e) => void changePrompt(e.target.value)}
                    disabled={busy || streaming || hasActive}
                  >
                    {!currentPrompt && <option value="">Choose a prompt</option>}
                    {data.prompts
                      .filter((p) => !p.archived || p.id === currentPrompt?.id)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                          {p.archived ? " (archived)" : ""}
                        </option>
                      ))}
                  </select>
                  <button
                    title="Edit live prompt"
                    aria-label="Edit live prompt"
                    onClick={() => {
                      setEditing(currentPrompt?.id);
                      setView("prompt-edit");
                    }}
                  >
                    Edit <ArrowUpRight size={11} />
                  </button>
                </div>
                <span>Private by design. Powered by OpenRouter.</span>
              </div>
            </div>
          </>
        )}
      </main>
      {notice && (
        <div role="status" className="toast">
          <Check size={15} />
          {notice}
          <button aria-label="Dismiss notification" className="icon" onClick={() => setNotice("")}>
            <X size={13} />
          </button>
        </div>
      )}
      {confirm && (
        <div className="modal-shade">
          <div className="modal" role="dialog" aria-modal="true" aria-label="Confirm rewind">
            <RotateCcw size={25} />
            <h2>Rewind this conversation?</h2>
            <p>{confirm.text}</p>
            <div className="modal-actions">
              <button className="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button className="primary" onClick={confirm.run}>
                Rewind
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Login({
  onReady,
  dashboard,
  configured,
}: {
  onReady: () => void;
  dashboard: string;
  configured: boolean;
}) {
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [handoff, setHandoff] = useState(false);
  const [manual, setManual] = useState(false);
  const [checking, setChecking] = useState(false);
  const [method, setMethod] = useState<"email" | "google">("email");
  const busyRef = useRef(false);
  const checkRef = useRef<() => Promise<void>>(async () => {});
  // Claiming consumes a handoff once. Effect restarts must share the request,
  // including React's development setup/cleanup cycle on a fresh page load.
  const claimRef = useRef<ReturnType<typeof request> | null>(null);
  useEffect(() => {
    if (new URL(window.location.href).searchParams.has("auth_error"))
      setError("Sign-in could not be verified. Please start again.");
  }, []);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let failures = 0;
    const queue = (delay = 1500) => {
      clearTimeout(timer);
      timer = setTimeout(() => void check(), delay);
    };
    async function check() {
      if (disposed || inFlight || document.visibilityState === "hidden") return;
      if (busyRef.current) {
        queue();
        return;
      }
      clearTimeout(timer);
      inFlight = true;
      setChecking(true);
      try {
        const result = await (claimRef.current ??= request("/api/auth/handoff", {}));
        if (disposed) return;
        failures = 0;
        if (result.status === "ready") {
          onReady();
          return;
        }
        if (result.status === "pending") {
          setSent(true);
          setHandoff(true);
          setMethod(result.method === "google" ? "google" : "email");
          if (result.email) setEmail(result.email);
          queue();
        } else if (sent) {
          setHandoff(false);
          setError("This sign-in request expired. Start again to sign in.");
        }
      } catch {
        if (!disposed && sent) {
          failures++;
          if (failures <= 3) queue(2500);
          else
            setError(
              "Could not check sign-in. Return here when connected and choose Check sign-in.",
            );
        }
      } finally {
        claimRef.current = null;
        inFlight = false;
        if (!disposed) setChecking(false);
      }
    }
    const foreground = () => {
      if (document.visibilityState === "visible") void check();
    };
    checkRef.current = check;
    void check();
    document.addEventListener("visibilitychange", foreground);
    window.addEventListener("focus", foreground);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", foreground);
      window.removeEventListener("focus", foreground);
    };
  }, [sent, onReady]);
  async function submit() {
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await request("/api/auth", {
        action: sent ? "verify" : "send",
        email,
        ...(sent ? { token } : {}),
      });
      if (sent) onReady();
      else {
        setMethod("email");
        setHandoff(!!result.handoff);
        setManual(false);
        setSent(true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not sign in.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function google() {
    if (busyRef.current) return;
    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await request("/api/auth", { action: "google" });
      setMethod("google");
      setManual(false);
      setHandoff(true);
      setSent(true);
      if (popup) popup.location.replace(result.url);
      else window.location.assign(result.url);
    } catch (e) {
      popup?.close();
      setError(e instanceof Error ? e.message : "Google sign-in could not start.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  async function reset() {
    busyRef.current = true;
    setBusy(true);
    try {
      await request("/api/auth", { action: "cancel_signin" });
      setSent(false);
      setHandoff(false);
      setMethod("email");
      setToken("");
      setManual(false);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reset sign-in.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <div className="login-brand">
        <Brand />
      </div>
      <section className="login-story">
        <span className="eyebrow">YOUR PRIVATE AI NOTEBOOK</span>
        <h1>
          A place for
          <br />
          <em>your thinking.</em>
        </h1>
        <p>
          Good questions. Different perspectives.
          <br />
          Conversations worth coming back to.
        </p>
        <div className="login-note">
          <BookOpen size={25} />
          <span>
            One quiet space.
            <br />
            Every conversation, your own.
          </span>
        </div>
      </section>
      <section className="login-form">
        <div className="gate-card">
          <LockKeyhole size={23} />
          <h2>
            {sent
              ? method === "google"
                ? "Finish with Google."
                : "Check your email."
              : "Welcome to MultiChat."}
          </h2>
          {!sent ? (
            <p>Sign in to open your personal notebook.</p>
          ) : handoff ? (
            <>
              <ol className="signin-steps">
                <li>
                  {method === "google"
                    ? "Choose your Google account in the window that opened, then tap Approve sign-in."
                    : "Open your email and tap the sign-in link. It can open in Gmail’s browser. Tap Approve sign-in on the page that opens."}
                </li>
                <li>
                  Return to MultiChat using its Home Screen icon or original window. You’ll be
                  signed in here automatically.
                </li>
              </ol>
              <div className="signin-waiting" role="status">
                <LoaderCircle size={15} className="spin" /> Waiting for you to approve sign-in…
              </div>
            </>
          ) : (
            <p>
              {method === "google"
                ? "Start Google sign-in again to continue."
                : "Copy the sign-in link from your email and paste it below. If your email includes a code, you can use that instead."}
            </p>
          )}
          {!configured && (
            <p className="inline-error">
              Server configuration is incomplete. See the setup instructions in the repository.
            </p>
          )}
          {!sent && (
            <>
              <button
                className="secondary google-signin"
                disabled={busy || !configured}
                onClick={() => void google()}
              >
                Continue with Google <ArrowUpRight size={16} />
              </button>
              <div className="signin-divider">or use email</div>
            </>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (method === "email") void submit();
            }}
          >
            {method === "email" && (
              <label>
                Email address
                <input
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  disabled={sent}
                  required
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            )}
            {sent && method === "email" && (!handoff || manual) && (
              <label>
                Sign-in link or code
                <input
                  autoComplete="one-time-code"
                  placeholder="Paste the email’s sign-in link or code"
                  required
                  maxLength={4096}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
              </label>
            )}
            {error && (
              <p className="inline-error" role="alert">
                {error}
              </p>
            )}
            {sent && handoff && !manual ? (
              <button
                className="primary"
                type="button"
                disabled={busy || checking}
                onClick={() => void checkRef.current()}
              >
                {checking ? <LoaderCircle size={16} className="spin" /> : <RefreshCw size={16} />}
                Check sign-in
              </button>
            ) : method === "google" ? (
              <button
                className="primary"
                type="button"
                disabled={busy}
                onClick={() => void google()}
              >
                Continue with Google
              </button>
            ) : (
              <button className="primary" disabled={busy || !configured}>
                {busy ? <LoaderCircle size={16} className="spin" /> : null}
                {sent ? "Sign in" : "Send sign-in email"}
                <ArrowUpRight size={16} />
              </button>
            )}
          </form>
          {sent && handoff && method === "email" && (
            <button className="text-button" onClick={() => setManual(!manual)}>
              {manual
                ? "Back to automatic sign-in"
                : "Having trouble? Paste the email link instead"}
            </button>
          )}
          {sent && (
            <button
              className="text-button signin-resend"
              disabled={busy}
              onClick={() => void reset()}
            >
              {method === "google"
                ? "Start again or use email"
                : "Use a different email or request a fresh link"}
            </button>
          )}
          <div className="login-footer">
            <span>
              <LockKeyhole size={12} /> Access is limited to the owner.
            </span>
            <a href={dashboard} target="_blank" rel="noopener noreferrer">
              Database unavailable? Open dashboard ↗
            </a>
          </div>
        </div>
      </section>
      <div className="login-bottom">A little room to think.</div>
    </main>
  );
}

function PromptLibrary({ data, onEdit }: { data: State; onEdit: (id?: string) => void }) {
  return (
    <div className="library-page">
      <div className="page-heading">
        <div>
          <h1>Prompt library</h1>
          <p>Choose a prompt to edit its instructions.</p>
        </div>
        <button className="primary" onClick={() => onEdit()}>
          <Plus size={18} /> New prompt
        </button>
      </div>
      <div className="prompt-list">
        {data.prompts.map((p) => (
          <button className="prompt-list-item" key={p.id} onClick={() => onEdit(p.id)}>
            <FileText size={20} />
            <span>
              <strong>
                {p.title}
                {p.archived && <small> Archived</small>}
              </strong>
              <small>
                {data.conversations.filter((c) => c.prompt_id === p.id).length} conversations · v
                {p.version}
              </small>
            </span>
            <ChevronRight size={18} />
          </button>
        ))}
      </div>
      <div className="library-note">
        <RefreshCw size={18} />
        <p>Saved changes guide the next turn of every linked conversation.</p>
      </div>
    </div>
  );
}

function PromptEditor({
  data,
  editing,
  onBack,
  busy,
  onSave,
  onArchive,
  onStart,
}: {
  data: State;
  editing?: string;
  onBack: () => void;
  busy: boolean;
  onSave: (body: Record<string, unknown>) => Promise<Prompt>;
  onArchive: (p: Prompt) => Promise<void>;
  onStart: (p: Prompt) => void;
}) {
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [starter, setStarter] = useState("");
  const [baseVersion, setBaseVersion] = useState<number>();
  const [baseId, setBaseId] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const [revisions, setRevisions] = useState(false);
  const [localError, setLocalError] = useState("");
  const selected = data.prompts.find((p) => p.id === editing);
  const uses = data.conversations.filter((c) => c.prompt_id === editing).length;
  const initialise = useCallback((p?: Prompt) => {
    setTitle(p?.title ?? "");
    setInstructions(p?.instructions ?? "");
    setStarter(p?.starter ?? "");
    setBaseVersion(p?.version);
    setBaseId(p?.id);
    setDirty(false);
    setLocalError("");
  }, []);
  useEffect(() => {
    initialise(data.prompts.find((p) => p.id === editing));
  }, [editing, initialise]); // Retain the editor's original version while dirty, to detect concurrent edits.
  useEffect(() => {
    if (!dirty && selected && selected.version !== baseVersion) initialise(selected);
  }, [selected, dirty, baseVersion, initialise]);
  async function save() {
    setLocalError("");
    try {
      const p = await onSave({
        ...(baseId ? { id: baseId, version: baseVersion } : {}),
        title,
        instructions,
        starter,
      });
      initialise(p);
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : "Could not save.");
    }
  }
  return (
    <div className="library-page prompt-edit-page">
      <button
        className="text-button back-to-library"
        onClick={() => {
          if (!dirty || window.confirm("Discard your unsaved prompt changes?")) onBack();
        }}
      >
        <ChevronLeft size={18} /> Prompt library
      </button>
      <div className="page-heading">
        <h1>{selected ? "Edit prompt" : "New prompt"}</h1>
      </div>
      <div className="prompt-editor">
        <div className="editor-top">
          <span className="eyebrow">{selected ? "EDIT PROMPT" : "NEW PROMPT"}</span>
          {selected && (
            <button className="text-button" onClick={() => setRevisions(!revisions)}>
              <History size={14} /> Version history
            </button>
          )}
        </div>
        <label className="title-label">
          Name
          <input
            placeholder="Give your prompt a name"
            value={title}
            maxLength={120}
            onChange={(e) => {
              setTitle(e.target.value);
              setDirty(true);
            }}
          />
        </label>
        <label>
          Instructions
          <span className="field-help">How should the assistant approach this conversation?</span>
          <textarea
            className="instructions"
            placeholder="Be a thoughtful thinking partner…"
            value={instructions}
            maxLength={40000}
            onChange={(e) => {
              setInstructions(e.target.value);
              setDirty(true);
            }}
          />
        </label>
        <label>
          Starter message <span className="optional">optional</span>
          <span className="field-help">Prefilled once when you start a new conversation.</span>
          <textarea
            rows={3}
            placeholder="Something to get the conversation started"
            value={starter}
            maxLength={20000}
            onChange={(e) => {
              setStarter(e.target.value);
              setDirty(true);
            }}
          />
        </label>
        {selected && (
          <div className="live-warning">
            <span className="status-dot" />
            <span>
              Used by {uses} conversation{uses === 1 ? "" : "s"}. Saving applies to their next
              turns.
            </span>
          </div>
        )}
        {selected && baseVersion !== selected.version && (
          <p className="inline-error">
            This prompt changed on another device. Copy your unsaved text, then reload this editor.
          </p>
        )}
        {localError && (
          <p className="inline-error" role="alert">
            {localError}
          </p>
        )}
        <div className="editor-actions">
          {selected && (
            <>
              <button
                className="text-button"
                disabled={busy}
                onClick={() => {
                  void onSave({
                    title: title + " (copy)",
                    instructions,
                    starter,
                  })
                    .then((p) => initialise(p))
                    .catch((e) => setLocalError(e.message));
                }}
              >
                Duplicate
              </button>
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void onArchive(selected).catch((e) => setLocalError(e.message))}
              >
                {selected.archived ? "Unarchive" : "Archive"}
              </button>
            </>
          )}
          <span className="spacer" />
          <button
            className="primary"
            disabled={busy || !title.trim() || !dirty}
            onClick={() => void save()}
          >
            {busy ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />} Save prompt
          </button>
        </div>
        {selected && !selected.archived && (
          <button className="start-with-prompt" onClick={() => onStart(selected)}>
            Start a conversation with this prompt <ArrowUpRight size={14} />
          </button>
        )}
        {selected && revisions && (
          <div className="revision-list">
            <h3>Version history</h3>
            {data.revisions
              .filter((r) => r.prompt_id === selected.id)
              .map((r) => (
                <div className="revision" key={r.id}>
                  <div>
                    <strong>Version {r.version}</strong>
                    <small>{new Date(r.created_at).toLocaleString()}</small>
                  </div>
                  <button
                    className="text-button"
                    disabled={busy || r.version === selected.version}
                    onClick={() => {
                      if (dirty && !window.confirm("Replace your unsaved text with this revision?"))
                        return;
                      setTitle(r.title);
                      setInstructions(r.instructions);
                      setStarter(r.starter);
                      setBaseId(selected.id);
                      setBaseVersion(selected.version);
                      setDirty(true);
                      setLocalError("Revision loaded. Save to make it the current version.");
                    }}
                  >
                    Load revision
                  </button>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SettingsView({
  data,
  dashboard,
  fontSize,
  setFontSize,
  onLogout,
  onError,
  onImport,
  onReconcile,
}: {
  data: State;
  dashboard: string;
  fontSize: string;
  setFontSize: (s: string) => void;
  onLogout: () => void;
  onError: (e: unknown) => void;
  onImport: (v: unknown) => Promise<void>;
  onReconcile: () => Promise<void>;
}) {
  const total = costTotal(data.usage);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="settings-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">YOUR SPACE, YOUR RULES</span>
          <h1>
            A few essentials<span>.</span>
          </h1>
          <p>Your usage, your data, and the details that make it yours.</p>
        </div>
      </div>
      <div className="usage-overview">
        <div>
          <span className="eyebrow">TOTAL MODEL SPEND</span>
          <strong>{money(total.amount)}</strong>
          <small>
            {total.pending
              ? `${total.pending} charge${total.pending === 1 ? "" : "s"} awaiting confirmation`
              : "All recorded charges confirmed"}
          </small>
        </div>
        <div>
          <span className="eyebrow">CONVERSATIONS</span>
          <strong>{data.conversations.length}</strong>
          <small>Across all your models</small>
        </div>
        <div>
          <span className="eyebrow">PROMPTS</span>
          <strong>{data.prompts.filter((p) => !p.archived).length}</strong>
          <small>Ready for the next question</small>
        </div>
      </div>
      <section className="settings-section">
        <div>
          <h2>Usage & spending</h2>
          <p>
            USD model charges include rewound and interrupted turns. Pending charges reserve part of
            your spending budget.
          </p>
        </div>
        <div className="settings-buttons">
          <button className="secondary" disabled={busy} onClick={() => void run(onReconcile)}>
            <RefreshCw size={15} /> Refresh costs
          </button>
          <button className="text-button" onClick={() => setTab(!tab)}>
            {tab ? "Hide" : "Show"} usage details <ChevronDown size={14} />
          </button>
        </div>
        {tab && (
          <div className="usage-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Model / date</th>
                  <th>Status</th>
                  <th>Charge</th>
                </tr>
              </thead>
              <tbody>
                {[...data.generations].reverse().map((g) => (
                  <tr key={g.id}>
                    <td>
                      {modelFor(g.model)?.name ?? g.model}
                      <small>{new Date(g.created_at).toLocaleString()}</small>
                    </td>
                    <td>
                      {g.purpose === "title" ? "Chat title · " : ""}
                      {g.status}
                      {g.imported ? " · imported" : ""}
                    </td>
                    <td>
                      {data.usage.find((u) => u.generation_id === g.id)?.cost != null
                        ? money(data.usage.find((u) => u.generation_id === g.id)!.cost!)
                        : "Pending"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="settings-section">
        <div>
          <h2>Make yourself comfortable</h2>
          <p>Choose the text size for your conversations.</p>
        </div>
        <select
          aria-label="Conversation text size"
          value={fontSize}
          onChange={(e) => setFontSize(e.target.value)}
        >
          <option value="normal">Standard text</option>
          <option value="large">Larger text</option>
        </select>
      </section>
      <section className="settings-section">
        <div>
          <h2>Take your notebook with you</h2>
          <p>
            Export all conversations, prompt revisions, and usage. Imports add independent copies
            without replacing existing data.
          </p>
        </div>
        <div className="settings-buttons">
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () =>
                download(
                  "multichat-" + new Date().toISOString().slice(0, 10) + ".json",
                  JSON.stringify(await request("/api/data?export=1"), null, 2),
                ),
              )
            }
          >
            <Download size={15} /> Export backup
          </button>
          <label className="secondary button import-button">
            <ArrowDownToLine size={15} /> Import backup
            <input
              type="file"
              accept="application/json,.json"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                if (f.size > 10 * 1024 * 1024) {
                  onError(new Error("Backup must be under 10 MB."));
                  return;
                }
                if (
                  window.confirm(
                    "Import this backup as new prompts and conversations? Recorded costs will be included in usage totals.",
                  )
                )
                  void run(async () => onImport(JSON.parse(await f.text())));
              }}
            />
          </label>
        </div>
      </section>
      <section className="settings-section">
        <div>
          <h2>Connection & recovery</h2>
          <p>
            If Supabase pauses the database after inactivity, resume the project in its dashboard.
            Your app will reconnect when it is ready.
          </p>
        </div>
        <a className="secondary button" href={dashboard} target="_blank" rel="noopener noreferrer">
          Open Supabase dashboard <ArrowUpRight size={15} />
        </a>
      </section>
      <section className="settings-section">
        <div>
          <h2>Private, and personal</h2>
          <p>
            Only your account can use this notebook. Model requests pass through OpenRouter to your
            selected provider. Chats are not end-to-end encrypted.
          </p>
        </div>
        <button className="secondary" onClick={onLogout}>
          <LogOut size={15} /> Sign out
        </button>
      </section>
    </div>
  );
}
