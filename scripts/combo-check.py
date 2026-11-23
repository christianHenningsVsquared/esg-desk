"""Aufruf: Daten exportieren mit
  docker exec -i supabase_db_esg-demo psql -U postgres -d postgres -At -c "select json_build_object('frameworks',(select json_agg(json_build_object('id',id,'key',key)) from int_esg.frameworks where owner_org_unit_id is null),'datapoints',(select json_agg(json_build_object('id',d.id,'fw',d.framework_id,'code',d.code,'label',d.label,'guidance',d.guidance,'section',d.section_path,'sort',d.sort_order)) from int_esg.framework_datapoints d join int_esg.frameworks f on f.id=d.framework_id where f.owner_org_unit_id is null),'maps',(select json_agg(json_build_object('dp',m.datapoint_id,'metric',m.metric_id)) from int_esg.metric_datapoint_map m),'metrics',(select json_agg(json_build_object('id',id,'key',key,'name',name,'formula',formula,'type',value_type)) from int_esg.metrics))" > data.json
  python scripts/combo-check.py data.json

Kombinations-Check Firmenfragebogen: Größenklasse × SFDR (keine / T1 / +T2 / +T3).
Bildet wizardLaunchAction (Auswahl der Kennzahlen) und loadPortal (Dedupe je Kennzahl,
Rang IE > PAI, Verweise) nach und prüft je Kombination:
  A  jede erwartete Fundstelle (Code) erscheint genau einmal (Frage oder Verweis)
  B  Verweise zeigen auf eine gefragte Frage
  C  inhaltlich gleiche Fragen an verschiedenen Kennzahlen (echte Dubletten)
  D  berechnete Felder: Eingänge gefragt? (sonst Eingabefeld, formulaOff)
"""
import json, re, sys, itertools
from collections import defaultdict

data = json.load(open(sys.argv[1], encoding="utf-8"))
fw_by_key = {f["key"]: f["id"] for f in data["frameworks"]}
key_by_fw = {v: k for k, v in fw_by_key.items()}
metrics = {m["id"]: m for m in data["metrics"]}
metric_by_key = {m["key"]: m for m in data["metrics"]}
maps = defaultdict(list)
for m in data["maps"]:
    maps[m["dp"]].append(m["metric"])
dps_by_fw = defaultdict(list)
for d in sorted(data["datapoints"], key=lambda d: (d["sort"] or 0, d["code"] or "")):
    dps_by_fw[d["fw"]].append(d)

TIERS = ["minimum", "intermediate", "full"]
def tiers_of(g):
    if not g or g.startswith("SFDR-PAI") or g.startswith("SFDR PAI"):
        return []
    return [t for t in TIERS if t in g]

IE, PAI, T2, T3 = (fw_by_key[k] for k in ["invest_europe_pc", "sfdr_pai", "sfdr_pai_t2", "sfdr_pai_t3"])
PAI_FWS = [PAI, T2, T3]
def rank(fw):
    k = key_by_fw.get(fw, "")
    return 0 if k.startswith("invest_europe") else 1 if k.startswith("sfdr_pai") else 2

# Gliederung je Rahmenwerk: erste Fundstelle je Kennzahl = meta, weitere = SAME_AS-Verweise
meta, more = {}, {}
for fw in [IE, PAI, T2, T3]:
    mm, mo = {}, defaultdict(list)
    for d in dps_by_fw[fw]:
        for mid in maps.get(d["id"], []):
            if mid not in mm:
                mm[mid] = d
            else:
                mo[mid].append(d)
    meta[fw], more[fw] = mm, mo

def campaign(fw, tier):
    """Kennzahlen, die die Kampagne dieses Rahmenwerks stellt (T2/T3: alle Indikatoren gewählt)."""
    out, dps = [], []
    for d in dps_by_fw[fw]:
        if fw == IE and tier not in tiers_of(d["guidance"]):
            continue
        if not maps.get(d["id"]):
            continue
        dps.append(d)
        out.extend(maps[d["id"]])
    return list(dict.fromkeys(out)), dps

norm = lambda s: re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()
report = {}
for tier, sfdr in itertools.product(TIERS, ["none", "T1", "T1+T2", "T1+T3", "T1+T2+T3"]):
    fws = [IE] + ([PAI] if sfdr != "none" else []) + ([T2] if "T2" in sfdr else []) + ([T3] if "T3" in sfdr else [])
    asked_fw = defaultdict(list)   # Kennzahl → Rahmenwerke in Kampagnen-Reihenfolge
    expected = {}                  # Code → (Rahmenwerk, Kennzahl)
    for fw in fws:
        mids, dps = campaign(fw, tier)
        for mid in mids:
            asked_fw[mid].append(fw)
        for d in dps:
            expected[(key_by_fw[fw], d["code"])] = maps[d["id"]][0]
    pai_asked = PAI in fws
    questions = {}
    for mid, fwl in asked_fw.items():
        primary = sorted(fwl, key=rank)[0]
        m = meta[primary].get(mid)
        fwq = primary
        if not m and mid in meta[PAI]:
            m, fwq = meta[PAI][mid], PAI
        questions[mid] = {"fw": fwq, "code": m["code"] if m else None, "label": m["label"] if m else metrics[mid]["name"], "askedFw": set(fwl)}
    found = defaultdict(list)
    for mid, q in questions.items():
        found[(key_by_fw[q["fw"]], q["code"])].append(("Q", mid))
    mirrors = []
    for fw in PAI_FWS:
        for mid, q in questions.items():
            if q["fw"] == fw:
                continue
            m = meta[fw].get(mid)
            if not m:
                continue
            if (not pai_asked) if fw == PAI else (fw not in q["askedFw"]):
                continue
            mirrors.append((key_by_fw[fw], m["code"], mid))
    for mid, q in questions.items():
        for d in more[q["fw"]].get(mid, []):
            mirrors.append((key_by_fw[q["fw"]], d["code"], mid))
    for fwk, code, mid in mirrors:
        found[(fwk, code)].append(("M", mid))

    missing = sorted(k for k in expected if k not in found)
    dupes = sorted(k for k, v in found.items() if len(v) > 1)
    unexpected = sorted(k for k in found if k not in expected)
    # C: gleicher Name, verschiedene Kennzahlen
    by_name = defaultdict(set)
    for mid, q in questions.items():
        by_name[norm(metrics[mid]["name"])].add(mid)
    same_name = sorted([(n, sorted(questions[m]["code"] or "" for m in ids)) for n, ids in by_name.items() if len(ids) > 1])
    # D: Rechenregeln, deren Eingänge fehlen
    asked_keys = {metrics[m]["key"] for m in questions}
    formula_off = []
    for mid, q in questions.items():
        f = metrics[mid]["formula"]
        if not f or not isinstance(f, dict):
            continue
        needs = list(f.get("of", [])) + ([f["when"]["key"]] if f.get("op") == "copy" and f.get("when") else [])
        miss = [k for k in needs if k not in asked_keys]
        if miss:
            formula_off.append((q["code"], f.get("op"), miss))
    report[f"{tier:<12} {sfdr:<9}"] = dict(questions=len(questions), mirrors=len(mirrors), expected=len(expected),
        missing=missing, dupes=dupes, unexpected=unexpected, same_name=same_name, formula_off=formula_off)

for k, r in report.items():
    flag = "OK " if not (r["missing"] or r["dupes"] or r["same_name"]) else "!! "
    print(f"{flag}{k} questions={r['questions']:3d} mirrors={r['mirrors']:3d} expected codes={r['expected']:3d}"
          f" missing={len(r['missing'])} dupes={len(r['dupes'])} unexpected={len(r['unexpected'])} same-name={len(r['same_name'])} formula-off={len(r['formula_off'])}")
print()
seen = set()
for k, r in report.items():
    for lbl in ["missing", "dupes", "unexpected", "same_name", "formula_off"]:
        for x in r[lbl]:
            sig = (lbl, json.dumps(x, default=str))
            if sig in seen:
                continue
            seen.add(sig)
            print(f"{lbl:12} first in [{k.strip()}]: {x}")
