import {
  ArrowDownToLine,
  ArrowUpRight,
  ChevronDown,
  Download,
  LogOut,
  RefreshCw,
} from "lucide-react";
import { useMemo, useState } from "react";
import { request } from "@/lib/client-request";
import { costTotal, money } from "@/lib/core";
import { download } from "@/lib/download";
import { modelFor } from "@/lib/models";
import type { State } from "@/lib/types";

export function SettingsView({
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
  const usageByGeneration = useMemo(
    () => new Map(data.usage.map((charge) => [charge.generation_id, charge])),
    [data.usage],
  );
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
          <strong>{data.prompts.filter((p) => p.kind !== "base" && !p.archived).length}</strong>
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
                {[...data.generations].reverse().map((g) => {
                  const cost = usageByGeneration.get(g.id)?.cost;
                  return (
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
                      <td>{cost != null ? money(cost) : "Pending"}</td>
                    </tr>
                  );
                })}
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
            Export all conversations, prompt revisions, and usage. Import replaces all existing
            prompts, conversations, and usage with the backup contents.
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
                    "Replace all existing prompts, conversations, and usage with this backup?",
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
