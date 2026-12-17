# frozen_string_literal: true

require 'appium_lib_core'
require 'json'

backend = ENV.fetch('BACKEND', 'socket')
caps = { 'platformName' => 'Android', 'appium:automationName' => backend == 'socket' ? 'ApkSim' : 'Comparison' }
caps['appium:apksimInstance'] = ENV.fetch('APKSIM_INSTANCE', 'demo') if backend == 'socket'
client = Appium::Core.for(caps: caps)
driver = client.start_driver(server_url: ENV.fetch('APPIUM_URL', 'http://127.0.0.1:4723'))
begin
  driver.update_settings(waitForIdleTimeout: 0) if backend == 'tuned'
  button = driver.find_element(:accessibility_id, 'Send')
  tasks = {
    source: -> { raise 'Missing Compose screen' unless driver.page_source.include?('Ready') },
    accessibility: -> { driver.find_element(:accessibility_id, 'Send') },
    xpath: -> { driver.find_element(:xpath, '//android.widget.EditText') },
    text: -> { button.text }
  }
  iterations = Integer(ENV.fetch('ITERATIONS', '20'))
  result = tasks.transform_values do |task|
    task.call
    start = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    iterations.times { task.call }
    ((Process.clock_gettime(Process::CLOCK_MONOTONIC) - start) * 1000 / iterations).round(3)
  end
  puts JSON.generate(result)
ensure
  driver.quit
end
