# Regenerates the Android launcher icons and splash screens from desktop/icon.png.
# Run after changing the app icon: powershell -ExecutionPolicy Bypass -File scripts/make-android-icons.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$sourcePath = Join-Path $root 'desktop\icon.png'
$resRoot = Join-Path $root 'android\app\src\main\res'

if (-not (Test-Path $sourcePath)) {
  throw "Missing source icon: $sourcePath"
}

$source = [System.Drawing.Image]::FromFile($sourcePath)

# The source icon carries a hairline border; crop it so circular masks and the
# adaptive white background do not reveal stray grey lines.
$inset = 12
$cropped = New-Object System.Drawing.Bitmap(($source.Width - 2 * $inset), ($source.Height - 2 * $inset), [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$cropGraphics = [System.Drawing.Graphics]::FromImage($cropped)
$cropGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$cropGraphics.DrawImage($source, -$inset, -$inset, $source.Width, $source.Height)
$cropGraphics.Dispose()
$source.Dispose()
$source = $cropped

function New-Graphics([System.Drawing.Bitmap]$bitmap) {
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  return $graphics
}

function Save-Icon([string]$directory, [int]$size, [string]$name, [bool]$round, [double]$scale) {
  $bitmap = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = New-Graphics $bitmap
  if ($round) {
    # Fill the circle so the transparent corners of the source do not leave a crescent.
    $graphics.Clear([System.Drawing.Color]::FromArgb(255, 255, 251, 249))
  } else {
    $graphics.Clear([System.Drawing.Color]::Transparent)
  }

  if ($round) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddEllipse(0, 0, $size, $size)
    $graphics.SetClip($path)
  }

  $drawSize = [int][Math]::Round($size * $scale)
  $offset = [int](($size - $drawSize) / 2)
  $graphics.DrawImage($source, $offset, $offset, $drawSize, $drawSize)
  $graphics.Dispose()

  $bitmap.Save((Join-Path $directory $name), [System.Drawing.Imaging.ImageFormat]::Png)
  $bitmap.Dispose()
}

function Save-Splash([string]$directory, [int]$width, [int]$height) {
  $bitmap = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = New-Graphics $bitmap
  $graphics.Clear([System.Drawing.Color]::FromArgb(255, 255, 251, 249))

  $iconSize = [int]([Math]::Min($width, $height) * 0.3)
  $x = [int](($width - $iconSize) / 2)
  $y = [int](($height - $iconSize) / 2)
  $graphics.DrawImage($source, $x, $y, $iconSize, $iconSize)
  $graphics.Dispose()

  $bitmap.Save((Join-Path $directory 'splash.png'), [System.Drawing.Imaging.ImageFormat]::Png)
  $bitmap.Dispose()
}

$densities = [ordered]@{
  'mdpi'    = 1.0
  'hdpi'    = 1.5
  'xhdpi'   = 2.0
  'xxhdpi'  = 3.0
  'xxxhdpi' = 4.0
}

foreach ($density in $densities.Keys) {
  $factor = $densities[$density]
  $directory = Join-Path $resRoot "mipmap-$density"
  Save-Icon $directory ([int](48 * $factor)) 'ic_launcher.png' $false 1.0
  Save-Icon $directory ([int](48 * $factor)) 'ic_launcher_round.png' $true 1.0
  # Adaptive foregrounds are 108dp; the inner 80% keeps the mark inside the mask's safe zone.
  Save-Icon $directory ([int](108 * $factor)) 'ic_launcher_foreground.png' $false 0.8
}

$portrait = [ordered]@{
  'mdpi'    = @(320, 480)
  'hdpi'    = @(480, 800)
  'xhdpi'   = @(720, 1280)
  'xxhdpi'  = @(960, 1600)
  'xxxhdpi' = @(1280, 1920)
}
$landscape = [ordered]@{
  'mdpi'    = @(480, 320)
  'hdpi'    = @(800, 480)
  'xhdpi'   = @(1280, 720)
  'xxhdpi'  = @(1600, 960)
  'xxxhdpi' = @(1920, 1280)
}

foreach ($density in $portrait.Keys) {
  $size = $portrait[$density]
  Save-Splash (Join-Path $resRoot "drawable-port-$density") $size[0] $size[1]
  $size = $landscape[$density]
  Save-Splash (Join-Path $resRoot "drawable-land-$density") $size[0] $size[1]
}

Save-Splash (Join-Path $resRoot 'drawable') 480 800

$source.Dispose()
Write-Host 'Android icons and splash screens regenerated.'
