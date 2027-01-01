import type { Register } from 'claude-code'

// The jarvis start-up banner, in place of the Claude Code logo. Only jarvis loads this plugin.
const MARK = [' ╦╔═╗╦═╗╦  ╦╦╔═╗', ' ║╠═╣╠╦╝╚╗╔╝║╚═╗', '╚╝╩ ╩╩╚═ ╚╝ ╩╚═╝']
const ACCENT = '#22d3ee'
const GOLD = '#fbbf24'
// shortcut: repeats the defaults in agy-do.ps1 and agents/researcher.md, change all three together.
const TEAM = 'viết Helium · soát Neon + Codex · tìm Haiku'

export const register: Register = on => {
  let name: string | undefined

  on('ui.render', { component: 'Welcome' }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    // Read at run time, so the name is not written into the repository.
    name ??= await $.process.run(['git', 'config', 'user.name']).then(
      result => result.stdout.trim(),
      () => '',
    )
    const hour = new Date().getHours()
    const part = hour >= 5 && hour < 11 ? 'sáng' : hour >= 11 && hour < 18 ? 'chiều' : 'tối'

    return (
      <Box flexDirection="row" flexWrap="wrap" columnGap={3}>
        <Box flexDirection="column">
          {MARK.map(line => (
            <Text color={ACCENT}>{line}</Text>
          ))}
          <Text dimColor>v{e.props.version}</Text>
        </Box>
        <Box flexDirection="column">
          <Text bold color={GOLD}>
            Chào buổi {part}
            {name ? `, ${name}` : ''}
          </Text>
          <Text>
            chỉ huy {e.props.model} · {e.props.plan}
          </Text>
          <Text color={ACCENT}>{TEAM}</Text>
          <Text dimColor>{e.props.cwd}</Text>
        </Box>
      </Box>
    )
  })
}
