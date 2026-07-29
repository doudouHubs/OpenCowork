import { execFile } from 'child_process'
import * as path from 'path'

const WINDOWS_RECYCLE_TIMEOUT_MS = 30_000
const WINDOWS_RECYCLE_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$target = $env:OPEN_COWORK_RECYCLE_TARGET
Add-Type -AssemblyName Microsoft.VisualBasic
if ([System.IO.Directory]::Exists($target)) {
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(
    $target,
    [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
    [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
  )
} elseif ([System.IO.File]::Exists($target)) {
  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(
    $target,
    [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,
    [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
  )
} else {
  throw "Path does not exist: $target"
}
`

export function moveWindowsPathToRecycleBin(targetPath: string): Promise<void> {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows'
  const powershell = path.join(
    systemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )

  return new Promise((resolve, reject) => {
    // 路径通过子进程环境变量传递，禁止插入脚本文本，避免空格、中文和特殊字符引发注入或转义错误。
    execFile(
      powershell,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_RECYCLE_SCRIPT],
      {
        windowsHide: true,
        timeout: WINDOWS_RECYCLE_TIMEOUT_MS,
        env: { ...process.env, OPEN_COWORK_RECYCLE_TARGET: targetPath }
      },
      (error, _stdout, stderr) => {
        if (!error) {
          resolve()
          return
        }
        const detail = stderr.trim() || error.message
        reject(new Error(`Windows recycle operation failed: ${detail}`))
      }
    )
  })
}
