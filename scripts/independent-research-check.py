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


def verify_all():
    seen = set()
    main, supplement = verify_primary(seen), verify_supplement(seen)
    require(len(seen) == 288, "unique response IDs across studies")
    return {"tasks": 48, "uniqueResponses": len(seen), "primary": main, "supplement": supplement}


if __name__ == "__main__":
    print(json.dumps(verify_all(), indent=2))
