import SwiftUI
import KinoraKit

/// Under a library film's or series' page: the crew by job and the cast (GET /api/items/{id}/people).
/// Shows nothing while it loads and nothing when the server has no people for it, no TMDB key, or is an
/// older server without the endpoint. A tap opens the person in the Felfedezés sheet, where the profile can use it.
struct ItemCastView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.metrics) private var metrics
    var item: Item
    /// Opens a library item from the Felfedezés sheet ("Megnézem").
    var open: (Item) -> Void

    @State private var people: ItemPeople?
    @State private var sheet: SheetStart?

    private struct SheetStart: Identifiable {
        var dest: DiscoverDest
        var id: String { "\(dest)" }
    }

    var body: some View {
        // a stack, not a Group: an empty Group has nothing to hang .task on
        VStack(alignment: .leading, spacing: 18) {
            if let p = people, !p.isEmpty {
                if !p.crew.isEmpty { crew(p) }
                if !p.cast.isEmpty { cast(p.cast) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: item.id) {
            people = nil
            people = try? await model.api { [id = item.id] in try await $0.itemPeople(id) }
        }
        .sheet(item: $sheet) { s in
            DiscoverDetailSheet(start: s.dest, open: { it in sheet = nil; open(it) }, changed: {})
                .environment(model).environment(\.locale, Language.shared.locale)
        }
    }

    private func go(_ p: Credit) {
        if model.canRequest { sheet = SheetStart(dest: .person(id: p.id, name: p.name)) }
    }

    private func crew(_ p: ItemPeople) -> some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 14, verticalSpacing: 8) {
            ForEach(p.crewByRole, id: \.role) { group in
                GridRow {
                    Text(DiscoverLabels.job(group.role)).font(.subheadline).foregroundStyle(Theme.muted)
                    Text(group.people.map(\.name).joined(separator: ", "))
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.plasterBright)
                        .gridColumnAlignment(.leading)
                }
            }
        }
        .padding(.horizontal, metrics.gutter)
    }

    private func cast(_ list: [Credit]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(L("Szereplők")).font(Theme.display(metrics.sectionTitle, weight: .bold))
                .accessibilityAddTraits(.isHeader)
                .padding(.horizontal, metrics.gutter)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 12) {
                    ForEach(list) { p in
                        Button { go(p) } label: {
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
                        .allowsHitTesting(model.canRequest)
                        .pointerLift(cornerRadius: 8)
                        .accessibilityElement(children: .combine)
                    }
                }
                .padding(.horizontal, metrics.gutter)
            }
        }
    }
}
