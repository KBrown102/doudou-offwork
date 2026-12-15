# 用图鉴成品 PNG 反推珠色码真实颜色（.NET 解码，支持调色板 PNG）
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName (Join-Path $PSHOME 'System.Drawing.Common.dll')

$root = 'E:\WorkSpeace\WorkSpeace_WorkBuddy\ApkToolBox-apk逆向工具台\挪了个啥_复刻'
$levelsJson = Join-Path $root 'web\data\levels.json'
$levels = Get-Content -LiteralPath $levelsJson -Raw -Encoding UTF8 | ConvertFrom-Json

# 图片索引：id.png → 路径
$pics = @{}
Get-ChildItem -LiteralPath (Join-Path $root 'extract') -Directory | Where-Object Name -like 'res_prop*' | ForEach-Object {
    Get-ChildItem -LiteralPath $_.FullName -Recurse -Filter *.png -File | ForEach-Object {
        $pics[$_.BaseName] = $_.FullName
    }
}

$votes = @{}
$used = 0
$skipped = 0

foreach ($lv in $levels) {
    $id = [string]$lv.id
    if (-not $pics.ContainsKey($id)) { $skipped++; continue }
    $bmp = $null
    try { $bmp = [System.Drawing.Bitmap]::new($pics[$id]) } catch { $skipped++; continue }

    $w = $bmp.Width; $h = $bmp.Height
    $rect = [System.Drawing.Rectangle]::new(0, 0, $w, $h)
    $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $bytes = New-Object byte[] ($data.Stride * $h)
    [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $bytes.Length)
    $stride = $data.Stride
    $bmp.UnlockBits($data)

    # 关卡包围盒
    $r0 = 9999; $r1 = -1; $c0 = 9999; $c1 = -1
    for ($r = 0; $r -lt $lv.cube.Count; $r++) {
        $row = $lv.cube[$r]
        for ($c = 0; $c -lt $row.Count; $c++) {
            if ($row[$c] -eq 7000) { continue }
            if ($r -lt $r0) { $r0 = $r }; if ($r -gt $r1) { $r1 = $r }
            if ($c -lt $c0) { $c0 = $c }; if ($c -gt $c1) { $c1 = $c }
        }
    }
    if ($r1 -lt 0) { $skipped++; $bmp.Dispose(); continue }

    # 图片非透明包围盒
    $x0 = 9999; $x1 = -1; $y0 = 9999; $y1 = -1
    for ($y = 0; $y -lt $h; $y += 2) {
        $base = $y * $stride
        for ($x = 0; $x -lt $w; $x += 2) {
            $a = $bytes[$base + $x * 4 + 3]
            if ($a -lt 16) { continue }
            if ($x -lt $x0) { $x0 = $x }; if ($x -gt $x1) { $x1 = $x }
            if ($y -lt $y0) { $y0 = $y }; if ($y -gt $y1) { $y1 = $y }
        }
    }
    if ($x1 -lt 0) { $skipped++; $bmp.Dispose(); continue }

    $gridRows = $r1 - $r0 + 1
    $gridCols = $c1 - $c0 + 1
    $cellW = ($x1 - $x0 + 1) / $gridCols
    $cellH = ($y1 - $y0 + 1) / $gridRows
    if ($cellW -lt 2 -or $cellH -lt 2) { $skipped++; $bmp.Dispose(); continue }

    $used++
    for ($r = $r0; $r -le $r1; $r++) {
        $row = $lv.cube[$r]
        for ($c = $c0; $c -le $c1; $c++) {
            $code = [string]$row[$c]
            if ($code -eq '7000') { continue }
            $cx = [int][Math]::Round($x0 + ($c - $c0 + 0.5) * $cellW)
            $cy = [int][Math]::Round($y0 + ($r - $r0 + 0.5) * $cellH)
            if ($cx -ge $w) { $cx = $w - 1 }; if ($cy -ge $h) { $cy = $h - 1 }
            $i = $cy * $stride + $cx * 4
            if ($bytes[$i + 3] -lt 16) { continue }
            $hex = '#{0:X2}{1:X2}{2:X2}' -f $bytes[$i + 2], $bytes[$i + 1], $bytes[$i + 0]
            if (-not $votes.ContainsKey($code)) { $votes[$code] = @{} }
            if (-not $votes[$code].ContainsKey($hex)) { $votes[$code][$hex] = 0 }
            $votes[$code][$hex]++
        }
    }
    $bmp.Dispose()
}

$out = @{}
$report = @()
foreach ($code in $votes.Keys) {
    $sorted = $votes[$code].GetEnumerator() | Sort-Object Value -Descending
    $total = ($sorted | Measure-Object -Property Value -Sum).Sum
    $best = $sorted | Select-Object -First 1
    $out[$code] = $best.Key
    $report += [pscustomobject]@{ code = $code; hex = $best.Key; share = [Math]::Round($best.Value / $total, 2); colors = $sorted.Count; total = $total }
}

$report = $report | Sort-Object total -Descending
Write-Output ("用上 $used 张成品图，跳过 $skipped 关，解析出 " + $out.Count + " 个珠色码")
Write-Output ("主色占比 >=80% 的码: " + ($report | Where-Object share -ge 0.8).Count)
$report | Select-Object -First 12 | Format-Table -AutoSize | Out-String | Write-Output

$out | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $root 'web\data\palette-pics.json') -Encoding utf8
$report | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $root 'web\data\palette-report.json') -Encoding utf8
