import AVFoundation
import ExpoModulesCore
import Foundation
import UIKit

private struct InvalidVideo: LocalizedError {
  var errorDescription: String? { "Escolha um vídeo de até 30 segundos." }
}

public final class VideoFramesModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VideoFrames")
    AsyncFunction("contactSheet") { (uri: String) -> String in
      guard let url = URL(string: uri), url.isFileURL else { throw InvalidVideo() }
      let asset = AVURLAsset(url: url)
      let duration = try await asset.load(.duration).seconds
      guard duration.isFinite, duration > 0, duration <= 30 else { throw InvalidVideo() }

      let generator = AVAssetImageGenerator(asset: asset)
      generator.appliesPreferredTrackTransform = true
      generator.maximumSize = CGSize(width: 480, height: 270)
      generator.requestedTimeToleranceBefore = CMTime(seconds: 0.4, preferredTimescale: 600)
      generator.requestedTimeToleranceAfter = CMTime(seconds: 0.4, preferredTimescale: 600)

      var images: [CGImage] = []
      for position in 0..<4 {
        let time = CMTime(seconds: duration * (Double(position) + 0.5) / 4, preferredTimescale: 600)
        images.append(try await generator.image(at: time).image)
      }

      let frames = images
      let output = await MainActor.run {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 960, height: 540), format: format)
        return renderer.jpegData(withCompressionQuality: 0.78) { context in
          UIColor.white.setFill()
          context.fill(CGRect(x: 0, y: 0, width: 960, height: 540))
          for (index, image) in frames.enumerated() {
            let scale = min(480 / CGFloat(image.width), 270 / CGFloat(image.height))
            let width = CGFloat(image.width) * scale
            let height = CGFloat(image.height) * scale
            let x = CGFloat(index % 2) * 480 + (480 - width) / 2
            let y = CGFloat(index / 2) * 270 + (270 - height) / 2
            UIImage(cgImage: image).draw(in: CGRect(x: x, y: y, width: width, height: height))
          }
        }
      }
      return "data:image/jpeg;base64," + output.base64EncodedString()
    }
  }
}
