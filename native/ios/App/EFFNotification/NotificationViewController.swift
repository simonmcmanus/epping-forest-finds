import SwiftUI
import UIKit
import UserNotifications
import UserNotificationsUI

/// The beside tree alert, expanded (spec/spec-native.md "Tree alerts"). The words come with the notification
/// (ForestAlertsPlugin); Theme.swift, the font and the coin are shared by target membership.
final class NotificationViewController: UIViewController, UNNotificationContentExtension {
    private var host: UIHostingController<TreeAlertView>?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Theme.panel)
    }

    func didReceive(_ notification: UNNotification) {
        // The view has its own button. The category keeps the action for where this view is not loaded (Apple Watch).
        extensionContext?.notificationActions = []
        let content = notification.request.content
        let card = TreeAlertView(
            title: content.title,
            detail: content.userInfo["forestAlertDetail"] as? String ?? content.body,
            button: content.userInfo["forestAlertButton"] as? String ?? "Verify the tree to earn a coin",
            // An extension cannot fire the category's action itself. The default action opens the app with the same
            // notification, and the plugin opens its tree for either.
            verify: { [weak self] in self?.extensionContext?.performNotificationDefaultAction() })
        if let host = host {
            host.rootView = card
        } else {
            let host = UIHostingController(rootView: card)
            self.host = host
            addChild(host)
            host.view.backgroundColor = .clear
            host.view.frame = view.bounds
            host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(host.view)
            host.didMove(toParent: self)
        }
        view.setNeedsLayout()
    }

    /// As tall as the words need at the reader's text size; the system scrolls what does not fit.
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard let host = host, view.bounds.width > 0 else { return }
        let fitted = host.sizeThatFits(in: CGSize(width: view.bounds.width, height: .greatestFiniteMagnitude))
        let size = CGSize(width: view.bounds.width, height: fitted.height.rounded(.up))
        if preferredContentSize != size { preferredContentSize = size }
    }
}

private struct TreeAlertView: View {
    let title: String
    let detail: String
    let button: String
    let verify: () -> Void

    var body: some View {
        VStack(spacing: Space.s3) {
            if let coin = UIImage(named: "coin-front-128") {
                Image(uiImage: coin).resizable().scaledToFit().frame(width: 80, height: 80).accessibilityHidden(true)
            }
            VStack(spacing: Space.s1) {
                Text(title)
                    .font(Fonts.heading(22, relativeTo: .title2))
                    .foregroundStyle(Theme.ink)
                    .accessibilityAddTraits(.isHeader)
                Text(detail).font(.subheadline).foregroundStyle(Theme.muted)
            }
            Button(action: verify) {
                Text(button)
                    .font(.callout.weight(.bold))
                    .foregroundStyle(Theme.rewardInk)
                    .frame(maxWidth: .infinity, minHeight: 24)
                    .padding(Space.s3)
                    .background(Capsule().fill(Theme.rewardTint))
                    .overlay(Capsule().strokeBorder(Theme.amberLine, lineWidth: 1))
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .padding(.top, Space.s1)
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, Space.s4)
        .padding(.top, Space.s5)
        .padding(.bottom, Space.s4)
        .frame(maxWidth: .infinity)
    }
}
