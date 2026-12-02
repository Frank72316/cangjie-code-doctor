"""Render the paired question-level outcomes from the public final analysis."""
import json
from collections import Counter
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.patches import FancyBboxPatch


FOLDER = Path(__file__).resolve().parents[1] / "docs/experiments/2026-12-02-type-api-repair"
TASK_NAMES = {
    "hinge-ledger": "账页折分",
    "partial-stamp": "印章局部复制",
    "glyph-location": "字符位置查找",
    "half-period": "时间刻度取整",
    "two-stage-voucher": "两级补助券",
    "edition-trail": "版本表更新",
    "shared-codes": "签到编号交集",
    "redacted-strip": "纸带删改",
    "cut-delivery": "队列切分",
    "alternating-bin": "首尾交替取数",
    "two-byte-report": "双字节解码",
    "outer-slips": "首尾单据",
}
GRADES = {"direct": "直接相关", "related": "主题相关", "unrelated": "未见线索"}
# Each state has its own text label so it is also legible in grayscale.
OUTCOMES = {
    "passed": ("通过", "#D9F1EB", "#125D50"),
    "compile_failed": ("编译失败", "#F7DEDD", "#872D35"),
    "test_failed": ("行为未通过", "#FBE8C9", "#78490A"),
    "not_run": ("未执行", "#E7EAF0", "#435269"),
    "invalid": ("无效生成", "#E7EAF0", "#435269"),
    "service_failed": ("调用失败", "#E7EAF0", "#435269"),
    "budget_stopped": ("未调用", "#E7EAF0", "#435269"),
    "harness_limit": ("未执行", "#E7EAF0", "#435269"),
}


def render(analysis, destination):
    rows, paired = analysis["rows"], analysis["paired"]
    if len(rows) != 12 or {r["id"] for r in rows} != TASK_NAMES.keys():
        raise ValueError("Expected all 12 frozen tasks exactly once")
    counts = dict(A=0, B=0, bothPassed=0, aOnly=0, bOnly=0, neither=0)
    for row in rows:
        a, b = (row[arm]["outcome"] == "passed" for arm in ("A", "B"))
        counts["A"] += a
        counts["B"] += b
        counts[{(True, True): "bothPassed", (True, False): "aOnly",
                (False, True): "bOnly", (False, False): "neither"}[a, b]] += 1
    if paired["cases"] != len(rows) or any(paired[k] != v for k, v in counts.items()):
        raise ValueError("Paired summary disagrees with task outcomes")
    fonts = {f.name for f in font_manager.fontManager.ttflist}
    font = next((name for name in ("Microsoft YaHei", "Noto Sans CJK SC", "SimHei",
                                    "Source Han Sans CN", "PingFang SC") if name in fonts), None)
    if font is None:
        raise RuntimeError("Install a Chinese plotting font such as Noto Sans CJK SC")
    plt.rcParams["font.family"] = font

    fig = plt.figure(figsize=(16, 9), facecolor="white")
    ax = fig.add_axes([0, 0, 1, 1], xlim=(0, 16), ylim=(0, 9))
    ax.axis("off")
    ink, muted = "#193444", "#47606D"

    def label(x, y, value, size, *, color=ink, bold=False, align="left"):
        ax.text(x, y, value, fontsize=size, color=color, ha=align, va="center",
                weight="bold" if bold else "normal")

    label(.48, 8.48, "加入同版本文档后，哪些题修好了？", 29, bold=True)
    label(.5, 7.91, "仓颉 1.0.5   ·   DeepSeek Flash   ·   12 道类型与 API 修复题，每组每题作答一次", 15, color=muted)
    for panel, subset in enumerate((rows[:6], rows[6:])):
        left = .5 + 7.78 * panel
        centers = [left + 2.61, left + 4.28, left + 6.27]
        label(left, 7.15, "题目", 15, bold=True)
        for x, title in zip(centers, ("A 无文档", "B 加文档", "B 文档线索")):
            label(x, 7.15, title, 15, bold=True, align="center")
        ax.plot([left, left + 7.2], [6.85, 6.85], lw=1.1, color="#A7BAC0")
        for i, row in enumerate(subset):
            y = 6.45 - .68 * i
            label(left, y, TASK_NAMES[row["id"]], 15)
            for x, arm in zip(centers, ("A", "B")):
                state, fill, color = OUTCOMES[row[arm]["outcome"]]
                ax.add_patch(FancyBboxPatch((x - .73, y - .205), 1.46, .41,
                                            boxstyle="round,pad=0.02,rounding_size=.075",
                                            facecolor=fill, edgecolor="none"))
                label(x, y, state, 13.1, color=color, bold=True, align="center")
            label(centers[2], y, GRADES[row["documents"]], 14, color=muted, align="center")
            ax.plot([left, left + 7.2], [y - .34, y - .34], lw=.65, color="#DFE6E7")
    ax.plot([8, 8], [2.73, 7.37], lw=.85, color="#D8E2E4")
    label(.5, 2.13, f"A 组通过 {counts['A']}/12 题      B 组通过 {counts['B']}/12 题", 21, bold=True)
    split = "    ·    ".join(f"{s} {counts[key]} 题" for key, s in (
        ("bothPassed", "两组均通过"), ("aOnly", "仅 A 通过"),
        ("bOnly", "仅 B 通过"), ("neither", "两组均未通过")))
    label(.5, 1.56, split, 15.5)
    outcomes = Counter(row[arm]["outcome"] for row in rows for arm in ("A", "B"))
    note = (f"通过要求程序编译成功且该题全部保留测试通过。两组合计 {outcomes['compile_failed']} 份回答编译失败，"
            f"{outcomes['test_failed']} 份编译成功但未通过全部保留测试。")
    label(.5, 1.0, note, 13, color=muted)
    label(.5, .64, "文档线索按模型作答前的评阅标注。直接相关给出所需签名或规则，主题相关仅涉及相关类型或操作。", 13, color=muted)
    label(.5, .28, "“队列切分”的参考实现已在候选评分前订正，仍按原定输入与期望输出评分。", 13, color=muted)
    fig.savefig(destination, dpi=160, facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    render(json.loads((FOLDER / "analysis.json").read_text(encoding="utf-8")),
           FOLDER / "paired-results.png")
