$ErrorActionPreference = 'Stop'
$Lms = Join-Path $env:USERPROFILE '.lmstudio\bin\lms.exe'
$Config = Join-Path $env:USERPROFILE '.cloudflared\config.yml'
$Cloudflared = Join-Path ${env:ProgramFiles(x86)} 'cloudflared\cloudflared.exe'
$Log = Join-Path $env:LOCALAPPDATA 'MeuTreino-Gemma.log'
$Account = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$Lock = [Threading.Mutex]::new($false, "Global\MeuTreinoLocal-$Account")
$OwnsLock = $false

function Invoke-Lms([string[]]$Arguments) {
  $ErrorActionPreference = 'Continue'
  & $Lms @Arguments *>> $Log
  if ($LASTEXITCODE -ne 0) { throw "LM Studio falhou: $($Arguments -join ' ')" }
}

function Test-LocalServer {
  try {
    $Catalog = Invoke-RestMethod 'http://127.0.0.1:1234/api/v1/models' -TimeoutSec 3
    return $null -ne $Catalog.models
  } catch {
    # Um servidor com autenticação nativa também está ouvindo.
    return [int]$_.Exception.Response.StatusCode -eq 401
  }
}

try {
  try { $OwnsLock = $Lock.WaitOne(0) }
  catch [Threading.AbandonedMutexException] { $OwnsLock = $true }
  if (-not $OwnsLock) { exit 0 }

  if (-not (Test-LocalServer)) {
    Invoke-Lms -Arguments @('daemon', 'up')
    if (-not (Test-LocalServer)) {
      Invoke-Lms -Arguments @('server', 'start', '--bind', '127.0.0.1', '--port', '1234')
    }
  }
  if (-not (Test-LocalServer)) { throw 'A API do LM Studio não respondeu.' }
  Add-Content -LiteralPath $Log -Value "$(Get-Date -Format o) API local disponível; inicialização sem carregar modelos."

  $Existing = Get-CimInstance Win32_Process -Filter "Name = 'cloudflared.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($Config, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -match '\brun\b' } |
    Select-Object -First 1
  if ($Existing) {
    Wait-Process -Id $Existing.ProcessId -ErrorAction SilentlyContinue
    throw 'O processo existente do túnel foi encerrado.'
  }

  & {
    $ErrorActionPreference = 'Continue'
    & $Cloudflared tunnel --config $Config run *>> $Log
  }
  throw "Cloudflared saiu com código $LASTEXITCODE."
} catch {
  Add-Content -LiteralPath $Log -Value "$(Get-Date -Format o) $_"
  exit 1
} finally {
  if ($OwnsLock) { $Lock.ReleaseMutex() }
  $Lock.Dispose()
}
