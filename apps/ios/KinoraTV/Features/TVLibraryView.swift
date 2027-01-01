import SwiftUI
import KinoraKit

/// One library as a wall of posters, with the filters and the order on a panel at the right edge.
struct TVLibraryGrid: View {
    @Environment(AppModel.self) private var model
    /// The same remembered order as on the iPhone.
    @AppStorage("kinora.librarySort") private var savedSort = LibrarySort()
    @State private var browser: LibraryBrowser
    @State private var panel: TVLibraryPanel.Kind?
    @FocusState private var focus: Spot?

    private enum Spot: Hashable { case filters, sort }

    init(library: Library) { _browser = State(initialValue: LibraryBrowser(library: library)) }

    private var query: LibraryQuery { browser.query(savedSort) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 50) {
                header
                if browser.loaded { titles } else {
                    LoadingState(error: browser.error) { Task { await browser.load(query, model) } }
                }
            }
            .padding(80)
        }
        .scrollClipDisabled()
        .background(Theme.black)
        .task(id: query) { await browser.load(query, model) }
        .task { await browser.loadFacets(model) }
        // the pages already loaded are refreshed in place: the card the focus came back to stays
        .onChange(of: model.playbackGeneration) { Task { await browser.load(query, model) } }
        // the grid emptied under the focus (the last title not seen was just watched): the filters take it
        .onChange(of: browser.items.isEmpty) { _, empty in if empty, browser.loaded, panel == nil { focus = .filters } }
        .tvLibraryPanel($panel, browser: browser, model: model)
    }

    private var trulyEmpty: Bool { browser.items.isEmpty && browser.shown?.filter.isEmpty == true }

    // MARK: - header

    private var header: some View {
        VStack(alignment: .leading, spacing: 30) {
            HStack(spacing: 20) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(browser.library.name).font(Theme.display(64)).lineLimit(1).minimumScaleFactor(0.6)
                    if browser.loaded {
                        Text(([browser.countText] + browser.filter.active(browser.facets).map(\.label)).joined(separator: " · "))
                            .font(.headline).foregroundStyle(Theme.muted).lineLimit(1)
                    }
                }
                Spacer(minLength: 40)
                let n = browser.filter.count
                Button { panel = .filters } label: {
                    Label(n > 0 ? L("Szűrők · {0}", n) : L("Szűrők"), systemImage: "line.3.horizontal.decrease")
                }
                .buttonStyle(TVPillStyle(selected: n > 0))
                .focused($focus, equals: .filters)
                let sort = savedSort.usable(in: browser.library)
                Button { panel = .sort } label: { Label(sort.by.label, systemImage: sort.arrow) }
                    .buttonStyle(TVPillStyle())
                    .focused($focus, equals: .sort)
                    .accessibilityLabel(L("Rendezés:") + " " + sort.by.label)
                    .accessibilityValue(sort.directionText)
            }
            .focusSection()
            HStack(spacing: 20) {
                ForEach(LibraryFilter.Watched.allCases) { w in
                    Button(w.label) { browser.filter.watched = w }
                        .buttonStyle(TVPillStyle(selected: w == browser.filter.watched))
                        .accessibilityAddTraits(w == browser.filter.watched ? .isSelected : [])
                }
                Spacer(minLength: 0)
            }
            .focusSection()
        }
    }

    // MARK: - titles

    @ViewBuilder private var titles: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.fixed(250), spacing: 44), count: 6), alignment: .leading, spacing: 60) {
            ForEach(browser.items) { item in
                TVItemCard(item: item)
                    .onAppear { if item.id == browser.items.last?.id { Task { await browser.more(model) } } }
            }
        }
        if browser.loadingMore { ProgressView().frame(maxWidth: .infinity) }
        if let error = browser.error {
            HStack(spacing: 30) {
                TVErrorText(message: error)
                Button {
                    Task { if browser.shown == query { await browser.more(model) } else { await browser.load(query, model) } }
                } label: { Label(L("Újra"), systemImage: "arrow.clockwise") }
                    .buttonStyle(TVPillStyle())
            }
            .focusSection()
        }
        if trulyEmpty {
            ContentUnavailableView(L("Üres könyvtár"), systemImage: "film.stack").padding(.top, 80)
        } else if browser.items.isEmpty {
            VStack(spacing: 24) {
                Image(systemName: "line.3.horizontal.decrease").font(.system(size: 64)).foregroundStyle(Theme.muted)
                Text(L("Nincs találat")).font(Theme.display(44))
                Text(browser.noMatchText).foregroundStyle(Theme.plaster)
                Button(L("Szűrők törlése")) {
                    focus = .filters // this button is about to go
                    browser.filter = LibraryFilter()
                }
                .buttonStyle(TVPillStyle())
                .padding(.top, 10)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 60)
            .focusSection()
        }
    }
}

/// The filters, or the order, of a library: a full-height panel over the dimmed grid, which follows every choice.
/// The choices of one filter are a second cover on top of it: the Menu button then goes one level up by itself
/// (a cover takes that button before `onExitCommand` could), and the focus returns to the row it came from.
struct TVLibraryPanel: View {
    enum Kind: Hashable, Identifiable {
        case filters, sort, options(LibraryFilter.Field)
        var id: Self { self }
    }

    @Environment(AppModel.self) private var model
    @AppStorage("kinora.librarySort") private var savedSort = LibrarySort()
    var browser: LibraryBrowser
    var kind: Kind
    /// The filter whose choices are open on top.
    @State private var open: Kind?
    @State private var shown = false
    @FocusState private var focus: Row?

    private enum Row: Hashable {
        case field(LibraryFilter.Field), favorites, clear
        case choice(LibraryFilter.Choice), sort(ItemSort)
    }

    private var title: String {
        switch kind {
        case .filters: L("Szűrők")
        case .sort: L("Rendezés")
        case .options(let field): field.label
        }
    }

    private var isTop: Bool { if case .options = kind { false } else { true } }

    var body: some View {
        ZStack(alignment: .trailing) {
            Color.black.opacity(isTop && shown ? 0.55 : 0).ignoresSafeArea() // the panel below has dimmed it already
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(title).font(Theme.display(48)).lineLimit(1)
                    Text(browser.countText).font(.headline).monospacedDigit().foregroundStyle(Theme.muted)
                        .opacity(browser.loading ? 0.5 : 1)
                }
                .padding(.horizontal, 50)
                .padding(.top, 70)
                .padding(.bottom, 20)
                ScrollView {
                    VStack(spacing: 14) { rows }
                        .padding(.horizontal, 50)
                        .padding(.vertical, 20)
                }
            }
            .frame(width: 720)
            .frame(maxHeight: .infinity)
            .background(Theme.lacquer)
            .ignoresSafeArea()
            .offset(x: shown ? 0 : 760)
            .focusSection()
        }
        .defaultFocus($focus, firstRow)
        .onAppear { withAnimation(.easeOut(duration: 0.22)) { shown = true } }
        .tvLibraryPanel($open, browser: browser, model: model)
    }

    /// Where the focus starts: on the picked choice, else at the top.
    private var firstRow: Row? {
        switch kind {
        case .filters: return browser.fields.first.map { .field($0) } ?? .favorites
        case .sort: return .sort(savedSort.usable(in: browser.library).by)
        case .options(let field):
            let all = browser.filter.options(field, browser.facets)
            return (all.first { browser.filter.contains($0.choice) } ?? all.first).map { .choice($0.choice) }
        }
    }

    @ViewBuilder private var rows: some View {
        switch kind {
        case .sort:
            let sort = savedSort.usable(in: browser.library)
            ForEach(ItemSort.all(for: browser.library)) { s in
                row(.sort(s), s.label, on: s == sort.by, trailing: s == sort.by ? sort.directionText : nil, icon: s == sort.by ? sort.arrow : nil) {
                    var next = sort
                    next.choose(s) // the current one again turns the order around
                    savedSort = next
                }
            }
        case .options(let field):
            ForEach(browser.filter.options(field, browser.facets)) { o in
                row(.choice(o.choice), o.isAny ? L("Mindegy") : o.label, on: browser.filter.contains(o.choice), trailing: o.count.map(String.init)) {
                    browser.filter.toggle(o.choice)
                }
            }
        case .filters:
            ForEach(browser.fields) { f in
                let picked = browser.filter.picked(f, browser.facets).map(\.label)
                row(.field(f), f.label, trailing: picked.isEmpty ? L("Mindegy") : picked.joined(separator: ", "), lit: !picked.isEmpty, icon: "chevron.right") {
                    open = .options(f)
                }
            }
            let favorites = browser.filter.favorites
            row(.favorites, L("Csak kedvencek"), icon: favorites ? "checkmark" : nil) { browser.filter.toggle(.favorites) }
                .accessibilityAddTraits(favorites ? .isSelected : [])
            if browser.filter.count > 0 {
                row(.clear, L("Szűrők törlése")) {
                    focus = firstRow // this row is about to go
                    browser.filter.clear()
                }
            }
        }
    }

    /// `on` nil: a row without a checkmark.
    private func row(_ id: Row, _ title: String, on: Bool? = nil, trailing: String? = nil, lit: Bool = false, icon: String? = nil,
                     action: @escaping () -> Void) -> some View {
        Button(action: action) { TVPanelRow(title: title, on: on, trailing: trailing, lit: lit, icon: icon) }
            .buttonStyle(TVRowStyle())
            .focused($focus, equals: id)
            .accessibilityAddTraits(on == true ? .isSelected : [])
    }
}

private extension View {
    /// A cover keeps the focus inside, closes with the Menu button and gives the focus back to what opened it.
    func tvLibraryPanel(_ kind: Binding<TVLibraryPanel.Kind?>, browser: LibraryBrowser, model: AppModel) -> some View {
        fullScreenCover(item: kind) { k in
            TVLibraryPanel(browser: browser, kind: k)
                .environment(model)
                .environment(\.locale, Language.shared.locale)
                .presentationBackground(.clear)
        }
        .transaction(value: kind.wrappedValue) { $0.disablesAnimations = true } // the panel slides in by itself, from the right
    }
}

private struct TVPanelRow: View {
    @Environment(\.tvCardFocused) private var focused
    var title: String
    var on: Bool?
    var trailing: String?
    var lit: Bool
    var icon: String?

    var body: some View {
        HStack(spacing: 18) {
            if let on {
                Image(systemName: "checkmark").font(.headline).opacity(on ? 1 : 0).accessibilityHidden(true)
                    .foregroundStyle(focused ? Theme.amberInk : Theme.amber)
            }
            Text(title).lineLimit(1).layoutPriority(1)
            Spacer(minLength: 16)
            if let trailing {
                Text(trailing).lineLimit(1).monospacedDigit()
                    .foregroundStyle(focused ? Theme.amberInk : lit ? Theme.amber : Theme.muted)
            }
            if let icon { Image(systemName: icon).font(.callout).foregroundStyle(focused ? Theme.amberInk : Theme.muted) }
        }
    }
}
