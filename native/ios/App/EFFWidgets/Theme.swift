import SwiftUI
import UIKit

/// The design tokens of css/base.css, light and dark.
enum Theme {
    static let ink = token(0x1f2226, 0xe9ecef)
    static let muted = token(0x62666d, 0xa9b0b8)
    static let line = token(0xcdcac4, 0x3b434c)
    static let panel = token(0xfdfcfb, 0x171b1f)
    static let accentSoft = token(0xe9ebee, 0x28323d)
    /// --forest-deep, and --chip-ink in dark: check-ins, the stamp, buttons and walk dots.
    static let forestInk = token(0x205b3c, 0x9fd3b3)
    /// Text on a `forestInk` fill.
    static let onForest = token(0xffffff, 0x171b1f)
    /// --ok-bg, and --tint-ok in dark: the walk card.
    static let walkCard = token(0xe3f1e6, 0x1f2e26)
    static let rewardInk = token(0x5c4600, 0xf0c85a)
    static let rewardTint = token(0xfbf0c8, 0x3d3314)
    /// --amber-line: coin and Verify outlines.
    static let amberLine = token(0xd9a21b, 0xd9a21b)

    /// --cta and --cta-ink, the same in light and dark: a primary button's gold fill and its text.
    static let cta = token(0xe4cc85, 0xe4cc85)
    static let ctaInk = token(0x000000, 0x000000)

    private static func token(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
                           blue: CGFloat(hex & 0xff) / 255, alpha: 1)
        })
    }
}

/// --space-1 to --space-5.
enum Space {
    static let s1: CGFloat = 4
    static let s2: CGFloat = 8
    static let s3: CGFloat = 12
    static let s4: CGFloat = 16
    static let s5: CGFloat = 20
}

enum Fonts {
    /// Roboto Slab Bold (Fonts/, listed under UIAppFonts), following the text style's Dynamic Type size.
    static func heading(_ size: CGFloat, relativeTo style: Font.TextStyle = .headline) -> Font {
        .custom("RobotoSlab-Bold", size: size, relativeTo: style)
    }
    static let rowTitle = Font.subheadline.weight(.semibold)
    static let detail = Font.footnote
    static let small = Font.caption
    static let strong = Font.footnote.weight(.bold)
}
