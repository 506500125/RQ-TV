import SwiftUI

struct RootView: View {
    @EnvironmentObject var store: Store

    var body: some View {
        TabView {
            NavigationStack {
                HomeView()
                    .navigationDestination(for: Card.self) { CardDetailView(card: $0) }
                    .navigationDestination(for: ImportedSource.self) { SourceBrowseView(source: $0) }
            }
            .tabItem { Label("首页", systemImage: "house") }

            NavigationStack {
                SearchView()
                    .navigationDestination(for: Card.self) { CardDetailView(card: $0) }
            }
            .tabItem { Label("搜索", systemImage: "magnifyingglass") }

            NavigationStack {
                SavedListView(title: "收藏", items: store.favorites)
                    .navigationDestination(for: Card.self) { CardDetailView(card: $0) }
            }
            .tabItem { Label("收藏", systemImage: "star") }

            NavigationStack {
                SavedListView(title: "历史", items: store.history, showClear: true)
                    .navigationDestination(for: Card.self) { CardDetailView(card: $0) }
            }
            .tabItem { Label("历史", systemImage: "clock") }

            NavigationStack {
                SettingsView()
            }
            .tabItem { Label("设置", systemImage: "gearshape") }
        }
        .task { await autoRefreshWarehouses() }
    }

    // 启动时自动刷新超过 24 小时没刷的仓库
    private func autoRefreshWarehouses() async {
        for warehouse in store.warehouses {
            if let last = warehouse.lastRefresh, Date().timeIntervalSince(last) < 24 * 3600 {
                continue
            }
            if let result = try? await Importer.refreshWarehouse(warehouse) {
                store.addSources(result.sources)
                if let i = store.warehouses.firstIndex(where: { $0.id == warehouse.id }) {
                    store.warehouses[i].lastRefresh = Date()
                }
            }
        }
        store.persistWarehouses()
    }
}

struct HomeView: View {
    @EnvironmentObject var store: Store

    private var usable: [ImportedSource] { store.sources.filter { $0.kind != .unsupported } }
    private var grey: [ImportedSource] { store.sources.filter { $0.kind == .unsupported } }

    var body: some View {
        List {
            if store.sources.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "film.stack").font(.largeTitle).foregroundColor(.secondary)
                    Text("还没有源").font(.headline)
                    Text("去「设置」里导入你的订阅或仓库地址，\n软件本身不带任何源。")
                        .foregroundColor(.secondary).multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 40)
            }
            ForEach(usable) { source in
                NavigationLink(value: source) {
                    HStack {
                        Image(systemName: icon(for: source.kind))
                        VStack(alignment: .leading) {
                            Text(source.name)
                            if !source.group.isEmpty {
                                Text(source.group).font(.caption).foregroundColor(.secondary)
                            }
                        }
                        Spacer()
                        Text(kindName(source.kind)).font(.caption).foregroundColor(.secondary)
                    }
                }
            }
            if !grey.isEmpty {
                Section("苹果跑不了的源（标灰）") {
                    ForEach(grey) { source in
                        HStack {
                            Image(systemName: "nosign").foregroundColor(.secondary)
                            VStack(alignment: .leading) {
                                Text(source.name).foregroundColor(.secondary)
                                Text(source.unsupportedReason).font(.caption).foregroundColor(.secondary)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("影栖")
    }

    private func icon(for kind: SourceKind) -> String {
        switch kind {
        case .cms: return "server.rack"
        case .xptvJS: return "curlybraces"
        case .live: return "tv"
        case .unsupported: return "nosign"
        }
    }

    private func kindName(_ kind: SourceKind) -> String {
        switch kind {
        case .cms: return "CMS"
        case .xptvJS: return "JS源"
        case .live: return "直播"
        case .unsupported: return "不支持"
        }
    }
}

struct SearchView: View {
    @EnvironmentObject var store: Store
    @State private var keyword = ""
    @State private var results: [Card] = []
    @State private var searching = false
    @State private var status = ""

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                TextField("输入片名，聚合所有源搜索", text: $keyword)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { Task { await search() } }
                Button("搜索") { Task { await search() } }
                    .buttonStyle(.borderedProminent)
                    .disabled(keyword.isEmpty || searching)
            }
            .padding()
            if searching {
                HStack { ProgressView(); Text(status).foregroundColor(.secondary) }
                    .padding(.bottom, 8)
            }
            if results.isEmpty && !searching {
                VStack(spacing: 12) {
                    Image(systemName: "magnifyingglass").font(.largeTitle).foregroundColor(.secondary)
                    Text(status.isEmpty ? "在所有可用源里一起搜" : status)
                        .foregroundColor(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                CardGrid(cards: results)
            }
        }
        .navigationTitle("搜索")
    }

    private func search() async {
        let kw = keyword.trimmingCharacters(in: .whitespaces)
        guard !kw.isEmpty else { return }
        searching = true
        results = []
        status = "搜索中…"
        defer { searching = false }
        let targets = store.sources.filter { $0.kind == .cms || $0.kind == .xptvJS }
        if targets.isEmpty {
            status = "还没有可搜索的源，先去设置导入"
            return
        }
        await withTaskGroup(of: [Card].self) { group in
            for source in targets {
                group.addTask {
                    do {
                        switch source.kind {
                        case .cms:
                            return try await CMSClient(source: source).search(kw)
                        case .xptvJS:
                            return try await XPTVEngine.shared.search(source: source, keyword: kw)
                        default:
                            return []
                        }
                    } catch {
                        return []
                    }
                }
            }
            for await got in group {
                let seen = Set(results.map { $0.id })
                results.append(contentsOf: got.filter { !seen.contains($0.id) })
                status = "已找到 \(results.count) 条"
            }
        }
        status = results.isEmpty ? "没搜到，换个关键词试试" : "共 \(results.count) 条"
    }
}

struct SavedListView: View {
    @EnvironmentObject var store: Store
    let title: String
    let items: [SavedItem]
    var showClear: Bool = false

    var body: some View {
        Group {
            if items.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "tray").font(.largeTitle).foregroundColor(.secondary)
                    Text("暂无\(title)").foregroundColor(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                CardGrid(cards: items.map { $0.asCard })
            }
        }
        .navigationTitle(title)
        .toolbar {
            if showClear && !items.isEmpty {
                Button("清空") { store.clearHistory() }
            }
        }
    }
}

struct SettingsView: View {
    @EnvironmentObject var store: Store
    @State private var importText = ""
    @State private var importName = ""
    @State private var busy = false
    @State private var message = ""

    var body: some View {
        List {
            Section("导入源 / 仓库") {
                TextField("名称（可不填）", text: $importName)
                TextField("粘贴地址：订阅 / 多仓 / TVBox配置 / CMS接口 / 直播m3u", text: $importText)
                    .autocorrectionDisabled()
                Button(busy ? "导入中…" : "导入") { Task { await doImport() } }
                    .disabled(importText.isEmpty || busy)
                if !message.isEmpty {
                    Text(message).font(.footnote).foregroundColor(.secondary)
                }
                Text("软件是空壳，不内置任何源；地址只存在你自己设备上。")
                    .font(.footnote).foregroundColor(.secondary)
            }

            if !store.warehouses.isEmpty {
                Section("仓库（自动获取）") {
                    ForEach(store.warehouses) { warehouse in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(warehouse.name)
                            Text(warehouse.url).font(.caption).foregroundColor(.secondary).lineLimit(1)
                            Text(warehouse.lastRefresh.map { "上次刷新：\(Self.dateText($0))" } ?? "还没刷新过")
                                .font(.caption).foregroundColor(.secondary)
                        }
                    }
                    .onDelete { idx in
                        store.warehouses.remove(atOffsets: idx)
                        store.persistWarehouses()
                    }
                    Button(busy ? "刷新中…" : "立即刷新全部仓库") { Task { await refreshAll() } }
                        .disabled(busy)
                }
            }

            Section("已导入的源（\(store.sources.count)）") {
                ForEach(store.sources) { source in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(source.name)
                            .foregroundColor(source.kind == .unsupported ? .secondary : .primary)
                        Text(source.url).font(.caption).foregroundColor(.secondary).lineLimit(1)
                    }
                }
                .onDelete { idx in
                    store.sources.remove(atOffsets: idx)
                    store.persistSources()
                }
            }

            Section("说明") {
                Text("播放只支持 m3u8 / mp4；mkv、flv 等格式会标明播不了。")
                Text("TVBox 仓里的 Java 爬虫源（csp_）苹果系统跑不了，会标灰，不会假装能播。")
                Text("免费签名 7 天过期，靠 AltStore / atvloadly 自动续签。")
            }
            .font(.footnote)
            .foregroundColor(.secondary)
        }
        .navigationTitle("设置")
    }

    private static func dateText(_ date: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = "MM-dd HH:mm"
        return f.string(from: date)
    }

    private func doImport() async {
        busy = true
        defer { busy = false }
        do {
            let result = try await Importer.importURL(importText, group: importName)
            store.addSources(result.sources)
            if !result.warehouses.isEmpty {
                // 多仓：登记仓库并立即展开拉一遍
                for w in result.warehouses where !store.warehouses.contains(where: { $0.url == w.url }) {
                    store.warehouses.append(w)
                }
                store.persistWarehouses()
                await refreshAll()
            }
            message = result.message + "，已导入源 \(result.sources.count) 个"
            importText = ""
            importName = ""
        } catch {
            message = "导入失败：\(error.localizedDescription)"
        }
    }

    private func refreshAll() async {
        busy = true
        defer { busy = false }
        var total = 0
        for warehouse in store.warehouses {
            if let result = try? await Importer.refreshWarehouse(warehouse) {
                store.addSources(result.sources)
                total += result.sources.count
                if let i = store.warehouses.firstIndex(where: { $0.id == warehouse.id }) {
                    store.warehouses[i].lastRefresh = Date()
                }
            }
        }
        store.persistWarehouses()
        message = "仓库刷新完成，源共 \(total) 个（已去重）"
    }
}
