package doctor_bridge

import cjdiag.*
import std.env.getStdIn

// The ASCII wire format keeps Windows text-mode pipes from translating CRLFs
// in the original UTF-8 bytes. This mode opens no files and runs no compiler.
private func digit(c: UInt8): UInt8 {
    if (c >= 48 && c <= 57) { return c - 48 }
    if (c >= 97 && c <= 102) { return c - 87 }
    throw Exception("Invalid hex")
}

private func decodeField(field: String, limit: Int64): String {
    if (field.size > 2 * limit || field.size % 2 != 0) { throw Exception("Invalid length") }
    let result = Array<UInt8>(field.size / 2, {i =>
        digit(field[i * 2]) * 16 + digit(field[i * 2 + 1])
    })
    String.fromUtf8(result)
}

// One ordered set of snapshots plus the stderr of ONE cjc invocation.
// No file paths are supplied by the user. This mode also only parses data.
func explainTogether(): Unit {
    let data = getStdIn().readToEnd() ?? ""
    if (data.size > 3145744) { throw Exception("Input too large") }
    let fields = data.split("\n")
    if (fields.size < 5 || fields.size > 11 || fields[fields.size - 1] != "end" ||
        (fields[0] != "1" && fields[0] != "0")) { throw Exception("Invalid request") }
    let units = Array<SourceUnit>(fields.size - 3, { i =>
        SourceUnit("part${i + 1}.cj", decodeField(fields[i + 2], 65536))
    })
    let code: Int64 = if (fields[0] == "1") { 1 } else { 0 }
    let report = diagnoseTogether(units, decodeField(fields[1], 1048576), code)
    println(report.toJson(includeText: true))
}

func explainInput(): Unit {
    let data = getStdIn().readToEnd() ?? ""
    if (data.size > 2228240) { throw Exception("Input too large") }
    let fields = data.split("\n")
    if (fields.size != 4 || fields[3] != "end" || (fields[0] != "1" && fields[0] != "0")) {
        throw Exception("Invalid request")
    }
    let source = decodeField(fields[1], 65536)
    let raw = decodeField(fields[2], 1048576)
    let exitCode: Int64 = if (fields[0] == "1") { 1 } else { 0 }
    let view = diagnose(source, "input.cj", raw, exitCode)
    let plan = planRepairs(view, source)
    let report = view.toJson()
    // Keep the existing Analysis wire fields. The editor independently
    // rebuilds the exact edits and checks these counts before recompiling.
    if (!report.endsWith("}")) { throw Exception("Invalid analysis report") }
    let summary = ",\"repairPlan\":{\"state\":\"${plan.state}\",\"count\":${plan.edits.size}," +
        "\"covered\":${plan.covered}}}"
    println(report[0..report.size - 1] + summary)
}
