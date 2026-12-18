# frozen_string_literal: true

require_relative 'android'

driver = start_android_driver
begin
  driver.manage.timeouts.implicit_wait = 5
  editor = driver.find_element(:id, 'editor')
  raise 'Unexpected activity' unless driver.current_activity == '.MainActivity'
  raise 'Unexpected package' unless driver.current_package == 'dev.example.simcheck'
  raise 'Editor unavailable' unless editor.displayed? && editor.enabled?
  list = driver.find_element(:id, 'list')
  raise 'List is not scrollable' unless list.attribute('scrollable') == 'true'
  source = driver.page_source
  File.write(ENV['COMPOSE_SOURCE'], source) if ENV['COMPOSE_SOURCE']
  raise 'Missing editor in source' unless source.include?('resource-id="editor"')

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
