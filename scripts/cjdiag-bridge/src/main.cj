package doctor_bridge

import cjdiag.*
import std.collection.ArrayList
import std.convert.*
import std.fs.File

// The host stages UTF-8 byte-counted frames. Source text is data, never code.
private class Frames {
    private let input = File.readFrom("bridge.in")
    private let output = StringBuilder()
    private var at: Int64 = 0

    func read(): String {
        let start = at
        while (at < input.size && input[at] >= 48 && input[at] <= 57) { at++ }
        if (at == start || at == input.size || input[at] != 58) {
            throw Exception("Invalid frame header")
        }
        let size = Int64.parse(String.fromUtf8(input[start..at]))
        at++
        if (size > input.size - at) { throw Exception("Truncated frame") }
        let value = String.fromUtf8(input[at..at + size])
        at += size
        value
    }

    func number(): Int64 { Int64.parse(read()) }

    func write(value: String): Unit {
        output.append(value.size.toString())
        output.append(":")
        output.append(value)
    }

    func finish(): Unit {
        if (at != input.size) { throw Exception("Unexpected trailing input") }
        File.writeTo("bridge.out", output.toString().toArray())
    }
}

private func checkCaptures(io: Frames): Unit {
    let analyzer = OfflineAnalyzer()
    for (_ in 0..io.number()) {
        let source = io.read()
        let file = io.read()
        let exitCode = io.number()
        let report = analyzer.analyze(source, file, io.read(), exitCode)
        io.write(report.result.toJson())
        io.write(report.editorJson)
        io.write(sarifReport(source, file, "src/" + file, report.result))
        io.write(report.issues.size.toString())
        for (issue in report.issues) {
            io.write(issue.diagnostic.code)
            io.write(issue.advice.matched.toString())
            io.write(issue.advice.title)
            io.write(issue.advice.action)
            io.write(issue.identifier)
            if (let Some(span) <- issue.span) {
                io.write(source[span.start.byteOffset..span.end.byteOffset])
            } else {
                io.write("")
            }
        }
        io.write(report.signatures.evidence.size.toString())
        for (call in report.signatures.evidence) {
            io.write(call.owner)
            io.write(call.member)
            io.write(call.hits[0].declaration)
        }
    }
}

private func rankCases(io: Frames): Unit {
    let catalog = ArrayList<ApiEntry>()
    for (_ in 0..io.number()) {
        let id = io.read()
        let owner = io.read()
        catalog.add(ApiEntry(id, owner, io.read()))
    }
    let index = SignatureIndex(catalog.toArray())
    for (_ in 0..io.number()) {
        let source = io.read()
        let diagnostics = ArrayList<Diagnostic>()
        for (_ in 0..io.number()) {
            let code = io.read()
            let severity = io.read()
            let message = io.read()
            let hint = io.read()
            let line = io.number()
            diagnostics.add(Diagnostic(code, severity, message, hint, "input.cj", line, io.number()))
        }
        let baseline = ArrayList<String>()
        for (_ in 0..io.number()) { baseline.add(io.read()) }
        for (enabled in [false, true]) {
            let ids = index.rank(source, diagnostics.toArray(), baseline.toArray(), useOwner: enabled)
            io.write(ids.size.toString())
            for (id in ids) { io.write(id) }
        }
    }
}

main(args: Array<String>): Int64 {
    if (args.size == 1 && args[0] == "--version") {
        println(cjdiagVersion())
        return 0
    }
    if (args.size == 1 && (args[0] == "--explain" || args[0] == "--explain-together")) {
        try {
            if (args[0] == "--explain") { explainInput() } else { explainTogether() }
            return 0
        } catch (_: Exception) {
            // Never print compiler output or user code on a protocol error.
            return 2
        }
    }
    if (args.size != 0) { return 2 }
    let io = Frames()
    checkCaptures(io)
    rankCases(io)
    io.finish()
    return 0
}
