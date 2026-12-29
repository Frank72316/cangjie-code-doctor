// Kept identical to the five checked CJPM consumers by make-cjdiag-starter.
export const programs = Object.freeze({
  "singlefile": {
    "shortName": "单条建议",
    "name": "把未声明的 three 改成整数",
    "note": "先用这一份。变量的类型已经写成 Int64，可以尝试用数字 3，再复编建议副本。",
    "source": "package singlefile\n\nimport cjdiag.compiler.*\n\nmain() {\n    let code = \"main() { let count: Int64 = three; println(count) }\"\n    let report = checkSource(code, verify: true)\n    println(report.original.toText())\n    if (let Some(next) <- report.verified) {\n        println(\"建议副本  \" + report.proposedSource.getOrThrow())\n        println(\"复编结果  \" + next.result.status)\n    }\n}",
    "expected": "建议修改  three → 3\n建议副本  main() { let count: Int64 = 3; println(count) }\n复编结果  compile_passed",
    "explain": "原程序有错是预期现象。末尾的 compile_passed 说明建议副本通过了编译。"
  },
  "review": {
    "shortName": "多轮修复",
    "name": "先改标点，再处理类型与赋值",
    "note": "第一轮换掉全角冒号，第二轮处理整数和可变声明。先看预览，再决定是否使用完整副本。",
    "source": "package review\n\nimport cjdiag.compiler.*\n\nmain() {\n    let source = \"main() {\\n    let count： Int64 = three\\n    count += 1\\n    println(count)\\n}\\n\"\n    let report = reviewSource(source)\n    println(report.toText(diff: true))\n    println(\"${report.state} ${report.rounds.size}/${report.maxRounds}\")\n    if (let Some(copy) <- report.verifiedCopy(source)) {\n        println(copy) // Display the proposal. Nothing is saved or run.\n    }\n    // If the user kept editing, discard the old result and check the new text.\n    let stale = report.verifiedCopy(source + \" \").isNone()\n    println(\"stale=${stale}\")\n}",
    "expected": "verified 2/3\n    var count: Int64 = 3\nstale=true",
    "explain": "2/3 表示用了允许的 3 轮中的 2 轮。stale=true 说明原文改过以后，旧结果不能直接使用。"
  },
  "decisions": {
    "shortName": "由用户选择",
    "name": "打印数字 3，还是单词 three？",
    "note": "这里假定题目要求输出单词，所以示例选 print_text。接入自己的程序时，应把选项交给使用者。",
    "source": "package decisions\n\nimport cjdiag.compiler.*\n\nmain() {\n    let source = \"main() { println（three） }\"\n    let report = reviewSource(source)\n    for (item in report.choices) {\n        println(item.kind + \"  \" + item.title + \"  →  \" + item.after)\n    }\n    // Our example explicitly asks for the word, not the number.\n    // In an editor, get this key from the user's actual selection.\n    if (let Some(checked) <- report.choose(source, \"print_text\")) {\n        if (let Some(copy) <- checked.verifiedCopy(source)) {\n            println(copy)\n        }\n    }\n    let stale = report.choose(source + \" \", \"print_text\").isNone()\n    println(\"stale=${stale}\")\n}",
    "expected": "print_number  输出数字 3  →  3\nprint_text  输出文字 three  →  \"three\"\nmain() { println(\"three\") }\nstale=true",
    "explain": "前两行列出可选写法，第三行是复编后的源码。这里没有运行被检查的程序。"
  },
  "arguments": {
    "shortName": "填写参数",
    "name": "少传一个加数，应该填什么？",
    "note": "第一个加数是 2。题目要求计算 2 + 3，所以示例填入 3。接入时先让使用者确认参数顺序，再读取输入。",
    "source": "package arguments\n\nimport cjdiag.compiler.*\n\nmain() {\n    let source = \"func add(a: Int64, b: Int64): Int64 { a + b }\\nmain() { println(add(2)) }\"\n    let report = reviewSource(source)\n    if (let Some(prompt) <- report.argument) {\n        println(prompt.question)\n        // This example explicitly asks for 2 + 3. In your app, ask the user.\n        if (let Some(checked) <- report.supply(source, \"3\")) {\n            if (let Some(copy) <- checked.verifiedCopy(source)) {\n                println(copy)\n            }\n        }\n    }\n    let invalid = report.supply(source, \"3 + 4\").isNone()\n    let stale = report.supply(source + \" \", \"3\").isNone()\n    println(\"invalid=${invalid} stale=${stale}\")\n}",
    "expected": "若前面的实参顺序正确，add 的第 2 个参数 b（Int64）要填什么？\nfunc add(a: Int64, b: Int64): Int64 { a + b }\nmain() { println(add(2, 3)) }\ninvalid=true stale=true",
    "explain": "复编通过后显示修改后的源码。invalid 和 stale 都为 true，说明表达式和原文变化后的旧回答都被拒绝。程序还没有运行。"
  },
  "together": {
    "shortName": "一起编译",
    "name": "两个文件共用一个入口，哪里传错了？",
    "note": "entry 调用 add，math 声明了两个参数。检查工具一次接收两份源码，打印调用和声明所在的行。",
    "source": "package together\n\nimport cjdiag.compiler.*\n\nmain() {\n    let entry = \"main() {\\n    println(add(2))\\n}\"\n    let math = \"func add(a: Int64, b: Int64): Int64 { a + b }\"\n    let report = checkTogether([entry, math])\n    for (issue in report.issues) {\n        if (let Some(p) <- issue.location) {\n            println(\"文件 ${p.part} 第 ${p.position.line} 行  \" + issue.reason)\n        }\n        for (ref in issue.references) {\n            println(\"文件 ${ref.part} 第 ${ref.position.line} 行  \" + ref.position.lineText)\n        }\n    }\n    // 本例的题意是计算 2 + 3。由调用者确认第二个值后，再一起编译副本。\n    let revised = \"main() {\\n    println(add(2, 3))\\n}\"\n    println(checkTogether([revised, math]).result.status)\n}",
    "expected": "文件 1 第 2 行  这里需要 2 个参数，实际传入了 1 个。\n文件 2 第 1 行  func add(a: Int64, b: Int64): Int64 { a + b }\ncompile_passed",
    "explain": "前两行定位到调用和候选声明。题目指定要算 2 + 3，确认后补上 3。最后一行只表示整组复编通过，程序尚未运行。"
  }
});
