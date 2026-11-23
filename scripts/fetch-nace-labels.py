#!/usr/bin/env python3
"""
Erzeugt lib/templates/nace-r21-labels.ts: NACE-Rev.-2.1-Code → englische Bezeichnung.

  python3 scripts/fetch-nace-labels.py lib/templates/nace-r21-labels.ts

Die Invest-Europe-Vorlage liefert für Frage 0.1.6 nur die Codes („K.62.10").
Die Bezeichnungen kommen aus dem EU-Vokabular der EIONET Data Dictionary
(Eurostat NACE Rev. 2.1, Linked Open Data). Nur Klassen (vierstellig, z. B.
K.62.10) — genau die Ebene, die die Vorlage abfragt.
"""
import csv, io, json, re, sys, urllib.request

SOURCE = "https://dd.eionet.europa.eu/vocabulary/eurostat/nace_r21/csv"


def main(out_path):
    raw = urllib.request.urlopen(SOURCE, timeout=60).read().decode("utf-8-sig")
    labels = {}
    for row in csv.DictReader(io.StringIO(raw)):
        code = row["Notation"].strip()
        if re.match(r"^[A-Z]\.\d{2}\.\d{2}$", code) and row["Status"].strip() == "valid":
            labels[code] = row["Label"].strip()
    lines = [
        "// GENERIERT — nicht von Hand bearbeiten.",
        f"// Quelle: {SOURCE} (Eurostat NACE Rev. 2.1, EIONET Data Dictionary).",
        "// Neu erzeugen: python3 scripts/fetch-nace-labels.py lib/templates/nace-r21-labels.ts",
        "",
        "export const NACE_R21_LABELS: Record<string, string> = {",
    ]
    for code in sorted(labels):
        lines.append(f"  {json.dumps(code)}: {json.dumps(labels[code], ensure_ascii=False)},")
    lines += ["};", ""]
    open(out_path, "w", encoding="utf-8").write("\n".join(lines))
    print(f"{len(labels)} Klassen geschrieben: {out_path}")


if __name__ == "__main__":
    main(sys.argv[1])
