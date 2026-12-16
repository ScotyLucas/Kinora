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

    /// An arrow while it comes, a filled tick when it is on the device.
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

// MARK: - shared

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
#endif
