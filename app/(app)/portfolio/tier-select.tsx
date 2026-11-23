"use client";

import { useState } from "react";

import { Select } from "@components/ui/field";
import { PC_TIERS, PC_TIER_LABELS, PC_TIER_TONES, type PcTier } from "@lib/db/types";

// Farben wie die Größenklassen-Tags in Organisation (Badge-Töne über PC_TIER_TONES). Mit „!“,
// weil die Grundfarben des Selects (bg-white, text-neutral-900) sonst je nach CSS-Reihenfolge gewinnen.
const TONE_CLASSES = {
  muted: "!border-neutral-200 !bg-neutral-50 !text-neutral-500",
  amber: "!border-amber-100 !bg-amber-50 !text-amber-800",
  red: "!border-red-100 !bg-red-50 !text-red-700",
} as const;
const NOT_SET = "!border-neutral-200 !bg-neutral-100 !text-neutral-700";

/** Größenklasse einer Firma in Portfolio & Scope — eingefärbt nach der gewählten Klasse. */
export function TierSelect({
  id,
  name,
  defaultValue,
  disabled,
}: {
  id: string;
  name: string;
  defaultValue: string;
  disabled?: boolean;
}) {
  const [tier, setTier] = useState(defaultValue);
  const tone = PC_TIERS.includes(tier as PcTier) ? TONE_CLASSES[PC_TIER_TONES[tier as PcTier]] : NOT_SET;
  return (
    <Select
      id={id}
      name={name}
      compact
      value={tier}
      onChange={(e) => setTier(e.target.value)}
      disabled={disabled}
      className={`w-64 ${tone}`}
    >
      <option value="" className="bg-white text-neutral-900">— not set —</option>
      {PC_TIERS.map((t) => (
        <option key={t} value={t} className="bg-white text-neutral-900">
          {PC_TIER_LABELS[t]}
        </option>
      ))}
    </Select>
  );
}
