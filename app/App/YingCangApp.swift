import SwiftUI

@main
struct YingCangApp: App {
    @StateObject private var store = Store()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .preferredColorScheme(.dark) // 深色影院风
        }
    }
}
