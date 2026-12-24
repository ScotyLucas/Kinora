import SwiftUI
import KinoraKit

// The titles behind a figure of the Napló: a grid of posters, or one title with each of its viewings.

/// The heading of a pushed page, or of a part of the Napló.
struct JournalHeading: View {
    @Environment(\.metrics) private var metrics
    var title: String
    var sub: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(Theme.display(metrics.regular ? 48 : 38)).foregroundStyle(Theme.plasterBright)
                .lineLimit(3).minimumScaleFactor(0.7).fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if let sub { Text(sub).font(.subheadline).foregroundStyle(Theme.muted).fixedSize(horizontal: false, vertical: true) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A section's title over a line, with the way to all of it on the right.
struct JournalSection<Trailing: View>: View {
    @Environment(\.metrics) private var metrics
    var title: String
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(title).font(Theme.display(metrics.sectionTitle)).foregroundStyle(Theme.plasterBright).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            trailing
        }
        .padding(.bottom, 8)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.rule).frame(height: 1) }
    }
}

extension JournalSection where Trailing == EmptyView {
    init(title: String) { self.init(title: title) { EmptyView() } }
}

/// The scrolling page every screen of the Napló sits on.
struct JournalScroll<Content: View>: View {
    @Environment(\.metrics) private var metrics
    var spacing: CGFloat = 28
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: spacing) { content }
                .padding(.horizontal, metrics.gutter)
                .padding(.vertical, 20)
                .frame(maxWidth: metrics.readableWidth)
                .frame(maxWidth: .infinity)
        }
        .kinoraScreen()
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct JournalTitlesPage: View {
    @Environment(JournalStore.self) private var store
    @Environment(\.metrics) private var metrics
    var page: JournalPage

    var body: some View {
        let titles = JournalTitle.group(store.live(page.events))
        JournalScroll(spacing: 20) {
            if titles.count == 1, let t = titles.first {
                JournalTitleView(title: t, heading: page.title == t.name ? nil : page.title, sub: page.sub)
            } else {
                JournalHeading(title: page.title, sub: page.sub ?? JournalText.tally(page.events))
                if titles.isEmpty {
                    Text(L("Ekkor nem néztél semmit.")).foregroundStyle(Theme.muted)
                } else {
                    LazyVGrid(columns: metrics.posterGrid, alignment: .leading, spacing: 20) {
                        ForEach(titles) { JournalTitleCard(title: $0) }
                    }
                }
            }
        }
        .navigationTitle(page.title)
        .modifier(HiddenBarTitle())
    }
}

/// The page draws its own big title; the bar keeps the name for the back button and VoiceOver.
struct HiddenBarTitle: ViewModifier {
    func body(content: Content) -> some View {
        content.toolbar { ToolbarItem(placement: .principal) { Color.clear.frame(width: 1, height: 1).accessibilityHidden(true) } }
    }
}

/// The poster of a viewing: the library's, or TMDB's for one added by hand.
struct JournalPoster: View {
    var event: JournalEvent
    var radius: CGFloat = 6

    var body: some View {
        Group {
            if event.imageId == nil, let url = event.poster {
                RemotePoster(url: url, title: event.showTitle)
            } else {
                JournalArtwork(imageId: event.imageId, title: event.showTitle)
            }
        }
        .aspectRatio(2 / 3, contentMode: .fit)
        .clipShape(.rect(cornerRadius: radius))
    }
}

/// A film or series in a grid or row. One viewing opens the title in the library, more of them their list.
struct JournalTitleCard: View {
    @Environment(JournalStore.self) private var store
    var title: JournalTitle
    /// Nil in a grid, where the column sets it.
    var width: CGFloat?

    @State private var deleting = false

    private var only: JournalEvent? { title.events.count == 1 ? title.events[0] : nil }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button {
                if let only, only.itemId != nil { store.open(only) } else { store.show(title.name, nil, title.events) }
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    JournalPoster(event: title.event)
                        .frame(width: width, height: width.map { $0 * 1.5 })
                        .overlay(alignment: .topLeading) {
                            if title.events.count > 1 {
                                Text("\(title.events.count)×")
                                    .font(.caption.weight(.bold)).monospacedDigit().foregroundStyle(Theme.plasterBright)
                                    .padding(.horizontal, 7).padding(.vertical, 3)
                                    .background(Theme.black.opacity(0.82), in: .rect(cornerRadius: 4))
                                    .padding(6)
                            }
                        }
                        .pointerLift(cornerRadius: 6)
                    Text(title.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.plasterBright).lineLimit(1)
                    Text(sub).font(.caption).foregroundStyle(Theme.muted).lineLimit(1)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(title.name), \(sub)")
            .contextMenu {
                if let only {
                    Button { store.show(title.name, nil, title.events) } label: { Label(L("Nézések"), systemImage: "list.bullet") }
                    if store.canDelete(only) {
                        Button(role: .destructive) { deleting = true } label: { Label(L("Nézés törlése"), systemImage: "trash") }
                    }
                }
            }
            if !title.isSeries, let e = title.events.first {
                let stars = store.rating(e)
                if store.canRate(e) { JournalStars(rating: stars) { store.rate(e, $0) } } else if stars > 0 { JournalStars(rating: stars) }
            } else if width != nil {
                // a row is as tall as its first card, so one without stars keeps their place
                JournalStars(rating: 0) { _ in }.hidden()
            }
        }
        .frame(width: width)
        .journalDelete(only, isPresented: $deleting)
    }

    private var sub: String {
        let day = JournalText.day(title.events[0].date)
        if title.events.count > 1 { return "\(title.isSeries ? L("{0} epizód", title.events.count) : L("{0} nézés", title.events.count)) · \(day)" }
        return [title.isSeries ? JournalText.number(title.events[0]) : title.events[0].year.map(String.init), day].compactMap { $0 }.joined(separator: " · ")
    }
}

/// Posters side by side, each with its name; the row scrolls.
struct JournalStrip: View {
    @Environment(\.metrics) private var metrics
    var titles: [JournalTitle]

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(alignment: .top, spacing: 14) {
                ForEach(titles) { JournalTitleCard(title: $0, width: metrics.poster) }
            }
        }
        .scrollClipDisabled()
    }
}

/// One film or series: its poster, stars and every viewing in the figure.
struct JournalTitleView: View {
    @Environment(JournalStore.self) private var store
    @Environment(\.metrics) private var metrics
    var title: JournalTitle
    /// What the page is about when it is not the title itself ("Darálás: …").
    var heading: String?
    var sub: String?

    @State private var deleting: JournalEvent?

    var body: some View {
        if let heading { JournalHeading(title: heading, sub: sub) }
        HStack(alignment: .top, spacing: 18) {
            JournalPoster(event: title.event).frame(width: metrics.regular ? 168 : 116)
            VStack(alignment: .leading, spacing: 8) {
                Text(title.name).font(Theme.display(metrics.regular ? 40 : 30)).foregroundStyle(Theme.plasterBright)
                    .fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                Text(facts).font(.subheadline).foregroundStyle(Theme.muted)
                if !title.isSeries, let e = title.events.first {
                    if store.canRate(e) {
                        JournalStars(rating: store.rating(e), size: 22, hit: metrics.regular ? 44 : 34) { store.rate(e, $0) }
                    } else if store.rating(e) > 0 {
                        JournalStars(rating: store.rating(e), size: 22)
                    }
                }
                if !title.isSeries, let e = title.events.first(where: { $0.itemId != nil }) {
                    Button { store.open(e) } label: { Text(L("Adatlap")).frame(minHeight: 30).padding(.horizontal, 6) }
                        .buttonStyle(.bordered).tint(Theme.plasterBright).font(.subheadline.weight(.semibold))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        VStack(alignment: .leading, spacing: 0) {
            JournalSection(title: L("Nézések"))
            LazyVStack(spacing: 0) {
                ForEach(Array(title.events.enumerated()), id: \.offset) { _, e in row(e) }
            }
        }
        .journalDelete(deleting, isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }))
    }

    private var facts: String {
        let n = title.isSeries ? L("{0} epizód", title.events.count) : L("{0} nézés", title.events.count)
        return [title.isSeries ? nil : title.event.year.map(String.init), n, title.seconds > 0 ? JournalText.duration(title.seconds) : nil]
            .compactMap { $0 }.joined(separator: " · ")
    }

    private func row(_ e: JournalEvent) -> some View {
        let when = "\(JournalText.day(e.date)), \(e.date.formatted(date: .omitted, time: .shortened))"
        let text = VStack(alignment: .leading, spacing: 3) {
            Text(e.isEpisode ? [JournalText.number(e), e.title].compactMap { $0 }.joined(separator: " · ") : when)
                .foregroundStyle(Theme.plaster).lineLimit(2).multilineTextAlignment(.leading)
            if e.isEpisode || e.isManual {
                Text([e.isEpisode ? when : nil, e.isManual ? L("Kézzel felvett") : nil].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(Theme.muted)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
        return HStack(spacing: 10) {
            // a film's page is behind the button above; an episode's behind its own line
            if e.isEpisode && e.itemId != nil {
                Button { store.open(e) } label: {
                    HStack(spacing: 8) { text; Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Theme.muted) }
                }
                .buttonStyle(.plain)
            } else {
                text
            }
            if store.canDelete(e) {
                Button { deleting = e } label: { Image(systemName: "trash").foregroundStyle(Theme.muted).frame(width: 44, height: 44).contentShape(Rectangle()) }
                    .buttonStyle(.plain).accessibilityLabel(L("Nézés törlése"))
            }
        }
        .padding(.vertical, 6)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.rule).frame(height: 1) }
    }
}

extension View {
    /// Asks before a viewing added by hand is deleted.
    func journalDelete(_ e: JournalEvent?, isPresented: Binding<Bool>) -> some View { modifier(JournalDelete(event: e, isPresented: isPresented)) }
}

private struct JournalDelete: ViewModifier {
    @Environment(JournalStore.self) private var store
    var event: JournalEvent?
    @Binding var isPresented: Bool

    func body(content: Content) -> some View {
        content.confirmationDialog(L("Törlöd ezt a kézzel felvett nézést?"), isPresented: $isPresented, titleVisibility: .visible, presenting: event) { e in
            Button(L("Törlés"), role: .destructive) { Task { await store.delete(e) } }
        }
    }
}
