# Umstellung auf das ESG-Design-System

Kit: [`design/`](../design/) (Tokens, Komponenten, Referenzseite), Regeln: [`DESIGN.md`](../DESIGN.md).
Stand 2026-10-13.

## Ausgangslage (Phase 0)

| | Vorher |
| --- | --- |
| Stack | Next.js 15 App Router, React 19, **Tailwind 3.4** (das Kit ist für v4 gebaut, hat aber eine v3-Variante) |
| Farben | Tailwind-Palette: `neutral-*` (~720×), `amber/red/emerald/blue-*` (~120×), `white` (76×); eine Markenfarbe `--brand` per `NEXT_PUBLIC_BRAND_COLOR` |
| Dunkelmodus | keiner |
| Schrift | Systemschrift |
| Bausteine | `components/ui/*` (Button, Badge, Card, Field, Notice, …), Shell in `components/layout/app-shell.tsx` |

## Erledigt

- **Phase 1 — Grundlagen:** `app/styles/esg-tokens.css` (Hell/Dunkel nach Systemeinstellung, `data-theme` überstimmt),
  Tailwind-Konfiguration mit allen Token-Farben, Schriftgrößen, Radien, Schatten (`tailwind.config.ts`),
  Instrument Sans + IBM Plex Mono über `next/font` (`app/fonts.ts`), Favicon und Logos unter `public/brand/`,
  Titel-Vorlage `%s · <Name>`. Eine eigene Markenfarbe (`NEXT_PUBLIC_BRAND_COLOR`) ersetzt nur noch `--brand`.
- **Phase 2 — Komponenten:** `components/esg/*` unverändert aus dem Kit, Referenzseite `/design-system`
  (stimmt mit `design/reference/screens` überein).
- **Phase 3 — Rahmen (Teil):** Seitenleiste mit `<Logo />`, Navigation im Token-Stil (aktiv `bg-brand-soft text-brand`),
  Seitenkopf mit `text-heading-lg`, Primär-Knopf `bg-brand text-on-brand`.
- **Übergangsbrücke:** In `tailwind.config.ts` zeigen die alten Palettenklassen auf Tokens
  (`neutral-*` → surface/line/ink, `amber-*` → caution, `red-*` → critical, `emerald-*` → positive,
  `blue-*` → brand, `white` → surface-raised). Alle Seiten tragen damit sofort Farben und Dunkelmodus des Kits.

## Offen

- **Phase 3 Rest:** Kopfzeile mit aktivem Fonds und `SfdrBadge`, Fonds-Umschalter, Theme-Umschalter im Nutzermenü,
  mobile Navigation als Sheet.
- **Phase 4 — Seiten einzeln umstellen**, dabei Palettenklassen durch Token-Klassen ersetzen und
  `components/ui` durch `components/esg` (Badge → `StatusPill`, Tabellen → `DataTable`, Eingaben → `Field`,
  Fragebogen → `QuestionList`/`QuestionRow`). Reihenfolge nach Nutzung: Campaigns, ESG survey / Fund & GP survey,
  Review queue, Portfolio & Scope, Reports, PAI statement, Organisation, Team & Access, Rest.
- **Login-Seite:** fester dunkelblauer Verlauf (`app/auth/login/page.tsx`), noch nicht auf Tokens.
- **Phase 5:** Wenn Phase 4 durch ist, Übergangsbrücke aus `tailwind.config.ts` entfernen und per CI-Grep
  Palettenklassen, Hex-Werte und `dark:`-Farbvarianten ausschließen (DESIGN.md, Regeln 1 und 2).
- **Name:** Das Produkt heißt **ESG Desk** (2026-10-14); `NEXT_PUBLIC_BRAND_NAME` überschreibt ihn für ein White-Label.
