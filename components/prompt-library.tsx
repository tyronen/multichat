import { ChevronRight, FileText, Plus, RefreshCw } from "lucide-react";
import type { State } from "@/lib/types";

export function PromptLibrary({ data, onEdit }: { data: State; onEdit: (id?: string) => void }) {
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
              {p.kind === "base" ? (
                <small>The base instructions prepended to all prompts. · v{p.version}</small>
              ) : (
                <small>
                  {data.conversations.filter((c) => c.prompt_id === p.id).length} conversations · v
                  {p.version}
                </small>
              )}
            </span>
            <ChevronRight size={18} />
          </button>
        ))}
      </div>
      <div className="library-note">
        <RefreshCw size={18} />
        <p>
          Saved changes guide the next turn of every linked conversation. Base applies to all
          conversations.
        </p>
      </div>
    </div>
  );
}
