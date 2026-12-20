Add-Type -AssemblyName System.Drawing
function New-BrandIcon([int]$size,[string]$path,[bool]$maskable=$false) {
  $bmp=New-Object System.Drawing.Bitmap($size,$size)
  $g=[System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode=[System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear($(if($maskable){[System.Drawing.ColorTranslator]::FromHtml('#0D9488')}else{[System.Drawing.Color]::Transparent}))
  if($maskable){$g.TranslateTransform($size*0.1,$size*0.1);$g.ScaleTransform($size*0.8/32,$size*0.8/32)}else{$g.ScaleTransform($size/32.0,$size/32.0)}
  $shape=New-Object System.Drawing.Drawing2D.GraphicsPath
  $shape.AddArc(0,0,15,15,180,90);$shape.AddArc(17,0,15,15,270,90);$shape.AddArc(17,17,15,15,0,90);$shape.AddArc(0,17,15,15,90,90);$shape.CloseFigure()
  $fill=New-Object System.Drawing.SolidBrush([System.Drawing.ColorTranslator]::FromHtml('#0D9488'))
  $g.FillPath($fill,$shape)
  $arc=New-Object System.Drawing.Pen([System.Drawing.Color]::White,3.2)
  $arc.StartCap=[System.Drawing.Drawing2D.LineCap]::Round;$arc.EndCap=[System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawArc($arc,6.8,6.8,18.4,18.4,-90,-270)
  $check=New-Object System.Drawing.Pen([System.Drawing.ColorTranslator]::FromHtml('#2DD4BF'),3.0)
  $check.StartCap=[System.Drawing.Drawing2D.LineCap]::Round;$check.EndCap=[System.Drawing.Drawing2D.LineCap]::Round;$check.LineJoin=[System.Drawing.Drawing2D.LineJoin]::Round
  $points=[System.Drawing.PointF[]]@((New-Object System.Drawing.PointF(11.8,14.8)),(New-Object System.Drawing.PointF(14.8,17.8)),(New-Object System.Drawing.PointF(24.4,8.2)))
  $g.DrawLines($check,$points);$bmp.Save($path,[System.Drawing.Imaging.ImageFormat]::Png)
  $check.Dispose();$arc.Dispose();$fill.Dispose();$shape.Dispose();$g.Dispose();$bmp.Dispose()
}
$root=Split-Path -Parent $PSScriptRoot
New-BrandIcon 192 (Join-Path $root 'public/pwa-192x192.png')
New-BrandIcon 512 (Join-Path $root 'public/pwa-512x512.png')
New-BrandIcon 512 (Join-Path $root 'public/pwa-maskable-512x512.png') $true
New-BrandIcon 180 (Join-Path $root 'public/apple-touch-icon.png')
