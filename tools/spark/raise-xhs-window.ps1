# 置顶激活小红书星火登录窗口(标题模糊匹配)
$sig = @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
'@
Add-Type -MemberDefinition $sig -Name Win -Namespace N11
$found = $false
1..10 | ForEach-Object {
  $procs = Get-Process | Where-Object { $_.MainWindowTitle -match '小红书|星火|xiaohongshu' -and $_.MainWindowHandle -ne 0 }
  foreach ($p in $procs) {
    [N11.Win]::ShowWindow($p.MainWindowHandle, 9) | Out-Null
    [N11.Win]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
    [N11.Win]::SwitchToThisWindow($p.MainWindowHandle, $true) | Out-Null
    Write-Output ("激活窗口: " + $p.MainWindowTitle + " (pid " + $p.Id + ")")
    $found = $true
  }
  if (-not $found) { Start-Sleep -Seconds 2 }
}
if (-not $found) { Write-Output "未找到小红书相关窗口" }
