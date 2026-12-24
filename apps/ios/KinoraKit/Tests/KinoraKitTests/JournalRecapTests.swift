import Foundation
import Testing
@testable import KinoraKit

struct JournalRecapTests {
    private let cal: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "Europe/Budapest")!
        return c
    }()

    private func date(_ m: Int, _ d: Int, _ h: Int = 21) -> Date { cal.date(from: DateComponents(year: 2026, month: m, day: d, hour: h))! }

    private func film(_ id: Int64, _ title: String, _ at: Date, rating: Int = 0, director: String = "", year: Int = 1994) -> JournalEvent {
        JournalEvent(at: Int64(at.timeIntervalSince1970), kind: "movie", title: title, year: year, runtimeSec: 7200,
                     genres: ["Dráma"], id: id, rating: rating, directors: director.isEmpty ? [] : [director])
    }

    @Test func aYearTellsItsWholeStory() throws {
        let evs = [film(1, "A", date(2, 3), rating: 5, director: "X"), film(2, "B", date(5, 9), rating: 3, director: "X", year: 1971),
                   film(3, "A", date(5, 9, 23), rating: 5, director: "X")]
        let r = try #require(JournalRecap(events: evs, start: date(1, 1, 0), isMonth: false, goal: 10, now: date(12, 24), calendar: cal))
        #expect(r.pages == [.intro, .totals, .genre, .days, .marathon, .titles, .people, .habits, .decade, .best, .outro])
        #expect(r.running)
        #expect(r.top.first?.name == "A")
        #expect(r.marathon.count == 2)
        #expect(r.people.map(\.row.name) == ["X"])
        #expect(r.best.map(\.name) == ["A"])
        #expect(r.oldest?.name == "B")
        #expect(r.days.count == 2)
    }

    @Test func aPastMonthHasItsOwnDays() throws {
        let r = try #require(JournalRecap(events: [film(1, "A", date(5, 9))], start: date(5, 1, 0), isMonth: true, now: date(12, 24), calendar: cal))
        #expect(r.pages == [.intro, .totals, .genre, .days, .habits, .outro])
        #expect(!r.running)
        #expect(r.summary.buckets.count == 31)
        #expect(r.summary.buckets[8].events.count == 1)
    }

    @Test func bookendsNeedTwoTitles() throws {
        let r = try #require(JournalRecap(events: [film(2, "B", date(6, 1)), film(1, "A", date(5, 9))], start: date(1, 1, 0), isMonth: false, calendar: cal))
        #expect(r.pages.contains(.bookends))
        #expect(r.first?.title == "A" && r.latest?.title == "B")
        #expect(JournalRecap(events: [], start: date(1, 1, 0), isMonth: false, calendar: cal) == nil)
    }
}
