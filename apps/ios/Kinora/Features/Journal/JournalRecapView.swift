import SwiftUI
import KinoraKit

/// A year or a month of the Napló told with its posters, one statement per page: tap (or →) for the next page, tap
/// the left side (or ←) for the previous one. Which pages there are is up to `JournalRecap`.
struct JournalRecapView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var recap: JournalRecap
    /// Draws the picture to share.
    var drawCard: () async -> Image?

    @State private var index = 0
    @State private var card: Image?

    private var summary: JournalSummary { recap.summary }
    private var page: JournalRecap.Page { recap.pages[min(index, recap.pages.count - 1)] }

    var body: some View {
        GeometryReader { geo in
            let wide = geo.size.width >= 700
            ZStack(alignment: .top) {
                Theme.black.ignoresSafeArea()
                if page == .intro || page == .outro, recap.pictured.count >= 8 {
                    RecapWall(titles: recap.pictured).ignoresSafeArea().transition(.opacity)
                }
                // the scroll view stays and only the page in it changes: rebuilt with each page, it lost a quick second tap
                ScrollViewReader { scroll in
                    ScrollView {
                        ZStack(alignment: .top) {
                            VStack(alignment: .leading, spacing: 18) { content(page, wide: wide, size: geo.size) }
                                .frame(maxWidth: wide ? 1040 : 560, alignment: .leading)
                                // its own height: squeezed into the screen's, the big words would shrink
                                .fixedSize(horizontal: false, vertical: true)
                                .padding(.horizontal, 28)
                                .padding(.top, 76)
                                .padding(.bottom, 32)
                                .frame(maxWidth: .infinity, minHeight: geo.size.height)
                                .id(page)
                                .transition(.opacity)
                        }
                        .id("top")
                    }
                    .scrollBounceBehavior(.basedOnSize)
                    .onChange(of: index) { scroll.scrollTo("top", anchor: .top) }
                }
                header
            }
            .contentShape(Rectangle())
            .onTapGesture { at in
                if at.x < geo.size.width * 0.28 { go(-1) } else if page != .outro { go(1) }
            }
            .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { d in
                if abs(d.translation.width) > 60, abs(d.translation.width) > 2 * abs(d.translation.height) { go(d.translation.width < 0 ? 1 : -1) }
            })
        }
        .background { keys }
        .preferredColorScheme(.dark)
        .accessibilityAction(named: L("Következő")) { go(1) }
        .accessibilityAction(named: L("Előző")) { go(-1) }
        .task { card = await drawCard() }
    }

    private func go(_ step: Int) {
        let next = index + step
        guard recap.pages.indices.contains(next) else { return }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) { index = next }
    }

    /// The arrows and Space on a keyboard.
    private var keys: some View {
        Group {
            Button("") { go(1) }.keyboardShortcut(.rightArrow, modifiers: [])
            Button("") { go(1) }.keyboardShortcut(.space, modifiers: [])
            Button("") { go(-1) }.keyboardShortcut(.leftArrow, modifiers: [])
        }
        .opacity(0)
        .accessibilityHidden(true)
    }

    private var header: some View {
        VStack(spacing: 6) {
            HStack(spacing: 4) {
                ForEach(recap.pages.indices, id: \.self) { i in
                    Rectangle().fill(i <= index ? Theme.plasterBright : Theme.plaster.opacity(0.25)).frame(height: 3)
                }
            }
            .accessibilityElement()
            .accessibilityLabel(L("{0}. oldal / {1}", index + 1, recap.pages.count))
            HStack {
                Text("Kinora · \(span)").font(.footnote.weight(.semibold)).foregroundStyle(Theme.plaster)
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark").font(.headline).foregroundStyle(Theme.plasterBright).frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .keyboardShortcut(.cancelAction)
                .accessibilityLabel(L("Bezárás"))
            }
        }
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .padding(.top, 8)
    }

    // MARK: - pages

    @ViewBuilder private func content(_ page: JournalRecap.Page, wide: Bool, size: CGSize) -> some View {
        switch page {
        case .intro:
            huge(recap.isMonth ? monthName(recap.start) : span, size: wide ? 200 : recap.isMonth ? 92 : 132).recapPart(0)
            big(recap.isMonth ? L("Ilyen hónapod volt a Kinorán.") : L("Ilyen éved volt a Kinorán.")).recapPart(1)
            small(L("Koppints a folytatáshoz.")).recapPart(2)
        case .totals: totals(wide: wide)
        case .bookends:
            kicker(L("Az év két vége")).recapPart(0)
            pair(wide) {
                if let e = recap.first { bookend(e, L("Ezzel kezdted")).recapPart(1) }
                if let e = recap.latest { bookend(e, recap.running ? L("Itt tartasz most") : L("Ezzel zártad")).recapPart(2) }
            }
        case .genre:
            let g = summary.genres
            split(wide, recap.faces(3) { $0.genres.contains(g[0].name) }) {
                kicker(L("Kedvenc műfaj"))
                huge(g[0].name)
                if let share = summary.topGenreShare { big(L("a nézéseid {0}%-a", share)) }
                if g.count > 1 {
                    RecapBars(rows: g.prefix(4).map { x in
                        .init(label: x.name, value: x.count, text: (Double(x.count) / Double(max(1, summary.genreBase))).formatted(.percent.precision(.fractionLength(0))))
                    }, on: g[0].name)
                }
            }
        case .days: days(wide: wide)
        case .marathon:
            let evs = recap.marathon, seconds = evs.reduce(0) { $0 + $1.runtimeSec }, ids = Set(evs.map(\.id))
            split(wide, recap.faces(3) { ids.contains($0.id) }) {
                kicker(L("A nagy maraton"))
                huge(capitalized(evs[0].date.formatted(.dateTime.month(.wide).day().locale(locale))).replacingOccurrences(of: " ", with: "\u{a0}")) // the day stays by its month
                big(L("{0} nézés egyetlen nap alatt.", evs.count))
                if seconds >= 3600 { small(JournalText.duration(seconds)) }
            }
        case .titles:
            let t = recap.top[0]
            kicker(L("Amit a legtöbbet néztél")).recapPart(0)
            HStack(alignment: .bottom, spacing: 20) {
                JournalPoster(event: t.event).frame(width: wide ? 220 : 130)
                VStack(alignment: .leading, spacing: 10) { huge(t.name, size: wide ? 72 : 44, lines: 4); big(seen(t)) }
            }
            .accessibilityElement(children: .combine)
            .recapPart(1)
            if recap.top.count > 1 { shelf(Array(recap.top.dropFirst().prefix(4)), wide: wide) { seen($0) }.recapPart(2) }
        case .people:
            ForEach(Array(recap.people.enumerated()), id: \.offset) { i, p in
                VStack(alignment: .leading, spacing: 10) {
                    kicker(p.isDirector ? L("Kedvenc rendeződ") : L("Akit a legtöbbször láttál"))
                    Text(p.row.name).font(Theme.display(wide ? 56 : 38)).foregroundStyle(i == 0 ? Theme.amber : Theme.plasterBright)
                        .minimumScaleFactor(0.5).lineLimit(2)
                    small(L("{0} cím", p.row.titles))
                    posters(recap.faces(wide ? 5 : 4) { (p.isDirector ? $0.directors : $0.cast).contains(p.row.name) }, width: wide ? 110 : 72)
                }
                .padding(.bottom, 14)
                .recapPart(i)
            }
        case .habits:
            kicker(recap.nightOwl ? L("Éjszakai bagoly") : L("Mikor nézel?")).recapPart(0)
            huge(L("{0} óra körül", summary.peakHour)).recapPart(1)
            big(L("Kedvenc napod: {0}", JournalView.weekdayName(summary.busiestWeekday))).recapPart(2)
            clock.recapPart(3)
            if summary.afterMidnight > 0 { small(L("{0} nézés éjfél után", summary.afterMidnight)).recapPart(4) }
        case .decade:
            let d = summary.decades[0]
            split(wide, recap.faces(3) { ($0.year ?? 0) / 10 * 10 == d.decade }) {
                kicker(L("Kedvenc évtizeded"))
                huge(decade(d.decade))
                if summary.decades.count > 1 {
                    RecapBars(rows: summary.decades.prefix(5).sorted { $0.decade < $1.decade }.map { .init(label: decade($0.decade), value: $0.count, text: $0.count.formatted()) },
                              on: decade(d.decade))
                } else {
                    big(L("{0} nézés", d.count))
                }
                if let o = recap.oldest, let y = o.event.year { small(L("A legrégebbi filmed: {0} ({1})", o.name, String(y))) }
            }
        case .best:
            kicker(L("A legjobbra értékeltjeid")).recapPart(0)
            if let t = recap.best.first {
                HStack(alignment: .bottom, spacing: 20) {
                    JournalPoster(event: t.event).frame(width: wide ? 220 : 130)
                    VStack(alignment: .leading, spacing: 10) { huge(t.name, size: wide ? 72 : 44, lines: 4); big(stars(t)) }
                }
                .accessibilityElement(children: .combine)
                .recapPart(1)
            }
            if recap.best.count > 1 { shelf(Array(recap.best.dropFirst().prefix(4)), wide: wide) { stars($0) }.recapPart(2) }
        case .outro: outro(wide: wide, height: size.height)
        }
    }

    private func totals(wide: Bool) -> some View {
        let s = summary, minutes = s.seconds < 3600
        let time = minutes ? s.seconds / 60 : Int((Double(s.seconds) / 3600).rounded())
        return Group {
            kicker(L("Összesen")).recapPart(0)
            pair(wide, spacing: wide ? 56 : 10) {
                if s.films > 0 { RecapFigure(value: s.films, text: { L("{0} film", $0) }, size: wide ? 130 : 84, accent: true) }
                if s.episodes > 0 { RecapFigure(value: s.episodes, text: { L("{0} epizód", $0) }, size: wide ? 130 : 84, accent: s.films == 0) }
                if time > 0 { RecapFigure(value: time, text: { minutes ? L("{0} perc", $0) : L("{0} óra", $0) }, size: wide ? 130 : 84) }
            }
            if s.seconds >= 86400 {
                small(L("≈ {0} teljes nap", (Double(s.seconds) / 86400).formatted(.number.precision(.fractionLength(1))))).recapPart(1)
            }
            if recap.goal > 0 { small(L("Éves cél") + ": " + L("{0} / {1} film", s.films, recap.goal)).recapPart(1) }
            if recap.pictured.count >= 4 { posters(Array(recap.pictured.prefix(wide ? 8 : 4)), width: wide ? 112 : 72).recapPart(2) }
        }
    }

    @ViewBuilder private func days(wide: Bool) -> some View {
        if recap.isMonth {
            pair(wide, spacing: wide ? 56 : 18) {
                VStack(alignment: .leading, spacing: 18) {
                    kicker(L("A hónapod napról napra"))
                    big(L("{0} napon néztél valamit.", recap.days.count))
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .recapPart(0)
                RecapMonthCalendar(recap: recap).frame(maxWidth: 420).recapPart(1)
            }
        } else if let b = summary.busiestBucket {
            kicker(L("A legerősebb hónapod")).recapPart(0)
            huge(monthName(b.start)).recapPart(1)
            big(L("{0} nézés", b.events.count)).recapPart(2)
            RecapYearCalendar(recap: recap, busiest: b.key).recapPart(3)
            small(L("{0} napon néztél valamit.", recap.days.count)).recapPart(4)
        }
    }

    private func outro(wide: Bool, height: CGFloat) -> some View {
        Group {
            big(recap.isMonth ? L("Ennyi volt a hónapod.") : L("Ennyi volt az éved.")).recapPart(0)
            if let card {
                card.resizable().scaledToFit()
                    .clipShape(.rect(cornerRadius: 6))
                    .frame(maxHeight: max(260, min(wide ? 560 : 430, height - 270)))
                    .frame(maxWidth: .infinity, alignment: wide ? .leading : .center)
                    .accessibilityHidden(true)
            }
            HStack(spacing: 12) {
                if let card {
                    ShareLink(item: card, preview: SharePreview(L("Napló"), image: card)) {
                        Label(L("Megosztás"), systemImage: "square.and.arrow.up").frame(maxWidth: wide ? nil : .infinity)
                    }
                    .buttonStyle(.borderedProminent).tint(Theme.amber).foregroundStyle(Theme.amberInk)
                }
                Button { withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) { index = 0 } } label: {
                    Label(L("Elölről"), systemImage: "arrow.counterclockwise").frame(maxWidth: wide ? nil : .infinity)
                }
                .buttonStyle(.bordered).tint(Theme.plaster)
            }
            .controlSize(.large)
        }
    }

    // MARK: - parts

    /// The words on one side and the posters on the other; under each other on a phone.
    private func split(_ wide: Bool, _ faces: [JournalTitle], @ViewBuilder words: () -> some View) -> some View {
        pair(wide, spacing: wide ? 56 : 26) {
            VStack(alignment: .leading, spacing: 18, content: words).frame(maxWidth: .infinity, alignment: .leading).recapPart(0)
            RecapFan(titles: faces, width: wide ? 230 : 128).recapPart(1)
        }
    }

    private func pair(_ wide: Bool, spacing: CGFloat = 28, @ViewBuilder _ parts: () -> some View) -> some View {
        let layout = wide ? AnyLayout(HStackLayout(alignment: .center, spacing: spacing)) : AnyLayout(VStackLayout(alignment: .leading, spacing: spacing))
        return layout { parts() }
    }

    private func bookend(_ e: JournalEvent, _ label: String) -> some View {
        HStack(alignment: .bottom, spacing: 18) {
            JournalPoster(event: e).frame(width: 130)
            VStack(alignment: .leading, spacing: 6) {
                small(label)
                Text(e.showTitle).font(Theme.display(30)).foregroundStyle(Theme.plasterBright).lineLimit(4).minimumScaleFactor(0.6)
                small(e.date.formatted(.dateTime.month(.wide).day().locale(locale)))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    /// The runners-up in a row, each with its name.
    private func shelf(_ titles: [JournalTitle], wide: Bool, sub: @escaping (JournalTitle) -> String) -> some View {
        HStack(alignment: .top, spacing: wide ? 18 : 10) {
            ForEach(titles) { t in
                VStack(alignment: .leading, spacing: 4) {
                    JournalPoster(event: t.event, radius: 4)
                    Text(t.name).font(.footnote.weight(.semibold)).foregroundStyle(Theme.plasterBright).lineLimit(2)
                    Text(sub(t)).font(.caption).foregroundStyle(Theme.plaster).lineLimit(1).minimumScaleFactor(0.7)
                }
                .frame(maxWidth: wide ? 140 : 90, alignment: .leading)
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func posters(_ titles: [JournalTitle], width: CGFloat) -> some View {
        HStack(spacing: 8) { ForEach(titles) { JournalPoster(event: $0.event, radius: 4).frame(maxWidth: width) } }
            .accessibilityHidden(true)
    }

    private var clock: some View {
        let top = max(1, summary.hours.max() ?? 1)
        return HStack(alignment: .bottom, spacing: 3) {
            ForEach(0..<24, id: \.self) { h in
                VStack(spacing: 6) {
                    Rectangle().fill(h == summary.peakHour ? Theme.amber : Theme.plaster.opacity(summary.hours[h] == 0 ? 0.15 : 0.4))
                        .frame(height: summary.hours[h] == 0 ? 2 : max(6, 130 * CGFloat(summary.hours[h]) / CGFloat(top)))
                    Text(h % 6 == 0 ? String(h) : " ").font(.caption2).foregroundStyle(Theme.muted).fixedSize().frame(width: 6)
                }
                .frame(maxWidth: .infinity)
            }
        }
        .frame(height: 156, alignment: .bottom)
        .accessibilityHidden(true)
    }

    private func kicker(_ t: String) -> some View {
        Text(t).font(.headline).foregroundStyle(Theme.plaster)
    }

    private func huge(_ t: String, size: CGFloat = 76, lines: Int = 2) -> some View {
        Text(t).font(Theme.display(size)).foregroundStyle(Theme.amber).minimumScaleFactor(0.35)
            .lineLimit(t.contains(" ") ? lines : 1) // one long word shrinks, it does not break
    }

    private func big(_ t: String) -> some View {
        Text(t).font(Theme.display(30)).foregroundStyle(Theme.plasterBright).fixedSize(horizontal: false, vertical: true)
    }

    private func small(_ t: String) -> some View {
        Text(t).font(.title3).foregroundStyle(Theme.plaster).fixedSize(horizontal: false, vertical: true)
    }

    // MARK: - words

    private var locale: Locale { Language.shared.locale }
    /// "2026" or "2026. május".
    private var span: String { Self.span(recap) }
    static func span(_ r: JournalRecap) -> String {
        r.isMonth ? r.start.formatted(.dateTime.year().month(.wide).locale(Language.shared.locale)) : String(Calendar.current.component(.year, from: r.start))
    }
    private func monthName(_ d: Date) -> String {
        capitalized(d.formatted(.dateTime.month(.wide).locale(locale)))
    }
    private func capitalized(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }
    private func decade(_ d: Int) -> String { "\(String(d))–\(String(d + 9).suffix(2))" }
    private func seen(_ t: JournalTitle) -> String { t.isSeries ? L("{0} epizód", t.events.count) : L("{0}× láttad", t.events.count) }
    private func stars(_ t: JournalTitle) -> String { String(repeating: "★", count: t.event.rating) }
}

// MARK: - pieces

/// The parts of a page come in one after the other.
private struct RecapPart: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var order: Int
    @State private var shown = false

    func body(content: Content) -> some View {
        content
            .opacity(shown || reduceMotion ? 1 : 0)
            .offset(y: shown || reduceMotion ? 0 : 16)
            .onAppear { withAnimation(.easeOut(duration: 0.45).delay(Double(order) * 0.09)) { shown = true } }
    }
}

private extension View {
    func recapPart(_ order: Int) -> some View { modifier(RecapPart(order: order)) }
}

/// A number that counts up when its page opens, over its unit.
private struct RecapFigure: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var value: Int
    /// The number with its unit ("12 film").
    var text: (Int) -> String
    var size: CGFloat
    var accent = false
    @State private var shown = 0

    var body: some View {
        let n = reduceMotion ? value : shown
        VStack(alignment: .leading, spacing: 0) {
            Text(n.formatted()).font(Theme.display(size)).monospacedDigit().foregroundStyle(accent ? Theme.amber : Theme.plasterBright)
                .contentTransition(.numericText(value: Double(n))).lineLimit(1).minimumScaleFactor(0.5)
            Text(text(value).drop { $0 != " " }.dropFirst()).font(.title3).foregroundStyle(Theme.plaster)
        }
        .onAppear { withAnimation(.easeOut(duration: 0.8)) { shown = value } }
        .accessibilityElement()
        .accessibilityLabel(text(value))
    }
}

private struct RecapBars: View {
    struct Row { var label: String, value: Int, text: String }
    var rows: [Row]
    var on: String

    var body: some View {
        let top = max(1, rows.map(\.value).max() ?? 1)
        VStack(spacing: 12) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                VStack(spacing: 5) {
                    HStack {
                        Text(r.label).foregroundStyle(r.label == on ? Theme.plasterBright : Theme.plaster)
                        Spacer()
                        Text(r.text).monospacedDigit().foregroundStyle(Theme.plasterBright)
                    }
                    .font(.subheadline.weight(.semibold))
                    Rectangle().fill(r.label == on ? Theme.amber : Theme.plaster.opacity(0.4))
                        .frame(height: 4)
                        .scaleEffect(x: max(0.01, CGFloat(r.value) / CGFloat(top)), anchor: .leading)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: 460)
    }
}

/// Up to three posters laid over each other.
private struct RecapFan: View {
    var titles: [JournalTitle]
    var width: CGFloat

    var body: some View {
        ZStack(alignment: .leading) {
            ForEach(Array(titles.enumerated()).reversed(), id: \.element.id) { i, t in
                JournalPoster(event: t.event)
                    .frame(width: width * (1 - 0.12 * CGFloat(i)))
                    .overlay { Theme.black.opacity(0.25 * Double(i)) }
                    .offset(x: CGFloat(i) * width * 0.55)
            }
        }
        .frame(width: width * (titles.count == 3 ? 1.86 : titles.count == 2 ? 1.43 : 1), alignment: .leading)
        .accessibilityHidden(true)
    }
}

/// The wall of posters behind the first and the last page.
private struct RecapWall: View {
    var titles: [JournalTitle]

    var body: some View {
        GeometryReader { geo in
            let w: CGFloat = geo.size.width >= 700 ? 150 : 92
            let cols = Int(geo.size.width / (w + 8)) + 2, rows = Int(geo.size.height / (w * 1.5 + 8)) + 2
            VStack(spacing: 8) {
                ForEach(0..<rows, id: \.self) { r in
                    HStack(spacing: 8) {
                        // every row starts elsewhere in the list, so that a title does not sit under itself
                        ForEach(0..<cols, id: \.self) { c in JournalPoster(event: titles[(r * (cols + 1) + c) % titles.count].event, radius: 4).frame(width: w) }
                    }
                    .offset(x: r.isMultiple(of: 2) ? 0 : -w / 2)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .clipped()
        }
        .overlay { Theme.black.opacity(0.72) }
        .overlay { LinearGradient(colors: [Theme.black.opacity(0.7), .clear, Theme.black.opacity(0.8)], startPoint: .top, endPoint: .bottom) }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// The month on a wall calendar, with the day's poster on it.
private struct RecapMonthCalendar: View {
    var recap: JournalRecap

    var body: some View {
        let cal = Calendar.current
        let lead = (cal.component(.weekday, from: recap.start) + 5) % 7
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 7), spacing: 4) {
            // one id space in a lazy grid, and the days are 1...31: the cells before them count below zero
            ForEach(-20 ..< -13, id: \.self) { Text(JournalView.weekdayName($0 + 20, short: true).prefix(2)).font(.caption2).foregroundStyle(Theme.muted) }
            ForEach(-lead ..< 0, id: \.self) { _ in Color.clear.frame(height: 1) }
            ForEach(recap.summary.buckets) { b in
                let day = cal.startOfDay(for: b.start), on = day == recap.summary.biggestDay?.date
                Rectangle().fill(Theme.panel).aspectRatio(2 / 3, contentMode: .fit)
                    .overlay {
                        if !b.events.isEmpty, let t = JournalTitle.group(b.events).sorted(by: { $0.hasPicture && !$1.hasPicture }).first {
                            JournalPoster(event: t.event, radius: 0).overlay { Theme.black.opacity(0.2) }
                        }
                    }
                    .overlay(alignment: .topLeading) {
                        Text(String(b.key)).font(.caption2.weight(.bold)).foregroundStyle(b.events.isEmpty ? Theme.muted : Theme.plasterBright)
                            .padding(.horizontal, 3).background(b.events.isEmpty ? .clear : Theme.black.opacity(0.75))
                    }
                    .clipShape(.rect(cornerRadius: 2))
                    .overlay { if on { RoundedRectangle(cornerRadius: 2).strokeBorder(Theme.amber, lineWidth: 2) } }
            }
        }
        .accessibilityHidden(true)
    }
}

/// The year with a square for every day, the days with viewings lit.
private struct RecapYearCalendar: View {
    var recap: JournalRecap
    var busiest: Int

    var body: some View {
        let cal = Calendar.current
        VStack(spacing: 3) {
            ForEach(recap.summary.buckets) { m in
                HStack(spacing: 2) {
                    Text(m.start.formatted(.dateTime.month(.abbreviated).locale(Language.shared.locale))).font(.caption2)
                        .foregroundStyle(m.key == busiest ? Theme.plasterBright : Theme.muted)
                        .lineLimit(1).minimumScaleFactor(0.7).frame(width: 36, alignment: .leading)
                    let length = cal.range(of: .day, in: .month, for: m.start)?.count ?? 31
                    ForEach(0..<31, id: \.self) { d in
                        let n = cal.date(byAdding: .day, value: d, to: m.start).flatMap { recap.days[cal.startOfDay(for: $0)]?.count } ?? 0
                        Rectangle()
                            .fill(d >= length ? .clear : n == 0 ? Theme.panel : (m.key == busiest ? Theme.amber : Theme.plaster).opacity(n > 2 ? 1 : 0.6))
                            .aspectRatio(1, contentMode: .fit)
                    }
                }
            }
        }
        .frame(maxWidth: 640)
        .accessibilityHidden(true)
    }
}
