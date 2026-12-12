Pod::Spec.new do |s|
  s.name           = 'VideoFrames'
  s.version        = '1.0.0'
  s.summary        = 'Extracts a contact sheet from a short local iOS video'
  s.description    = 'Meu Treino uses native frames for assistant attachments.'
  s.license        = { :type => 'UNLICENSED' }
  s.author         = 'Meu Treino'
  s.homepage       = 'https://github.com/ianrtaniguchi/meu-treino'
  s.platforms      = { :ios => '16.4' }
  s.source         = { :path => '.' }
  s.swift_version  = '5.9'
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
end
