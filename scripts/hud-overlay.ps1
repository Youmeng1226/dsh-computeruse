<#
  dsh-computeruse HUD overlay.

  A borderless, click-through, always-on-top strip that shows what the agent is doing right
  now. The host plugin writes a small JSON state file; this script polls it and updates the
  label, so there is no stdin pipe, no cross-thread marshal, and no runspace gymnastics.

  State file JSON: { "text": "...", "level": "info|action|error", "visible": true }

  Started by lib/hud.js with the state file path; exits when the file disappears twice in a row
  or when killed.
#>
param(
  [Parameter(Mandatory = $true)][string]$StateFile,
  [int]$Width = 880,
  [int]$Height = 46,
  [int]$Top = 14,
  [int]$FontSize = 15,
  [double]$Opacity = 0.94,
  [string]$Position = 'top-center'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -Namespace CuHud -Name Win -MemberDefinition @'
[DllImport("user32.dll", SetLastError = true)] public static extern int GetWindowLong(IntPtr hWnd, int nIndex);
[DllImport("user32.dll", SetLastError = true)] public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint uFlags);
'@

$GWL_EXSTYLE = -20
$WS_EX_NOACTIVATE = 0x08000000
$WS_EX_TOOLWINDOW = 0x00000080
$WS_EX_TRANSPARENT = 0x00000020
$WS_EX_TOPMOST = 0x00000008

$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$left = [int](($screen.Width - $Width) / 2)
if ($Position -eq 'top-left') { $left = 24 }
if ($Position -eq 'bottom-center') { $Top = [int]($screen.Height - $Height - 64) }
if ($Position -eq 'bottom-left') { $left = 24; $Top = [int]($screen.Height - $Height - 64) }

$form = New-Object System.Windows.Forms.Form
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.ShowInTaskbar = $false
$form.TopMost = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(16, 18, 24)
$form.Opacity = $Opacity
$form.Width = $Width
$form.Height = $Height
$form.Left = $left
$form.Top = $Top
$form.Visible = $false

$label = New-Object System.Windows.Forms.Label
$label.Dock = [System.Windows.Forms.DockStyle]::Fill
$label.TextAlign = [System.Drawing.ContentAlignment]::MiddleLeft
$label.Padding = New-Object System.Windows.Forms.Padding(54, 0, 16, 0)
$label.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', $FontSize, [System.Drawing.FontStyle]::Regular)
$label.ForeColor = [System.Drawing.Color]::FromArgb(236, 241, 250)
$label.BackColor = [System.Drawing.Color]::Transparent
$label.AutoEllipsis = $true
$form.Controls.Add($label)

$badge = New-Object System.Windows.Forms.Label
$badge.Text = 'AI'
$badge.AutoSize = $false
$badge.Width = 40
$badge.Height = 22
$badge.Left = 12
$badge.Top = [int](($Height - 22) / 2)
$badge.TextAlign = [System.Drawing.ContentAlignment]::MiddleCenter
$badge.Font = New-Object System.Drawing.Font('Consolas', 10, [System.Drawing.FontStyle]::Bold)
$badge.ForeColor = [System.Drawing.Color]::FromArgb(10, 12, 16)
$badge.BackColor = [System.Drawing.Color]::FromArgb(0, 229, 255)
$form.Controls.Add($badge)
$badge.BringToFront()

$form.Add_Shown({
  $ex = [CuHud.Win]::GetWindowLong($form.Handle, $GWL_EXSTYLE)
  $ex = $ex -bor $WS_EX_NOACTIVATE -bor $WS_EX_TOOLWINDOW -bor $WS_EX_TRANSPARENT -bor $WS_EX_TOPMOST
  [void][CuHud.Win]::SetWindowLong($form.Handle, $GWL_EXSTYLE, $ex)
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 120
$lastText = ''
$lastLevel = 'info'
$missingTicks = 0

$timer.Add_Tick({
  $script:missingTicks = 0
  if (-not (Test-Path -LiteralPath $StateFile)) {
    $script:missingTicks++
    if ($script:missingTicks -gt 15) { $form.Hide() }
    return
  }
  try {
    $raw = Get-Content -LiteralPath $StateFile -Raw -Encoding UTF8 -ErrorAction Stop
  } catch {
    return
  }
  if ([string]::IsNullOrWhiteSpace($raw)) { $form.Hide(); return }
  try {
    $state = $raw | ConvertFrom-Json
  } catch {
    return
  }
  $text = ''
  if ($null -ne $state.text) { $text = [string]$state.text }
  $level = 'info'
  if ($null -ne $state.level) { $level = [string]$state.level }
  $visible = $true
  if ($null -ne $state.visible) { $visible = [bool]$state.visible }

  if (-not $visible -or [string]::IsNullOrWhiteSpace($text)) { $form.Hide(); return }

  if ($text -ne $script:lastText) {
    $script:lastText = $text
    $label.Text = $text
  }
  if ($level -ne $script:lastLevel) {
    $script:lastLevel = $level
    switch ($level) {
      'error' {
        $badge.BackColor = [System.Drawing.Color]::FromArgb(255, 82, 82)
        $label.ForeColor = [System.Drawing.Color]::FromArgb(255, 226, 226)
      }
      'action' {
        $badge.BackColor = [System.Drawing.Color]::FromArgb(255, 196, 0)
        $label.ForeColor = [System.Drawing.Color]::FromArgb(245, 246, 250)
      }
      'done' {
        $badge.BackColor = [System.Drawing.Color]::FromArgb(52, 199, 123)
        $label.ForeColor = [System.Drawing.Color]::FromArgb(236, 241, 250)
      }
      default {
        $badge.BackColor = [System.Drawing.Color]::FromArgb(0, 229, 255)
        $label.ForeColor = [System.Drawing.Color]::FromArgb(236, 241, 250)
      }
    }
  }
  if (-not $form.Visible) { $form.Show() }
  # Keep the strip above full-screen windows without stealing focus.
  [void][CuHud.Win]::SetWindowPos($form.Handle, [IntPtr](-1), 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0010)
})

$timer.Start()
[System.Windows.Forms.Application]::Run($form)
