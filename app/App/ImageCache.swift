import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

// 轻量图片缓存：内存 NSCache + URLSession 自带磁盘缓存，不引第三方库
final class ImageCache {
    static let shared = ImageCache()
    private let cache = NSCache<NSString, NSData>()

    init() {
        cache.countLimit = 300
        cache.totalCostLimit = 64 * 1024 * 1024
    }

    func data(for urlString: String) async -> Data? {
        let key = urlString as NSString
        if let hit = cache.object(forKey: key) { return hit as Data }
        guard let url = URL(string: urlString) else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.setValue(Net.ua, forHTTPHeaderField: "User-Agent")
        req.cachePolicy = .returnCacheDataElseLoad
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode ?? 200 < 400,
              !data.isEmpty else { return nil }
        cache.setObject(data as NSData, forKey: key, cost: data.count)
        return data
    }
}

struct CachedImage: View {
    let urlString: String
    var contentMode: ContentMode = .fill
    @State private var image: Image?

    var body: some View {
        Group {
            if let image {
                image.resizable().aspectRatio(contentMode: contentMode)
            } else {
                ZStack {
                    Color.white.opacity(0.06)
                    Image(systemName: "film").foregroundColor(.secondary)
                }
            }
        }
        .task(id: urlString) {
            guard !urlString.isEmpty, let data = await ImageCache.shared.data(for: urlString) else { return }
            #if os(iOS)
            if let ui = UIImage(data: data) { image = Image(uiImage: ui) }
            #else
            if let ns = NSImage(data: data) { image = Image(nsImage: ns) }
            #endif
        }
    }
}

// 全屏海报查看：详情页点海报 / 海报墙长按菜单进入
struct PosterViewer: View {
    let title: String
    let urlString: String
    @Environment(\.dismiss) private var dismiss
    @State private var scale: CGFloat = 1
    @State private var lastScale: CGFloat = 1
    @State private var offset: CGSize = .zero
    @State private var loaded = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            CachedImage(urlString: urlString, contentMode: .fit)
                .scaleEffect(scale)
                .offset(offset)
                .onAppear { loaded = true }
            VStack {
                HStack {
                    Text(title).font(.headline).foregroundColor(.white).lineLimit(1)
                    Spacer()
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.title2).foregroundColor(.white.opacity(0.85))
                    }
                    .buttonStyle(.plain)
                }
                .padding()
                Spacer()
                #if os(iOS)
                Text("双指缩放 · 下滑关闭").font(.caption).foregroundColor(.white.opacity(0.6))
                    .padding(.bottom, 12)
                #else
                Text("按遥控器 Menu 返回").font(.caption).foregroundColor(.white.opacity(0.6))
                    .padding(.bottom, 12)
                #endif
            }
        }
        #if os(iOS)
        .gesture(
            MagnificationGesture()
                .onChanged { v in scale = min(4, max(1, lastScale * v)) }
                .onEnded { _ in lastScale = scale }
        )
        .gesture(
            DragGesture()
                .onChanged { v in
                    if scale <= 1 { offset = v.translation }
                }
                .onEnded { v in
                    if scale <= 1 && v.translation.height > 90 {
                        dismiss()
                    } else {
                        withAnimation(.spring()) { offset = .zero }
                    }
                }
        )
        .onTapGesture(count: 2) {
            withAnimation(.spring()) {
                scale = scale > 1 ? 1 : 2
                lastScale = scale
                offset = .zero
            }
        }
        #endif
    }
}
