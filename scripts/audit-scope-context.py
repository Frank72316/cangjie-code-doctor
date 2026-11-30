"""Reconstruct the search queries and score the archived native SDK/workbench receipts offline."""
import gzip
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

DIR = Path("docs/experiments/2026-12-01-scope-context")
if "--transfer" in sys.argv:
    DIR = DIR / "transfer"

def read(path):
    return json.loads(path.read_text(encoding="utf8"))
def digest(value):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf8")).hexdigest()

plan = read(DIR / "cases.json")
observed = read(DIR / "observations.json")
with gzip.open(DIR / "receipts.json.gz", "rt", encoding="utf8") as stream:
    archive = json.load(stream)
assert archive["observationHash"] == digest(observed) and observed["planHash"] == digest(plan)
assert observed["ruleHash"] == digest(Path("scripts/scope-context-query.mjs").read_text(encoding="utf8"))
docs = read(Path("data/docs/cangjie-1.0.5.json"))["documents"]
corpus = {d["id"]: d for d in docs}
assert observed["corpusHash"] == read(Path("data/docs/manifest.json"))["corpusSha256"]
tasks = {t["id"]: t for t in plan["cases"]}
rows = {r["id"]: r for r in observed["rows"]}
missing = {f["id"] for f in observed["failures"]}
assert not rows.keys() & missing
assert len(rows)==len(observed["rows"]) and len(missing)==len(observed["failures"])
assert rows.keys() | missing == {t+"/"+n for t in tasks for n in plan["names"]}
assert len(archive["receipts"]) == len(rows)
methods = ["default","masked","nearby","context","shuffled"]
assert observed["methods"] == methods

def check_compiler(record, source, expected):
    c = record["compiler"]
    assert c["version"] == archive["compiler"] and c["version"].startswith("Cangjie Compiler: 1.0.5 ")
    assert c["exitCode"] == expected and c["artifactCreated"] == (expected == 0) and not c["timedOut"]
    assert record["source"]["text"] == source and record["source"]["sha256"] == digest(source)
    assert not record["execution"]["attempted"]
    raw = c["stderr"] + c["stdout"]
    assert raw == record["normalized"]["rawDiagnostics"]
    if not raw.strip():
        assert expected == 0
        return
    diagnostics = json.loads(raw)
    assert diagnostics["Num"]["Errors"] == expected
    if expected:
        err, = (d for d in diagnostics["Diags"] if d["Severity"]=="error")
        assert err["DiagKind"]=="sema_undeclared_identifier"
        return err

query_classes = defaultdict(Counter)
seen = set()
requests = set()
control_count = 0
for item in archive["receipts"]:
    rid = item["id"]
    assert rid not in seen
    seen.add(rid)
    row = rows[rid]
    t = tasks[row["task"]]
    n = row["name"]
    assert rid == t["id"]+"/"+n and row["targets"]==t["targets"]
    assert all(row[k]==t[k] for k in ["panel","scenario","cause"])
    src = t["source"].replace("NAME",n)
    record = item["record"]
    raw = check_compiler(record,src,1)
    assert row["sourceSha256"] == digest(src)
    err = row["diagnostic"]
    assert err["message"]==raw["Message"] and err["code"]==raw["DiagKind"]
    assert (err["line"],err["column"])==(raw["Location"]["Line"],raw["Location"]["Column"])
    for control,template,sha in zip(item["controls"],t["controls"],row["controlHashes"],strict=True):
        fixed=template.replace("NAME",n)
        check_compiler(control,fixed,0)
        assert sha==digest(fixed)
        control_count+=1
    panel_tasks=sorted((x for x in tasks if tasks[x]["panel"]==t["panel"] and x+"/"+n in rows),key=digest)
    donor=panel_tasks[(panel_tasks.index(t["id"])+1)%len(panel_tasks)]+"/"+n
    assert donor==row["donor"]
    ds=record["normalized"]["diagnostics"]
    default="\n".join(d["code"]+" "+d["message"]+" "+d["hint"] for d in ds)[:2000].strip()
    masked=re.sub(r"undeclared identifier '[A-Za-z_]\w*'","undeclared identifier",default,count=1)
    l=err["line"]
    snippet="\n".join(src.split("\n")[max(0,l-5):l+4])
    queries=[default,masked,masked+"\n"+snippet,masked+"\n"+row["observation"]["cue"],
             masked+"\n"+rows[donor]["observation"]["cue"]]
    for method,q in zip(methods,queries,strict=True):
        e=item["retrievals"][method]
        assert e["query"]==q.strip() and e["queryOrigin"]==("diagnostics" if method=="default" else "manual")
        assert e["algorithm"]=="bm25" and e["sdkVersion"]==plan["sdk"] and e["topK"]==3
        assert e["recordSha256"]==digest(record) and e["corpusSha256"]==observed["corpusHash"]
        assert e["retrievalId"] not in requests
        requests.add(e["retrievalId"])
        hits=e["results"]
        assert [h["id"] for h in hits]==row["ranks"][method]
        assert len(hits)<=3 and len({h["id"] for h in hits})==len(hits)
        assert [h["score"] for h in hits]==sorted([h["score"] for h in hits],reverse=True)
        for hit in hits:
            assert all(hit[k]==corpus[hit["id"]][k] for k in ("id","text","section","url","title"))
            assert hit["score"]>0
        if method=="masked" and t["panel"]=="main":
            query_classes[q.strip()][t["targets"][0]]+=1

def scores(sample):
    result={}
    for method in methods:
        ranks=[(r["ranks"][method],set(r["targets"])) for r in sample]
        result[method]=dict(n=len(ranks),
            first=sum(bool(set(ids[:1]) & goals) for ids,goals in ranks),
            top3=sum(bool(set(ids) & goals) for ids,goals in ranks),
            allTop3=sum(goals.issubset(ids) for ids,goals in ranks))
    return result

def wins(row, method):
    return bool(set(row["ranks"][method][:1]) & set(row["targets"]))

main = [r for r in rows.values() if r["panel"]=="main"]
ambiguous = [r for r in rows.values() if r["panel"]=="ambiguous"]
scenarios=sorted({r["scenario"] for r in main})
by_scenario={s:scores([r for r in main if r["scenario"]==s]) for s in scenarios}
leave_out={}
for s in scenarios:
    kept=[r for r in main if r["scenario"]!=s]
    leave_out[s]=sum(int(wins(r,"context"))-int(wins(r,"masked")) for r in kept)/len(kept)
paired={}
for base in methods:
    paired[base]=dict(gained=sum(wins(r,"context") and not wins(r,base) for r in main),
                      lost=sum(wins(r,base) and not wins(r,"context") for r in main))
counts=Counter((r["cause"],r["observation"]["kind"]) for r in rows.values())
result=dict(missing=sorted(missing),errors=len(rows),controls=control_count,searches=len(requests),
            main=scores(main),ambiguous=scores(ambiguous),pairedFirst=paired,byScenario=by_scenario,
            byCause={k:scores([r for r in main if r["cause"]==k]) for k in sorted({r["cause"] for r in main})},
            leaveOneScenarioOut=leave_out,maskedUniqueQueries=len(query_classes),
            maskedBestPossibleFirst=sum(max(v.values()) for v in query_classes.values()),
            classification={a+"/"+b:n for (a,b),n in sorted(counts.items())})
summary=DIR/"summary.json"
if "--record" in sys.argv:
    with summary.open("x",encoding="utf8") as out:
        json.dump(result,out,ensure_ascii=False,indent=2)
        out.write("\n")
else:
    assert result==read(summary)
print(json.dumps({k:v for k,v in result.items() if k not in ("byScenario","byCause","leaveOneScenarioOut")}))

# Exploratory replay on archived rankings, specified after the primary scores were observed.
if "--policy" in sys.argv:
    for mode in ("context", "fallback"):
        counter = Counter()
        for row in main:
            use = "masked" if mode=="fallback" and row["observation"]["kind"]=="absent" else "context"
            target, = row["targets"]
            picked = row["ranks"][use]
            before = row["ranks"]["masked"]
            counter["first"] += target in picked[:1]
            counter["top3"] += target in picked
            counter["gainedTop3"] += target in picked and target not in before
            counter["lostTop3"] += target not in picked and target in before
        print(mode, dict(counter))
