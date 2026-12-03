"""Draw the isolated task-level outcomes for the three repair conditions."""
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.ticker import MaxNLocator

folder = Path(__file__).resolve().parents[1] / "docs/experiments/2026-12-03-signature-repair"
result = json.loads((folder / "analysis.json").read_text(encoding="utf-8"))
summary, rows = result["summary"], result["rows"]
fonts = {f.name for f in font_manager.fontManager.ttflist}
font = next(name for name in ("Microsoft YaHei", "Noto Sans CJK SC", "SimHei") if name in fonts)
plt.rcParams.update({"font.family": font, "font.size": 15, "axes.spines.top": False,
                     "axes.spines.right": False, "axes.spines.left": False})
fig, axis = plt.subplots(figsize=(2560/192, 7.5))
fig.subplots_adjust(left=.24, right=.88, top=.73, bottom=.29)
fig.text(.055, .88, "同一批仓颉报错，哪组修对的程序更多？", fontsize=27, weight="bold")
fig.text(.055, .80, f"DeepSeek Flash   ·   {len(rows)} 道新题   ·   每题每种条件一次作答   ·   仓颉 1.0.5", color="#456071")
arms = ["A", "B", "C"]
counts = [sum(r[a]["passed"] for r in rows) for a in arms]
assert counts == [summary["totals"][a]["passed"] for a in arms]
axis.barh(range(3), counts, height=.52, color=["#647789", "#4077a6", "#168176"], zorder=3)
axis.set_yticks(range(3), ["A   只看报错和源码", "B   加常规检索文档", "C   加定位签名文档"])
axis.tick_params(axis="y", length=0, pad=10)
axis.invert_yaxis()
axis.set_xlim(0, len(rows))
axis.xaxis.set_major_locator(MaxNLocator(integer=True, nbins=6))
axis.grid(axis="x", color="#dde4e8")
for i, n in enumerate(counts):
    axis.text(n+.15, i, f"{n}/{len(rows)}", va="center", fontweight="bold", fontsize=17)
pair = summary["primary"]
fig.text(.055, .16, f"C 和 A 的同题结果：两组都通过 {pair['both']} 题，仅 C 通过 {pair['leftOnly']} 题，"
         f"仅 A 通过 {pair['rightOnly']} 题，两组都未通过 {pair['neither']} 题。", fontsize=15)
fig.text(.055, .08, "每题须独立编译成功并通过该题全部保留输入。图中计数单位为题，未测量学生使用效果。", color="#456071", fontsize=13)
fig.savefig(folder/"repair-results.png", dpi=192, facecolor="white")
plt.close(fig)
