"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Paperclip, X } from "lucide-react";

import type { EvidenceRow } from "@lib/db/evidence";

const size = (n: number | null) =>
  n === null ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/**
 * Belege an einer Antwort (SPEC §2.17): Liste mit Download, „Attach file" und Entfernen.
 * Liegt im Fragebogen-Formular, deshalb ohne eigenes <form> (fetch statt Absenden).
 * In einem gesperrten <fieldset> (nur ansehen) sind die Knöpfe automatisch aus.
 */
export function EvidenceList({ valueId, files }: { valueId: string | null; files: EvidenceRow[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upload = async (file: File) => {
    if (!valueId) return;
    setBusy(true);
    setError(null);
    const fd = new FormData();
    fd.set("value_id", valueId);
    fd.set("file", file);
    const res = await fetch("/api/evidence", { method: "POST", body: fd });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setError(body.error ?? "Upload failed.");
    else router.refresh();
  };
  const remove = async (id: string) => {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/evidence/${id}`, { method: "DELETE" });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) setError(body.error ?? "Could not remove the file.");
    else router.refresh();
  };

  if (!valueId && files.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-body-sm">
      {files.map((f) => (
        <span key={f.id} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface-sunken px-2 py-0.5">
          <Paperclip className="size-3.5 text-ink-muted" aria-hidden />
          <a href={`/api/evidence/${f.id}`} className="max-w-56 truncate text-link underline-offset-2 hover:underline">
            {f.file_name}
          </a>
          <span className="font-mono text-[11px] text-ink-muted">{size(f.byte_size)}</span>
          <button type="button" onClick={() => remove(f.id)} disabled={busy} aria-label={`Remove ${f.file_name}`} className="text-ink-muted hover:text-critical disabled:opacity-40">
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      ))}
      {valueId && (
        <>
          <input
            ref={input}
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void upload(f);
            }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => input.current?.click()}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-ink-muted hover:bg-surface-sunken hover:text-ink disabled:opacity-40"
          >
            <Paperclip className="size-3.5" aria-hidden />
            {busy ? "Uploading …" : "Attach file"}
          </button>
        </>
      )}
      {error && <span role="alert" className="text-critical">{error}</span>}
    </div>
  );
}
