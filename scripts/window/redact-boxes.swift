import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
// usage: redact-boxes <in.png> <out.png> x y w h [x y w h ...]   fills each box with a solid dark grey (a visible redaction, not a blur)
let a = CommandLine.arguments
guard a.count >= 7, let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: a[1]) as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { exit(2) }
let w = img.width, h = img.height
let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
ctx.setFillColor(CGColor(red: 0.25, green: 0.25, blue: 0.28, alpha: 1))
var i = 3
while i + 3 < a.count {
  let x = Double(a[i])!, y = Double(a[i + 1])!, bw = Double(a[i + 2])!, bh = Double(a[i + 3])!
  ctx.fill(CGRect(x: x, y: Double(h) - y - bh, width: bw, height: bh)) // image rows run downwards
  i += 4
}
guard let out = ctx.makeImage(), let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[2]) as CFURL, UTType.png.identifier as CFString, 1, nil) else { exit(3) }
CGImageDestinationAddImage(dest, out, nil)
exit(CGImageDestinationFinalize(dest) ? 0 : 4)
