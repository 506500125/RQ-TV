import Foundation
import JavaScriptCore

// XPTV JS 源运行时：JavaScriptCore + cheerio 打包 + xptv-shim 垫片。
// native 桥约定（与 Resources/xptv-shim.js 一致）：
//   __nativeFetch(id, method, url, body, headersJSON) -> 完成后调 __fetchResolve(id, resultJSON)
//     resultJSON: {"data": <文本>, "status": Int, "url": String, "headers": {..}}
//     data 为原始文本，JSON 解析在 JS 垫片侧做。
//   __nativeSetTimeout(id, ms) -> 到期调 __timerFire(id)
final class JSRuntime {
    private let context: JSContext
    private var retainedBlocks: [Any] = []
    private let lock = NSLock()

    init?() {
        guard let ctx = JSContext() else { return nil }
        context = ctx
        ctx.exceptionHandler = { _, exc in
            print("[JS异常] \(exc?.toString() ?? "")")
        }
        installBridges()
        guard loadResource("cheerio.bundle"), loadResource("xptv-shim") else { return nil }
    }

    private func loadResource(_ name: String) -> Bool {
        guard let url = Bundle.main.url(forResource: name, withExtension: "js"),
              let code = try? String(contentsOf: url, encoding: .utf8) else {
            print("[JSRuntime] 缺少资源 \(name).js")
            return false
        }
        context.evaluateScript(code)
        return context.exception == nil
    }

    private var timers: [Int: DispatchWorkItem] = [:]

    private func installBridges() {
        let nativeFetch: @convention(block) (Int, String, String, String?, String, String) -> Void = { [weak self] id, method, url, body, headersJSON, optionsJSON in
            guard let self else { return }
            Task {
                var result: [String: Any] = [:]
                do {
                    var headers: [String: String] = [:]
                    if let h = JSONHelper.parse(headersJSON) as? [String: Any] {
                        for (k, v) in h { headers[k] = "\(v)" }
                    }
                    let options = JSONHelper.dict(optionsJSON)
                    let manual = "\(options["redirect"] ?? "")" == "manual"
                    let timeoutMs = (options["timeoutMs"] as? NSNumber)?.doubleValue ?? 30000
                    let bodyData = (body == nil || body!.isEmpty) ? nil : body!.data(using: .utf8)
                    let (data, resp) = try await Net.request(url, method: method, body: bodyData,
                                                             headers: headers, timeout: timeoutMs / 1000,
                                                             followRedirects: !manual)
                    result["ok"] = true
                    result["data"] = String(data: data, encoding: .utf8) ?? String(decoding: data, as: UTF8.self)
                    result["dataBase64"] = data.base64EncodedString()
                    result["status"] = resp?.statusCode ?? 200
                    result["url"] = resp?.url?.absoluteString ?? url
                    var respHeaders: [String: String] = [:]
                    resp?.allHeaderFields.forEach { respHeaders["\($0.key)".lowercased()] = "\($0.value)" }
                    result["headers"] = respHeaders
                } catch {
                    result["ok"] = false
                    result["error"] = error.localizedDescription
                }
                let json = JSONHelper.stringify(result)
                await MainActor.run {
                    self.context.objectForKeyedSubscript("__fetchResolve")?
                        .call(withArguments: [id, json])
                }
            }
        }
        context.setObject(nativeFetch, forKeyedSubscript: "__nativeFetch" as NSString)

        let nativeTimer: @convention(block) (Int, Double) -> Void = { [weak self] id, ms in
            guard let self else { return }
            let item = DispatchWorkItem { [weak self] in
                self?.timers.removeValue(forKey: id)
                self?.context.objectForKeyedSubscript("__timerFire")?.call(withArguments: [id])
            }
            self.timers[id] = item
            DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000.0, execute: item)
        }
        context.setObject(nativeTimer, forKeyedSubscript: "__nativeSetTimeout" as NSString)

        let nativeClear: @convention(block) (Int) -> Void = { [weak self] id in
            self?.timers.removeValue(forKey: id)?.cancel()
        }
        context.setObject(nativeClear, forKeyedSubscript: "__nativeClearTimeout" as NSString)

        let nativeLog: @convention(block) (String) -> Void = { msg in
            print("[源日志] \(msg)")
        }
        context.setObject(nativeLog, forKeyedSubscript: "__nativeLog" as NSString)
    }

    func loadSource(code: String) {
        context.evaluateScript(code)
    }

    // 调用源函数（ext 传 JSON 字符串，与电视端 XPTV 一致），返回解析后的 JSON 对象
    func call(_ function: String, extJSON: String, timeout: TimeInterval = 60) async throws -> Any {
        guard let fn = context.objectForKeyedSubscript(function), !fn.isUndefined else {
            throw NSError(domain: "JSRuntime", code: -2,
                          userInfo: [NSLocalizedDescriptionKey: "源里没有 \(function) 函数"])
        }
        let raw: String = try await withCheckedThrowingContinuation { cont in
            var resumed = false
            let resumeOnce: (Result<String, Error>) -> Void = { r in
                self.lock.lock()
                let already = resumed
                resumed = true
                self.lock.unlock()
                if !already { cont.resume(with: r) }
            }
            let onOK: @convention(block) (JSValue) -> Void = { value in
                resumeOnce(.success(value.isString ? (value.toString() ?? "") : JSONHelper.stringify(value.toObject() ?? [:])))
            }
            let onErr: @convention(block) (JSValue) -> Void = { value in
                resumeOnce(.failure(NSError(domain: "JSRuntime", code: -3,
                    userInfo: [NSLocalizedDescriptionKey: value.toString() ?? "源执行出错"])))
            }
            retainedBlocks.append(onOK)
            retainedBlocks.append(onErr)
            DispatchQueue.main.asyncAfter(deadline: .now() + timeout) {
                resumeOnce(.failure(NSError(domain: "JSRuntime", code: -4,
                    userInfo: [NSLocalizedDescriptionKey: "源响应超时（\(Int(timeout))秒）"])))
            }
            guard let promise = fn.call(withArguments: [extJSON]) else {
                resumeOnce(.failure(NSError(domain: "JSRuntime", code: -5,
                    userInfo: [NSLocalizedDescriptionKey: "源调用失败"])))
                return
            }
            if promise.isObject, let then = promise.objectForKeyedSubscript("then"), !then.isUndefined {
                then.call(withArguments: [onOK, onErr])
            } else {
                onOK(promise)
            }
        }
        return JSONHelper.parse(raw) ?? [:]
    }
}

// 每个 JS 源一个运行时，缓存复用
@MainActor
final class XPTVEngine {
    static let shared = XPTVEngine()
    private var runtimes: [String: JSRuntime] = [:]
    private var configs: [String: [String: Any]] = [:]

    private func runtime(for source: ImportedSource) async throws -> JSRuntime {
        if let rt = runtimes[source.id] { return rt }
        let code = try await Net.getText(source.url)
        guard let rt = JSRuntime() else {
            throw NSError(domain: "XPTV", code: -1, userInfo: [NSLocalizedDescriptionKey: "JS 引擎初始化失败"])
        }
        rt.loadSource(code: code)
        runtimes[source.id] = rt
        return rt
    }

    func config(for source: ImportedSource) async throws -> [String: Any] {
        if let c = configs[source.id] { return c }
        let rt = try await runtime(for: source)
        let obj = try await rt.call("getConfig", extJSON: "{}")
        let dict = obj as? [String: Any] ?? [:]
        configs[source.id] = dict
        return dict
    }

    func tabs(for source: ImportedSource) async throws -> [SourceTab] {
        let cfg = try await config(for: source)
        let tabs = cfg["tabs"] as? [[String: Any]] ?? []
        return tabs.map {
            SourceTab(name: "\($0["name"] ?? "")",
                      extJSON: JSONHelper.stringify($0["ext"] ?? [:]))
        }.filter { !$0.name.isEmpty }
    }

    private func cards(from obj: Any, source: ImportedSource) -> [Card] {
        guard let dict = obj as? [String: Any], let list = dict["list"] as? [[String: Any]] else { return [] }
        return list.map { v in
            Card(sourceID: source.id, sourceName: source.name,
                 vodID: "\(v["vod_id"] ?? "")",
                 title: "\(v["vod_name"] ?? "")",
                 pic: "\(v["vod_pic"] ?? "")",
                 remarks: "\(v["vod_remarks"] ?? "")",
                        duration: durationBadge("\(v["vod_duration"] ?? "")", "\(v["vod_remarks"] ?? "")"),
                 extJSON: JSONHelper.stringify(v["ext"] ?? [:]))
        }.filter { !$0.title.isEmpty }
    }

    func cards(source: ImportedSource, tab: SourceTab, page: Int) async throws -> [Card] {
        let rt = try await runtime(for: source)
        var ext = JSONHelper.dict(tab.extJSON)
        ext["page"] = page
        let obj = try await rt.call("getCards", extJSON: JSONHelper.stringify(ext))
        return cards(from: obj, source: source)
    }

    func search(source: ImportedSource, keyword: String) async throws -> [Card] {
        let rt = try await runtime(for: source)
        let ext = JSONHelper.stringify(["text": keyword, "page": 1])
        let obj = try await rt.call("search", extJSON: ext, timeout: 60)
        return cards(from: obj, source: source)
    }

    func tracks(source: ImportedSource, card: Card) async throws -> [TrackGroup] {
        let rt = try await runtime(for: source)
        let obj = try await rt.call("getTracks", extJSON: card.extJSON)
        guard let dict = obj as? [String: Any], let list = dict["list"] as? [[String: Any]] else { return [] }
        return list.map { g in
            let tracks = (g["tracks"] as? [[String: Any]] ?? []).map { t in
                Track(name: "\(t["name"] ?? "播放")",
                      extJSON: JSONHelper.stringify(t["ext"] ?? [:]))
            }
            return TrackGroup(title: "\(g["title"] ?? "在线播放")", tracks: tracks)
        }.filter { !$0.tracks.isEmpty }
    }

    func playinfo(source: ImportedSource, track: Track) async throws -> PlayInfo {
        let rt = try await runtime(for: source)
        let obj = try await rt.call("getPlayinfo", extJSON: track.extJSON)
        guard let dict = obj as? [String: Any] else { return PlayInfo() }
        var info = PlayInfo()
        info.urls = (dict["urls"] as? [Any] ?? []).map { "\($0)" }.filter { $0.hasPrefix("http") }
        if let headers = dict["headers"] as? [[String: Any]], let first = headers.first {
            for (k, v) in first { info.headers[k] = "\(v)" }
        } else if let headers = dict["headers"] as? [String: Any] {
            for (k, v) in headers { info.headers[k] = "\(v)" }
        }
        return info
    }
}
