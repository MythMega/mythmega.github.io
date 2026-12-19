@echo off
chcp 65001 >nul

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;" ^
  "$url = 'https://api.github.com/repos/MythMega/mythmega.github.io/issues?state=open&per_page=100';" ^
  "$headers = @{ 'User-Agent' = 'BatchScript' };" ^
  "$issues = Invoke-RestMethod -Uri $url -Headers $headers;" ^
  "$filtered = $issues | Where-Object { -not $_.pull_request -and ($_.title -match '(?i)minecards') };" ^
  "foreach ($item in $filtered) {" ^
  "  Write-Output $item.title;" ^
  "  Write-Output ($item.body -replace \"`r`n\", \"`n\");" ^
  "  Write-Output '';" ^
  "}"

pause
