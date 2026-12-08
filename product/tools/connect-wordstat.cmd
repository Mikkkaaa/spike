@echo off
setlocal
title Spike - Yandex Wordstat
pushd "%~dp0" || exit /b 1
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $s=$null; try {[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Write-Host 'Spike - Yandex Wordstat. Three live API requests; no local datasets.'; $env:YANDEX_FOLDER_ID=(Read-Host 'Yandex Cloud folder ID').Trim(); if(!$env:YANDEX_FOLDER_ID){throw 'Folder ID required'}; $s=Read-Host 'API key (hidden input)' -AsSecureString; if(!$s.Length){throw 'API key required'}; $env:YANDEX_API_KEY=[System.Net.NetworkCredential]::new('', $s).Password; $r=node ./wordstat-three.mjs; if($LASTEXITCODE -ne 0){throw 'No report. Check the key, folder permissions and network.'}; $data=($r -join [Environment]::NewLine) | ConvertFrom-Json; $data.reports | Select-Object phrase,@{n='Before/week';e={$_.before.meanWeeklyCount}},@{n='After/week';e={$_.after.meanWeeklyCount}},@{n='Change (pct)';e={if($null -ne $_.deltaPercent){[math]::Round($_.deltaPercent,2)}}} | Format-Table -AutoSize; $report=Join-Path ([IO.Path]::GetFullPath((Join-Path (Get-Location).Path '../../..'))) ('Spike-Wordstat-'+[guid]::NewGuid().ToString('N')+'.json'); [IO.File]::WriteAllText($report,($r -join [Environment]::NewLine),[Text.UTF8Encoding]::new($false)); Write-Host ('New report from Yandex: '+$report); Write-Host 'Starting local Spike. Close this window to disconnect.'; $env:PORT='0'; node ../server.mjs} catch {Write-Host $_.Exception.Message; exit 1} finally {Remove-Item Env:\YANDEX_API_KEY -ErrorAction SilentlyContinue; if($s){$s.Dispose()}}"
set "SPIKE_STATUS=%ERRORLEVEL%"
popd
if not "%SPIKE_STATUS%"=="0" pause
exit /b %SPIKE_STATUS%
