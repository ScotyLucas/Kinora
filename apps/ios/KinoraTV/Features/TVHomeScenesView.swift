import SwiftUI
import KinoraKit

/// Beállítások → Otthon-jelenetek on the Apple TV: today's sun times, then one summary row per moment of playback
/// (start, pause, end). A row opens the moment's own screen: which Home app scene runs, and whether only when it's
/// dark (or light) outside, like the Home app's Sunset/Sunrise condition. Same logic and storage as the iPhone app
/// (HomeScenes).
struct TVHomeScenesView: View {
    @State private var homes = HomeScenes.shared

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
                    TVSunCard().padding(.bottom, 20)
                    ForEach(HomeScenes.Moment.allCases) { moment in
                        NavigationLink { TVSceneMomentView(moment: moment) } label: {
                            Label {
                                HStack(spacing: 20) {
                                    Text(moment.label)
                                    Spacer(minLength: 20)
                                    Text(summary(moment)).opacity(0.75).lineLimit(1)
                                }
                            } icon: { Image(systemName: icon(moment)) }
                        }
                        .buttonStyle(TVRowStyle())
                    }
                    Text(L("A szünet jelenete pár másodperc után fut le, hogy egy tekerés ne kapcsolja fel a lámpákat. Részek között, automatikus továbblépésnél nem fut semmi. Csak ezen a készüléken érvényes."))
                        .font(.caption).foregroundStyle(Theme.muted).padding(.top, 10)
                }
            }
            .frame(maxWidth: 1400, alignment: .leading)
            .padding(80)
        }
        .background(Theme.black)
        .onAppear { homes.connect() }
    }

    /// "Mozi · csak sötétben", or "Semmi".
    private func summary(_ moment: HomeScenes.Moment) -> String {
        guard let id = homes.scene(for: moment) else { return L("Semmi") }
        let name = homes.scenes.first { $0.id == id }?.name ?? "–"
        switch homes.condition(for: moment).rule {
        case .always: return name
        case .dark: return "\(name) · \(L("csak sötétben"))"
        case .light: return "\(name) · \(L("csak világosban"))"
        }
    }

    private func icon(_ moment: HomeScenes.Moment) -> String {
        switch moment {
        case .start: "play.fill"
        case .pause: "pause.fill"
        case .stop: "stop.fill"
        }
    }
}

/// One moment of playback: its scene on the left; on the right when it runs and, unless any time, from when it
/// counts as dark (or light), each choice with the times it comes to today.
private struct TVSceneMomentView: View {
    let moment: HomeScenes.Moment
    @State private var homes = HomeScenes.shared
    @State private var pick: UUID?
    @State private var condition = DaylightCondition.always
    /// Focus starts on the chosen scene, not on the first row.
    @FocusState private var focus: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                Text(moment.label).font(.title2)
                HStack(alignment: .top, spacing: 60) {
                    VStack(alignment: .leading, spacing: 18) {
                        TVHeading(text: L("Jelenet"))
                        choice(L("Semmi"), icon: "nosign", selected: pick == nil) { setScene(nil) }
                            .focused($focus, equals: "none")
                        ForEach(homes.scenes) { scene in
                            choice(multipleHomes ? "\(scene.name) · \(scene.home)" : scene.name, icon: "lightbulb.2",
                                   selected: pick == scene.id) { setScene(scene.id) }
                                .focused($focus, equals: scene.id.uuidString)
                        }
                    }
                    .frame(width: 560, alignment: .topLeading)
                    .focusSection()

                    VStack(alignment: .leading, spacing: 18) {
                        if pick != nil {
                            TVHeading(text: L("Mikor fusson?"))
                            ForEach(DaylightCondition.Rule.allCases) { rule in
                                choice(label(rule), icon: icon(rule), selected: condition.rule == rule) { setRule(rule) }
                            }
                            if condition.rule != .always {
                                TVHeading(text: condition.rule == .dark ? L("Mikortól számít sötétnek?") : L("Mikortól számít világosnak?"))
                                    .padding(.top, 24)
                                ForEach(DaylightCondition.offsets, id: \.self) { m in
                                    choice(offsetLabel(m), detail: window(m), icon: m == 0 ? (condition.rule == .dark ? "sunset" : "sunrise") : "clock.arrow.2.circlepath",
                                           selected: condition.offset == m) { setOffset(m) }
                                }
                            }
                        } else {
                            Text(L("Válassz jelenetet, utána beállíthatod, hogy csak sötétben fusson."))
                                .font(.callout).foregroundStyle(Theme.muted).padding(.top, 60)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                    .focusSection()
                }
            }
            .frame(maxWidth: 1600, alignment: .leading)
            .padding(80)
        }
        .background(Theme.black)
        .defaultFocus($focus, pick?.uuidString ?? "none")
        .animation(.easeOut(duration: 0.2), value: condition)
        .animation(.easeOut(duration: 0.2), value: pick)
        .onAppear {
            pick = homes.scene(for: moment)
            condition = homes.condition(for: moment)
        }
    }

    private var multipleHomes: Bool { Set(homes.scenes.map(\.home)).count > 1 }

    private func setScene(_ id: UUID?) { pick = id; homes.setScene(id, for: moment) }
    private func setRule(_ rule: DaylightCondition.Rule) { condition.rule = rule; homes.setCondition(condition, for: moment) }
    private func setOffset(_ m: Int) { condition.offset = m; homes.setCondition(condition, for: moment) }

    /// A row of a single choice: a check mark on the chosen one, and a muted detail (the times) on the right.
    private func choice(_ title: String, detail: String? = nil, icon: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label {
                HStack(spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(title).lineLimit(1).minimumScaleFactor(0.8)
                        if let detail { Text(detail).font(.callout).monospacedDigit().opacity(0.7).lineLimit(1) }
                    }
                    Spacer(minLength: 16)
                    Image(systemName: "checkmark").opacity(selected ? 1 : 0)
                }
            } icon: { Image(systemName: icon) }
        }
        .buttonStyle(TVRowStyle())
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

    /// Dark counts from sunset + offset: "30 perccel napnyugta előtt". Light counts from sunrise − offset, so the
    /// same offset reads the other way round there: −30 is "30 perccel napkelte után".
    private func offsetLabel(_ m: Int) -> String {
        if condition.rule == .dark {
            if m == 0 { return L("Napnyugtakor") }
            return m < 0 ? L("{0} perccel napnyugta előtt", -m) : L("{0} perccel napnyugta után", m)
        }
        if m == 0 { return L("Napkeltekor") }
        return m < 0 ? L("{0} perccel napkelte után", -m) : L("{0} perccel napkelte előtt", m)
    }

    /// The part of today the scene may run in with this offset: "15:23 – 07:56".
    private func window(_ m: Int) -> String? {
        let today = SunTimes.today(place: homes.place.place)
        guard let rise = today.sunrise, let set = today.sunset else { return nil }
        let shift = Double(m) * 60
        let dusk = clock(set.addingTimeInterval(shift)), dawn = clock(rise.addingTimeInterval(-shift))
        return condition.rule == .dark ? "\(dusk) – \(dawn)" : "\(dawn) – \(dusk)"
    }
}

/// Today's sunrise and sunset at the chosen place, whether it's dark now, and where the place comes from.
private struct TVSunCard: View {
    @State private var homes = HomeScenes.shared
    @State private var now = Date()

    var body: some View {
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
                            VStack(alignment: .leading, spacing: 4) {
                                Text(L("Automatikus"))
                                Text(automaticSource).font(.callout).opacity(0.7).lineLimit(1)
                            }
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
                    EmptyView()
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

    /// What "automatic" uses: this Apple TV's location once found, else the time zone's city.
    private var automaticSource: String {
        if let d = homes.deviceLocation { let t = placeLabel((d, .device)); return t.prefix(1).uppercased() + t.dropFirst() }
        let tz = SunPlace.forTimeZone(.current)
        return placeLabel((tz.place, tz.estimated ? .estimated : .timeZone))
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
