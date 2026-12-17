# Restore Line Harness files to their places. Dry run by default; -Apply copies.
# Existing files are backed up to <target>.bak-<timestamp> before they are replaced.
# Default: the Claude + Antigravity setup (jarvis). It leaves ~/.claude, ~/.codex, and Terminal untouched.
# -Legacy: the original author's full Claude + Codex setup, which replaces your own Claude and Codex configuration.
# -Antigravity is the old name of the default and is still accepted.
param([switch]$Apply, [switch]$Legacy, [switch]$Antigravity)
$ErrorActionPreference = 'Stop'
$h = $env:USERPROFILE
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$map = @(
  @('claude\CLAUDE.md', "$h\.claude\CLAUDE.md"),
  @('claude\settings.json', "$h\.claude\settings.json"),
  @('claude\statusline-ultrathink.js', "$h\.claude\statusline-ultrathink.js"),
  @('claude\bin', "$h\.claude\bin"),
  @('claude\hooks', "$h\.claude\hooks"),
  @('claude\docs', "$h\.claude\docs"),
  @('claude\ontology', "$h\.claude\ontology"),
  @('claude\commands', "$h\.claude\commands"),
  @('claude\skills', "$h\.claude\skills"),
  @('codex\AGENTS.md', "$h\.codex\AGENTS.md"),
  @('codex\config.toml', "$h\.codex\config.toml"),
  @('codex\hooks.json', "$h\.codex\hooks.json"),
  @('codex\rules', "$h\.codex\rules"),
  @('codex\skills', "$h\.codex\skills"),
  @('antigravity\GEMINI.md', "$h\.gemini\GEMINI.md"),
  @('antigravity\rules', "$h\.gemini\config\rules"),
  @('antigravity\hooks', "$h\.gemini\config\hooks"),
  @('antigravity\hooks.json', "$h\.gemini\config\hooks.json"),
  @('antigravity\jarvis', "$h\.gemini\jarvis"),
  @('antigravity\bin\jarvis.cmd', "$h\AppData\Roaming\npm\jarvis.cmd"),
  # Harness scripts that jarvis reuses unchanged. grok-engine-lib.ps1 is left out on purpose, so Grok stays off.
  @('claude\bin\packet-lint.ps1', "$h\.gemini\jarvis\bin\packet-lint.ps1"),
  @('claude\bin\codex-review.ps1', "$h\.gemini\jarvis\bin\codex-review.ps1"),
  @('claude\bin\codex-acc-lib.ps1', "$h\.gemini\jarvis\bin\codex-acc-lib.ps1"),
  @('claude\bin\codex-sandbox-lib.ps1', "$h\.gemini\jarvis\bin\codex-sandbox-lib.ps1"),
  @('claude\bin\ram-preflight.ps1', "$h\.gemini\jarvis\bin\ram-preflight.ps1"),
  @('claude\bin\review-findings-lib.ps1', "$h\.gemini\jarvis\bin\review-findings-lib.ps1"),
  @('claude\bin\grok-gate.ps1', "$h\.gemini\jarvis\bin\grok-gate.ps1"),
  @('claude\bin\finding-tests-lib.ps1', "$h\.gemini\jarvis\bin\finding-tests-lib.ps1"),
  @('claude\bin\code-slop-lib.ps1', "$h\.gemini\jarvis\bin\code-slop-lib.ps1"),
  @('terminal\windows-terminal-settings.json', "$h\AppData\Local\Packages\Microsoft.WindowsTerminal_8wekyb3d8bbwe\LocalState\settings.json")
)
if (-not $Legacy) { $map = @($map | Where-Object { $_[0] -like 'antigravity\*' -or $_[1] -like '*\.gemini\jarvis\*' }) }
foreach ($m in $map) {
  $src = Join-Path $PSScriptRoot $m[0]; $dst = $m[1]
  if (-not (Test-Path -LiteralPath $src)) { continue }
  if (-not $Apply) { "would copy {0} -> {1}" -f $m[0], $dst; continue }
  if (Test-Path -LiteralPath $dst) { Copy-Item -LiteralPath $dst -Destination "$dst.bak-$stamp" -Recurse -Force }
  [void][IO.Directory]::CreateDirectory((Split-Path -Parent $dst))
  # Create the target folder first: Copy-Item "src\*" into a missing folder turns the first item into the target.
  if ((Get-Item -LiteralPath $src).PSIsContainer) { [void][IO.Directory]::CreateDirectory($dst); Copy-Item -Path "$src\*" -Destination $dst -Recurse -Force }
  else { Copy-Item -LiteralPath $src -Destination $dst -Force }
  "copied {0} -> {1}" -f $m[0], $dst
}
$mergeArgs = @((Join-Path $PSScriptRoot 'claude\merge-mcp.js'), (Join-Path $PSScriptRoot 'claude\mcp-servers.json'), "$h\.claude.json", $h)
if ($Apply) { $mergeArgs += '--apply' }
if ($Legacy) { & node @mergeArgs }
if (-not $Apply) { 'Dry run only. Run again with -Apply to copy.'; return }
# The configs were captured on a machine whose user folder is C:\Users\ADMIN; point them at this machine's folder.
if ($h -ne 'C:\Users\ADMIN') {
  $configs = @("$h\.gemini\config\hooks.json")
  if ($Legacy) { $configs += "$h\.claude\settings.json", "$h\.codex\config.toml", "$h\.codex\hooks.json" }
  foreach ($cfg in $configs) {
    if (-not (Test-Path -LiteralPath $cfg)) { continue }
    $text = [IO.File]::ReadAllText($cfg)
    $text = $text -ireplace [regex]::Escape('C:\\Users\\ADMIN'), $h.Replace('\', '\\').Replace('$', '$$')
    $text = $text -ireplace [regex]::Escape('C:\Users\ADMIN'), $h.Replace('$', '$$')
    [IO.File]::WriteAllText($cfg, $text, (New-Object Text.UTF8Encoding $false))
    "paths rewritten for $h in $cfg"
  }
}
