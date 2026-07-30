[CmdletBinding()]
param(
  [string]$SandboxRoot = 'F:\CodexInspection\codex-dev-sandbox'
)

$ErrorActionPreference = 'Stop'

# 沙盒必须使用独立 profile，否则会与商店版 Codex 争抢单实例锁并转发启动请求。
$appDirectory = Join-Path $SandboxRoot 'app'
$appExecutable = Join-Path $appDirectory 'ChatGPT.exe'
$profileDirectory = Join-Path $SandboxRoot 'profile'

if (-not (Test-Path -LiteralPath $appExecutable -PathType Leaf)) {
  throw "找不到 Codex 开发沙盒：$appExecutable。请先创建 F:\CodexInspection\codex-dev-sandbox。"
}

# 显式传入 dev 风味，防止从生产版终端或快捷方式启动时丢失 DevTools 开关。
$previousBuildFlavor = $env:BUILD_FLAVOR
try {
  $env:BUILD_FLAVOR = 'dev'
  $process = Start-Process -FilePath $appExecutable `
    -WorkingDirectory $appDirectory `
    -ArgumentList "--user-data-dir=$profileDirectory" `
    -PassThru
} finally {
  if ($null -eq $previousBuildFlavor) {
    Remove-Item Env:BUILD_FLAVOR -ErrorAction SilentlyContinue
  } else {
    $env:BUILD_FLAVOR = $previousBuildFlavor
  }
}

Write-Host "已启动 Codex 开发沙盒，启动器 PID: $($process.Id)"
Write-Host '在 ChatGPT (Dev) 窗口按 Ctrl+Shift+I 打开或关闭 DevTools。'
