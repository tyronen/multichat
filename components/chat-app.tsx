"use client";

import { conversationCosts, costTotal, money } from "@/lib/core";
import {
  DEFAULT_MODEL,
  modelFor,
  MODELS,
  MODEL_PRICE_DESCRIPTION,
  reasoningOptionsFor,
  type ReasoningOption,
} from "@/lib/models";
import { EMPTY, type Conversation, type Message, type Prompt, type State } from "@/lib/types";
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Library,
  LoaderCircle,
  LockKeyhole,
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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChatScroll } from "./chat-scroll";
import { Markdown } from "./markdown";
import { request, RequestError } from "@/lib/client-request";
import { download } from "@/lib/download";
import { Brand } from "./brand";
import { Login } from "./login";
import { PromptEditor } from "./prompt-editor";
import { PromptLibrary } from "./prompt-library";
import { SettingsView } from "./settings-view";
import { useChatTurn } from "@/hooks/use-chat-turn";

type View = "chat" | "prompts" | "prompt-edit" | "settings";
type Gate = "loading" | "login" | "ready" | "recovery";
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
  const {
    streaming,
    streamingRef,
    live,
    streamModel,
    generationId,
    generationRef,
    scrollTurn,
    send: sendTurn,
    cancel,
    clearReply,
    clearScroll,
  } = useChatTurn();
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
  const selectedRef = useRef(selected);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const sequence = useRef(0);
  const conversation = data.conversations.find((c) => c.id === selected);
  const currentPrompt = data.prompts.find((p) => p.id === (conversation?.prompt_id ?? promptId));
  const promptsByRecentUse = useMemo(() => {
    const neverUsed = Number.MIN_SAFE_INTEGER;
    const lastUsedByPrompt = new Map<string, number>();
    for (const { prompt_id, updated_at } of data.conversations) {
      const lastUsed = lastUsedByPrompt.get(prompt_id) ?? neverUsed;
      lastUsedByPrompt.set(prompt_id, Math.max(lastUsed, Date.parse(updated_at)));
    }
    return data.prompts
      .filter((prompt) => prompt.kind !== "base" && !prompt.archived)
      .sort(
        (a, b) =>
          (lastUsedByPrompt.get(b.id) ?? neverUsed) - (lastUsedByPrompt.get(a.id) ?? neverUsed),
      );
  }, [data.conversations, data.prompts]);
  const visibleMessages = data.messages.filter((m) => m.conversation_id === selected);
  const scrollReply = visibleMessages.find(
    (m) => m.role === "assistant" && m.generation_id === scrollTurn?.generationId,
  );
  const scrollUser = scrollReply
    ? visibleMessages.filter((m) => m.role === "user" && m.seq < scrollReply.seq).at(-1)
    : undefined;
  const total = useMemo(
    () => conversationCosts(data.usage, data.generations, selected),
    [data.usage, data.generations, selected],
  );
  const generationsById = useMemo(
    () => new Map(data.generations.map((generation) => [generation.id, generation])),
    [data.generations],
  );
  const usageByGeneration = useMemo(
    () => new Map(data.usage.map((charge) => [charge.generation_id, charge])),
    [data.usage],
  );
  const revisionById = useMemo(
    () => new Map(data.revisions.map((revision) => [revision.id, revision])),
    [data.revisions],
  );
  const activeGeneration = data.generations.find(
    (g) =>
      g.conversation_id === selected &&
      g.purpose !== "title" &&
      ["pending", "streaming"].includes(g.status),
  );
  const hasActive = !!activeGeneration;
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
        const state = await request<State>("/api/data" + (id ? "?conversation_id=" + id : ""));
        if (tick !== sequence.current) return undefined;
        setData(state);
        // Replace the live reply and its saved copy in the same render. Clearing
        // it before this request finishes collapses the page and clamps scrolling.
        // Keep the live text available if a refresh fails.
        if (!streamingRef.current) clearReply();
        setGate("ready");
        if (initial) {
          setError("");
          setPromptId(state.prompts.find((p: Prompt) => p.kind !== "base" && !p.archived)?.id);
        }
        return state;
      } catch (e) {
        if (tick !== sequence.current) return undefined;
        if (e instanceof RequestError && e.status === 401) {
          setData(EMPTY);
          setGate("login");
        } else if (initial) {
          setGate("recovery");
          setError(e instanceof Error ? e.message : "Connection unavailable.");
        } else problem(e);
        return undefined;
      }
    },
    [clearReply, problem, streamingRef],
  );
  const loginReady = useCallback(() => {
    void load(selectedRef.current, true);
  }, [load]);
  useEffect(() => {
    request<{ dashboard: string; configured: boolean }>("/api/health")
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
      request<{ reconciled: number }>("/api/reconcile", {})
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
  async function mutate<T = unknown>(body: unknown, reload = true) {
    setBusy(true);
    setError("");
    try {
      const result = await request<T>("/api/data", body);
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
    setError("");
    setDraft("");
    clearReply();
    clearScroll();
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
  async function send(regenerate = false, conversationOverride?: Conversation) {
    if (streaming || busy || hasActive || (!regenerate && (messageEdit || !draft.trim()))) return;
    if (!modelFor(model)) {
      setError("Choose a configured model.");
      return;
    }
    setError("");
    let target = conversationOverride ?? conversation;
    let accepted = false;
    const content = draft.trim();
    const originalDraft = draft;
    setBusy(true);
    clearReply();
    clearScroll();
    try {
      if (!target) {
        if (!currentPrompt) throw new Error("Choose a prompt first.");
        target = await request<Conversation>("/api/data", {
          action: "conversation_create",
          prompt_id: currentPrompt.id,
          model,
        });
        setSelected(target.id);
        selectedRef.current = target.id;
      }
      const conversationId = target.id;
      setBusy(false);
      await sendTurn({
        conversation: target,
        model,
        reasoning,
        content: regenerate ? undefined : content,
        onStart(version) {
          setData((state) => ({
            ...state,
            conversations: state.conversations.map((chat) =>
              chat.id === conversationId ? { ...chat, version } : chat,
            ),
          }));
          accepted = true;
          setDraft("");
          void load(conversationId);
        },
        onError: setError,
      });
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError")
        setNotice("Response stopped. Refreshing saved text…");
      else problem(e);
      if (!accepted) setDraft(originalDraft);
    } finally {
      setBusy(false);
      await load(selectedRef.current);
    }
  }
  async function stop() {
    const id = generationRef.current ?? activeGeneration?.id;
    try {
      if (id) await request("/api/data", { action: "cancel", generation_id: id });
    } catch (e) {
      problem(e);
    }
    cancel();
    if (!streaming) await load(selectedRef.current);
  }
  async function regenerate() {
    // Reload first so the turn posts the version written by the rewind or edit.
    const state = await load(selectedRef.current);
    const target = state?.conversations.find((c) => c.id === selectedRef.current);
    if (target) await send(true, target);
  }
  async function rewind(message: Message) {
    if (!conversation) return;
    const user = visibleMessages.filter((m) => m.role === "user" && m.seq < message.seq).at(-1);
    if (!user) {
      setNotice("This response has no earlier question to regenerate from.");
      return;
    }
    setConfirm({
      text: "Discard this response and everything after it, then generate a new response with the selected model and reasoning? Spending already incurred stays in the total.",
      run: () => {
        setConfirm(null);
        setMessageEdit(undefined);
        cancel();
        void (async () => {
          try {
            await mutate(
              {
                action: "rewind",
                conversation_id: conversation.id,
                version: conversation.version,
                message_id: user.id,
              },
              false,
            );
            await regenerate();
          } catch {
            // The confirmation can be retried after a conflict refresh.
          }
        })();
      },
    });
  }
  async function saveMessageEdit() {
    if (!messageEdit || busy || streaming || hasActive) return;
    try {
      await mutate(
        {
          action: "message_edit",
          conversation_id: messageEdit.conversationId,
          version: messageEdit.version,
          message_id: messageEdit.id,
          content: messageEdit.content,
        },
        false,
      );
    } catch {
      // Keep the edit available when saving fails, including a stale-version conflict.
      return;
    }
    setMessageEdit(undefined);
    clearScroll();
    await regenerate();
  }
  async function logout() {
    try {
      await request("/api/auth", { action: "logout" });
    } catch {}
    cancel();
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
              : (generationsById.get(m.generation_id ?? "")?.model ?? "Assistant")) +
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
            <span>{data.prompts.filter((p) => p.kind !== "base" && !p.archived).length}</span>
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
            <button
              className="text-button"
              onClick={() => {
                setError("");
                void load(selectedRef.current);
              }}
            >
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
              const p = await mutate<Prompt>({ action: "prompt_save", ...body });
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
              setNotice("Backup imported, replacing existing data.");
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
                  <div className="prompt-cards">
                    {promptsByRecentUse.map((prompt) => (
                      <button
                        key={prompt.id}
                        className="prompt-card"
                        aria-pressed={promptId === prompt.id}
                        onClick={() => {
                          setPromptId(prompt.id);
                          setDraft(prompt.starter);
                          textarea.current?.focus();
                        }}
                      >
                        {prompt.title}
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
                      const g = generationsById.get(m.generation_id ?? "");
                      const usage = usageByGeneration.get(m.generation_id ?? "");
                      const cumulative =
                        g &&
                        (total.through.get(g.id) ??
                          costTotal(data.usage, data.generations, conversation.id, g.created_at));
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
                              {m.role === "assistant" && (
                                <button
                                  className="icon"
                                  title="Regenerate this response"
                                  aria-label="Regenerate this response"
                                  disabled={busy || streaming || hasActive}
                                  onClick={() => void rewind(m)}
                                >
                                  <RotateCcw size={14} />
                                </button>
                              )}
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
                                Saving removes all later messages, then regenerates the response
                                with the selected model. Spending already incurred stays in the
                                total.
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
                                {revisionById.get(g?.prompt_revision_id ?? "")?.version ?? "?"}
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
                      generationsById.get(visibleMessages.at(-1)?.generation_id ?? "")?.status ??
                        "",
                    ) && (
                      <p className="retry-hint">To try again, choose Regenerate this response.</p>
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
                      .filter(
                        (p) => p.kind !== "base" && (!p.archived || p.id === currentPrompt?.id),
                      )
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
          <div className="modal" role="dialog" aria-modal="true" aria-label="Confirm regenerate">
            <RotateCcw size={25} />
            <h2>Regenerate this response?</h2>
            <p>{confirm.text}</p>
            <div className="modal-actions">
              <button className="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button className="primary" onClick={confirm.run}>
                Regenerate
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
