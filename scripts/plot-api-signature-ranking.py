"""Plot the four frozen retrieval methods using the formal public results."""
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.patches import Rectangle

FOLDER = Path(__file__).resolve().parents[1] / "docs/experiments/2026-12-02-api-signature-ranking"
METHODS = {
    "bm25": "原生 BM25",
    "operation": "按类型和操作意图排序",
    "withoutOwner": "定位成员，不区分所属类型",
    "localized": "定位成员，区分所属类型",
}


def render(summary, destination):
    n, methods = summary["labeled"], summary["methods"]
    comparison, controls = summary["comparison"], summary["controls"]
    both, gained, lost, neither = (comparison[k] for k in ("both", "gained", "lost", "neither"))
    nc, activated, changed = (controls[k] for k in ("cases", "activated", "changed"))
    if (n < 1 or min(both, gained, lost, neither) < 0 or both + gained + lost + neither != n
            or both + lost != methods["bm25"]["top3"] or both + gained != methods["localized"]["top3"]
            or not 0 <= changed <= activated <= nc):
        raise ValueError("Inconsistent paired or control counts")
    for method in METHODS:
        if not 0 <= methods[method]["top1"] <= methods[method]["top3"] <= n:
            raise ValueError(f"Invalid ranking counts for {method}")
    installed = {f.name for f in font_manager.fontManager.ttflist}
    font = next((name for name in ("Microsoft YaHei", "Noto Sans CJK SC", "SimHei",
                                    "Source Han Sans CN", "PingFang SC") if name in installed), None)
    if font is None:
        raise RuntimeError("Install a Chinese font, e.g. Noto Sans CJK SC")
    plt.rcParams["font.family"] = font
    fig = plt.figure(figsize=(16, 9), facecolor="white")
    ax = fig.add_axes([0, 0, 1, 1], xlim=(0, 16), ylim=(0, 9))
    ax.axis("off")
    ink, muted = "#173448", "#47616B"
    dark, light = "#146C65", "#9FD0BF"
    track = "#EDF2F2"

    def label(x, y, value, size, *, bold=False, color=ink, align="left"):
        ax.text(x, y, value, fontsize=size, color=color, ha=align, va="center",
                weight="bold" if bold else "normal")

    label(.62, 8.40, "哪种检索能把需要的 API 签名排进前三？", 31, bold=True)
    label(.64, 7.76, f"仓颉 1.0.5    /    {n} 道已标注目标签名的新题    /    "
                        f"{nc} 道边界题单独统计", 17, color=muted)
    ax.plot([.63, 15.4], [7.34, 7.34], color="#CBD8DA", lw=1.1)

    label(.63, 6.80, "各方法命中的题数", 21, bold=True)
    left, width = 3.58, 4.45
    for x, color, legend in [(4.25, dark, "排在首位"), (6.07, light, "排第 2–3 位")]:
        ax.add_patch(Rectangle((x, 6.70), .22, .20, color=color, lw=0))
        label(x+.31, 6.80, legend, 14, color=muted)
    label(8.67, 6.20, "首位", 14, align="center", color=muted)
    label(9.80, 6.20, "前三", 14, align="center", color=muted)
    for i, (key, title) in enumerate(METHODS.items()):
        y = 5.54 - .90*i
        label(.63, y, title, 15.1, bold=key == "localized")
        first, third = methods[key]["top1"], methods[key]["top3"]
        for count, color in [(n, track), (third, light), (first, dark)]:
            ax.add_patch(Rectangle((left, y-.18), width*count/n, .36, color=color, lw=0))
        label(8.67, y, str(first), 18, align="center")
        label(9.80, y, str(third), 18, align="center", bold=key == "localized")
    ticks = sorted({0, n//2, n})
    for tick in ticks:
        x = left + width*tick/n
        ax.plot([x,x], [2.30,2.40], lw=1, color="#9BB0B5")
        label(x, 2.09, str(tick), 13, color=muted, align="center")

    ax.plot([10.55, 10.55], [2.03, 6.99], lw=1, color="#CBD8DA")
    label(10.94, 6.80, "新版与 BM25 逐题比较", 19, bold=True)
    label(10.94, 6.12, f"按前三是否命中比较 {n} 道题", 15, color=muted)
    label(10.94, 5.37, f"找回 {gained} 题", 26, bold=True, color=dark)
    label(13.14, 5.37, f"丢失 {lost} 题", 26, bold=True, color="#8F5038")
    label(10.94, 4.75, f"共同命中 {both} 题，共同漏检 {neither} 题", 14.5)
    label(10.94, 3.88, "应保留原排序的边界题", 18, bold=True)
    label(10.94, 3.24, f"触发签名排序   {activated} / {nc} 题", 15.5)
    label(10.94, 2.69, f"前三发生变化   {changed} / {nc} 题", 15.5)

    ax.plot([.63, 15.4], [1.55,1.55], color="#CBD8DA", lw=1.1)
    label(.64, 1.08, "每道标注题预先登记可接受的官方签名，前三条里出现任意一条即算命中。四种方法共用同一批程序和文档库。", 15, color=muted)
    label(.64, .55, "本图衡量文档检索表现。程序修复成功率须用模型作答和程序测试另行测量。", 15, color=muted)
    fig.savefig(destination, dpi=160, facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    results = json.loads((FOLDER / "results.json").read_text(encoding="utf-8"))
    render(results["summary"], FOLDER / "retrieval-results.png")
