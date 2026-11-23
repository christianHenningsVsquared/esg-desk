import { initialsOf } from "@lib/team";

/** Initialen im Kreis — wie unten in der Seitenleiste und in der Fund-Model-App. */
export function Avatar({ name, email, size = "md" }: { name: string | null | undefined; email: string; size?: "sm" | "md" }) {
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full bg-brand font-bold tracking-wide text-white ${
        size === "sm" ? "h-7 w-7 text-[11px]" : "h-8 w-8 text-xs"
      }`}
      aria-hidden
    >
      {initialsOf(name, email)}
    </span>
  );
}
