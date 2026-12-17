import SwiftUI
import KinoraKit

/// An info tile's face: icon and title, then one or two short lines.
struct TVInfoTileLabel: View {
    var tile: InfoFact
    @Environment(\.tvCardFocused) private var focused

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label(tile.title, systemImage: tile.icon)
                .font(.callout.weight(.semibold))
                .foregroundStyle(focused ? Theme.amberInk.opacity(0.75) : Theme.muted)
            ForEach(tile.lines, id: \.self) { line in
                // a single fact may take two lines; two facts get one each, shrunk a little rather than cut
                Text(line).font(.headline).lineLimit(tile.lines.count == 1 ? 2 : 1).minimumScaleFactor(0.75)
            }
            Spacer(minLength: 0)
        }
        .frame(width: 340, height: 170, alignment: .topLeading)
    }
}

/// Everything about a title that the detail page has no room for: the whole overview and every
/// audio and subtitle track of the file. Menu closes it.
struct TVAboutView: View {
    var item: Item
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack {
            TVBackdrop(item: item)
            Theme.black.opacity(0.55).ignoresSafeArea()
            HStack(alignment: .top, spacing: 90) {
                VStack(alignment: .leading, spacing: 22) {
                    if item.kind == .episode, let s = item.seriesTitle {
                        Text(s).font(.title3.weight(.semibold)).foregroundStyle(Theme.amber)
                    }
                    Text(item.title).font(Theme.display(72)).lineLimit(2).minimumScaleFactor(0.7)
                    Text([item.episodeLabel, Format.meta(item)].compactMap { $0 }.filter { !$0.isEmpty }
                        .joined(separator: " · "))
                        .font(.callout).foregroundStyle(Theme.plaster)
                    if let g = item.genres, !g.isEmpty {
                        Text(g.joined(separator: " · ")).font(.callout).foregroundStyle(Theme.plaster)
                    }
                    if let o = item.overview, !o.isEmpty {
                        // Long overviews shrink to fit rather than run off the screen.
                        Text(o).font(.title3).foregroundStyle(Theme.plasterBright)
                            .lineSpacing(6).minimumScaleFactor(0.6)
                            .padding(.top, 12)
                    }
                    Spacer(minLength: 0)
                    Button { dismiss() } label: { Label(L("Bezárás"), systemImage: "xmark") }
                        .buttonStyle(TVPillStyle())
                }
                .frame(maxWidth: 1000, alignment: .leading)

                VStack(alignment: .leading, spacing: 40) {
                    let video = TrackText.video(item)
                    if !video.isEmpty { trackList(L("Kép"), [video.joined(separator: " · ")]) }
                    let audio = TrackText.streams(item, "audio")
                    if !audio.isEmpty { trackList(L("Hang"), audio.map(TrackText.audio)) }
                    let subs = TrackText.streams(item, "subtitle")
                    if item.streams != nil {
                        trackList(L("Feliratok"), subs.isEmpty ? [L("Nincs felirat")] : subs.map(TrackText.subtitle))
                    }
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 100)
            .padding(.vertical, 70)
        }
    }

    private func trackList(_ title: String, _ lines: [String]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.callout.weight(.semibold)).foregroundStyle(Theme.muted)
            ForEach(Array(lines.prefix(8).enumerated()), id: \.offset) { _, line in
                Text(line).font(.callout).foregroundStyle(Theme.plasterBright).lineLimit(1)
            }
            if lines.count > 8 {
                Text(L("+{0} további", lines.count - 8)).font(.callout).foregroundStyle(Theme.muted)
            }
        }
    }
}
