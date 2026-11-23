"use client";

import { useEffect, useRef, useState } from "react";

import { autosavePortalAction } from "@/app/(app)/portal/actions";

type State = { kind: "idle" } | { kind: "dirty" } | { kind: "saving" } | { kind: "saved"; at: string } | { kind: "failed"; msg: string };

const DELAY_MS = 4000;

/**
 * Speichert den Fragebogen automatisch: 4 s nach der letzten Änderung, ohne
 * die Seite neu zu laden (autosavePortalAction). Aktualisiert danach die
 * Fortschrittsanzeige oben und warnt beim Verlassen mit ungespeicherten
 * Änderungen. „Save" und „Submit survey" funktionieren unabhängig davon.
 */
export function AutoSave({
  formId,
  answeredLabel,
  labels,
}: {
  formId: string;
  /** „{n} of {n} answered" — erstes {n} = beantwortet, zweites = gesamt. */
  answeredLabel: string;
  labels: { idle: string; dirty: string; saving: string; saved: string; failed: string; leave: string };
}) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const dirty = useRef(false);
  const saving = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const form = document.getElementById(formId) as HTMLFormElement | null;
    if (!form) return;

    const save = async () => {
      if (!dirty.current || saving.current) return;
      saving.current = true;
      dirty.current = false;
      setState({ kind: "saving" });
      try {
        const fd = new FormData(form);
        fd.set("mode", "draft");
        const r = await autosavePortalAction(fd);
        if (r.problems.length > 0) setState({ kind: "failed", msg: r.problems[0] });
        else setState({ kind: "saved", at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
        if (r.answered !== null && r.total !== null) {
          let i = 0;
          const text = answeredLabel.replace(/\{n\}/g, () => String(i++ === 0 ? r.answered : r.total));
          document.querySelectorAll("[data-progress-text]").forEach((el) => (el.textContent = text));
          const pct = r.total === 0 ? 0 : Math.round((r.answered / r.total) * 100);
          document.querySelectorAll<HTMLElement>("[data-progress-bar]").forEach((el) => (el.style.width = `${pct}%`));
        }
      } catch (e) {
        dirty.current = true;
        setState({ kind: "failed", msg: e instanceof Error ? e.message : String(e) });
      } finally {
        saving.current = false;
        if (dirty.current) schedule();
      }
    };
    const schedule = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(save, DELAY_MS);
    };
    const onChange = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (!t || !form.contains(t)) return;
      dirty.current = true;
      setState({ kind: "dirty" });
      schedule();
    };
    // Klicks auf „N/A" ändern ein verstecktes Feld — auch das zählt als Änderung.
    const onClick = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest("button[aria-pressed]") && form.contains(t)) onChange(e);
    };
    const onSubmit = () => {
      dirty.current = false; // reguläres Speichern übernimmt
      window.clearTimeout(timer.current);
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!dirty.current) return;
      e.preventDefault();
      e.returnValue = labels.leave;
    };
    form.addEventListener("input", onChange);
    form.addEventListener("change", onChange);
    form.addEventListener("click", onClick);
    form.addEventListener("submit", onSubmit);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      form.removeEventListener("input", onChange);
      form.removeEventListener("change", onChange);
      form.removeEventListener("click", onClick);
      form.removeEventListener("submit", onSubmit);
      window.removeEventListener("beforeunload", onLeave);
      window.clearTimeout(timer.current);
    };
  }, [formId, answeredLabel, labels.leave]);

  const text =
    state.kind === "dirty"
      ? labels.dirty
      : state.kind === "saving"
        ? labels.saving
        : state.kind === "saved"
          ? labels.saved.replace("{t}", state.at)
          : state.kind === "failed"
            ? labels.failed.replace("{m}", state.msg)
            : labels.idle;
  return (
    <p
      className={`max-w-56 text-right text-[11px] leading-tight ${state.kind === "failed" ? "text-red-700" : "text-neutral-400"}`}
      aria-live="polite"
    >
      {text}
    </p>
  );
}
