import { ArrowUpRight, Check, ChevronLeft, Copy, History, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Prompt, State } from "@/lib/types";

export function PromptEditor({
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
  const isBase = selected?.kind === "base";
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
        title: isBase ? "Base" : title,
        instructions,
        starter: isBase ? "" : starter,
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
          {isBase ? (
            <input value="Base" maxLength={120} disabled aria-label="Name" />
          ) : (
            <input
              placeholder="Give your prompt a name"
              value={title}
              maxLength={120}
              onChange={(e) => {
                setTitle(e.target.value);
                setDirty(true);
              }}
            />
          )}
        </label>
        <label>
          Instructions
          <span className="field-help">
            {isBase
              ? "Prepended to every conversation's prompt."
              : "How should the assistant approach this conversation?"}
          </span>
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
        {!isBase && (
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
        )}
        {selected && (
          <div className="live-warning">
            <span className="status-dot" />
            {isBase ? (
              <span>Applies to every conversation. Saving applies to their next turns.</span>
            ) : (
              <span>
                Used by {uses} conversation{uses === 1 ? "" : "s"}. Saving applies to their next
                turns.
              </span>
            )}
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
          {selected && !isBase && (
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
        {selected && !selected.archived && !isBase && (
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
                      setTitle(isBase ? "Base" : r.title);
                      setInstructions(r.instructions);
                      setStarter(isBase ? "" : r.starter);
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
