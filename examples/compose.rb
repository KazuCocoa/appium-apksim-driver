# frozen_string_literal: true

require 'appium_lib_core'

caps = {
  'platformName' => 'Android',
  'appium:automationName' => 'ApkSim',
  'appium:apksimInstance' => "ruby-#{Process.pid}",
  'appium:app' => File.expand_path(ENV.fetch('APKSIM_APP')),
  'appium:noReset' => false
}
client = Appium::Core.for(caps: caps)
driver = client.start_driver(server_url: ENV.fetch('APPIUM_URL', 'http://127.0.0.1:4723'))
begin
  driver.manage.timeouts.implicit_wait = 5
  editor = driver.find_element(:id, 'editor')
  editor.send_keys('Hello 日本語')
  driver.find_element(:accessibility_id, 'Send').click
  result = driver.find_element(:xpath, '//*[@resource-id="status" and starts-with(@text,"Sent:")]')
  raise "Unexpected status: #{result.text}" unless result.text == 'Sent: Hello 日本語'

  puts result.text
ensure
  driver.quit
end
