import SwiftUI
import Capacitor

/// The sample app: one window showing the Capacitor web view, forwarding opened URLs to Capacitor.
@main
struct CapacitorApp: App {
    /// Connects `AppDelegate` to the SwiftUI app lifecycle.
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    /// The single window, with the web view drawn edge to edge.
    var body: some Scene {
        WindowGroup {
            CapacitorView()
                .ignoresSafeArea()
                .onOpenURL { url in
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
