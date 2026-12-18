# frozen_string_literal: true

require_relative 'android'

driver = start_android_driver(webview: true)
begin
  wait = Selenium::WebDriver::Wait.new(timeout: 30, interval: 0.5)
  web = wait.until { driver.available_contexts.find { |name| name.start_with?('WEBVIEW_') } }
  driver.within_context(web) do
    driver.manage.timeouts.implicit_wait = 5
    field = driver.find_element(:css, '#field')
    raise 'Unexpected page' unless driver.title == 'Demo'
    raise 'Missing button in source' unless driver.page_source.include?('<button')

    message = 'Appium 日本語'
    field.send_keys(message)
    button = driver.find_element(:xpath, '//button')
    raise 'Button unavailable' unless button.displayed? && button.enabled?

    button.click
    wait.until { button.text == message }
    field.clear
    wait.until { driver.execute_script('return arguments[0].value', field) == '' }
  end
  raise 'Native context was not restored' unless driver.current_context == 'NATIVE_APP'

  puts "PASS Ruby WebView #{web}"
ensure
  driver.quit
end
