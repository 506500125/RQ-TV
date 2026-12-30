import Foundation

// MARK: - 源

enum SourceKind: String, Codable {
    case cms        // 苹果CMS 采集接口（type 0/1）
    case xptvJS     // XPTV JS 源（内置 JS 引擎运行）
    case live       // 直播 m3u
    case unsupported // 苹果跑不了的源（如 type3 Java jar），标灰展示
}

struct ImportedSource: Identifiable, Codable, Hashable {
    var id: String = UUID().uuidString
    var name: String
    var kind: SourceKind
    var url: String          // CMS 接口地址 / JS 文件地址 / m3u 地址
    var group: String = ""   // 来源仓库名
    var unsupportedReason: String = ""
    var enabled: Bool = true
}

struct Warehouse: Identifiable, Codable, Hashable {
    var id: String = UUID().uuidString
    var name: String
    var url: String
    var lastRefresh: Date? = nil
}

// MARK: - 内容

struct Card: Identifiable, Hashable {
    var id: String { sourceID + "|" + vodID }
    var sourceID: String
    var sourceName: String = ""
    var vodID: String
    var title: String
    var pic: String = ""
    var remarks: String = ""
    var duration: String = ""    // 时长角标文本（已格式化，如 12:34），空=不显示
    var extJSON: String = "{}"   // 传给源 getTracks 的 ext
}

struct Track: Identifiable, Hashable {
    var id: String { name + "|" + extJSON }
    var name: String
    var extJSON: String = "{}"
    var directURL: String = ""   // CMS/直播直接给的播放地址
}

struct TrackGroup: Identifiable, Hashable {
    var id: String { title }
    var title: String
    var tracks: [Track]
}

struct PlayInfo {
    var urls: [String] = []
    var headers: [String: String] = [:]
}

struct SourceTab: Identifiable, Hashable {
    var id: String { name + extJSON }
    var name: String
    var extJSON: String = "{}"
}

// MARK: - 收藏 / 历史

struct SavedItem: Identifiable, Codable, Hashable {
    var id: String { sourceID + "|" + vodID }
    var sourceID: String
    var sourceName: String
    var vodID: String
    var title: String
    var pic: String = ""
    var remarks: String = ""
    var duration: String = ""
    var extJSON: String = "{}"
    var date: Date = Date()
    var lastTrackName: String = ""

    var asCard: Card {
        Card(sourceID: sourceID, sourceName: sourceName, vodID: vodID,
             title: title, pic: pic, remarks: remarks, duration: duration, extJSON: extJSON)
    }
}

// MARK: - 工具

enum JSONHelper {
    static func stringify(_ obj: Any) -> String {
        guard JSONSerialization.isValidJSONObject(obj),
              let data = try? JSONSerialization.data(withJSONObject: obj),
              let s = String(data: data, encoding: .utf8) else { return "{}" }
        return s
    }
    static func parse(_ text: String) -> Any? {
        guard let data = text.data(using: .utf8) else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }
    static func dict(_ text: String) -> [String: Any] {
        (parse(text) as? [String: Any]) ?? [:]
    }
}

func playableFormat(_ url: String) -> Bool {
    let u = url.lowercased()
    return u.contains(".m3u8") || u.contains(".mp4") || u.contains(".mov") || u.contains(".m4v")
}

func formatName(_ url: String) -> String {
    let u = url.lowercased()
    for ext in ["mkv", "flv", "avi", "wmv", "rmvb", "ts", "mpg", "mpeg"] {
        if u.contains("." + ext) { return ext.uppercased() }
    }
    return "未知格式"
}


// MARK: - 时长角标解析
// 从备注/时长字段里提取时长，统一成 H:MM:SS 或 MM:SS；提不到返回空（不显示角标，不编造）。
func durationBadge(_ texts: String...) -> String {
    for raw in texts {
        let t = raw.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { continue }
        // 纯数字：CMS vod_duration 常见为分钟数或秒数；>600 视为秒，否则分钟
        if let n = Double(t), t.allSatisfy({ $0.isNumber || $0 == "." }) {
            if n <= 0 { continue }
            let total = n > 600 ? Int(n) : Int(n * 60)
            return formatDuration(total)
        }
        // H:MM:SS / MM:SS（备注里常是「日期 · 12:34」）
        if let m = t.range(of: #"(\d{1,2}):([0-5]\d)(?::([0-5]\d))?"#, options: .regularExpression) {
            let parts = t[m].split(separator: ":").compactMap { Int($0) }
            if parts.count == 3 { return formatDuration(parts[0] * 3600 + parts[1] * 60 + parts[2]) }
            if parts.count == 2 { return formatDuration(parts[0] * 60 + parts[1]) }
        }
        // 1小时23分 / 123分钟 / 45分30秒
        var total = 0; var found = false
        if let m = t.range(of: #"(\d+)\s*小时"#, options: .regularExpression) {
            total += (Int(t[m].filter(\.isNumber)) ?? 0) * 3600; found = true
        }
        if let m = t.range(of: #"(\d+)\s*分"#, options: .regularExpression) {
            total += (Int(t[m].filter(\.isNumber)) ?? 0) * 60; found = true
        }
        if found && total > 0 { return formatDuration(total) }
    }
    return ""
}

func formatDuration(_ totalSeconds: Int) -> String {
    let h = totalSeconds / 3600, m = (totalSeconds % 3600) / 60, s = totalSeconds % 60
    if h > 0 { return String(format: "%d:%02d:%02d", h, m, s) }
    return String(format: "%02d:%02d", m, s)
}
