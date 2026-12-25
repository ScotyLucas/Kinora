import Testing
@testable import KinoraKit

@Suite struct OfflineAccessTests {
    @Test func ownProfileOnly() {
        #expect(OfflineAccess.canSee(owners: [1, 3], profileID: 1, isKids: false))
        #expect(OfflineAccess.canSee(owners: [1, 3], profileID: 3, isKids: true))
        #expect(!OfflineAccess.canSee(owners: [1], profileID: 2, isKids: false))
        #expect(!OfflineAccess.canSee(owners: [1], profileID: 2, isKids: true)) // a kids profile never sees another's download
        #expect(!OfflineAccess.canSee(owners: [1], profileID: nil, isKids: false))
    }

    @Test func olderDownloadsAreForGrownUps() {
        #expect(OfflineAccess.canSee(owners: nil, profileID: 1, isKids: false))
        #expect(!OfflineAccess.canSee(owners: nil, profileID: 2, isKids: true))
        #expect(!OfflineAccess.canSee(owners: nil, profileID: nil, isKids: false))
    }

    @Test func deleteKeepsTheFileForOthers() {
        #expect(OfflineAccess.afterDelete(owners: [1, 2], profileID: 1) == [2])
        #expect(OfflineAccess.afterDelete(owners: [1], profileID: 1) == nil)
        #expect(OfflineAccess.afterDelete(owners: nil, profileID: 1) == nil)
    }
}

@Suite struct DownloadWaitTests {
    @Test func notReadyIsAskedAgain() {
        #expect(DownloadWait.retryDelay(status: 503, retryAfter: "5") == 5)
        #expect(DownloadWait.retryDelay(status: 409, retryAfter: nil) == 60) // a server that can't hold the request
        #expect(DownloadWait.retryDelay(status: 504, retryAfter: "soon") == 60)
        #expect(DownloadWait.retryDelay(status: 503, retryAfter: "86400") == 600)
    }

    @Test(arguments: [401, 404, 410, 422, 500]) func realErrorsFail(status: Int) {
        #expect(DownloadWait.retryDelay(status: status, retryAfter: "5") == nil)
    }
}
