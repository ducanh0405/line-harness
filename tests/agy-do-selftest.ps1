$script = Join-Path $PSScriptRoot '..\antigravity\jarvis\agy-do.ps1'
$work = Join-Path $env:TEMP "agy-do-selftest-$PID"
$repo = Join-Path $work 'repo'
New-Item -ItemType Directory -Force $repo | Out-Null
git -C $repo init -q
git -C $repo -c user.name=t -c user.email=t@example.com commit -qm base --allow-empty
Set-Content -LiteralPath "$repo\a.txt" -Value 'change'
Set-Content -LiteralPath "$work\spec.md" -Value @(
    'TIER: Standard', 'GOAL: test', 'SUCCESS CRITERIA: none', 'FILES: a.txt', 'CONSTRAINTS: none', 'DONE WHEN: done',
    'VALIDATE: git status', 'STOP RULES: none', 'DOCS CHECKED: n/a - test', 'PACKET CHECK: ok')
Set-Content -LiteralPath "$work\bad.md" -Value 'GOAL: test'
Set-Content -LiteralPath "$work\ok.cmd" -Value '@if exist .agy-packet-*.md (echo done) else (echo no output produced)'
Set-Content -LiteralPath "$work\denied.cmd" -Value '@echo jetski: no output produced'
Set-Content -LiteralPath "$work\pass.cmd" -Value '@if exist .agy-diff-*.patch (echo VERDICT: PASS) else (echo no diff)'
Set-Content -LiteralPath "$work\fail.cmd" -Value '@echo **VERDICT: FAIL**'
$failed = 0
$cases = @(
    @('ok.cmd', 'spec.md', $false, 0), @('denied.cmd', 'spec.md', $false, 1), @('ok.cmd', 'bad.md', $false, 74),
    @('pass.cmd', 'spec.md', $true, 0), @('fail.cmd', 'spec.md', $true, 1), @('ok.cmd', 'spec.md', $true, 3))
foreach ($case in $cases) {
    $extra = @(); if ($case[2]) { $extra = @('-Review') }
    $output = powershell -NoProfile -ExecutionPolicy Bypass -File $script -Dir $repo -SpecFile "$work\$($case[1])" -Agy "$work\$($case[0])" -StateFile "$work\state.json" @extra
    if ($LASTEXITCODE -ne $case[3]) { "FAIL $($case[0]) $($case[1]) review=$($case[2]): expected exit $($case[3]), got $LASTEXITCODE"; $output; $failed++ }
    if (Test-Path "$repo\.agy-*") { "FAIL $($case[0]): temporary file left behind"; $failed++ }
}
# Default models: Hydrogen writes, Neon reviews. The fifth and sixth arguments are --model and its value.
Set-Content -LiteralPath "$work\args.cmd" -Value '@echo %5 %6'
# While the low-quota file holds a future reset time, Claude inside agy writes; the reviewer stays Neon.
Set-Content -LiteralPath "$work\low" -Value ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + 3600)
Set-Content -LiteralPath "$work\expired" -Value ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - 3600)
foreach ($case in @(
        @($false, 'none', 'gemini-4-hydrogen-high'), @($true, 'none', 'gemini-4-neon-high'),
        @($false, 'low', 'claude-opus-5-5-high'), @($true, 'low', 'gemini-4-neon-high'),
        @($false, 'expired', 'gemini-4-hydrogen-high'))) {
    $extra = @(); if ($case[0]) { $extra = @('-Review') }
    $output = powershell -NoProfile -ExecutionPolicy Bypass -File $script -Dir $repo -SpecFile "$work\spec.md" -Agy "$work\args.cmd" -StateFile "$work\state.json" -LowFile "$work\$($case[1])" @extra
    if (-not ($output -match "--model $($case[2])")) { "FAIL review=$($case[0]) quota=$($case[1]): expected model $($case[2])"; $output; $failed++ }
}
# Without -StateFile, as supervisor.md calls it. The bad packet exits before any state is written.
powershell -NoProfile -ExecutionPolicy Bypass -File $script -Dir $repo -SpecFile "$work\bad.md" | Out-Null
if ($LASTEXITCODE -ne 74) { "FAIL without -StateFile: expected exit 74, got $LASTEXITCODE"; $failed++ }
Remove-Item -LiteralPath $work -Recurse -Force
"agy-do: $($cases.Count) cases, $failed failure(s)"
exit $failed
