import SwiftUI
import KinoraKit

/// Napló: what this profile watched, when and how much, for a month, a year or all time.
/// A sheet from the account menu; every figure opens the titles it was counted from, and those still in the
/// library open their detail page.
struct JournalSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var model
    @State private var store: JournalStore?

    var body: some View {
        Group {
            if let store {
                JournalStack(store: store) { dismiss() }
            } else {
                Theme.black.ignoresSafeArea()
            }
        }
        .onAppear { if store == nil { store = JournalStore(model: model) } }
        .onDisappear { model.journalStart = nil; model.journalOpenRecap = nil }
    }
}

private struct JournalStack: View {
    @Bindable var store: JournalStore
    var close: () -> Void

    var body: some View {
        NavigationStack(path: $store.path) {
            JournalView()
                .browseDestinations()
                .navigationDestination(for: JournalRoute.self) { route in
                    switch route {
                    case .facet(let f): JournalFacetPage(facet: f)
                    case .titles(let p): JournalTitlesPage(page: p)
                    }
                }
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button(L("Bezárás"), action: close) } }
        }
        .environment(store)
        .onChange(of: store.path.count) { store.pathChanged() }
        .alert(L("Nem sikerült"), isPresented: Binding(get: { store.actionError != nil }, set: { if !$0 { store.actionError = nil } })) {
            Button(L("Rendben"), role: .cancel) {}
        } message: {
            Text(store.actionError ?? "")
        }
    }
}

/// The Napló's own screen: four parts under one bar, each about the chosen period.
struct JournalView: View {
    @Environment(AppModel.self) private var model
    @Environment(JournalStore.self) private var store
    @Environment(\.metrics) private var metrics
    @State private var addingViewing = false

    var body: some View {
        @Bindable var store = store
        JournalScroll {
            header
            if let s = store.summary, let f = store.facets {
                Group { part(s, f) }
                    .opacity(store.isStale ? 0.4 : 1)
                    .disabled(store.isStale)
            } else {
                LoadingState(error: store.error) { store.retry() }
            }
        }
        // each part keeps its own place on the page
        .id(store.part)
        .safeAreaInset(edge: .top, spacing: 0) { tabs }
        .navigationTitle(L("Napló"))
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                if store.canEdit {
                    Button { addingViewing = true } label: { Label(L("Nézés hozzáadása"), systemImage: "plus") }
                }
                if let s = store.summary, !s.isEmpty, !store.isStale { share(s) }
            }
        }
        .fullScreenCover(item: $store.recap) { recap in
            JournalRecapView(recap: recap) { await store.renderCard(recap.summary, lead: JournalRecapView.span(recap)) }
                .sheetEnvironment(model)
        }
        .sheet(isPresented: $addingViewing) { JournalAddViewingSheet { Task { await store.load() } }.sheetEnvironment(model) }
        .refreshable { await store.load() }
        .task(id: store.period) { await store.load() }
    }

    @ViewBuilder private func part(_ s: JournalSummary, _ f: JournalFacets) -> some View {
        switch store.part {
        case .goals: JournalGoalsPart(summary: s)
        case .log where !s.isEmpty || !store.abandoned.isEmpty: JournalLogPart()
        case .overview where !s.isEmpty: JournalOverviewPart(summary: s, facets: f)
        case .stats where !s.isEmpty: JournalStatsPart(facets: f, summary: s)
        default:
            ContentUnavailableView(L("Ebben az időszakban még nincs megnézett film vagy epizód."), systemImage: "film.stack",
                                   description: Text(L("Amit végignézel (vagy megnézettnek jelölsz), itt jelenik meg.")))
        }
    }

    @ViewBuilder private func share(_ s: JournalSummary) -> some View {
        if let card = store.card {
            ShareLink(item: card, message: Text(store.shareText(s)), preview: SharePreview(L("Napló"), image: card)) {
                Label(L("Megosztás"), systemImage: "square.and.arrow.up")
            }
        } else {
            ShareLink(item: store.shareText(s)) { Label(L("Megosztás"), systemImage: "square.and.arrow.up") }
        }
    }

    // MARK: - parts and period

    /// The parts, always in reach under the bar. They scroll sideways where the names do not fit.
    private var tabs: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 0) { ForEach(store.parts, id: \.self) { tab($0, fill: true) } }
                .frame(maxWidth: metrics.readableWidth)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 0) { ForEach(store.parts, id: \.self) { tab($0, fill: false) } }
            }
        }
        .frame(maxWidth: .infinity)
        .background(Theme.black)
        .overlay(alignment: .bottom) { Rectangle().fill(Theme.rule).frame(height: 1) }
        .accessibilityElement(children: .contain)
    }

    private func tab(_ p: JournalStore.Part, fill: Bool) -> some View {
        let on = p == store.part
        return Button { store.part = p } label: {
            Text(Self.partName(p))
                .font(.subheadline.weight(on ? .semibold : .regular))
                .foregroundStyle(on ? Theme.amber : Theme.plaster)
                .lineLimit(1).fixedSize()
                .padding(.horizontal, 12)
                .frame(maxWidth: fill ? .infinity : nil, minHeight: 44)
                .overlay(alignment: .bottom) { if on { Rectangle().fill(Theme.amber).frame(height: 2) } }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// The period as the page's title, which is also where it is changed.
    private var header: some View {
        Menu {
            Picker(L("Időszak"), selection: Binding(get: { store.period }, set: { store.period = $0 })) {
                ForEach(JournalPeriod.allCases) { Text(Self.periodName($0)).tag($0) }
            }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(Self.periodLead(store.period)).font(Theme.display(metrics.regular ? 56 : 44)).foregroundStyle(Theme.plasterBright)
                    .lineLimit(1).minimumScaleFactor(0.6)
                Image(systemName: "chevron.down").font(.headline.weight(.bold)).foregroundStyle(Theme.amber)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(L("Időszak")): \(Self.periodName(store.period))")
        .accessibilityAddTraits(.isHeader)
    }

    // MARK: - names

    static func partName(_ p: JournalStore.Part) -> String {
        switch p {
        case .overview: L("Áttekintés")
        case .log: L("Nézések")
        case .stats: L("Statisztika")
        case .goals: L("Célok")
        }
    }

    static func periodName(_ p: JournalPeriod) -> String {
        switch p {
        case .month: L("Ez a hónap")
        case .year: L("Idén")
        case .lastYear: L("Tavaly")
        case .all: L("Kezdettől")
        }
    }

    static func periodLead(_ p: JournalPeriod) -> String {
        switch p {
        case .month: Date().formatted(.dateTime.year().month(.wide))
        case .year: String(Calendar.current.component(.year, from: Date()))
        case .lastYear: String(Calendar.current.component(.year, from: Date()) - 1)
        case .all: L("Kezdettől")
        }
    }

    /// 0 = Monday.
    static func weekdayName(_ i: Int, short: Bool = false) -> String {
        let monday = Calendar.current.date(from: DateComponents(year: 2024, month: 1, day: 1 + i))! // 2024-01-01 was a Monday
        return monday.formatted(.dateTime.weekday(short ? .abbreviated : .wide))
    }
}

/// The poster of a viewing's film or series, or its title on a quiet card when the item is gone.
struct JournalArtwork: View {
    @Environment(AppModel.self) private var model
    var imageId: Int?
    var title: String
    @State private var image: UIImage?

    var body: some View {
        Rectangle()
            .fill(Theme.panel)
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                } else {
                    // Too narrow for the title to wrap at word boundaries: show its first letter instead.
                    GeometryReader { geo in
                        let narrow = geo.size.width < 60
                        Text(narrow ? String(title.prefix(1)) : title)
                            .font(Theme.display(narrow ? 22 : 18, weight: .bold))
                            .foregroundStyle(Theme.plaster.opacity(narrow ? 0.6 : 0.85))
                            .multilineTextAlignment(.center)
                            .lineLimit(3)
                            .minimumScaleFactor(0.6)
                            .padding(narrow ? 4 : 10)
                            .frame(width: geo.size.width, height: geo.size.height)
                    }
                }
            }
            .clipped()
            .accessibilityHidden(true)
            .task(id: imageId) {
                guard let id = imageId, let client = model.client, let server = model.server?.id else { return }
                if let hit = ArtworkCache.shared.cached(server: server, id: id, kind: .poster) { image = hit; return }
                image = await ArtworkCache.shared.load(client: client, server: server, id: id, kind: .poster)
            }
    }
}
