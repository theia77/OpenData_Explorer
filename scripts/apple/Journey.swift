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

    /// Something on screen called this, whatever kind it is: a button with a menu counts as a pop-up button, a menu
    /// item as something else again. `starts`: its name goes on after this.
    func find(_ label: String, _ type: XCUIElement.ElementType = .any, starts: Bool = false, seconds: Double = 20) -> XCUIElement? {
        let named = NSPredicate(format: starts ? "label BEGINSWITH %@" : "label == %@", label)
        let all = app.descendants(matching: type).matching(named)
        let end = Date().addingTimeInterval(seconds)
        repeat {
            if let e = all.allElementsBoundByIndex.first(where: { $0.exists && $0.isHittable }) { return e }
            Thread.sleep(forTimeInterval: 0.5)
        } while Date() < end
        return nil
    }

    func press(_ label: String, _ type: XCUIElement.ElementType = .any, starts: Bool = false, seconds: Double = 20) {
        guard let e = find(label, type, starts: starts, seconds: seconds) else {
            step("no \(label)")
            tellScreen()
            return XCTFail("nothing called \(label) to press")
        }
        e.tap()
    }

    /// What can be read on the screen, for a note on the run.
    func tellScreen() {
        guard let all = try? app.snapshot() else { return print("STEP the screen could not be read") }
        var there: [String] = []
        func read(_ e: XCUIElementSnapshot) {
            if !e.label.isEmpty { there.append("\(e.elementType.rawValue) \(e.label.prefix(40))\(e.isEnabled ? "" : " (greyed out)")") }
            e.children.forEach(read)
        }
        read(all)
        print("STEP on screen: " + there.joined(separator: " | ").replacingOccurrences(of: "\n", with: " ").prefix(3000))
    }

    func testSaveAndOpenAgain() {
        continueAfterFailure = false
        app.launch()
        find("Skip", seconds: 60)?.tap()
        step("start")
        press("Blank report", starts: true)
        find("Skip", seconds: 6)?.tap()
        press("File", seconds: 120) // the engine starts slowly in some simulators
        step("file menu")
        press("Save")
        Thread.sleep(forTimeInterval: 4)
        step("where to save")
        press("Save")
        Thread.sleep(forTimeInterval: 4)
        step("saved")
        press("Home")
        press("Open a saved report", starts: true, seconds: 30)
        Thread.sleep(forTimeInterval: 4)
        step("file picker")
        tellScreen()
        // For some kinds of file the phone first asks where from.
        (find("Choose Files", seconds: 2) ?? find("Choose File", seconds: 1))?.tap()
        // Only the picker's list counts: the start page behind it may name the report too.
        if find("Untitled", .cell, starts: true, seconds: 15) == nil { find("Browse", seconds: 3)?.tap() }
        press("Untitled", .cell, starts: true)
        find("Skip", seconds: 6)?.tap()
        XCTAssertNotNil(find("File", seconds: 60), "the saved report did not open")
        step("opened again")
    }
}
