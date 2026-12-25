Add-Type -AssemblyName System.Drawing
function New-BrandIcon([int]$size,[string]$path,[bool]$maskable=$false) {
  $bmp=New-Object System.Drawing.Bitmap($size,$size)
  $g=[System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode=[System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear($(if($maskable){[System.Drawing.ColorTranslator]::FromHtml('#10283B')}else{[System.Drawing.Color]::Transparent}))
  if($maskable){$g.TranslateTransform($size*0.1,$size*0.1);$g.ScaleTransform($size*0.8/32,$size*0.8/32)}else{$g.ScaleTransform($size/32.0,$size/32.0)}
  $shape=New-Object System.Drawing.Drawing2D.GraphicsPath
  $shape.AddArc(0,0,16,16,180,90);$shape.AddArc(16,0,16,16,270,90);$shape.AddArc(16,16,16,16,0,90);$shape.AddArc(0,16,16,16,90,90);$shape.CloseFigure()
  $fill=New-Object System.Drawing.SolidBrush([System.Drawing.ColorTranslator]::FromHtml('#10283B'))
  $g.FillPath($fill,$shape)
  $arc=New-Object System.Drawing.Pen([System.Drawing.Color]::White,3.2)
  $arc.StartCap=[System.Drawing.Drawing2D.LineCap]::Round;$arc.EndCap=[System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawArc($arc,6.5,6.5,19,19,-90,-270)
  $check=New-Object System.Drawing.Pen([System.Drawing.ColorTranslator]::FromHtml('#2DD4BF'),3.0)
  $check.StartCap=[System.Drawing.Drawing2D.LineCap]::Round;$check.EndCap=[System.Drawing.Drawing2D.LineCap]::Round;$check.LineJoin=[System.Drawing.Drawing2D.LineJoin]::Round
  $points=[System.Drawing.PointF[]]@((New-Object System.Drawing.PointF(11.5,15)),(New-Object System.Drawing.PointF(14.7,18.2)),(New-Object System.Drawing.PointF(24.4,8.5)))
  $g.DrawLines($check,$points);$bmp.Save($path,[System.Drawing.Imaging.ImageFormat]::Png)
  $check.Dispose();$arc.Dispose();$fill.Dispose();$shape.Dispose();$g.Dispose();$bmp.Dispose()
}
$root=Split-Path -Parent $PSScriptRoot
New-BrandIcon 192 (Join-Path $root 'public/pwa-192x192.png')
New-BrandIcon 512 (Join-Path $root 'public/pwa-512x512.png')
New-BrandIcon 512 (Join-Path $root 'public/pwa-maskable-512x512.png') $true
New-BrandIcon 180 (Join-Path $root 'public/apple-touch-icon.png')

# Windows icons contain separate PNG-encoded sizes so shortcuts and EXEs stay
# sharp in Explorer, the taskbar and high-DPI displays.
$sizes=@(16,24,32,48,64,128,256)
$temp=Join-Path ([IO.Path]::GetTempPath()) ('inattend-icons-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($temp) | Out-Null
try {
  $images=@(foreach($size in $sizes){
    $png=Join-Path $temp "$size.png"
    New-BrandIcon $size $png
    ,([IO.File]::ReadAllBytes($png))
  })
  $stream=[IO.File]::Create((Join-Path $root 'public/favicon.ico'))
  $writer=New-Object IO.BinaryWriter($stream)
  try {
    $writer.Write([uint16]0);$writer.Write([uint16]1);$writer.Write([uint16]$sizes.Count)
    $offset=6+16*$sizes.Count
    for($i=0;$i -lt $sizes.Count;$i++){
      $dimension=if($sizes[$i] -eq 256){0}else{$sizes[$i]}
      $writer.Write([byte]$dimension);$writer.Write([byte]$dimension);$writer.Write([byte]0);$writer.Write([byte]0)
      $writer.Write([uint16]1);$writer.Write([uint16]32);$writer.Write([uint32]$images[$i].Length);$writer.Write([uint32]$offset)
      $offset+=$images[$i].Length
    }
    foreach($image in $images){$writer.Write([byte[]]$image)}
  } finally {$writer.Dispose()}
} finally {
  foreach($size in $sizes){$file=Join-Path $temp "$size.png";if(Test-Path -LiteralPath $file){Remove-Item -LiteralPath $file}}
  Remove-Item -LiteralPath $temp
}
