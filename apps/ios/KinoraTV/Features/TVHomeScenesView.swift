import SwiftUI
import KinoraKit

/// Beállítások → Otthon-jelenetek on the Apple TV: which Home app scene runs at the start,
/// pause and end of playback, and whether only when it's dark (or light) outside, like the Home app's
/// Sunset/Sunrise condition. Same logic and storage as the iPhone app (HomeScenes).
struct TVHomeScenesView: View {
    @State private var homes = HomeScenes.shared
    @State private var picks: [HomeScenes.Moment: UUID] = [:]
    @State private var conditions: [HomeScenes.Moment: DaylightCondition] = [:]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Text(L("Otthon-jelenetek")).font(.title2).padding(.bottom, 20)
                if homes.denied {
                    Text(L("A Kinora nem férhet hozzá az Otthonhoz. Engedélyezd a Beállítások → Adatvédelem → HomeKit menüben."))
                        .foregroundStyle(Theme.muted)
                } else if !homes.loaded {
                    ProgressView().frame(maxWidth: .infinity)
                } else if homes.scenes.isEmpty {
                    Text(L("Még nincs jeleneted. Az Otthon appban hozz létre egyet (például „Mozi”: lámpák le, TV be), aztán itt kiválaszthatod."))
                        .foregroundStyle(Theme.muted)
                } else {
                    TVSunCard()
                    ForEach(HomeScenes.Moment.allCases) { moment in
                        TVHeading(text: moment.label).padding(.top, 30)
                        ScrollView(.horizontal) {
                            HStack(spacing: 20) {
                                pill(L("Semmi"), id: nil, moment: moment)
                                ForEach(homes.scenes) { scene in
                                    pill(multipleHomes ? "\(scene.name) · \(scene.home)" : scene.name, id: scene.id, moment: moment)
                                }
                            }
                            .padding(.vertical, 20)
                        }
                        .scrollClipDisabled()
                        .focusSection()
                        if picks[moment] != nil {
                            TVSceneCondition(condition: conditionBinding(moment))
                        }
                    }
                    Text(L("A szünet jelenete pár másodperc után fut le, hogy egy tekerés ne kapcsolja fel a lámpákat. Részek között, automatikus továbblépésnél nem fut semmi. Csak ezen a készüléken érvényes."))
                        .font(.caption).foregroundStyle(Theme.muted).padding(.top, 20)
                }
            }
            .frame(maxWidth: 1400, alignment: .leading)
            .padding(80)
        }
        .background(Theme.black)
        .onAppear {
            homes.connect()
            for m in HomeScenes.Moment.allCases {
                picks[m] = homes.scene(for: m)
                conditions[m] = homes.condition(for: m)
            }
        }
    }

    private var multipleHomes: Bool { Set(homes.scenes.map(\.home)).count > 1 }

    private func pill(_ title: String, id: UUID?, moment: HomeScenes.Moment) -> some View {
        Button(title) {
            picks[moment] = id
            homes.setScene(id, for: moment)
        }
        .buttonStyle(TVPillStyle(selected: picks[moment] == id))
    }

    private func conditionBinding(_ moment: HomeScenes.Moment) -> Binding<DaylightCondition> {
        Binding(get: { conditions[moment] ?? .always }, set: { conditions[moment] = $0; homes.setCondition($0, for: moment) })
    }
}

/// When a scene runs: any time, only when it's dark, only when it's light; with an offset to sunset and sunrise
/// and the times it comes to today.
private struct TVSceneCondition: View {
    @Binding var condition: DaylightCondition
    @State private var homes = HomeScenes.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            row(L("Mikor fusson?")) {
                ForEach(DaylightCondition.Rule.allCases) { rule in
                    Button { condition.rule = rule } label: { Label(label(rule), systemImage: icon(rule)) }
                        .buttonStyle(TVPillStyle(selected: condition.rule == rule))
                }
            }
            if condition.rule != .always {
                row(L("Eltolás")) {
                    ForEach(DaylightCondition.offsets, id: \.self) { m in
                        Button(offsetLabel(m)) { condition.offset = m }
                            .buttonStyle(TVPillStyle(selected: condition.offset == m))
                    }
                }
                Label(summary, systemImage: condition.rule == .dark ? "moon.stars" : "sun.max")
                    .font(.callout).foregroundStyle(Theme.muted)
                    .padding(.leading, 6)
            }
        }
        .padding(.leading, 30)
        .overlay(alignment: .leading) { Capsule().fill(Theme.raised).frame(width: 4) }
        .animation(.easeOut(duration: 0.2), value: condition.rule)
    }

    private func row<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        HStack(spacing: 24) {
            Text(title).font(.callout).foregroundStyle(Theme.muted).frame(width: 200, alignment: .leading)
            ScrollView(.horizontal) {
                HStack(spacing: 20) { content() }.padding(.vertical, 16)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }

    private func label(_ rule: DaylightCondition.Rule) -> String {
        switch rule {
        case .always: L("Bármikor")
        case .dark: L("Csak ha sötét van")
        case .light: L("Csak ha világos van")
        }
    }

    private func icon(_ rule: DaylightCondition.Rule) -> String {
        switch rule {
        case .always: "clock"
        case .dark: "moon.stars.fill"
        case .light: "sun.max.fill"
        }
    }

    private func offsetLabel(_ m: Int) -> String {
        if m == 0 { return L("Pontosan") }
        let sign = m > 0 ? "+" : "−"
        return sign + (abs(m) % 60 == 0 ? L("{0} óra", abs(m) / 60) : L("{0} perc", abs(m)))
    }

    /// "Counts as dark: after 16:23 and before 06:56", today's times with the offset.
    private var summary: String {
        _ = homes.placeVersion
        let today = SunTimes.today(place: homes.place.place)
        guard let rise = today.sunrise, let set = today.sunset else {
            let dark = SunTimes.isDark(at: Date(), place: homes.place.place)
            return dark ? L("Ma egész nap sötét van.") : L("Ma nem megy le a nap.")
        }
        let shift = Double(condition.offset) * 60
        let after = clock(set.addingTimeInterval(shift)), before = clock(rise.addingTimeInterval(-shift))
        return condition.rule == .dark
            ? L("Sötétnek számít: {0} után és {1} előtt", after, before)
            : L("Világosnak számít: {0} és {1} között", before, after)
    }
}

/// Today's sunrise and sunset at the chosen place, whether it's dark now, and where the place comes from.
private struct TVSunCard: View {
    @State private var homes = HomeScenes.shared
    @State private var now = Date()

    var body: some View {
        let _ = homes.placeVersion
        let place = homes.place
        let today = SunTimes.today(now, place: place.place)
        let dark = SunTimes.isDark(at: now, place: place.place)
        VStack(alignment: .leading, spacing: 26) {
            HStack(alignment: .center, spacing: 44) {
                sunTime(L("Napkelte"), today.sunrise, icon: "sunrise.fill")
                sunTime(L("Napnyugta"), today.sunset, icon: "sunset.fill")
                Rectangle().fill(Theme.raised).frame(width: 2, height: 70)
                Label(dark ? L("Most sötét van") : L("Most világos van"), systemImage: dark ? "moon.stars.fill" : "sun.max.fill")
                    .font(.headline).foregroundStyle(Theme.plasterBright)
                    .lineLimit(1).fixedSize()
            }
            HStack(spacing: 24) {
                Label(L("Hely: {0}", placeLabel(place)), systemImage: "mappin.and.ellipse")
                    .font(.callout).foregroundStyle(Theme.muted)
                    .lineLimit(1).truncationMode(.middle)
                Spacer(minLength: 10)
                NavigationLink { TVSunPlaceView() } label: { Label(L("Hely módosítása"), systemImage: "location") }
                    .buttonStyle(TVPillStyle())
                    .fixedSize()
            }
        }
        .padding(36)
        .background(Theme.panel, in: .rect(cornerRadius: 24))
        .focusSection()
        // the "now" line turns over at sunset while the screen is open
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                now = Date()
            }
        }
    }

    private func sunTime(_ title: String, _ date: Date?, icon: String) -> some View {
        HStack(spacing: 18) {
            Image(systemName: icon).symbolRenderingMode(.multicolor).font(.system(size: 44))
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.callout).foregroundStyle(Theme.muted).lineLimit(1)
                Text(date.map(clock) ?? "–").font(.system(size: 40, weight: .semibold).monospacedDigit())
                    .foregroundStyle(Theme.plasterBright).lineLimit(1)
            }
        }
        .fixedSize()
        .accessibilityElement(children: .combine)
    }
}

/// Where the sun times are worked out for: this Apple TV's location, or a city.
private struct TVSunPlaceView: View {
    @State private var homes = HomeScenes.shared
    @State private var device = TVDeviceLocation.shared

    var body: some View {
        let _ = homes.placeVersion
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text(L("Hely a napnyugtához")).font(.title2).padding(.bottom, 10)
                Text(L("A napnyugtát és a napkeltét a Kinora a készüléken számolja ki, internet nélkül. Elég a város: néhány kilométer egy-két perc eltérést jelent."))
                    .font(.callout).foregroundStyle(Theme.muted).padding(.bottom, 20)

                Button {
                    homes.city = nil
                    device.locate()
                } label: {
                    Label {
                        HStack {
                            Text(L("Automatikus: az Apple TV helye"))
                            Spacer()
                            if device.state == .locating { ProgressView() }
                            else if homes.city == nil { Image(systemName: "checkmark") }
                        }
                    } icon: { Image(systemName: "location.fill") }
                }
                .buttonStyle(TVRowStyle())
                switch device.state {
                case .denied:
                    Text(L("A Kinora nem férhet hozzá a helyhez. Engedélyezd a Beállítások → Adatvédelem → Helymeghatározás menüben, vagy válassz egy várost."))
                        .font(.callout).foregroundStyle(Theme.muted)
                case .failed:
                    Text(L("Nem sikerült megtalálni a helyet. Válassz egy várost."))
                        .font(.callout).foregroundStyle(Theme.muted)
                default:
                    if homes.city == nil {
                        Text(L("Hely: {0}", placeLabel(homes.place))).font(.callout).foregroundStyle(Theme.muted)
                    }
                }

                TVHeading(text: L("Város")).padding(.top, 30)
                ForEach(SunPlace.cities) { city in
                    Button {
                        homes.city = city.name
                    } label: {
                        Label {
                            HStack {
                                Text(city.name)
                                Spacer()
                                if homes.city == city.name { Image(systemName: "checkmark") }
                            }
                        } icon: { Image(systemName: "building.2") }
                    }
                    .buttonStyle(TVRowStyle())
                }
            }
            .frame(maxWidth: 1100, alignment: .leading)
            .padding(80)
        }
        .background(Theme.black)
    }
}

/// "Budapest · by time zone", "This Apple TV (47.50°, 19.04°)"…
@MainActor
private func placeLabel(_ place: (place: SunPlace, source: HomeScenes.PlaceSource)) -> String {
    let p = place.place
    switch place.source {
    case .city: return p.name
    case .device:
        let f = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(2)).locale(Language.shared.locale)
        return L("ez az Apple TV ({0}°, {1}°)", p.latitude.formatted(f), p.longitude.formatted(f))
    case .timeZone: return L("{0} · időzóna alapján", p.name)
    case .estimated: return L("{0} · becsült, időzóna alapján", p.name)
    }
}

/// 16:23 in the app's language.
private func clock(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(Language.shared.locale))
}
