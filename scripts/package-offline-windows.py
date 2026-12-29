"""Build a portable Windows x64 demo from an existing trusted SDK and build.

No developer credentials or session files are used. Inputs are explicitly
listed, apart from tracked web assets and the static JS import graph.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
NODE_LICENSE = 'e991d81497a85bb24fc6bffae0a3637a6accd6c6bc5ce1f2c5698bd555cf9d49'
API_DIGEST = '2ccdad13f6cfb36310ad71fe96d44d06362cfc6ba9e3767f9962731470bf098f'
DEMO = '启动工作台.cmd'
TRIAL = '启动学生试用.cmd'
TEXT = {'.html', '.txt', '.mjs', '.json', '.ps1', '.cmd', '.css', '.cj', '.md'}
EXCLUDED = {'.git', 'runs', 'holdout', 'tmp', 'experiments', 'local-companion'}
PRIVATE = re.compile(r'(?:sk-[a-zA-Z0-9]{24,}|[A-Za-z]:[\\/]+Users[\\/]+[^%\s]+|(?:ghp|github_pat)_[A-Za-z0-9_]{28,})')


def digest(path):
    with path.open('rb') as stream:
        h = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1048576), b''):
            h.update(chunk)
        return h.hexdigest()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def launcher(mode, name):
    return r'''@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title Cangjie Doctor - Offline
pushd "%~dp0app" || goto missing
if not exist "runtime\node.exe" goto missing
if not exist "sdk\bin\cjc.exe" goto missing
if not exist "target\debug\doctor.exe" goto missing
if not exist "scripts\preview.mjs" goto missing
set "CANGJIE_HOME=%CD%\sdk"
set "DOCTOR_BINARY=%CD%\target\debug\doctor.exe"
set "DOCTOR_COMPILER=cjc.exe"
set "DOCTOR_LOCAL_CHECK=1"
set "CANGJIE_PATH="
set "CANGJIE_STDX_PATH="
set "NODE_OPTIONS="
set "NODE_PATH="
set "PATH=%CANGJIE_HOME%\runtime\lib\windows_x86_64_cjnative;%CANGJIE_HOME%\lib\windows_x86_64_cjnative;%CANGJIE_HOME%\bin;%CANGJIE_HOME%\third_party\llvm\bin;%SystemRoot%\System32;%SystemRoot%"
set "launchOption="
if /i "%~1"=="-NoBrowser" set "launchOption=--no-browser"
echo 仓颉 Doctor · @@NAME@@，请保留此窗口。
"runtime\node.exe" "scripts\preview.mjs" @@MODE@@ %launchOption%
if errorlevel 1 goto failed
popd
exit /b 0
:missing
echo 请先完整解压 ZIP，从 DoctorTrial 文件夹启动。请勿单独移动启动文件。
pause
exit /b 1
:failed
echo 未能启动。请完整解压到较短的本机路径，如 D:\DoctorTrial，再从那里双击启动。
echo 若仍有报错，请保留本窗口的错误信息供排查。
pause
exit /b 1
'''.replace('@@MODE@@', mode).replace('@@NAME@@', name)


GUIDE = r"""仓颉 Doctor　｜　Windows x64 离线版

完整解压后，在 DoctorTrial 目录中选择一个入口。无需另装仓颉、Node.js 或填写密钥。

“启动工作台.cmd”打开新版工作台（含 cjdiag 本地建议，建议先选此入口）
检查自己的文件时，点“检查我的代码”，粘贴你信任的仓颉程序，或选择一个 .cj 文件。
核对内容后点“只编译这份副本”。修改后再点“运行并验证”才会执行。没有预设答案。
只接收 UTF-8 单文件，最多 200 行、64 KiB。

第一次用，先让程序显示英文单词 three
1. 在“编译诊断”点“检查我的代码”。从空白输入框下方的“填入报错示例”选“输出数字还是单词”。
2. 点“只编译这份副本”。看到 three 未声明时，点“选择输出内容”，选“输出文字 three”。
3. 核对改成了 println("three")，点“采用这 1 处修改”。原文件不会被改动。
4. 确认示例可信后点“运行并验证”，输出应为 three。若改选“输出数字 3”，输出应为 3。

再试一遍，算出 2 + 3
1. 从“填入报错示例”选“少传参数 · 算出 2 + 3”。编译后点“填写参数 b”。
2. 先填 0，点“填好并复编”，确认改为 add(2, 0) 再采用。
3. 在自定义验证里填写期望输出 5，保留末尾换行并运行。实际输出是 2。
4. 点“撤回这次修改，重新填写参数”，改填 3，复编并采用。再运行，实际输出应为 5。
演示只运行自己的可信示例。修改、复编和运行是分开的操作。

一次检查多份独立练习
在“开源库接入”展开“怎样一次检查多个文件？”，可下载含库源码和样例的独立 CJPM 工程。
1. 点“检查我的代码”，在下方示例里选“批量检查 · 三份独立练习”，也可以直接多选 2 至 8 个可信文件。
2. 核对预览后点“逐份编译”。示例中 1 份通过、2 份报错。选第 3 份，点“打开诊断并修复”。
3. 练习目标是算出 2 + 3。点“填写参数 b”，填 3，复编，核对后采用。再点“返回批量检查”和“复查并更新这一项”。
4. 通过数现在是 2。点“查看第 2 份报错”，打开诊断。按提示把 three 改成数字 3，复查后应有 3 份编译通过。
5. 下载检查报告可打印前后对照。汇总 JSON 只含最近的检查结果。二者均没有文件名或代码。
6. 需要代码时单独下载已复查副本，ZIP 中每份按序号命名。结束本批或刷新页面前先保存。
这一步只编译，不运行。请在每份程序里另行核对输出。若多个文件共用一个入口，请使用下面的“一起编译”。

同一个程序拆成多份文件
1. 在“检查我的代码”里选“一起编译 · 入口和函数”，或从“开源库接入”点“试试跨文件查错”。
2. 先看 entry.cj 和 math.cj 两个标签。点“一起编译”，从第 1 份文件的报错跳到第 2 份的候选声明。
3. 点“报错位置”返回。练习要求计算 2 + 3，把 add(2) 改成 add(2, 3)。重新编译整组。
4. 下载整组副本，保留 ZIP 中所有文件。只检查同一个包里共用 main 的 2 至 8 份源码，不会执行。
5. 批量选择自己的代码时，先选“同一个程序”。跨包、第三方依赖或构建步骤请在原工程中处理。

把查错功能接入自己的工程
侧栏打开“开源库接入”，点“下载示例工程”。用仓颉 SDK 1.0.5 可以断网构建。
想直接在 VS Code 里检查，可另装 cjdiag 离线扩展。工作台本身不需要另装 SDK 或扩展。

再试两轮修复
1. 点“检查我的代码”，清空输入框后选“多处报错 · 计数器”。
2. 点“只编译这份副本”。在源码下点“预览修复”，核对 2 轮共 6 处修改。
3. 点“采用这 6 处修改”。可以整次撤销。确认这份示例后，点“运行并验证”。
4. 预期第一行显示“你好，仓颉！”，第二行是 4。编译通过和运行结果需要分别核对。

也可以选择“类型不匹配”，核对建议后点“应用到副本”，再点“运行并验证”。
预期看到 three 改为 3，实际输出 3。应用建议只改副本，点击验证前可以撤销。

用数组切片区分编译与运行结果
1. 重新编译数组切片样例。看 cjdiag 本地解释，点第 3 行定位参数，再点“查看参数说明”。
2. 返回第 3 行，把 scores.slice(1..3) 改成 scores.slice(1, 3)，点击“运行并验证”。
3. 对照格子和输出。多出来的 66 是怎么取到的？
4. 保持期望不变，改成 scores.slice(1, 2) 再验证。点“查看修复过程”。
5. 下载 HTML 可直接回看。过程 JSON 可在“记录与报告 → 已有报告回看”中打开。

“启动学生试用.cmd”进入基础练习
从“类型不匹配”开始。试用入口关闭 cjdiag 补充解释、API 声明提示与答辩案例。
若只去掉 three 的引号，请查看新报错、查文档，再按题意修改。
刷新页面后，在“记录与报告 → 本机修改验证”中点“继续修改”，可接着上次的代码操作。
切换样例或在运行区勾选“下一次单独记录”可重新开始。旧记录保持不变。

使用提示
保留命令窗口。浏览器未自动打开时，复制窗口里的本机网址。关闭窗口即停止服务。
两种入口都使用本机运行权限，仅运行自己信任的代码。不执行 AI 候选，不调用模型。
每次启动创建独立记录目录。换人请关闭窗口后重新启动。需要的报告请在关闭前导出。
目录位于 %LOCALAPPDATA%\CangjieDoctor\student-trials。不会自动上交代码或记录。
源码、输入、输出和引用可能进入报告，转发前请自行检查。单次输出只覆盖本次条件。
随包附有 cjdiag（MIT）、仓颉 SDK、Node.js、官方文档和界面素材的许可。声明与参数摘自仓颉运行时
1.0.5 固定版官方文档，去除部分排版标记，来源与许可见 app\data\docs。
"""



CLI_NAME = '离线查错.cmd'
CLI_GUIDE = r"""“离线查错.cmd”只检查一个文件，不打开浏览器
先双击试一次。第一轮修复全角标点，第二轮才会看见变量和初值问题。
查自己的文件时，把一个可信的 .cj 文件拖到“离线查错.cmd”上，或在终端执行
.\离线查错.cmd "D:\作业\练习 1.cj"
若看到多个编号，请按题目要求输入一项再按回车。输入 0 或直接回车会保留原文。
例如 println(three) 可按 1 试编数字 3，按 2 试编文字 "three"。若想使用变量，请自己核对声明。
它只启动本机编译器，检查一个 UTF-8 单文件（最多 64 KiB）。最多复编 3 轮、合计试改 8 处。遇到冲突时请逐处核对。
它不改写原文件、不运行产物，不替你判断程序是否符合题意。请自己确认并保存修改。
要查 CJPM 工程、使用额外依赖或检查陌生代码时，请改用合适的构建或隔离环境。

"""
# cmd.exe may split literal UTF-8 messages into commands while reading
# a long batch file. Keep executable syntax ASCII and stream the text files.
CLI_TEXT = {
    'usage': '每次请拖入一个 .cj 文件。',
    'file': '正在检查自己的源码，仅编译临时副本。',
    'demo': '内置示例　先纠正标点，再把计数器初值设为 3，允许它累加。',
    'result': '原文件未修改。工具不会运行程序，请自行核对题目要求和输出。',
    'next': '再试一次，把你自己写的 .cj 文件拖到“离线查错.cmd”上。',
}
CLI_LAUNCHER = r"""@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
set "src="
set "invalid="
if not "%~2"=="" set "invalid=1"
if not "%~1"=="" if /i not "%~x1"==".cj" set "invalid=1"
if defined invalid (
  type "%~dp0app\cli\usage.txt"
  if not "%DOCTOR_SESSION_PIPE%"=="1" pause
  exit /b 2
)
if not "%~1"=="" set "src=%~f1"
set "missing="
if not exist "%~dp0app\cli\cjdiag.exe" set "missing=1"
if not exist "%~dp0app\cli\cjdiag.exe.manifest" set "missing=1"
if not exist "%~dp0app\sdk\bin\cjc.exe" set "missing=1"
if defined missing (
  echo Missing files. Please extract the entire ZIP archive.
  if not "%DOCTOR_SESSION_PIPE%"=="1" pause
  exit /b 2
)
pushd "%~dp0app" || exit /b 2
set "CANGJIE_HOME=%CD%\sdk"
set "CANGJIE_PATH="
set "CANGJIE_STDX_PATH="
set "PATH=%CANGJIE_HOME%\runtime\lib\windows_x86_64_cjnative;%CANGJIE_HOME%\lib\windows_x86_64_cjnative;%CANGJIE_HOME%\bin;%CANGJIE_HOME%\third_party\llvm\bin;%SystemRoot%\System32;%SystemRoot%"
if defined src (
  type "cli\file.txt"
  "cli\cjdiag.exe" --review --diff --ask "%src%"
) else (
  type "cli\demo.txt"
  "cli\cjdiag.exe" --review --diff --demo
)
set "rc=%errorlevel%"
popd
echo.
type "%~dp0app\cli\result.txt"
if not defined src type "%~dp0app\cli\next.txt"
if not "%DOCTOR_SESSION_PIPE%"=="1" pause
exit /b %rc%
"""


BATCH_NAME = '批量检查.cmd'
PROGRAM_NAME = '一起编译.cmd'
BATCH_GUIDE = r"""批量检查多份练习
双击「批量检查.cmd」先看三份样例。第二份提示核对 three → 3，第三份提示对照第 1 行，填写第 2 个参数 b。
普通模式会显示本地代码片段，分享统计请用 --json。批量检查只给提示，仍需在自己确认修改后复编。
也可以把 1 到 8 个可信的 .cj 文件一并拖到「批量检查.cmd」。每份都是独立程序，不会组成多文件工程。
只编译、不运行、不改原文件。按编号找到有问题的文件，再单独拖到「离线查错.cmd」看改法。
从 PowerShell 运行 .\批量检查.cmd --json "D:\作业\一.cj" "D:\作业\二.cj" 可获取不含文件名或源码的汇总。
退出码 0 为全部编译通过，1 为存在编译报错，2 为文件或环境问题。内置示例故意有报错。

一个程序拆成多份文件
若几个文件属于同一包，共用一个 main，请拖到「一起编译.cmd」。每次 2 至 8 份。只编译可信代码，不运行、不改原件。
双击「一起编译.cmd」可先看示例。entry.cj 第 2 行少传参数，候选声明在 math.cj 第 1 行。
在「共同编译示例」里选择两份文件，一起拖入。练习要求 2 + 3，可以自己把入口副本里的 add(2) 改成 add(2, 3)，再将两份一起拖入。
从 PowerShell 运行 .\一起编译.cmd --json "D:\作业\entry.cj" "D:\作业\math.cj" 可获取不含源码、原名的定位信息。
跨包、外部依赖和工程构建步骤仍需在原工程中处理。

"""


def batch_launcher(together=False):
    # Do not pass the raw command line through call, delayed expansion, or a
    # second shell. Accept only fixed switches. Quote each absolute path.
    lines = [r"""@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
set "mode="
if /i "%~1"=="--json" (
  set "mode=--json"
  shift /1
)
if not "%~9"=="" goto count_error
set "count=0"
""".rstrip()]
    for i in range(1, 9):
        lines += [
            f'if not "%~{i}"=="" (',
            f'  if not "%count%"=="{i-1}" goto count_error',
            f'  set "src{i}=%~f{i}"',
            f'  set "count={i}"',
            ')',
        ]
    lines += [r"""if not exist "%~dp0app\cli\cjdiag-batch.exe" goto missing
if not exist "%~dp0app\cli\cjdiag-batch.exe.manifest" goto missing
if not exist "%~dp0app\sdk\bin\cjc.exe" goto missing
pushd "%~dp0app" || exit /b 2
set "CANGJIE_HOME=%CD%\sdk"
set "CANGJIE_PATH="
set "CANGJIE_STDX_PATH="
set "PATH=%CANGJIE_HOME%\runtime\lib\windows_x86_64_cjnative;%CANGJIE_HOME%\lib\windows_x86_64_cjnative;%CANGJIE_HOME%\bin;%CANGJIE_HOME%\third_party\llvm\bin;%SystemRoot%\System32;%SystemRoot%"
if not defined mode type "cli\batch.txt"
goto run%count%"""]
    for i in range(9):
        args = ' '.join(f'"%src{j}%"' for j in range(1, i+1)) if i else '--demo'
        if together:
            args = '--together ' + args
        lines += [f':run{i}', r'"cli\cjdiag-batch.exe" %mode% ' + args, 'set "rc=%errorlevel%"', 'goto done']
    lines += [r""":done
popd
if not defined mode if not "%DOCTOR_SESSION_PIPE%"=="1" pause
exit /b %rc%
:count_error
if defined mode (
  echo {"schemaVersion":1,"executed":false,"error":"file_count"}
) else (
  type "%~dp0app\cli\batch-count.txt"
  if not "%DOCTOR_SESSION_PIPE%"=="1" pause
)
exit /b 2
:missing
echo Missing files. Please extract the entire ZIP archive. 1>&2
if not defined mode if not "%DOCTOR_SESSION_PIPE%"=="1" pause
exit /b 2
"""]
    result = '\n'.join(lines)
    if together:
        result = result.replace(r'cli\batch.txt', r'cli\together.txt').replace(
            r'cli\batch-count.txt', r'cli\together-count.txt').replace(
            '"executed":false', '"mode":"together","executed":false')
    return result


def stage_sdk(copy, sdk):
    for rel in ('LICENSE', 'Open_Source_Software_Notice.docx', 'bin/cjc.exe'):
        copy(sdk / rel, 'app/sdk/' + rel)
    for tree, extensions in [('lib', {'.o', '.a'}), ('modules', {'.cjo'}), ('runtime', {'.dll', '.a', '.o'}),
                             ('third_party/mingw', {'.a', '.o'})]:
        for file in (sdk / tree).rglob('*'):
            if file.is_file() and file.suffix in extensions:
                copy(file, 'app/sdk/' + file.relative_to(sdk).as_posix())
    for file in (sdk / 'third_party/llvm/bin').iterdir():
        if (file.suffix in {'.exe', '.dll'} and file.name not in ('libclang.dll', 'libclang-cpp.dll', 'liblldb.dll')
                and not file.name.startswith('lldb')):
            copy(file, 'app/sdk/third_party/llvm/bin/' + file.name)


KIT_EXAMPLES = {
    '01_整数和布尔值.cj': 'main() {\n    let count: Int64 = three\n    let ok: Bool = True\n    println(count)\n    println(ok)\n}\n',
    '02_形参名后漏了冒号.cj': 'func twice(n Int64): Int64 { n * 2 }\nmain() {\n    println(twice(6))\n}\n',
    '03_少了引号.cj': 'main() {\n    println("你好，仓颉！)\n}\n',
    '04_实参的类型.cj': 'func square(n: Int64): Int64 { n * n }\nmain() {\n    println(square(three))\n}\n',
    '05_请判断原意.cj': 'main() {\n    println(three)\n}\n',
    '07_输入法和计数器.cj': 'main() {\n    let count： Int64 = three\n    count += 1\n    println（“你好，仓颉！”）\n    println(count)\n}\n',
    '08_三轮修复.cj': 'func add(x Int64, y: Int64): Int64 { x + y }\nmain() { println（add(three, 2)） }\n',
    '09_保留中文标点.cj': 'main() { let 数量： Int64 = three; println("数量：" + 数量) }\n',
    '10_数组下标越界.cj': 'main() { let a = [1,2,3]; println(a[3]) }\n',
    '11_正数还是非零.cj': 'main() {\n    let n = -2\n    if (n) {\n        println("进入分支")\n    } else {\n        println("跳过分支")\n    }\n}\n',
    '12_布尔值还是文字.cj': 'main() {\n    println(True)\n}\n',
    '13_填写缺少的参数.cj': 'func add(a: Int64, b: Int64): Int64 { a + b }\nmain() {\n    // 目标是算出 2 + 3\n    println(add(2))\n}\n',
    '06_已经能编译.cj': 'main() {\n    let count: Int64 = 3\n    println(count)\n}\n',
}

KIT_README = """cjdiag  {version}    仓颉单文件离线查错工具    Windows x64

第一次使用
1. 完整解压到本机。先双击「离线查错.cmd」，这是内置示例，不用配置环境。
2. 第一轮核对标点，第二轮核对 let 改为 var 和 three 改为 3。原行前是减号，建议行前是加号。
3. 看到“建议副本已重新编译通过”说明建议副本能编译。原文件还没有改动。

检查自己的程序
把你自己写的一个 .cj 文件拖到「离线查错.cmd」图标上。等窗口显示原始诊断和修改建议。
确认意图后，在自己的编辑器里修改，再拖入检查。对照题目检查程序实际输出。
窗口会显示涉及修改的源码行，请保护自己的隐私。工具不联网、不打开浏览器，不需要 API Key。

也可以先从「示例」文件夹拖入任一文件
01    两处建议一起复编
02    编译器先说括号问题，库结合另一条错误定位到冒号
03    中文输出语句漏写结束引号
04    第 3 行传参时出现报错，回到第 1 行核对形参类型
05    输入 1 试改成数字 3，输入 2 试改成单词 "three"，按回车确认。直接回车保留原文
06    已经能编译。工具没有执行代码，也没有判定计算结果
07    中文标点和计数器，两轮复查共 6 处
08    第一轮改括号，第二轮补冒号，第三轮核对参数类型
09    把数字转换为字符串后再拼接，保留要打印的中文冒号
10    数组越界，请选要取第几项。比如选第 2 项，程序会试用下标 1
11    n 的值是 -2。只在正数时进入和只在非零时进入，运行结果会不同
12    想打印布尔值 true，还是原样显示文字 True
13    目标是 2 + 3，核对 add 的两个参数后输入 3，查看 add(2, 3)。填参数时 0 代表整数零，留空才取消

在编号菜单中，选一项按回车即可复编。菜单中输入 0 或直接回车取消。大多数报错无需选择。
注意，菜单的编号从 1 开始，仓颉数组下标从 0 开始。

「离线查错.cmd」只收一份可信的 UTF-8 文件，最多 64 KiB，不运行生成的程序。
同一包的多份文件请用「一起编译.cmd」。跨包或需要工程依赖时请用原工程构建。
工具最多复编 3 轮、试改 8 处，遇到矛盾会停止。退出码 0 表示原文能编译，1 表示原文报错，2 表示检查工具或输入问题。

如果你是开发者
这里有六个已配好本地依赖的示范项目，请看 starter 目录。使用命令行查错不需要打开它。
仓颉库与命令行按 MIT 授权，见 starter/cjdiag/LICENSE。随附 SDK 1.0.5 的编译所需组件，
其许可与第三方说明在 app/sdk 下。SDK 组件保留原始文件。本包不含完整开发工具。
GitCode 主仓 https://gitcode.com/A72316/cjdiag
GitHub 镜像 https://github.com/Frank72316/cjdiag
构建版本 {commit}
"""

STARTER_README = r"""把 cjdiag 导入自己的仓颉工程

demo 是单次复编示例，review 展示逐轮复查，decisions 展示按用户选择复编，arguments 展示询问缺少的参数，cjdiag 是库源码。依赖使用相对路径，开发时也能离线构建。
请安装配置完整的仓颉 SDK 1.0.5。把 starter 整个目录复制到英文路径，例如 D:\cj\starter。
在 demo 下执行 cjpm build --skip-script，Windows 运行 .\target\release\bin\main.exe。
例子会显示 three → 3 和 compile_passed。目的是演示复编，不会运行被检查的代码。

进入 review 目录，按同样方式构建和运行。看到 verified 2/3 和 stale=true，代表两轮通过且过期原文被拒绝。
多轮接口使用 reviewSource(code)。只有 report.verifiedCopy(当前全文) 返回候选时才可交给用户核对。

进入 decisions 目录，按同样方式构建和运行。例子要求输出单词，所以用 print_text。
会看到输出数字和输出文字两种选择、println("three") 和 stale=true。
实际接入请列出 report.choices，让用户决定，再用 report.choose(当前全文, 选项名)。
详见 cjdiag/docs/choices.md。不要默认选择第一项。

进入 arguments 目录，按同样方式构建和运行。程序会展示如何询问缺少的参数、填入 3 和复编 add(2, 3)。
接入时展示 report.argument 的问题，确认顺序后调用 report.supply(当前全文, 用户输入)。不代填。详见 cjdiag/docs/arguments.md。

进入 together 目录，按同样方式构建和运行。checkTogether([entry, math]) 接收两份正文。
核对第一份文件第 2 行的报错和第二份文件第 1 行的声明。修订后再次编译，显示 compile_passed。
batch 是在此基础上接受文件路径、处理多份输入和输出 JSON 的命令行工具。

自己的项目放在 demo 旁边即可。找到项目 cjpm.toml 里已有的 [dependencies]，添加一行
cjdiag = {{ path = "../cjdiag" }}

如果不想复制库，首次联网时可改用 GitCode 的标签。上面和下面两行只选一行。
cjdiag = {{ git = "https://gitcode.com/A72316/cjdiag.git", tag = "v{version}" }}

在项目源码的 package 行下引入 import cjdiag.compiler.*，参考 demo/src/main.cj。
checkSource(code) 检查原文，checkSource(code, verify: true) 额外复编一份可确认的修改副本。
已经有编译器 JSON 时，import cjdiag.* 后用 diagnose 只读解析。

单文件检查 https://gitcode.com/A72316/cjdiag/blob/v{version}/docs/compiler.md
编辑器接入 https://gitcode.com/A72316/cjdiag/blob/v{version}/docs/editor.md
提交 {commit}
"""


def stage_kit(folder, library, sdk):
    """Package a verified library and compiler subset without the workbench or its server."""
    release = (ROOT / 'scripts/cjdiag-release.mjs').read_text(encoding='utf-8')
    version = re.search(r"version:'([0-9]+\.[0-9]+\.[0-9]+)'", release).group(1)
    commit = re.search(r"commit:'([a-f0-9]{40})'", release).group(1)
    checked = subprocess.check_output(['git', 'rev-parse', 'v' + version + '^{commit}'], cwd=library).decode().strip()
    require(checked == commit, 'Library tag differs from the pinned commit')
    receipt = {'version': version, 'commit': commit}

    def copy(source, dest):
        require(source.is_file() and not source.is_symlink(), 'Invalid SDK input')
        target = folder / dest
        target.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(source, target)

    stage_sdk(copy, sdk)
    attach_cli(folder, library, sdk, receipt)
    demo = folder / '示例'
    demo.mkdir()
    for name, text in KIT_EXAMPLES.items():
        (demo / name).write_text(text, encoding='utf-8', newline='\n')
    (folder / '00_先读我.txt').write_text(KIT_README.format(**receipt) + '\n' + BATCH_GUIDE, encoding='utf-8-sig', newline='\r\n')
    (folder / 'starter/接入说明.txt').write_text(STARTER_README.format(**receipt) + '\n在 batch 下运行 cjpm build --skip-script。按 batch/README.md 查看多份独立练习的结果。共用一个 main 时请用 --together，参见 cjdiag/docs/together.md。\n', encoding='utf-8-sig', newline='\r\n')


def attach_batch(folder, stage, sdk, env, git, receipt, only):
    """Build the optional consumer with precisely the library previously verified."""
    import json
    manifest = (ROOT / 'scripts/cjdiag-release.mjs').read_text(encoding='utf-8')
    pinned = re.search(r"batchRelease = Object\.freeze\(\{tag:'(batch-v[0-9.]+)',commit:'([a-f0-9]{40})'", manifest)
    require(pinned, 'Missing pinned batch consumer')
    tag, ref = pinned.groups()
    require(git('rev-parse', 'refs/tags/' + tag + '^{commit}').decode().strip() == ref,
            'Batch tag differs from the pinned example')
    for path in ('src', 'cjpm.toml', 'LICENSE'):
        require(git('rev-parse', ref + ':' + path) == git('rev-parse', receipt['commit'] + ':' + path),
                'Batch consumer uses another library')
    work = stage / 'examples/batch'
    files = ['cjpm.toml', 'src/main.cj', 'src/next_step.cj', 'src/together.cj', 'cjdiag-batch.exe.manifest', 'README.md',
             'samples/ok.cj', 'samples/count.cj', 'samples/add.cj', 'samples/entry.cj', 'samples/math.cj']
    for name in files:
        data = git('cat-file', 'blob', ref + ':examples/batch/' + name)
        dest = work / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        if only:
            kit = folder / 'starter/batch' / name
            kit.parent.mkdir(parents=True, exist_ok=True)
            if name == 'cjpm.toml':
                require(data.count(b'path = "../.."') == 1, 'Batch dependency layout changed')
                data = data.replace(b'path = "../.."', b'path = "../cjdiag"')
            kit.write_bytes(data)
    subprocess.run([sdk / 'tools/bin/cjpm.exe', 'build', '--skip-script'], cwd=work, check=True, timeout=180, env=env)
    target = folder / 'app/cli'
    exe = target / 'cjdiag-batch.exe'
    shutil.copyfile(work / 'target/release/bin/main.exe', exe)
    shutil.copyfile(work / 'cjdiag-batch.exe.manifest', target / 'cjdiag-batch.exe.manifest')
    # Only compile the fixed, reviewed samples. None of their outputs are run.
    demo = subprocess.run([exe, '--json', '--demo'], timeout=100, cwd=target, env=env,
                          stdin=subprocess.DEVNULL, capture_output=True, check=False)
    require(demo.returncode == 1 and not demo.stderr, 'Batch consumer check failed')
    info = json.loads(demo.stdout)
    require(info['libraryVersion'] == receipt['version'] and info['executed'] is False and
            [i['firstErrorLine'] for i in info['items']] == [0, 2, 3] and
            [info['passed'], info['failed'], info['unchecked']] == [1, 2, 0], 'Batch sample results differ')
    summary = subprocess.run([exe, '--demo'], timeout=100, cwd=target, env=env, stdin=subprocess.DEVNULL,
                             capture_output=True, check=False, encoding='utf-8')
    require(summary.returncode == 1 and not summary.stderr and 'three → 3' in summary.stdout and
            '第 2 个参数 b（Int64）' in summary.stdout, 'Missing batch hints')
    meta = dict(library=receipt['commit'], libraryVersion=receipt['version'], example=ref, tag=tag, sha256=digest(exe))
    (target / 'batch-build.json').write_text(json.dumps(meta, indent=2) + '\n', encoding='utf-8')
    (target / 'batch.txt').write_text(
        '仓颉批量检查    1 至 8 份可信的独立程序    仅编译副本，不执行程序。\n'
        '不传文件时显示三份内置示例。提示可能包含代码片段。单独拖到「离线查错.cmd」可预览并复编。\n\n',
        encoding='utf-8', newline='\r\n')
    (target / 'batch-count.txt').write_text('每次请拖入 1 至 8 份独立练习。没有检查任何文件。\n', encoding='utf-8', newline='\r\n')
    (folder / BATCH_NAME).write_text(batch_launcher(), encoding='ascii', newline='\r\n')
    (target / 'together.txt').write_text(
        '仓颉一起编译    2 至 8 份文件，共用一个 main。只编译副本，不执行程序。\n'
        '不传文件时展示一对相关文件。多个入口的独立练习请用「批量检查.cmd」。\n\n',
        encoding='utf-8', newline='\r\n')
    (target / 'together-count.txt').write_text('每次请拖入 2 至 8 份同一程序的文件。没有检查任何文件。\n',
                                               encoding='utf-8', newline='\r\n')
    (folder / PROGRAM_NAME).write_text(batch_launcher(True), encoding='ascii', newline='\r\n')
    sample = folder / '共同编译示例'
    sample.mkdir()
    for name in ('entry.cj', 'math.cj'):
        shutil.copyfile(work / 'samples' / name, sample / name)


def attach_cli(folder, library, sdk, receipt=None):
    """Only build tracked sources from the same verified commit as the installed bridge."""
    import json
    only = receipt is not None
    if not only:
        receipt = json.loads((folder / 'app/target/debug/cjdiag-bridge.json').read_bytes())
    ref = receipt['commit']
    require(re.fullmatch('[0-9a-f]{40}', ref), 'Invalid release commit')
    target = folder / 'app/cli'
    target.mkdir()

    def git(*args):
        return subprocess.check_output(['git', *args], cwd=library, timeout=30)

    def blob(name):
        return git('cat-file', 'blob', ref + ':' + name)

    with TemporaryDirectory(prefix='doctor-cli-') as tmp:
        stage = Path(tmp)
        sources = git('ls-tree', '-r', '--name-only', ref, '--', 'src', 'examples/cli/src').decode().splitlines()
        selected = [p for p in sources if re.fullmatch(r'(?:examples/cli/src|src(?:/compiler)?)/[a-zA-Z0-9_]+\.cj', p)
                    and not p.endswith('_test.cj')]
        require('src/compiler/check.cj' in selected, 'Missing single-file compiler adapter')
        for name in selected + ['cjpm.toml', 'examples/cli/cjpm.toml']:
            dest = stage / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(blob(name))
        if only:
            project = folder / 'starter'
            for name in selected + ['cjpm.toml', 'LICENSE', 'examples/cli/cjpm.toml', 'examples/cli/cjdiag.exe.manifest']:
                file = project / 'cjdiag' / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(blob(name))
            for example, name in [('singlefile', 'demo'), ('review', 'review'), ('decisions', 'decisions'), ('arguments', 'arguments')]:
                relative = 'examples/' + example
                (project / name / 'src').mkdir(parents=True)
                (project / name / 'src/main.cj').write_bytes(blob(relative + '/src/main.cj'))
                sample = blob(relative + '/cjpm.toml').decode().replace('path = "../.."','path = "../cjdiag"')
                require('path = "../cjdiag"' in sample, 'Example layout changed')
                (project / name / 'cjpm.toml').write_text(sample, encoding='utf-8', newline='\n')
            # Keep the same tiny two-file consumer as the workbench download.
            # Both inputs are from the pinned Git object, not a working tree.
            guide = blob('docs/together.md').decode('utf-8')
            snippet = guide.split('```cangjie\n', 1)[1].split('```', 1)[0].strip()
            require('checkTogether([entry, math])' in snippet, 'Missing shared program tutorial')
            shared = project / 'together'
            (shared / 'src').mkdir(parents=True)
            (shared / 'src/main.cj').write_text('package together\n\n' + snippet + '\n', encoding='utf-8', newline='\n')
            toml = (project / 'arguments/cjpm.toml').read_text(encoding='utf-8')
            require('name = "arguments"' in toml, 'Missing template package')
            (shared / 'cjpm.toml').write_text(toml.replace('name = "arguments"', 'name = "together"'), encoding='utf-8', newline='\n')
            for doc in ['docs/review.md', 'docs/choices.md', 'docs/arguments.md', 'docs/together.md', 'docs/compiler.md', 'docs/clues.md', 'adapters/README.md', 'adapters/editor.mjs', 'adapters/argument.mjs']:
                path = project / 'cjdiag' / doc
                path.parent.mkdir(exist_ok=True)
                path.write_bytes(blob(doc))
        cwd = stage / 'examples/cli'
        env = {k: v for k, v in os.environ.items() if k.upper() in {
            'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'PATH', 'PATHEXT', 'COMSPEC', 'USERPROFILE', 'CANGJIE_PATH'}}
        env['CANGJIE_HOME'] = str(sdk)
        subprocess.run([sdk / 'tools/bin/cjpm.exe', 'build', '--skip-script'], cwd=cwd, check=True, timeout=180, env=env)
        (target / 'cjdiag.exe.manifest').write_bytes(blob('examples/cli/cjdiag.exe.manifest'))
        exe = target / 'cjdiag.exe'
        shutil.copyfile(cwd / 'target/release/bin/main.exe', exe)
        version = subprocess.check_output([exe, '--version'], timeout=15, cwd=target, env=env).decode().strip()
        require(version == receipt['version'], 'Wrong CLI release')
        metadata = dict(version=version, commit=ref, sha256=digest(exe))
        (target / 'build.json').write_text(json.dumps(metadata, indent=2) + '\n', encoding='utf-8')
        attach_batch(folder, stage, sdk, env, git, receipt, only)
    for key, message in CLI_TEXT.items():
        (target / (key + '.txt')).write_text(message + '\n', encoding='utf-8', newline='\r\n')
    (folder / CLI_NAME).write_text(CLI_LAUNCHER, encoding='ascii', newline='\r\n')


def stage(folder, node, sdk, license_file, library=None):
    def copy(source, dest):
        target = folder / dest
        require(source.is_file() and not source.is_symlink(), f'Invalid input: {source.name}')
        target.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(source, target)

    def write(dest, text, encoding='utf-8'):
        target = folder / dest
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_text(text, encoding=encoding, newline='\r\n')

    tracked = subprocess.check_output(['git', 'ls-files', '-z', '--', 'web'], cwd=ROOT).decode()
    for name in filter(bool, tracked.split('\0')):
        require(name.startswith('web/') and (ROOT / name).resolve().is_relative_to(ROOT / 'web'), name)
        copy(ROOT / name, 'app/' + name)
    included = set()

    def module(source):
        if source in included:
            return
        included.add(source)
        rel = source.relative_to(ROOT).as_posix()
        require(rel.startswith(('scripts/', 'web/')) and source.suffix == '.mjs', rel)
        copy(source, 'app/' + rel)
        for spec in re.findall(r"""from\s*['"](\.[^'"]+\.mjs)['"]""", source.read_text(encoding='utf-8')):
            module((source.parent / spec).resolve())

    # Signature matching is a dynamic import. The separate research viewer
    # and its datasets are deliberately not traversed.
    for script in ('preview.mjs', 'signature-hints.mjs'):
        module(ROOT / 'scripts' / script)
    for name in ('type_mismatch', 'undefined_name', 'argument_count', 'hello', 'api_slice', 'call_example', 'scope_example'):
        fixture = f'tests/fixtures/{name}.json'
        copy(ROOT / fixture, 'app/' + fixture)
        if name not in ('scope_example', 'call_example'):
            copy(ROOT / f'examples/{name}.cj', f'app/examples/{name}.cj')
    # Package only the checked executable, receipt and MIT license, never the build tree.
    subprocess.run([node, '--input-type=module', '-e',
        "import {installedBridge,readStarter,readBatchProject} from './scripts/cjdiag-release.mjs';await installedBridge(process.cwd());await readStarter();await readBatchProject();"],
        cwd=ROOT, check=True)
    for rel in ['target/debug/cjdiag-batch-0.3.0.zip', 'target/debug/cjdiag-starter-0.14.0.zip', 'target/debug/cjdiag-bridge.exe', 'target/debug/cjdiag-bridge.json', 'target/debug/cjdiag-LICENSE.txt',
                'target/debug/doctor.exe', 'data/cases/catalog.json', 'data/docs/manifest.json',
                'data/docs/cangjie-1.0.5.json', 'data/docs/COPYRIGHT.txt', 'data/docs/LICENSE-CC-BY-4.0.txt']:
        copy(ROOT / rel, 'app/' + rel)
    for name in ['UPSTREAM-COPYRIGHT.txt', 'UPSTREAM-LICENSE.txt']:
        copy(ROOT / 'docs/experiments/2026-11-26-api-evidence' / name, 'app/data/docs/API-' + name)
    merged = subprocess.check_output([node, '--input-type=module', '-e',
        "import {signatureSnapshot} from './scripts/signature-snapshot.mjs';process.stdout.write((await signatureSnapshot()).text);"], cwd=ROOT)
    require(hashlib.sha256(merged).hexdigest() == API_DIGEST, 'Wrong SDK documentation')
    (folder / 'app/data/docs/api-signatures-1.0.5.json').write_bytes(merged)
    require(subprocess.check_output([node, '--version']).strip() == b'v22.20.0', 'Expected Node.js 22.20.0')
    require(digest(license_file) == NODE_LICENSE, 'Node.js license does not match v22.20.0')
    copy(node, 'app/runtime/node.exe')
    copy(license_file, 'app/runtime/Node-LICENSE.txt')
    stage_sdk(copy, sdk)
    write(DEMO, launcher('--offline-demo', '离线演示'))
    write(TRIAL, launcher('--student-trial', '学生试用'))
    if library:
        attach_cli(folder, library, sdk)
    guide = GUIDE.replace('“启动工作台.cmd”', CLI_GUIDE + BATCH_GUIDE + '“启动工作台.cmd”', 1) if library else GUIDE
    write('00_先读我.txt', guide, 'utf-8-sig')


def archive(folder, output):
    files = sorted(f for f in folder.rglob('*') if f.is_file())
    manifest = []
    for file in files:
        rel = file.relative_to(folder)
        require(not any(part.lower() in EXCLUDED or part.lower().startswith('.env') for part in rel.parts), rel)
        require(not file.is_symlink() and file.suffix.lower() not in ('.key', '.pem', '.log'), rel)
        if file.suffix.lower() in TEXT:
            text = file.read_text(encoding='utf-8-sig')
            require(not PRIVATE.search(text) and str(ROOT) not in text, f'Check private details in {rel}')
        manifest.append(f'{digest(file)}  {rel.as_posix()}')
    index = folder / 'SHA256SUMS.txt'
    index.write_text('\n'.join(manifest)+'\n', encoding='utf-8', newline='\n')
    temp = folder.parent / 'offline.zip'
    with ZipFile(temp, 'x', ZIP_DEFLATED, compresslevel=6) as bundle:
        for file in files+[index]:
            bundle.write(file, file.relative_to(folder.parent).as_posix())
    with ZipFile(temp) as bundle:
        require(bundle.testzip() is None and len(bundle.namelist()) == len(files)+1, 'ZIP check failed')
    require(not output.exists(), 'Output already exists')
    temp.rename(output)
    print(f'Verified {len(files)+1} files, ZIP {output.stat().st_size} bytes, SHA-256 {digest(output)}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sdk', type=Path, default=os.environ.get('CANGJIE_HOME'), required=not os.environ.get('CANGJIE_HOME'))
    parser.add_argument('--node', type=Path, default=shutil.which('node'))
    parser.add_argument('--node-license', type=Path)
    parser.add_argument('--cli-only', action='store_true', help='Standalone cjdiag toolkit with a local CJPM example')
    parser.add_argument('--library', type=Path, help='Local cjdiag Git repository, for the optional standalone CLI')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    require(os.name == 'nt' and output.suffix.lower()=='.zip' and not output.exists(), 'Choose a new Windows ZIP path')
    output.parent.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(prefix='doctor-portable-', dir=output.parent) as base:
        folder = Path(base) / ('CjdiagKit' if args.cli_only else 'DoctorTrial')
        if args.cli_only:
            require(args.library is not None, 'A pinned cjdiag repository is required')
            stage_kit(folder, args.library.resolve(), args.sdk.resolve())
        else:
            require(args.node and args.node_license, 'Doctor needs Node.js and its license')
            stage(folder, args.node.resolve(), args.sdk.resolve(), args.node_license.resolve(), args.library)
        archive(folder, output)


if __name__ == '__main__':
    main()
