// Live Activities don't exist on the Mac (Catalyst).
#if !targetEnvironment(macCatalyst)
import ActivityKit
import SwiftUI
import WidgetKit
import KinoraKit

// MARK: - downloads

struct DownloadsLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: DownloadsActivityAttributes.self) { context in
            DownloadsLockView(state: context.state, stale: context.isStale)
                .padding(16)
                .activityBackgroundTint(Palette.black.opacity(0.9))
                .activitySystemActionForegroundColor(Palette.amber)
        } dynamicIsland: { context in
            let s = context.state
            let stale = context.isStale
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    DownloadsLockView.tile(s, size: 44)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    DownloadsStatus(state: s, stale: stale)
                        .font(.headline.monospacedDigit())
                        .foregroundStyle(Palette.bright)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(DownloadsLockView.label(s, stale: stale))
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(DownloadsLockView.labelColor(s))
                            .lineLimit(1)
                        Text(DownloadsLockView.main(s, stale: stale))
                            .font(.headline)
                            .foregroundStyle(Palette.bright)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if s.active > 0 { DownloadsProgress(state: s, stale: stale).padding(.top, 4) }
                }
            } compactLeading: {
                Image(systemName: "arrow.down.circle.fill").foregroundStyle(Palette.amber)
            } compactTrailing: {
                if s.active > 0 {
                    // A ring that fills on its own: a percentage would freeze while the app is suspended.
                    DownloadsProgress(state: s, stale: stale, circular: true)
                } else {
                    Image(systemName: s.done > 0 ? "checkmark" : "xmark").foregroundStyle(Palette.amber)
                }
            } minimal: {
                if s.active > 0 {
                    DownloadsProgress(state: s, stale: stale, circular: true)
                } else {
                    Image(systemName: s.done > 0 ? "checkmark" : "xmark").foregroundStyle(Palette.amber)
                }
            }
            .keylineTint(Palette.amber)
            .widgetURL(URL(string: "kinora://downloads"))
        }
    }
}

struct DownloadsLockView: View {
    var state: DownloadsActivityAttributes.ContentState
    var stale = false

    /// A percentage only means something once bytes are moving; while the server prepares it would sit at 0%.
    static func showsPercent(_ s: DownloadsActivityAttributes.ContentState) -> Bool {
        s.active > 0 && !s.preparing
    }

    static func percent(_ s: DownloadsActivityAttributes.ContentState) -> String {
        min(max(s.fraction, 0), 1).formatted(.percent.precision(.fractionLength(0)))
    }

    /// Past the estimated finish with no word from the (suspended) app: almost there, not "done".
    static func finishing(_ s: DownloadsActivityAttributes.ContentState, stale: Bool) -> Bool {
        stale && s.active > 0 && s.eta != nil
    }

    static func headline(_ s: DownloadsActivityAttributes.ContentState, stale: Bool = false) -> String {
        if finishing(s, stale: stale) { return L("Befejezés…") }
        if s.active == 0 {
            if s.done == 0 { return s.failed > 0 ? L("A letöltés nem sikerült") : L("Letöltések") }
            return s.done == 1 ? L("Letöltve, nézhető net nélkül") : L("{0} cím letöltve", s.done)
        }
        if s.preparing { return s.active == 1 ? L("A szerver készíti a fájlt") : L("{0} letöltés készül", s.active) }
        return s.active == 1 ? L("Letöltés") : L("{0} letöltés folyik", s.active)
    }

    /// The small amber line over the title: what is going on.
    static func label(_ s: DownloadsActivityAttributes.ContentState, stale: Bool) -> String {
        s.active > 0 ? headline(s, stale: stale) : L("Letöltések")
    }

    /// The big line: the title on its way, or how it ended.
    static func main(_ s: DownloadsActivityAttributes.ContentState, stale: Bool) -> String {
        s.active > 0 && !s.title.isEmpty ? s.title : headline(s, stale: stale)
    }

    static func labelColor(_ s: DownloadsActivityAttributes.ContentState) -> Color {
        s.active == 0 && s.done == 0 && s.failed > 0 ? Palette.muted : Palette.amber
    }

    /// The same tile as a request's: an arrow while it comes, a filled tick when it is on the device.
    static func tile(_ s: DownloadsActivityAttributes.ContentState, size: CGFloat = 52) -> ActivityTile {
        if s.active > 0 { return ActivityTile(symbol: "arrow.down", size: size) }
        if s.done > 0 { return ActivityTile(symbol: "checkmark", filled: true, corner: "arrow.down", size: size) }
        return ActivityTile(symbol: "xmark", muted: true, size: size)
    }

    var body: some View {
        HStack(spacing: 14) {
            Self.tile(state)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(Self.label(state, stale: stale))
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Self.labelColor(state))
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    DownloadsStatus(state: state, stale: stale)
                        .font(.footnote.weight(.semibold).monospacedDigit())
                        .foregroundStyle(Palette.amber)
                }
                Text(Self.main(state, stale: stale))
                    .font(.headline)
                    .foregroundStyle(Palette.bright)
                    .lineLimit(state.active > 0 ? 1 : 2)
                if state.active > 0 {
                    DownloadsProgress(state: state, stale: stale).padding(.top, 4)
                }
                if state.done > 0 && state.active > 0 || state.failed > 0 {
                    Text(footnote).font(.caption).foregroundStyle(Palette.muted)
                }
            }
        }
    }

    private var footnote: String {
        [state.done > 0 ? L("{0} kész", state.done) : nil, state.failed > 0 ? L("{0} sikertelen", state.failed) : nil]
            .compactMap { $0 }.joined(separator: " · ")
    }
}

/// The figure beside the headline: the remaining time counting down on its own once the speed is
/// known (an estimate, hence "kb."), the measured percentage until then, nothing while preparing.
struct DownloadsStatus: View {
    var state: DownloadsActivityAttributes.ContentState
    var stale: Bool

    var body: some View {
        if DownloadsLockView.finishing(state, stale: stale) || !DownloadsLockView.showsPercent(state) {
            EmptyView()
        } else if let eta = state.timeline?.upperBound, eta > .now {
            // A timer text takes all the width it is offered: give it a fixed one, or the view can't be laid out.
            HStack(spacing: 4) {
                Text(L("kb."))
                Text(timerInterval: Date.now...eta, countsDown: true)
                    .multilineTextAlignment(.trailing)
                    .frame(width: 52, alignment: .trailing)
            }
        } else {
            Text(DownloadsLockView.percent(state))
        }
    }
}

/// The download bar. With an estimate it runs on its own towards the estimated finish (the app is
/// suspended in the background and cannot move it); the next real figure corrects it.
struct DownloadsProgress: View {
    var state: DownloadsActivityAttributes.ContentState
    var stale: Bool
    var circular = false

    var body: some View {
        Group {
            if DownloadsLockView.finishing(state, stale: stale) {
                styled(ProgressView(value: 0.98))
            } else if let span = state.timeline {
                styled(ProgressView(timerInterval: span, countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() })
            } else {
                styled(ProgressView(value: min(max(state.fraction, 0), 1)))
            }
        }
        .tint(Palette.amber)
    }

    @ViewBuilder private func styled(_ view: some View) -> some View {
        if circular { view.progressViewStyle(.circular) } else { view }
    }
}

// MARK: - watch party

struct PartyLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: PartyActivityAttributes.self) { context in
            PartyLockView(code: context.attributes.code, state: context.state)
                .padding(16)
                .activityBackgroundTint(Palette.black.opacity(0.9))
                .activitySystemActionForegroundColor(Palette.amber)
        } dynamicIsland: { context in
            let s = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    ActivityTile(symbol: "person.2.fill", size: 44)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    PartyMembers(members: s.members, short: true)
                        .font(.headline.monospacedDigit())
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(L("Watch party") + " · " + context.attributes.code)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Palette.amber)
                            .lineLimit(1)
                        Text(s.title)
                            .font(.headline)
                            .foregroundStyle(Palette.bright)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    PartyBar(state: s).padding(.top, 4)
                }
            } compactLeading: {
                Image(systemName: "person.2.fill").foregroundStyle(Palette.amber)
            } compactTrailing: {
                Text("\(s.members)").font(.caption.monospacedDigit()).foregroundStyle(Palette.bright)
            } minimal: {
                Image(systemName: "person.2.fill").foregroundStyle(Palette.amber)
            }
            .keylineTint(Palette.amber)
        }
    }
}

struct PartyLockView: View {
    var code: String
    var state: PartyActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 14) {
            ActivityTile(symbol: "person.2.fill")
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(L("Watch party") + " · " + code)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.amber)
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    PartyMembers(members: state.members)
                        .font(.footnote.weight(.semibold))
                }
                Text(state.title)
                    .font(.headline)
                    .foregroundStyle(Palette.bright)
                    .lineLimit(1)
                PartyBar(state: state).padding(.top, 4)
            }
        }
    }
}

/// "3 néző" or "csak te", with the people icon; only the number in the narrow Dynamic Island.
struct PartyMembers: View {
    var members: Int
    var short = false

    var body: some View {
        Label(short ? "\(members)" : members == 1 ? L("csak te") : L("{0} néző", members), systemImage: "person.fill")
            .fixedSize()
            .accessibilityLabel(members == 1 ? L("csak te") : L("{0} néző", members))
            .labelStyle(.titleAndIcon)
            .foregroundStyle(Palette.plaster)
            .lineLimit(1)
    }
}

/// Play or pause, then the room's place in the title.
struct PartyBar: View {
    var state: PartyActivityAttributes.ContentState

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: state.playing ? "play.fill" : "pause.fill")
                .font(.caption)
                .foregroundStyle(state.playing ? Palette.amber : Palette.muted)
                .accessibilityLabel(state.playing ? L("Lejátszás") : L("Szünet"))
            PartyProgress(state: state)
        }
    }
}

/// Runs on its own while the room plays; stands still while it is paused.
struct PartyProgress: View {
    var state: PartyActivityAttributes.ContentState

    var body: some View {
        if let span = state.timeline {
            ProgressView(timerInterval: span, countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() }
                .tint(Palette.amber)
        } else {
            ProgressView(value: state.fraction).tint(Palette.amber)
        }
    }
}

// MARK: - requests (driven by the server through push)

struct RequestLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RequestActivityAttributes.self) { context in
            let s = RequestLive.open(context)
            RequestLockView(state: s, stale: context.isStale)
                .padding(16)
                .activityBackgroundTint(Palette.black.opacity(0.9))
                .activitySystemActionForegroundColor(Palette.amber)
                .widgetURL(RequestLive.link(s))
        } dynamicIsland: { context in
            let s = RequestLive.open(context)
            let stale = context.isStale
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    RequestBadge(state: s, size: 44)
                        .padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if let s, s.st == "available", let play = RequestLive.playLink(s) {
                        Link(destination: play) {
                            Image(systemName: "play.fill")
                                .font(.system(size: 17, weight: .bold))
                                .foregroundStyle(Palette.black)
                                .frame(width: 44, height: 44)
                                .background(Circle().fill(Palette.amber))
                        }
                        .accessibilityLabel(L("Lejátszás"))
                        .padding(.trailing, 4)
                    } else {
                        RequestStatus(state: s, stale: stale)
                            .font(.headline.monospacedDigit())
                            .foregroundStyle(Palette.amber)
                    }
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(RequestLive.headline(s, stale: stale))
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(RequestLive.labelColor(s))
                        if let s {
                            Text(s.t)
                                .font(.headline)
                                .foregroundStyle(Palette.bright)
                                .lineLimit(2)
                        } else {
                            // the state could not be opened: say where to look, not a page name as a title
                            Text(L("Koppints rá, és a Kéréseim között látod, hol tart."))
                                .font(.caption)
                                .foregroundStyle(Palette.muted)
                                .lineLimit(2)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    if let s, s.running {
                        RequestProgress(state: s, stale: stale)
                            .padding(.horizontal, 4)
                    }
                }
            } compactLeading: {
                Image(systemName: RequestLive.kindIcon(s))
                    .foregroundStyle(Palette.amber)
            } compactTrailing: {
                if let s, s.running {
                    RequestProgress(state: s, stale: stale, circular: true)
                } else {
                    Image(systemName: RequestLive.icon(s)).foregroundStyle(RequestLive.labelColor(s))
                }
            } minimal: {
                if let s, s.running {
                    RequestProgress(state: s, stale: stale, circular: true)
                } else {
                    Image(systemName: RequestLive.icon(s)).foregroundStyle(RequestLive.labelColor(s))
                }
            }
            .widgetURL(RequestLive.link(s))
            .keylineTint(Palette.amber)
        }
    }
}

enum RequestLive {
    /// Opens the sealed state with the key the app keeps for that server; nil when it can't (unpaired since).
    static func open(_ context: ActivityViewContext<RequestActivityAttributes>) -> PushLiveState? {
        guard let key = PushStore.shared().key(relayServer: context.attributes.s) else { return nil }
        return try? PushCrypto.liveState(context.state.e, key: key)
    }

    static func icon(_ s: PushLiveState?) -> String {
        switch s?.st {
        case "available": "checkmark.circle.fill"
        case "failed", "canceled": "xmark.circle.fill"
        case "importing": "gearshape.2.fill"
        default: "tray.and.arrow.down.fill"
        }
    }

    /// What is coming: a film or a series.
    static func kindIcon(_ s: PushLiveState?) -> String {
        s?.k == "series" ? "tv" : "film"
    }

    /// The state line: amber while it is on its way and when it is here, muted when it stopped.
    static func labelColor(_ s: PushLiveState?) -> Color {
        switch s?.st {
        case "failed", "canceled": Palette.muted
        default: Palette.amber
        }
    }

    static func headline(_ s: PushLiveState?, stale: Bool) -> String {
        guard let s else { return L("Letöltöm, amit kértél") }
        switch s.st {
        case "available": return s.k == "series" ? L("Megérkezett a kért sorozat") : L("Megérkezett a kért film")
        case "failed": return L("Nem sikerült beszerezni")
        case "canceled": return L("A beszerzés leállt")
        case "importing": return L("Hozzáadás a könyvtárhoz…")
        default: return stale && s.finishes != nil ? L("Befejezés…") : L("Letöltés a szerverre")
        }
    }

    /// The arrived title itself; anything else (still downloading, failed, or a state it can't
    /// open) goes to Felfedezés → Kéréseim, where the request is.
    static func link(_ s: PushLiveState?) -> URL? {
        if let s, s.st == "available", let item = s.item { return KinoraLink.item(Int(item)).url }
        return URL(string: "\(KinoraLink.scheme)://requests")
    }

    /// Straight into the player: an arrived film starts, an arrived series starts its first episode.
    static func playLink(_ s: PushLiveState) -> URL? {
        guard s.st == "available", let item = s.item else { return nil }
        return KinoraLink.play(Int(item)).url
    }
}

/// The state as a tile: the kind of title while it comes, a tick when it is here, a cross when it stopped.
struct RequestBadge: View {
    var state: PushLiveState?
    var size: CGFloat = 52

    var body: some View {
        let kind = RequestLive.kindIcon(state)
        if state?.st == "available" {
            ActivityTile(symbol: "checkmark", filled: true, corner: kind, size: size)
        } else if state?.st == "failed" || state?.st == "canceled" {
            ActivityTile(symbol: "xmark", muted: true, size: size)
        } else {
            ActivityTile(symbol: kind, size: size)
        }
    }
}

/// The rounded tile every Kinora Live Activity leads with: amber on dark while something goes on,
/// filled amber when it is done (with what it was in the corner), grey when it stopped.
struct ActivityTile: View {
    var symbol: String
    var filled = false
    var muted = false
    var corner: String? = nil
    var size: CGFloat = 52

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.27, style: .continuous)
            .fill(filled ? Palette.amber : Palette.raised)
            .frame(width: size, height: size)
            .overlay {
                Image(systemName: symbol)
                    .font(.system(size: size * (filled ? 0.42 : 0.4), weight: .bold))
                    .foregroundStyle(filled ? Palette.black : muted ? Palette.muted : Palette.amber)
            }
            .overlay(alignment: .bottomTrailing) {
                if let corner {
                    Image(systemName: corner)
                        .font(.system(size: size * 0.2, weight: .bold))
                        .foregroundStyle(Palette.amber)
                        .frame(width: size * 0.38, height: size * 0.38)
                        .background(Circle().fill(Palette.black))
                        .offset(x: size * 0.1, y: size * 0.1)
                }
            }
            .accessibilityHidden(true)
    }
}

/// "▶ Lejátszás" on an arrived title.
struct RequestPlayPill: View {
    var body: some View {
        Label(L("Lejátszás"), systemImage: "play.fill")
            .font(.subheadline.weight(.semibold))
            .labelStyle(.titleAndIcon)
            .lineLimit(1)
            .fixedSize()
            .foregroundStyle(Palette.black)
            .padding(.horizontal, 14)
            .padding(.vertical, 9)
            .background(Capsule().fill(Palette.amber))
    }
}

struct RequestLockView: View {
    var state: PushLiveState?
    var stale = false

    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            RequestBadge(state: state)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    // beside the Lejátszás button a long state line gives way to the short one
                    ViewThatFits(in: .horizontal) {
                        Text(RequestLive.headline(state, stale: stale))
                        if state?.st == "available" { Text(L("Megérkezett")) }
                    }
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(RequestLive.labelColor(state))
                    .lineLimit(1)
                    Spacer(minLength: 8)
                    RequestStatus(state: state, stale: stale)
                        .font(.footnote.weight(.semibold).monospacedDigit())
                        .foregroundStyle(Palette.amber)
                }
                if let state {
                    // the title is what the person asked for: it leads
                    Text(state.t)
                        .font(.headline)
                        .foregroundStyle(Palette.bright)
                        .lineLimit(state.running ? 1 : 2)
                    if state.running {
                        RequestProgress(state: state, stale: stale)
                            .padding(.top, 4)
                    } else if state.st == "available" {
                        Text(L("Már nézheted.")).font(.caption).foregroundStyle(Palette.muted)
                    } else {
                        Text(L("A Kéréseim között látod, mi történt.")).font(.caption).foregroundStyle(Palette.muted)
                    }
                } else {
                    Text(L("Koppints rá, és a Kéréseim között látod, hol tart.")).font(.caption).foregroundStyle(Palette.muted)
                }
            }
            if let state, let play = RequestLive.playLink(state) {
                Link(destination: play) { RequestPlayPill() }
            }
        }
    }
}

/// Remaining time counting down on its own once the server knows the speed, the percentage until then.
struct RequestStatus: View {
    var state: PushLiveState?
    var stale: Bool

    var body: some View {
        if let s = state, s.st == "downloading", !stale || s.finishes == nil {
            if let eta = s.timeline?.upperBound, eta > .now {
                HStack(spacing: 4) {
                    Text(L("kb."))
                    Text(timerInterval: Date.now...eta, countsDown: true)
                        .multilineTextAlignment(.trailing)
                        .frame(width: 52, alignment: .trailing)
                }
            } else {
                Text(min(max(s.p, 0), 1).formatted(.percent.precision(.fractionLength(0))))
            }
        } else {
            EmptyView()
        }
    }
}

struct RequestProgress: View {
    var state: PushLiveState
    var stale: Bool
    var circular = false

    var body: some View {
        Group {
            if state.st == "importing" || stale && state.finishes != nil {
                styled(ProgressView(value: 0.98))
            } else if let span = state.timeline {
                styled(ProgressView(timerInterval: span, countsDown: false) { EmptyView() } currentValueLabel: { EmptyView() })
            } else {
                styled(ProgressView(value: min(max(state.p, 0), 1)))
            }
        }
        .tint(Palette.amber)
    }

    @ViewBuilder private func styled(_ view: some View) -> some View {
        if circular { view.progressViewStyle(.circular) } else { view }
    }
}
#endif
