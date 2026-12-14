// Makes tests/assets/metadata/: small images with made-up metadata, written by macOS itself, so the tests don't only read
// files we built. Usage: swift scripts/make-metadata-fixtures.swift tests/assets/metadata
import Foundation
import ImageIO
import CoreGraphics
let dir = CommandLine.arguments[1]
let w = 320, h = 240
let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
ctx.setFillColor(CGColor(red: 0.5, green: 0.7, blue: 0.9, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
ctx.setFillColor(CGColor(red: 0.8, green: 0.3, blue: 0.2, alpha: 1)); ctx.fill(CGRect(x: 40, y: 40, width: 120, height: 90))
let img = ctx.makeImage()!
let gps: [CFString: Any] = [kCGImagePropertyGPSLatitude: 3.139, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 101.6869, kCGImagePropertyGPSLongitudeRef: "E"]
let full: [CFString: Any] = [
  kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFMake: "Example", kCGImagePropertyTIFFModel: "Camera 1", kCGImagePropertyTIFFArtist: "A. Person"],
  kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2026:01:02 03:04:05", kCGImagePropertyExifFNumber: 1.8],
  kCGImagePropertyGPSDictionary: gps]
let iptc: [CFString: Any] = [kCGImagePropertyIPTCDictionary: [kCGImagePropertyIPTCCity: "Town"]]
func write(_ name: String, _ type: String, _ props: [CFString: Any], thumb: Bool = false) {
  let url = URL(fileURLWithPath: dir + "/" + name) as CFURL
  guard let d = CGImageDestinationCreateWithURL(url, type as CFString, 1, nil) else { print("no", type); return }
  var p = props; p[kCGImageDestinationLossyCompressionQuality] = 0.5
  if thumb { p[kCGImageDestinationEmbedThumbnail] = true }
  CGImageDestinationAddImage(d, img, p as CFDictionary)
  print(name, CGImageDestinationFinalize(d))
}
for (ext, type) in [("jpg", "public.jpeg"), ("png", "public.png"), ("heic", "public.heic"), ("avif", "public.avif")] {
  write("full." + ext, type, full)
}
write("gps.heic", "public.heic", [kCGImagePropertyGPSDictionary: gps])
write("plain.jpg", "public.jpeg", [:])
write("plain.heic", "public.heic", [:])
write("thumb.jpg", "public.jpeg", full, thumb: true)
write("iptc.jpg", "public.jpeg", iptc)
