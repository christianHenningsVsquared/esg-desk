# ESG Desk — Datenmodell

Beschreibt das `int_esg`-Schema (auf Deutsch). Das SQL dazu liegt in
[`../db/schema.sql`](../db/schema.sql) und gilt für die eigene ESG-Datenbank,
siehe [`../db/README.md`](../db/README.md).

---

## Der eine Satz

> Ein **Wert** hängt an genau einem Tripel (Org-Einheit × Metrik × Periode). Alles
> andere ist entweder Struktur darüber (Baum, Rahmenwerke, Perioden), Prozess
> darum (Anfragen, Aufgaben, Freigaben) oder Ausgabe daraus (Berichte,
> Dashboards).

Wenn dieser Satz hält, ist „Collect Once, Report Many" ein reines
Mapping-Problem — und kein Datenmigrations-Problem.

---

## Kern: die Werte-Achse

```
   org_units            metrics              reporting_periods
  (Baum: Fonds →       (Definition:         (FY2026, Q1 2026, …)
   Firma → Standort)    Einheit, Typ,
        │               Aggregation)               │
        └───────────────────┬─────────────────────┘
                            │
                     metric_values
              (ein Wert + Quelle + Status)
                            │
                       ┌────┴─────┐
                   evidence    value_history
                 (Belegdatei)   (Audit-Trail)
```

`metric_values` trägt einen Unique-Index auf `(org_unit_id, metric_id, period_id)`
— genau **ein** Wert pro Tripel. Korrekturen überschreiben und landen in
`value_history`; sie erzeugen keine zweite Zeile. Ohne diese Regel fallen
Aggregation und Reporting auseinander (welcher von zwei Werten für dieselbe
Firma und Periode zählt?).

### Warum getrennte Wertspalten statt einer `jsonb`-Spalte

`metric_values` hat `value_number`, `value_text`, `value_bool`, `value_date` und
`value_json`, gesteuert von `metrics.value_type`, mit einem CHECK, dass genau
eine gesetzt ist. Der Grund ist Aggregation: `SUM(value_number)` über einen
Teilbaum muss ein Index-Scan sein, kein JSON-Cast pro Zeile. `value_json` bleibt
für Auswahl-Listen und strukturierte Antworten (z. B. Scope-3-Aufschlüsselungen).

---

## Mehrere Fonds, gemeinsame Unternehmen

Ein Portfoliounternehmen hängt **nicht** mehr als Kind unter seinem Fonds. Die
Beteiligung ist eine eigene Tabelle:

```
  org_units (kind='fund')          org_units (kind='company')
        │                                    │
        └──────── fund_holdings ─────────────┘
                  (n:m, Quote, Halteperiode)
```

Der Grund ist die Anforderung „einmal eintragen, mit mehreren Fonds teilen".
Als Baumkante ginge das nicht: halten zwei Fonds dieselbe Firma, gäbe es sie
zweimal im Baum — zwei `org_unit_id`, zwei Fragebögen, zwei Datensätze für
dieselbe Realität.

**Das Teilen ist keine Funktion, sondern eine Folge des Schlüsseldesigns.** Ist
eine Firma genau eine Einheit, lässt der Unique-Index auf
`metric_values(org_unit_id, metric_id, period_id)` gar keinen zweiten Wert zu.
Beide Fonds lesen denselben. Gebaut werden musste nur der Rest:

- **Sichtbarkeit** — `visible_org_units()` erreicht die Firmen nicht mehr über
  den Pfad und nimmt deshalb einen Zweig über `fund_holdings` dazu.
- **Aggregation** — `rollup_metric()` steigt über eine Kantenliste ab, die
  Baumkanten *und* Beteiligungen vereinigt. Zwei rekursive Zweige lehnt
  Postgres ab (42P19).
- **Fragen-Dubletten** — zwei Kampagnen fragen dieselbe Metrik. Das Portal
  führt sie als eine Frage und markiert beim Speichern beide Positionen.

Die **Quote** wandert an die Beteiligung: zwei Fonds halten unterschiedliche
Anteile an derselben Firma, das ist keine Eigenschaft des Unternehmens.

Wer wen hält, ist nur für den eigenen Fonds sichtbar. Die RLS-Policy auf
`fund_holdings` filtert auf den eigenen Fonds — die Beteiligungsstruktur eines
Mitgesellschafters gehört ihm.

---

## Mandanteneigene Werte (Import durch den VC)

Historische Daten aus einer ausgefüllten Invest-Europe-Mappe übernimmt der VC selbst
(New campaign → „Create without sending — import data“ → `/new/import`). Sie landen
**nicht** in `metric_values`, denn das sind die Antworten der Firma für alle ihre
Investoren, und die schreibt nur die Firma (Sicherheitsprüfung H1). Stattdessen:
`tenant_values (tenant_id, org_unit_id, metric_id, period_id)` — nur für diesen
Mandanten sichtbar (RLS), geschrieben nur von seinen Admins.

Gelesen werden sie dort, wo der Mandant „freigegebene Werte“ liest — IE-Export
(`collectTemplateAnswers`), Datenexport, PAI (`fund-calc`) —, und zwar nur, wenn es
**keine** vom Mandanten freigegebene Antwort der Firma gibt. Die Firma und andere VCs
sehen sie nie.

---

## Fondseigene Zusatz-KPIs

Mehrere Fonds erheben bei derselben Firma Invest Europe; einzelne Fonds wollen
darüber hinaus eigene Kennzahlen. Dafür tragen `frameworks` und `metrics` eine
optionale Spalte `owner_org_unit_id`:

| `owner_org_unit_id` | Bedeutung |
| ------------------- | --------- |
| `NULL` | gemeinsame Definition (Invest Europe, VSME, …), jeder Fonds kann sie erheben |
| Fonds-ID | Zusatz-KPIs dieses Fonds („Fonds 3 — Zusatz-KPIs") |

Sichtbar ist eine fondseigene Definition für alle, die den Fonds sehen, **und**
für die Firmen, die in einer Erhebung danach gefragt werden
(`metric_asked()` / `framework_asked()`). Ohne den zweiten Zweig könnte die
Firma die Frage nicht beantworten, weil sie den Fonds selbst nicht sieht.
Ein anderer Fonds sieht sie nicht.

Erhoben wird eine Zusatz-KPI wie alles andere: eigene Kampagne des Fonds
(Wizard, Schritt 5), Positionen in `request_items`, Wert in `metric_values`.
Im Firmenportal laufen alle Kampagnen einer Periode zu **einem** Fragebogen
zusammen, jede Metrik genau einmal, markiert mit „alle Fonds" oder „nur
Fonds 3". Die Kampagnen dafür liefert `portal_requests()`, weil eine
Kontaktperson der Firma `data_requests` des Fonds per RLS nicht sieht.

## Struktur: der Org-Baum (§2.1)

`org_units` ist ein Adjazenzbaum mit `parent_id` plus einer
materialisierten `path`-Spalte (`ltree`-Stil als `text[]` der Vorfahren-IDs).

- **Warum beides:** `parent_id` ist die Wahrheit, `path` macht
  „alle Nachfahren von X" zu einem Index-Treffer statt einer rekursiven CTE pro
  Query. Wichtig, weil *jede* RLS-Policy und *jede* Aggregation diese Frage
  stellt. `path` wird per Trigger gepflegt, nie von Hand geschrieben.
- **`kind`:** `manager` | `fund` | `company` | `business_unit` | `site`. Die
  Hierarchie wird per CHECK-Trigger validiert (ein `site` hängt nicht direkt
  unter einem `fund`), nicht per Konvention.
- **Drei Ebenen, drei Beziehungen:**
  - **Manager (GP) → Fonds:** `org_units.manager_id` am Fonds (1 Manager : n
    Fonds). Bewusst keine Baumkante: sonst flösse der Fonds in Aggregationen
    des Managers, und eine Mitgliedschaft am Manager erbte sich auf alle Fonds.
    Der Manager beantwortet das Invest-Europe-Blatt „GP level“ einmal.
  - **Fonds ↔ Portfoliounternehmen:** `fund_holdings` (n:m, Quote je Fonds).
  - **Unternehmen → Untereinheiten:** Baumkante `parent_id` (Tochterfirma,
    Geschäftseinheit, Standort) — die rollen in die Zahlen des Unternehmens auf.
  - Manager und Fonds sind immer Wurzeln. Früher stand der GP als
    Wurzel-`company` im Baum; `schema.sql` stuft solche Einheiten (GP-Kampagne,
    keine Beteiligung, keine Kinder) zu `manager` um.
- **`ownership_pct`:** Beteiligungsquote der Elterneinheit. Trägt die
  PCAF-Attribution (§2.6) — finanzierte Emissionen sind quotal, nicht
  vollkonsolidiert. Deshalb steht die Quote im Baum und nicht erst im
  Carbon-Modul.
- **`core_investment_id`:** optionaler Verweis auf eine Beteiligung in einem
  externen Bestandssystem. Wird von der App nicht benötigt und kann leer bleiben.

---

## Struktur: Rahmenwerke (§2.7) und das Mapping (§2.3)

```
  frameworks (esrs, version '2024')
      │
      └── framework_datapoints (E1-6_01, "Gross Scope 1 GHG emissions", tCO2e)
                 │
                 │  n:m
                 │
      metric_datapoint_map ──── metrics (ghg_scope1, tCO2e, sum)
```

Das n:m-Mapping ist der technische Kern des Produktversprechens: eine interne
Metrik speist beliebig viele Framework-Datenpunkte, ein Framework-Datenpunkt kann
sich aus mehreren Metriken zusammensetzen.

**Rahmenwerke sind versioniert** (`frameworks.version`, `effective_from`), weil
Regulatorik sich ändert. Eine Neuversion erzeugt neue `framework_datapoints`; die
alte bleibt, damit ein FY2025-Bericht reproduzierbar bleibt. Ein Bericht
referenziert immer eine konkrete `framework_id`, nie nur einen `framework_key`.

**`metric_datapoint_map.transform`** hält den Umrechnungs-/Zuordnungshinweis
(Einheitenfaktor, Teilmenge, Vorzeichen) als `jsonb`. Bewusst datengetrieben
statt Code pro Rahmenwerk — sonst wird jedes neue Framework ein Deployment.

---

## Prozess: Datenanfragen (§2.2, §2.15)

```
  data_requests  (FY2026 VSME-Erhebung, Frist 31.03.)
      │
      └── request_items (org_unit × metric × assignee × status)
                 │
                 └──► schreibt bei Submit nach metric_values
```

`request_items` ist die Arbeitseinheit: eine Zeile = ein Datenpunkt, den eine
konkrete Person für eine konkrete Einheit liefern soll. Das ist gleichzeitig das
Aufgaben-Objekt aus §2.15 — kein separates `tasks`-Konzept, weil jede Aufgabe in
diesem Produkt an einem Datenpunkt hängt.

**Smart Mapping / Wiederverwendung** (§2.2) ist damit eine Query, kein Modul:
beim Anlegen einer Anfrage prüfen, ob für `(org_unit, metric, Vorperiode)` ein
`approved`-Wert existiert, und das `request_item` mit diesem Vorschlag
vorbelegen.

---

## Ausgabe: Berichte (§2.8)

`reports` = (Rahmenwerk-Version × Periode × Org-Einheit × Version × Status).
Datenpunktwerte kommen zur Renderzeit über das Mapping aus `metric_values`;
Freitexte liegen in `report_narratives`.

**Ein veröffentlichter Bericht muss reproduzierbar sein.** Deshalb schreibt der
Übergang nach `published` einen Snapshot in `report_snapshots` (`jsonb`): die
gerenderten Werte zum Freigabezeitpunkt. Ohne Snapshot ändert eine spätere
Wertkorrektur rückwirkend einen testierten Bericht — genau das, was ein Prüfer
beanstandet.

---

## Querschnitt: Audit-Trail (§2.17)

Zwei Ebenen, absichtlich getrennt:

- **`value_history`** — jede Änderung an `metric_values` (alt → neu, wer, wann,
  warum). Fachlich, wird im UI am Datenpunkt gezeigt.
- **`audit_log`** — generisch (Actor, Action, Entity, Diff) für alles andere:
  Freigaben, Rechteänderungen, Framework-Versionen, Report-Publishing.
  Append-only, keine UPDATE/DELETE-Policy.

Beides ab MVP, nicht später — ein Audit-Trail, der erst in Stufe 2 kommt, hat für
die erste Berichtsperiode keine Historie.

---

## Berechtigungen (§2.19)

App-Zugriff und Rolle kommen aus `iam.user_app_access` (`app_key='esg'`), siehe
[`AUTH.md`](AUTH.md). *Innerhalb* der App gilt zusätzlich eine
**org-unit-scoped** Sicht:

`org_unit_members (org_unit_id, user_id, role)` + die RLS-Helper
`int_esg.visible_org_units()`. Eine Zeile in `metric_values` ist sichtbar, wenn
ihre `org_unit_id` in einem Teilbaum liegt, auf dem der User Mitgliedschaft hat —
per `path`-Prefix-Match, deshalb die materialisierte `path`-Spalte oben.

Das trägt den externen Datengeber aus §2.2: eine Portfolio-Kontaktperson bekommt
`external_contributor` auf genau ihrer `company`-Einheit und sieht dadurch
nichts vom restlichen Portfolio — ohne separates Mandantenkonzept.

---

## Was im MVP-Schema *nicht* drin ist

Bewusst später, damit die MVP-Tabellen nicht auf Vermutungen aufbauen:

| Modul | Grund |
| ----- | ----- |
| DMA (§2.5) | Braucht den ESRS-IRO-Katalog und die Skalen-Definitionen aus dem Live-Tool ([`OPEN_QUESTIONS.md`](OPEN_QUESTIONS.md)). |
| Emissionsfaktoren (§2.6) | Faktoren-Quelle noch nicht entschieden (DEFRA vs. spend-based vs. beides) — das bestimmt die Tabellenform. |
| Ziele & Maßnahmen (§2.10) | Klein und unabhängig; hängt nur an `metrics`. Kein Grund, es vorzuziehen. |
| Dashboards (§2.11) | Widget-Konfiguration ist UI-State, kein Domänenmodell. |
| GVA (§2.13), Benchmarking (§2.14) | Stufe 3. |
