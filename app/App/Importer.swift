import Foundation

struct ImportResult {
    var sources: [ImportedSource] = []
    var warehouses: [Warehouse] = []
    var message: String = ""
}

// 导入任意地址：自动识别 多仓txt / TVBox配置json / XPTV订阅json / CMS接口 / 直播m3u
enum Importer {
    static func importURL(_ urlString: String, group: String = "") async throws -> ImportResult {
        let url = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = try await Net.getText(url)
        return parse(text: text, url: url, group: group)
    }

    static func parse(text: String, url: String, group: String = "") -> ImportResult {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)

        // 直播 m3u
        if trimmed.hasPrefix("#EXTM3U") {
            return ImportResult(sources: [ImportedSource(name: group.isEmpty ? "直播源" : group,
                                                         kind: .live, url: url, group: group)],
                                message: "识别为直播源")
        }

        // JSON：TVBox 配置 / XPTV 订阅（都有 sites 数组）
        if let obj = JSONHelper.parse(trimmed) as? [String: Any],
           let sites = obj["sites"] as? [[String: Any]] {
            return parseSites(sites, obj: obj, group: group)
        }

        // 多仓 txt：一行一个仓库（名称,地址 / 名称$地址 / 纯地址）
        let lines = trimmed.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty && !$0.hasPrefix("#") }
        let warehouseLines = lines.filter { $0.contains("http") }
        if warehouseLines.count >= 1 && lines.count == warehouseLines.count {
            var result = ImportResult(message: "识别为多仓，共 \(warehouseLines.count) 个仓库")
            for line in warehouseLines {
                let (name, addr) = splitWarehouseLine(line)
                result.warehouses.append(Warehouse(name: name, url: addr))
            }
            return result
        }

        // 兜底：当作 CMS 接口
        return ImportResult(sources: [ImportedSource(name: group.isEmpty ? "CMS源" : group,
                                                     kind: .cms, url: url, group: group)],
                            message: "识别为 CMS 接口源")
    }

    static func splitWarehouseLine(_ line: String) -> (String, String) {
        if let r = line.range(of: "http") {
            var name = String(line[..<r.lowerBound])
            name = name.trimmingCharacters(in: CharacterSet(charactersIn: ",$ \t"))
            let addr = String(line[r.lowerBound...]).trimmingCharacters(in: .whitespaces)
            return (name.isEmpty ? "仓库" : name, addr)
        }
        return ("仓库", line)
    }

    private static func parseSites(_ sites: [[String: Any]], obj: [String: Any], group: String) -> ImportResult {
        var result = ImportResult()
        var usable = 0, grey = 0
        for site in sites {
            let name = "\(site["name"] ?? "未命名源")"
            let type = (site["type"] as? NSNumber)?.intValue ?? Int("\(site["type"] ?? "")") ?? -1
            let api = "\(site["api"] ?? "")"
            let ext = "\(site["ext"] ?? "")"
            switch type {
            case 0, 1:
                // CMS 接口（type0 XML / type1 JSON）
                if api.hasPrefix("http") {
                    result.sources.append(ImportedSource(name: name, kind: .cms, url: api, group: group))
                    usable += 1
                }
            case 3:
                if ext.hasSuffix(".js") && ext.hasPrefix("http") {
                    // XPTV / JS 型源
                    result.sources.append(ImportedSource(name: name, kind: .xptvJS, url: ext, group: group))
                    usable += 1
                } else if api.hasSuffix(".js") && api.hasPrefix("http") {
                    result.sources.append(ImportedSource(name: name, kind: .xptvJS, url: api, group: group))
                    usable += 1
                } else {
                    // Java 爬虫 jar（csp_），苹果系统跑不了，标灰
                    result.sources.append(ImportedSource(
                        name: name, kind: .unsupported, url: api, group: group,
                        unsupportedReason: "Java 爬虫源，苹果系统跑不了"))
                    grey += 1
                }
            default:
                result.sources.append(ImportedSource(
                    name: name, kind: .unsupported, url: api, group: group,
                    unsupportedReason: "不支持的源类型 type=\(type)"))
                grey += 1
            }
        }
        // 直播 lives
        if let lives = obj["lives"] as? [[String: Any]] {
            for live in lives {
                let name = "\(live["name"] ?? "直播")"
                let url = "\(live["url"] ?? "")"
                if url.hasPrefix("http") {
                    result.sources.append(ImportedSource(name: name, kind: .live, url: url, group: group))
                    usable += 1
                }
            }
        }
        result.message = "共 \(sites.count) 个源：可用 \(usable) 个，标灰 \(grey) 个（苹果跑不了）"
        return result
    }

    // 刷新一个仓库：拉配置、解析源（多仓则展开子仓）
    static func refreshWarehouse(_ warehouse: Warehouse) async throws -> ImportResult {
        var result = try await importURL(warehouse.url, group: warehouse.name)
        // 若拉到的是多仓 txt，展开每个子仓再拉一层
        if !result.warehouses.isEmpty && result.sources.isEmpty {
            var expanded = ImportResult()
            expanded.warehouses = result.warehouses
            for sub in result.warehouses {
                if let subResult = try? await importURL(sub.url, group: sub.name) {
                    expanded.sources.append(contentsOf: subResult.sources)
                }
            }
            expanded.message = "多仓展开：\(result.warehouses.count) 个仓库，源 \(expanded.sources.count) 个"
            result = expanded
        }
        return result
    }
}

// 直播 m3u 解析
enum LiveParser {
    static func channels(from text: String, source: ImportedSource) -> [Card] {
        var cards: [Card] = []
        var pendingName = ""
        var pendingLogo = ""
        var pendingGroup = ""
        for rawLine in text.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("#EXTINF") {
                pendingName = line.components(separatedBy: ",").last?.trimmingCharacters(in: .whitespaces) ?? ""
                pendingLogo = attr(line, "tvg-logo")
                pendingGroup = attr(line, "group-title")
            } else if line.hasPrefix("http") && !pendingName.isEmpty {
                cards.append(Card(sourceID: source.id, sourceName: source.name,
                                  vodID: line, title: pendingName, pic: pendingLogo,
                                  remarks: pendingGroup,
                                  extJSON: JSONHelper.stringify(["url": line])))
                pendingName = ""
            }
        }
        return cards
    }

    private static func attr(_ line: String, _ key: String) -> String {
        guard let r = line.range(of: "\(key)=\"") else { return "" }
        let rest = line[r.upperBound...]
        guard let end = rest.firstIndex(of: "\"") else { return "" }
        return String(rest[..<end])
    }
}
