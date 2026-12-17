# PreToolUse hook for Antigravity: always ask the user before git push or a git hook bypass.
# "allow" leaves the normal permission policy in place; "force_ask" prompts even after "Always Allow".
# shortcut: text match only, so it can over-ask and misses aliases or scripts that push; use a git pre-push hook if that matters.
try {
    $call = ([Console]::In.ReadToEnd() | ConvertFrom-Json).toolCall
    $command = [string]$call.args.CommandLine
    if (-not $command) { throw 'no command line' }
    $risky = $command -match '(?i)\bgit(\.exe|\.cmd)?\b[^;&|\r\n]*\bpush\b|--no-verify|LEFTHOOK=0|LEFTHOOK\s*=\s*[''"]0'
} catch {
    $risky = $true
}
if ($risky) { '{"decision":"force_ask","reason":"git push or hook bypass needs your approval"}' }
else { '{"decision":"allow"}' }
