# 诊断引导的仓颉 API 文档检索与程序修复

第 14 组    张宇宸（组长）、石澄錡、高远

基于仓颉 Doctor 的 48 题配对研究

## 摘要

面对同一处仓颉 API 调用错误，给模型补充同版本官方文档，能否让程序一次修好？本研究固定题目、报错、模型与评分输入，比较无文档、普通关键词检索和依据报错位置与接收类型选择文档三种条件。另将第三种提示原样再请求一次，检查结果波动。

48 道自建题中，签名检索一次修对 45 题，无文档修对 35 题，净差为 20.83 个百分点。双侧精确 McNemar 检验 p = 0.00635。普通检索修对 34 题，没有显示优于无文档的证据。能编译的候选都通过了 100 对输入，观察到的差异全部来自编译阶段。[^1]

*表 1　每组 48 道题的一次修复结果*

| 条件 | 编译失败 | 整题通过 | 通过率 | 输入 tokens |
| --- | ---: | ---: | ---: | ---: |
| A  无文档 | 13 | 35/48 | 72.92% | 21,404 |
| B  普通检索 | 14 | 34/48 | 70.83% | 59,201 |
| C  签名检索 | 3 | 45/48 | 93.75% | 59,030 |
| D  原样重复 C | 4 | 44/48 | 91.67% | 59,030 |

*整题通过要求先编译成功，再通过全部 100 对输入。D 单列，不与 C 择优。*

### 结果如何解释

把普通检索换成签名检索，预先标注的目标文档进入前三的题数从 21 增至 47。新增命中的 26 题里，11 题由未通过转为通过，另外 15 题两组都能修对。检索指标和修复指标回答的是两个问题。

只保留一行声明时仍有正向差异，但未达到显著性阈值。修复率结论限于本批自建题、仓颉 1.0.5 和本轮模型设置。[^2]

另用 138 个单处变体验证测试集，扩大输入后多检出 17 个。对 51 份外部类程序做检索检查，命中增量集中在少数接口。两项检查均单独计数。[^3]

**关键词**　仓颉，程序修复，文档检索，配对实验，测试验证

## 1　从开题问题到可检验的假设

学生遇到编译报错，常常能找到相关章节，却仍不知道某个参数要不要写名字，或一个方法返回的是元素、节点还是可选值。Doctor 把报错位置、声明、修改与运行记录串起来。学术问题聚焦其中一环，即文档选择会不会改变修复结果。

### 前期实验发现了什么

*表 2　题目和观察单位随研究问题变化，各轮分开报告*

| 研究阶段 | 观察单位 | 实际发现 |
| --- | --- | --- |
| 开题案例先导 | 16 道错误题 | 无文档与普通检索均过 16 题。另有 4 个正确案例回归通过。 |
| 双轮挑战 | 24 题各重复 3 次 | 最多两轮后，无文档 67/72，检索 69/72。净增的两次通过集中在同一道背包题。 |
| 签名定位 | 24 道定位题 | 普通检索前三命中 16 题，加入报错位置和接收类型后命中 22 题。 |
| 修复小样本 | 12 道修复题 | 无文档、普通和签名检索分别过 9、10、12 题。签名对无文档 p = 0.25。 |

*开题 30 例由 10 个开发例、16 道错误题和 4 个正确回归例构成。原计划最多两轮，先导只跑首轮。双轮挑战的第三组使用固定速查表，与本文 C 组不同。*[^4]

### 研究动机与假设

检索增强生成把外部材料带入生成过程。BM25 依据词项匹配给文档排序。在程序里，同一个方法名可能属于多种类型，单看词频容易混淆。本研究用编译诊断约束候选，再保留普通检索作为基线。[^5]

**零假设**　在出现胜负分歧的题上，两种方向等可能。

**研究假设**　签名检索比无文档更常一次修好程序。方向预期为正，事先指定双侧检验，显著性水平 0.05。另设两项修复率比较和两项文档命中比较。[^6]

## 2　题库、文档与四种模型输入

题库由 48 个单函数任务组成。每题输入两个 0 至 9 的整数 a、b，返回一个 Int64。纳入条件是原程序在空 main 下恰有一条编译错误，参考实现可编译。冻结前曾有一道 flatMap 草案被编译器接受，修正后才纳入。冻结后没有按命中率或生成成绩换题。[^7]

### 12 个类型块与 48 个不同目标

每块 4 题。类型覆盖 Array、String、Duration、Option、ArrayList、HashMap、HashSet、LinkedList、TreeMap、TreeSet、ArrayDeque，队列和栈合为最后一块。变量名、情景与操作序列新编，涉及的语言特性可能与早期题目重合。

从仓颉 1.0.5 对应的两份官方运行库文档快照去重，得到 339 个条目。编题方事先为每题标注一个参考解涉及的关键条目。检索器与模型均看不到这一标签。命中该条目是一种可重复的评价方式，仍可能存在其他有用的说明。[^8]

### 只改变模型能看到的文档

*表 3　每题的四次请求共享题意、错误源码和原始编译诊断*

| 条件 | 检索与输入 | 回答的问题 |
| --- | --- | --- |
| A  无文档 | 文档列表为空。 | 模型自己能修几题？ |
| B  普通检索 | 按 BM25 排名前三，k1 = 1.2，b = 0.75。 | 增加普通检索有用吗？ |
| C  签名检索 | 按报错位置识别调用对象，优先匹配类型、成员、参数和标签，空位由 B 补足。 | 有针对性的依据能否提高通过率？ |
| D  重复 C | 与 C 逐字相同，重新独立请求。 | 相同输入的结果会变吗？ |

签名是方法或属性的声明，给出名称、输入与返回值。比如数组调用 repeat 时，官方声明写作 repeat(n: Int64)。普通检索可能优先返回同一段代码中的 swap，签名检索会先看编译器指出的调用。无法定位则保留普通检索顺序。[^9]

B、C、D 各给三条，每条最多 600 个 Unicode 码点。三组没有按题严格配平 token 数。特别是 C 与 A 的差异还包含上下文长度变化。

## 3　先冻结和生成，再隔离评分

主实验请求 deepseek-flash，关闭思考，temperature = 0，top_p = 1，使用 JSON 输出，最多 2,048 个输出 tokens。每题每组独立会话，只生成一次。顺序依次为 ABDC、BCAD、CDBA、DACB，循环 12 次。各组在每个位置出现次数相同，题目未随机抽样。

*表 4　主实验的可核验时间线，北京时间 2026 年 12 月 12 日*

| 时刻 | 动作 | 核对依据 |
| --- | --- | --- |
| 23:26:57 | 提交题库、精确输入、方案与加密测试 | 871f484 |
| 23:28:51 | 平台创建参考解单独验收任务 | 48991651008 |
| 23:36–23:38 | 收到全部 192 份有效响应 | 原始请求与响应摘要 |
| 23:39:22 | 提交锁定候选，不再生成新答案 | 60d6db1 |
| 23:41:02 | 平台创建隔离评分任务 | 48992898493 |
| 23:56:08 | 评分器完成并写出逐题记录 | score.json |

*提交时间来自 Git，平台创建时间来自 Actions，调用与评分完成时间来自账本。三种时间各有含义。*[^10]

### 什么叫修好一题

先用独立的 Python 规则计算期望值，再用仓颉参考解逐一交叉核对 48 × 100 = 4,800 对输入。每题以预先固定的秘密排列分成 8、30、30、32 对。参考解、测试顺序与期望值加密保存，生成时不发给模型。

候选先补空 main 独立编译，避免测试驱动的导入语句意外修好错误。再在禁网、限资源的 Linux 容器里接入同一驱动。每批独立容器，批内共用进程。所有批次都正常退出且输出逐字节相同才记成功。每题每组只记一次，任何一批出错都算失败。

服务失败、格式错误或编译失败均保留在分母中。评分环境异常则停下核查，不重新抽取模型答案。公开材料可比对题号、批号和输出认证摘要，持有本地独立密钥才可核对密文里的原始期望值。[^11]

## 4　一次修复的通过率与配对差异

A 和 C 使用同一批题，判断依据是同题上谁胜谁负。34 题两组都过，2 题两组都失败，另外 12 题出现分歧。签名检索赢了其中 11 题，输了 1 题。由此得到净增 10 题。[^12]

*表 5　主比较的四种配对结果，单位为题*

| 无文档 A | 签名 C 通过 | 签名 C 未过 | 合计 |
| --- | ---: | ---: | ---: |
| A 通过 | 34 | 1 | 35 |
| A 未过 | 11 | 2 | 13 |
| 合计 | 45 | 3 | 48 |

### 效应量与双侧精确检验

一次修复率差为 (45 − 35) / 48 = 20.83 个百分点。按零假设，12 道分歧题中的每一题都有一半机会偏向任一组。若各题独立，观察到至少 11 胜或至多 1 胜的双侧概率为 2 × (1 + 12) / 4096 = 0.00635。依照事先指定的阈值，主比较拒绝零假设。[^13]

*表 6　四个次要比较统一使用 Holm 校正*

| 比较与指标 | 胜 / 负 | 差值（百分点） | 原始 p | 校正 p |
| --- | ---: | ---: | ---: | ---: |
| B 对 A 整题通过 | 1 / 2 | −2.08 | 1.00000 | 1.00000 |
| C 对 B 整题通过 | 11 / 0 | +22.92 | 0.00098 | 0.00195 |
| C 对 B 首位命中 | 30 / 0 | +62.50 | < 0.0001 | < 0.0001 |
| C 对 B 前三命中 | 26 / 0 | +54.17 | < 0.0001 | < 0.0001 |

*胜与负均以表中前一组为准。主比较只有一项，未加入次要比较的校正集合。*[^14]

### 差异发生在哪一步

192 份候选全部能解析，34 份编译失败。其余 158 份实际运行了 15,800 对输入，全部符合预期。8 对和 100 对在这批候选上给出了相同判定。因此，本轮证据支持减少 API 编译失败，无法据此断言模型更会修复可以编译的逻辑错误。

## 5　不同类型与重复请求下的稳定性

同类型的四道题可能相互关联。把每个类型块内的胜负一起翻转，保留块内相关性，对 12 个块的 4,096 种符号组合逐一计算。以绝对净胜数至少达到 10 为界，有 128 种组合达到或超过该值，双侧 p = 0.03125。[^15]

![图 1　按类型块排列的逐题胜负与敏感性分析。每块 4 题，格内数字为题号。](research-figures/类型分块.svg)

*图 1　按类型块排列的逐题胜负与敏感性分析。每块 4 题，格内数字为题号。*

签名检索在 8 个类型块净胜，3 个持平，1 个净负。逐块删去后，余下 44 题的差值仍为正。以类型块为单位有放回抽取 12 块，共重复 50,000 次，随机种子为 20261212。95% 百分位区间为 +6.25 至 +35.42 个百分点。这个区间描述本批类型构成的波动，仍依赖 12 个块的代表性。

净增最多的是队列与栈合并块，4 题中有 3 题从 A 未过转为 C 通过。删去该块后，差值仍有 7/44，即 15.91 个百分点。唯一净负的是 LinkedList，已有资料也可能让模型误解元素与节点的区别。

### 相同提示能否得到相同答案

C 和 D 的每对提示完全相同。48 对里有 37 对源码完全相同，47 对整题判定相同。D 通过 44 题，相比 A 净增 9 题，即 18.75 个百分点。唯一分歧是 route-seam，D 把原地反转操作的返回值当成了数组。温度为零仍会出现输出差异。[^16]

重复组用于检查一次采样造成的波动。两份回答都保留，没有择优。只重复了签名检索条件，不能由此估计其他条件的全部采样方差。

## 6　检索的改善怎样传到修复结果

对同一个调用名，API 所属类型不同，参数与返回值可能完全不同。签名检索先将编译器的字节列定位到具体调用，再根据局部声明推断接收对象类型，匹配成员种类和参数特征。多个重载按匹配程度排列，剩余位置补回原检索结果。

*表 7　按冻结的目标文档 ID 评价 48 道题*

| 方法 | 首位命中 | 前三命中 | MRR@3 |
| --- | ---: | ---: | ---: |
| 普通 BM25 | 12 | 21 | 0.333 |
| 匹配签名，放开类型约束 | 26 | 41 | 0.681 |
| 签名与接收类型共同匹配 | 42 | 47 | 0.924 |

*MRR@3 对目标位次取倒数后求平均，未进前三计零。中间一行只重放检索，无生成结果。*[^17]

### 同题使用的片段具体变了什么

*表 8　B 与 C 的提示变化及同题通过数*

| 提示关系 | 题数 | B 通过 | C 通过 | 仅 C 通过 |
| --- | ---: | ---: | ---: | ---: |
| 完全一致 | 14 | 12 | 12 | 0 |
| 仅改变条目顺序 | 6 | 5 | 5 | 0 |
| 条目集合改变 | 28 | 17 | 28 | 11 |

11 道仅 C 通过的题都在新增目标命中的 26 题中。另 15 题虽然也新增命中，却本来就能通过。该分解能定位差异发生在哪里，无法排除陪同片段、具体长度和模型采样共同造成差异。[^18]

### 把无关 API 名放进注释会怎样

每题各加一条中性注释和一条等长的 API 术语注释，重新编译 96 次，诊断和位置均保持一致。中性注释不改变排名。术语注释让 B 的首条改变 8 题、C 改变 2 题，前三命中分别变为 20 和 47。C 的前三列表仍有 18 题变化。该压力测试只覆盖一种固定干扰，没有重新请求模型。[^19]

## 7　只给一行声明的补充对照

主实验的 B、C 总输入量仅差 171 tokens，但每道题的片段、顺序和长度仍可能不同。看过主结果后，我们又问，如果两组都只给一行声明，选得更准是否仍有帮助？补充协议和 96 份输入在本轮生成前提交。[^20]

### 缩短输入，不重新挑题

E 取普通检索排第一的条目，F 取签名检索排第一的条目。程序只保留所属类型和第一行官方声明，删去例子、解释、其他条目及网址。仍用原 48 题和相同测试，每四题按 EF、FE、FE、EF 排列。两组提示完全相同也独立作答。

*表 9　精简提示的逐层对照*

| 提示关系 | 题数 | E 通过 | F 通过 | 仅 E 过 | 仅 F 过 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 声明相同 | 16 | 14 | 14 | 0 | 0 |
| 声明不同 | 32 | 22 | 28 | 1 | 7 |
| 全部配对 | 48 | 36 | 42 | 1 | 7 |

*E 输入 22,401 tokens，F 输入 22,417 tokens。提示相同的 16 对中，11 对源码相同，判定均一致。*[^21]

### 为什么不宣布单行方案有效

E 通过率 75.00%，F 为 87.50%，净差 +12.50 个百分点。两组同过 35 题，同未过 5 题。8 道分歧题中 7 胜 1 负，双侧精确 p = 0.07031，分块翻转 p = 0.0625，均未达到 0.05。方向与主实验一致，但证据不足，不能据此认定两种方式等效。

逐块删除的净差是 +9.09 至 +13.64 个百分点。按块重采样的 95% 百分位区间是 +4.17 至 +22.92。12 块中有 5 块净胜、7 块净差为零，没有净负块。重采样无法产生负总差，所以该区间与精确检验不互为反演。仍以事先约定的双侧检验为准。[^22]

反例 trail-search 需要 String 版本的 indexOf。F 得到同名的 Byte 重载，仍保留非法命名参数。E 得到无关声明，却改用位置参数通过。短提示可能省略关键重载。跨轮还改变了时间和文档条数，不能由本轮推断单行可替代完整片段。

## 8　扩大测试能发现哪些遗漏

主实验没有出现“前 8 对通过、后来失败”的模型候选。为了直接检验测试能否发现局部逻辑偏差，另做一次变异测试。在已通过的程序中每次只引入一处改变，比较同一变体在首批和全部输入上的判定。这里测量的是测试集的检错能力。[^23]

逐题按 A、B、C、D 顺序取第一份已通过的程序。46 题有可用起点，另两题 feed-cutout 和 clock-queue 没有通过程序，按规则排除。每份起点分别产生参数互换、把输入 a 的上限误写成 8、首个整数常量加一三个变体。所有程序摘要在检错前锁定。[^24]

*表 10　扩大输入范围后检出的程序变体数*

| 单处改动 | 变体 | 首批检出 | 新增检出 | 全域检出 | 未区分 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 互换两个参数 | 46 | 45 | 0 | 45 | 1 |
| 上界 9 改为 8 | 46 | 25 | 15 | 40 | 6 |
| 整数常量加一 | 46 | 43 | 2 | 45 | 1 |
| 合计 | 138 | 113 | 17 | 130 | 8 |

*46 份原程序复跑均通过。138 个变体均可编译且正常退出。检出指至少一对输入的输出不符。*[^25]

### 为什么首批输入容易漏掉边界错误

首批 8 对检出 113 个，累计到 38、68 和 100 对时分别为 127、130 和 130 个。新增 17 个来自 16 道题，其中 15 个是上界写错。以 rotor-bands 为例，四批输出不符的数量依次是 0、5、1、4。只看第一批会放过这个错误。

若 100 对中有 m 对能暴露错误，等概率、不放回地抽取 8 对，漏检概率为 C(100 − m, 8) / C(100, 8)。在能区分的 130 个变体上等权平均，假想漏检率为 16.76%。实际固定首批漏掉 17/130，约 13.08%。两者对应不同抽样方式。

上界偏差是刻意构造的，因此不能推断模型最常犯哪类错误。最后 32 对本轮没有新增检出，也不能据此缩短其他题的测试。另有 8 个变体在规定输入上未显出差异，域外行为未知。

## 9　换成外部类程序，还能找到对应方法吗

为检查自编单函数以外的检索表现，另取 CangjieBench 中 84 份公开的仓颉类级参考程序。先排除旧挑战已经用过的 10 份，再按统一规则从每份程序中至多选一个有实参的调用。20 份没有合格位置，54 份进入编译。[^26]

Windows 和 Linux 均复核了三个版本。先确认原版可编译，再把目标方法改成不存在的名字，利用独立报错确认接收类型。最后从原版删去实参，用缺参版及其诊断检索，探测结果只用于判分。3 份在快照中没有对应方法，最终可评 51 份。[^27]

*表 11　外部类程序中的方法定位结果，单位为份*

| 检索条件 | 首位命中 | 前三命中 | 前三命中率 |
| --- | ---: | ---: | ---: |
| B　普通检索 | 1 | 13 | 25.49% |
| C　原签名重排 | 24 | 29 | 56.86% |
| G　再查类字段的显式类型 | 42 | 43 | 84.31% |

*类型和方法名都对即算命中，同名重载均可。只测定位，没有让模型修复，也未运行外部程序。*[^28]

### 51 份程序只覆盖 10 种接口

B 和 C 都命中 13 份，只有 C 命中 16 份，只有 B 命中 0 份，两者都未命中 22 份。按程序配对，前三命中率差为 +31.37 个百分点，双侧精确 p = 0.000031。但其中 10 份新增命中都来自 ArrayList.add。

把同类型、同方法的程序合为一组，10 组里有 4 组净胜，6 组持平。按组翻转胜负，双侧 p = 0.125。若关心能否推广到其他接口，这一结果提示证据还不充分。[^29]

### 工作台怎样处理找不到类型的情况

C 有 27 份退回普通检索。G 在其中 18 份找到了类字段的类型声明，多命中 14 份。例如第 4 号程序中，字段 students 的类型是 HashMap，G 将 contains 的对应声明放在首位。删参故障由我们构造，不能推算真实错误频率。

## 10　成功、失败与工作台的改进

同样是文档命中，有时模型能直接照着声明改，有时仍然忽略返回值的类型。本节挑选一胜、一负和一例共同失败。它们解释结果，全部原始判定仍保留在公开配对表中。

*表 12　三个程序分别说明检索能解决什么、还缺什么*

| 题号与程序 | 模型实际做法 | 得到的启示 |
| --- | --- | --- |
| 04  rotor-bands | A、B 对定长数组调用 append。C 读到 repeat(n: Int64)，改为位置参数并通过。 | 先定位报错调用，再核对参数形式。 |
| 30  reverse-compass | A 改用数组和循环通过。C 找到了 backward，却把可选元素当成链表节点。 | 名称相同仍要区分节点和元素类型。 |
| 35  clock-queue | 原代码把 first 属性写成了方法，C 回退到普通检索。四组都失败。 | 接收对象和成员种类要同时核对。 |

*题号以冻结顺序为准。检查对应的源码、文档与编译诊断，可在离线复核页按题号切换。*[^30]

### 把证据放在用户准备修改的位置

工作台将仓颉编译器的结构化诊断关联到源码行，展示官方声明、参数解释和原文链接。针对空括号调用属性的故障，新规则仅在诊断吻合且类型明确时提示核对 prop。改动只用于实时提示，没有回填历史实验。

![图 2　切片的第二个参数表示长度。填 3 会多输出 66，填 2 才恰好输出 81 和 94。](research-figures/工作台签名提示.png)

*图 2　切片的第二个参数表示长度。填 3 会多输出 66，填 2 才恰好输出 81 和 94。*

## 11　研究结论、限制与复核方式

**主要结论**　在本批原本无法编译的 API 误用题中，普通文档检索没有显示通过率优势。把报错位置和接收类型用于文档选择后，模型一次修复通过率由 72.92% 上升到 93.75%。主要收益在编译阶段。短提示仍有正向差异，现有样本不足以确认这一差异稳定。

### 仍然存在的限制

题目和关键条目由同一方编写、标注，题型集中在单个函数和一个 API 错误。分块检查只能部分缓解同类相关性。先前多轮探索帮助选定了新问题，本轮虽在生成前冻结，也无法排除对这类题的设计偏好。

一次调用不能完整估计模型波动。模型别名相同也不能保证服务端内部版本恒定。只覆盖每题两个整数构成的 100 个输入对，批内共用进程。即便全部通过，也无法保证更大输入域、并发或多文件场景正确。

题库与程序核验采用自动化辅助，没有双人盲审或真实学生结果。工作台允许用户定位、核对文档、确认修改、回退和验证。它的可用性需要另行评价。这里没有与通用 Agent 在相同工具权限和预算下直接比较。

外部类程序检索中，新增命中集中在少数接口。人工变体检查表明，扩大输入范围能发现部分边界错误。这两项均未增加模型修复研究的样本量。

### 成本与独立核验

按每百万输入 2 元、输出 8 元，假设高峰且缓存全未命中，主实验估算 0.591866 元，单行对照 0.187124 元，本次新增共 0.778990 元。含前序项目调用累计估算 8.716446 元。费用取保守上界，实际扣款以平台账单为准。[^31]

用 Python 3.9 或更高版本的标准库可核对 288 个响应标识与摘要，复算配对统计、检错数量及外部排名。Node 脚本另行复算。公开材料不含密钥，不能凭摘要恢复隐藏测试。云端生成也不保证再次返回同样的程序。

```text
python scripts/independent-research-check.py
```

[项目仓库](https://github.com/Frank72316/cangjie-code-doctor/)　[主实验逐题表](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/paired.csv)　[补充对照](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-13-signature-line/report.md)　[检错实验](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-13-test-strength/report.md)　[外部程序](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-13-class-transfer/report.md)　[提交记录](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/submissions.md)

下一步应先锁定来自不同来源的多文件错误，再换模型或 SDK 复验，单独测量已能编译的程序是否更容易修对。

[^1]: [仓颉 Doctor 第 14 组，《48 题 API 修复配对复验》，2026 年 12 月 12 日，主结果与逐题材料。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/report.md)

[^2]: [第 14 组，《只保留第一行声明时，选哪一条有区别吗？》，2026 年 12 月 13 日。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-13-signature-line/report.md)

[^3]: [第 14 组，人工变体检错结果。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-13-test-strength/report.md) [第 14 组，外部类程序定位检查。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-13-class-transfer/report.md)

[^4]: [第 14 组，《首轮 A/B 实验结果》，11 月 26 日。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-11-26-pilot/report.md) [同组，《同版本文档检索对仓颉程序修复的影响》，11 月 26 日。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-11-26-challenge/formal/report.md) [同组，《从仓颉报错行查找正确的标准库签名》，12 月 2 日。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-02-api-signature-ranking/report.md) [同组，《同一个仓颉错误，提供什么文档能让程序修对？》，12 月 3 日。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-03-signature-repair/report.md)

[^5]: [Patrick Lewis et al., “Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks,” NeurIPS (2020).](https://arxiv.org/abs/2005.11401) [Stephen Robertson and Hugo Zaragoza, “The Probabilistic Relevance Framework: BM25 and Beyond,” Foundations and Trends in Information Retrieval 3, no. 4 (2009), 333–389.](https://doi.org/10.1561/1500000019)

[^6]: [第 14 组，《48 题仓颉 API 修复配对复验方案》，生成前冻结的研究问题、主要终点与次要比较。](https://github.com/Frank72316/cangjie-code-doctor/blob/871f4842a7ef32235d408332dad48be1a654b05c/docs/experiments/2026-12-12-api-replication/protocol.md)

[^7]: [第 14 组，题面与原始程序，见 tasks.json。该目录另含资格检查、标签与精确请求。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/tasks.json)

[^8]: [Cangjie，运行库官方文档源码，固定修订 c6aa169。](https://github.com/cangjielanguage/cangjie_runtime/tree/c6aa169ce8c6aaeb65cb1262bddb3700aebe8cb9) [第 14 组，48 项目标标签与类型分块。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/labels.json)

[^9]: [第 14 组，签名选择算法与生成前锁定的输入。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/inputs.json)

[^10]: [第 14 组，生成前冻结提交。](https://github.com/Frank72316/cangjie-code-doctor/commit/871f4842a7ef32235d408332dad48be1a654b05c) [Linux 参考验收。](https://github.com/Frank72316/cangjie-code-doctor/actions/runs/48991651008) [候选锁定提交。](https://github.com/Frank72316/cangjie-code-doctor/commit/60d6db1f8e464bbc2f3101d0188652e1abe8ccb0) [主实验隔离评分。](https://github.com/Frank72316/cangjie-code-doctor/actions/runs/48992898493)

[^11]: [第 14 组，主实验参考回执及批次输出摘要。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/references.json)

[^12]: [第 14 组，主实验逐题配对表，含编译、首批、全域和调用量。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/paired.csv)

[^13]: [statsmodels，McNemar 检验文档，精确模式使用二项分布。本文用 Node 和 Python 分别实现。](https://www.statsmodels.org/stable/generated/statsmodels.stats.contingency_tables.mcnemar.html)

[^14]: [Sture Holm, “A Simple Sequentially Rejective Multiple Test Procedure,” Scandinavian Journal of Statistics 6, no. 2 (1979), 65–70.](https://www.jstor.org/stable/4615733) [第 14 组，配对表、检验与多重比较校正。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/analysis.json)

[^15]: [第 14 组，分块净胜数、穷举检验与重采样结果，见 family 字段。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/analysis.json)

[^16]: [第 14 组，原始候选及独立请求标识。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/candidates.json)

[^17]: [第 14 组，冻结排序算法与单因素消融。](https://github.com/Frank72316/cangjie-code-doctor/blob/871f4842a7ef32235d408332dad48be1a654b05c/scripts/api-signature-ranking.mjs)

[^18]: [第 14 组，逐题提示差异、排名和通过情况。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/paired.csv)

[^19]: [第 14 组，探索性注释干扰的逐题记录。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/robustness.json)

[^20]: [第 14 组，首条声明补充对照的预先方案及限制。](https://github.com/Frank72316/cangjie-code-doctor/blob/f74ac459e62d5c52217017af9b1d49969d486b43/docs/experiments/2026-12-13-signature-line/protocol.md)

[^21]: [第 14 组，96 份锁定响应的 Linux 评分回执。](https://github.com/Frank72316/cangjie-code-doctor/actions/runs/48996504373)

[^22]: [第 14 组，单行对照统计，见分块结果和逐块删除表。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-13-signature-line/analysis.json)

[^23]: [Jiawei Liu et al., “Is Your Code Generated by ChatGPT Really Correct? Rigorous Evaluation of Large Language Models for Code Generation,” NeurIPS (2023).](https://arxiv.org/abs/2305.01210) [René Just et al., “Are Mutants a Valid Substitute for Real Faults in Software Testing?,” FSE (2014), 654–665.](https://homes.cs.washington.edu/~mernst/pubs/mutation-effectiveness-fse2014-abstract.html)

[^24]: [第 14 组，测试敏感性方案、变换规则和样本排除条件。](https://github.com/Frank72316/cangjie-code-doctor/blob/b7445a36a282132bfb1a1f7c3522a1e928da3351/docs/experiments/2026-12-13-test-strength/protocol.md)

[^25]: [第 14 组，变异测试的独立容器执行记录与评分回执。](https://github.com/Frank72316/cangjie-code-doctor/actions/runs/49077505297)

[^26]: [Junhang Cheng et al., “CangjieBench: Benchmarking LLMs on a Low-Resource General-Purpose Programming Language” (2026).](https://arxiv.org/abs/2603.14501) [CangjieBench，ClassEval 仓颉参考程序，MIT 许可，固定修订 68ed8f1。](https://github.com/cjhCoder7/CangjieBench/tree/68ed8f1cd96d5139a10de8da55561dcf7fd82dc3)

[^27]: [第 14 组，生成检索排名前锁定的取样、变换、判分和分析规则。](https://github.com/Frank72316/cangjie-code-doctor/blob/91588d873d405803525719239c26c8a511cf494b/docs/experiments/2026-12-13-class-transfer/protocol.md)

[^28]: [第 14 组，外部类程序的 162 次编译记录。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-13-class-transfer/checks.json) [逐份检索排名。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-13-class-transfer/ranking.csv) [Linux 复编与排名重放。](https://github.com/Frank72316/cangjie-code-doctor/actions/runs/49082277970)

[^29]: [第 14 组，逐组统计和整体翻转检验，见 byFamily 与 familySignFlipP。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-13-class-transfer/result.json)

[^30]: [第 14 组，Linux 编译和分批评分记录。](https://github.com/Frank72316/cangjie-code-doctor/blob/main/docs/experiments/2026-12-12-api-replication/score.json)

[^31]: [DeepSeek，《模型与价格》，Flash 的缓存未命中输入和输出价格。](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)
