import Foundation
import Testing
@testable import KinoraKit

struct JournalFacetsTests {
    let cal: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "Europe/Budapest")!
        return c
    }()

    func at(_ d: Int, _ h: Int = 21, m: Int = 11) -> Int64 {
        Int64(cal.date(from: DateComponents(year: 2026, month: m, day: d, hour: h))!.timeIntervalSince1970)
    }

    /// 7 November 2026 is a Saturday. A three-day streak, the film twice, four episodes of S on the weekend.
    var evs: [JournalEvent] {
        let ep = { (d: Int, h: Int, n: Int) in
            JournalEvent(at: at(d, h), kind: "episode", title: "e\(n)", seriesTitle: "S", season: 1, episode: n, runtimeSec: 1800, genres: ["Dráma"],
                         imageId: 50, directors: ["Creator"], cast: ["Lead"], countries: ["GB"])
        }
        let sherlock = { (id: Int64, d: Int, h: Int, rating: Int) in
            JournalEvent(at: at(d, h), title: "Sherlock Jr.", year: 1924, runtimeSec: 2700, genres: ["Vígjáték"], id: id, tmdbId: 992, rating: rating,
                         directors: ["Buster Keaton"], cast: ["Buster Keaton"], countries: ["US"])
        }
        return [sherlock(1, 7, 10, 0), ep(7, 11, 1), ep(7, 12, 2), ep(7, 13, 3), ep(8, 14, 4), sherlock(2, 9, 21, 4),
                JournalEvent(at: at(20, 1), title: "The General", year: 1926, runtimeSec: 4700, genres: ["Vígjáték"], id: 3, tmdbId: 961, rating: 5,
                             directors: ["Buster Keaton", "Clyde Bruckman"], countries: ["US"]),
                JournalEvent(at: at(21), title: "Árvácska", year: 1976, runtimeSec: 5000, genres: ["Dráma"], id: 4, countries: ["HU"])]
    }

    func facets(_ e: [JournalEvent]) -> JournalFacets {
        let now = cal.date(from: DateComponents(year: 2026, month: 11, day: 25))!
        return JournalFacets(events: e, summary: JournalSummary(events: e, period: .month, now: now, calendar: cal), calendar: cal)
    }

    @Test func titles() {
        let t = JournalTitle.group(evs)
        #expect(t.map(\.name) == ["Árvácska", "The General", "Sherlock Jr.", "S"])
        #expect(t[2].events.map(\.id) == [2, 1] && !t[2].isSeries && t[2].seconds == 5400)
        #expect(t[3].isSeries && t[3].events.count == 4 && t[3].event.title == "e4")
        // the same title without a TMDB id is told apart by its year; a series by its picture
        #expect(JournalEvent(at: 0, title: "Dune", year: 1984).titleKey != JournalEvent(at: 0, title: "Dune", year: 2021).titleKey)
    }

    @Test func rows() {
        let f = facets(evs)
        // films seen twice count once, and every row holds its viewings
        #expect(f.directors.map(\.name) == ["Buster Keaton", "Clyde Bruckman", "Creator"] || f.directors.map(\.name) == ["Buster Keaton", "Creator", "Clyde Bruckman"])
        #expect(f.directors[0].films == 2 && f.directors[0].series == 0 && f.directors[0].events.count == 3)
        let creator = f.directors.first { $0.name == "Creator" }
        #expect(creator?.series == 1 && creator?.titles == 1 && creator?.events.count == 4)
        #expect(f.countries.first?.id == "US" && f.countries.first?.films == 2)
        #expect(f.genres.map(\.name) == ["Dráma", "Vígjáték"]) // the summary's order: both three times, by name
        #expect(f.series.count == 1 && f.series[0].events.count == 4)
        #expect(f.decades[0].id == "1920" && f.decades[0].name == "1920–29" && f.decades[0].films == 2)
        #expect(f.byTime.first?.name == "S" && f.byTime.first?.seconds == 7200)
    }

    @Test func starsAndRewatches() {
        let f = facets(evs)
        // the film's stars are those of its latest rated viewing, and all its viewings are in the row
        #expect(f.stars.map(\.id) == ["5", "4"] && f.stars[1].events.count == 2)
        #expect(f.averageRating == 4.5 && f.unrated.map(\.title) == ["Árvácska"])
        #expect(f.bestRated.map(\.name) == ["The General", "Sherlock Jr."])
        #expect(f.again.map(\.name) == ["Sherlock Jr."])
    }

    @Test func gridAndRecords() {
        let f = facets(evs)
        #expect(f.grid.count == 7 && f.grid.allSatisfy { $0.count == 8 })
        #expect(f.grid[5][3].count == 2 && f.grid[5][4].count == 2) // Saturday 9–12 and 12–15
        #expect(f.grid[4][0].map(\.title) == ["The General"])     // Friday, after midnight
        #expect(f.grid.flatMap { $0 }.flatMap { $0 }.count == evs.count)

        let day = { (d: Date) in cal.component(.day, from: d) }
        #expect(f.records.map(\.kind) == [.streak, .day, .week, .binge("S")])
        #expect(f.records[0].count == 3 && day(f.records[0].start) == 7 && day(f.records[0].end) == 9 && f.records[0].events.count == 6)
        #expect(f.records[1].count == 4 && day(f.records[1].start) == 7)
        #expect(f.records[2].count == 5 && day(f.records[2].start) == 2 && day(f.records[2].end) == 8)
        #expect(f.records[3].count == 4 && day(f.records[3].start) == 7 && f.records[3].events.count == 4)
        #expect(facets([]).records.isEmpty && facets([]).averageRating == nil)
    }

    /// The days around a clock change are still next to each other.
    @Test func streakOverClockChange() {
        let e = [24, 25, 26].map { JournalEvent(at: at($0, 23, m: 10), title: "F\($0)") }
        #expect(facets(e).records[0].count == 3)
    }

    @Test func diary() {
        let d = JournalDay.diary(evs, calendar: cal)
        #expect(d.map { cal.component(.day, from: $0.date) } == [21, 20, 9, 8, 7])
        // three episodes on Saturday are one entry, the single one on Sunday stays
        #expect(d[4].entries.count == 2 && d[3].entries.count == 1)
        guard case .run(let s) = d[4].entries[0] else { Issue.record("not folded"); return }
        #expect(s.events.map(\.episode) == [3, 2, 1])
        guard case .one = d[3].entries[0] else { Issue.record("a single episode was folded"); return }
    }

    @Test func search() {
        #expect(JournalSearch.filter(evs, "arvacska").map(\.id) == [4])
        #expect(JournalSearch.filter(evs, "KEATON 1926").map(\.id) == [3])
        #expect(JournalSearch.filter(evs, "vigjatek sherlock").count == 2)
        #expect(JournalSearch.filter(evs, "  ").count == evs.count && JournalSearch.filter(evs, "nincs ilyen").isEmpty)
    }
}
