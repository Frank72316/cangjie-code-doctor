"""Recalculate the course questionnaire frequencies. No individual answers are exported.
By default only the aggregate JSON and the Python standard library are needed.
Optional --pdf uses pypdf with the local, consented text PDF and never copies it.
"""
import argparse
import json
from pathlib import Path
import re
from statistics import median

ROOT = Path(__file__).resolve().parents[1]
SUMMARY = ROOT / "docs/student-trial/summary.json"
ITEMS = ("navigation", "documentation", "output")
PREVIOUS = ("没写过", "跟着示例写过", "独立写过小程序")
FAMILIAR = ("没用过", "只看过演示", "自己操作过")
LABELS = ("很难", "较难", "一般", "较容易", "很容易")
HELP = ("毫无帮助", "帮助很小", "一般", "较有帮助", "很有帮助")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def summarize(data):
    total = data["forms"]
    require(type(total) is int and total > 0, "Invalid form count")
    for name, keys in (("priorCangjie", PREVIOUS), ("priorWorkbench", FAMILIAR)):
        row = data[name]
        require(set(row) == set(keys) and all(type(n) is int and n >= 0 for n in row.values())
                and sum(row.values()) == total, "Invalid background frequencies")
    require(set(data["items"]) == set(ITEMS), "Unexpected questions")
    result = {}
    for key in ITEMS:
        row = data["items"][key]
        counts = row["scores1To5"]
        missing = row["notExperienced"]
        require(len(counts) == 5 and all(type(n) is int and n >= 0 for n in [*counts, missing])
                and sum(counts) + missing == total, "Invalid frequencies for " + key)
        ratings = [i for i, n in enumerate(counts, 1) for _ in range(n)]
        require(ratings, "No ratings for " + key)
        result[key] = dict(valid=len(ratings), notExperienced=missing,
                           rated4or5=sum(counts[3:]), median=median(ratings),
                           scoreSum=sum(ratings))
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
    parser.add_argument("--pdf", type=Path, help="Privately held original, optional")
    args = parser.parse_args()
    aggregate = json.loads(SUMMARY.read_text(encoding="utf8"))
    if args.pdf:
        require(from_pdf(args.pdf) == aggregate, "PDF frequencies differ from published data")
        print("Local PDF matches all published frequencies.")
    print(json.dumps(summarize(aggregate), ensure_ascii=False, indent=2))
