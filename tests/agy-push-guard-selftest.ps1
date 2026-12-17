$guard = Join-Path $PSScriptRoot '..\antigravity\hooks\push-guard.ps1'
$cases = @(
    @('git push origin main', 'force_ask'),
    @('cd x; git -C repo push', 'force_ask'),
    @('cd x && git push', 'force_ask'),
    @('git commit --no-verify -m a', 'force_ask'),
    @('$env:LEFTHOOK="0"; git commit -m a', 'force_ask'),
    @('npm test', 'allow'),
    @('git status; echo push', 'allow'),
    @('', 'force_ask')
)
$failed = 0
foreach ($case in $cases) {
    $json = @{ toolCall = @{ name = 'run_command'; args = @{ CommandLine = $case[0] } } } | ConvertTo-Json -Depth 4 -Compress
    $got = ($json | powershell -NoProfile -ExecutionPolicy Bypass -File $guard | ConvertFrom-Json).decision
    if ($got -ne $case[1]) { "FAIL '$($case[0])': expected $($case[1]), got $got"; $failed++ }
}
"agy-push-guard: $($cases.Count - $failed)/$($cases.Count) passed"
exit $failed
