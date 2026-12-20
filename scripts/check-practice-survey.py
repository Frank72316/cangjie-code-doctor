"""Recalculate the course questionnaire frequencies. No individual answers are exported.
Default: first round only. --compare checks both aggregate tables without pairing
participants. Both modes use only the Python standard library.
Optional --pdf uses pypdf with the first-round text PDF and never copies it.
"""
import argparse
import json
from pathlib import Path
import re
from statistics import median
import sys

ROOT = Path(__file__).resolve().parents[1]
SUMMARY = ROOT / "docs/student-trial/summary.json"
FOLLOWUP = SUMMARY.parent / "round2/summary.json"
ITEMS = ("navigation", "documentation", "output")
PREVIOUS = ("没写过", "跟着示例写过", "独立写过小程序")
FAMILIAR = ("没用过", "只看过演示", "自己操作过")
LABELS = ("很难", "较难", "一般", "较容易", "很容易")
HELP = ("毫无帮助", "帮助很小", "一般", "较有帮助", "很有帮助")
CHANGE = ("明显变差", "略有变差", "没有明显变化", "略有改善", "明显改善", "记不清")
RUN = ("运行成功", "运行失败", "未尝试运行", "不确定", "环境故障")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def _counts(data, name, keys):
    row = data.get(name)
    require(isinstance(row, dict) and set(row) == set(keys)
            and all(type(n) is int and n >= 0 for n in row.values())
            and sum(row.values()) == data["forms"], "Invalid frequencies for " + name)
    return {key: row[key] for key in keys}


def _ratings(data):
    require(isinstance(data, dict), "Expected a frequency table")
    total = data.get("forms")
    require(type(total) is int and total > 0, "Invalid form count")
    require(isinstance(data.get("items"), dict) and set(data["items"]) == set(ITEMS),
            "Unexpected questions")
    result = {}
    for key in ITEMS:
        row = data["items"][key]
        require(isinstance(row, dict) and set(row) == {"scores1To5", "notExperienced"},
                "Unexpected fields for " + key)
        counts, missing = row["scores1To5"], row["notExperienced"]
        require(isinstance(counts, list) and len(counts) == 5
                and all(type(n) is int and n >= 0 for n in [*counts, missing])
                and sum(counts) + missing == total, "Invalid frequencies for " + key)
        ratings = [i for i, n in enumerate(counts, 1) for _ in range(n)]
        require(ratings, "No ratings for " + key)
        result[key] = dict(valid=len(ratings), notExperienced=missing,
                           rated4or5=sum(counts[3:]), median=median(ratings),
                           scoreSum=sum(ratings))
    return result


def summarize(data):
    ratings = _ratings(data)
    _counts(data, "priorCangjie", PREVIOUS)
    _counts(data, "priorWorkbench", FAMILIAR)
    return ratings


def compare(first, second):
    # A missing experience affects only that rating. Both categorical questions
    # cover all returned forms, including uncertain and unsuccessful responses.
    first_items, second_items = summarize(first), _ratings(second)
    result = {
        "round1": dict(forms=first["forms"], items=first_items),
        "round2": dict(forms=second["forms"], items=second_items),
    }
    for group in result.values():
        for item in group["items"].values():
            item["rated4or5Percent"] = round(100 * item["rated4or5"] / item["valid"], 2)
    total = second["forms"]
    for name, keys in (("experienceChange", CHANGE), ("selfReportedRun", RUN)):
        counts = _counts(second, name, keys)
        result["round2"][name] = dict(
            denominator=total, counts=counts,
            percent={key: round(100 * n / total, 2) for key, n in counts.items()})
    return result


def from_pdf(path):
    from pypdf import PdfReader
    reader = PdfReader(path)
    result = dict(forms=len(reader.pages), priorCangjie=dict.fromkeys(PREVIOUS, 0),
                  priorWorkbench=dict.fromkeys(FAMILIAR, 0),
                  items={k: dict(scores1To5=[0]*5, notExperienced=0) for k in ITEMS})
    for page_number, page in enumerate(reader.pages, 1):
        text = re.sub(r"\s+", "", page.extract_text())
        selected = re.findall("【([^】]+)】", text)
        message = f"Review source page {page_number} manually"
        labels = ("试用体验问卷", "下一步该做什么", "查到的文档", "判断实际输出")
        require(all(s in text for s in labels) and len(selected) == 5, message)
        require(selected[0] in PREVIOUS and selected[1] in FAMILIAR, message)
        result["priorCangjie"][selected[0]] += 1
        result["priorWorkbench"][selected[1]] += 1
        for key, choice in zip(ITEMS, selected[2:]):
            row = result["items"][key]
            if choice == "未体验":
                row["notExperienced"] += 1
            else:
                valid = [str(i) + word for i, word in enumerate(HELP if key == "documentation" else LABELS, 1)]
                require(choice in valid, message)
                row["scores1To5"][valid.index(choice)] += 1
    summarize(result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--pdf", type=Path, help="Privately held first-round PDF, optional")
    mode.add_argument("--compare", action="store_true", help="Report both aggregate rounds")
    args = parser.parse_args()
    aggregate = json.loads(SUMMARY.read_text(encoding="utf8"))
    if args.pdf:
        require(from_pdf(args.pdf) == aggregate, "PDF frequencies differ from published data")
        print("Local PDF matches all published frequencies.")
    if args.compare:
        result = compare(aggregate, json.loads(FOLLOWUP.read_text(encoding="utf8")))
        if not sys.stdout.isatty() and hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8")
    else:
        result = summarize(aggregate)
    print(json.dumps(result, ensure_ascii=False, indent=2))
