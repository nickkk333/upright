# Generate fnOS package and desktop icons from public/og.png.
# Run from anywhere: powershell -ExecutionPolicy Bypass -File scripts/make-fnos-icons.ps1

Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$sourcePath = Join-Path $root "public\og.png"
$fnos = Join-Path $root "fnos"
$images = Join-Path $fnos "app\ui\images"

New-Item -ItemType Directory -Force -Path $images | Out-Null

$source = [System.Drawing.Bitmap]::FromFile($sourcePath)
try {
    # The posture mark occupies 159x241 px at (187,200) in og.png. Crop tightly
    # with a few pixels of padding; drawing a large square crop would show a
    # faint seam where its slightly noisy background meets the card.
    $crop = New-Object System.Drawing.Rectangle 181, 194, 171, 253
    $cropped = $source.Clone($crop, $source.PixelFormat)
    # Strip the warm off-white background so only the blue mark is drawn on
    # the rounded card. This avoids a visible rectangle where the crop's
    # slightly noisy background meets the card colour.
    $logo = New-Object System.Drawing.Bitmap $crop.Width, $crop.Height, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    for ($y = 0; $y -lt $crop.Height; $y++) {
        for ($x = 0; $x -lt $crop.Width; $x++) {
            $pixel = $cropped.GetPixel($x, $y)
            $distance = [Math]::Max(
                [Math]::Abs($pixel.R - 255),
                [Math]::Max([Math]::Abs($pixel.G - 251), [Math]::Abs($pixel.B - 249))
            )
            if ($distance -lt 8) {
                $logo.SetPixel($x, $y, [System.Drawing.Color]::Transparent)
            }
            else {
                $logo.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(255, $pixel.R, $pixel.G, $pixel.B))
            }
        }
    }
    $cropped.Dispose()

    try {
        function New-UprightIcon {
            param(
                [int]$Size,
                [string]$Path
            )

            $bitmap = New-Object System.Drawing.Bitmap $Size, $Size
            $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
            try {
                $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
                $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                $graphics.Clear([System.Drawing.Color]::Transparent)

                $margin = [Math]::Max(1, [Math]::Round($Size * 0.035))
                $diameter = $Size - 2 * $margin
                $radius = [Math]::Round($Size * 0.22)

                $card = New-Object System.Drawing.Drawing2D.GraphicsPath
                $card.AddArc($margin, $margin, $radius, $radius, 180, 90)
                $card.AddArc($margin + $diameter - $radius, $margin, $radius, $radius, 270, 90)
                $card.AddArc($margin + $diameter - $radius, $margin + $diameter - $radius, $radius, $radius, 0, 90)
                $card.AddArc($margin, $margin + $diameter - $radius, $radius, $radius, 90, 90)
                $card.CloseFigure()

                # Match og.png's warm off-white background so the square crop
                # blends into the rounded card instead of showing a seam.
                $cardColor = [System.Drawing.Color]::FromArgb(255, 251, 249)
                $cardBrush = New-Object System.Drawing.SolidBrush $cardColor
                $graphics.FillPath($cardBrush, $card)

                $borderWidth = [Math]::Max(1, [Math]::Round($Size / 128))
                $borderColor = [System.Drawing.Color]::FromArgb(28, 0, 0, 0)
                $border = New-Object System.Drawing.Pen $borderColor, $borderWidth
                $graphics.DrawPath($border, $card)

                $padding = [Math]::Round($Size * 0.17)
                $innerHeight = $Size - 2 * $padding
                $innerWidth = [Math]::Round($innerHeight * 171 / 253)
                $x = [Math]::Round(($Size - $innerWidth) / 2)
                $graphics.DrawImage($logo, $x, $padding, $innerWidth, $innerHeight)

                $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
            }
            finally {
                $graphics.Dispose()
                $bitmap.Dispose()
            }
        }

        New-UprightIcon -Size 256 -Path (Join-Path $fnos "ICON_256.PNG")
        New-UprightIcon -Size 64 -Path (Join-Path $fnos "ICON.PNG")
        New-UprightIcon -Size 256 -Path (Join-Path $images "icon_256.png")
        New-UprightIcon -Size 64 -Path (Join-Path $images "icon_64.png")
    }
    finally {
        $logo.Dispose()
    }
}
finally {
    $source.Dispose()
}

Write-Host "Wrote fnOS icons to $fnos"
