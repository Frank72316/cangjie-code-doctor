# Doctor 如何调用 cjdiag

[cjdiag 主仓库](https://gitcode.com/A72316/cjdiag)提供可复用的仓颉静态库。Doctor 保留工作台、实验记录和评测功能。接入点是一个可单独运行的仓颉项目 [doctor_bridge](../scripts/cjdiag-bridge/src/main.cj)，通过 CJPM 路径依赖导入库。原有工作台和已经用于研究的 JS 排序实现仍可独立复现。

## 在工作台看效果

在 Doctor 仓库根目录构建一次。任选一种来源，不需要把第三方库复制进 Doctor。

| 手头的项目 | 命令 |
| --- | --- |
| 两个仓库同级，已有 SDK 1.0.5 和 Node.js 22 | `node scripts/build-cjdiag.mjs` |
| 库在其他目录 | `node scripts/build-cjdiag.mjs /path/to/cjdiag` |
| 只有 Doctor，允许从 GitCode 获取一次 | `node scripts/build-cjdiag.mjs --from-gitcode` |

[版本清单](../scripts/cjdiag-release.mjs)固定 v0.10.0 的提交、源码和许可证摘要。联网方式同时验证标签指向的提交。临时目录只复制生产源码和清单，执行 `cjpm build --skip-script`，直接检查产物退出状态。工作台启动时检查安装回执和可执行文件，缺失或不符时仍可阅读原始诊断。校验用于发现版本错配，使用者仍需选择可信的 SDK、源码和本机文件。构建的桥接程序和回执不进入 Git。

Windows 执行 `./scripts/preview.ps1`，进入「编译诊断」。启动脚本只会尝试本地相邻的固定版，不会自行下载。若使用已打包的 Windows 离线版，解压后选「启动工作台.cmd」。另一个「启动学生试用.cmd」入口保持旧试用条件。

1. 选「数组切片」，重新编译，按诊断卡上的位置按钮。应用会选中 `(1..3)`。本地解释应显示需要两个参数，实际只传入一个。展开「编译器原文」可核对英文原文和库版本。
2. 看同版本的参数说明。把 `1..3` 改成 `1, 3` 再运行，实际会多输出一行 66。再改成 `1, 2`，输出才是题目要求的 81 和 94。只对自己信任的代码启用本机运行。
3. 换到「类型不匹配」，点位置按钮会选中 `"three"`。只删引号后重新验证，新的诊断指向未声明的名字 `three`。核对 `let count: Int64 = three` 与 `let count: Int64 = 3` 的差异，点「应用到副本」。运行前可以撤销。再点「运行并验证」，整数声明与输出均能核对。

## 检查自己的仓颉文件

在 Windows 正式工作台或离线演示中，进入「编译诊断」，点「检查我的代码」。可以直接粘贴下方程序，或选择自己的 UTF-8 单文件，最多 64 KiB、200 行。文件名只用于展示，编译时使用临时副本 `input.cj`。网页编辑框会把换行统一为 LF。此入口需要已就绪的本机 1.0.5 编译器，仅处理自己信任的代码，不适用于不可信提交、模型候选、跨文件项目或正式实验。

```cangjie
main() {
    let scores = [81, 94]
    println(scores.szie)
}
```

1. 核对程序，点「只编译这份副本」。选择文件时不会发起编译。首次检查完成就删除临时目录，不执行编译产物。
2. 编译器在第 3 行报告成员不存在。工作台用 cjdiag 核对数组对象和近似成员名，再给出 `scores.size` 的修改预览。
3. 选择「应用到副本」并核对源码。点「运行并验证」会保存这份修改，编译通过后在本机运行，输出应为 2。未设置期望输出时只显示实际输出。
4. 如需保留修改，在「源码操作」中下载当前副本。要回看运行过程，可在「记录与报告」中打开本机记录。程序、输出和文件名可能含私人信息，分享前请检查。

选文件、粘贴和取消都不会改写原件。网页调用 `/api/local-sources`，只接受使用者确认的名称、正文和摘要，不能指定命令、编译参数或本机路径。原来按编号编译审核样例的入口不变。初次编译成功仅表示产生了编译产物，没有运行或验证题意。运行仍然只面向明确确认的修改副本。学生试用入口保留原试用条件。

### 如何理解修改建议

`cjdiag` 在本地计算原因、同文件线索、建议前后的文本及替换范围。工作台单独验证响应版本、源码摘要、验证编号、诊断位置、UTF-16 范围和原片段。按「应用到副本」只改变当前编辑框。保存、编译和运行仍需用户明确发起。在编辑框继续输入、切换样例或开始验证会撤下撤销按钮。

同一文件内有多处可能的声明时，点「第几行」可直接跳回去核对。例如「余票」在第 3、7 行各有一个声明，用户需根据题意选择需要哪个值。按下面的例子还能检查报错位置与修改位置分开的情况。将类型练习的声明改成 `let count: Int64 = 1`，再在下一行写 `count += 2`。点击「运行并验证」后，报错位于第 3 行，建议改的是第 2 行声明。核对用途后点「应用到副本」，这时不会自动执行程序。原位置、声明线索和被改文本有一处不符时，界面不提供这项跨行修改。

如果报错发生在调用处，建议卡下方还会显示参数类型和可点击的声明行。例如把下面的程序粘贴到「检查我的代码」。报错位于第 2 行的 `three`，点「第 1 行」会选择 `n` 的类型 `Int64`。如果原意是数字三，再点「应用到副本」，核对 `square(3)`。没有明确类型的 `println(three)` 则分别说明数字、文字和变量三种写法。对直接返回、同块重新赋值也可查阅声明。新增 `int64` 与 `Println` 等常用类型和输出函数的拼写建议。

```cangjie
func square(n: Int64): Int64 { n * n }
main() { println(square(three)) }
```

Doctor 的解释桥只构建 cjdiag 顶层纯解析包，使用 Doctor 负责的采集记录。独立 CLI 从同一版本的 Git 对象构建，另包含 [cjdiag.compiler](https://gitcode.com/A72316/cjdiag/blob/v0.10.0/docs/compiler.md)。它接受可信的单文件正文并可复编一份建议副本。需要嵌入其他项目时，两个入口可分开使用。

新增两类插入。缺少括号时先核对对应的左括号，竖线标示建议补入的位置。集合类型未导入时先核对错误指向的名称，在 main 之前预览完整导入行，保留原有代码。另支持成员拼写、条件括号、命名参数和关键字转义。每条建议均可单独撤销。

Windows 离线包可把一个可信的单文件拖到「离线查错.cmd」。工具使用 [修改计划](https://gitcode.com/A72316/cjdiag/blob/v0.10.0/docs/plan.md)尝试合并最多 8 处建议。两个不同的插入落在同一点时停止。编译通过也需要另行检查程序输出。

类型、拼写、赋值、数组、条件等规则与 188 个开发回归程序见[库的说明](https://gitcode.com/A72316/cjdiag/blob/v0.10.0/docs/clues.md)。只想使用 SDK 检查一份可信的 `.cj` 文件时，可以单独使用库的[命令行示例](https://gitcode.com/A72316/cjdiag/blob/v0.10.0/examples/cli/README.md)。它只编译临时副本，不运行程序。

### 哪些内容来自库

工作台用 `/api/cjdiag` 调用固定的本地程序，读取库的 `Analysis.toJson()`。它为确认过的编译报错给出中文原因、动作和 UTF-16 范围。原始诊断依据记录和源码摘要核对，修改后只接收本机的验证编号，回读对应副本。源码或任务变化后取消旧请求，失败时保留原文。程序仅从标准输入读取源码与 cjc 输出，不执行输入的代码。请求不会调用模型，也不会向 GitCode 上传内容。

工作台原有的官方参数释义、原文链接和检索报告仍来自固定版文档与原检索流程。初始示例的中文解释与精确选区来自独立库。二次编译报错可直接显示库返回的简短声明。用户主动点击验证才会运行受信任副本。编译成功与运行输出符合题意分开报告。

### 检查接入

```sh
node scripts/build-cjdiag.mjs
node --test tests/cjdiag.test.mjs tests/cjdiag-edits.test.mjs
```

如需启用实际二进制检查，先设置环境变量 `DOCTOR_TEST_CJDIAG=1`。Windows 另可在已安装 Playwright 的测试环境执行 `node scripts/test-check-replay.mjs --offline-demo`。此命令用独立临时工作区验证数组练习和类型练习，包括复查修改后的新报错。不会更改学生试用数据。Linux 推送检查单独构建同一固定提交并运行二进制检查。

## 在本地复核

准备好仓颉 SDK 1.0.5、Node.js 22 和两个项目的源码。两个仓库放在同一目录下时，从 Doctor 根目录执行下面的命令。

```sh
node scripts/check-cjdiag.mjs
```

若目录不同，用 `node scripts/check-cjdiag.mjs --cjdiag /path/to/cjdiag` 指定本地库。仅使用自己验证过的源码目录。命令在临时目录构建仓颉消费者，读取本地数据，完成后移除临时目录。不会调用模型、启动服务器或编译运行题目中的程序。

## 检查内容

| 检查 | 数据 | 失败条件 |
| --- | --- | --- |
| 诊断解析 | 7 份工作台开发记录 | 状态、主诊断字段或 UTF-16 范围与记录不符 |
| 签名匹配 | 339 条目录项、48 道题 | 任一题前三条文档 ID 或顺序与对应模式不符 |
| 对象类型约束 | 每题分别关闭与开启 | 目标排名与原记录不符，或合计命中数变化 |

比较时仓颉程序只接收原始诊断、源码、API 目录和普通检索的前三个 ID。目标、参照排序和模型输出不传给排序器。读取结果后，调用方按题核对三条 ID 的完整顺序。第一次对照中，普通检索、仅按签名匹配、再加入对象类型约束的前三命中数依次为 21、41、47，分母均为 48。关闭对象类型约束的 41 题是检索对照，未为该配置单独生成修复候选。

这项检查验证新库能重现已有检索行为。它没有重新计算模型修复成功率，也不包含新的学生试用结果。参见[共同开发记录](cjdiag-progress.md)。

## 查看逐条结果

```sh
node scripts/check-cjdiag.mjs --explain
```

该命令调用仓颉库的 `OfflineAnalyzer`，将内置基础目录用于 7 份样例记录，并核对 SARIF 与编辑器的列号。示例 `api_slice` 应选中 `(1..3)`，给出 `Array.slice` 的起点与长度签名。`undefined_name` 的编译器范围只覆盖 `t`，库还会从对应源码核实完整名称 `total`。原有研究复核仍传入 339 条目录项，不用内置目录代替。工作台当前使用的 JS 检索过程未改动。

## 给没有 SDK 的同学试用

### 独立版

拿到含 `CjdiagKit` 的 Windows x64 压缩包后，完整解压，直接双击「离线查错.cmd」。先对照带 `-` 的原行和带 `+` 的建议行。工具只编译临时副本，使用者自己决定是否保存。把「示例」中的 01 至 06 分别拖到该入口，可检查多处修改、形参冒号、字符串、参数类型、需要先判断原意和原文已通过这六种情况。也可以拖入自己信任的一份 UTF-8 源码，最多 64 KiB。不要提交陌生程序。命令行不需要配置仓颉环境，包里没有 Doctor、Node.js、模型服务或浏览器启动脚本。

希望接入自己的项目时，另需完整的仓颉 SDK 1.0.5。复制整个 `starter` 到英文路径，在 `starter/demo` 下运行 `cjpm build --skip-script` 和 `.\target\release\bin\main.exe`。项目通过 `../cjdiag` 使用随包的库，第一次构建也可离线。查阅 `starter/接入说明.txt` 了解 GitCode 依赖。随包仓颉编译组件的许可与第三方说明放在 `app/sdk`，库的 MIT 许可放在 `starter/cjdiag`。

维护者在 Doctor 根目录执行下面的命令。需要 Python 3.10、Git 和已配置的仓颉 SDK 1.0.5，旁边的 cjdiag 仓库须包含版本清单指定的标签。请选用未占用的输出文件和新解压目录。

```powershell
py -3.10 scripts/package-offline-windows.py --cli-only --library ../cjdiag --output ../cjdiag-kit.zip
py -3.10 -m zipfile -e ../cjdiag-kit.zip ../check-kit
node scripts/test-check-replay.mjs --cli-only --package ../check-kit/CjdiagKit
```

最后一条是可选的开发验收，另需 Node.js 22，无需 Playwright。它核对文件清单，以仅含系统目录的 PATH 启动命令，逐个验证示例和原文未改，再用开发环境构建并运行刚打包的接入示例。只对自己构建且可信的包执行该命令。

### 工作台版

Windows x64 离线包可同时提供独立命令和工作台。将整个 ZIP 解压后双击「离线查错.cmd」可看内置示例。把自己写的一份可信 `.cj` 文件拖到这个入口，即可查看原件反馈与建议副本的二次编译结果，原文件不变，程序不会执行。要查看源码差异、撤销与运行输出，用「启动工作台.cmd」。之前的「启动学生试用.cmd」仍用于原试用条件，两种入口的记录不混合。

维护者可在已按本页构建工作台和库的前提下，给 `scripts/package-offline-windows.py` 增加 `--library ../cjdiag`。该选项从本地 Git 对象中读取与桥接程序相同版本的 CLI 源码，使用本机 SDK 编译。只打包受检查的产物、Windows 清单和版本回执，不复制开发者的环境变量文件。未指定该选项时保留原有两个页面入口。打包后用 `node scripts/test-check-replay.mjs --offline-demo --package <解压后的DoctorTrial>` 和不带 `--offline-demo` 的同一指令检查两种条件。测试新版时设置 `DOCTOR_TEST_CJDIAG=1`。这些检查需要可信的 Windows 本机与 Playwright，均使用测试自己的临时工作区。

## 用开题后的 30 个课程程序复查

运行 `node scripts/audit-cjdiag-course.mjs --check`，需已装好上面的桥、配置可信的仓颉 1.0.5 SDK。命令固定校验既有 [30 例目录](../data/cases/catalog.json) 和每份初始源码的摘要，重新编译，用工作台实际接口解释。只尝试第一条错误，先通过界面对编辑范围的校验，再将其应用到新副本并重新编译。全程不运行题目、不给库传任务答案或测试结果，不调用模型。去掉 `--check` 可查看逐题 JSON。

| 固定起点 | 原始编译报错 | 首条有中文规则 | 给出可预览改法 | 副本复编通过 |
| --- | ---: | ---: | ---: | ---: |
| [cjdiag 0.9.0](cjdiag/course-0.9.0.json) | 19 | 17 | 6 | 6 |
| [cjdiag 0.10.0](cjdiag/course-0.10.0.json) | 19 | 19 | 10 | 10 |

原有 6 份副本的摘要不变。新增 4 份分别补齐输出字符串的引号、形参声明的冒号、调用实参的逗号和显式数组中的数字文本。另 9 道仍需人来判断，例如 `add(2)` 缺少的第二个参数是什么，或 `if (n)` 想区分正数还是非零。库会给出具体检查位置或不同写法的含义。

另 11 个程序原本就能通过编译。其中有 5 个在既有公开测试上输出不符，这来自原目录的分类，本次没有执行。它们不计入 19 个错误，也不当作修复。首条规则命中仅表示有对应的说明。样例此前已经公开，开发期间见过。此处为工程回归，不能据此估计对陌生题目的效果，也不并入 48 题模型实验。

### 把库的全部回归输入交给工作台

仅测试已固定的代码库版本。先从可信的 cjdiag 源码目录运行 `python3 scripts/check-repairs.py --interop ../interop.json`，Windows 可换用 `py -3.10`。脚本不覆盖已有文件。然后在已构建解释桥的 Doctor 目录运行 `node scripts/check-cjdiag-previews.mjs ../interop.json`。两仓库应为相邻目录。

第一步用真实 cjc 生成输入，核对声明过的改动并重新编译预期副本。第二步不读取库给出的改法，用原始错误流与源码调用实际安装的桥，按网页使用的 UTF-16 坐标恢复修改。它检查 28 类共 92 个预期预览、96 个不应改写的反例，并拒绝被改到不存在的行号的建议。浏览器中另有点击、定位、撤销和运行固定练习的检查。这 188 个程序按功能选择，不能与 30 道课程题合并计算修复率。

## 复查编辑器坐标

仓颉依赖仍为 v0.10.0。另在库的 [09c0877](https://gitcode.com/A72316/cjdiag/tree/09c087701e949ea2d9f60e7f80ee8f42d7748e97/adapters) 提供浏览器接入示例和一组源码格式检查。首次复核时，外部 Python 脚本将带文件标记的首行行内偏移误作绝对位置。检查了 `quantity: Int64` 的真实插入位置，仓颉库与工作台原有行为符合预期。维护者在相邻库目录取上述补充版本，先构建 Doctor 诊断桥，再运行以下命令。

```sh
python3 ../cjdiag/scripts/check-layout.py --interop ../layout-inputs.json
node scripts/check-cjdiag-previews.mjs ../layout-inputs.json
```

Windows 可把 `python3` 换为 `py -3.10`，输出文件不能已存在。工作台只接收源码、原始错误流和退出码，由自己的桥调库。校验时忽略附件中的库建议，用已确定的预期副本核对网页修改。16 个基础程序各有 8 种写法，包含中文名称、CRLF、制表符、注释、表情和开头的文件标记。128 次检查中 96 次需精确修改，32 次需保留原文。实际共有 125 份不同文本，仅统计开发检查。

## 离线演示页

这份演示页固定复核 v0.9.0 与 v0.10.0。直接打开生成的 HTML，先看带整数声明的 `three`，再选「原意不明」对照 `println(three)`。在「30 例复核」里，选 11 号查看编译器的两条原始诊断与实际补上的冒号。点截图可放大或下载，切换步骤可用左右键。「接入与复现」可以导出记录。页面离线读取实测材料，不编译程序。只有主动点击外部复核链接才需要联网。

### 重建这份记录

在可信 Windows 开发环境用 PowerShell 7 操作。需要固定的两个仓库版本、完整仓颉 SDK 1.0.5、Git、Node.js 22、Python 3.10、Playwright 和 Chromium。使用同一批维护的开发例子。以下在 Doctor 根目录执行，要求已能正常演示数组练习与自带文件。可将 `DOCTOR_PLAYWRIGHT` 与 `DOCTOR_CHROME` 指向本机依赖。请选新的输出目录。遇到错误先停止，不用其他版本的结果补齐。

```powershell
node scripts/build-cjdiag.mjs
$dest = (New-Item -ItemType Directory -Path ../review-010).FullName
$env:DOCTOR_TEST_CJDIAG = '1'
$env:DOCTOR_SCREENSHOTS = $dest
node scripts/test-check-replay.mjs --offline-demo
node scripts/audit-cjdiag-course.mjs --details | Set-Content -Encoding utf8 "$dest/course.json"
py -3.10 ../cjdiag/scripts/check-repairs.py --report "$dest/regression.json"
node scripts/build-cjdiag-review.mjs --captures $dest --details "$dest/course.json" --report "$dest/regression.json" --output "$dest/review.html"
node scripts/test-cjdiag-review.mjs "$dest/review.html"
```

若测试已打包的工作台，第一条命令仍用于本地课程复核，录图的 `--offline-demo` 后另加 `--package <解压后的DoctorTrial>`。截图目录包含本次浏览器测试的输出。构建只嵌入固定的 12 张图，逐张核查摘要，检查两次切片的运行记录，逐题对照已存版本和本次记录，核对开发例子的顺序与内容。不扫描历史目录。清单用于发现材料混用，不能证明任意外部文件来源可信。测试 HTML 时只打开自己从可信材料生成的文件。

## 复核检索与修复的区别

正式工作台的「实验复核」在首页显示同批 48 题的三种文档排序。普通检索、仅签名、签名加对象类型分别命中 21、41、47 个目标条目。中间一行只重放排序，不能推断单独加类型约束后模型多修好几道。右侧四列是已有的模型结果。工作台使用 cjdiag 后没有改变已冻结的题目、提示或模型输出。

可用 `node scripts/test-research-browser.mjs` 检查已归档数据、图表、五种屏宽和由只读页面进入工作台的路径。需要本地 Playwright 和 Chromium，可以用 `DOCTOR_PLAYWRIGHT` 和 `DOCTOR_CHROME` 指定路径。直接打开实验复核时只读取实验，不加载个人工作历史。

## 复核四个仓库的提交

在两个正式 Git 工作目录中完成提交、推送与打标签后，在 Doctor 根目录执行 `node scripts/check-project-sync.mjs`。库目录不相邻时，可将库目录作为唯一参数传入。此命令需要网络，仅读取两个项目在 GitCode 主仓和 GitHub 镜像的公开引用。它逐项对照 main、默认分支、当前提交的库标签、工作台固定依赖的标签与两个项目共同进度文件的 Git 对象。即使 main 已追加示例或文档，也会核对固定库标签指向的提交，并检查其属于当前库的历史。任一不符会报错退出。输出中的 `committedAt` 是本地提交时间，`verifiedAt` 是本次复查时间。平台上传完成的精确时间未留存。
