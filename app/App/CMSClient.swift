import Foundation

// 苹果CMS 采集接口客户端（type1 JSON 为主，type0 XML 做基础兼容）
struct CMSClient {
    let source: ImportedSource

    private func apiURL(_ params: [String: String]) -> String {
        var base = source.url.trimmingCharacters(in: .whitespacesAndNewlines)
        if !base.contains("?") { base += "?" } else if !base.hasSuffix("?") && !base.hasSuffix("&") { base += "&" }
        let query = params.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? $0.value)" }
            .sorted().joined(separator: "&")
        return base + query
    }

    private func fetchJSON(_ params: [String: String]) async throws -> [String: Any] {
        let text = try await Net.getText(apiURL(params))
        if let obj = JSONHelper.parse(text) as? [String: Any] { return obj }
        // 有些站返回 XML（type0），走简易 XML 解析
        return CMSXML.parse(text)
    }

    func tabs() async throws -> [SourceTab] {
        let obj = try await fetchJSON(["ac": "list"])
        var tabs: [SourceTab] = [SourceTab(name: "最新", extJSON: JSONHelper.stringify(["tid": ""]))]
        if let classes = obj["class"] as? [[String: Any]] {
            for c in classes {
                let name = "\(c["type_name"] ?? "")"
                let tid = "\(c["type_id"] ?? "")"
                if !name.isEmpty {
                    tabs.append(SourceTab(name: name, extJSON: JSONHelper.stringify(["tid": tid])))
                }
            }
        }
        return tabs
    }

    private func cards(from obj: [String: Any]) -> [Card] {
        guard let list = obj["list"] as? [[String: Any]] else { return [] }
        return list.map { v in
            let vid = "\(v["vod_id"] ?? "")"
            return Card(sourceID: source.id, sourceName: source.name, vodID: vid,
                        title: "\(v["vod_name"] ?? "")",
                        pic: "\(v["vod_pic"] ?? "")",
                        remarks: "\(v["vod_remarks"] ?? "")",
                        duration: durationBadge("\(v["vod_duration"] ?? "")", "\(v["vod_remarks"] ?? "")"),
                        extJSON: JSONHelper.stringify(["vod_id": vid]))
        }.filter { !$0.title.isEmpty && !$0.vodID.isEmpty }
    }

    func cards(tab: SourceTab, page: Int) async throws -> [Card] {
        let tid = "\(JSONHelper.dict(tab.extJSON)["tid"] ?? "")"
        var params = ["ac": "detail", "pg": "\(page)"]
        if !tid.isEmpty { params["t"] = tid }
        // ac=detail 带列表；个别站只认 ac=list，空结果时回退
        var obj = try await fetchJSON(params)
        var result = cards(from: obj)
        if result.isEmpty {
            params["ac"] = "list"
            obj = try await fetchJSON(params)
            result = cards(from: obj)
        }
        return result
    }

    func search(_ keyword: String, page: Int = 1) async throws -> [Card] {
        let obj = try await fetchJSON(["ac": "detail", "wd": keyword, "pg": "\(page)"])
        return cards(from: obj)
    }

    func tracks(card: Card) async throws -> [TrackGroup] {
        let obj = try await fetchJSON(["ac": "detail", "ids": card.vodID])
        guard let list = obj["list"] as? [[String: Any]], let vod = list.first else { return [] }
        return Self.parsePlay(from: "\(vod["vod_play_from"] ?? "")",
                              url: "\(vod["vod_play_url"] ?? "")")
    }

    // vod_play_from 线路以 $$$ 分隔；vod_play_url 对应线路 $$$ 分隔，
    // 每条线路内集数以 # 分隔，每集「名称$地址」
    static func parsePlay(from: String, url: String) -> [TrackGroup] {
        let froms = from.components(separatedBy: "$$$")
        let groups = url.components(separatedBy: "$$$")
        var result: [TrackGroup] = []
        for (i, group) in groups.enumerated() {
            let title = i < froms.count && !froms[i].isEmpty ? froms[i] : "线路\(i + 1)"
            var tracks: [Track] = []
            for ep in group.components(separatedBy: "#") {
                let parts = ep.components(separatedBy: "$")
                if parts.count >= 2 {
                    let name = parts[0].isEmpty ? "播放" : parts[0]
                    let link = parts.dropFirst().joined(separator: "$")
                    if !link.isEmpty {
                        tracks.append(Track(name: name, directURL: link))
                    }
                } else if ep.hasPrefix("http") {
                    tracks.append(Track(name: "播放", directURL: ep))
                }
            }
            if !tracks.isEmpty {
                result.append(TrackGroup(title: title, tracks: tracks))
            }
        }
        return result
    }
}

// type0 XML 接口简易解析：提取 class 与 list/video 基本字段
enum CMSXML {
    static func parse(_ xml: String) -> [String: Any] {
        var classes: [[String: Any]] = []
        for m in matches(xml, pattern: "<ty id=\"(\\d+)\"[^>]*>([^<]+)</ty>") {
            classes.append(["type_id": m[1], "type_name": m[2]])
        }
        var list: [[String: Any]] = []
        for block in matches(xml, pattern: "<video>([\\s\\S]*?)</video>").map({ $0[1] }) {
            func field(_ tag: String) -> String {
                matches(block, pattern: "<\(tag)>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</\(tag)>").first?[1] ?? ""
            }
            list.append([
                "vod_id": field("id"), "vod_name": field("name"),
                "vod_pic": field("pic"), "vod_remarks": field("note"),
                "vod_play_from": "", "vod_play_url": parseDL(block),
            ])
        }
        return ["class": classes, "list": list]
    }

    private static func parseDL(_ block: String) -> String {
        // <dl><dd flag="线路">集$地址#集$地址</dd></dl>
        var groups: [String] = []
        for m in matches(block, pattern: "<dd[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</dd>") {
            groups.append(m[1].trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return groups.joined(separator: "$$$")
    }

    static func matches(_ text: String, pattern: String) -> [[String]] {
        guard let re = try? NSRegularExpression(pattern: pattern) else { return [] }
        let ns = text as NSString
        return re.matches(in: text, range: NSRange(location: 0, length: ns.length)).map { m in
            (0..<m.numberOfRanges).map { i in
                m.range(at: i).location == NSNotFound ? "" : ns.substring(with: m.range(at: i))
            }
        }
    }
}
