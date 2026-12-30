import Foundation

private final class NoRedirectDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil) // 不跟随跳转，把 3xx 原样返回（源靠它解直链）
    }
}

enum Net {
    static let ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
    private static let noRedirectSession = URLSession(configuration: .default,
                                                      delegate: NoRedirectDelegate(),
                                                      delegateQueue: nil)

    static func getText(_ urlString: String, headers: [String: String] = [:], timeout: TimeInterval = 30) async throws -> String {
        let (data, _) = try await request(urlString, method: "GET", body: nil, headers: headers, timeout: timeout)
        return String(data: data, encoding: .utf8) ?? String(decoding: data, as: UTF8.self)
    }

    static func request(_ urlString: String, method: String, body: Data?,
                        headers: [String: String], timeout: TimeInterval = 30,
                        followRedirects: Bool = true) async throws -> (Data, HTTPURLResponse?) {
        guard let url = URL(string: urlString.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            throw NSError(domain: "Net", code: -1, userInfo: [NSLocalizedDescriptionKey: "地址不正确：\(urlString)"])
        }
        var req = URLRequest(url: url, timeoutInterval: timeout)
        req.httpMethod = method
        req.httpBody = body
        if headers["User-Agent"] == nil && headers["user-agent"] == nil {
            req.setValue(ua, forHTTPHeaderField: "User-Agent")
        }
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        let session = followRedirects ? URLSession.shared : noRedirectSession
        let (data, resp) = try await session.data(for: req)
        return (data, resp as? HTTPURLResponse)
    }
}
