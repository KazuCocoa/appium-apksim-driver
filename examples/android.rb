# frozen_string_literal: true

require 'appium_lib_core'

def start_android_driver(webview: false, window: false)
  automation = ENV.fetch('AUTOMATION_NAME', 'ApkSim')
  caps = {
    'platformName' => 'Android',
    'appium:automationName' => automation,
    'appium:app' => ENV.fetch('APKSIM_APP'),
    'appium:noReset' => false
  }
  case automation
  when 'ApkSim'
    caps['appium:apksimProfile'] = 'phone-bars' unless webview
    caps['appium:apksimWindow'] = true if window
    caps['appium:apksimWebView'] = true if webview
    caps['appium:apksimInstance'] = "ruby-#{Process.pid}"
  when 'UiAutomator2'
    caps['appium:udid'] = ENV.fetch('ANDROID_SERIAL')
    caps['appium:settings[disableIdLocatorAutocompletion]'] = true
  else
    raise ArgumentError, "Unsupported automation name: #{automation}"
  end

  client = Appium::Core.for(caps: caps)
  client.start_driver(server_url: ENV.fetch('APPIUM_URL', 'http://127.0.0.1:4723'))
end
