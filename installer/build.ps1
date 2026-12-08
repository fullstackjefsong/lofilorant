# Builds release\Lofilorant-Setup.exe: an Inno Setup installer for the launcher (release\app\Lofilorant.exe) + game files.
# Compiles the launcher with the C# compiler that ships with Windows (.NET Framework 4.x). Run `npm run build` first (or pass -Build).
param([switch]$Build)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$installer = Join-Path $root 'installer'
$web = Join-Path $root 'dist'
$out = Join-Path $root 'release'
$obj = Join-Path $out 'obj'
New-Item -ItemType Directory -Force $out, $obj | Out-Null

if ($Build) { Push-Location $root; npm run build; if ($LASTEXITCODE) { throw 'npm run build failed' }; Pop-Location }
if (-not (Test-Path (Join-Path $web 'index.html'))) { throw 'dist\index.html not found. Run npm run build first.' }

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'The .NET Framework 4.x C# compiler (csc.exe) was not found.' }

$version = (Get-Content -Raw (Join-Path $root 'package.json') | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "package.json version '$version' must be MAJOR.MINOR.PATCH." }

$icon = Join-Path $obj 'lofilorant.ico'
# PNG-compressed ICO entries (Vista+) generated from the 512px app icon.
Add-Type -AssemblyName System.Drawing
$source = [System.Drawing.Image]::FromFile((Join-Path $root 'public\icons\icon-512.png'))
$images = @()
foreach ($size in 256, 48, 32, 16) {
    $bitmap = New-Object System.Drawing.Bitmap $size, $size
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.DrawImage($source, 0, 0, $size, $size)
    $graphics.Dispose()
    $stream = New-Object System.IO.MemoryStream
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    $bitmap.Dispose()
    $images += , @($size, $stream.ToArray())
}
$source.Dispose()
$ms = New-Object System.IO.MemoryStream
$writer = New-Object System.IO.BinaryWriter $ms
$writer.Write([UInt16]0); $writer.Write([UInt16]1); $writer.Write([UInt16]$images.Count)
$offset = 6 + 16 * $images.Count
foreach ($entry in $images) {
    $dim = if ($entry[0] -ge 256) { 0 } else { $entry[0] }
    $writer.Write([byte]$dim); $writer.Write([byte]$dim); $writer.Write([byte]0); $writer.Write([byte]0)
    $writer.Write([UInt16]1); $writer.Write([UInt16]32)
    $writer.Write([UInt32]$entry[1].Length); $writer.Write([UInt32]$offset)
    $offset += $entry[1].Length
}
foreach ($entry in $images) { $writer.Write([byte[]]$entry[1]) }
$writer.Flush()
[System.IO.File]::WriteAllBytes($icon, $ms.ToArray())

$assemblyInfo = Join-Path $obj 'AssemblyInfo.cs'
@"
using System.Reflection;
[assembly: AssemblyTitle("Lofilorant")]
[assembly: AssemblyProduct("Lofilorant")]
[assembly: AssemblyCompany("SONG Labs")]
[assembly: AssemblyCopyright("SONG Labs")]
[assembly: AssemblyVersion("$version.0")]
[assembly: AssemblyFileVersion("$version.0")]
"@ | Set-Content -Encoding ASCII $assemblyInfo

# Stage release\app: the launcher exe + the built game in web\.
$app = Join-Path $out 'app'
if (Test-Path $app) { Remove-Item -Recurse -Force $app }
New-Item -ItemType Directory -Force $app | Out-Null
Copy-Item -Recurse $web (Join-Path $app 'web')

$exe = Join-Path $app 'Lofilorant.exe'
$cscArgs = @('/nologo', '/target:winexe', '/optimize+', "/out:$exe", "/win32icon:$icon",
    '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', (Join-Path $installer 'Lofilorant.cs'), $assemblyInfo)
& $csc $cscArgs
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }

# Package with Inno Setup (a standard installer that antivirus engines recognise).
$iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe") +
    @(Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1' -ErrorAction SilentlyContinue |
        ForEach-Object { Join-Path $_.InstallLocation 'ISCC.exe' }) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 (ISCC.exe) was not found. Install it: winget install JRSoftware.InnoSetup' }
& $iscc /Q "/DAppVersion=$version" (Join-Path $installer 'Lofilorant.iss')
if ($LASTEXITCODE -ne 0) { throw "ISCC failed with exit code $LASTEXITCODE" }
$output = Join-Path $out 'Lofilorant-Setup.exe'
Write-Host ("Built {0} (v{1}, {2:N0} KB)" -f $output, $version, ((Get-Item $output).Length / 1KB))
