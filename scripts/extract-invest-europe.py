#!/usr/bin/env python3
"""
Erzeugt lib/templates/invest-europe-<Jahr>.ts aus der Invest-Europe-Arbeitsmappe.

  python3 scripts/extract-invest-europe.py <xlsx> lib/templates/invest-europe-2025.ts
  python3 scripts/extract-invest-europe.py --version 2026 <xlsx> lib/templates/invest-europe-2026.ts

Ab 2026 gibt es je Fassung eine eigene Datei; die 2025er bleibt für alte Zyklen
und den Upload alter Arbeitsmappen stehen (VERSIONS unten).

Braucht openpyxl (nicht im Projekt; venv oder pipx nutzen). Die erzeugte Datei
wird eingecheckt — der Import in der App liest sie, nicht die Excel. Damit ist
der Katalog reproduzierbar abgeleitet statt abgetippt, und ein Wechsel auf die
2026er-Fassung ist ein erneuter Lauf mit neuer Quelldatei.

WARUM DAS FULL-BLATT: Die drei PC-Blätter sind kumulative Sichten auf denselben
Katalog. Minimum zeigt 29 Zeilen, Intermediate dieselben plus mehr, Full alles —
und nur Full trägt alle drei Tier-Marker nebeneinander. Es ist die Obermenge,
die anderen beiden sind daraus ableitbar.
"""
import json, re, sys, zipfile
import openpyxl

# Spaltenlayout je Blatt, 0-basiert. Die Blätter sind unterschiedlich breit,
# weil jedes eine Tier-Spalte mehr trägt als das vorige.
SHEETS = [
    dict(sheet="3. Full PC (>250 FTE)",      level="pc",
         ref=0, tiers={"minimum": 1, "intermediate": 2, "full": 3},
         label=4, unit=5, sfdr=8, esrs=9, sect=1, answer=7),
    dict(sheet="5. Additional - Fund level", level="fund",
         ref=0, tiers={}, label=2, unit=3, sfdr=None, esrs=None, sect=1, answer=5),
    dict(sheet="6. Additional - GP level",   level="gp",
         ref=0, tiers={}, label=2, unit=3, sfdr=None, esrs=None, sect=1, answer=5),
]


# Einheiten hinter „#, …" in der Vorlage — englisch, weil Portfoliounternehmen
# die App auf Englisch sehen. Beträge haben KEINE feste Währung: die Vorlage
# rechnet in der Berichtswährung der Firma (Frage 0.1.12). „(currency)" ist ein
# Platzhalter, den die KPI-Eingabe durch die gewählte Währung ersetzt
# (app/(app)/portal, CURRENCY_TOKEN).
CURRENCY_TOKEN = "(currency)"
NUMBER_UNITS = {
    "tco2e": "tCO2e",
    "million": "m " + CURRENCY_TOKEN,
    "currency": CURRENCY_TOKEN,
    "kwh": "kWh",
    "gwh": "GWh",
    "tonnes": "t",
    "days": "days",
}

# „#"-Einheiten nach dem Hinweis in der Klammer: „# (FTE - decimal)",
# „# (headcount - integer)", „# (decimal)" (in der Vorlage stets FTE).
def count_unit(flat: str) -> str:
    low = flat.lower()
    if "headcount" in low:
        return "headcount"
    if "fte" in low or low == "# (decimal)":
        return "FTE"
    return "count"


def paren_groups(text: str):
    """Inhalte aller Klammern auf oberster Ebene, verschachtelte inklusive Inhalt."""
    out, depth, start = [], 0, None
    for i, ch in enumerate(text):
        if ch == "(":
            if depth == 0:
                start = i + 1
            depth += 1
        elif ch == ")" and depth > 0:
            depth -= 1
            if depth == 0 and start is not None:
                out.append(text[start:i])
    return out


# Definitionsblätter: Reference | Metric | Definition | Unit | Additional guidance | More information.
# Die Ausfüllhilfe je Frage — in der Vorlage auf eigenen Blättern, in der App
# direkt an der Frage (lib/db/portal.ts → help).
DEFINITION_SHEETS = {
    "pc": "7. Definitions - PC",
    "fund": "8. Definitions - Fund",
    "gp": "9. Definitions - GP",
}


# Floskeln der Vorlage, die in der App nichts erklären: Excel-Bezüge („via the
# dropdown", „this tab") und Adressaten-Hinweise. Entscheidung 2026-10-07.
BOILERPLATE = [
    "[for use by GPs and invested LPs]",
    "(please specify via the dropdown)",
    "Please specify via the dropdown.",
    "Please note that this tab is for information purposes only and does not include any concrete guidance.",
]


# Definitionen, die wir bewusst anders formuliert als die Vorlage. Schlüssel:
# (Blatt-Ebene, Referenz). Beim Namen soll klar sein, dass die Rechtsform dazugehört.
DEFINITION_OVERRIDES = {
    ("pc", "0.1.1"): "Legal name of the portfolio company as registered, including the legal form (e.g. GmbH, SAS, Ltd).",
    ("fund", "0.1.1"): "Legal name of the fund as registered, including the legal form (e.g. GmbH & Co. KG, SCSp).",
    ("gp", "0.0.1.1"): "Legal name of the GP / management company as registered, including the legal form (e.g. GmbH).",
}


PARAGRAPH = chr(10) * 2

# Abschnittstitel kürzen, wo das Tool den Hinweis selbst umsetzt:
# „(These questions should only be answered if 'Article 8' was selected …)" → die Blöcke
# werden je nach 1.1.1 ausgegraut (lib/conditional.ts).
SECTION_OVERRIDES = {
    ("fund", "1.2"): "EU SFDR – Article 8",
    ("fund", "1.3"): "EU SFDR – Article 9",
}

# Fragetexte, die ohne ihre Elternfrage nicht verständlich sind (Entscheidung
# 2026-10-07): „Predominant methodology used" steht dreimal untereinander.
LABEL_OVERRIDES = {
    ("pc", "2.2.3.1"): "Predominant methodology used (Scope 1)",
    ("pc", "2.2.4.1"): "Predominant methodology used (Scope 2)",
    ("pc", "2.2.5.1"): "Predominant methodology used (Scope 3)",
    ("pc", "2.2.5.18"): "If available - Emissions for the primary Scope 3 category",
    ("pc", "2.2.5.20"): "If available - Emissions for the secondary Scope 3 category",
    ("gp", "1.1.4.1"): "Predominant methodology used (Scope 1)",
    ("gp", "1.1.5.1"): "Predominant methodology used (Scope 2)",
    ("gp", "1.1.6.1"): "Predominant methodology used (Scope 3)",
}

# Berechnete Fragen (metrics.formula, ausgewertet in lib/formula.ts): Die Firma
# gibt Gesamt und „inside EU" ein, „outside EU" ist die Differenz — eine Eingabe
# weniger und kein Widerspruch möglich. Entscheidung 2026-10-07.
FORMULAS = {
    ("pc", "0.1.9.2"): {"op": "difference", "of": ["ie2025_pc_0_1_9", "ie2025_pc_0_1_9_1"]},
    ("pc", "0.1.10.2"): {"op": "difference", "of": ["ie2025_pc_0_1_10", "ie2025_pc_0_1_10_1"]},
    ("pc", "0.1.11.2"): {"op": "difference", "of": ["ie2025_pc_0_1_11", "ie2025_pc_0_1_11_1"]},
    # SOCIAL › DE&I: männliche FTE = FTE gesamt (0.1.7) − weiblich − nicht-binär − andere
    ("pc", "3.1.4"): {"op": "difference", "of": ["ie2025_pc_0_1_7", "ie2025_pc_3_1_1", "ie2025_pc_3_1_2", "ie2025_pc_3_1_3"]},
    # C-Suite gesamt und Gründer gesamt = Summe der Geschlechter
    ("pc", "3.1.5"): {"op": "sum", "of": ["ie2025_pc_3_1_6", "ie2025_pc_3_1_7", "ie2025_pc_3_1_8", "ie2025_pc_3_1_9"]},
    ("pc", "3.1.10"): {"op": "sum", "of": ["ie2025_pc_3_1_11", "ie2025_pc_3_1_12", "ie2025_pc_3_1_13", "ie2025_pc_3_1_14"]},
    # SFDR PAI 1: Gesamtemissionen = Scope 1 + Scope 2 (location / market) + Scope 3;
    # Scope 1 und 3 sind dieselben Metriken wie 2.2.3 / 2.2.5 (SAME_AS).
    # ENVIRONMENTAL › GHG: Total GHG emissions (2.2.2) = Scope 1 + 2 + 3, ebenso
    # als Summe des Vorhandenen.
    ("pc", "2.2.2"): {"op": "sum", "skipUnavailable": True, "of": ["ie2025_pc_2_2_3", "ie2025_pc_2_2_4", "ie2025_pc_2_2_5"]},
    # SFDR PAI 5: nicht erneuerbarer Verbrauch = gesamt − erneuerbar
    # (PAI 5.1 / 5.3 sind 2.4.1 / 2.4.2); Erzeugung gesamt = nicht erneuerbar + erneuerbar.
    ("pc", "PAI 5.2"): {"op": "difference", "of": ["ie2025_pc_2_4_1", "ie2025_pc_2_4_2"]},
    ("pc", "PAI 5.4"): {"op": "sum", "of": ["ie2025_pc_pai_5_5", "ie2025_pc_pai_5_6"]},
    # Fehlt ein Scope (nicht verfügbar / entfällt), zählt die Summe das Vorhandene
    # und vermerkt, was fehlt.
    ("pc", "PAI 1.5"): {"op": "sum", "skipUnavailable": True, "of": ["ie2025_pc_2_2_3", "ie2025_pc_pai_1_2", "ie2025_pc_2_2_5"]},
    ("pc", "PAI 1.6"): {"op": "sum", "skipUnavailable": True, "of": ["ie2025_pc_2_2_3", "ie2025_pc_pai_1_3", "ie2025_pc_2_2_5"]},
    # Scope 2 aus 2.2.4 übernehmen — in die Variante, die bei 2.2.4.1 gewählt ist;
    # die andere bleibt Eingabefeld, bei „Unspecified" beide.
    ("pc", "PAI 1.2"): {"op": "copy", "of": ["ie2025_pc_2_2_4"], "when": {"key": "ie2025_pc_2_2_4_1", "equals": "Location-based"}},
    ("pc", "PAI 1.3"): {"op": "copy", "of": ["ie2025_pc_2_2_4"], "when": {"key": "ie2025_pc_2_2_4_1", "equals": "Market-based"}},
    # GP: Total GHG emissions (1.1.3) = Scope 1 + 2 + 3, Summe des Vorhandenen
    ("gp", "1.1.3"): {"op": "sum", "skipUnavailable": True, "of": ["ie2025_gp_1_1_4", "ie2025_gp_1_1_5", "ie2025_gp_1_1_6"]},
    # Fondsebene DE&I: Total partners = Summe der Geschlechter (wie GP, 2026-10-08)
    ("fund", "2.1.1"): {"op": "sum", "of": ["ie2025_fund_2_1_2", "ie2025_fund_2_1_3", "ie2025_fund_2_1_4", "ie2025_fund_2_1_5"]},
    # GP DE&I: beide Totals sind die Summe der Geschlechter.
    ("gp", "2.1.1"): {"op": "sum", "of": ["ie2025_gp_2_1_2", "ie2025_gp_2_1_3", "ie2025_gp_2_1_4", "ie2025_gp_2_1_5"]},
    ("gp", "2.1.6"): {"op": "sum", "of": ["ie2025_gp_2_1_7", "ie2025_gp_2_1_8", "ie2025_gp_2_1_9", "ie2025_gp_2_1_10"]},
    # GOVERNANCE › Board composition: gesamt = Summe der Geschlechter
    ("pc", "4.1.1"): {"op": "sum", "of": ["ie2025_pc_4_1_2", "ie2025_pc_4_1_3", "ie2025_pc_4_1_4", "ie2025_pc_4_1_5"]},
    # SOCIAL › Employment
    # Organic Net New Hires = FTE − FTE Vorjahr − (M&A-Zugänge − M&A-Abgänge); darf negativ sein
    ("pc", "3.3.7"): {"op": "linear", "allowNegative": True,
                      "of": ["ie2025_pc_0_1_7", "ie2025_pc_0_1_8", "ie2025_pc_3_3_5", "ie2025_pc_3_3_6"], "coef": [1, -1, -1, 1]},
    # Total Net New Hires = FTE − FTE Vorjahr; darf negativ sein
    ("pc", "3.3.8"): {"op": "linear", "allowNegative": True,
                      "of": ["ie2025_pc_0_1_7", "ie2025_pc_0_1_8"], "coef": [1, -1]},
    # Annual Turnover for FTEs = Abgänge EU + Abgänge außerhalb EU − Abgänge durch M&A
    ("pc", "3.3.9"): {"op": "linear",
                      "of": ["ie2025_pc_3_3_3", "ie2025_pc_3_3_4", "ie2025_pc_3_3_6"], "coef": [1, 1, -1]},
}

# Eigene Hinweise, die vor die „Additional guidance" der Vorlage gesetzt werden.
WATER_ZERO = "If your company does not discharge any pollutants to water, enter 0. Use \"N/A\" only if this is not measured."
WASTE_ZERO = "If your company does not generate any hazardous or radioactive waste, enter 0. Use \"N/A\" only if this is not measured."

ENERGY_PRODUCTION_ZERO = "If the company does not produce energy itself, enter 0."

# PAI 6.1–6.9 „Section X …": gemeint sind die EIGENEN Tätigkeiten der Firma
# (NACE-Abschnitt dessen, was sie herstellt/verkauft), nicht die Branchen der
# Kunden — daher im Fragetext und in „How to answer".
OWN_SECTOR_PREFIX = "Own activities in "
# Je Frage das passende Beispiel: Kundenbranche = der Abschnitt der Frage.
HIGH_IMPACT_SECTORS = {
    1: ("A", "Agriculture, forestry and fishing", "agricultural, forestry or fishing companies"),
    2: ("B", "Mining and quarrying", "mining companies"),
    3: ("C", "Manufacturing", "manufacturers"),
    4: ("D", "Electricity, gas, steam and air conditioning supply", "energy suppliers"),
    5: ("E", "Water supply, sewerage, waste management and remediation activities", "water or waste management companies"),
    6: ("F", "Construction", "construction companies"),
    7: ("G", "Wholesale and retail trade, repair of motor vehicles and motorcycles", "wholesalers or retailers"),
    8: ("H", "Transportation and storage", "logistics companies"),
    9: ("L", "Real estate activities", "real estate companies"),
}


def own_sector_hint(n: int) -> str:
    letter, name, customers = HIGH_IMPACT_SECTORS[n]
    return (
        "Answer for your company's own business activities – the NACE section of what you produce or sell "
        f"(see 0.1.6) – not for the sectors of your customers. Example: a software company selling to {customers} "
        f"is in section J 'Information and communication', so it answers No for section {letter} '{name}'."
    )

GUIDANCE_PREFIX = {
    # FTE Ende Vorjahr: kein „Not available" — Neugründungen tragen 0 ein.
    ("pc", "0.1.8"): "If the company was founded during the reporting year, enter 0.",
    ("pc", "2.5.1"): WATER_ZERO,
    ("pc", "PAI 8.1"): WATER_ZERO,
    ("pc", "2.5.2"): WASTE_ZERO,
    ("pc", "PAI 9.1"): WASTE_ZERO,
    ("pc", "PAI 5.5"): ENERGY_PRODUCTION_ZERO,
    # GP Environmental
    ("gp", "1.1.7"): "If you did not offset any emissions, enter 0.",
    ("gp", "2.2.1"): "Number of FTEs who left during the reporting year, excluding M&A. If nobody left, enter 0.",
    ("gp", "1.1.9"): "If you have no emission reduction target, tick “N/A” and say so in the reason.",
    ("gp", "1.1.6.2"): (
        "If you do not (yet) calculate financed emissions (Scope 3 category 15), tick “N/A” and give a short reason."
    ),
    **{("pc", f"PAI 6.{n}"): own_sector_hint(n) for n in range(1, 10)},
    ("pc", "PAI 5.6"): ENERGY_PRODUCTION_ZERO,
    ("pc", "0.1.2.1"): (
        "Companies registered in an EU commercial register (e.g. a German GmbH in the Handelsregister) have an EUID: "
        "choose \"EUID\" and enter your register number above (e.g. HRB 123456, Amtsgericht München). "
        "An LEI is only needed if you already have one. If none of the systems applies (e.g. a non-EU company "
        "without LEI or D-U-N-S Number), tick \"Not available\"."
    ),
}


def clean_text(text: str) -> str:
    for phrase in BOILERPLATE:
        text = text.replace(phrase, "")
    # „… used via the dropdown." → „… used." — die App hat ihr eigenes Dropdown oder keins.
    text = re.sub(r"\s*via the dropdown", "", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    return re.sub(r"\s+([.,;])", r"\1", text).strip(" \n\t-")


def read_definitions(wb, sheet: str):
    """ref → {definition, guidance, links}. Nur Zeilen mit einer Referenz wie 1.2.3 oder PAI 1.1."""
    out = {}
    ws = wb[sheet]
    for r in ws.iter_rows(min_row=6, max_col=6, values_only=True):
        cells = [("" if c is None else str(c).strip()) for c in (list(r) + [None] * 6)[:6]]
        ref = cells[0]
        if not re.match(r"^(PAI\s+)?\d+(\.\d+)+$", ref):
            continue
        definition, guidance, more = clean_text(cells[2]), clean_text(cells[4]), cells[5]
        if definition and definition == cells[1]:   # Abschnittszeile wiederholt den Titel
            continue
        links = [u for u in re.split(r"\s+", more) if u.startswith("http")]
        if definition or guidance or links:
            out[ref] = dict(definition=definition or None, guidance=guidance or None, links=links)
    return out


def parse_unit(raw: str):
    """Rohe Einheit der Vorlage → (value_type, unit, choices).

    Die Vorlage kodiert den Typ in Prosa: „Y/N (dropdown)", „# (decimal)",
    „Text (dropdown)\n(a; b; c)". Auswahllisten stehen in einer zweiten Klammer.
    """
    raw = (raw or "").strip()
    flat = " ".join(raw.split())
    choices = None
    # letzte Klammer mit Semikolons = Optionsliste. Klammern können verschachtelt
    # sein („(Legal Entity Identifier (LEI); Bureau van Dijk; …)"), deshalb kein
    # Regex ohne Verschachtelung — der ließ 0.1.2.1 als Freitext durchfallen.
    groups = paren_groups(flat)
    with_semicolon = [g for g in groups if ";" in g]
    if with_semicolon:
        choices = [c.strip() for c in with_semicolon[-1].split(";") if c.strip()]
    head = re.split(r"\s*\(", flat)[0].strip()

    if head.startswith("Y/N"):
        # Mit Optionsliste ist es eine Auswahl, ohne eine echte Ja/Nein-Frage.
        return ("choice", None, choices) if choices else ("boolean", None, None)
    if head.startswith("Text"):
        return ("choice", None, choices) if choices else ("text", None, None)
    if head == "#, tCO2e":
        return ("number", "tCO2e", None)
    if head == "#" or head.startswith("# "):
        return ("number", count_unit(flat), None)
    # „#, <Einheit>": eine Zahl mit Einheit. Früher fielen diese Felder unten
    # durch und landeten als Freitext — Umsatz, Energie, Abfall ließen sich
    # dann weder summieren noch für PAI-Kennzahlen verwenden.
    if head.startswith("#,"):
        suffix = head[2:].strip()
        unit = NUMBER_UNITS.get(suffix.lower())
        if unit:
            return ("number", unit, None)
    if head == "%":
        return ("number", "%", None)
    if head.startswith("tCO2e"):
        return ("number", head, None)
    if head == "YYYY":
        return ("number", "year", None)
    if head.lower().startswith("tick the box"):
        # „Ankreuzen, wenn zutreffend" — in der App eine Ja/Nein-Frage.
        return ("boolean", None, None)
    if head.startswith("NACE"):
        return ("text", None, None)
    if not head:
        return ("text", None, None)
    # Alles Übrige ist in der Vorlage eine wiederholte Beschriftung statt einer
    # Einheit — als Freitext behandeln, nicht raten.
    return ("text", None, None)


# Datenpunkte, deren Einheit in der Vorlage "#" ist, die aber keine zählbare
# Größe sind. Bewußt eine explizite Liste statt einer Heuristik: es ist genau
# einer, und "Business identification number" von "Number of board members" per
# Regex zu trennen ginge regelmäßig schief. Ein LEI ist alphanumerisch und wäre
# als numeric nicht speicherbar.
FORCE_TEXT = {("pc", "0.1.2")}

# PAI 6.x.1 „Energy consumption in GWh": abgefragt in kWh wie 2.4.1 (Startups
# landen sonst bei 0,00005 GWh), im Export zurück in GWh.
# Der Faktor steht am Mapping (metric_datapoint_map.transform = {"scale": …}).
KWH_FOR_GWH = {("pc", f"PAI 6.{n}.1") for n in range(1, 10)}
KWH_HINT = (
    "Enter the energy consumption in kWh, as in 2.4.1 Total energy consumption. "
    "The Invest Europe export converts it to GWh (1 GWh = 1,000,000 kWh)."
)
# PAI 6.x.2 „Gross revenue" in vollen Beträgen, wie 0.1.9.
SECTOR_REVENUE = {("pc", f"PAI 6.{n}.2") for n in range(1, 10)}
SECTOR_REVENUE_HINT = "Enter the full amount (e.g. 2,500,000 for 2.5 m), as in 0.1.9 Annual gross revenue."

# Umsatz, Bilanzsumme, Turnover (0.1.9–0.1.11.2): die Vorlage will Mio., abgefragt
# wird der volle Betrag; der Export rechnet zurück.
FULL_FOR_MILLIONS = {
    ("pc", r) for r in ("0.1.9", "0.1.9.1", "0.1.9.2", "0.1.10", "0.1.10.1", "0.1.10.2", "0.1.11", "0.1.11.1", "0.1.11.2")
}
FULL_AMOUNT_NOTE = (
    "Enter the full amount (e.g. 2,500,000 for 2.5 m). Invest Europe reports this figure in millions - "
    "the export converts it automatically."
)

# Fragen, die die Vorlage im SFDR-PAI-Teil wörtlich wiederholt. Sie bekommen
# die Metrik der Hauptfrage statt einer eigenen: die Firma beantwortet sie
# einmal, und beide Datenpunkte im Bericht zeigen denselben Wert. Nur Paare mit
# identischer Frage und Einheit — Scope 1–3 (2.2.3–2.2.5 vs. PAI 1.x) und der
# Gender Pay Gap (3.2.1 vs. PAI 12.1) sind anders formuliert und bleiben
# getrennt, bis fachlich geklärt ist, dass sie dasselbe meinen.
SAME_AS = {
    ("pc", "PAI 1.1"): "2.2.3",   # Total Scope 1 GHG emissions (Environmental › GHG emissions)
    ("pc", "PAI 1.4"): "2.2.5",   # Total Scope 3 GHG emissions
    ("pc", "PAI 7.1"): "2.6.1",   # Biodiversity-sensitive areas (wortgleiche Definition)
    ("pc", "PAI 12.1"): "3.2.1",  # Unadjusted gender pay gap
    ("pc", "PAI 5.1"): "2.4.1",   # Total energy consumption
    ("pc", "PAI 5.3"): "2.4.2",   # Renewable energy consumption
    ("pc", "PAI 8.1"): "2.5.1",   # Emissions to water
    ("pc", "PAI 9.1"): "2.5.2",   # Hazardous and radioactive waste generated
    ("pc", "PAI 13.1"): "4.1.2",  # Number of female board members
    ("pc", "PAI 13.2"): "4.1.5",  # Number of male board members
    ("pc", "PAI 13.3"): "4.1.1",  # Total number of board members
}


def aggregation(level: str, ref: str, value_type: str, unit) -> str:
    """Wie ein Wert über den Org-Baum aufaddiert wird.

    Standard ist `none`, und das ist keine Bequemlichkeit: das Invest-Europe-
    Reporting wird **je Portfoliounternehmen** ausgefüllt. Was auf Fondsebene
    zusammengefaßt wird, definiert die Vorlage in einem eigenen Blatt
    ("4. Aggregated PC level") mit eigenen Regeln — das hier automatisch zu
    summieren würde Zahlen erzeugen, die niemand so hergeleitet hat.

    Summiert wird nur, wo die Addition fachlich unstrittig ist: Kopfzahlen und
    Emissionen. Prozentsätze bleiben `none` — ein ungewichteter Mittelwert über
    Portfoliounternehmen ist irreführend.
    """
    if value_type != "number":
        return "none"
    return "sum" if unit in ("FTE", "headcount", "count", "tCO2e") else "none"


def slug(ref: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", ref.lower()).strip("_")


# ─── Fassungen ──────────────────────────────────────────────────────────────
# Werte hängen an der Metrik, nicht an der Frage (metric_values je Metrik und
# Periode). Eine Frage, die es schon 2025 gab, behält deshalb ihren 2025er-
# Schlüssel — sonst fehlte im 2026er Export die Vorperiode, und alle Regeln in
# lib/ (conditional, carry-forward, not-available …) griffen nicht mehr.
# Eine neue Metrik (Präfix der Fassung) bekommt nur, was 2025 nicht gab oder
# sich an der Metrik selbst geändert hat: Typ, Einheit, Auswahl, Formel. Das
# prüft check_continuity() gegen die 2025er-Datei — ein Treffer bricht ab.
VERSIONS = {
    "2025": dict(prefix="ie2025", continues={}, new_metric=set(), formulas={}, choices_extend=set()),
    # Quelle der Zuordnung: Blatt „11. 2025-2026 Changes" der Vorlage.
    "2026": dict(
        prefix="ie2026",
        # Umnummeriert (2026 → 2025): GP-Policies und -Vorfälle wandern unter den
        # neuen Abschnitt 0.2 „Legal and policy"; die PC-Vorfallsbeschreibung hängt
        # jetzt als 0.3.1.1.1 an der Anzahl.
        continues={
            ("pc", "0.3.1.1.1"): "0.3.1.2",
            ("gp", "0.2.1.1"): "0.1.3.1",
            ("gp", "0.2.1.2"): "0.1.3.2",
            ("gp", "0.2.1.3"): "0.1.3.3",
            ("gp", "0.2.1.4"): "0.1.3.4",
            ("gp", "0.2.1.5"): "0.1.3.5",
            ("gp", "0.2.1.6"): "0.1.3.6",
            ("gp", "0.2.1.7"): "0.1.3.9",
            ("gp", "0.2.1.8"): "0.1.3.12",
            ("gp", "0.3.1"): "0.2.1",
            ("gp", "0.3.1.1"): "0.2.2",
            ("gp", "0.3.2"): "0.2.3",
        },
        # Gleiche Frage, andere Metrik: 2.3.3 neue Auswahl (EDCI), 4.2.2.3 Y/N →
        # Yes/No/N/A, 3.3.9 rechnet aus „Total Leavers" statt EU/Nicht-EU.
        new_metric={("pc", "2.3.3"), ("pc", "4.2.2.3"), ("pc", "3.3.9")},
        formulas={
            ("pc", "3.3.9"): {"op": "linear", "of": ["ie2026_pc_3_3_10", "ie2025_pc_3_3_6"], "coef": [1, -1]},
        },
        # Nur erweitert („Other" dazu): alte Antworten bleiben gültig, die Metrik
        # bekommt die längere Liste (lib/db/templates.ts → importTemplate).
        choices_extend={("pc", "0.1.2.1")},
    ),
}
VERSION = "2025"
BASELINE = "lib/templates/invest-europe-2025.ts"


def baseline_datapoints():
    """Datenpunkte der 2025er-Datei je (Ebene, metricKey) — Bezug für die Kontinuität."""
    out, level = {}, None
    for line in open(BASELINE, encoding="utf-8"):
        m = re.match(r'\s*level: "(\w+)"', line)
        if m:
            level = m.group(1)
        t = line.strip()
        if t.startswith('{"ref"'):
            d = json.loads(t.rstrip(","))
            # Eine Metrik kann mehrere Fragen haben (SAME_AS: PAI 13.3 = 4.1.1).
            out.setdefault((level, d["metricKey"]), []).append(d)
    return out


def metric_key(level: str, ref: str) -> str:
    v = VERSIONS[VERSION]
    if VERSION == "2025":
        return f"ie2025_{level}_{slug(ref)}"
    if (level, ref) in v["new_metric"]:
        return f'{v["prefix"]}_{level}_{slug(ref)}'
    old = v["continues"].get((level, ref), ref)
    key = f"ie2025_{level}_{slug(old)}"
    return key if (level, key) in BASE else f'{v["prefix"]}_{level}_{slug(ref)}'


BASE = {}


def check_continuity(levels):
    """Weitergeführte Metriken müssen 2025 dieselbe Metrik gewesen sein."""
    v = VERSIONS[VERSION]
    keys = {d["metricKey"] for lv in levels for d in lv["datapoints"]}
    problems = []
    for lv in levels:
        for d in lv["datapoints"]:
            for k in (d["formula"] or {}).get("of", []) + [((d["formula"] or {}).get("when") or {}).get("key")]:
                if k and k not in keys:
                    problems.append(f'{lv["level"]} {d["ref"]}: Formel verweist auf {k}, das es in {VERSION} nicht gibt')
            olds = BASE.get((lv["level"], d["metricKey"]))
            if not olds:
                continue
            # Vergleich mit der 2025er-Frage gleicher Referenz, sonst der ersten der Metrik.
            old = next((o for o in olds if o["ref"] == d["ref"]), olds[0])
            for f in ("valueType", "unit", "formula", "aggregation"):
                if old[f] != d[f]:
                    problems.append(f'{lv["level"]} {d["ref"]} ({d["metricKey"]}): {f} {old[f]!r} -> {d[f]!r}')
            if old["choices"] != d["choices"]:
                extends = old["choices"] and d["choices"] and d["choices"][: len(old["choices"])] == old["choices"]
                if not (extends and (lv["level"], d["ref"]) in v["choices_extend"]):
                    problems.append(f'{lv["level"]} {d["ref"]} ({d["metricKey"]}): choices {old["choices"]} -> {d["choices"]}')
    if problems:
        sys.exit("Kontinuität verletzt — neue Metrik (new_metric) oder Zuordnung prüfen:\n  " + "\n  ".join(problems))


def category(section):
    """E/S/G aus dem Abschnittstitel ableiten; im Zweifel `general`."""
    t = " ".join(section).lower()
    if any(w in t for w in ("ghg", "emission", "energy", "climate", "water", "waste", "environment", "circular", "fossil", "biodiversity")):
        return "environment"
    if any(w in t for w in ("diversity", "employ", "health", "safety", "human right", "engagement", "social", "gender")):
        return "social"
    if any(w in t for w in ("board", "governance", "policy", "policies", "incident", "corruption", "whistle", "legal", "conduct")):
        return "governance"
    return "general"


# Auswahllisten, die die Vorlage nicht im Einheitentext nennt, sondern als
# Excel-Datenvalidierung auf die Antwortzelle legt (Länder, Identifikations-
# system …). openpyxl verwirft diese x14-Erweiterung, deshalb direkt aus dem XML.
# Auch lange Listen (NACE 651, Währungen 169) sind in der App ein normales
# Dropdown — gleiches Design wie die Länder; Tippen springt im <select>.
MAX_LIST_CHOICES = 1000

# Sammelposten ans Ende der Liste statt alphabetisch mittendrin.
LIST_LAST = {"Rest of World"}


def _sheet_xml_paths(path):
    with zipfile.ZipFile(path) as z:
        wbx = z.read("xl/workbook.xml").decode("utf-8")
        rels = z.read("xl/_rels/workbook.xml.rels").decode("utf-8")
    target = {}
    for rel in re.findall(r"<Relationship [^>]*>", rels):
        rid = re.search(r'Id="([^"]+)"', rel).group(1)
        tgt = re.search(r'Target="([^"]+)"', rel).group(1)
        target[rid] = "xl/" + tgt.replace("/xl/", "").lstrip("/")
    out = {}
    for tag in re.findall(r"<sheet [^>]*>", wbx):
        name = re.search(r'name="([^"]+)"', tag).group(1)
        name = name.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
        rid = re.search(r'r:id="([^"]+)"', tag).group(1)
        out[name] = target[rid]
    return out


def list_validations(path, wb, sheet, answer_col):
    """Zeile → Werteliste für Antwortzellen mit einer Listen-Validierung."""
    xml_path = _sheet_xml_paths(path)[sheet]
    with zipfile.ZipFile(path) as z:
        x = z.read(xml_path).decode("utf-8")
    out = {}
    for blk in re.findall(r"<x14:dataValidation .*?</x14:dataValidation>", x, re.S):
        if 'type="list"' not in blk:
            continue
        f = re.search(r"<xm:f>([^<]+)</xm:f>", blk)
        sq = re.search(r"<xm:sqref>([^<]+)</xm:sqref>", blk)
        if not f or not sq:
            continue
        ref = re.match(r"'?([^'!]+)'?!\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$", f.group(1))
        if not ref:
            continue
        src, c1, r1, _, r2 = ref.groups()
        values = []
        for (v,) in wb[src].iter_rows(min_row=int(r1), max_row=int(r2), min_col=openpyxl.utils.column_index_from_string(c1),
                                      max_col=openpyxl.utils.column_index_from_string(c1), values_only=True):
            if v is not None and str(v).strip():
                values.append(str(v).strip())
        values = [v for v in values if v not in LIST_LAST] + [v for v in values if v in LIST_LAST]
        for part in sq.group(1).split():
            m = re.match(r"([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$", part)
            if not m:
                continue
            ca, ra, cb, rb = m.group(1), int(m.group(2)), m.group(3) or m.group(1), int(m.group(4) or m.group(2))
            ci = openpyxl.utils.column_index_from_string
            if ci(ca) <= answer_col <= ci(cb):
                for row in range(ra, rb + 1):
                    out[row] = values
    return out


def use_validation_list(raw_unit, vt, unit_choices, listed) -> bool:
    """Excel-Liste übernehmen? Die Vorlage hat Validierungen, die über ihre Zeile
    hinauslaufen (2.3.4.1 „Please elaborate" hängt an der Liste von 2.3.3) oder auf
    eine falsche Liste zeigen (Fund 0.2.4/0.2.5). Deshalb nur, wenn

    - die Einheit selbst „dropdown" sagt,
    - die Liste kein reines Ja/Nein ist (bleibt boolean) und kurz genug ist, und
    - eine im Einheitentext genannte Liste dazu passt (dann gewinnt die Excel-
      Schreibweise, weil der Export genau die erwartet), sonst bleibt der Text.
    """
    if "dropdown" not in (raw_unit or "").lower() or vt not in ("text", "choice"):
        return False
    if len(listed) > MAX_LIST_CHOICES or set(v.lower() for v in listed) <= {"yes", "no"}:
        return False
    if unit_choices:
        if len(unit_choices) != len(listed):
            return False
        norm = lambda t: re.sub(r"\W+", "", t.lower())
        return all(norm(b).startswith(norm(a)[:12]) for a, b in zip(unit_choices, listed))
    return True


def extract(path):
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    levels = []
    for m in SHEETS:
        ws = wb[m["sheet"]]
        lists = list_validations(path, wb, m["sheet"], m["answer"])
        defs = read_definitions(wb, DEFINITION_SHEETS[m["level"]])
        for (lvl, ref), text in DEFINITION_OVERRIDES.items():
            if lvl == m["level"]:
                defs.setdefault(ref, dict(definition=None, guidance=None, links=[]))["definition"] = text
        for (lvl, ref), text in GUIDANCE_PREFIX.items():
            if lvl == m["level"]:
                d = defs.setdefault(ref, dict(definition=None, guidance=None, links=[]))
                d["guidance"] = text + (PARAGRAPH + d["guidance"] if d["guidance"] else "")
        # Beträge in Mio. laut Vorlage, abgefragt voll → Hinweis in der Definition.
        for lvl, ref in FULL_FOR_MILLIONS:
            if lvl == m["level"]:
                d = defs.setdefault(ref, dict(definition=None, guidance=None, links=[]))
                d["definition"] = (d["definition"] + PARAGRAPH if d["definition"] else "") + FULL_AMOUNT_NOTE
        # PAI 6: Definition nennt GWh, abgefragt wird kWh → Text angleichen + Hinweis.
        for lvl, ref in KWH_FOR_GWH | SECTOR_REVENUE:
            if lvl != m["level"]:
                continue
            d = defs.setdefault(ref, dict(definition=None, guidance=None, links=[]))
            if (lvl, ref) in KWH_FOR_GWH:
                if d["definition"]:
                    d["definition"] = d["definition"].replace("in GWh", "in kWh")
                hint = KWH_HINT
            else:
                hint = SECTOR_REVENUE_HINT
            d["guidance"] = hint + (PARAGRAPH + d["guidance"] if d["guidance"] else "")
        rows, section, order, sub_depth = [], [], 0, None
        sort_before = {}
        for row_no, r in enumerate(ws.iter_rows(min_row=8, max_col=12, values_only=True), start=8):
            cells = [("" if c is None else str(c).strip()) for c in (list(r) + [None] * 12)[:12]]
            ref, label, sect = cells[m["ref"]], cells[m["label"]], cells[m["sect"]]
            if not any(cells):
                continue
            if ref and sect and not label:                     # Abschnittsüberschrift
                section = section[: ref.count(".")] + [SECTION_OVERRIDES.get((m["level"], ref), sect)]
                sub_depth = None
                continue
            # Zeile ohne Einheit mit Unterfragen darunter („Sustainability-related
            # policies" → 0.2.1.1 Code of Conduct …): Zwischenüberschrift, keine Frage.
            if ref and label and not cells[m["unit"]].strip():
                section = section[: ref.count(".")] + [label]
                sub_depth = ref.count(".")
                continue
            if sub_depth is not None and ref and ref.count(".") <= sub_depth:
                section = section[:sub_depth]
                sub_depth = None
            if not ref or not label:
                continue
            label = LABEL_OVERRIDES.get((m["level"], ref), label)
            if m["level"] == "pc" and re.fullmatch(r"PAI 6\.[1-9]", ref) and not label.startswith(OWN_SECTOR_PREFIX):
                label = OWN_SECTOR_PREFIX + label
            vt, unit, choices = parse_unit(cells[m["unit"]])
            if (m["level"], ref) in FORCE_TEXT:
                vt, unit, choices = "text", None, None
            export_scale = None
            if (m["level"], ref) in KWH_FOR_GWH and unit == "GWh":
                unit, export_scale = "kWh", 1e-6
                label = label.replace(" in GWh", "")
            if (m["level"], ref) in FULL_FOR_MILLIONS and unit == "m (currency)":
                unit, export_scale = "(currency)", 1e-6
            listed = lists.get(row_no)
            if listed and use_validation_list(cells[m["unit"]], vt, choices, listed):
                vt, unit, choices = "choice", None, listed
            order += 10
            # „We do not have a cyber vulnerability management programme" vor die
            # Maßnahmen ziehen — sie steuert, ob die überhaupt gefragt werden.
            if (m["level"], ref) == ("pc", "4.2.2.5"):
                order_override = sort_before.get("4.2.2.1")
            else:
                order_override = None
            if (m["level"], ref) == ("pc", "4.2.2.1"):
                sort_before["4.2.2.1"] = order - 5
            rows.append(dict(
                ref=ref, label=label, valueType=vt, unit=unit, choices=choices,
                section=list(section), sortOrder=order_override or order,
                tiers=[t for t, i in m["tiers"].items() if cells[i].lower() == "x"],
                sfdr=cells[m["sfdr"]] or None if m["sfdr"] is not None else None,
                esrs=cells[m["esrs"]] or None if m["esrs"] is not None else None,
                category=category(section),
                aggregation=aggregation(m["level"], ref, vt, unit),
                metricKey=metric_key(m["level"], SAME_AS.get((m["level"], ref), ref)),
                help=defs.get(ref),
                formula=VERSIONS[VERSION]["formulas"].get((m["level"], ref), FORMULAS.get((m["level"], ref))),
                exportScale=export_scale,
            ))
        # SAME_AS-Fundstellen übernehmen die Einheit der Hauptfrage (eine Metrik, eine
        # Einheit) — sonst stünde z. B. PAI 13.x als „count", 4.1.x als „headcount" (2026-10-08).
        unit_by_ref = {r["ref"]: r["unit"] for r in rows}
        for r in rows:
            main = SAME_AS.get((m["level"], r["ref"]))
            if main and main in unit_by_ref:
                r["unit"] = unit_by_ref[main]
        levels.append(dict(level=m["level"], datapoints=rows))
    return levels


def render(levels):
    meta = {
        "pc":   ("invest_europe_pc",   "Invest Europe — Portfolio Company", "Je Portfoliounternehmen auszufüllen. Der Umfang richtet sich nach der Größenklasse (FTE)."),
        "fund": ("invest_europe_fund", "Invest Europe — Fund level",        "Einmal je Fonds, zusätzlich zu den Unternehmensberichten."),
        "gp":   ("invest_europe_gp",   "Invest Europe — GP level",          "Einmal für die Management-Gesellschaft selbst."),
    }
    out = [
        "// GENERIERT — nicht von Hand bearbeiten.",
        "// Quelle: Invest Europe ESG Reporting Template 2025 (Arbeitsmappe im Repo-Root)."
        if VERSION == "2025"
        else f"// Quelle: Invest Europe ESG Reporting Template {VERSION} (lib/templates/invest-europe-{VERSION}.xlsx).",
        "// Neu erzeugen: python3 scripts/extract-invest-europe.py"
        + ("" if VERSION == "2025" else f" --version {VERSION}")
        + f" <xlsx> lib/templates/invest-europe-{VERSION}.ts",
        "",
        'import type { AggregationMethod, EsgCategory, ValueType } from "@lib/db/types";',
        "",
        "export type PcTier = \"minimum\" | \"intermediate\" | \"full\";",
        "",
        "export type TemplateDatapoint = {",
        "  ref: string;", "  label: string;", "  valueType: ValueType;",
        "  unit: string | null;", "  choices: string[] | null;",
        "  section: string[];", "  sortOrder: number;",
        "  /** Nur auf PC-Ebene belegt. Leer = gilt unabhängig von der Größenklasse (SFDR-PAI). */",
        "  tiers: PcTier[];",
        "  sfdr: string | null;", "  esrs: string | null;",
        "  category: EsgCategory;",
        "  aggregation: AggregationMethod;",
        "  metricKey: string;",
        "  /** Ausfüllhilfe aus den Definitionsblättern der Vorlage; null, wenn die Vorlage keine hat. */",
        "  help: { definition: string | null; guidance: string | null; links: string[] } | null;",
        "  /** Berechnete Frage (lib/formula.ts); null = wird eingegeben. */",
        "  // Roh wie in metrics.formula; geprüft wird beim Lesen (lib/formula.ts → parseFormula).",
        "  formula: {",
        "    op: \"difference\" | \"sum\" | \"linear\" | \"copy\";",
        "    of: string[];",
        "    coef?: number[];",
        "    allowNegative?: boolean;",
        "    skipUnavailable?: boolean;",
        "    when?: { key: string; equals: string };",
        "  } | null;",
        "  /** Faktor für den Export (kWh → GWh: 1e-6), landet in metric_datapoint_map.transform. */",
        "  exportScale: number | null;",
        "};",
        "",
        "export type TemplateLevel = {",
        '  level: "pc" | "fund" | "gp";',
        "  frameworkKey: string;", "  name: string;", "  description: string;",
        "  datapoints: TemplateDatapoint[];",
        "};",
        "",
        "export const INVEST_EUROPE_VERSION = \"2025\";",
        "",
        "export const INVEST_EUROPE_2025: TemplateLevel[] = [",
    ]
    if VERSION != "2025":
        # Typen gibt es einmal, in der 2025er-Datei.
        out = out[:3] + [
            "",
            'import type { TemplateLevel } from "./invest-europe-2025";',
            "",
            f'export const INVEST_EUROPE_{VERSION}_VERSION = "{VERSION}";',
            "",
            f"export const INVEST_EUROPE_{VERSION}: TemplateLevel[] = [",
        ]
    for lv in levels:
        key, name, desc = meta[lv["level"]]
        out += [
            "  {",
            f'    level: "{lv["level"]}",',
            f'    frameworkKey: "{key}",',
            f'    name: {json.dumps(name, ensure_ascii=False)},',
            f'    description: {json.dumps(desc, ensure_ascii=False)},',
            "    datapoints: [",
        ]
        for d in lv["datapoints"]:
            out.append("      " + json.dumps(d, ensure_ascii=False) + ",")
        out += ["    ],", "  },"]
    out += ["];", ""]
    return "\n".join(out)


if __name__ == "__main__":
    args = sys.argv[1:]
    if args[:1] == ["--version"]:
        VERSION, args = args[1], args[2:]
    if VERSION not in VERSIONS:
        sys.exit(f"Unbekannte Fassung {VERSION}; bekannt: {', '.join(VERSIONS)}")
    if VERSION != "2025":
        BASE = baseline_datapoints()
    sys.argv[1:] = args
    levels = extract(sys.argv[1])
    if VERSION != "2025":
        check_continuity(levels)
    for lv in levels:
        print(f'  {lv["level"]:5s} {len(lv["datapoints"]):4d} Datenpunkte')
    open(sys.argv[2], "w").write(render(levels))
    print("geschrieben:", sys.argv[2])
