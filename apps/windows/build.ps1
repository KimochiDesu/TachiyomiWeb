# Builds Tachiyomi Web for Windows into apps\windows\out\TachiyomiWeb\ and a zip next to it.
# Needs only what Windows already has (.NET Framework 4.8 and its C# compiler) plus the
# WebView2 SDK, unpacked in .tools\webview2-sdk (from the Microsoft.Web.WebView2 NuGet package).
$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot\..\.."
$sdk = Join-Path $root '.tools\webview2-sdk'
$icons = Join-Path $root 'apps\icons'
$out = Join-Path $PSScriptRoot 'out\TachiyomiWeb'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

Remove-Item (Join-Path $PSScriptRoot 'out') -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $out | Out-Null

# multi-size .ico made of PNG images
$sizes = 16, 24, 32, 48, 64, 128, 256
$pngs = $sizes | ForEach-Object { [IO.File]::ReadAllBytes((Join-Path $icons "ico$_.png")) }
$ico = New-Object IO.MemoryStream
$w = New-Object IO.BinaryWriter $ico
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]; $b = if ($s -ge 256) { 0 } else { $s }
  $w.Write([byte]$b); $w.Write([byte]$b); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$pngs[$i].Length); $w.Write([uint32]$offset)
  $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $w.Write($p) }
$w.Flush()
$icoPath = Join-Path $PSScriptRoot 'out\app.ico'
[IO.File]::WriteAllBytes($icoPath, $ico.ToArray())

Copy-Item "$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll", "$sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll", "$sdk\runtimes\win-x64\native\WebView2Loader.dll" $out

& $csc /nologo /target:winexe /platform:x64 /optimize+ "/out:$out\TachiyomiWeb.exe" "/win32icon:$icoPath" `
  "/reference:$out\Microsoft.Web.WebView2.Core.dll" "/reference:$out\Microsoft.Web.WebView2.WinForms.dll" `
  /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
  (Join-Path $PSScriptRoot 'TachiyomiWeb.cs')
if ($LASTEXITCODE -ne 0) { throw 'Compile failed' }

$zip = Join-Path $PSScriptRoot 'out\TachiyomiWeb-Windows.zip'
Compress-Archive -Path $out -DestinationPath $zip -Force
Write-Host "Built $out\TachiyomiWeb.exe and $zip"
