import SwiftUI

// MARK: - 卡片格

struct CardGrid: View {
    let cards: [Card]
    @State private var posterCard: Card?
    var onReachEnd: (() -> Void)? = nil

    private var columns: [GridItem] {
        #if os(tvOS)
        [GridItem(.adaptive(minimum: 220), spacing: 24)]
        #else
        [GridItem(.adaptive(minimum: 110), spacing: 12)]
        #endif
    }

    var body: some View {
        ScrollView {
            LazyVGrid(columns: columns, spacing: 16) {
                ForEach(cards) { card in
                    NavigationLink(value: card) {
                        CardCell(card: card)
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        Button {
                            posterCard = card
                        } label: {
                            Label("全屏看海报", systemImage: "photo")
                        }
                    }
                    .onAppear {
                        if card.id == cards.last?.id { onReachEnd?() }
                    }
                }
            }
            .padding()
        }
        .fullScreenCover(item: $posterCard) { card in
            PosterViewer(title: card.title, urlString: card.pic)
        }
    }
}

struct CardCell: View {
    let card: Card
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            CachedImage(urlString: card.pic)
                .aspectRatio(3 / 4, contentMode: .fill)
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .overlay(alignment: .bottomTrailing) {
                    if !card.duration.isEmpty {
                        Text(card.duration)
                            .font(.caption2).fontWeight(.semibold)
                            .foregroundColor(.white)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(Color.black.opacity(0.65))
                            .clipShape(RoundedRectangle(cornerRadius: 4))
                            .padding(6)
                    }
                }
            Text(card.title).font(.subheadline).lineLimit(2)
            if !card.remarks.isEmpty {
                Text(card.remarks).font(.caption).foregroundColor(.secondary).lineLimit(1)
            }
            if !card.sourceName.isEmpty {
                Text(card.sourceName).font(.caption2).foregroundColor(.secondary).lineLimit(1)
            }
        }
    }
}

// MARK: - 源浏览（分类 + 列表 + 翻页）

struct SourceBrowseView: View {
    @EnvironmentObject var store: Store
    let source: ImportedSource
    @State private var tabs: [SourceTab] = []
    @State private var selectedTab: SourceTab?
    @State private var cards: [Card] = []
    @State private var page = 1
    @State private var loading = false
    @State private var errorText = ""
    @State private var liveCards: [Card] = []

    var body: some View {
        VStack(spacing: 0) {
            if source.kind == .live {
                if liveCards.isEmpty && !loading {
                    emptyView(errorText.isEmpty ? "暂无频道" : errorText)
                } else {
                    CardGrid(cards: liveCards)
                }
            } else {
                if !tabs.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 10) {
                            ForEach(tabs) { tab in
                                Button(tab.name) { select(tab) }
                                    .buttonStyle(.bordered)
                                    .tint(selectedTab == tab ? .accentColor : .secondary)
                            }
                        }
                        .padding(.horizontal)
                        .padding(.vertical, 8)
                    }
                }
                if cards.isEmpty && !loading {
                    emptyView(errorText.isEmpty ? "暂无内容" : errorText)
                } else {
                    CardGrid(cards: cards) { loadMore() }
                }
            }
            if loading { ProgressView().padding(8) }
        }
        .navigationTitle(source.name)
        .task { await initialLoad() }
    }

    private func emptyView(_ text: String) -> some View {
        VStack(spacing: 12) {
            Image(systemName: "tray").font(.largeTitle).foregroundColor(.secondary)
            Text(text).foregroundColor(.secondary).multilineTextAlignment(.center)
            Button("重试") { Task { await initialLoad(force: true) } }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding()
    }

    private func initialLoad(force: Bool = false) async {
        if !force && (!tabs.isEmpty || !liveCards.isEmpty) { return }
        loading = true
        errorText = ""
        defer { loading = false }
        do {
            switch source.kind {
            case .cms:
                tabs = try await CMSClient(source: source).tabs()
            case .xptvJS:
                tabs = try await XPTVEngine.shared.tabs(for: source)
            case .live:
                let text = try await Net.getText(source.url)
                liveCards = LiveParser.channels(from: text, source: source)
                return
            case .unsupported:
                errorText = source.unsupportedReason
                return
            }
            if let first = tabs.first { select(first) }
        } catch {
            errorText = "加载失败：\(error.localizedDescription)"
        }
    }

    private func select(_ tab: SourceTab) {
        selectedTab = tab
        page = 1
        cards = []
        Task { await loadPage(reset: true) }
    }

    private func loadMore() {
        guard !loading, selectedTab != nil else { return }
        page += 1
        Task { await loadPage(reset: false) }
    }

    private func loadPage(reset: Bool) async {
        guard let tab = selectedTab else { return }
        loading = true
        defer { loading = false }
        do {
            let got: [Card]
            switch source.kind {
            case .cms:
                got = try await CMSClient(source: source).cards(tab: tab, page: page)
            case .xptvJS:
                got = try await XPTVEngine.shared.cards(source: source, tab: tab, page: page)
            default:
                got = []
            }
            if reset {
                cards = got
            } else {
                let seen = Set(cards.map { $0.id })
                cards.append(contentsOf: got.filter { !seen.contains($0.id) })
            }
            if got.isEmpty && !reset { page = max(1, page - 1) }
            errorText = ""
        } catch {
            errorText = "加载失败：\(error.localizedDescription)"
        }
    }
}

// MARK: - 详情（选集）

struct CardDetailView: View {
    @EnvironmentObject var store: Store
    let card: Card
    @State private var groups: [TrackGroup] = []
    @State private var loading = false
    @State private var errorText = ""
    @State private var playing: PlayTarget?
    @State private var showPoster = false

    struct PlayTarget: Identifiable {
        var id = UUID()
        var title: String
        var info: PlayInfo
        var trackName: String = ""
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(alignment: .top, spacing: 16) {
                    Button {
                        showPoster = true
                    } label: {
                        CachedImage(urlString: card.pic)
                            .aspectRatio(3 / 4, contentMode: .fill)
                            .frame(width: 130)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(alignment: .bottomTrailing) {
                                Image(systemName: "arrow.up.left.and.arrow.down.right")
                                    .font(.caption)
                                    .padding(6)
                                    .background(Circle().fill(.black.opacity(0.5)))
                                    .foregroundColor(.white)
                                    .padding(6)
                            }
                    }
                    .buttonStyle(.plain)
                    VStack(alignment: .leading, spacing: 8) {
                        Text(card.title).font(.headline)
                        if !card.remarks.isEmpty {
                            Text(card.remarks).font(.subheadline).foregroundColor(.secondary)
                        }
                        Text(card.sourceName).font(.caption).foregroundColor(.secondary)
                        Button {
                            store.toggleFavorite(card)
                        } label: {
                            Label(store.isFavorite(card) ? "已收藏" : "收藏",
                                  systemImage: store.isFavorite(card) ? "star.fill" : "star")
                        }
                        .buttonStyle(.bordered)
                    }
                }
                if loading { ProgressView() }
                if !errorText.isEmpty {
                    Text(errorText).foregroundColor(.red)
                    Button("重试") { Task { await load() } }
                }
                ForEach(groups) { group in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(group.title).font(.subheadline).bold()
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 90), spacing: 10)], spacing: 10) {
                            ForEach(group.tracks) { track in
                                Button(track.name) { Task { await play(track) } }
                                    .buttonStyle(.bordered)
                                    .lineLimit(1)
                            }
                        }
                    }
                }
            }
            .padding()
        }
        .navigationTitle("详情")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .task { await load() }
        .navigationDestination(item: $playing) { target in
            PlayerScreen(title: target.title, playInfo: target.info,
                         resumeSeconds: store.resumePosition(cardID: card.id, trackName: target.trackName),
                         onProgress: { seconds, duration in
                             store.saveResumePosition(cardID: card.id, trackName: target.trackName,
                                                      seconds: seconds, duration: duration)
                         })
        }
        .fullScreenCover(isPresented: $showPoster) {
            PosterViewer(title: card.title, urlString: card.pic)
        }
    }

    private func load() async {
        guard groups.isEmpty else { return }
        guard let source = store.source(byID: card.sourceID) else {
            errorText = "源已被删除，无法打开"
            return
        }
        loading = true
        errorText = ""
        defer { loading = false }
        do {
            switch source.kind {
            case .cms:
                groups = try await CMSClient(source: source).tracks(card: card)
            case .xptvJS:
                groups = try await XPTVEngine.shared.tracks(source: source, card: card)
            case .live:
                let url = "\(JSONHelper.dict(card.extJSON)["url"] ?? card.vodID)"
                groups = [TrackGroup(title: "直播", tracks: [Track(name: "播放", directURL: url)])]
            case .unsupported:
                errorText = source.unsupportedReason
            }
            if groups.isEmpty && errorText.isEmpty { errorText = "没有找到播放线路" }
        } catch {
            errorText = "加载失败：\(error.localizedDescription)"
        }
    }

    private func play(_ track: Track) async {
        guard let source = store.source(byID: card.sourceID) else { return }
        loading = true
        defer { loading = false }
        do {
            let info: PlayInfo
            if !track.directURL.isEmpty {
                info = PlayInfo(urls: [track.directURL])
            } else {
                info = try await XPTVEngine.shared.playinfo(source: source, track: track)
            }
            if info.urls.isEmpty {
                errorText = "没有拿到播放地址，换一条线路试试"
                return
            }
            store.recordHistory(card, trackName: track.name)
            playing = PlayTarget(title: "\(card.title) \(track.name)", info: info, trackName: track.name)
        } catch {
            errorText = "取播放地址失败：\(error.localizedDescription)"
        }
    }
}
