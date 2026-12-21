// MIT License
//
// Copyright (c) Stably AI / Orca Contributors
// Designed with reference to https://github.com/stablyai/orca (native/computer-use-macos/)
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

import AppKit
import ApplicationServices
import CommonCrypto
import CoreGraphics
import Foundation
import Vision

// 仅在 macOS 下编译运行；与 Windows 版 computer_windows.ps1 保持完全相同的 NDJSON -Serve 协议。

struct WindowRecord {
    let windowId: Int64
    let pid: Int32
    let processName: String
    let title: String
    let left: Int
    let top: Int
    let width: Int
    let height: Int
    let dpiScale: Double
}

struct CachedElement {
    let element: AXUIElement
    let name: String
}

var elementCache: [Int64: [Int: CachedElement]] = [:]

func sha256Hex(_ data: Data) -> String {
    var hash = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
    data.withUnsafeBytes { buf in
        _ = CC_SHA256(buf.baseAddress, CC_LONG(data.count), &hash)
    }
    return hash.map { String(format: "%02x", $0) }.joined()
}

func checkAccessibilityOrThrow() throws {
    if !AXIsProcessTrusted() {
        throw NSError(
            domain: "GwrComputer",
            code: 1,
            userInfo: [NSLocalizedDescriptionKey: "缺少 macOS 辅助功能权限，请在「系统设置 -> 隐私与安全性 -> 辅助功能」中允许本应用"]
        )
    }
}

func listWindows(processFilter: String?) -> [WindowRecord] {
    let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let rawList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
        return []
    }
    let scale = Double(NSScreen.main?.backingScaleFactor ?? 2.0)
    var results: [WindowRecord] = []
    for item in rawList {
        guard let layer = item[kCGWindowLayer as String] as? Int, layer == 0 else { continue }
        guard let wid = item[kCGWindowNumber as String] as? Int64 else { continue }
        guard let pid = item[kCGWindowOwnerPID as String] as? Int32 else { continue }
        let ownerName = (item[kCGWindowOwnerName as String] as? String) ?? ""
        if let filter = processFilter, !filter.isEmpty {
            if ownerName.caseInsensitiveCompare(filter) != .orderedSame { continue }
        }
        guard let boundsDict = item[kCGWindowBounds as String] as? [String: Any],
              let rect = CGRect(dictionaryRepresentation: boundsDict as CFDictionary) else { continue }
        if rect.width < 40 || rect.height < 30 { continue }
        let title = (item[kCGWindowName as String] as? String) ?? ""
        results.append(WindowRecord(
            windowId: wid,
            pid: pid,
            processName: ownerName,
            title: title,
            left: Int(round(rect.origin.x)),
            top: Int(round(rect.origin.y)),
            width: Int(round(rect.size.width)),
            height: Int(round(rect.size.height)),
            dpiScale: scale
        ))
    }
    return results
}

func windowToDict(_ w: WindowRecord) -> [String: Any] {
    return [
        "windowId": w.windowId,
        "pid": Int(w.pid),
        "processName": w.processName,
        "title": w.title,
        "left": w.left,
        "top": w.top,
        "width": w.width,
        "height": w.height,
        "dpi": Int(round(72.0 * w.dpiScale)),
        "dpiScale": w.dpiScale,
        "isMinimized": false
    ]
}

func findWindowById(_ windowId: Int64) throws -> WindowRecord {
    let all = listWindows(processFilter: nil)
    if let hit = all.first(where: { $0.windowId == windowId }) {
        return hit
    }
    throw NSError(domain: "GwrComputer", code: 2, userInfo: [NSLocalizedDescriptionKey: "目标窗口不存在或已最小化"])
}

func findDingTalk() throws -> WindowRecord {
    let findApps: () -> [NSRunningApplication] = {
        NSWorkspace.shared.runningApplications.filter {
            $0.bundleIdentifier == "com.alibaba.DingTalkMac" ||
            ($0.localizedName?.caseInsensitiveCompare("DingTalk") == .orderedSame) ||
            ($0.localizedName == "钉钉")
        }
    }
    let findBestWindow: ([NSRunningApplication]) -> WindowRecord? = { apps in
        let pids = Set(apps.map { $0.processIdentifier })
        let candidates = listWindows(processFilter: nil).filter { pids.contains($0.pid) && $0.width >= 200 && $0.height >= 150 }
        return candidates.max(by: { ($0.width * $0.height) < ($1.width * $1.height) })
    }
    var dingtalkApps = findApps()
    guard !dingtalkApps.isEmpty else {
        throw NSError(domain: "GwrComputer", code: 3, userInfo: [NSLocalizedDescriptionKey: "未找到正在运行的钉钉应用，请先打开钉钉桌面客户端"])
    }
    if let best = findBestWindow(dingtalkApps) {
        return best
    }
    // 窗口被隐藏或关到 Dock 时，先通过 NSRunningApplication 唤醒，再用 open -a DingTalk 触发主窗口
    for app in dingtalkApps {
        app.unhide()
        app.activate(options: [.activateAllWindows, .activateIgnoringOtherApps])
    }
    Thread.sleep(forTimeInterval: 0.4)
    dingtalkApps = findApps()
    if let best = findBestWindow(dingtalkApps) {
        return best
    }
    let openProc = Process()
    openProc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    if let bundleUrl = dingtalkApps.first?.bundleURL {
        openProc.arguments = [bundleUrl.path]
    } else {
        openProc.arguments = ["-a", "DingTalk"]
    }
    try? openProc.run()
    for _ in 0..<14 {
        Thread.sleep(forTimeInterval: 0.25)
        dingtalkApps = findApps()
        if let best = findBestWindow(dingtalkApps) {
            return best
        }
    }
    throw NSError(domain: "GwrComputer", code: 4, userInfo: [NSLocalizedDescriptionKey: "钉钉正在运行，但未能自动调出可见主窗口"])
}

func assertTargetFrontmost(targetPid: Int32, expectedProcess: String?) throws {
    guard let front = NSWorkspace.shared.frontmostApplication else {
        throw NSError(domain: "GwrComputer", code: 5, userInfo: [NSLocalizedDescriptionKey: "window_not_focused: 当前无前台应用，已中止操作"])
    }
    if let expected = expectedProcess, !expected.isEmpty {
        let isDingTalk = expected.caseInsensitiveCompare("DingTalk") == .orderedSame
        if isDingTalk {
            let ok = front.bundleIdentifier == "com.alibaba.DingTalkMac" ||
                     front.localizedName?.caseInsensitiveCompare("DingTalk") == .orderedSame ||
                     front.localizedName == "钉钉"
            if !ok {
                throw NSError(domain: "GwrComputer", code: 5, userInfo: [NSLocalizedDescriptionKey: "window_not_focused: 前台窗口不是钉钉（当前前台：\(front.localizedName ?? "未知")），已立即中止操作"])
            }
            return
        }
        if front.localizedName?.caseInsensitiveCompare(expected) != .orderedSame {
            throw NSError(domain: "GwrComputer", code: 5, userInfo: [NSLocalizedDescriptionKey: "window_not_focused: 前台窗口不是 \(expected)（当前前台：\(front.localizedName ?? "未知")），已立即中止操作"])
        }
        return
    }
    if front.processIdentifier != targetPid {
        throw NSError(domain: "GwrComputer", code: 5, userInfo: [NSLocalizedDescriptionKey: "window_not_focused: 前台窗口已切换为 \(front.localizedName ?? "其他应用")，已立即中止操作"])
    }
}

func ensureTargetFrontmost(targetPid: Int32, expectedProcess: String?, bringToFront: Bool) throws {
    if bringToFront {
        if let app = NSRunningApplication(processIdentifier: targetPid) {
            app.activate(options: [.activateIgnoringOtherApps])
            let deadline = Date().addingTimeInterval(0.45)
            while Date() < deadline {
                if NSWorkspace.shared.frontmostApplication?.processIdentifier == targetPid { break }
                Thread.sleep(forTimeInterval: 0.03)
            }
        }
    }
    try assertTargetFrontmost(targetPid: targetPid, expectedProcess: expectedProcess)
}

func captureWindow(op: [String: Any]) throws -> [String: Any] {
    guard let wid = (op["windowId"] as? NSNumber)?.int64Value else {
        throw NSError(domain: "GwrComputer", code: 6, userInfo: [NSLocalizedDescriptionKey: "缺少 windowId 参数"])
    }
    var win = try findWindowById(wid)
    if (op["bringToFront"] as? Bool) == true {
        if let app = NSRunningApplication(processIdentifier: win.pid) {
            app.activate(options: [.activateIgnoringOtherApps])
            Thread.sleep(forTimeInterval: 0.12)
            win = try findWindowById(wid)
        }
    }
    guard let cgImage = CGWindowListCreateImage(
        .null,
        .optionIncludingWindow,
        CGWindowID(win.windowId),
        [.boundsIgnoreFraming, .bestResolution]
    ) else {
        throw NSError(domain: "GwrComputer", code: 7, userInfo: [NSLocalizedDescriptionKey: "窗口截图失败，请检查 macOS「屏幕录制」权限"])
    }

    let maxEdge = (op["maxEdge"] as? Int) ?? 1280
    let quality = Double((op["jpegQuality"] as? Int) ?? 82) / 100.0
    let origW = cgImage.width
    let origH = cgImage.height
    let longEdge = max(origW, origH)
    let scale = (maxEdge > 0 && longEdge > maxEdge) ? Double(maxEdge) / Double(longEdge) : 1.0
    let outW = max(1, Int(round(Double(origW) * scale)))
    let outH = max(1, Int(round(Double(origH) * scale)))

    let rep: NSBitmapImageRep
    if outW != origW || outH != origH {
        guard let ctx = CGContext(
            data: nil,
            width: outW,
            height: outH,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else {
            throw NSError(domain: "GwrComputer", code: 8, userInfo: [NSLocalizedDescriptionKey: "创建缩放画布失败"])
        }
        ctx.interpolationQuality = .high
        ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: outW, height: outH))
        guard let scaled = ctx.makeImage() else {
            throw NSError(domain: "GwrComputer", code: 8, userInfo: [NSLocalizedDescriptionKey: "缩放截图失败"])
        }
        rep = NSBitmapImageRep(cgImage: scaled)
    } else {
        rep = NSBitmapImageRep(cgImage: cgImage)
    }

    guard let jpegData = rep.representation(using: .jpeg, properties: [.compressionFactor: quality]) else {
        throw NSError(domain: "GwrComputer", code: 9, userInfo: [NSLocalizedDescriptionKey: "JPEG 编码失败"])
    }

    return [
        "ok": true,
        "windowId": win.windowId,
        "pid": Int(win.pid),
        "processName": win.processName,
        "title": win.title,
        "windowLeft": win.left,
        "windowTop": win.top,
        "windowWidth": win.width,
        "windowHeight": win.height,
        "dpi": Int(round(72.0 * win.dpiScale)),
        "dpiScale": win.dpiScale,
        "imageWidth": outW,
        "imageHeight": outH,
        "pixelToWindowScaleX": Double(win.width) / Double(outW),
        "pixelToWindowScaleY": Double(win.height) / Double(outH),
        "format": "jpeg",
        "sha256": sha256Hex(jpegData),
        "dataUrl": "data:image/jpeg;base64,\(jpegData.base64EncodedString())"
    ]
}

func axString(_ element: AXUIElement, _ attr: String) -> String {
    var value: CFTypeRef?
    if AXUIElementCopyAttributeValue(element, attr as CFString, &value) == .success, let str = value as? String {
        return str
    }
    return ""
}

func axRect(_ element: AXUIElement) -> CGRect? {
    var posRef: CFTypeRef?
    var sizeRef: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, kAXPositionAttribute as CFString, &posRef) == .success,
          AXUIElementCopyAttributeValue(element, kAXSizeAttribute as CFString, &sizeRef) == .success,
          let posVal = posRef,
          let sizeVal = sizeRef else {
        return nil
    }
    var pt = CGPoint.zero
    var sz = CGSize.zero
    guard AXValueGetValue(posVal as! AXValue, .cgPoint, &pt),
          AXValueGetValue(sizeVal as! AXValue, .cgSize, &sz),
          sz.width > 0, sz.height > 0 else {
        return nil
    }
    return CGRect(origin: pt, size: sz)
}

func runVisionOcr(_ cgImage: CGImage, winWidth: Int, winHeight: Int, maxElements: Int) -> [[String: Any]] {
    var ocrItems: [[String: Any]] = []
    let request = VNRecognizeTextRequest { req, _ in
        guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
        for obs in observations {
            guard let top = obs.topCandidates(1).first else { continue }
            let text = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if text.isEmpty { continue }
            // Vision boundingBox 为归一化左下角原点，转换为窗口左上角像素坐标
            let bb = obs.boundingBox
            let left = max(0, Int(round(bb.origin.x * Double(winWidth))))
            let right = min(winWidth, Int(round((bb.origin.x + bb.size.width) * Double(winWidth))))
            let topY = max(0, Int(round((1.0 - bb.origin.y - bb.size.height) * Double(winHeight))))
            let bottomY = min(winHeight, Int(round((1.0 - bb.origin.y) * Double(winHeight))))
            if right - left < 4 || bottomY - topY < 4 { continue }
            ocrItems.append([
                "source": "ocr",
                "label": text,
                "value": "",
                "controlType": "OcrText",
                "clickable": true,
                "editable": false,
                "focused": false,
                "isDialog": false,
                "isEnabled": true,
                "uiaIndex": NSNull(),
                "states": [String](),
                "bounds": ["left": left, "top": topY, "right": right, "bottom": bottomY],
                "center": ["localX": (left + right) / 2, "localY": (topY + bottomY) / 2]
            ])
            if ocrItems.count >= maxElements { break }
        }
    }
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try? handler.perform([request])
    return ocrItems
}

func fuseObservedElements(
    uiaItems: [[String: Any]],
    ocrItems: [[String: Any]],
    winWidth: Int,
    winHeight: Int,
    maxElements: Int
) -> [[String: Any]] {
    let winArea = Double(max(1, winWidth * winHeight))
    var merged: [[String: Any]] = []

    func boundsOf(_ item: [String: Any]) -> (Int, Int, Int, Int)? {
        guard let b = item["bounds"] as? [String: Any],
              let l = b["left"] as? Int,
              let t = b["top"] as? Int,
              let r = b["right"] as? Int,
              let bt = b["bottom"] as? Int else { return nil }
        return (l, t, r, bt)
    }

    for u in uiaItems {
        guard let (l, t, r, bt) = boundsOf(u) else { continue }
        let w = r - l
        let h = bt - t
        if w < 6 || h < 6 { continue }
        let editable = (u["editable"] as? Bool) ?? false
        let isDialog = (u["isDialog"] as? Bool) ?? false
        let label = ((u["label"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let val = ((u["value"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let hasText = !label.isEmpty || !val.isEmpty
        if Double(w * h) / winArea > 0.45 && !editable { continue }
        if !hasText && !editable && !isDialog { continue }
        merged.append(u)
        if merged.count >= maxElements { break }
    }

    for o in ocrItems {
        if merged.count >= maxElements { break }
        guard let (ol, ot, or_, ob) = boundsOf(o) else { continue }
        let oArea = Double(max(1, (or_ - ol) * (ob - ot)))
        let oLabel = (o["label"] as? String) ?? ""
        let ocx = (ol + or_) / 2
        let ocy = (ot + ob) / 2
        var covered = false
        for ex in merged {
            guard let (el, et, er, eb) = boundsOf(ex) else { continue }
            let eArea = Double(max(1, (er - el) * (eb - et)))
            let ix1 = max(ol, el)
            let iy1 = max(ot, et)
            let ix2 = min(or_, er)
            let iy2 = min(ob, eb)
            let inter = (ix2 > ix1 && iy2 > iy1) ? Double((ix2 - ix1) * (iy2 - iy1)) : 0.0
            let minArea = min(oArea, eArea)
            let exLabel = (ex["label"] as? String) ?? ""
            let exSource = (ex["source"] as? String) ?? ""
            if minArea > 0 && (inter / minArea) > 0.6 {
                if exSource == "ocr" || eArea <= oArea * 4.0 || exLabel == oLabel {
                    covered = true
                    break
                }
            }
            if exLabel == oLabel && abs(((el + er) / 2) - ocx) < 10 && abs(((et + eb) / 2) - ocy) < 10 {
                covered = true
                break
            }
        }
        if !covered { merged.append(o) }
    }

    merged.sort { a, b in
        guard let (al, at, _, _) = boundsOf(a), let (bl, bt, _, _) = boundsOf(b) else { return false }
        let rowA = at / 18
        let rowB = bt / 18
        return rowA != rowB ? rowA < rowB : al < bl
    }

    return merged.enumerated().map { idx, item in
        var copy = item
        copy["index"] = idx + 1
        return copy
    }
}

func annotateAndEncodeCgImage(
    _ cgImage: CGImage,
    elements: [[String: Any]],
    winWidth: Int,
    winHeight: Int,
    maxEdge: Int,
    quality: Double,
    annotate: Bool
) throws -> [String: Any] {
    let origW = cgImage.width
    let origH = cgImage.height
    let longEdge = max(origW, origH)
    let scale = (maxEdge > 0 && longEdge > maxEdge) ? Double(maxEdge) / Double(longEdge) : 1.0
    let outW = max(1, Int(round(Double(origW) * scale)))
    let outH = max(1, Int(round(Double(origH) * scale)))

    guard let ctx = CGContext(
        data: nil,
        width: outW,
        height: outH,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        throw NSError(domain: "GwrComputer", code: 8, userInfo: [NSLocalizedDescriptionKey: "创建标注画布失败"])
    }
    ctx.interpolationQuality = .high
    ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: outW, height: outH))

    if annotate && !elements.isEmpty {
        let sx = Double(outW) / Double(max(1, winWidth))
        let sy = Double(outH) / Double(max(1, winHeight))
        let nsCtx = NSGraphicsContext(cgContext: ctx, flipped: true)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = nsCtx
        ctx.translateBy(x: 0, y: CGFloat(outH))
        ctx.scaleBy(x: 1, y: -1)

        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.boldSystemFont(ofSize: 11),
            .foregroundColor: NSColor.white
        ]
        for el in elements {
            guard let idx = el["index"] as? Int,
                  let b = el["bounds"] as? [String: Any],
                  let l = b["left"] as? Int,
                  let t = b["top"] as? Int,
                  let r = b["right"] as? Int,
                  let bt = b["bottom"] as? Int else { continue }
            let rx = CGFloat(Double(l) * sx)
            let ry = CGFloat(Double(t) * sy)
            let rw = max(6, CGFloat(Double(r - l) * sx))
            let rh = max(6, CGFloat(Double(bt - t) * sy))

            NSColor(calibratedRed: 0.86, green: 0.15, blue: 0.15, alpha: 0.9).setStroke()
            let boxPath = NSBezierPath(rect: NSRect(x: rx, y: ry, width: rw, height: rh))
            boxPath.lineWidth = 2.0
            boxPath.stroke()

            let tag = NSString(string: "\(idx)")
            let tagSize = tag.size(withAttributes: attrs)
            let bw = max(16, tagSize.width + 6)
            let bh = max(14, tagSize.height + 2)
            let tx = max(0, min(CGFloat(outW) - bw, rx))
            let ty = ry >= bh + 2 ? ry - bh : min(CGFloat(outH) - bh, ry)
            NSColor(calibratedRed: 0.86, green: 0.15, blue: 0.15, alpha: 0.92).setFill()
            NSBezierPath(rect: NSRect(x: tx, y: ty, width: bw, height: bh)).fill()
            tag.draw(at: NSPoint(x: tx + 3, y: ty + 1), withAttributes: attrs)
        }
        NSGraphicsContext.restoreGraphicsState()
    }

    guard let finalImg = ctx.makeImage() else {
        throw NSError(domain: "GwrComputer", code: 8, userInfo: [NSLocalizedDescriptionKey: "生成标注图片失败"])
    }
    let rep = NSBitmapImageRep(cgImage: finalImg)
    guard let jpegData = rep.representation(using: .jpeg, properties: [.compressionFactor: quality]) else {
        throw NSError(domain: "GwrComputer", code: 9, userInfo: [NSLocalizedDescriptionKey: "JPEG 编码失败"])
    }
    return [
        "imageWidth": outW,
        "imageHeight": outH,
        "pixelToWindowScaleX": Double(winWidth) / Double(outW),
        "pixelToWindowScaleY": Double(winHeight) / Double(outH),
        "format": "jpeg",
        "annotated": annotate,
        "sha256": sha256Hex(jpegData),
        "dataUrl": "data:image/jpeg;base64,\(jpegData.base64EncodedString())"
    ]
}

func observeWindow(op: [String: Any]) throws -> [String: Any] {
    guard let wid = (op["windowId"] as? NSNumber)?.int64Value else {
        throw NSError(domain: "GwrComputer", code: 6, userInfo: [NSLocalizedDescriptionKey: "缺少 windowId 参数"])
    }
    var win = try findWindowById(wid)
    if (op["bringToFront"] as? Bool) == true {
        if let app = NSRunningApplication(processIdentifier: win.pid) {
            app.activate(options: [.activateIgnoringOtherApps])
            Thread.sleep(forTimeInterval: 0.1)
            win = try findWindowById(wid)
        }
    }
    let includeUia = (op["includeUia"] as? Bool) ?? true
    let includeOcr = (op["includeOcr"] as? Bool) ?? true
    let includeScreenshot = (op["includeScreenshot"] as? Bool) ?? false
    let annotate = (op["annotate"] as? Bool) ?? true
    let maxNodes = max(20, (op["maxNodes"] as? Int) ?? 90)
    let maxEdge = (op["maxEdge"] as? Int) ?? 1280
    let quality = Double((op["jpegQuality"] as? Int) ?? 72) / 100.0
    let query = ((op["query"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

    var uiaMapped: [[String: Any]] = []
    if includeUia && AXIsProcessTrusted() {
        let tree = try getUiaTree(op: ["windowId": win.windowId, "maxNodes": max(180, maxNodes * 2), "maxDepth": 14])
        if let rawEls = tree["elements"] as? [[String: Any]] {
            for u in rawEls {
                guard let rect = u["rect"] as? [String: Any],
                      let rl = rect["left"] as? Int,
                      let rt = rect["top"] as? Int,
                      let rw = rect["width"] as? Int,
                      let rh = rect["height"] as? Int else { continue }
                let cl = max(0, min(win.width - 1, rl - win.left))
                let ct = max(0, min(win.height - 1, rt - win.top))
                let cr = max(cl + 1, min(win.width, rl - win.left + rw))
                let cb = max(ct + 1, min(win.height, rt - win.top + rh))
                if cr - cl < 4 || cb - ct < 4 { continue }
                let role = (u["controlType"] as? String) ?? ""
                let editable = role.contains("TextField") || role.contains("TextArea") || role.contains("ComboBox")
                let clickable = editable || role.contains("Button") || role.contains("Link") || role.contains("MenuItem") || role.contains("CheckBox") || role.contains("RadioButton") || role.contains("Tab")
                uiaMapped.append([
                    "source": "uia",
                    "label": (u["name"] as? String) ?? "",
                    "value": (u["value"] as? String) ?? "",
                    "controlType": role,
                    "clickable": clickable,
                    "editable": editable,
                    "focused": false,
                    "isDialog": (u["isDialog"] as? Bool) ?? false,
                    "isEnabled": (u["isEnabled"] as? Bool) ?? true,
                    "uiaIndex": (u["index"] as? Int) ?? NSNull(),
                    "states": [String](),
                    "bounds": ["left": cl, "top": ct, "right": cr, "bottom": cb],
                    "center": ["localX": (cl + cr) / 2, "localY": (ct + cb) / 2]
                ])
            }
        }
    }

    var cgImage: CGImage? = nil
    if includeOcr || includeScreenshot {
        cgImage = CGWindowListCreateImage(
            .null,
            .optionIncludingWindow,
            CGWindowID(win.windowId),
            [.boundsIgnoreFraming, .bestResolution]
        )
    }

    var ocrItems: [[String: Any]] = []
    let ocrAvailable = cgImage != nil && includeOcr
    if let img = cgImage, includeOcr {
        ocrItems = runVisionOcr(img, winWidth: win.width, winHeight: win.height, maxElements: max(80, maxNodes))
    }

    var fused = fuseObservedElements(
        uiaItems: uiaMapped,
        ocrItems: ocrItems,
        winWidth: win.width,
        winHeight: win.height,
        maxElements: maxNodes
    )

    if !query.isEmpty {
        fused = fused.filter { el in
            let hay = "\((el["label"] as? String) ?? "") \((el["value"] as? String) ?? "") \((el["controlType"] as? String) ?? "")"
            return hay.localizedCaseInsensitiveContains(query)
        }
    }

    var screenshotObj: Any = NSNull()
    if includeScreenshot, let img = cgImage {
        screenshotObj = try annotateAndEncodeCgImage(
            img,
            elements: fused,
            winWidth: win.width,
            winHeight: win.height,
            maxEdge: maxEdge,
            quality: quality,
            annotate: annotate
        )
    }

    return [
        "ok": true,
        "windowId": win.windowId,
        "pid": Int(win.pid),
        "processName": win.processName,
        "title": win.title,
        "windowLeft": win.left,
        "windowTop": win.top,
        "windowWidth": win.width,
        "windowHeight": win.height,
        "dpi": Int(round(72.0 * win.dpiScale)),
        "dpiScale": win.dpiScale,
        "ocrAvailable": ocrAvailable,
        "uiaCount": uiaMapped.count,
        "ocrCount": ocrItems.count,
        "elements": fused,
        "screenshot": screenshotObj
    ]
}

func getUiaTree(op: [String: Any]) throws -> [String: Any] {
    try checkAccessibilityOrThrow()
    guard let wid = (op["windowId"] as? NSNumber)?.int64Value else {
        throw NSError(domain: "GwrComputer", code: 6, userInfo: [NSLocalizedDescriptionKey: "缺少 windowId 参数"])
    }
    let win = try findWindowById(wid)
    let query = ((op["query"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let maxNodes = (op["maxNodes"] as? Int) ?? 220
    let maxDepth = (op["maxDepth"] as? Int) ?? 14

    let appEl = AXUIElementCreateApplication(win.pid)
    var elements: [[String: Any]] = []
    var treeLines: [String] = []
    var cache: [Int: CachedElement] = [:]
    var nextIdx = 0
    var visited = 0

    func walk(_ node: AXUIElement, _ depth: Int) {
        if visited >= maxNodes || depth > maxDepth { return }
        visited += 1
        let role = axString(node, kAXRoleAttribute)
        let title = axString(node, kAXTitleAttribute)
        let desc = axString(node, kAXDescriptionAttribute)
        let value = axString(node, kAXValueAttribute)
        let name = !title.isEmpty ? title : desc
        let matches = query.isEmpty ||
            name.localizedCaseInsensitiveContains(query) ||
            value.localizedCaseInsensitiveContains(query)

        if (!name.isEmpty || !value.isEmpty) && matches {
            let idx = nextIdx
            nextIdx += 1
            cache[idx] = CachedElement(element: node, name: name)
            let rectObj: Any
            if let r = axRect(node) {
                rectObj = [
                    "left": Int(round(r.origin.x)),
                    "top": Int(round(r.origin.y)),
                    "width": Int(round(r.size.width)),
                    "height": Int(round(r.size.height))
                ]
            } else {
                rectObj = NSNull()
            }
            elements.append([
                "index": idx,
                "name": name,
                "controlType": role,
                "automationId": "",
                "className": role,
                "value": String(value.prefix(120)),
                "isEnabled": true,
                "isDialog": role == "AXSheet" || role == "AXDialog",
                "windowId": win.windowId,
                "rect": rectObj,
                "actions": ["Invoke"]
            ])
            let indent = String(repeating: "  ", count: min(depth, 6))
            treeLines.append("\(indent)\(idx) \(role) \(name)")
        }

        var childrenRef: CFTypeRef?
        if AXUIElementCopyAttributeValue(node, kAXChildrenAttribute as CFString, &childrenRef) == .success,
           let children = childrenRef as? [AXUIElement] {
            for child in children {
                if visited >= maxNodes { break }
                walk(child, depth + 1)
            }
        }
    }

    var windowsRef: CFTypeRef?
    if AXUIElementCopyAttributeValue(appEl, kAXWindowsAttribute as CFString, &windowsRef) == .success,
       let axWindows = windowsRef as? [AXUIElement] {
        for axWin in axWindows {
            walk(axWin, 0)
        }
    }

    elementCache[win.windowId] = cache
    return [
        "ok": true,
        "windowId": win.windowId,
        "elements": elements,
        "treeLines": treeLines
    ]
}

func sendLeftClick(screenX: Double, screenY: Double) {
    let pt = CGPoint(x: screenX, y: screenY)
    if let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: pt, mouseButton: .left),
       let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: pt, mouseButton: .left) {
        down.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.025)
        up.post(tap: .cghidEventTap)
    }
}

func resolveKeyCode(_ key: String) throws -> CGKeyCode {
    switch key.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
    case "enter", "return": return 36
    case "tab": return 48
    case "space": return 49
    case "backspace": return 51
    case "escape", "esc": return 53
    case "delete": return 117
    case "left": return 123
    case "right": return 124
    case "down": return 125
    case "up": return 126
    case "a": return 0
    case "c": return 8
    case "v": return 9
    case "x": return 7
    case "z": return 6
    default:
        throw NSError(domain: "GwrComputer", code: 10, userInfo: [NSLocalizedDescriptionKey: "不支持的按键：\(key)"])
    }
}

func sendKeyCombo(keyCode: CGKeyCode, flags: CGEventFlags) {
    if let down = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: true),
       let up = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: false) {
        down.flags = flags
        up.flags = flags
        down.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.015)
        up.post(tap: .cghidEventTap)
    }
}

func sendUnicodeText(_ text: String) {
    let utf16 = Array(text.utf16)
    if let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true),
       let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false) {
        down.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: utf16)
        up.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: utf16)
        down.post(tap: .cghidEventTap)
        up.post(tap: .cghidEventTap)
    }
}

func setClipboardText(_ text: String) {
    let pb = NSPasteboard.general
    pb.clearContents()
    pb.setString(text, forType: .string)
}

func handleOperation(_ op: [String: Any]) throws -> [String: Any] {
    let name = (op["op"] as? String) ?? ""
    switch name {
    case "ping":
        return ["ok": true, "platform": "macos"]
    case "list_windows":
        let filter = op["processName"] as? String
        return ["ok": true, "windows": listWindows(processFilter: filter).map(windowToDict)]
    case "find_dingtalk":
        return ["ok": true, "window": windowToDict(try findDingTalk())]
    case "capture_window":
        return try captureWindow(op: op)
    case "observe_window":
        return try observeWindow(op: op)
    case "hud_update":
        return ["ok": true, "shown": false]
    case "hud_hide":
        return ["ok": true]
    case "get_uia_tree":
        return try getUiaTree(op: op)
    case "click_element":
        try checkAccessibilityOrThrow()
        guard let wid = (op["windowId"] as? NSNumber)?.int64Value,
              let idx = op["elementIndex"] as? Int,
              let entry = elementCache[wid]?[idx] else {
            throw NSError(domain: "GwrComputer", code: 11, userInfo: [NSLocalizedDescriptionKey: "stale_element: 未找到指定辅助功能元素"])
        }
        if let forbidden = op["forbiddenKeywords"] as? [String] {
            let norm = entry.name.lowercased()
            for kw in forbidden where !kw.isEmpty && norm.contains(kw.lowercased()) {
                throw NSError(domain: "GwrComputer", code: 12, userInfo: [NSLocalizedDescriptionKey: "forbidden_action: 禁止点击包含「\(kw)」的控件（\(entry.name)）"])
            }
        }
        let status = AXUIElementPerformAction(entry.element, kAXPressAction as CFString)
        guard status == .success else {
            throw NSError(domain: "GwrComputer", code: 13, userInfo: [NSLocalizedDescriptionKey: "AXPress 调用失败（错误码：\(status.rawValue)）"])
        }
        return ["ok": true, "path": "ax", "name": entry.name]
    case "click_point":
        guard let wid = (op["windowId"] as? NSNumber)?.int64Value,
              let localX = (op["localX"] as? NSNumber)?.doubleValue,
              let localY = (op["localY"] as? NSNumber)?.doubleValue else {
            throw NSError(domain: "GwrComputer", code: 14, userInfo: [NSLocalizedDescriptionKey: "缺少点击坐标参数"])
        }
        let expected = op["expectedProcess"] as? String
        let bring = (op["bringToFront"] as? Bool) ?? true
        let count = max(1, (op["clickCount"] as? Int) ?? 1)
        var win = try findWindowById(wid)
        try ensureTargetFrontmost(targetPid: win.pid, expectedProcess: expected, bringToFront: bring)
        win = try findWindowById(wid)
        let sx = Double(win.left) + localX
        let sy = Double(win.top) + localY
        for i in 0..<count {
            try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
            sendLeftClick(screenX: sx, screenY: sy)
            if i + 1 < count { Thread.sleep(forTimeInterval: 0.04) }
        }
        return ["ok": true, "screenX": Int(round(sx)), "screenY": Int(round(sy)), "localX": Int(round(localX)), "localY": Int(round(localY))]
    case "paste_text":
        guard let wid = (op["windowId"] as? NSNumber)?.int64Value,
              let text = op["text"] as? String else {
            throw NSError(domain: "GwrComputer", code: 15, userInfo: [NSLocalizedDescriptionKey: "缺少粘贴参数"])
        }
        let expected = op["expectedProcess"] as? String
        let clipDelay = Double((op["clipboardDelayMs"] as? Int) ?? 40) / 1000.0
        let afterDelay = Double((op["afterPasteDelayMs"] as? Int) ?? 130) / 1000.0
        let win = try findWindowById(wid)
        try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
        setClipboardText(text)
        Thread.sleep(forTimeInterval: clipDelay)
        try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
        sendKeyCombo(keyCode: 9, flags: .maskCommand) // Cmd+V
        Thread.sleep(forTimeInterval: afterDelay)
        return ["ok": true, "length": text.count]
    case "press_key":
        guard let wid = (op["windowId"] as? NSNumber)?.int64Value,
              let key = op["key"] as? String else {
            throw NSError(domain: "GwrComputer", code: 16, userInfo: [NSLocalizedDescriptionKey: "缺少按键参数"])
        }
        let expected = op["expectedProcess"] as? String
        let mods = (op["modifiers"] as? [String]) ?? []
        var flags: CGEventFlags = []
        for m in mods.map({ $0.lowercased() }) {
            if m == "cmd" || m == "command" || m == "cmdorctrl" { flags.insert(.maskCommand) }
            if m == "ctrl" || m == "control" { flags.insert(.maskControl) }
            if m == "shift" { flags.insert(.maskShift) }
            if m == "alt" || m == "option" { flags.insert(.maskAlternate) }
        }
        let win = try findWindowById(wid)
        try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
        sendKeyCombo(keyCode: try resolveKeyCode(key), flags: flags)
        Thread.sleep(forTimeInterval: Double((op["delayMs"] as? Int) ?? 50) / 1000.0)
        return ["ok": true]
    case "type_text":
        guard let wid = (op["windowId"] as? NSNumber)?.int64Value,
              let text = op["text"] as? String else {
            throw NSError(domain: "GwrComputer", code: 17, userInfo: [NSLocalizedDescriptionKey: "缺少输入文本参数"])
        }
        let expected = op["expectedProcess"] as? String
        let win = try findWindowById(wid)
        try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
        sendUnicodeText(text)
        Thread.sleep(forTimeInterval: Double((op["delayMs"] as? Int) ?? 40) / 1000.0)
        return ["ok": true, "length": text.count]
    case "scroll":
        guard let wid = (op["windowId"] as? NSNumber)?.int64Value,
              let localX = (op["localX"] as? NSNumber)?.doubleValue,
              let localY = (op["localY"] as? NSNumber)?.doubleValue,
              let deltaY = op["deltaY"] as? Int else {
            throw NSError(domain: "GwrComputer", code: 18, userInfo: [NSLocalizedDescriptionKey: "缺少滚动参数"])
        }
        let expected = op["expectedProcess"] as? String
        let bring = (op["bringToFront"] as? Bool) ?? true
        var win = try findWindowById(wid)
        try ensureTargetFrontmost(targetPid: win.pid, expectedProcess: expected, bringToFront: bring)
        win = try findWindowById(wid)
        let pt = CGPoint(x: Double(win.left) + localX, y: Double(win.top) + localY)
        CGWarpMouseCursorPosition(pt)
        try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
        let lines = Int32(deltaY / 40)
        if let ev = CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: lines, wheel2: 0, wheel3: 0) {
            ev.post(tap: .cghidEventTap)
        }
        Thread.sleep(forTimeInterval: 0.08)
        return ["ok": true]
    case "drag":
        guard let wid = (op["windowId"] as? NSNumber)?.int64Value,
              let startX = (op["startLocalX"] as? NSNumber)?.doubleValue,
              let startY = (op["startLocalY"] as? NSNumber)?.doubleValue,
              let endX = (op["endLocalX"] as? NSNumber)?.doubleValue,
              let endY = (op["endLocalY"] as? NSNumber)?.doubleValue else {
            throw NSError(domain: "GwrComputer", code: 21, userInfo: [NSLocalizedDescriptionKey: "缺少拖拽参数"])
        }
        let expected = op["expectedProcess"] as? String
        let steps = max(4, min(40, (op["steps"] as? Int) ?? 12))
        let durationSec = Double((op["durationMs"] as? Int) ?? 180) / 1000.0
        var win = try findWindowById(wid)
        try ensureTargetFrontmost(targetPid: win.pid, expectedProcess: expected, bringToFront: true)
        win = try findWindowById(wid)
        let p0 = CGPoint(x: Double(win.left) + startX, y: Double(win.top) + startY)
        let p1 = CGPoint(x: Double(win.left) + endX, y: Double(win.top) + endY)
        try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
        CGWarpMouseCursorPosition(p0)
        Thread.sleep(forTimeInterval: 0.03)
        CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: p0, mouseButton: .left)?.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.04)
        for i in 1...steps {
            let t = Double(i) / Double(steps)
            let cur = CGPoint(x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t)
            CGEvent(mouseEventSource: nil, mouseType: .leftMouseDragged, mouseCursorPosition: cur, mouseButton: .left)?.post(tap: .cghidEventTap)
            Thread.sleep(forTimeInterval: max(0.008, durationSec / Double(steps)))
        }
        CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: p1, mouseButton: .left)?.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.04)
        return ["ok": true]
    case "batch_click_points":
        guard let wid = (op["windowId"] as? NSNumber)?.int64Value,
              let pts = op["points"] as? [[String: Any]] else {
            throw NSError(domain: "GwrComputer", code: 22, userInfo: [NSLocalizedDescriptionKey: "缺少批量坐标点参数"])
        }
        let expected = op["expectedProcess"] as? String
        let delaySec = Double((op["delayMs"] as? Int) ?? 120) / 1000.0
        var win = try findWindowById(wid)
        try ensureTargetFrontmost(targetPid: win.pid, expectedProcess: expected, bringToFront: true)
        win = try findWindowById(wid)
        var clicked = 0
        for pt in pts {
            guard let lx = (pt["localX"] as? NSNumber)?.doubleValue,
                  let ly = (pt["localY"] as? NSNumber)?.doubleValue else { continue }
            try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
            sendLeftClick(screenX: Double(win.left) + lx, screenY: Double(win.top) + ly)
            clicked += 1
            Thread.sleep(forTimeInterval: delaySec)
        }
        return ["ok": true, "clicked": clicked]
    case "batch_click":
        guard let wid = (op["windowId"] as? NSNumber)?.int64Value,
              let localX = (op["localX"] as? NSNumber)?.doubleValue,
              let localY = (op["localY"] as? NSNumber)?.doubleValue,
              let count = op["count"] as? Int else {
            throw NSError(domain: "GwrComputer", code: 19, userInfo: [NSLocalizedDescriptionKey: "缺少批量点击参数"])
        }
        let expected = op["expectedProcess"] as? String
        let delaySec = Double((op["delayMs"] as? Int) ?? 140) / 1000.0
        var win = try findWindowById(wid)
        try ensureTargetFrontmost(targetPid: win.pid, expectedProcess: expected, bringToFront: true)
        win = try findWindowById(wid)
        let sx = Double(win.left) + localX
        let sy = Double(win.top) + localY
        for _ in 0..<max(0, count) {
            try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
            sendLeftClick(screenX: sx, screenY: sy)
            Thread.sleep(forTimeInterval: delaySec)
        }
        return ["ok": true, "clicked": max(0, count)]
    case "batch_fill_rows":
        guard let wid = (op["windowId"] as? NSNumber)?.int64Value,
              let startX = (op["startLocalX"] as? NSNumber)?.doubleValue,
              let startY = (op["startLocalY"] as? NSNumber)?.doubleValue,
              let items = op["items"] as? [String] else {
            throw NSError(domain: "GwrComputer", code: 20, userInfo: [NSLocalizedDescriptionKey: "缺少批量填写参数"])
        }
        let expected = op["expectedProcess"] as? String
        let progress = (op["progressValue"] as? String) ?? "100"
        let clipDelay = Double((op["clipboardDelayMs"] as? Int) ?? 40) / 1000.0
        let pasteDelay = Double((op["pasteDelayMs"] as? Int) ?? 130) / 1000.0
        let tabDelay = Double((op["tabDelayMs"] as? Int) ?? 65) / 1000.0
        var win = try findWindowById(wid)
        try ensureTargetFrontmost(targetPid: win.pid, expectedProcess: expected, bringToFront: true)
        win = try findWindowById(wid)
        let sx = Double(win.left) + startX
        let sy = Double(win.top) + startY
        try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
        sendLeftClick(screenX: sx, screenY: sy)
        Thread.sleep(forTimeInterval: 0.12)
        let started = Date()
        for (i, text) in items.enumerated() {
            try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
            setClipboardText(text)
            Thread.sleep(forTimeInterval: clipDelay)
            try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
            sendKeyCombo(keyCode: 0, flags: .maskCommand)
            Thread.sleep(forTimeInterval: 0.02)
            sendKeyCombo(keyCode: 9, flags: .maskCommand)
            Thread.sleep(forTimeInterval: pasteDelay)
            try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
            sendKeyCombo(keyCode: 48, flags: [])
            Thread.sleep(forTimeInterval: tabDelay)
            if !progress.isEmpty {
                try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
                sendKeyCombo(keyCode: 0, flags: .maskCommand)
                Thread.sleep(forTimeInterval: 0.015)
                sendUnicodeText(progress)
                Thread.sleep(forTimeInterval: tabDelay)
            }
            if i + 1 < items.count {
                try assertTargetFrontmost(targetPid: win.pid, expectedProcess: expected)
                sendKeyCombo(keyCode: 48, flags: [])
                Thread.sleep(forTimeInterval: tabDelay)
            }
        }
        let elapsedMs = Int64(Date().timeIntervalSince(started) * 1000.0)
        return ["ok": true, "filledCount": items.count, "elapsedMs": elapsedMs]
    default:
        throw NSError(domain: "GwrComputer", code: 99, userInfo: [NSLocalizedDescriptionKey: "未知桌面操作：\(name)"])
    }
}

func emitJson(_ dict: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
       let line = String(data: data, encoding: .utf8) {
        print(line)
        fflush(stdout)
    }
}

if CommandLine.arguments.contains("-Serve") {
    print("{\"ready\":true}")
    fflush(stdout)
    while let line = readLine() {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { continue }
        var reqId: Any? = nil
        do {
            guard let data = trimmed.data(using: .utf8),
                  let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                emitJson(["ok": false, "error": "无效的 JSON 请求"])
                continue
            }
            reqId = obj["requestId"]
            var resp = try handleOperation(obj)
            if let id = reqId { resp["requestId"] = id }
            emitJson(resp)
        } catch {
            var resp: [String: Any] = ["ok": false, "error": error.localizedDescription]
            if let id = reqId { resp["requestId"] = id }
            emitJson(resp)
        }
    }
} else {
    emitJson(["ok": false, "error": "请使用 -Serve 模式启动 macOS 桌面自动化服务"])
    exit(1)
}
