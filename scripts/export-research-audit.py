"""Export the four public packets and rerun the independent check on that copy.

Usage: python scripts/export-research-audit.py output/research/audit
Use a fresh destination. No Git credentials, SDK, private holdout or API needed.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
CHECK = Path('scripts/independent-research-check.py')
STUDIES = {
    '2026-12-12-api-replication': (
        'analysis.json candidates.json controls.enc.json freeze.json inputs.json '
        'labels.json lock.json materials.json.gz paired.csv protocol.md qualification.json '
        'references.json report.md robustness.json score.json tasks.json'
    ),
    '2026-12-13-signature-line': (
        'analysis.json candidates.json freeze.json inputs.json lock.json paired.csv '
        'protocol.md report.md score.json'
    ),
    '2026-12-13-test-strength': 'analysis.json counts.csv plan.json protocol.md report.md score.json',
    '2026-12-13-class-transfer': 'checks.json freeze.json inputs.json protocol.md ranking.csv report.md result.json',
}
NOTICES = (
    'docs/experiments/2026-11-26-api-evidence/UPSTREAM-COPYRIGHT.txt',
    'docs/experiments/2026-11-26-api-evidence/UPSTREAM-LICENSE.txt',
    'docs/experiments/2026-11-26-api-evidence/sources.json',
    'docs/experiments/2026-11-27-api-families/sources.json',
    'data/experiments/challenge-v1/benchmark-sources.md',
    'data/experiments/challenge-v1/licenses/CangjieBench-MIT.txt',
    'data/experiments/challenge-v1/licenses/QuixBugs-MIT.txt',
)
GUIDE = """仓颉 Doctor  ·  公开数据复算

在本目录打开终端，使用 Python 3.9 或更高版本运行

    python scripts/independent-research-check.py

脚本仅用标准库。它读取当前副本中的数据，重新计算并打印 JSON。
请与 RECALCULATED.json 对照。若文件缺失、摘要或判定矛盾，脚本将停止并返回非零退出码。
SHA256SUMS.txt 列出导出文件的 SHA-256，用于检查拷贝完整性。它不能证明发布者身份。

四组材料都在 docs/experiments 下，每组先读 protocol.md 和 report.md。
  2026-12-12-api-replication    主实验，先看 paired.csv 和 analysis.json
  2026-12-13-signature-line     单行补充对照，仍使用同一批 48 题
  2026-12-13-test-strength      单处变体的检出能力，表格为 counts.csv
  2026-12-13-class-transfer     外部类程序的文档定位，表格为 ranking.csv

检查范围
  对照冻结输入、候选、参考回执和评分记录，重新核对逐题判定、配对统计与分组分析。
  不访问网络，不执行模型候选，不解密保留测试，不重复付费生成。
  主研究的 controls.enc.json 是冻结时的密文。只有密文摘要可公开核对。
  公开计算不能代替隐藏期望值的独立核验，也不能证明云端模型会再次给出相同回复。
  报告中其他 Node、仓颉或 Linux 命令须在完整项目及相应环境中执行。

来源和改动
  仓颉运行库文档取自 cangjielanguage/cangjie_runtime 的固定版本。
  https://github.com/cangjielanguage/cangjie_runtime/tree/c6aa169ce8c6aaeb65cb1262bddb3700aebe8cb9
  Copyright (c) Huawei Technologies Co., Ltd. 2025. All rights reserved.
  按 CC BY 4.0 节选、去重、截断、排序，单行实验另提取声明。原许可和来源清单分别在
  2026-11-26-api-evidence 和 2026-11-27-api-families 目录。
  类程序来自 CangjieBench，取 ClassEval 的 solution，另做筛选、删参和类型探测。
  https://github.com/cjhCoder7/CangjieBench/tree/68ed8f1cd96d5139a10de8da55561dcf7fd82dc3
  原 MIT 许可见 data/experiments/challenge-v1/licenses/CangjieBench-MIT.txt。
  同目录保留旧挑战来源说明和许可，供查验重叠排除。旧挑战不计入四组汇总。

完整项目  https://github.com/Frank72316/cangjie-code-doctor
"""


def export(destination):
    destination = destination.resolve()
    if destination.exists() and (not destination.is_dir() or any(destination.iterdir())):
        raise FileExistsError('Export requires a new or empty destination')
    # Copy only explicitly named public records, never the surrounding work tree.
    paths = [CHECK, *map(Path, NOTICES)]
    for name, files in STUDIES.items():
        paths.extend(Path('docs/experiments') / name / f for f in files.split())
    for name in paths:
        original = ROOT / name
        if original.resolve(strict=True) != original or not original.is_file():
            raise ValueError('Expected regular public file ' + str(name))
    destination.mkdir(parents=True, exist_ok=True)
    digests = {}

    def put(name, payload):
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as stream:
            stream.write(payload)
        digests[name.as_posix()] = hashlib.sha256(payload).hexdigest()

    for name in paths:
        put(name, (ROOT / name).read_bytes())
    # -I keeps local overrides and the developer checkout off Python's import path.
    result = subprocess.run(
        [sys.executable, '-I', str(CHECK)], cwd=destination, stdout=subprocess.PIPE, check=True
    )
    data = json.loads(result.stdout)
    put(Path('RECALCULATED.json'), (json.dumps(data, indent=2) + '\n').encode('utf-8'))
    put(Path('README.txt'), GUIDE.encode('utf-8-sig'))
    manifest = ''.join(digest + '  ' + name + '\n' for name, digest in sorted(digests.items()))
    put(Path('SHA256SUMS.txt'), manifest.encode('utf-8'))
    for name, expected in digests.items():
        if hashlib.sha256((destination / name).read_bytes()).hexdigest() != expected:
            raise ValueError('Copy changed during export: ' + name)
    print('Verified', len(digests), 'files,', data['tasks'], 'tasks,', data['uniqueResponses'], 'responses.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='new directory for the public copy')
    export(parser.parse_args().output)
