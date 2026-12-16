# Run from the repository root using PowerShell 7.
param([string]$Gradle = 'gradle')
$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$bt="$env:ANDROID_HOME/build-tools/36.0.0"
$jar="$env:ANDROID_HOME/platforms/android-35/android.jar"
$apks="$HOME/.appium/node_modules/appium-uiautomator2-driver/node_modules/appium-uiautomator2-server/apks"
New-Item -ItemType Directory -Force .lab/build | Out-Null
if (!(Test-Path .lab/build/test.keys)) {
    keytool -genkeypair -keystore .lab/build/test.keys -storepass android -keypass android -alias debug -keyalg RSA -dname CN=Test -validity 365
}
& $Gradle -p fixture assembleDebug
New-Item -ItemType Directory -Force .lab/uia2 | Out-Null
Push-Location .lab/uia2
try {
    $junit=(Get-ChildItem "$HOME/.gradle/caches/modules-2/files-2.1/junit/junit/4.13.2" -Filter junit-4.13.2.jar -Recurse | Select-Object -First 1).FullName
    javac --release 8 -cp "$jar;$junit" -d . ../../bench/Boot.java
    & "$bt/d8.bat" --lib $jar --lib $junit --min-api 26 dev/example/simcheck/Boot.class
    & "$bt/aapt2.exe" link -I $jar --manifest ../../bench/AndroidManifest.xml -o unsigned.apk
    $dst=[IO.Compression.ZipFile]::Open("$PWD/unsigned.apk",'Update')
    try {
        $i=0
        foreach ($apk in 'appium-uiautomator2-server-debug-androidTest.apk','appium-uiautomator2-server-v9.11.1.apk') {
            $src=[IO.Compression.ZipFile]::OpenRead("$apks/$apk")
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

$apk='fixture/build/outputs/apk/debug/compose-check-debug.apk'
$target='.lab/compose-unsigned.apk'
Copy-Item .lab/uia2/unsigned.apk $target
$zip=[IO.Compression.ZipFile]::Open((Resolve-Path $target),'Update')
$app=[IO.Compression.ZipFile]::OpenRead((Resolve-Path $apk))
try {
    # Instrumentation loads its own AndroidX classes first. Put the fixture's
    # compatible Lifecycle and Kotlin versions ahead of the older server copies.
    $dex = @($app.Entries | Where-Object FullName -Match '^classes\d*\.dex$')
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
} finally { $app.Dispose(); $zip.Dispose() }
& "$env:ANDROID_HOME/build-tools/36.0.0/apksigner.bat" sign --ks .lab/build/test.keys --ks-pass pass:android --out .lab/compose-runner.apk $target
& "$env:ANDROID_HOME/build-tools/36.0.0/apksigner.bat" verify .lab/compose-runner.apk
