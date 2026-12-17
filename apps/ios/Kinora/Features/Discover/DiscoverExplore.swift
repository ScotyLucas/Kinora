import SwiftUI
import KinoraKit

// Felfedezés, going deeper (the web page's person and collection pages, and a title's lower half):
// cast and crew, studios and keywords, the collection, what to watch after it; a person's filmography;
// a film collection with "ask for the missing ones"; and on a library film's page the collection it is in.

// MARK: - hiding what the profile has or has seen

/// "Hide what I have or have seen", kept per profile on this device (the web page keeps it per browser).
@MainActor enum DiscoverHide {
    private static func key(_ model: AppModel) -> String { "discover.hide.\(model.me?.profile?.id ?? 0)" }
    static func get(_ model: AppModel) -> Bool { UserDefaults.standard.bool(forKey: key(model)) }
    static func set(_ on: Bool, _ model: AppModel) { UserDefaults.standard.set(on, forKey: key(model)) }
}

// MARK: - labels

enum DiscoverLabels {
    /// A crew job as TMDB names it, in the app's language.
    static func job(_ role: String) -> String {
        role.components(separatedBy: " · ").map { r -> String in
            switch r {
            case "Director": L("Rendező")
            case "Screenplay": L("Forgatókönyv")
            case "Writer": L("Író")
            case "Novel": L("Regény")
            case "Creator": L("Alkotó")
            case "Original Music Composer": L("Zene")
            case "Director of Photography": L("Operatőr")
            case "Producer", "Executive Producer": L("Producer")
            case "Editor": L("Vágó")
            default: r
            }
        }.joined(separator: " · ")
    }

    static func department(_ d: String?) -> String? {
        switch d {
        case nil, "": nil
        case "Acting": L("Színész")
        case "Directing": L("Rendező")
        case "Writing": L("Író")
        case "Production": L("Producer")
        case "Sound": L("Zene")
        case "Camera": L("Operatőr")
        case "Editing": L("Vágó")
        case "Creator": L("Alkotó")
        default: d
        }
    }

    static func initials(_ name: String) -> String {
        name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    }

    static func date(_ s: String?) -> String? {
        guard let d = DiscoverPerson.day(s) else { return nil }
        return d.formatted(Date.FormatStyle(date: .long, time: .omitted, timeZone: TimeZone(identifier: "UTC")!).locale(Language.shared.locale))
    }
}

// MARK: - pieces

/// A person's photo, or their initials on a designed ground when TMDB has none.
struct PersonFace: View {
    var url: String?
    var name: String

    var body: some View {
        Color.clear
            .aspectRatio(2 / 3, contentMode: .fit)
            .overlay {
                AsyncImage(url: url.flatMap(URL.init(string:))) { img in
                    img.resizable().scaledToFill()
                } placeholder: {
                    ZStack {
                        Theme.raised
                        Text(DiscoverLabels.initials(name))
                            .font(Theme.display(22, weight: .bold))
                            .foregroundStyle(Theme.muted)
                    }
                }
            }
            .clipShape(.rect(cornerRadius: 8))
            .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.rule) }
            .accessibilityHidden(true)
    }
}

/// A heading of the lower half of a Felfedezés page.
private struct SectionTitle: View {
    var text: String
    var body: some View {
        Text(text).font(.headline).foregroundStyle(Theme.plasterBright).accessibilityAddTraits(.isHeader)
    }
}

/// Chips that wrap onto the next line.
struct WrapLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = rows(width: proposal.width ?? .infinity, subviews)
        let h = rows.map { $0.map { subviews[$0].sizeThatFits(.unspecified).height }.max() ?? 0 }
        let w = rows.map { r in r.map { subviews[$0].sizeThatFits(.unspecified).width }.reduce(0, +) + spacing * CGFloat(max(r.count - 1, 0)) }
        return CGSize(width: proposal.width ?? (w.max() ?? 0), height: h.reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(width: bounds.width, subviews) {
            var x = bounds.minX
            let h = row.map { subviews[$0].sizeThatFits(.unspecified).height }.max() ?? 0
            for i in row {
                let s = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y + (h - s.height) / 2), proposal: ProposedViewSize(s))
                x += s.width + spacing
            }
            y += h + spacing
        }
    }

    private func rows(width: CGFloat, _ subviews: Subviews) -> [[Int]] {
        var rows: [[Int]] = [[]]
        var x: CGFloat = 0
        for i in subviews.indices {
            let w = subviews[i].sizeThatFits(.unspecified).width
            if x > 0 && x + w > width { rows.append([]); x = 0 }
            rows[rows.count - 1].append(i)
            x += w + spacing
        }
        return rows
    }
}

/// A keyword, studio or network; tapping it lists its titles in the Felfedezés.
private struct TagChip: View {
    var tag: DiscoverTag
    var action: (() -> Void)?

    var body: some View {
        if let action {
            Button(action: action) { label(chevron: true) }
                .buttonStyle(.plain)
                .accessibilityHint(L("A címei a Felfedezésben"))
        } else {
            label(chevron: false)
        }
    }

    private func label(chevron: Bool) -> some View {
        HStack(spacing: 6) {
            if let logo = tag.logo, let url = URL(string: logo) {
                AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { Color.clear }
                    .frame(width: 34, height: 16)
                    .accessibilityHidden(true)
            }
            Text(tag.name).lineLimit(1)
            if chevron { Image(systemName: "chevron.right").font(.caption2.weight(.bold)).foregroundStyle(Theme.muted) }
        }
        .font(.subheadline)
        .foregroundStyle(Theme.plaster)
        .padding(.horizontal, 12)
        .frame(minHeight: 36)
        .background(Theme.raised, in: .capsule)
        .overlay { Capsule().strokeBorder(Theme.rule) }
        .contentShape(.capsule)
    }
}

/// A row of TMDB titles; a tap opens one in the sheet.
private struct DiscoverRow: View {
    var items: [DiscoverItem]
    var width: CGFloat = 112
    var tap: (DiscoverItem) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(alignment: .top, spacing: 12) {
                ForEach(items, id: \.key) { it in
                    Button { tap(it) } label: { DiscoverCard(item: it) }
                        .buttonStyle(.plain)
                        .frame(width: width)
                }
            }
        }
    }
}

// MARK: - a title's lower half

/// Under a title's Felfedezés page: crew, cast, collection, studios and keywords, and what to watch after it.
struct DiscoverExtrasView: View {
    @Environment(AppModel.self) private var model
    var item: DiscoverItem
    var nav: DiscoverNav

    @State private var extras: DiscoverExtras?
    @State private var loaded = false

    var body: some View {
        Group {
            if let x = extras, !x.isEmpty {
                content(x).transition(.opacity)
            } else if !loaded {
                // Keeps the page from jumping: the place of the cast row while it loads.
                HStack(spacing: 12) {
                    ForEach(0..<4, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 8).fill(Theme.raised).frame(width: 84, height: 126)
                    }
                }
                .accessibilityHidden(true)
            }
        }
        .animation(.easeOut(duration: 0.2), value: loaded)
        .task(id: item.key) {
            extras = try? await model.api { [id = item.id, s = item.isSeries] in try await $0.discoverExtras(id, series: s) }
            loaded = true
        }
    }

    @ViewBuilder private func content(_ x: DiscoverExtras) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            if !x.crew.isEmpty { crew(x) }
            if !x.cast.isEmpty { cast(x.cast) }
            if let c = x.collection, !item.isSeries { collectionBanner(c) }
            tags(x)
            let more = DiscoverHide.get(model) ? x.recommended.filter(\.isNew) : x.recommended
            if !more.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    SectionTitle(text: L("Ha ez tetszett"))
                    DiscoverRow(items: more) { nav.push(.title($0)) }
                }
            }
        }
    }

    private func crew(_ x: DiscoverExtras) -> some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 14, verticalSpacing: 8) {
            ForEach(x.crewByRole, id: \.role) { group in
                GridRow {
                    Text(DiscoverLabels.job(group.role)).font(.subheadline).foregroundStyle(Theme.muted)
                    WrapLayout(spacing: 4) {
                        ForEach(Array(group.people.enumerated()), id: \.element.id) { i, p in
                            Button { nav.push(.person(id: p.id, name: p.name)) } label: {
                                Text(p.name + (i < group.people.count - 1 ? "," : ""))
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Theme.plasterBright)
                                    .underline(color: Theme.rule)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .gridColumnAlignment(.leading)
                }
            }
        }
    }

    private func cast(_ people: [Credit]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionTitle(text: L("Szereplők"))
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 12) {
                    ForEach(people) { p in
                        Button { nav.push(.person(id: p.id, name: p.name)) } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                PersonFace(url: p.photo, name: p.name)
                                Text(p.name).font(.caption.weight(.semibold)).foregroundStyle(Theme.plasterBright).lineLimit(2)
                                if let r = p.role, !r.isEmpty {
                                    Text(r).font(.caption2).foregroundStyle(Theme.muted).lineLimit(2)
                                }
                            }
                            .frame(width: 84, alignment: .leading)
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .pointerLift(cornerRadius: 8)
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }

    private func collectionBanner(_ c: CollectionRef) -> some View {
        Button { nav.push(.collection(id: c.id, name: c.name)) } label: {
            ZStack(alignment: .bottomLeading) {
                Color.clear.frame(height: 110)
                    .background {
                        AsyncImage(url: (c.backdrop ?? c.poster).flatMap(URL.init(string:))) { $0.resizable().scaledToFill() } placeholder: { Theme.raised }
                    }
                    .overlay { LinearGradient(colors: [Theme.black.opacity(0.1), Theme.black.opacity(0.85)], startPoint: .top, endPoint: .bottom) }
                    .clipped()
                HStack(alignment: .lastTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(L("A gyűjtemény része")).font(.caption).foregroundStyle(Theme.plaster)
                        Text(c.name).font(Theme.display(20, weight: .bold)).foregroundStyle(Theme.plasterBright).lineLimit(2)
                    }
                    Spacer(minLength: 8)
                    Label(L("Az összes rész"), systemImage: "chevron.right")
                        .labelStyle(.titleAndTrailingIcon)
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.amber)
                }
                .padding(14)
            }
            .clipShape(.rect(cornerRadius: 10))
            .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(Theme.rule) }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .pointerLift(cornerRadius: 10)
    }

    @ViewBuilder private func tags(_ x: DiscoverExtras) -> some View {
        let makers: [(DiscoverTag, DiscoverFilter.TagKind)] = x.networks.map { ($0, .network) } + x.studios.map { ($0, .studio) }
        if !makers.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                SectionTitle(text: item.isSeries ? L("Csatorna, gyártó") : L("Gyártó"))
                WrapLayout {
                    ForEach(makers, id: \.0.id) { t, kind in
                        TagChip(tag: t, action: nav.filterTag.map { f in { f(.init(kind: kind, id: t.id, name: t.name), item.isSeries) } })
                    }
                }
            }
        }
        if !x.keywords.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                SectionTitle(text: L("Kulcsszavak"))
                WrapLayout {
                    ForEach(x.keywords) { t in
                        TagChip(tag: t, action: nav.filterTag.map { f in { f(.init(kind: .keyword, id: t.id, name: t.name), item.isSeries) } })
                    }
                }
            }
        }
    }
}

private struct TitleAndTrailingIcon: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 4) { configuration.title; configuration.icon.font(.caption.weight(.bold)) }
    }
}

private extension LabelStyle where Self == TitleAndTrailingIcon {
    static var titleAndTrailingIcon: TitleAndTrailingIcon { .init() }
}

// MARK: - a person

/// A person's page: who they are, and everything they were in or made, newest first.
struct DiscoverPersonPage: View {
    enum Show: Hashable { case all, movies, series }

    @Environment(AppModel.self) private var model
    var id: Int
    var name: String
    var nav: DiscoverNav
    var root = false

    @State private var person: DiscoverPerson?
    @State private var error: String?
    @State private var show = Show.all
    @State private var bioOpen = false
    @State private var hide = false

    var body: some View {
        ScrollView {
            if let p = person {
                content(p)
                    .frame(maxWidth: 700, alignment: .leading)
                    .padding(.horizontal, Platform.isMac ? 40 : 20)
                    .padding(.vertical, 20)
                    .frame(maxWidth: .infinity)
            } else {
                LoadingState(error: error) { Task { await load() } }
            }
        }
        .kinoraScreen()
        .navigationTitle(name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { CloseButton(root: root, close: nav.close) }
        .task { hide = DiscoverHide.get(model); if person == nil { await load() } }
    }

    private func content(_ p: DiscoverPerson) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            header(p)
            if p.credits.count > 12 && p.knownFor.count > 3 {
                VStack(alignment: .leading, spacing: 10) {
                    SectionTitle(text: L("Legismertebb munkái"))
                    DiscoverRow(items: p.knownFor) { nav.push(.title($0)) }
                }
            }
            filmography(p)
        }
    }

    private func header(_ p: DiscoverPerson) -> some View {
        HStack(alignment: .top, spacing: 16) {
            PersonFace(url: p.photo, name: p.name).frame(width: Platform.isMac ? 150 : 112)
            VStack(alignment: .leading, spacing: 6) {
                if let d = DiscoverLabels.department(p.department) {
                    Text(d.uppercased()).font(.caption.weight(.semibold)).foregroundStyle(Theme.muted)
                }
                Text(p.name).font(Theme.display(Platform.isMac ? 34 : 28)).foregroundStyle(Theme.plasterBright)
                    .fixedSize(horizontal: false, vertical: true)
                ForEach(facts(p), id: \.self) { Text($0).font(.subheadline).foregroundStyle(Theme.plaster) }
                if let bio = p.bio, !bio.isEmpty {
                    Text(bio).font(.callout).foregroundStyle(Theme.plaster)
                        .lineLimit(bioOpen ? nil : 5)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 4)
                    if bio.count > 280 {
                        Button(bioOpen ? L("Kevesebb") : L("Bővebben")) { withAnimation(.easeOut(duration: 0.2)) { bioOpen.toggle() } }
                            .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.amber).buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func facts(_ p: DiscoverPerson) -> [String] {
        var out: [String] = []
        if let b = DiscoverLabels.date(p.born) {
            let age = p.died == nil ? p.age().map { " (" + L("{0} éves", $0) + ")" } ?? "" : ""
            out.append(L("Született: {0}", b) + age)
        }
        if let d = DiscoverLabels.date(p.died) {
            out.append(L("Elhunyt: {0}", d) + (p.age().map { " (" + L("{0} évesen", $0) + ")" } ?? ""))
        }
        if let place = p.place, !place.isEmpty { out.append(place) }
        return out
    }

    @ViewBuilder private func filmography(_ p: DiscoverPerson) -> some View {
        let movies = p.credits.filter { !$0.isSeries }, series = p.credits.filter(\.isSeries)
        let picked = show == .movies ? movies : show == .series ? series : p.credits
        let list = hide ? picked.filter(\.isNew) : picked
        VStack(alignment: .leading, spacing: 14) {
            SectionTitle(text: L("Filmográfia"))
            if !movies.isEmpty && !series.isEmpty {
                Picker(L("Filmográfia"), selection: $show) {
                    Text(L("Mind ({0})", p.credits.count)).tag(Show.all)
                    Text(L("Filmek ({0})", movies.count)).tag(Show.movies)
                    Text(L("Sorozatok ({0})", series.count)).tag(Show.series)
                }
                .pickerStyle(.segmented)
                .frame(maxWidth: 420)
            }
            Toggle(isOn: $hide) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("Elrejtem, ami megvan vagy láttam"))
                    // how many the switch keeps out of sight, so a short list does not look like missing data
                    if hide && list.count < picked.count {
                        Text(L("{0} cím elrejtve", picked.count - list.count)).font(.caption).foregroundStyle(Theme.muted)
                    }
                }
            }
                .font(.subheadline)
                .tint(Theme.amber)
                .onChange(of: hide) { DiscoverHide.set(hide, model); Haptic.select.play() }
            if list.isEmpty {
                Text(L("Nincs itt olyan cím, ami még nincs meg, és amit nem láttál."))
                    .font(.callout).foregroundStyle(Theme.muted).padding(.vertical, 12)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 104, maximum: 150), spacing: 14, alignment: .top)], spacing: 20) {
                    ForEach(list, id: \.key) { it in
                        Button { nav.push(.title(it)) } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                DiscoverCard(item: it)
                                if let r = it.role, !r.isEmpty {
                                    Text(DiscoverLabels.job(r)).font(.caption2).foregroundStyle(Theme.muted).lineLimit(2)
                                }
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .animation(.easeOut(duration: 0.15), value: show)
        .animation(.easeOut(duration: 0.15), value: hide)
    }

    private func load() async {
        error = nil
        do { person = try await model.api { [id] in try await $0.discoverPerson(id) } }
        catch is CancellationError {}
        catch { self.error = error.localizedDescription }
    }
}

/// "Bezárás" on the sheet's first page; on a pushed page the back button holds that place, so an × on the right.
private struct CloseButton: ToolbarContent {
    var root: Bool
    var close: () -> Void

    var body: some ToolbarContent {
        if root {
            ToolbarItem(placement: .cancellationAction) { Button(L("Bezárás"), action: close) }
        } else {
            ToolbarItem(placement: .confirmationAction) {
                Button(action: close) { Image(systemName: "xmark") }.accessibilityLabel(L("Bezárás"))
            }
        }
    }
}

// MARK: - a collection

/// A film collection: its films in order, which the library has, and one button to ask for the rest.
struct DiscoverCollectionPage: View {
    @Environment(AppModel.self) private var model
    var id: Int
    var name: String
    var nav: DiscoverNav
    var root = false

    @State private var collection: DiscoverCollection?
    @State private var error: String?
    @State private var libraries: [RequestLibraries.Lib]?
    @State private var asking = false
    @State private var progress: (done: Int, of: Int)?
    @State private var result: String?
    @State private var askError: String?

    var body: some View {
        ScrollView {
            if let c = collection {
                VStack(spacing: 0) {
                    hero(c)
                    content(c)
                        .frame(maxWidth: 700, alignment: .leading)
                        .padding(.horizontal, Platform.isMac ? 40 : 20)
                        .padding(.vertical, 20)
                        .frame(maxWidth: .infinity)
                }
            } else {
                LoadingState(error: error) { Task { await load() } }
            }
        }
        .kinoraScreen()
        .navigationTitle(Platform.isMac ? "" : name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { CloseButton(root: root, close: nav.close) }
        .task { if collection == nil { await load() } }
        .confirmationDialog(L("Melyik könyvtárba kerüljenek?"), isPresented: $asking, titleVisibility: .visible) {
            ForEach(libraries ?? []) { lib in
                Button(lib.name) { Task { await askMissing(library: lib.id) } }
            }
        }
    }

    private func hero(_ c: DiscoverCollection) -> some View {
        ZStack(alignment: .bottomLeading) {
            Color.clear.frame(height: Platform.isMac ? 260 : 200)
                .background {
                    AsyncImage(url: (c.backdrop ?? c.poster).flatMap(URL.init(string:))) { $0.resizable().scaledToFill() } placeholder: { Theme.raised }
                }
                .overlay { LinearGradient(colors: [Theme.black.opacity(0), Theme.black.opacity(0.6), Theme.black], startPoint: .top, endPoint: .bottom) }
                .clipped()
            VStack(alignment: .leading, spacing: 4) {
                Text(L("Gyűjtemény").uppercased()).font(.caption.weight(.semibold)).foregroundStyle(Theme.plaster)
                Text(c.name).font(Theme.display(Platform.isMac ? 34 : 28)).foregroundStyle(Theme.plasterBright)
                Text(facts(c)).font(.subheadline).foregroundStyle(Theme.plaster)
            }
            .frame(maxWidth: 700, alignment: .leading)
            .padding(.horizontal, Platform.isMac ? 40 : 20)
            .padding(.bottom, 6)
            .frame(maxWidth: .infinity)
        }
    }

    private func facts(_ c: DiscoverCollection) -> String {
        var parts = [L("{0} film", c.parts.count)]
        if c.have > 0 { parts.append(L("{0} megvan", c.have)) }
        if c.asked > 0 { parts.append(L("{0} kérve", c.asked)) }
        return parts.joined(separator: " · ")
    }

    @ViewBuilder private func content(_ c: DiscoverCollection) -> some View {
        let missing = c.missing()
        VStack(alignment: .leading, spacing: 20) {
            if let o = c.overview, !o.isEmpty {
                Text(o).font(.body).foregroundStyle(Theme.plaster).fixedSize(horizontal: false, vertical: true)
            }
            if let result {
                Label(result, systemImage: "checkmark.circle.fill")
                    .font(.callout.weight(.semibold)).foregroundStyle(Theme.amber)
                    .fixedSize(horizontal: false, vertical: true)
            } else if !missing.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Button { Task { await startAsking() } } label: {
                        Group {
                            if let p = progress { Text(L("Kérés: {0} / {1}…", p.done, p.of)) }
                            else { Text(L("A hiányzók kérése ({0})", missing.count)) }
                        }
                        .font(.body.weight(.semibold))
                        .frame(maxWidth: Platform.isMac ? 320 : .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Theme.amber)
                    .foregroundStyle(Theme.amberInk)
                    .disabled(progress != nil)
                    Text(missing.map(\.title).joined(separator: " · "))
                        .font(.caption).foregroundStyle(Theme.muted)
                    ErrorText(message: askError)
                }
            } else {
                Text(c.have == c.parts.count ? L("Mind megvan a könyvtárban.") : L("Minden megjelent rész megvan vagy kérve van."))
                    .font(.callout).foregroundStyle(Theme.muted)
            }

            SectionTitle(text: L("A gyűjtemény filmjei"))
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 104, maximum: 150), spacing: 14, alignment: .top)], spacing: 20) {
                ForEach(c.parts, id: \.key) { it in
                    Button { nav.push(.title(it)) } label: { DiscoverCard(item: it) }
                        .buttonStyle(.plain)
                }
            }
        }
    }

    private func load() async {
        error = nil
        do { collection = try await model.api { [id] in try await $0.discoverCollection(id) } }
        catch is CancellationError {}
        catch { self.error = error.localizedDescription }
    }

    /// One library: ask at once; several: let the user pick first.
    private func startAsking() async {
        askError = nil
        if libraries == nil { libraries = try? await model.api { try await $0.requestLibraries() }.movies }
        let libs = libraries ?? []
        if libs.isEmpty { askError = L("Nincs filmkönyvtár, ahová kerülhetne."); return }
        if libs.count == 1 { await askMissing(library: libs[0].id) } else { asking = true }
    }

    /// One request after the other, stopping at the first that fails.
    private func askMissing(library: Int) async {
        guard let c = collection else { return }
        let missing = c.missing()
        var pending = 0, done = 0
        progress = (0, missing.count)
        for it in missing {
            do {
                let r = try await model.api { try await $0.requestMovie(it.id, library: library) }
                if r.status == .pending { pending += 1 }
                done += 1
                progress = (done, missing.count)
            } catch {
                askError = error.localizedDescription
                break
            }
        }
        progress = nil
        if done > 0 {
            Haptic.success.play()
            result = pending > 0 ? L("{0} film kérve – jóváhagyásra vár", done) : L("{0} film kérve, a letöltés indul", done)
            nav.changed()
            await load()
        }
    }
}

// MARK: - a library film's collection

/// On a library film's page: the TMDB collection it belongs to, which parts the library has (open them),
/// and the others (ask for them from the Felfedezés).
struct ItemCollectionShelf: View {
    @Environment(AppModel.self) private var model
    @Environment(\.metrics) private var metrics
    var item: Item
    /// Opens a part the library has from the Felfedezés sheet ("Megnézem").
    var open: (Item) -> Void

    @State private var col: ItemTmdbCollection?
    @State private var sheet: SheetStart?

    /// What the Felfedezés sheet opens on.
    struct SheetStart: Identifiable {
        var dest: DiscoverDest
        var id: String { "\(dest)" }
    }

    var body: some View {
        // a stack, not a Group: an empty Group has nothing to hang .task on, so the shelf would never load
        VStack(alignment: .leading, spacing: 0) {
            if let c = col, c.isShown, let parts = c.parts { shelf(c, parts) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: item.id) { await load() }
        .sheet(item: $sheet) { s in
            DiscoverDetailSheet(start: s.dest, open: { it in sheet = nil; open(it) }, changed: { Task { await load() } })
                .environment(model).environment(\.locale, Language.shared.locale)
        }
    }

    private func shelf(_ c: ItemTmdbCollection, _ parts: [ItemTmdbCollection.Part]) -> some View {
        let canAsk = c.canRequest == true && model.canRequest
        return VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(c.name ?? "").font(Theme.display(metrics.sectionTitle, weight: .bold)).accessibilityAddTraits(.isHeader)
                    Text(L("{0} / {1} megvan", c.have ?? 0, parts.count)).font(.subheadline).foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 8)
                if model.canRequest, let id = c.id {
                    // the whole collection, with "ask for the missing ones" when there is something to ask for
                    Button(canAsk && c.missing > 0 ? L("A hiányzók kérése ({0})", c.missing) : L("Az összes rész")) {
                        sheet = SheetStart(dest: .collection(id: id, name: c.name ?? ""))
                    }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Theme.amber)
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, metrics.gutter)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: metrics.spacing) {
                    ForEach(parts) { p in part(p, canAsk: canAsk) }
                }
                .padding(.horizontal, metrics.gutter)
            }
        }
    }

    @ViewBuilder private func part(_ p: ItemTmdbCollection.Part, canAsk: Bool) -> some View {
        let d = Self.discoverItem(p)
        let isThis = p.itemId == item.id
        let card = DiscoverCard(item: d, mark: isThis ? L("Ezt nézed") : nil)
            .overlay(alignment: .top) {
                if isThis {
                    RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.amber, lineWidth: 2)
                        .aspectRatio(2 / 3, contentMode: .fit)
                }
            }
            // Not in the library and nobody asked: dimmed, as on the web page.
            .opacity(p.itemId == nil && p.request == nil ? 0.6 : 1)
            .frame(width: metrics.poster)
        if let id = p.itemId, !isThis {
            NavigationLink(value: Self.item(id, p)) { card }.buttonStyle(.plain)
        } else if p.itemId == nil && canAsk {
            Button { sheet = SheetStart(dest: .title(d)) } label: { card }
                .buttonStyle(.plain)
        } else {
            card
        }
    }

    private static func item(_ id: Int, _ p: ItemTmdbCollection.Part) -> Item {
        var it = Item(id: id, kind: .movie, title: p.title)
        it.year = p.year
        return it
    }

    private static func discoverItem(_ p: ItemTmdbCollection.Part) -> DiscoverItem {
        var d = DiscoverItem(id: p.id, title: p.title, kind: "movie")
        d.year = p.year; d.poster = p.poster; d.itemId = p.itemId; d.request = p.request
        return d
    }

    private func load() async {
        guard item.kind == .movie else { return }
        col = try? await model.api { [id = item.id] in try await $0.itemTmdbCollection(id) }
    }
}
