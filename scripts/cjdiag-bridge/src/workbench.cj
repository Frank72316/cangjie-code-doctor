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
    println(diagnose(source, "input.cj", raw, exitCode).toJson())
}
