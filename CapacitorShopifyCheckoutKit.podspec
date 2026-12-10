# CocoaPods spec of the iOS plugin, for apps not using Swift Package Manager. Version and metadata come
# from package.json. Check with `node ios/scripts/verify-ios.mjs podlint`.
require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))
# npm's `git+https://….git` form is not a valid homepage or CocoaPods git source.
repository_url = package['repository']['url'].sub(/\Agit\+/, '').sub(/\.git\z/, '')

Pod::Spec.new do |s|
  s.name = 'CapacitorShopifyCheckoutKit'
  s.version = package['version']
  s.summary = package['description']
  s.license = package['license']
  s.homepage = repository_url
  s.author = package['author']
  s.source = { :git => "#{repository_url}.git", :tag => s.version.to_s }
  s.source_files = 'ios/Sources/**/*.{swift,h,m,c,cc,mm,cpp}'
  s.ios.deployment_target = '16.0'
  s.dependency 'Capacitor'
  s.dependency 'ShopifyCheckoutKit', '~> 4.2'
  s.swift_version = '5.9'
end
