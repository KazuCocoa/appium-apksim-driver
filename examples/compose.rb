# frozen_string_literal: true

require 'appium_lib_core'

automation = ENV.fetch('AUTOMATION_NAME', 'ApkSim')
caps = {
  'platformName' => 'Android',
  'appium:automationName' => automation,
  'appium:app' => ENV.fetch('APKSIM_APP'),
  'appium:noReset' => false
}
case automation
when 'ApkSim'
  caps['appium:apksimInstance'] = "ruby-#{Process.pid}"
when 'UiAutomator2'
  caps['appium:udid'] = ENV.fetch('ANDROID_SERIAL')
  caps['appium:settings[disableIdLocatorAutocompletion]'] = true
else
  raise ArgumentError, "Unsupported automation name: #{automation}"
end

client = Appium::Core.for(caps: caps)
driver = client.start_driver(server_url: ENV.fetch('APPIUM_URL', 'http://127.0.0.1:4723'))
begin
  driver.manage.timeouts.implicit_wait = 5
  editor = driver.find_element(:id, 'editor')
  raise 'Unexpected activity' unless driver.current_activity == '.MainActivity'
  raise 'Unexpected package' unless driver.current_package == 'dev.example.simcheck'
  raise 'Editor unavailable' unless editor.displayed? && editor.enabled?
  list = driver.find_element(:id, 'list')
  raise 'List is not scrollable' unless list.attribute('scrollable') == 'true'
  raise 'Missing editor in source' unless driver.page_source.include?('resource-id="editor"')

  driver.find_element(:id, 'row0')
  rect = list.rect
  x = rect.x + rect.width / 2
  finger = Selenium::WebDriver::Interactions.pointer(:touch, name: 'finger')
  finger.create_pointer_move(duration: 0, x: x, y: rect.y + rect.height * 9 / 10, origin: :viewport)
  finger.create_pointer_down(:left)
  finger.create_pointer_move(duration: 0.55, x: x, y: rect.y + rect.height / 4, origin: :viewport)
  finger.create_pointer_up(:left)
  driver.action(devices: [finger]).perform
  driver.find_element(:id, 'row9')

  wait = Selenium::WebDriver::Wait.new(timeout: 5)
  editor.send_keys('Hello 日本語')
  wait.until { editor.text == 'Hello 日本語' }
  driver.find_element(:accessibility_id, 'Send').click
  result = driver.find_element(:xpath, '//*[@resource-id="status" and starts-with(@text,"Sent:")]')
  status = result.text
  raise "Unexpected status: #{status}" unless status == 'Sent: Hello 日本語'

  editor.clear
  wait.until { editor.text.empty? }
  puts status
ensure
  driver.quit
end
