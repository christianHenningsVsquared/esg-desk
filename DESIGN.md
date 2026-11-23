# ESG Desk — Design Rules (for agents)

This file is binding for every UI change in this repository. Copy it to the repo root (or reference it from `CLAUDE.md`) so it applies to all future sessions.

## Product context

ESG Desk is a multi-tenant platform: several venture funds collect ESG data from portfolio companies and produce SFDR, PAI and LP reports. Each fund sees only its own data. The UI must read as a precise regulatory instrument: calm, exact, quietly green. The product is called **ESG Desk**; the name lives only in `Logo`'s `name` default and `<title>` (in this app: `BRAND_CONFIG.name`, overridable via `NEXT_PUBLIC_BRAND_NAME`).

## Hard rules

1. **Tokens only.** Every colour, radius, shadow and font comes from the tokens (`src/styles/esg-tokens.css`, exposed as Tailwind utilities by `src/styles/esg-theme.css`). No hex values, no Tailwind palette colours (`bg-green-600`, `text-gray-500`, `slate-*` …), no arbitrary colour values (`bg-[#…]`) in components or pages.
2. **No `dark:` variants for colour.** The tokens switch themselves. Light is default; dark follows `prefers-color-scheme` unless `<html data-theme="light|dark">` overrides it.
3. **Use the components in `src/components/esg/`** before writing new markup. If something is missing, build it from the same tokens and add it to that folder and to `/design-system`.
4. **One accent.** `brand` is the only accent: primary button, active nav, links, focus ring, selected rows (`bg-brand-soft`). Max. one `variant="primary"` button per view.
5. **Pillar colours mean E / S / G only** (`pillar-e`, `pillar-s`, `pillar-g`). Never for status, never decorative.
6. **Status is never colour alone.** Use `StatusPill` (icon + word). `positive` = complete/compliant, `caution` = estimate/needs review, `critical` = breach/missing/exclusion hit, `neutral` = open.
7. **Numbers:** `font-mono tabular-nums`, right-aligned in tables, unit in the column header or after the value in `text-ink-muted`. KPI headline: `text-kpi`. Never round silently; label estimates.
8. **Fund context is always visible.** Every screen with portfolio data shows the active fund name next to the `Logo` in the header (`text-heading-sm`). Cross-fund numbers only as anonymised aggregates: "Peer median (n = 14)".
9. **Accessibility:** text pairs ≥ 4.5:1 (already true for all documented token pairs), visible focus (`outline-focus`, 2px, offset 2px), every input has a `<label>`, icons decorative unless labelled, respect `prefers-reduced-motion`.
10. **No browser dialogs** (`alert`, `confirm`). Destructive actions: `Button variant="danger"` plus an in-page confirm step.

## Token → Tailwind cheat sheet

| Role | Utility |
|---|---|
| Page background | `bg-surface` |
| Card, table, input, panel | `bg-surface-raised border border-line rounded-lg` |
| Table header, track, well | `bg-surface-sunken` |
| Hairline / divider | `border-line`, `divide-line` |
| Control border | `border-line-strong` |
| Primary text / secondary text | `text-ink` / `text-ink-muted` |
| Accent fill + text on it | `bg-brand text-on-brand` (hover `bg-brand-strong`) |
| Accent tint (selected, info) | `bg-brand-soft text-brand` |
| Link | `text-link underline-offset-2 hover:underline` |
| Status | `text-positive bg-positive-soft`, `text-caution bg-caution-soft`, `text-critical bg-critical-soft` |
| Pillars | `bg-pillar-e`, `bg-pillar-s`, `bg-pillar-g` (+ `-soft`; S as text: `text-pillar-s-ink`) |
| Sequential data (heatmap, intensity) | `bg-seq-1` … `bg-seq-5` (low → high) |
| Radius | `rounded-sm` (4, tags) · `rounded-md` (8, buttons/inputs) · `rounded-lg` (12, cards/tables/dialogs) · `rounded-full` (StatusPill/chips only) |
| Elevation | borders first; `shadow-card` optional on cards; `shadow-overlay` for menus/dialogs |

## Type scale

| Utility | Size / line / weight | Use |
|---|---|---|
| `text-display` | 40/44 600 | report covers only |
| `text-heading-lg` | 28/34 600 | one page title per screen |
| `text-heading-md` | 20/28 600 | section and card titles |
| `text-heading-sm` | 16/24 600 | sub-sections, dialog titles, fund name in header |
| `text-body` | 15/22 400 | running text, form values |
| `text-body-sm` | 13/20 400 | table cells, helper text, footnotes |
| `text-label uppercase` | 12/16 600, +0.06em | eyebrows, KPI labels, column headers |
| `text-kpi font-mono` | 32/36 500 | headline number |
| `text-data font-mono` | 13/20 400 | numbers in tables, axes, IDs, ISINs |

Fonts: Instrument Sans (sans) and IBM Plex Mono (mono) via `next/font` (`src/app/fonts.ts`). Running text max. ~65ch.

## Spacing and layout

4px grid = Tailwind's default scale. Token mapping: space-1 `1` · space-2 `2` · space-3 `3` · space-4 `4` · space-5 `6` · space-6 `8` · space-7 `12` · space-8 `16`.
Cards pad `p-6` (mobile `p-4`), gap between cards `gap-4`, between page sections `gap-8`, page top padding `py-12`. Page container `max-w-6xl mx-auto px-4 sm:px-8`. Use `gap` on flex/grid instead of margins. Grids collapse to one column below `md`. Tables scroll horizontally inside their frame, never the page.

## Charts

Categorical series: pillar colours (max. three) plus `ink-muted` for "other". Intensities: `seq-1…5`. Gridlines `line`, axis text `ink-muted` 12px mono, data labels `ink`. Always show units and the reporting period. SVG fills use `fill-*` / `stroke-*` utilities or `var(--token)`, never literals. With Recharts or similar, pass `"var(--brand)"` etc. as colour strings.

## Copy

English UI, sentence case, "you". Verb-first buttons ("Export PAI statement", "Request data", "Mark reviewed"). Regulatory codes as official ("PAI 1", "SFDR Art. 8", "Scope 3 Cat. 15"). No exclamation marks, no emoji, no green-washing adjectives. Errors say what is wrong and how to fix it ("Enter a value of 0 or more.").

## Logo

Use `<Logo />` (lockup) in the app header and report covers, `<Logo variant="mark" />` below 120px width. Static files in `public/brand/` for `<img>`, emails, PDFs, favicon (`favicon.svg`). Don't recolour, outline, add effects or put the teal tile on a teal ground. Clear space = ¼ tile width. Min. 16px mark, 24px lockup.

## Icons

`lucide-react`, stroke 2, `size-4` inline, `size-5` in nav, `size-6` in empty states. No emoji, no filled icon sets, no illustrations of globes or plants.
