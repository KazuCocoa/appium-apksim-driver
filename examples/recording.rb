# frozen_string_literal: true

require 'base64'
require_relative 'android'

driver = start_android_driver(window: ENV['APKSIM_WINDOW'] == '1')
begin
  driver.manage.timeouts.implicit_wait = 5
  driver.find_element(:id, 'row1')
  driver.start_recording_screen(video_size: '540x1200', time_limit: '30')
  sleep 1
  [1, 4, 2].each do |i|
    driver.find_element(:id, "row#{i}").click
    Selenium::WebDriver::Wait.new(timeout: 5).until do
      driver.find_element(:id, 'status').text == "Selected #{i}"
    end
    sleep 1
  end
  clip = Base64.strict_decode64(driver.stop_recording_screen)
  raise 'Expected an MP4' unless clip.byteslice(4, 4) == 'ftyp'

  File.binwrite(ENV.fetch('VIDEO_PATH', 'recording.mp4'), clip)
  puts "PASS Ruby recording (#{clip.bytesize} bytes)"
ensure
  driver.quit
end
