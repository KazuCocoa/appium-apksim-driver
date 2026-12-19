# frozen_string_literal: true

require 'base64'
require_relative 'android'

ua2 = ENV['AUTOMATION_NAME'] == 'UiAutomator2'
driver = start_android_driver(window: ENV['APKSIM_WINDOW'] == '1')
begin
  driver.manage.timeouts.implicit_wait = 5
  driver.find_element(:id, 'row1')
  if ua2
    options = {resolution: '1280x720', maxDurationSec: 30}
    started = driver.execute_script('mobile: startMediaProjectionRecording', options)
    raise 'A MediaProjection recording is already running' unless started
  else
    driver.execute_script('mobile: startRecordingScreen', {videoSize: '540x1200', timeLimit: 30})
  end
  begin
    sleep 1
    [1, 4, 2].each do |i|
      driver.find_element(:id, "row#{i}").click
      Selenium::WebDriver::Wait.new(timeout: 5).until do
        driver.find_element(:id, 'status').text == "Selected #{i}"
      end
      sleep 1
    end
  ensure
    stop_command = ua2 ? 'mobile: stopMediaProjectionRecording' : 'mobile: stopRecordingScreen'
    video = driver.execute_script(stop_command)
  end
  clip = Base64.strict_decode64(video)
  raise 'Expected an MP4' unless clip.byteslice(4, 4) == 'ftyp'

  File.binwrite(ENV.fetch('VIDEO_PATH', 'recording.mp4'), clip)
  puts "PASS Ruby recording (#{clip.bytesize} bytes)"
ensure
  driver.quit
end
