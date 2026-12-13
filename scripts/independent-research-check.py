"""Independent, standard-library audit of the public Cangjie Doctor study.

Run with Python 3.9 or newer. No network, model, private key or native program
is opened. Compare recorded output digests against earlier reference receipts.
This cannot independently reproduce the secret test order or verify the oracle.
"""
import csv
import hashlib
import itertools
import json
import math
import re
from collections import Counter
from datetime import datetime
from pathlib import Path

BASE = Path(__file__).resolve().parents[1] / "docs" / "experiments"
MAIN = BASE / "2026-12-12-api-replication"
LINE = BASE / "2026-12-13-signature-line"


def require(condition, what):
    if not condition:
        raise ValueError("Verification failed at " + str(what))


def read(folder, name):
    return json.loads((folder / (name + ".json")).read_bytes())


def sha(data):
    return hashlib.sha256(data if isinstance(data, bytes) else data.encode()).hexdigest()


def encoded(item):
    return json.dumps(item, separators=(",", ":"), ensure_ascii=False)


def stamp(instant):
    return datetime.fromisoformat(instant.replace("Z", "+00:00"))


def paired(exposed, control):
    require(len(exposed) == len(control) > 0, "pair count")
    c = Counter(zip(exposed, control))
    wins, losses = c[True, False], c[False, True]
    n = wins + losses
    p = min(1, 2 * sum(math.comb(n, k) for k in range(min(wins, losses) + 1)) / 2**n)
    return dict(n=len(exposed), both=c[True, True], wins=wins, losses=losses, neither=c[False, False],
                exposed=sum(exposed), control=sum(control), deltaPP=round((wins-losses)*100/len(exposed), 6),
                exactP=p)


def bootstrap(nets):
    """Match the fixed Mulberry32 stream using explicit unsigned 32-bit arithmetic."""
    mask, state, samples = (1 << 32) - 1, 20261212, []
    for _ in range(50000):
        total = 0
        for _ in range(12):
            state = (state + 0x6D2B79F5) & mask
            v = ((state ^ (state >> 15)) * (state | 1)) & mask
            v ^= (v + (v ^ (v >> 7)) * (v | 61)) & mask
            total += nets[((v ^ (v >> 14)) * 12) >> 32]
        samples.append(total)
    samples.sort()
    return [round(samples[i] * 100 / 48, 6) for i in (1249, 48749)]


def check_block(outcomes, positive, negative, labels, result):
    groups = [t["family"] for t in labels]
    require(set(Counter(groups).values()) == {4} and len(set(groups)) == 12, "12 equal blocks")
    nets = []
    for family, published in zip(dict.fromkeys(groups), result["blocks"]):
        idx = [i for i, family_i in enumerate(groups) if family_i == family]
        a, b = ([outcomes[arm][i] for i in idx] for arm in (positive, negative))
        require(dict(family=family, **paired(a, b)) == published, "block " + family)
        nets.append(sum(a) - sum(b))
    observed = abs(sum(nets))
    signs = itertools.product((-1, 1), repeat=12)
    hits = sum(abs(sum(d*s for d, s in zip(nets, signs_i))) >= observed for signs_i in signs)
    require(len(nets) == 12 and result["flips"] == 4096, "sign flip count")
    require(result["exactSignFlipP"] == hits/4096, "exact sign flip p")
    loo = [round((sum(nets)-v)*100/44, 6) for v in nets]
    require(loo == [row["deltaPP"] for row in result["leaveOut"]], "leave-one-block-out")
    require(result["seed"] == 20261212 and result["draws"] == 50000, "bootstrap configuration")
    require(bootstrap(nets) == result["percentile95PP"], "bootstrap percentiles")
    return hits / 4096


def checked_outcome(record, reference, name):
    compiled = record["compileStatus"] == "compile_passed"
    require(compiled or record["compileStatus"] == "compile_failed", name + " compile status")
    require(len(record["tests"]) == len(reference["tests"]) == 4, name + " batches")
    all_passed = []
    for j, (test, expected) in enumerate(zip(record["tests"], reference["tests"]), 1):
        require(test["id"] == expected["id"] == "check-" + str(j), name + " batch id")
        digest = expected["stdoutHmacSha256"]
        require(expected["passed"] is True and re.fullmatch("[0-9a-f]{64}", digest), "reference")
        if compiled:
            require(re.fullmatch("[0-9a-f]{64}", test["stdoutHmacSha256"]), name + " digest format")
            ok = digest == test["stdoutHmacSha256"] and test["status"] == "passed"
            require(test["passed"] is ok, name + " digest decision")
            all_passed.append(ok)
        else:
            require(test["status"] == "not_run" and test["passed"] is None and
                    test["stdoutHmacSha256"] is None, name + " skipped")
    outcome = compiled and all(all_passed)
    require(record["passed"] is outcome, name + " decision")
    return outcome


def verify_packets(folder, arms, order, fixed, previous_ids):
    tasks, labels, refs = (read(MAIN, s) for s in ("tasks", "labels", "references"))
    frozen, inp, pack, lock, score = (read(folder, s) for s in ("freeze", "inputs", "candidates", "lock", "score"))
    ids = [row["id"] for row in tasks]
    require(len(ids) == len(set(ids)) == 48, "48 tasks")
    require([t["id"] for t in labels] == ids and len(set(t["goldId"] for t in labels)) == 48, "gold IDs")
    require(list(arms) == frozen["arms"] and frozen["batchSizes"] == [8, 30, 30, 32], "design")
    require(frozen["sdk"] == score["sdk"] == refs["sdk"] == "1.0.5", "SDK")
    for seq in (inp, score["rows"], refs["rows"]):
        require([t["caseId"] for t in seq] == ids, "task order")
    for filename, digest in fixed.items():
        require(sha((folder / filename).read_bytes()) == digest, filename)
    for stem in ("inputs", "tasks", "labels", "qualification", "materials", "protocol", "encrypted"):
        base = folder if stem in ("protocol", "inputs") else MAIN
        filename = {"protocol": "protocol.md", "materials": "materials.json.gz",
                    "encrypted": "controls.enc.json"}.get(stem, stem + ".json")
        require(sha((base / filename).read_bytes()) == frozen[stem+"Sha256"], filename)
    freeze_hash = sha((folder / "freeze.json").read_bytes())
    require(freeze_hash == lock["freezeSha256"] == score["freezeSha256"] == pack["freezeSha256"], "freeze")
    require(sha((folder / "lock.json").read_bytes()) == score["lockSha256"], "lock")
    require(sha((folder / "candidates.json").read_bytes()) == lock["candidatesSha256"] ==
            score["candidatesSha256"], "locked candidates")
    require(sha((MAIN / "references.json").read_bytes()) == lock["referencesSha256"], "reference file")
    require(refs["runId"] == lock["qualificationRun"] and refs["freezeSha256"] ==
            sha((MAIN / "freeze.json").read_bytes()), "reference run")
    require(stamp(refs["finishedAt"]) < stamp(pack["results"][0]["startedAt"]) and
            stamp(frozen["createdAt"]) < stamp(pack["results"][0]["startedAt"]) <=
            stamp(pack["finishedAt"]) <= stamp(lock["lockedAt"]) < stamp(score["startedAt"]), "order of operations")
    plan = [{"caseId": ident, "arm": a} for i, ident in enumerate(ids) for a in order[i % 4]]
    require(plan == frozen["schedule"] and len(plan) == len(pack["results"]) == frozen["calls"] ==
            lock["attempts"], "balanced schedule")
    lookup = {t["caseId"]: t for t in inp}
    tokens = {a: Counter() for a in arms}
    for entry, resp in zip(plan, pack["results"]):
        ident, arm = resp["caseId"], resp["arm"]
        require(entry == {"caseId": ident, "arm": arm}, "attempt position")
        req = dict(frozen["settings"], messages=[
            {"role": "system", "content": frozen["systemPrompt"]},
            {"role": "user", "content": lookup[ident][arm]}])
        require(sha(encoded(req)) == resp["requestSha256"], ident + "/" + arm + " request")
        require(resp["status"] == "generated" and resp["httpStatus"] == 200 and resp["finishReason"] == "stop"
                and resp["model"] == req["model"] == "deepseek-flash", "generation")
        require(resp["responseId"] and resp["responseId"] not in previous_ids, "reused response")
        previous_ids.add(resp["responseId"])
        require(json.loads(resp["answer"])["code"] == resp["code"] and sha(resp["code"]) ==
                resp["codeSha256"], "program binding")
        tokens[arm].update(prompt=resp["usage"]["prompt_tokens"], output=resp["usage"]["completion_tokens"])
    micros = sum(v["prompt"]*2 + v["output"]*8 for v in tokens.values())
    require(micros == round(pack["estimatedOrReservedCNY"]*10**6), "token accounting")
    outcomes = {a: [] for a in arms}
    for i, row in enumerate(score["rows"]):
        actual = refs["rows"][i]
        require(actual["original"]["status"] == row["original"]["status"] == "compile_failed", "broken input")
        require(checked_outcome(row["reference"], actual["reference"], "reference"), ids[i])
        for a in arms:
            outcomes[a].append(checked_outcome(row[a], actual["reference"], ids[i] + "/" + a))
    for a in arms:
        require(sum(outcomes[a]) == score["summary"][a], a + " score")
    return outcomes, inp, tokens


def verify_totals(folder, outcomes, tokens, study):
    score = read(folder, "score")
    for arm, checks in outcomes.items():
        group = study["conditions"][arm]
        require(group["n"] == 48 and group["passed"] == sum(checks), "published count " + arm)
        raw = [r[arm] for r in score["rows"]]
        require(group["compiled"] == sum(r["compileStatus"] == "compile_passed" for r in raw), "compiled")
        require(group["small"] == sum(r["tests"][0]["passed"] is True for r in raw), "batch 1")
        require(group["promptTokens"] == tokens[arm]["prompt"] and
                group["completionTokens"] == tokens[arm]["output"], "published token count")
    with (folder/"paired.csv").open(encoding="utf-8-sig", newline="") as file:
        sheet = list(csv.DictReader(file))
    require(len(sheet) == 48, "CSV row count")
    for i, row in enumerate(sheet):
        require(row["题目"] == score["rows"][i]["caseId"], "CSV identifier")
        for a, values in outcomes.items():
            require(row[a+"全域100对"] == str(int(values[i])), "CSV decision")


def verify_primary(seen):
    study = read(MAIN, "analysis")
    labels = read(MAIN, "labels")
    fixed = {
        "freeze.json": "67859083144317bd9e26fe9dd9554209e661c5ee5c39dbfd0cdf2abeb2a38c8a",
        "score.json": "688bfdaf6ca5e82d7ac228bce080ed3c992717b8f8b9dddda05f0561895ed6b3",
        "robustness.json": "c8d9554a5505a7f89aa546f8361c8c78bd06d8673cdcb94161760accb33b8f5f",
    }
    data, prompts, tokens = verify_packets(MAIN, "ABCD", ("ABDC", "BCAD", "CDBA", "DACB"), fixed, seen)
    verify_totals(MAIN, data, tokens, study)
    require(paired(data["C"], data["A"]) == study["primary"], "primary")
    require(paired(data["D"], data["C"]) == study["repeat"]["DC"], "repeat")
    block_p = check_block(data, "C", "A", labels, study["family"])
    hits = {"B": [], "C": []}
    for row, label in zip(prompts, labels):
        require(row["C"] == row["D"], "repeat input")
        subset = [json.loads(row[arm]) for arm in "ABC"]
        docs = [j.pop("documents") for j in subset]
        require(subset[0] == subset[1] == subset[2] and not docs[0], "common fields")
        for a, entries in zip("BC", docs[1:]):
            ids = [e["id"] for e in entries]
            require(len(ids) == len(set(ids)) == 3, "three documents")
            gold = label["goldId"]
            hits[a].append(1+ids.index(gold) if gold in ids else 0)
    comparisons = {"BA": paired(data["B"], data["A"]), "CB": paired(data["C"], data["B"])}
    for key, predicate in (("first", lambda rank: rank == 1), ("top3", lambda rank: rank > 0)):
        values = {a: [predicate(r) for r in hits[a]] for a in hits}
        for a, items in values.items():
            require(study["ranking"][a][key] == sum(items), "ranking " + key)
        comparisons[key] = paired(values["C"], values["B"])
    ordered = sorted(comparisons.values(), key=lambda row: row["exactP"])
    last = 0
    for i, row in enumerate(ordered):
        last = min(1, max(last, (len(ordered) - i) * row["exactP"]))
        row["holmP"] = last
    require(comparisons == study["secondary"], "Holm family")
    return dict(totals={a: sum(v) for a, v in data.items()}, CA=study["primary"],
                blockP=block_p, Holm={k: v["holmP"] for k, v in comparisons.items()})


def verify_supplement(seen):
    fixed = {
        "freeze.json": "1a39fbfe1c845d954f00ba9712cc8c7b2b3379c8a387a82baeeee39e99457017",
        "score.json": "9ea01042f3ce204fb1ec57a5e055a961a4076821c1c7ca32f65ba73d3310a8fe"
    }
    data, prompts, tokens = verify_packets(LINE, "EF", ("EF", "FE", "FE", "EF"), fixed, seen)
    study, labels = read(LINE, "analysis"), read(MAIN, "labels")
    require(stamp(read(MAIN, "score")["finishedAt"]) < stamp(read(LINE, "freeze")["createdAt"]),
            "supplement after main analysis")
    verify_totals(LINE, data, tokens, study)
    for row, source in zip(prompts, read(MAIN, "inputs")):
        for arm, original in (("E", "B"), ("F", "C")):
            prompt = json.loads(source[original])
            doc = prompt["documents"][0]
            declaration = doc["text"].split(chr(96)*3 + "cangjie", 1)[1].strip().splitlines()[0].strip()
            prompt["documents"] = [{"title": doc["title"], "text": declaration}]
            require(encoded(prompt) == row[arm], "first line of first result")
    require(paired(data["F"], data["E"]) == study["contrast"], "F vs E")
    block_p = check_block(data, "F", "E", labels, study["family"])
    codes = {(r["caseId"], r["arm"]): r["code"] for r in read(LINE, "candidates")["results"]}
    for same, key in ((True, "identical"), (False, "different")):
        group = [i for i, p in enumerate(prompts) if (p["E"] == p["F"]) is same]
        subset = [[data[a][i] for i in group] for a in "FE"]
        code_matches = sum(codes[prompts[i]["caseId"], "E"] == codes[prompts[i]["caseId"], "F"]
                           for i in group)
        require(dict(**paired(*subset), sameCode=code_matches) == study[key], "prompt stratum")
    return dict(totals={a: sum(v) for a, v in data.items()}, FE=study["contrast"], blockP=block_p)


def mutate(program):
    """Independently reproduce the three locked edits, without evaluating source."""
    head = "func solve(a: Int64, b: Int64): Int64 {"
    require(program.count(head) == 1, "function header")
    prefix, body = program.split(head)
    masked = re.sub(r'"(?:[^"\\]|\\.)*"', lambda m: " " * len(m.group()), body)
    token = re.search(r"\b\d+\b", masked, re.ASCII)
    require(token is not None, "literal edit")
    changed = body[:token.start()] + str(int(token.group())+1) + body[token.end():]
    return dict(control=program, swap=prefix+"func solve(b: Int64, a: Int64): Int64 {"+body,
                cap=prefix+"func solve(doctorEdgeInput: Int64, b: Int64): Int64 {"+
                "\n    let a: Int64 = if (doctorEdgeInput > 8) { 8 } else { doctorEdgeInput }"+body,
                literal=prefix+head+changed)


def variant_stats(items):
    n = len(items)
    first = sum(r["failedFirst"] for r in items)
    full = sum(r["failedAny"] for r in items)
    counts = dict(n=n, first=first, additional=full-first, full=full, survived=n-full)
    affected = {r["id"] for r in items if r["missedByFirst"]}
    misses = [math.comb(100-r["different"], 8) for r in items if r["different"] > 0]
    require(len(misses) == full > 0, "discriminable variants")
    return dict(planned=n, compileFailed=0, runtimeAbnormal=0, compiled=counts, normalOnly=counts,
                additionalTasks=len(affected), differingVariants=len(misses),
                missEightMean=round(sum(misses)/len(misses)/math.comb(100, 8), 6))


def verify_strength():
    """Check binding to original tasks, all 184 programs and 736 batch receipts.

    Without the private key we can check equality and recorded difference
    counts, but cannot derive the nonzero counts from output hashes alone.
    """
    folder = BASE / "2026-12-13-test-strength"
    plan, score, report = (read(folder, s) for s in ("plan", "score", "analysis"))
    plan_hash, score_hash = (sha((folder / f).read_bytes()) for f in ("plan.json", "score.json"))
    require(plan_hash == score["planSha256"] ==
            "ba9f5867316dfa72c1584112398cc1ba7a925557cac7c3d5578225b5feb6d501", "mutation plan")
    require(score_hash == "20f05d254bfb2fb957d8a078dc5a27c43b7d1b064c2d923ddaa8eb442b0db73d", "score")
    require(sha((folder/"protocol.md").read_bytes()) == plan["protocolSha256"], "mutation protocol")
    for stem, name in (("freeze", "Freeze"), ("score", "Score"), ("candidates", "Pack")):
        require(sha((MAIN/(stem+".json")).read_bytes()) == plan["parent"+name+"Sha256"], name)
    require(plan["sdk"] == score["sdk"] == "1.0.5" and plan["priority"] == list("ABCD"), "parent order")
    require(stamp(read(LINE, "score")["finishedAt"]) < stamp(score["startedAt"]) <
            stamp(score["finishedAt"]), "mutation timing")
    sizes = [8, 30, 30, 32]
    require(sizes == plan["batchSizes"] and plan["operators"] == ["swap", "cap", "literal"], "design")
    codes = {(r["caseId"], r["arm"]): r["code"] for r in read(MAIN, "candidates")["results"]}
    refs = {r["caseId"]: r["reference"]["tests"] for r in read(MAIN, "references")["rows"]}
    selected, excluded = [], []
    for source in read(MAIN, "score")["rows"]:
        arm = next((a for a in "ABCD" if source[a]["passed"]), None)
        if arm:
            selected.append((source["caseId"], arm))
        else:
            excluded.append(source["caseId"])
    require(len(selected) == len(plan["included"]) == len(score["rows"]) == 46, "mutation controls")
    require(excluded == plan["excluded"] == report["excluded"], "mutation exclusions")
    rows, tickets, cumulative = [], set(), [0]*4
    for (ident, arm), lock, outcome in zip(selected, plan["included"], score["rows"]):
        versions = mutate(codes[ident, arm])
        require(dict(id=ident, arm=arm, hashes={k: sha(v) for k, v in versions.items()}) == lock, ident)
        require((ident, arm) == (outcome["id"], outcome["arm"]), "parent ID")
        for op, digest in lock["hashes"].items():
            record = outcome[op]
            require(record["compiled"] is True and record["codeSha256"] == digest, op+" source")
            for key in ("standaloneReportId", "reportId"):
                uid = record[key]
                require(re.fullmatch("[0-9a-f]{32}", uid) and uid not in tickets, "report ID")
                tickets.add(uid)
            diffs = []
            require(len(record["tests"]) == 4, "four batches")
            for test, ref, size in zip(record["tests"], refs[ident], sizes):
                d = test["different"]
                require(test["id"] == ref["id"] and type(d) is int and 0 <= d <= size, "batch")
                require(re.fullmatch("[0-9a-f]{64}", test["stdoutHmacSha256"]), "digest")
                require((test["stdoutHmacSha256"] == ref["stdoutHmacSha256"]) == (d == 0), "output equality")
                require(test["status"] == ("passed" if d == 0 else "failed"), "normal exit")
                diffs.append(d)
            if op == "control":
                require(not any(diffs), "control output")
                continue
            for i in range(4):
                cumulative[i] += any(diffs[:i+1])
            rows.append(dict(id=ident, arm=arm, operator=op, compiled=True, abnormal=False,
                             missedByFirst=not diffs[0] and any(diffs), failedFirst=bool(diffs[0]),
                             failedAny=any(diffs), different=sum(diffs)))
    stats = {op: variant_stats([r for r in rows if r["operator"] == op]) for op in plan["operators"]}
    evidence = dict(planSha256=plan_hash, commit=score["commit"], scoreSha256=score_hash,
                    runId=score["runId"], finishedAt=score["finishedAt"])
    require(report == dict(controls=len(selected), excluded=excluded, metrics=stats, total=variant_stats(rows),
                           rows=rows, evidence=evidence), "all mutation totals")
    return dict(controls=len(selected), variants=len(rows), batches=(len(rows)+len(selected))*4,
                at8_38_68_100=cumulative, additionalTasks=report["total"]["additionalTasks"],
                additionalByOperator={k: r["compiled"]["additional"] for k, r in stats.items()})


def verify_transfer():
    """Rebuild independent compiler-probe labels and paired counts from public data.

    Uses the archived rankings. Native BM25 reproduction is a separate SDK check.
    """
    folder = BASE / "2026-12-13-class-transfer"
    m, inputs, checks, out = [read(folder, k) for k in ("freeze", "inputs", "checks", "result")]
    h = lambda name: sha((folder/name).read_bytes())
    require(h("freeze.json") == checks["freezeSha256"] == out["freezeSha256"] ==
            "067a28ea06e1993eb0948140db99ee6379c0d94efeaa4f0eb2b4eb33b063bfe4", "class lock")
    require(h("checks.json") == out["checksSha256"] ==
            "37d1f29958b92a8e1cd31e4b6d4ea67d3e1c7b23b3ea42137008028bcbfaeacb", "class compiles")
    require(h("result.json") == "fc014988e3a8fd257469fd1b8da42de1cad10a9951944d3bc45da0bd16cf8316", "class ranks")
    for name in ("protocol.md", "inputs.json"):
        require(m["fileHashes"]["docs/experiments/"+folder.name+"/"+name] == h(name), "class "+name)
    items = inputs["items"]
    require(len(items) == 74 and len(m["excluded"]) == 10 and
            len(set([r["id"] for r in items]+m["excluded"])) == 84, "external source exclusions")
    require(checks["executed"] is False and checks["sdk"] == "1.0.5", "compile only")
    require(m["selected"] == [t["id"] for t in items if t["site"]] ==
            [row["id"] for row in checks["rows"]], "one source, at most one site")
    require(len(checks["rows"])*3 == out["compileCount"] == 162, "class check count")
    by_id = {r["id"]: r for r in checks["rows"]}
    flow, groups, observed = {}, {}, []
    probe = "doctorCheckReceiverType"
    for t in items:
        ident, src, site = t["id"], t["source"], t["site"]
        require(sha(src) == t["sourceSha256"], "class source")
        if not site:
            flow.setdefault("no-site", []).append(ident)
            continue
        rec = by_id[ident]
        lines = src.split("\n")
        j = site["line"]-1
        line = lines[j]
        def edited(left, right, text):
            z = lines[:]
            z[j] = line[:left]+text+line[right:]
            return "\n".join(z)+"\nmain() {}\n"
        k = site["memberColumn"]-1
        call = site["member"]
        require(line[k:k+len(call)] == call, "method position")
        variants = dict(original=src+"\nmain() {}\n", type=edited(k, k+len(call), probe),
                        missing=edited(site["from"]-1, site["to"]-1, ""))
        for v, code in variants.items():
            require(sha(code) == rec[v]["sha256"] and rec[v]["artifactCreated"] == (v == "original")
                    and rec[v]["exitCode"] == int(v != "original"), "class variant "+ident+"/"+v)
        label = [d["message"] for d in rec["type"]["errors"] if d["code"] == "sema_not_member_of"
                 and d["line"] == j+1 and d["column"] == len(line[:k].encode())+1]
        require(len(label) == 1, "class probe")
        found = re.fullmatch(r"'doctorCheckReceiverType' is not a member of (?:struct|class|enum|interface) '(\w+)(?:<.*>)?'", label[0])
        require(found, "compiler receiver type")
        owner = found.group(1)
        gold = [d["id"] for d in m["methods"] if (d["owner"], d["member"]) == (owner, call)]
        if not gold:
            flow.setdefault("out-of-snapshot", []).append(ident)
            continue
        left = len(line[:site["column"]-1].encode())+1
        right = len(line[:site["from"]-1].encode())+2
        require(any(d["line"] == j+1 and left <= d["column"] <= right and d["code"].startswith("sema_")
                    for d in rec["missing"]["errors"]), "missing arguments at site")
        flow.setdefault("included", []).append(ident)
        r = out["records"][len(observed)]
        require((ident, j+1, owner, call, gold) == (r["id"], r["line"], r["owner"], r["member"], r["target"]),
                "external target")
        rank = {a: next((i for i, doc in enumerate(r[a], 1) if doc in gold), 0) for a in "BCG"}
        require(rank == r["rank"], "external ranking")
        observed.append(rank)
        groups.setdefault(owner+"."+call, []).append(rank)
    require(flow == out["flow"] and len(out["records"]) == len(observed), "exclusions")
    stats = out["stats"]
    def totals(rows):
        return {a: dict(n=len(rows), first=sum(t[a] == 1 for t in rows),
                        top3=sum(t[a] > 0 for t in rows)) for a in "BCG"}
    summary, families = totals(observed), {k: totals(v) for k, v in groups.items()}
    require(summary == stats["total"] and families == stats["byFamily"], "counts by API")
    for name, a, b in (("primary", "C", "B"), ("extension", "G", "C")):
        test = paired([bool(o[a]) for o in observed], [bool(o[b]) for o in observed])
        require(all(value == test[key] if key != "exactP" else math.isclose(value, test[key], abs_tol=1e-14)
                    for key, value in stats[name].items()), "transfer "+name)
    net = [v["C"]["top3"]-v["B"]["top3"] for v in families.values()]
    signs = itertools.product((-1, 1), repeat=len(net))
    p = sum(abs(sum(a*b for a, b in zip(portion, net))) >= abs(sum(net)) for portion in signs)/2**len(net)
    loo = [100*(sum(net)-d)/(len(observed)-len(g)) for g, d in zip(groups.values(), net)]
    require(p == stats["familySignFlipP"] and len(groups) == stats["familyCount"], "transfer sign flip")
    require([round(min(loo), 6), round(max(loo), 6)] == stats["leaveOneOutPP"], "transfer leave out")
    return dict(compiles=out["compileCount"], programs=len(observed), families=len(groups),
                top3={a: t["top3"] for a, t in summary.items()}, familySignFlipP=p)


def surface_screen():
    """Post-score lexical check only. Not human review or a proof of semantic correctness."""
    codes = [r["code"] for folder in (MAIN, LINE) for r in read(folder, "candidates")["results"]]
    signatures = sum(code.count("func solve(a: Int64, b: Int64): Int64") == 1 for code in codes)
    io = re.compile(r"\b(?:getStdIn|main|print\w*)\s*\(|\bstd\.(?:fs|io|net|env)\b")
    return dict(inspected=len(codes), expectedSignature=signatures,
                inputOutputPattern=sum(bool(io.search(code)) for code in codes),
                largestDecimalTokenCount=max(len(re.findall(r"\b\d+\b", code)) for code in codes))


def verify_all():
    seen = set()
    main, supplement = verify_primary(seen), verify_supplement(seen)
    require(len(seen) == 288, "unique response IDs across studies")
    return {"tasks": 48, "uniqueResponses": len(seen), "primary": main, "supplement": supplement,
            "sensitivity": verify_strength(), "classTransfer": verify_transfer(),
            "postHocSurfaceScreen": surface_screen()}


if __name__ == "__main__":
    print(json.dumps(verify_all(), indent=2))
