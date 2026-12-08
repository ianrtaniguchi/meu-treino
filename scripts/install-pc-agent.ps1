#Requires -Version 5.1
<#
.SYNOPSIS
    Instala dependências Python do agente local do meu-treino e registra a tarefa
    agendada MeuTreinoPcAgent no Windows Task Scheduler para iniciar no logon.
#>

[CmdletBinding()]
param(
    [string]$ServiceAccountPath = "C:\Users\Usuario\.gemini\secrets\firebase-pc-agent.json",
    [switch]$SkipPipInstall,
    [switch]$NoStart
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir
$DaemonScript = Join-Path $ScriptDir "pc-agent-daemon.py"
$TaskName = "MeuTreinoPcAgent"

if (-not (Test-Path $DaemonScript)) {
    throw "Arquivo do daemon não encontrado em: $DaemonScript"
}

Write-Host "[1/5] Verificando Python..." -ForegroundColor Cyan
$PythonCmd = Get-Command python -ErrorAction SilentlyContinue
if (-not $PythonCmd) {
    throw "Python não encontrado no PATH. Instale o Python 3.11+ e tente novamente."
}
$PythonwCmd = Get-Command pythonw -ErrorAction SilentlyContinue
$RunnerExe = if ($PythonwCmd) { $PythonwCmd.Source } else { $PythonCmd.Source }
Write-Host "  Python: $($PythonCmd.Source)"
Write-Host "  Runner em segundo plano: $RunnerExe"

if (-not $SkipPipInstall) {
    Write-Host "[2/5] Verificando/instalando dependências Python..." -ForegroundColor Cyan
    $Deps = @("firebase-admin", "google-cloud-firestore", "psutil", "pyautogui", "pillow", "pygetwindow")
    & $PythonCmd.Source -m pip install --upgrade --quiet @Deps
    if ($LASTEXITCODE -ne 0) {
        throw "Falha ao instalar dependências Python via pip (código $LASTEXITCODE)."
    }
    Write-Host "  Dependências verificadas: $($Deps -join ', ')" -ForegroundColor Green
} else {
    Write-Host "[2/5] Instalação pip ignorada (-SkipPipInstall)." -ForegroundColor Yellow
}

Write-Host "[3/5] Preparando diretórios locais e variável de ambiente..." -ForegroundColor Cyan
$SecretsDir = Split-Path -Parent $ServiceAccountPath
$LogsDir = Join-Path $env:USERPROFILE ".gemini\logs"
New-Item -ItemType Directory -Force -Path $SecretsDir | Out-Null
New-Item -ItemType Directory -Force -Path $LogsDir | Out-Null

[Environment]::SetEnvironmentVariable("FIREBASE_SERVICE_ACCOUNT_PATH", $ServiceAccountPath, "User")
$env:FIREBASE_SERVICE_ACCOUNT_PATH = $ServiceAccountPath

$HasCredentials = Test-Path $ServiceAccountPath
if ($HasCredentials) {
    Write-Host "  Service Account encontrada: $ServiceAccountPath" -ForegroundColor Green
} else {
    Write-Host "  AVISO: Service Account ainda não encontrada em $ServiceAccountPath" -ForegroundColor Yellow
    Write-Host "  Coloque o JSON da Service Account do projeto meu-treino-2007 nesse caminho antes de iniciar o daemon." -ForegroundColor Yellow
}

Write-Host "[4/5] Registrando tarefa agendada '$TaskName' no Task Scheduler..." -ForegroundColor Cyan
$QuotedDaemon = "`"$DaemonScript`""
$Action = New-ScheduledTaskAction -Execute $RunnerExe -Argument $QuotedDaemon -WorkingDirectory $RepoRoot
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Days 365)

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $Action `
    -Trigger $Trigger `
    -Principal $Principal `
    -Settings $Settings `
    -Description "Daemon local Windows do agente autônomo meu-treino (heartbeat Firestore, agy, shell e GUI)" `
    -Force | Out-Null

Write-Host "  Tarefa '$TaskName' registrada para iniciar no logon de $env:USERNAME." -ForegroundColor Green

Write-Host "[5/5] Verificação final..." -ForegroundColor Cyan
& $PythonCmd.Source $DaemonScript --check

if ($HasCredentials -and -not $NoStart) {
    Start-ScheduledTask -TaskName $TaskName
    Write-Host "  Tarefa '$TaskName' iniciada em segundo plano!" -ForegroundColor Green
} elseif (-not $HasCredentials) {
    Write-Host "  Após copiar o JSON para $ServiceAccountPath, inicie com:" -ForegroundColor Yellow
    Write-Host "    Start-ScheduledTask -TaskName $TaskName" -ForegroundColor White
}
