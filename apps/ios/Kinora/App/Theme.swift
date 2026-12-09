import SwiftUI

/// Kinora's "foyer" palette (DESIGN.md): warm blacks, plaster text, one amber marquee bulb.
enum Theme {
    static let black = Color(hex: 0x141210)
    static let lacquer = Color(hex: 0x1A1613)
    static let panel = Color(hex: 0x221D19)
    static let raised = Color(hex: 0x2B2520)
    static let rule = Color(hex: 0x352E28)
    static let plasterBright = Color(hex: 0xEFE7DA)
    static let plaster = Color(hex: 0xCFC5B6)
    static let muted = Color(hex: 0x9D9387)
    /// The accent: Kinora's amber, or the colour the server admin chose (GET /api/branding).
    static var amber: Color { Color(hex: accentHex) }
    /// Text on the accent: dark ink on a light accent, near-white on a dark one.
    static var amberInk: Color { accentIsLight ? Color(hex: 0x2B1C00) : Color(hex: 0xFFF8EE) }

    static let defaultAccent: UInt32 = 0xF0B44C
    /// Written on the main actor only (BrandAccent.apply); read while drawing.
    nonisolated(unsafe) private(set) static var accentHex: UInt32 = BrandAccent.saved() ?? defaultAccent
    nonisolated(unsafe) private static var accentIsLight = BrandAccent.isLight(accentHex)

    /// Sets the accent; true when it changed (the caller redraws the views).
    @MainActor @discardableResult
    static func setAccent(_ hex: UInt32?) -> Bool {
        let v = hex ?? defaultAccent
        guard v != accentHex else { return false }
        accentHex = v
        accentIsLight = BrandAccent.isLight(v)
        return true
    }
    static let danger = Color(hex: 0xE8705F)
    /// Going the right way: a goal ahead of plan, a number up on the period before.
    static let ok = Color(hex: 0x8FC27A)

    /// Condensed display face standing in for Big Shoulders Display.
    static func display(_ size: CGFloat, weight: Font.Weight = .heavy) -> Font {
        .system(size: size, weight: weight).width(.condensed)
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }

    /// "#c97c5d" → Color; falls back to the panel color.
    init(css: String) {
        let v = UInt32(css.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16)
        self = v.map { Color(hex: $0) } ?? Theme.raised
    }
}

/// The server's accent colour, kept between launches so the app opens in it.
enum BrandAccent {
    private static let key = "brandAccent"

    static func saved() -> UInt32? {
        UserDefaults.standard.string(forKey: key).flatMap(parse)
    }

    /// "#c97c5d" → 0xC97C5D; nil for anything that is not a 6-digit hex colour.
    static func parse(_ css: String) -> UInt32? {
        let t = css.trimmingCharacters(in: .whitespaces)
        guard t.count == 7, t.hasPrefix("#") else { return nil }
        return UInt32(t.dropFirst(), radix: 16)
    }

    static func isLight(_ hex: UInt32) -> Bool {
        func lin(_ c: UInt32) -> Double {
            let v = Double(c & 0xFF) / 255
            return v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        }
        let l = 0.2126 * lin(hex >> 16) + 0.7152 * lin(hex >> 8) + 0.0722 * lin(hex)
        return l > 0.18
    }

    /// Applies (and remembers) the server's accent; "" or nil means Kinora's own amber.
    /// Returns true when the colour changed.
    @MainActor @discardableResult
    static func apply(_ css: String?) -> Bool {
        let hex = css.flatMap(parse)
        if let hex { UserDefaults.standard.set(String(format: "#%06X", hex), forKey: key) }
        else { UserDefaults.standard.removeObject(forKey: key) }
        return Theme.setAccent(hex)
    }

    private struct Branding: Decodable { let accent: String? }

    /// Fetches the public branding of a server (no sign-in needed).
    static func fetch(_ baseURL: String) async -> String?? {
        guard let url = URL(string: baseURL + "/api/branding") else { return nil }
        var req = URLRequest(url: url)
        req.timeoutInterval = 8
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let b = try? JSONDecoder().decode(Branding.self, from: data) else { return nil }
        return .some(b.accent)
    }
}

/// True in the Mac app (Catalyst): a few layouts and controls follow the Mac's conventions there.
enum Platform {
    #if targetEnvironment(macCatalyst)
    static let isMac = true
    #else
    static let isMac = false
    #endif
}

/// Amber, full-width primary button.
struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity, minHeight: Platform.isMac ? 38 : 50)
            .foregroundStyle(Theme.amberInk)
            .background(Theme.amber.opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.4), in: .rect(cornerRadius: 10))
    }
}

/// Outlined secondary button.
struct SecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity, minHeight: Platform.isMac ? 38 : 50)
            .foregroundStyle(Theme.plasterBright.opacity(enabled ? 1 : 0.45))
            .background(Theme.panel.opacity(configuration.isPressed ? 0.6 : 1), in: .rect(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.rule))
    }
}

/// The input field look of the web client.
struct FieldStyle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.horizontal, 14)
            .frame(minHeight: 50)
            .background(Theme.lacquer, in: .rect(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Theme.rule))
            .foregroundStyle(Theme.plasterBright)
    }
}

extension View {
    func kinoraField() -> some View { modifier(FieldStyle()) }
}

/// "Kinora" word mark in amber.
struct BrandMark: View {
    var size: CGFloat = 40
    var body: some View {
        Text("Kinora")
            .font(Theme.display(size))
            .foregroundStyle(Theme.amber)
            .accessibilityAddTraits(.isHeader)
    }
}
