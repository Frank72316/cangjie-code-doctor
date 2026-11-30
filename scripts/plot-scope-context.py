"""Plot first-place retrieval on the main and syntax-transfer panels."""
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

folder = Path("docs/experiments/2026-12-01-scope-context")
installed = {f.name for f in font_manager.fontManager.ttflist}
for font in ["Microsoft YaHei", "Noto Sans CJK SC", "SimHei"]:
    if font in installed:
        plt.rcParams["font.family"] = font
        break
methods = ["default", "masked", "nearby", "context", "shuffled"]
labels = ["默认诊断", "隐去名字", "直接附源码", "提取结构线索", "错配结构线索"]
colors = ["#81939d", "#778b98", "#557686", "#17796f", "#b68646"]
fig, axes = plt.subplots(1, 2, figsize=(10.5, 4.5), sharey=True)
for ax, path, title in zip(axes, [folder, folder/"transfer"], ["主样本", "新语法压力测试"]):
    values = json.loads((path/"summary.json").read_text(encoding="utf8"))["main"]
    n = values["default"]["n"]
    for i, method in enumerate(methods):
        passed = values[method]["first"]
        ax.barh(i, passed/n, height=.55, color=colors[i])
        ax.text(passed/n+.025, i, f"{passed}/{n}", va="center", fontsize=10)
    ax.set_title(title, loc="left", pad=13, fontsize=13)
    ax.set(xlim=(0,1.24), ylim=(4.6,-.6), yticks=range(5), yticklabels=labels,
           xticks=[0,.5,1], xticklabels=["0%","50%","100%"])
    ax.tick_params(length=0)
    for spine in ax.spines.values():
        spine.set_visible(False)
fig.suptitle("同是“未声明标识符”，哪种查询能把对应的官方原文排第一？",
             x=.04, y=.96, ha="left", fontsize=16, fontweight="bold")
fig.text(.04,.035,"分母按程序与命名组合计算。主样本含 30 个模板，另有 12 个新模板单列。双解样本详见报告。",fontsize=9,color="#485b60")
fig.subplots_adjust(left=.15, right=.98, top=.77, bottom=.17, wspace=.17)
fig.savefig(folder/"outcomes.png",dpi=170,facecolor="white")
