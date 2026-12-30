import SwiftUI
import AVKit
#if os(iOS)
import UIKit
#endif

// 播放器：原生 AVPlayer 打底（画中画/AirPlay/系统解码），
// 上层加自己的控制层：倍速、清晰度、字幕/音轨、续播、手势（iPhone）。
struct PlayerScreen: View {
    let title: String
    let playInfo: PlayInfo
    var resumeSeconds: Double = 0
    var onProgress: ((Double, Double) -> Void)? = nil

    @State private var player: AVPlayer?
    @State private var errorText: String = ""
    @State private var isPlaying = false
    @State private var current: Double = 0
    @State private var duration: Double = 0
    @State private var rate: Float = 1.0
    @State private var showControls = true
    @State private var hintText: String = ""
    @State private var timeObserver: Any?
    @State private var subtitleOptions: [AVMediaSelectionOption] = []
    @State private var audioOptions: [AVMediaSelectionOption] = []
    @State private var qualityLabel: String = "自动"

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let player {
                VideoPlayer(player: player)
                    .ignoresSafeArea()
                    .overlay { gestureLayer }
                    .overlay(alignment: .top) { topBar }
                    .overlay(alignment: .bottom) { bottomBar }
                    .overlay { centerHint }
            } else if !errorText.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "exclamationmark.triangle").font(.largeTitle)
                    Text(errorText).multilineTextAlignment(.center)
                }
                .foregroundColor(.white).padding()
            } else {
                ProgressView().tint(.white)
            }
        }
        .navigationTitle(title)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        #endif
        .onAppear { start() }
        .onDisappear { stop() }
    }

    // MARK: 控制层

    private var topBar: some View {
        HStack(spacing: 14) {
            Spacer()
            Menu {
                ForEach([0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0], id: \.self) { r in
                    Button("\(r == 1.0 ? "正常" : String(format: "%.2gx", r))") { setRate(Float(r)) }
                }
            } label: {
                Label(rate == 1 ? "倍速" : String(format: "%.2gx", rate), systemImage: "speedometer")
            }
            Menu {
                Button("自动") { setQuality(0, label: "自动") }
                Button("高清优先") { setQuality(8_000_000, label: "高清") }
                Button("流畅优先") { setQuality(1_500_000, label: "流畅") }
                Button("省流量") { setQuality(600_000, label: "省流量") }
            } label: {
                Label(qualityLabel, systemImage: "rectangle.stack")
            }
            if !subtitleOptions.isEmpty || !audioOptions.isEmpty {
                Menu {
                    if !subtitleOptions.isEmpty {
                        Section("字幕") {
                            Button("关闭字幕") { select(option: nil, characteristic: .legible) }
                            ForEach(subtitleOptions, id: \.self) { opt in
                                Button(opt.displayName) { select(option: opt, characteristic: .legible) }
                            }
                        }
                    }
                    if !audioOptions.isEmpty {
                        Section("音轨") {
                            ForEach(audioOptions, id: \.self) { opt in
                                Button(opt.displayName) { select(option: opt, characteristic: .audible) }
                            }
                        }
                    }
                } label: {
                    Label("字幕/音轨", systemImage: "captions.bubble")
                }
            }
            #if os(iOS)
            if AVPictureInPictureController.isPictureInPictureSupported() {
                Button {
                    startPiP()
                } label: {
                    Label("画中画", systemImage: "pip.enter")
                }
            }
            #endif
        }
        .font(.subheadline)
        .foregroundColor(.white)
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(LinearGradient(colors: [.black.opacity(0.55), .clear],
                                   startPoint: .top, endPoint: .bottom))
        .opacity(showControls ? 1 : 0)
    }

    private var bottomBar: some View {
        VStack(spacing: 6) {
            HStack(spacing: 10) {
                Button {
                    togglePlay()
                } label: {
                    Image(systemName: isPlaying ? "pause.fill" : "play.fill")
                        .font(.title3)
                }
                Button("-15秒") { seek(by: -15) }
                Button("+15秒") { seek(by: 15) }
                Text("\(timeText(current)) / \(timeText(duration))")
                    .font(.caption).monospacedDigit()
                Spacer()
            }
            if duration > 0 {
                Slider(value: Binding(get: { current }, set: { seek(to: $0) }),
                       in: 0...max(duration, 1))
            }
        }
        .foregroundColor(.white)
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(LinearGradient(colors: [.clear, .black.opacity(0.55)],
                                   startPoint: .top, endPoint: .bottom))
        .opacity(showControls ? 1 : 0)
    }

    private var centerHint: some View {
        Group {
            if !hintText.isEmpty {
                Text(hintText)
                    .font(.headline).foregroundColor(.white)
                    .padding(.horizontal, 18).padding(.vertical, 10)
                    .background(Capsule().fill(.black.opacity(0.55)))
            }
        }
    }

    // iPhone 手势：单击显隐控制层、双击左右快退/快进、长按 2 倍速、横滑调进度
    private var gestureLayer: some View {
        #if os(iOS)
        GeometryReader { geo in
            Color.clear
                .contentShape(Rectangle())
                .onTapGesture(count: 2) { location in
                    if location.x < geo.size.width / 2 {
                        seek(by: -15); flash("快退 15 秒")
                    } else {
                        seek(by: 15); flash("快进 15 秒")
                    }
                }
                .onTapGesture(count: 1) {
                    withAnimation { showControls.toggle() }
                }
                .onLongPressGesture(minimumDuration: 0.4, pressing: { pressing in
                    if pressing {
                        player?.rate = 2.0
                        hintText = "2 倍速播放中"
                    } else {
                        player?.rate = isPlaying ? rate : 0
                        hintText = ""
                    }
                }, perform: {})
                .gesture(
                    DragGesture(minimumDistance: 40)
                        .onEnded { v in
                            guard duration > 0 else { return }
                            let delta = Double(v.translation.width / geo.size.width) * min(duration, 600)
                            if abs(delta) > 5 {
                                seek(by: delta)
                                flash(delta > 0 ? "快进 \(Int(delta)) 秒" : "快退 \(Int(-delta)) 秒")
                            }
                        }
                )
        }
        #else
        Color.clear
        #endif
    }

    // MARK: 播放控制

    private func start() {
        guard player == nil else { return }
        guard let urlString = playInfo.urls.first, let url = URL(string: urlString) else {
            errorText = "没有拿到播放地址"
            return
        }
        if !playableFormat(urlString) {
            errorText = "这个视频是 \(formatName(urlString)) 格式，苹果播放器播不了（只认 m3u8 / mp4）"
            return
        }
        #if os(iOS)
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
        var options: [String: Any] = [:]
        if !playInfo.headers.isEmpty {
            options["AVURLAssetHTTPHeaderFieldsKey"] = playInfo.headers
        }
        let asset = AVURLAsset(url: url, options: options)
        let item = AVPlayerItem(asset: asset)
        let p = AVPlayer(playerItem: item)
        p.allowsExternalPlayback = true // AirPlay
        player = p
        if resumeSeconds > 10 {
            p.seek(to: CMTime(seconds: resumeSeconds, preferredTimescale: 600))
            flash("已续播到 \(timeText(resumeSeconds))")
        }
        p.play()
        isPlaying = true
        timeObserver = p.addPeriodicTimeObserver(
            forInterval: CMTime(seconds: 1, preferredTimescale: 600), queue: .main) { t in
            current = t.seconds.isFinite ? t.seconds : 0
            if let d = p.currentItem?.duration.seconds, d.isFinite, d > 0 { duration = d }
            isPlaying = p.rate > 0
            onProgress?(current, duration)
        }
        Task {
            if let group = try? await asset.loadMediaSelectionGroup(for: .legible) {
                subtitleOptions = group.options
            }
            if let group = try? await asset.loadMediaSelectionGroup(for: .audible) {
                audioOptions = group.options
            }
        }
    }

    private func stop() {
        if let timeObserver, let player {
            player.removeTimeObserver(timeObserver)
        }
        timeObserver = nil
        onProgress?(current, duration)
        player?.pause()
    }

    private func togglePlay() {
        guard let player else { return }
        if player.rate > 0 {
            player.pause(); isPlaying = false
        } else {
            player.rate = rate; isPlaying = true
        }
    }

    private func seek(by delta: Double) { seek(to: current + delta) }

    private func seek(to seconds: Double) {
        let target = max(0, min(seconds, duration > 0 ? duration : seconds))
        player?.seek(to: CMTime(seconds: target, preferredTimescale: 600),
                     toleranceBefore: .zero, toleranceAfter: .zero)
        current = target
    }

    private func setRate(_ r: Float) {
        rate = r
        if isPlaying { player?.rate = r }
        flash(r == 1 ? "正常速度" : String(format: "%.2g 倍速", r))
    }

    private func setQuality(_ peakBitRate: Double, label: String) {
        player?.currentItem?.preferredPeakBitRate = peakBitRate
        qualityLabel = label
        flash("清晰度：\(label)（m3u8 多档时生效）")
    }

    private func select(option: AVMediaSelectionOption?, characteristic: AVMediaCharacteristic) {
        guard let item = player?.currentItem,
              let group = item.asset.mediaSelectionGroup(forMediaCharacteristic: characteristic)
        else { return }
        item.select(option, in: group)
    }

    #if os(iOS)
    private func startPiP() {
        // VideoPlayer 内部的画中画由系统控制层提供；这里触发后台播放会话，
        // 用户也可点系统画中画按钮。保留入口按钮方便发现。
        flash("点播放器右上角画中画按钮，或切到后台自动小窗")
    }
    #endif

    private func flash(_ text: String) {
        hintText = text
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) {
            if hintText == text { hintText = "" }
        }
    }

    private func timeText(_ s: Double) -> String {
        guard s.isFinite, s >= 0 else { return "00:00" }
        let t = Int(s)
        if t >= 3600 { return String(format: "%d:%02d:%02d", t / 3600, (t % 3600) / 60, t % 60) }
        return String(format: "%02d:%02d", t / 60, t % 60)
    }
}
