# Run from the repository root using PowerShell 7.
param(
    [string]$Gradle = 'gradle',
    [ValidateSet('compose','calendar','files')][string]$App = 'compose'
)
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$bt="$env:ANDROID_HOME/build-tools/36.0.0"
$jar="$env:ANDROID_HOME/platforms/android-35/android.jar"
$apks="$HOME/.appium/node_modules/appium-uiautomator2-driver/node_modules/appium-uiautomator2-server/apks"
New-Item -ItemType Directory -Force .lab/build | Out-Null
if (!(Test-Path .lab/build/test.keys)) {
    keytool -genkeypair -keystore .lab/build/test.keys -storepass android -keypass android -alias debug -keyalg RSA -dname CN=Test -validity 365
}
$dir=".lab/$App"
New-Item -ItemType Directory -Force $dir | Out-Null
if ($App -eq 'compose') {
    & $Gradle -p test/fixtures/compose assembleDebug
    $apk='test/fixtures/compose/build/outputs/apk/debug/compose-check-debug.apk'
    $packageName='dev.example.simcheck'
    $activity="$packageName.MainActivity"
} else {
    $packageName=if ($App -eq 'calendar') {'org.fossify.calendar'} else {'org.fossify.filemanager'}
    $activity="$packageName.activities.MainActivity"
    $apk="$dir/app.apk"
    & "$bt/apksigner.bat" sign --ks .lab/build/test.keys --ks-pass pass:android --out $apk ".lab/$App.apk"
}
(Get-Content test/bench/Boot.java -Raw).Replace('dev.example.simcheck.MainActivity',$activity) | Set-Content "$dir/Boot.java"
(Get-Content test/bench/AndroidManifest.xml -Raw).Replace('android:targetPackage="dev.example.simcheck"', 'android:targetPackage="'+$packageName+'"') | Set-Content "$dir/AndroidManifest.xml"
Push-Location $dir
try {
    $junit=(Get-ChildItem "$HOME/.gradle/caches/modules-2/files-2.1/junit/junit/4.13.2" -Filter junit-4.13.2.jar -Recurse | Select-Object -First 1).FullName
    javac --release 8 -cp "$jar;$junit" -d . Boot.java
    & "$bt/d8.bat" --lib $jar --lib $junit --min-api 26 dev/example/simcheck/Boot.class
    & "$bt/aapt2.exe" link -I $jar --manifest AndroidManifest.xml -o unsigned.apk
    $dst=[IO.Compression.ZipFile]::Open("$PWD/unsigned.apk",'Update')
    try {
        $i=0
        foreach ($serverApk in 'appium-uiautomator2-server-debug-androidTest.apk','appium-uiautomator2-server-v9.11.1.apk') {
            $src=[IO.Compression.ZipFile]::OpenRead("$apks/$serverApk")
            try {
                foreach ($entry in ($src.Entries | Where-Object FullName -Match '^classes\d*\.dex$')) {
                    $i++
                    $name=if($i -eq 1){'classes.dex'}else{"classes$i.dex"}
                    $to=$dst.CreateEntry($name).Open()
                    $from=$entry.Open()
                    try { $from.CopyTo($to) } finally { $from.Dispose(); $to.Dispose() }
                }
            } finally { $src.Dispose() }
        }
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($dst,"$PWD/classes.dex","classes$($i+1).dex") | Out-Null
    } finally { $dst.Dispose() }
} finally { Pop-Location }

$target="$dir/combined.apk"
Copy-Item "$dir/unsigned.apk" $target
$zip=[IO.Compression.ZipFile]::Open((Resolve-Path $target),'Update')
$archive=[IO.Compression.ZipFile]::OpenRead((Resolve-Path $apk))
try {
    # Instrumentation loads its own AndroidX classes first. Put the fixture's
    # compatible Lifecycle and Kotlin versions ahead of the older server copies.
    $dex = @($archive.Entries | Where-Object FullName -Match '^classes\d*\.dex$')
    $old = @($zip.Entries | Where-Object FullName -Match '^classes\d*\.dex$')
    $i = $old.Count
    foreach ($entry in $dex) {
        $original = $zip.GetEntry($entry.FullName)
        $i++
        $out = $zip.CreateEntry("classes$i.dex").Open()
        $stream = $original.Open()
        try { $stream.CopyTo($out) } finally { $stream.Dispose(); $out.Dispose() }
        $original.Delete()
        $out = $zip.CreateEntry($entry.FullName).Open()
        $stream = $entry.Open()
        try { $stream.CopyTo($out) } finally { $stream.Dispose(); $out.Dispose() }
    }
} finally { $archive.Dispose(); $zip.Dispose() }
& "$env:ANDROID_HOME/build-tools/36.0.0/apksigner.bat" sign --ks .lab/build/test.keys --ks-pass pass:android --out ".lab/$App-runner.apk" $target
& "$env:ANDROID_HOME/build-tools/36.0.0/apksigner.bat" verify ".lab/$App-runner.apk"
