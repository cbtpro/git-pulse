import XCTest
final class GestureTests: XCTestCase {
  func testRetainedInteractiveBack() {
    let app = XCUIApplication(bundleIdentifier: "com.chenbitao.gitpulse")
    app.terminate()
    app.launch()
    XCTAssertTrue(app.links["我的"].waitForExistence(timeout: 15))
    app.links["我的"].tap()
    let settings = app.buttons["账号与外观"]
    XCTAssertTrue(settings.waitForExistence(timeout: 10))
    settings.tap()
    let marker = app.staticTexts["顶部毛玻璃效果"].firstMatch
    XCTAssertTrue(marker.waitForExistence(timeout: 10))
    let origin = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
    let initialY = marker.frame.minY
    scrollMarkerIntoView(marker, origin: origin)
    let savedY = marker.frame.minY
    let fixedNav = app.links["我的"].frame
    XCTAssertLessThan(savedY, initialY)
    XCTAssertGreaterThan(savedY, 120)
    XCTAssertLessThan(savedY, 780)
    attachScreenshot(app, name: "settings-before-return")
    app.links["搜索"].tap()
    let searchInput = app.descendants(matching: .any).matching(identifier: "搜索关键词").firstMatch
    XCTAssertTrue(searchInput.waitForExistence(timeout: 10))
    XCTAssertFalse(marker.exists)
    // A tab root is not a Back destination for a different tab, even when
    // the earlier settings page is retained in memory.
    dragEdge(origin, toX: 350)
    Thread.sleep(forTimeInterval: 0.6)
    XCTAssertTrue(searchInput.exists)
    XCTAssertFalse(marker.exists)
    XCTAssertEqual(app.links["我的"].frame, fixedNav)
    app.links["我的"].tap()
    XCTAssertTrue(settings.waitForExistence(timeout: 5))
    settings.tap()
    XCTAssertTrue(marker.waitForExistence(timeout: 5))
    XCTAssertEqual(marker.frame.minY, savedY, accuracy: 1)
    // A short edge drag cancels; it must not consume a history entry.
    dragEdge(origin, toX: 45)
    Thread.sleep(forTimeInterval: 0.6)
    XCTAssertTrue(marker.exists)
    XCTAssertEqual(marker.frame.minY, savedY, accuracy: 1)
    XCTAssertEqual(app.links["我的"].frame, fixedNav)
    attachScreenshot(app, name: "settings-restored-after-tab-switch")
    // Complete Back inside the same tab, then stop at its root.
    dragEdge(origin, toX: 350)
    XCTAssertTrue(settings.waitForExistence(timeout: 5))
    XCTAssertFalse(marker.exists)
    XCTAssertEqual(app.links["我的"].frame, fixedNav)
    dragEdge(origin, toX: 350)
    Thread.sleep(forTimeInterval: 0.6)
    XCTAssertTrue(settings.exists)
    XCTAssertFalse(searchInput.exists)
    XCTAssertFalse(marker.exists)
    XCTAssertEqual(app.links["我的"].frame, fixedNav)
  }
  private func attachScreenshot(_ app: XCUIApplication, name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }
  private func dragEdge(_ origin: XCUICoordinate, toX: CGFloat) {
    origin.withOffset(CGVector(dx: 8, dy: 450)).press(
      forDuration: 0.05, thenDragTo: origin.withOffset(CGVector(dx: toX, dy: 450)))
  }
  private func scrollMarkerIntoView(_ marker: XCUIElement, origin: XCUICoordinate) {
    for _ in 0..<4 {
      if marker.frame.maxY < 730 { break }
      origin.withOffset(CGVector(dx: 8, dy: 680)).press(
        forDuration: 0.05, thenDragTo: origin.withOffset(CGVector(dx: 8, dy: 320)))
      Thread.sleep(forTimeInterval: 0.8)
    }
  }
}
