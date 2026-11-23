"use client";

import { useEffect } from "react";

/**
 * Merkt sich je Fragebogen (storageKey), welche Abschnitte auf- oder zugeklappt
 * sind und wie weit gescrollt war — auch über Neuladen und „Save draft" hinweg.
 * Nur im Browser (localStorage), pro Gerät; ohne gespeicherten Stand gilt die
 * Vorgabe des Servers (zugeklappt; offen nur, wo nach „Submit survey" Antworten fehlen).
 *
 * Abschnitte tragen `data-section-key`; gescrollt wird in <main>.
 */
export function SectionMemory({ storageKey, scroll = true }: { storageKey: string; scroll?: boolean }) {
  useEffect(() => {
    const openKey = `esg-portal:open:${storageKey}`;
    const scrollKey = `esg-portal:scroll:${storageKey}`;
    const read = <T,>(k: string, fallback: T): T => {
      try {
        const raw = window.localStorage.getItem(k);
        return raw ? (JSON.parse(raw) as T) : fallback;
      } catch {
        return fallback;
      }
    };
    const write = (k: string, v: unknown) => {
      try {
        window.localStorage.setItem(k, JSON.stringify(v));
      } catch {
        /* privates Fenster o. ä. — dann eben ohne Gedächtnis */
      }
    };

    const state = read<Record<string, boolean>>(openKey, {});
    document.querySelectorAll<HTMLDetailsElement>("details[data-section-key]").forEach((d) => {
      const k = d.dataset.sectionKey!;
      if (k in state && !d.dataset.forceOpen) d.open = state[k];
    });

    const main = document.querySelector("main");
    const y = read<number>(scrollKey, 0);
    // Beim Laden feuert main selbst Scroll-Ereignisse (Layout, Auf-/Zuklappen
    // oben). Die dürfen den gemerkten Stand nicht überschreiben — erst
    // wiederherstellen, danach mitschreiben.
    let ready = false;
    // Nach „Submit survey" mit fehlenden Antworten: zur ersten offenen Frage
    // springen statt zur gemerkten Position.
    const first = new URLSearchParams(window.location.search).get("first");
    const restore = () => {
      const target = first ? document.getElementById(`q-${first}`) : null;
      if (target) target.scrollIntoView({ block: "center" });
      else if (main && y > 0) main.scrollTo({ top: y });
    };
    // Ohne Scroll-Gedächtnis (z. B. Organisation: Sprünge zu #neu) nur die Klappstände.
    const t1 = scroll ? window.setTimeout(restore, 300) : undefined;
    const t2 = scroll
      ? window.setTimeout(() => {
          restore();
          ready = true;
        }, 700)
      : undefined;
    if (scroll) requestAnimationFrame(restore);

    // „toggle" bubbelt nicht — deshalb in der Capture-Phase am Dokument.
    const onToggle = (e: Event) => {
      const d = e.target;
      if (!(d instanceof HTMLDetailsElement) || !d.dataset.sectionKey) return;
      const next = read<Record<string, boolean>>(openKey, {});
      next[d.dataset.sectionKey] = d.open;
      write(openKey, next);
    };
    let timer: number | undefined;
    const onScroll = () => {
      if (!ready) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => write(scrollKey, main?.scrollTop ?? 0), 150);
    };
    document.addEventListener("toggle", onToggle, true);
    if (scroll) main?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      document.removeEventListener("toggle", onToggle, true);
      main?.removeEventListener("scroll", onScroll);
      window.clearTimeout(timer);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [storageKey, scroll]);
  return null;
}
