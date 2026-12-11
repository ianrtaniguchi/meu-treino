$ErrorActionPreference = 'Stop'
$Model = 'gemma-4-12b-heretic-abliterated'
$Lms = Join-Path $env:USERPROFILE '.lmstudio\bin\lms.exe'
$Config = Join-Path $env:USERPROFILE '.cloudflared\config.yml'
$Cloudflared = Join-Path ${env:ProgramFiles(x86)} 'cloudflared\cloudflared.exe'
$Log = Join-Path $env:LOCALAPPDATA 'MeuTreino-Gemma.log'

function Invoke-Lms([string[]]$Arguments) {
  $ErrorActionPreference = 'Continue'
  & $Lms @Arguments *>> $Log
  if ($LASTEXITCODE -ne 0) { throw "LM Studio falhou: $($Arguments -join ' ')" }
}

function Get-LoadedGemma {
  try {
    $Models = Invoke-RestMethod 'http://127.0.0.1:1234/api/v1/models' -TimeoutSec 3
    return @($Models.models.loaded_instances | Where-Object id -eq $Model).Count -gt 0
  } catch { return $false }
}

try {
  if (-not (Get-LoadedGemma)) {
    Invoke-Lms -Arguments @('daemon', 'up')
    Invoke-Lms -Arguments @('server', 'start', '--bind', '127.0.0.1', '--port', '1234')
    Invoke-Lms -Arguments @('load', $Model, '--identifier', $Model, '--yes')
  }
  if (-not (Get-LoadedGemma)) { throw 'O Gemma não confirmou que está carregado.' }
  & {
    $ErrorActionPreference = 'Continue'
    & $Cloudflared tunnel --config $Config run *>> $Log
  }
  throw "Cloudflared saiu com código $LASTEXITCODE."
} catch {
  Add-Content -LiteralPath $Log -Value "$(Get-Date -Format o) $_"
  exit 1
}
