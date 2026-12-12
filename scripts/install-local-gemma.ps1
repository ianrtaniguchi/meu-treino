# Execute no PowerShell elevado da conta que instalou o Bionic e o túnel.
$ErrorActionPreference = 'Stop'
$User = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$Script = Join-Path $PSScriptRoot 'start-local-gemma.ps1'
$PowerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$Action = New-ScheduledTaskAction -Execute $PowerShell -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$Script`""
$Trigger = New-ScheduledTaskTrigger -AtStartup
$Principal = New-ScheduledTaskPrincipal -UserId $User -LogonType S4U -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -MultipleInstances IgnoreNew `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'MeuTreino-Gemma' -Action $Action -Trigger $Trigger `
  -Principal $Principal -Settings $Settings -Force
Start-ScheduledTask -TaskName 'MeuTreino-Gemma'
