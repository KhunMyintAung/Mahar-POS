param([string]$Dir, [string]$Out, [string]$PngDir = "")
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
if (Test-Path $Out) { Remove-Item $Out -Force }
$fs = [System.IO.File]::Open($Out, 'CreateNew')
$zip = New-Object System.IO.Compression.ZipArchive($fs, 'Create')
$root = (Resolve-Path $Dir).Path.TrimEnd('\') + '\'
$all = Get-ChildItem $Dir -Recurse -File | ForEach-Object { $_.FullName.Substring($root.Length).Replace('\', '/') }
$ordered = @('[Content_Types].xml') + ($all | Where-Object { $_ -ne '[Content_Types].xml' })
foreach ($name in $ordered) {
  $e = $zip.CreateEntry($name, 'Optimal')
  $w = $e.Open(); $b = [System.IO.File]::ReadAllBytes($root + $name.Replace('/', '\')); $w.Write($b, 0, $b.Length); $w.Close()
}
$zip.Dispose(); $fs.Close()
$app = New-Object -ComObject PowerPoint.Application
try {
  $p = $app.Presentations.Open($Out, $true, $false, $false)
  "OPEN OK: $($p.Slides.Count) slides"
  foreach ($s in $p.Slides) { "slide $($s.SlideIndex): shapes=$($s.Shapes.Count) anims=$($s.TimeLine.MainSequence.Count) transition=$($s.SlideShowTransition.EntryEffect)" }
  if ($PngDir) {
    New-Item -ItemType Directory -Force $PngDir | Out-Null
    foreach ($s in $p.Slides) { $s.Export((Join-Path $PngDir "slide$($s.SlideIndex).png"), "PNG", 1280, 720) }
    $fixed = [System.IO.Path]::ChangeExtension($Out, ".saved.pptx")
    $p.SaveCopyAs($fixed)
    "saved copy $fixed"
  }
  $p.Close()
} catch { "OPEN FAIL: $($_.Exception.Message)" }
finally { $app.Quit() }
