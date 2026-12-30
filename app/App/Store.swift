import Foundation
import SwiftUI

@MainActor
final class Store: ObservableObject {
    @Published var sources: [ImportedSource] = []
    @Published var warehouses: [Warehouse] = []
    @Published var favorites: [SavedItem] = []
    @Published var history: [SavedItem] = []
    // 续播位置：key = 卡片id|集名，value = 秒
    private var resumePositions: [String: Double] = [:]

    private var dir: URL {
        let base = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        return base
    }

    init() {
        sources = load("sources.json") ?? []
        warehouses = load("warehouses.json") ?? []
        favorites = load("favorites.json") ?? []
        history = load("history.json") ?? []
        resumePositions = load("resume.json") ?? [:]
    }

    private func load<T: Decodable>(_ name: String) -> T? {
        guard let data = try? Data(contentsOf: dir.appendingPathComponent(name)) else { return nil }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        return try? dec.decode(T.self, from: data)
    }

    private func save<T: Encodable>(_ value: T, _ name: String) {
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        enc.outputFormatting = [.prettyPrinted]
        if let data = try? enc.encode(value) {
            try? data.write(to: dir.appendingPathComponent(name), options: .atomic)
        }
    }

    func persistSources() { save(sources, "sources.json") }
    func persistWarehouses() { save(warehouses, "warehouses.json") }

    func addSources(_ new: [ImportedSource]) {
        var seen = Set(sources.map { $0.kind.rawValue + "|" + $0.url })
        for s in new {
            let key = s.kind.rawValue + "|" + s.url
            if !seen.contains(key) {
                sources.append(s)
                seen.insert(key)
            }
        }
        persistSources()
    }

    func removeSource(_ s: ImportedSource) {
        sources.removeAll { $0.id == s.id }
        persistSources()
    }

    func source(byID id: String) -> ImportedSource? {
        sources.first { $0.id == id }
    }

    func isFavorite(_ card: Card) -> Bool {
        favorites.contains { $0.id == card.id }
    }

    func toggleFavorite(_ card: Card) {
        if let i = favorites.firstIndex(where: { $0.id == card.id }) {
            favorites.remove(at: i)
        } else {
            favorites.insert(SavedItem(sourceID: card.sourceID, sourceName: card.sourceName,
                                       vodID: card.vodID, title: card.title, pic: card.pic,
                                       remarks: card.remarks, duration: card.duration, extJSON: card.extJSON), at: 0)
        }
        save(favorites, "favorites.json")
    }

    func recordHistory(_ card: Card, trackName: String) {
        history.removeAll { $0.id == card.id }
        history.insert(SavedItem(sourceID: card.sourceID, sourceName: card.sourceName,
                                 vodID: card.vodID, title: card.title, pic: card.pic,
                                 remarks: card.remarks, duration: card.duration, extJSON: card.extJSON,
                                 lastTrackName: trackName), at: 0)
        if history.count > 200 { history = Array(history.prefix(200)) }
        save(history, "history.json")
    }

    func resumePosition(cardID: String, trackName: String) -> Double {
        resumePositions[cardID + "|" + trackName] ?? 0
    }

    func saveResumePosition(cardID: String, trackName: String, seconds: Double, duration: Double) {
        let key = cardID + "|" + trackName
        // 看完（剩不到 30 秒或进度过 95%）就清掉，下次从头
        if duration > 0 && (duration - seconds < 30 || seconds / duration > 0.95) {
            resumePositions.removeValue(forKey: key)
        } else if seconds > 10 {
            resumePositions[key] = seconds
        }
        save(resumePositions, "resume.json")
    }

    func clearHistory() {
        history = []
        save(history, "history.json")
    }
}
