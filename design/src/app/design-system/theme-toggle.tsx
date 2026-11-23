"use client";
import * as React from "react";
import { Button } from "@/components/esg";

type Mode = "system" | "light" | "dark";

/** Sets data-theme on <html>. "system" removes it so prefers-color-scheme decides. */
export function ThemeToggle() {
  const [mode, setMode] = React.useState<Mode>("system");
  // Pick up a theme already set on <html> (e.g. from a cookie in layout.tsx) instead of overwriting it.
  React.useEffect(() => {
    const t = document.documentElement.getAttribute("data-theme");
    if (t === "light" || t === "dark") setMode(t);
  }, []);
  const apply = (m: Mode) => {
    const root = document.documentElement;
    if (m === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", m);
    setMode(m);
  };
  return (
    <div className="flex gap-1" role="group" aria-label="Theme">
      {(["system", "light", "dark"] as Mode[]).map((m) => (
        <Button key={m} size="sm" variant={mode === m ? "primary" : "secondary"} onClick={() => apply(m)} aria-pressed={mode === m}>
          {m[0].toUpperCase() + m.slice(1)}
        </Button>
      ))}
    </div>
  );
}
