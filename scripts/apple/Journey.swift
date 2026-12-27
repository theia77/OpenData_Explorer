// Saves a report with the iPhone's own "where to save" screen and opens it again with its file picker, as a person
// would. Run by .github/workflows/apple.yml in a simulator that has the app; each STEP becomes a note on the run.
import XCTest

final class Journey: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "io.github.theia77.opendataexplorer")

    func step(_ what: String) {
        print("STEP \(what)")
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = what
        picture.lifetime = .keepAlways
        add(picture)
    }

    /// The first thing on screen whose label starts like this.
    func find(_ label: String, _ type: XCUIElement.ElementType = .button, seconds: Double = 20) -> XCUIElement? {
        let all = app.descendants(matching: type).matching(NSPredicate(format: "label BEGINSWITH %@", label))
        let end = Date().addingTimeInterval(seconds)
        repeat {
            if let e = all.allElementsBoundByIndex.first(where: { $0.exists && $0.isHittable }) { return e }
            Thread.sleep(forTimeInterval: 0.5)
        } while Date() < end
        return nil
    }

    func press(_ label: String, _ type: XCUIElement.ElementType = .button, seconds: Double = 20) {
        guard let e = find(label, type, seconds: seconds) else {
            step("no \(label)")
            print(app.debugDescription)
            return XCTFail("nothing called \(label) to press")
        }
        e.tap()
    }

    func testSaveAndOpenAgain() {
        continueAfterFailure = false
        app.launch()
        find("Skip", seconds: 60)?.tap()
        step("start")
        press("Blank report")
        find("Skip", seconds: 6)?.tap()
        press("File")
        step("file menu")
        // In the app's menu it is a menu item, which the web view may give as a button or as something else.
        press("Save", .any)
        Thread.sleep(forTimeInterval: 4)
        step("where to save")
        press("Save")
        Thread.sleep(forTimeInterval: 4)
        step("saved")
        press("Home")
        press("Open a saved report", seconds: 30)
        Thread.sleep(forTimeInterval: 4)
        step("file picker")
        if find("Untitled", .any, seconds: 5) == nil { find("Browse", seconds: 3)?.tap() }
        press("Untitled", .any)
        find("Open", seconds: 3)?.tap()
        find("Skip", seconds: 6)?.tap()
        XCTAssertNotNil(find("File", seconds: 60), "the saved report did not open")
        step("opened again")
    }
}
