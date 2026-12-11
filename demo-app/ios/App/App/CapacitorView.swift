import SwiftUI
import Capacitor

/// Hosts Capacitor's `CAPBridgeViewController` in SwiftUI.
public struct CapacitorView: UIViewControllerRepresentable {
    /// Creates the bridge view controller that loads the web app.
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        CAPBridgeViewController()
    }

    /// Nothing to update: the web app manages its own state.
    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
