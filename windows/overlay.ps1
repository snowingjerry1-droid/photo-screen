# 윈도우 화면 위에 테두리 없이 사진·GIF를 띄운다. 윈도우 기본 PowerShell만 쓰고 따로 설치할 것이 없다.
#   끌기: 위치 이동 / 휠: 크기 조절 / 더블클릭: 원래 크기 / 오른쪽 클릭: 메뉴(크기 조절·숨기기·끄기)
#   숨기면 작업 표시줄 오른쪽 아래(알림 영역)의 아이콘을 누르면 다시 보인다.
#   media 폴더의 사진은 깃허브 저장소에서 자동으로 받아 온다(settings.json의 github_repo).

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class PSWin32 {
    [DllImport("user32.dll")] public static extern bool ReleaseCapture();
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, int msg, int wp, int lp);
}
"@
[System.Windows.Forms.Application]::EnableVisualStyles()

# 이미 켜져 있으면 또 띄우지 않음(숨겼다면 오른쪽 아래 아이콘으로 다시 보이기)
$script:mutex = New-Object System.Threading.Mutex($false, "PhotoScreenOverlay")
if (-not $script:mutex.WaitOne(0)) {
    [System.Windows.Forms.MessageBox]::Show("이미 켜져 있어요. 숨겼다면 화면 오른쪽 아래 알림 영역의 아이콘을 누르세요.", "사진 띄우기") | Out-Null
    exit
}

$Root      = Split-Path -Parent $PSScriptRoot
$MediaDir  = Join-Path $Root "media"
$WinFile   = Join-Path $PSScriptRoot ".window.json"
$ImageExt  = @(".jpg", ".jpeg", ".png", ".gif", ".bmp")
$DefaultW  = 240
$KeyColor  = [System.Drawing.Color]::FromArgb(255, 0, 255)   # 이 색은 투명하게 처리됨

function Read-Settings {
    $s = @{ photo_seconds = 8; github_repo = ""; sync_minutes = 5 }
    $f = Join-Path $Root "settings.json"
    if (Test-Path $f) {
        try {
            $j = Get-Content $f -Raw -Encoding UTF8 | ConvertFrom-Json
            foreach ($p in $j.PSObject.Properties) { $s[$p.Name] = $p.Value }
        } catch {}
    }
    return $s
}
$Settings = Read-Settings
if (-not (Test-Path $MediaDir)) { New-Item -ItemType Directory -Path $MediaDir | Out-Null }

# ---------- 깃허브에서 사진 받아 오기(뒤에서 따로 실행) ----------
$SyncJob = $null
if ($Settings.github_repo) {
    $SyncJob = Start-Job -ArgumentList $MediaDir, $Settings.github_repo, $Settings.sync_minutes -ScriptBlock {
        param($MediaDir, $Repo, $Minutes)
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $shaFile = Join-Path $MediaDir ".sync.json"
        while ($true) {
            try {
                $known = @{}
                if (Test-Path $shaFile) {
                    (Get-Content $shaFile -Raw -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $known[$_.Name] = $_.Value }
                }
                $remote = Invoke-RestMethod -UseBasicParsing -Uri "https://api.github.com/repos/$Repo/contents/media" -Headers @{ "User-Agent" = "photo-screen" }
                $names = @{}
                foreach ($f in $remote) {
                    if ($f.type -ne "file" -or $f.name.StartsWith(".")) { continue }
                    $names[$f.name] = $true
                    $dest = Join-Path $MediaDir $f.name
                    if ($known[$f.name] -ne $f.sha -or -not (Test-Path $dest)) {
                        $tmp = "$dest.download"
                        Invoke-WebRequest -UseBasicParsing -Uri $f.download_url -OutFile $tmp
                        Move-Item -Force $tmp $dest
                        $known[$f.name] = $f.sha
                    }
                }
                # 저장소에서 지운 파일은 여기서도 지움(직접 넣은 파일은 건드리지 않음)
                foreach ($n in @($known.Keys)) {
                    if (-not $names.ContainsKey($n)) {
                        Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $MediaDir $n)
                        $known.Remove($n)
                    }
                }
                $known | ConvertTo-Json | Set-Content -Encoding UTF8 $shaFile
            } catch {}
            Start-Sleep -Seconds ([Math]::Max(180, [double]$Minutes * 60))   # 깃허브는 로그인 없이 시간당 60번까지라 3분보다 자주 보지 않음
        }
    }
}

# ---------- 화면 창 ----------
$form = New-Object System.Windows.Forms.Form
$form.FormBorderStyle = "None"
$form.TopMost = $true
$form.ShowInTaskbar = $false
$form.StartPosition = "Manual"
$form.BackColor = $KeyColor
$form.TransparencyKey = $KeyColor
$form.Text = "사진 띄우기"

$pb = New-Object System.Windows.Forms.PictureBox
$pb.Dock = "Fill"
$pb.SizeMode = "Zoom"
$pb.BackColor = $KeyColor
$form.Controls.Add($pb)

$script:ratio = 1.9
$script:items = @()
$script:index = -1
$script:sig = ""
$script:stream = $null

function Get-MediaList {
    Get-ChildItem -Path $MediaDir -File -ErrorAction SilentlyContinue |
        Where-Object { $ImageExt -contains $_.Extension.ToLower() -and -not $_.Name.StartsWith(".") } |
        Sort-Object Name
}

function Set-WindowWidth([double]$w) {
    $scr = [System.Windows.Forms.Screen]::FromControl($form).WorkingArea
    $maxW = [Math]::Min($scr.Width, $scr.Height / $script:ratio)
    $w = [Math]::Max($DefaultW * 0.2, [Math]::Min($w, [Math]::Min($maxW, $DefaultW * 4)))
    $h = $w * $script:ratio
    $cx = $form.Left + $form.Width / 2; $cy = $form.Top + $form.Height / 2
    $form.SetBounds([int]($cx - $w / 2), [int]($cy - $h / 2), [int]$w, [int]$h)
    Update-SizeUI
}

function Show-Item($file) {
    try {
        $bytes = [System.IO.File]::ReadAllBytes($file.FullName)
        $ms = New-Object System.IO.MemoryStream(, $bytes)    # 파일을 잠그지 않게 메모리에서 읽음
        $img = [System.Drawing.Image]::FromStream($ms)
        $old = $pb.Image; $oldStream = $script:stream
        $pb.Image = $img; $script:stream = $ms
        if ($old) { $old.Dispose() }; if ($oldStream) { $oldStream.Dispose() }
        $newRatio = $img.Height / [double]$img.Width
        if ([Math]::Abs($newRatio - $script:ratio) -gt 0.01) {
            $script:ratio = $newRatio
            Set-WindowWidth $form.Width
        }
    } catch {}
}

function Next-Item {
    if ($script:items.Count -eq 0) { return }
    $script:index = ($script:index + 1) % $script:items.Count
    Show-Item $script:items[$script:index]
}

function Refresh-List {
    $list = @(Get-MediaList)
    $sig = ($list | ForEach-Object { "$($_.Name)|$($_.Length)|$($_.LastWriteTimeUtc.Ticks)" }) -join ";"
    if ($sig -ne $script:sig) {
        $script:sig = $sig
        $script:items = $list
        $script:index = -1
        Next-Item
    }
}

# 처음 위치·크기(지난번 것을 기억)
$startW = $DefaultW; $startX = $null; $startY = $null
if (Test-Path $WinFile) {
    try { $w = Get-Content $WinFile -Raw | ConvertFrom-Json; $startW = [double]$w.width; $startX = [int]$w.x; $startY = [int]$w.y } catch {}
}
$wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
if ($null -eq $startX) { $startX = $wa.Right - $startW - 40; $startY = $wa.Bottom - [int]($startW * $script:ratio) - 40 }
$form.SetBounds($startX, $startY, [int]$startW, [int]($startW * $script:ratio))

function Save-Window {
    @{ x = $form.Left; y = $form.Top; width = $form.Width } | ConvertTo-Json | Set-Content $WinFile
}

# 끌어서 옮기기
$pb.Add_MouseDown({
    param($s, $e)
    if ($e.Button -eq "Left") {
        if ($e.Clicks -eq 2) { Set-WindowWidth $DefaultW; return }
        [PSWin32]::ReleaseCapture() | Out-Null
        [PSWin32]::SendMessage($form.Handle, 0xA1, 2, 0) | Out-Null   # 제목줄을 끄는 것처럼 창 이동
        Save-Window
    }
})
# 휠로 크기 조절
$wheel = { param($s, $e) Set-WindowWidth ($form.Width * [Math]::Pow(1.1, $e.Delta / 120)); Save-Window }
$pb.Add_MouseWheel($wheel); $form.Add_MouseWheel($wheel)
$pb.Add_MouseEnter({ $form.Activate() })

# ---------- 크기 조절 창(%) ----------
$sizeForm = New-Object System.Windows.Forms.Form
$sizeForm.Text = "사진 크기"
$sizeForm.FormBorderStyle = "FixedToolWindow"
$sizeForm.TopMost = $true
$sizeForm.ShowInTaskbar = $false
$sizeForm.StartPosition = "Manual"
$sizeForm.ClientSize = New-Object System.Drawing.Size(300, 80)
$sizeLabel = New-Object System.Windows.Forms.Label
$sizeLabel.Location = New-Object System.Drawing.Point(12, 8); $sizeLabel.AutoSize = $true
$sizeLabel.Font = New-Object System.Drawing.Font("Malgun Gothic", 10)
$track = New-Object System.Windows.Forms.TrackBar
$track.Location = New-Object System.Drawing.Point(8, 32); $track.Width = 284
$track.Minimum = 20; $track.Maximum = 400; $track.TickFrequency = 20; $track.Value = 100
$sizeForm.Controls.Add($sizeLabel); $sizeForm.Controls.Add($track)
$script:fromTrack = $false
$track.Add_Scroll({ $script:fromTrack = $true; Set-WindowWidth ($DefaultW * $track.Value / 100); $script:fromTrack = $false; Save-Window })
$sizeForm.Add_FormClosing({ param($s, $e) $e.Cancel = $true; $sizeForm.Hide() })   # 닫아도 다시 열 수 있게 숨기기만

function Update-SizeUI {
    $pct = [int][Math]::Round($form.Width / $DefaultW * 100)
    $sizeLabel.Text = "크기 $pct%  (막대를 끌어서 조절)"
    if (-not $script:fromTrack) { $track.Value = [Math]::Max(20, [Math]::Min(400, $pct)) }
}

# ---------- 숨기기 / 다시 보이기 (알림 영역 아이콘) ----------
$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Text = "사진 띄우기 (누르면 보이기/숨기기)"
$tray.Icon = [System.Drawing.SystemIcons]::Application
$tray.Visible = $true

function Set-Shown([bool]$on) {
    if ($on) { $form.Show(); $form.TopMost = $true }
    else {
        $form.Hide(); $sizeForm.Hide()
        if (-not $script:tipShown) {
            $tray.ShowBalloonTip(3000, "사진 띄우기", "숨겼어요. 여기 아이콘을 누르면 다시 보여요.", "Info")
            $script:tipShown = $true
        }
    }
}
$tray.Add_MouseClick({ param($s, $e) if ($e.Button -eq "Left") { Set-Shown (-not $form.Visible) } })

# ---------- 오른쪽 클릭 메뉴 ----------
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$miNext = $menu.Items.Add("다음 장");               $miNext.Add_Click({ Next-Item })
$menu.Items.Add("-") | Out-Null
$miSize = $menu.Items.Add("크기 조절 (%)…")
$miSize.Add_Click({
    Update-SizeUI
    $sizeForm.Location = New-Object System.Drawing.Point($form.Left, ($form.Bottom + 8))
    $sizeForm.Show(); $sizeForm.Activate()
})
$miReset = $menu.Items.Add("원래 크기 (100%)");     $miReset.Add_Click({ Set-WindowWidth $DefaultW; Save-Window })
$menu.Items.Add("-") | Out-Null
$miTop = $menu.Items.Add("항상 위에 두기"); $miTop.Checked = $true
$miTop.Add_Click({ $form.TopMost = -not $form.TopMost; $miTop.Checked = $form.TopMost })
$menu.Items.Add("-") | Out-Null
$miHide = $menu.Items.Add("숨기기 (오른쪽 아래 아이콘 누르면 다시 보임)"); $miHide.Add_Click({ Set-Shown $false })
$miQuit = $menu.Items.Add("끄기");                  $miQuit.Add_Click({ $form.Close() })
$pb.ContextMenuStrip = $menu

$trayMenu = New-Object System.Windows.Forms.ContextMenuStrip
$tShow = $trayMenu.Items.Add("보이기 / 숨기기"); $tShow.Add_Click({ Set-Shown (-not $form.Visible) })
$tQuit = $trayMenu.Items.Add("끄기");            $tQuit.Add_Click({ $form.Close() })
$tray.ContextMenuStrip = $trayMenu

# ---------- 타이머: 새 파일 확인, 여러 장이면 넘기기 ----------
$checkTimer = New-Object System.Windows.Forms.Timer
$checkTimer.Interval = 5000
$checkTimer.Add_Tick({ Refresh-List })
$slideTimer = New-Object System.Windows.Forms.Timer
$slideTimer.Interval = [int]([double]$Settings.photo_seconds * 1000)
$slideTimer.Add_Tick({ if ($script:items.Count -gt 1) { Next-Item } })

$form.Add_Shown({ Refresh-List; $checkTimer.Start(); $slideTimer.Start(); Update-SizeUI })
$form.Add_FormClosed({
    Save-Window
    $tray.Visible = $false; $tray.Dispose()
    if ($SyncJob) { Stop-Job $SyncJob -ErrorAction SilentlyContinue; Remove-Job $SyncJob -Force -ErrorAction SilentlyContinue }
})

[System.Windows.Forms.Application]::Run($form)
