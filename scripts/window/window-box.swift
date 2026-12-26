import Foundation
import CoreGraphics
import ImageIO
// usage: box <png>  -> prints "x y w h" of the app window (pixels), or "none"
let url = URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL
guard let src = CGImageSourceCreateWithURL(url, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { print("none"); exit(0) }
let w = img.width, h = img.height
var data = [UInt8](repeating: 0, count: w * h * 4)
let ctx = CGContext(data: &data, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
func px(_ x: Int, _ y: Int) -> (Int, Int, Int) { let i = (y * w + x) * 4; return (Int(data[i]), Int(data[i+1]), Int(data[i+2])) }
// the red traffic light: R high, G 70..120, B 60..110, found as a blob in the top-left 40% x 30%
var found: (Int, Int)? = nil
outer: for y in 0..<Int(Double(h) * 0.3) { for x in 0..<Int(Double(w) * 0.4) {
  let (r, g, b) = px(x, y)
  if r > 235 && g > 70 && g < 115 && b > 60 && b < 110 {
    // a blob: the pixel 10 to the right is also red
    let (r2, g2, b2) = px(min(x + 12, w - 1), y + 12 < h ? y + 12 : y)
    if r2 > 225 && g2 < 125 && b2 < 120 { found = (x, y); break outer }
  }
} }
guard let (rx, ry) = found else { print("none"); exit(0) }
// the dot is ~ 12 px (at 2x: 24) wide; the window's left edge is ~ 14px*2 left of the dot's left, top edge ~ 12*2 above its top
let left = max(0, rx - 28), top = max(0, ry - 24)
// right edge: along a row just inside the title bar, from the dot to the right, until the colour is no longer the bar's
let rowY = top + 10
let ref = px(rx + 200, rowY)
func far(_ a: (Int, Int, Int), _ b: (Int, Int, Int), _ t: Int) -> Bool { abs(a.0 - b.0) + abs(a.1 - b.1) + abs(a.2 - b.2) > t }
var right = w - 1
var x = rx + 200
var run = 0
while x < w { if far(px(x, rowY), ref, 40) { run += 1; if run >= 4 { right = x - run; break } } else { run = 0 }; x += 1 }
// bottom edge: down the strip just inside the left edge
let colX = left + 8
let ref2 = px(colX, top + 400)
var bottom = h - 1
var y = top + 400
run = 0
while y < h { if far(px(colX, y), ref2, 40) { run += 1; if run >= 4 { bottom = y - run; break } } else { run = 0 }; y += 1 }
print("\(left) \(top) \(right - left + 1) \(bottom - top + 1)")
