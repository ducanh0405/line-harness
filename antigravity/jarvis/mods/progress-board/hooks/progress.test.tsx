import type { On, StateDollar } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { restoreLoaded, wrapIndent } from './register'
import { workerRow } from './workers'

const tool = 'mcp__progress-board__progress'
const task = { action: 'set_task' as const, title: 'Fix login', items: [' read code ', 'write test', 'fix', 'verify'] }
const plan = { action: 'set_plan' as const, title: 'Release', items: ['one', 'two', 'three', 'four', 'five'] }
const wait = { action: 'wait_add', text: 'Bạn: duyệt push line-harness' }

function board($: Engine, on: On) {
  const writes: string[] = []
  const values: Record<string, unknown> = {}
  let footer = ''
  on('ui.status', () => ({ value: undefined }))
  // Stands for the engine: draws the status line's text as one Text (the real one draws SGR as color).
  on('ui.render', { component: 'StatusLine' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    footer = e.props.text ?? ''
    return <Text>{footer.replace(/\x1b\[[0-9;]*m/g, '')}</Text>
  })
  // The status line as drawn, board line included.
  const status = async (text: string | null = null, maxRows = 5) => {
    const ui = await $.ui.mount({
      plugin: 'progress-board', component: 'StatusLine', surface: 'terminal',
      viewport: { columns: 120, rows: 30 },
      props: { text, isManaged: false, isWorking: false, maxRows, columns: 120 },
    })
    const drawn = (await ui.find({ type: 'Text' }))?.text
    await ui.unmount()
    return drawn || undefined
  }
  on('state.set', (_, e, next) => {
    if (e.plugin === 'progress-board') {
      writes.push(e.key)
      values[e.key] = e.value
    }
    return next(e)
  })
  let seq = 0
  const call = (args: Record<string, unknown>) =>
    // Refused inputs are the point of some tests, so the args stay untyped.
    $.tool.run({ tool, tool_use_id: 'call-' + ++seq, ...args } as never)
  const step = (id: string, status: string, note?: string) =>
    call({ action: 'update', list: 'task', id, status, ...(note === undefined ? {} : { note }) })
  return { call, step, status, writes, values, footer: () => footer }
}

test('board line goes under the status line, or joins its last row when no row is free', async ($, on) => {
  const { call, status } = board($, on)
  expect(await status('a\nb')).toBe('a\nb')
  await call(task)
  expect(await status('a\nb\n')).toBe('a\nb\n☑ task 0/4')
  expect(await status('a\nb', 2)).toBe('a\nb · ☑ task 0/4')
  const tall = '1\n2\n3\n4\n5\n6\n7\n'
  expect(await status(tall)).toBe(tall)
})

function pane($: Engine, bodyColumns: number, bodyRows = 20) {
  return $.ui.mount({
    plugin: 'progress-board', component: 'Pane', requestId: 'progress-board', surface: 'terminal',
    viewport: { columns: bodyColumns + 80, rows: bodyRows + 4 },
    props: {
      title: 'Progress', isFocused: false, bodyColumns, placement: 'dock',
      scroll: { offset: 0, bodyRows }, view: {},
    },
  })
}

// The rows as drawn, in order: each card header (a Button) and each line (an outer Text).
type Drawn = string | { type: string; props?: { label?: string }; children?: Drawn[] }
function textOf(node: Drawn): string {
  if (typeof node === 'string') return node
  return node.children?.length ? node.children.map(textOf).join('') : node.props?.label ?? ''
}
function flat(node: Drawn, out: string[] = []) {
  if (typeof node === 'string') return out
  if (node.type === 'Button' || node.type === 'Text') out.push(textOf(node))
  else for (const child of node.children ?? []) flat(child, out)
  return out
}
async function lines(ui: { drawn: () => Promise<unknown> }) {
  return flat(await ui.drawn() as Drawn)
}
const bar = (fill: number, percent: number) => '█'.repeat(fill) + '░'.repeat(30 - fill) + ' ' + percent + '%'

const prompt = { text: '  Fix the login\nbug please  ', wait: false, origin: { kind: 'composer' } } as const
const turn = { turnId: 'main', text: prompt.text }
const answer = { turnId: turn.turnId, answer: 'OK', durationMs: 30, reason: 'answer', isAborted: false } as const
const shaped = (value: unknown) => ({ shape: 'pb-1', value })

function events(on: On) {
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
}

test('prompt.submit, turn.start and turn.complete leave the board empty', async ($, on) => {
  const { writes, status } = board($, on)
  host(on, {})
  const data = storage(on)
  events(on)
  on('ui.panes', () => ({ value: [] }))
  const panel = await pane($, 40)
  const strip = await band($)
  const empty = async (expected: string[]) => {
    expect(writes).toEqual(expected)
    expect(data.size).toBe(0)
    expect(await lines(panel)).toEqual(['No checklist yet.', 'Tasks with 3+ steps show up here.'])
    expect(await lines(strip)).toEqual(['Show board'])
    expect(await status()).toBeUndefined()
  }
  expect(await $.prompt.submit(prompt)).toEqual({ text: prompt.text })
  await empty([])
  expect(await $.turn.start(turn)).toEqual({ turnId: turn.turnId })
  await empty(['activity'])
  expect(await $.turn.complete(answer)).toEqual({ text: answer.answer })
  await empty(['activity', 'activity'])
  await strip.unmount()
  await panel.unmount()
})

test('prompt and turn events preserve finished checklists, waits and usage', async ($, on) => {
  const { call, writes, step, status, values } = board($, on)
  mock.clock(on)
  events(on)
  on('tool.call', () => ({ result: 'ok' }))
  await call(plan)
  await call({ ...task, items: ['verify'] })
  await step('t1', 'done')
  await call(wait)
  await $.tool.call(readFile)
  const before = writes.length
  await $.prompt.submit(prompt)
  await $.turn.complete(answer)
  expect(writes.slice(before)).toEqual(['activity'])
  expect(values.usage).toEqual(shaped({ tools: { Read: 1 }, skills: {} }))
  expect(await status()).toBe('☑ task 1/1 · ⏳ 1 việc chờ bạn')
})

function band($: Engine, hasSurvey = false) {
  return $.ui.mount({
    plugin: 'progress-board', component: 'AbovePrompt', surface: 'terminal',
    viewport: { columns: 120, rows: 24 },
    props: { hasSurvey, isCollapsed: false, isWorking: false, maxRows: 5, columns: 115,
      scroll: { offset: 0, bodyRows: 5 } } as never,
  })
}

test('task ids, trimmed steps, first active step, blocked excluded, replacement restarts ids', async ($, on) => {
  const { call, step, status, values } = board($, on)
  expect((await call(task)).result).toBe('task "Fix login": 0/4 done')
  expect(values.task).toEqual({ shape: 'pb-1', value: {
    title: 'Fix login',
    items: ['read code', 'write test', 'fix', 'verify'].map((text, i) =>
      ({ id: 't' + (i + 1), status: 'pending', text })),
  } })
  await step('t1', 'in_progress')
  await step('t3', 'in_progress')
  expect(await status()).toBe('☑ task 0/4 · read code')
  await step('t3', 'blocked', 'login')
  expect((await step('t1', 'done')).result).toBe('task "Fix login": 1/4 done')
  expect(await status()).toBe('☑ task 1/4')
  await call({ ...task, title: 'Next', items: ['check'] })
  expect((await step('t1', 'done')).result).toBe('task "Next": 1/1 done')
  expect((await step('t2', 'done')).deny).toBeTruthy()
})

test('task takes precedence, clear one keeps the other and waits, clear all keeps the id sequence', async ($, on) => {
  const { call, status, values } = board($, on)
  await call(plan)
  for (const id of ['p1', 'p5']) await call({ action: 'update', list: 'plan', id, status: 'done' })
  expect(await status()).toBe('☑ plan 2/5')
  await call(task)
  expect((await call(wait)).result).toContain('w1')
  expect(await status()).toBe('☑ task 0/4 · ⏳ 1 việc chờ bạn')
  await call({ action: 'clear', list: 'task' })
  expect(values.task).toEqual({ shape: 'pb-1', value: null })
  expect(await status()).toBe('☑ plan 2/5 · ⏳ 1 việc chờ bạn')
  await call({ action: 'clear', list: 'plan' })
  expect(await status()).toBe('⏳ 1 việc chờ bạn')
  await call({ action: 'wait_done', id: 'w1' })
  expect(await status()).toBeUndefined()
  expect((await call(wait)).result).toContain('w2')
  await call(task)
  await call(plan)
  await call({ action: 'clear' })
  expect(await status()).toBeUndefined()
  const ui = await pane($, 40)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('No checklist yet.')
  await ui.unmount()
  expect((await call(wait)).result).toContain('w3')
})

test('concurrent waits both land with distinct ids and a current count', async ($, on) => {
  const { call, status, values } = board($, on)
  await Promise.all([call(wait), call({ ...wait, text: 'login' })])
  expect(values.waiting).toEqual({ shape: 'pb-1', value: [
    { id: 'w1', text: wait.text }, { id: 'w2', text: 'login' },
  ] })
  expect(await status()).toBe('⏳ 2 việc chờ bạn')
})

const long = 'x'.repeat(201)
const change = { action: 'update', list: 'task', id: 't1', status: 'done' }
const roadmap = { ...plan, items: ['Merge bundle', 'F4a4 Chat AI', 'F3b.5'] }
const nowTask = { ...task, title: 'Customer data', items: ['a', 'b'] }
const planStep = { action: 'update', list: 'plan', id: 'p1', status: 'in_progress' }
const started = 'task "Customer data": 0/2 done'
const completed = 'task "Customer data": 2/2 done'
const startAdvice = '. If earlier steps are finished, mark them done; mark the step this task belongs to in_progress (update list=plan).'

for (const [name, statuses, state] of [
  ['active step', ['in_progress'], 'step p1 "Merge bundle" is in progress, 0/3 done'],
  ['no active step', ['done'], 'no step is in progress, 1/3 done'],
  ['first active step wins and blocked is unfinished', ['blocked', 'in_progress', 'in_progress'], 'step p2 "F4a4 Chat AI" is in progress, 0/3 done'],
] as const) {
  test('1 set_task reminder: ' + name, async ($, on) => {
    const { call } = board($, on)
    await call(roadmap)
    for (const [index, status] of statuses.entries())
      await call({ ...planStep, id: 'p' + (index + 1), status })
    expect((await call(nowTask)).result).toBe(started + '\nROADMAP CHECK: ' + state + startAdvice)
  })
}

test('2 task-complete reminder', async ($, on) => {
  const { call, step } = board($, on)
  await call(roadmap)
  await call(planStep)
  await call(nowTask)
  await step('t1', 'done')
  await step('t2', 'in_progress')
  expect((await step('t2', 'done')).result).toBe(completed +
    '\nROADMAP CHECK: task "Customer data" is complete. Mark its roadmap step done and the next step in_progress (update list=plan).')
})

test('3a set_task without plan', async ($, on) => {
  const { call } = board($, on)
  expect((await call(nowTask)).result).toBe(started)
})

test('3b set_task with complete plan', async ($, on) => {
  const { call } = board($, on)
  await call({ ...plan, items: ['one'] })
  await call({ ...planStep, status: 'done' })
  expect((await call(nowTask)).result).toBe(started)
})

test('3c set_plan', async ($, on) => {
  const { call } = board($, on)
  expect((await call(roadmap)).result).toBe('plan "Release": 0/3 done')
})

test('3d plan updates', async ($, on) => {
  const { call } = board($, on)
  await call(roadmap)
  for (const status of ['pending', 'in_progress', 'blocked', 'done'])
    expect((await call({ ...planStep, status })).result).toBe('plan "Release": ' + (status === 'done' ? 1 : 0) + '/3 done')
})

test('3e another task item remains unfinished', async ($, on) => {
  const { call, step } = board($, on)
  await call(roadmap)
  await call(nowTask)
  expect((await step('t1', 'done')).result).toBe('task "Customer data": 1/2 done')
})

test('3f already complete task', async ($, on) => {
  const { call, step } = board($, on)
  await call(roadmap)
  await call(nowTask)
  await step('t1', 'done')
  await step('t2', 'done')
  expect((await step('t2', 'done')).result).toBe(completed)
})

test('3g in_progress or blocked task item', async ($, on) => {
  const { call, step } = board($, on)
  await call(roadmap)
  await call(nowTask)
  for (const status of ['in_progress', 'blocked'])
    expect((await step('t1', status)).result).toBe(started)
})

for (const hasPlan of [false, true]) {
  test('3h task finishes with ' + (hasPlan ? 'complete plan' : 'no plan'), async ($, on) => {
    const { call, step } = board($, on)
    if (hasPlan) {
      await call({ ...plan, items: ['one'] })
      await call({ ...planStep, status: 'done' })
    }
    await call(nowTask)
    await step('t1', 'done')
    expect((await step('t2', 'done')).result).toBe(completed)
  })
}

test('3i denied calls', async ($, on) => {
  const { call, step } = board($, on)
  await call(roadmap)
  await call(nowTask)
  expect((await step('t3', 'done')).deny).toBe('Unknown item id')
  expect((await call({ action: 'set_task' })).deny).toBe('Provide title and items')
})

const refused: [string, Record<string, unknown>][] = [
  ['unknown step', { ...change, id: 't5' }],
  ['unknown wait', { action: 'wait_done', id: 'w2' }],
  ['null plan', { ...change, list: 'plan', id: 'p1' }],
  ['missing action', {}],
  ['unknown action', { action: 'reset' }],
  ['missing title', { action: 'set_task', items: ['x'] }],
  ['missing items', { action: 'set_plan', title: 'new' }],
  ['missing wait text', { action: 'wait_add' }],
  ['missing wait id', { action: 'wait_done' }],
  ['missing list', { action: 'update', id: 't1', status: 'done' }],
  ['missing step id', { action: 'update', list: 'task', status: 'done' }],
  ['missing status', { action: 'update', list: 'task', id: 't1' }],
  ['invalid status', { ...change, status: 'finished' }],
  ['invalid clear target', { action: 'clear', list: 'both' }],
  ['zero items', { ...task, items: [] }],
  ['31 items', { ...task, items: Array(31).fill('x') }],
  ['blank step', { ...task, items: ['  '] }],
  ['long step', { ...task, items: [long] }],
  ['long note', { ...change, note: long }],
  ['long wait', { ...wait, text: long }],
]
for (const [name, args] of refused) {
  test('refuses ' + name + ' without writing state or status', async ($, on) => {
    const { call, writes, status } = board($, on)
    await call(task)
    await call(wait)
    const before = [...writes]
    expect((await call(args)).deny).toBeTruthy()
    expect(writes).toEqual(before)
    expect(await status()).toBe('☑ task 0/4 · ⏳ 1 việc chờ bạn')
  })
}

for (const width of [40, 100]) {
  test('terminal at ' + width + ' columns keeps full rows through updates', async ($, on) => {
    const { call, step } = board($, on)
    const ui = await pane($, width)
    expect((await ui.find({ type: 'Text' }))?.text).toBe('No checklist yet.')
    await call(task)
    await step('t1', 'in_progress')
    await step('t1', 'done')
    await step('t2', 'blocked', 'needs access')
    expect(await lines(ui)).toEqual([
      '▾ NOW  1/4', 'Fix login', '', bar(8, 25), '', '☑ read code', '☒ write test — needs access', '☐ fix', '☐ verify',
    ])
    const texts = await ui.findAll({ type: 'Text' })
    expect(texts.some(t => t.text === '☑' && t.props.color === '#6FD3A8')).toBe(true)
    expect(texts.some(t => t.text === ' read code' && t.props.color === '#B4AFC4')).toBe(true)
    expect(texts.some(t => t.text === '☒ write test' && t.props.color === '#FF9A6B')).toBe(true)
    expect(texts.some(t => t.text === ' — needs access' && t.props.color === '#B4AFC4')).toBe(true)
    expect(texts.some(t => t.text === '█'.repeat(8) && t.props.color === '#6FD3A8')).toBe(true)
    expect(texts.some(t => t.text === '░'.repeat(22) && t.props.color === '#3A3550')).toBe(true)
    const boxes = await ui.findAll({ type: 'Box' })
    expect(boxes.some(b => b.props.borderStyle === 'round' && b.props.borderColor === '#D08BE0')).toBe(true)
    await call({ ...wait, text: 'a'.repeat(120) })
    const rows = await lines(ui)
    // Inside the border and padding; continuation lines hang two cells in.
    expect(rows.every(line => line.length <= width - 4)).toBe(true)
    const waits = rows.slice(rows.indexOf('▾ CHỜ BẠN  1') + 1)
    expect(waits.slice(1).every(line => line.startsWith('  '))).toBe(true)
    expect(waits.map(line => line.replace(/^ {2}/, '')).join('')).toBe('◆ ' + 'a'.repeat(120))
    await ui.unmount()
  })
}

test('a short pane folds finished steps into one line, a tall one lists them', async ($, on) => {
  const { call, step } = board($, on)
  await call(task)
  await step('t1', 'done')
  await step('t2', 'done')
  await step('t4', 'in_progress')
  const short = await pane($, 40, 8)
  expect(await lines(short)).toEqual([
    '▾ NOW  2/4', 'Fix login', bar(15, 50), '☑ 2 done', '☐ fix', '▣ verify',
  ])
  await short.unmount()
  const tall = await pane($, 40, 9)
  expect(await lines(tall)).toEqual([
    '▾ NOW  2/4', 'Fix login', bar(15, 50), '☑ read code', '☑ write test', '☐ fix', '▣ verify',
  ])
  await tall.unmount()
})

test('a click on a card header folds that card and a second click opens it', async ($, on) => {
  const { call } = board($, on)
  await call(task)
  await call(wait)
  const ui = await pane($, 40)
  await ui.press({ key: 'task' })
  expect(await lines(ui)).toEqual(['▸ NOW  0/4', '▾ CHỜ BẠN  1', '◆ ' + wait.text])
  await ui.press({ key: 'task' })
  expect((await lines(ui))[0]).toBe('▾ NOW  0/4')
  expect(await lines(ui)).toContain('☐ verify')
  await ui.unmount()
})

test('band shows a button on an empty board', async ($, on) => {
  on('ui.panes', () => ({ value: [] }))
  const ui = await band($)
  expect(await lines(ui)).toEqual(['Show board'])
  await ui.unmount()
})

test('band yields to a survey even with a checklist', async ($, on) => {
  const { call } = board($, on)
  await call(task)
  const ui = await band($, true)
  expect(await lines(ui)).toEqual([])
  await ui.unmount()
})

test('band labels only the active step of the current checklist', async ($, on) => {
  const { call, step } = board($, on)
  events(on)
  on('ui.panes', () => ({ value: [] }))
  const ui = await band($)
  await $.prompt.submit(prompt)
  expect(await lines(ui)).toEqual(['Show board'])
  await call(plan)
  await call({ action: 'update', list: 'plan', id: 'p1', status: 'in_progress' })
  expect(await lines(ui)).toEqual(['▣ 0/5', '░░░░░░░░░░', 'one', 'Show board'])
  expect((await ui.find({ type: 'Text', text: /one/ }))?.props.wrap).toBe('truncate-end')
  await call(task)
  expect(await lines(ui)).toEqual(['▣ 0/4', '░░░░░░░░░░', 'Show board'])
  await step('t1', 'in_progress')
  expect(await lines(ui)).toEqual(['▣ 0/4', '░░░░░░░░░░', 'read code', 'Show board'])
  await step('t1', 'done')
  await $.turn.complete(answer)
  expect(await lines(ui)).toEqual(['▣ 1/4', '███░░░░░░░', 'Show board'])
  await ui.unmount()
})

test('footer follows the plan, task and active task step', async ($, on) => {
  const { call, step, status } = board($, on)
  await call(plan)
  expect(await status()).toBe('☑ plan 0/5')
  await call(task)
  expect(await status()).toBe('☑ task 0/4')
  await step('t1', 'in_progress')
  expect(await status()).toBe('☑ task 0/4 · read code')
})

test('band: one line with a button that opens or hides the pane', async ($, on) => {
  const { call, step } = board($, on)
  let shown = false
  const opened: string[] = []
  const closed: string[] = []
  on('ui.panes', () => ({ value: shown ? [{ id: 'progress-board', title: 'Progress', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    closed.push(e.id)
    return { value: undefined }
  })
  const ui = await band($)
  expect(await lines(ui)).toEqual(['Show board'])
  await call(task)
  await step('t1', 'done')
  await step('t2', 'in_progress')
  await call(wait)
  await ui.redraw()
  expect(await lines(ui)).toEqual(['▣ 1/4', '███░░░░░░░', 'write test', '⏳ 1 việc chờ bạn', 'Show board'])
  await ui.press({ key: 'toggle' })
  expect(opened).toEqual(['progress-board'])
  shown = true
  await ui.redraw()
  expect((await lines(ui)).at(-1)).toBe('Hide board')
  await ui.press({ key: 'toggle' })
  expect(closed).toEqual(['progress-board'])
  await ui.unmount()
})

test('an earlier shape is declined', async ($, on) => {
  on('state.get', { plugin: 'progress-board', key: 'task' }, () => ({
    value: { value: { shape: 'pb-0', value: { title: 'old', items: [] } }, version: 1 },
  }))
  const ui = await pane($, 40)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('No checklist yet.')
  await ui.unmount()
})

test('portfolio colors on active steps, waits, plan, band and truecolor footer', async ($, on) => {
  const { call, step, status, footer } = board($, on)
  on('ui.panes', () => ({ value: [] }))
  await call(plan)
  await status()
  expect(footer()).toBe('\x1b[38;2;208;139;224m☑ plan 0/5\x1b[0m')
  await call(task)
  await step('t1', 'in_progress')
  await call(wait)
  const ui = await pane($, 40, 40)
  const boxes = await ui.findAll({ type: 'Box' })
  expect(boxes.filter(b => b.props.borderStyle === 'round').map(b => b.props.borderColor))
    .toEqual(['#8FA8FF', '#D08BE0', '#FF9A6B'])
  const texts = await ui.findAll({ type: 'Text' })
  expect(texts.some(t => t.text === '▣ read code' && t.props.color === '#D08BE0' && t.props.bold)).toBe(true)
  await ui.unmount()
  const strip = await band($)
  const labels = await strip.findAll({ type: 'Text' })
  expect(labels.some(t => t.text === '▣ 0/4' && t.props.color === '#D08BE0')).toBe(true)
  expect(labels.some(t => t.text === '⏳ 1 việc chờ bạn' && t.props.color === '#FF9A6B')).toBe(true)
  await strip.unmount()
  await status()
  expect(footer()).toBe(['\x1b[38;2;208;139;224m☑ task 0/4', '\x1b[38;2;208;139;224mread code',
    '\x1b[38;2;255;154;107m⏳ 1 việc chờ bạn'].join('\x1b[0m\x1b[38;2;180;175;196m · \x1b[0m') + '\x1b[0m')
})

test('word boundaries survive hanging indents, combining marks and wide characters', () => {
  expect(wrapIndent('☑ Tìm vì sao board không cập nhật — Board chỉ đổi khi gọi tool', 30)).toEqual([
    '☑ Tìm vì sao board không cập', '  nhật — Board chỉ đổi khi gọi', '  tool',
  ])
  expect(wrapIndent('x'.repeat(34), 30)).toEqual(['x'.repeat(30), '  xxxx'])
  expect(wrapIndent('abcde xxxxxxxx', 6)).toEqual(['abcde', '  xxxx', '  xxxx'])
  expect(wrapIndent('a\u0301b 字 xy', 5)).toEqual(['a\u0301b 字', '  xy'])
})

test('a note stays muted when the dash moves to the next row', async ($, on) => {
  const { call, step } = board($, on)
  await call({ ...task, items: ['Tìm vì sao board không cập nhật'] })
  await step('t1', 'blocked', 'Board chỉ đổi khi gọi tool')
  const ui = await pane($, 37)
  expect((await lines(ui)).slice(-2)).toEqual(['☒ Tìm vì sao board không cập nhật', '  — Board chỉ đổi khi gọi tool'])
  const texts = await ui.findAll({ type: 'Text' })
  expect(texts.some(t => t.text === '  — Board chỉ đổi khi gọi tool' && t.props.color === '#B4AFC4')).toBe(true)
  await ui.unmount()
})

const bash = { tool: 'Bash', command: 'x' } as const
const readFile = { tool: 'Read', file_path: '/a' } as const
const skill = { tool: 'Skill', skill: 'cx-verify' } as const

const nudge = '[PROGRESS] This turn has made 3+ tool calls and the board has no task for it. Call mcp__progress-board__progress set_task now with the remaining steps, in the same message as your next tool call, then update each step as it starts and ends.'
const fresh = { calls: 0, progressCalls: 0, nudged: false, recent: [], active: true }
const autoTitle = 'No task set - recent activity'

async function startTurn($: Engine, on: On) {
  const state = board($, on)
  host(on, {})
  events(on)
  on('tool.call', () => ({ result: 'ok' }))
  await $.turn.start(turn)
  return state
}

test('turn tracking resets main activity, preserves completed calls and ignores agent turns', async ($, on) => {
  const { values, writes } = await startTurn($, on)
  expect(values.activity).toEqual(shaped(fresh))
  await $.tool.call(readFile)
  const before = writes.length
  expect(await $.turn.start({ ...turn, agentId: 'child' })).toEqual({ turnId: turn.turnId })
  expect(await $.turn.complete({ ...answer, agentId: 'child' })).toEqual({ text: answer.answer })
  expect(writes.slice(before)).toEqual([])
  expect(await $.turn.complete(answer)).toEqual({ text: answer.answer })
  expect(values.activity).toEqual(shaped({ ...fresh, calls: 1, recent: ['Read a'], active: false }))
  expect(await $.turn.start(turn)).toEqual({ turnId: turn.turnId })
  expect(values.activity).toEqual(shaped(fresh))
})

test('counting separates progress, ignores agent calls and keeps five main labels in entry order', async ($, on) => {
  const { values, writes } = await startTurn($, on)
  await $.tool.call({ ...bash, agentId: 'child' })
  await $.tool.call({ tool, ...plan, agentId: 'child' })
  expect(values.activity).toEqual(shaped(fresh))
  expect(values.usage).toEqual(shaped({ tools: { Bash: 1 }, skills: {} }))
  await $.tool.call({ tool, ...task })
  for (const description of ['a', 'b', 'c', 'd', 'e', 'f'])
    await $.tool.call({ ...bash, description })
  expect(values.activity).toEqual(shaped({
    ...fresh, calls: 6, progressCalls: 1, recent: ['b', 'c', 'd', 'e', 'f'],
  }))
  expect(writes.filter(key => key === 'activity')).toHaveLength(8)
})

test('activity labels use descriptions, basenames, patterns, skills, searches and MCP names', async ($, on) => {
  const { values } = await startTurn($, on)
  const cases: [Record<string, unknown>, string][] = [
    [{ ...bash, description: 'Check\r\n\tfiles' }, 'Check files'],
    [{ tool: 'PowerShell', description: 'Run sync selftest' }, 'Run sync selftest'],
    [{ tool: 'Edit', file_path: 'C:\\a\\b\\register.tsx' }, 'Edit register.tsx'],
    [{ tool: 'Write', file_path: '/a/b/out.txt' }, 'Write out.txt'],
    [readFile, 'Read a'],
    [{ tool: 'NotebookEdit', notebook_path: '/a/n.ipynb' }, 'NotebookEdit n.ipynb'],
    [{ tool: 'Grep', pattern: 'abc' }, 'Grep abc'],
    [{ tool: 'Glob', pattern: '**/*.ts' }, 'Glob **/*.ts'],
    [{ tool: 'Agent', description: 'review' }, 'Agent review'],
    [skill, 'Skill cx-verify'],
    [{ tool: 'WebSearch', query: 'new docs' }, 'Search new docs'],
    [{ tool: 'mcp__plane__workitem' }, 'plane workitem'],
    [{ tool: 'mcp__claude_ai_Figma__get_screenshot' }, 'Figma get_screenshot'],
    [{ tool: 'Grep', pattern: 'x'.repeat(74) + '🔎end' }, 'Grep ' + 'x'.repeat(74) + '🔎'],
  ]
  for (const [input, label] of cases) {
    await $.tool.call(input as never)
    expect((values.activity as { value: { recent: string[] } }).value.recent.at(-1)).toBe(label)
  }
})

test('activity labels fall back to tool names for empty, missing, invalid and unknown inputs', async ($, on) => {
  const { values } = await startTurn($, on)
  for (const input of [{ ...bash, description: '' }, { tool: 'PowerShell', description: 3 },
    { tool: 'Read' }, { tool: 'NotebookEdit', file_path: '/a/n.ipynb' },
    { tool: 'Glob', pattern: false }, { tool: 'WebSearch' },
    { tool: 'Agent', description: null }, { tool: 'Skill' }, { tool: 'Other', text: 'ignored' }]) {
    await $.tool.call(input as never)
    expect((values.activity as { value: { recent: string[] } }).value.recent.at(-1)).toBe(input.tool)
  }
})

test('AUTO appears at three calls, highlights the newest and dims every last-turn line', async ($, on) => {
  const { status } = await startTurn($, on)
  const ui = await pane($, 40)
  await $.tool.call(readFile)
  await $.tool.call(bash)
  expect(await lines(ui)).toEqual(['No checklist yet.', 'Tasks with 3+ steps show up here.'])
  await $.tool.call(skill)
  expect(await lines(ui)).toEqual(['▾ AUTO  3 calls', autoTitle, '› Read a', '› Bash', '▣ Skill cx-verify'])
  expect(await status()).toBeUndefined()
  await $.turn.complete(answer)
  const body = [autoTitle, '› Read a', '› Bash', '› Skill cx-verify']
  expect(await lines(ui)).toEqual(['▾ AUTO  last turn', ...body])
  const texts = await ui.findAll({ type: 'Text' })
  for (const row of body) expect(texts.some(t => t.text === row && t.props.dimColor)).toBe(true)
  await ui.unmount()
})

test('progress removes AUTO immediately and suppresses it and the nudge for later calls', async ($, on) => {
  await startTurn($, on)
  const ui = await pane($, 40, 40)
  for (let i = 0; i < 3; i++) await $.tool.call(bash)
  expect(await lines(ui)).toContain('▾ AUTO  3 calls')
  await $.tool.call({ tool, ...task })
  expect((await lines(ui)).join('')).not.toContain('AUTO')
  await $.turn.start(turn)
  await $.tool.call({ tool, ...task })
  for (let i = 0; i < 5; i++) expect(await $.tool.call(bash)).toEqual({ result: 'ok' })
  expect((await lines(ui)).slice(-2)).toEqual(['▾ TOOLS  5 calls', 'Bash 5'])
  expect((await lines(ui)).join('')).not.toContain('AUTO')
  await ui.unmount()
})

test('AUTO follows NOW before CHỜ BẠN and folds to its first line in a short pane', async ($, on) => {
  const { call } = await startTurn($, on)
  await call(task)
  await call(wait)
  await $.turn.start(turn)
  for (let i = 0; i < 3; i++) await $.tool.call(bash)
  const ui = await pane($, 40, 40)
  const rows = await lines(ui)
  expect(rows[0]).toBe('▾ NOW  0/4')
  expect(rows.indexOf('▾ AUTO  3 calls')).toBeGreaterThan(rows.indexOf('▾ NOW  0/4'))
  expect(rows.slice(-7)).toEqual(['▾ AUTO  3 calls', autoTitle, '› Bash', '› Bash', '▣ Bash', '▾ CHỜ BẠN  1', '◆ ' + wait.text])
  await ui.unmount()
  const compact = await pane($, 40, 24)
  expect((await lines(compact)).slice(-7)).toEqual(rows.slice(-7))
  await compact.unmount()
  const short = await pane($, 40, 8)
  expect((await lines(short)).slice(-4)).toEqual(['▾ AUTO  3 calls', autoTitle, '▾ CHỜ BẠN  1', '◆ ' + wait.text])
  await short.unmount()
})

test('AUTO wraps long activity without clipping at 30 columns', async ($, on) => {
  await startTurn($, on)
  await $.tool.call(bash)
  await $.tool.call(readFile)
  await $.tool.call({ ...bash, description: 'x'.repeat(80) })
  const ui = await pane($, 30)
  const rows = await lines(ui)
  expect(rows.every(row => row.length <= 26)).toBe(true)
  expect(rows.slice(-4)).toEqual(['▣ ' + 'x'.repeat(24), '  ' + 'x'.repeat(24), '  ' + 'x'.repeat(24), '  ' + 'x'.repeat(8)])
  await ui.unmount()
})

test('band shows the newest muted AUTO label only without either checklist', async ($, on) => {
  on('ui.panes', () => ({ value: [] }))
  const { call } = await startTurn($, on)
  const ui = await band($)
  await $.tool.call(bash)
  await $.tool.call(readFile)
  expect(await lines(ui)).toEqual(['Show board'])
  await $.tool.call(skill)
  expect(await lines(ui)).toEqual(['◌ Skill cx-verify', 'Show board'])
  expect((await ui.find({ type: 'Text', text: /◌/ }))?.props).toMatchObject({ color: '#B4AFC4', wrap: 'truncate-end' })
  await call(plan)
  expect(await lines(ui)).toEqual(['▣ 0/5', '░░░░░░░░░░', 'Show board'])
  await call({ action: 'clear' })
  await call(task)
  expect(await lines(ui)).toEqual(['▣ 0/4', '░░░░░░░░░░', 'Show board'])
  await call({ action: 'clear' })
  await $.tool.call({ tool, action: 'clear' })
  expect(await lines(ui)).toEqual(['Show board'])
  await ui.unmount()
})

test('nudge appends to context once per main turn and preserves result metadata', async ($, on) => {
  const { values } = board($, on)
  mock.clock(on)
  events(on)
  const original = { result: 'ok', text: 'output', ref: 7, context: ['existing'] }
  on('tool.call', () => original)
  for (const turnId of ['first', 'second']) {
    await $.turn.start({ ...turn, turnId })
    expect(await $.tool.call(bash)).toEqual(original)
    expect(await $.tool.call(readFile)).toEqual(original)
    expect(await $.tool.call({ ...bash, agentId: 'child' })).toEqual(original)
    expect(await $.tool.call(skill)).toEqual({ ...original, context: ['existing', nudge] })
    expect(await $.tool.call(bash)).toEqual(original)
    expect(values.activity).toMatchObject({ value: { nudged: true, calls: 4 } })
    await $.turn.complete({ ...answer, turnId })
  }
})

test('a deny counts without consuming the nudge and an agent cannot claim it', async ($, on) => {
  const { values } = board($, on)
  mock.clock(on)
  events(on)
  on('tool.call', (_, e) => e.tool === 'Bash' ? { deny: 'blocked' } : { result: 'ok' })
  await $.turn.start(turn)
  await $.tool.call(readFile)
  await $.tool.call(readFile)
  expect(await $.tool.call(bash)).toEqual({ deny: 'blocked' })
  expect(await $.tool.call({ ...readFile, agentId: 'child' })).toEqual({ result: 'ok' })
  expect(values.activity).toMatchObject({ value: { calls: 3, nudged: false } })
  expect(await $.tool.call(readFile)).toEqual({ result: 'ok', context: [nudge] })
})

test('overlapping calls crossing three count at entry and claim exactly one nudge', async ($, on) => {
  const { values } = board($, on)
  mock.clock(on)
  events(on)
  const both = signal(), release = signal()
  let entered = 0
  on('tool.call', async () => {
    if (++entered === 4) both.send()
    if (entered >= 3) await release.ready
    return { result: 'ok' }
  })
  await $.turn.start(turn)
  await $.tool.call(readFile)
  await $.tool.call(readFile)
  const pending = Promise.all([$.tool.call(bash), $.tool.call(skill)])
  await both.ready
  const atEntry = values.activity
  release.send()
  const results = await pending
  expect(atEntry).toMatchObject({ value: { calls: 4, nudged: false } })
  expect(results.filter(r => r.context)).toEqual([{ result: 'ok', context: [nudge] }])
  expect(results.filter(r => !r.context)).toEqual([{ result: 'ok' }])
})

test('a slow nudge claim cannot start a running label after the tool finishes', async ($, on) => {
  const clock = mock.clock(on)
  const writes: string[] = []
  events(on)
  const claiming = signal(), finish = signal()
  on('tool.call', () => ({ result: 'ok' }))
  on('state.set', async (_, e, next) => {
    if (e.plugin === 'progress-board') writes.push(e.key)
    if (e.plugin === 'progress-board' && e.key === 'activity' && e.value?.value.nudged) {
      claiming.send()
      await finish.ready
    }
    return next(e)
  })
  await $.turn.start(turn)
  await $.tool.call(readFile)
  await $.tool.call(readFile)
  const pending = $.tool.call(bash)
  await Promise.race([claiming.ready, pending])
  await clock.advance(1500)
  finish.send()
  expect(await pending).toEqual({ result: 'ok', context: [nudge] })
  expect(writes).not.toContain('running')
})

test('progress during the third call prevents a pending nudge', async ($, on) => {
  const { values } = board($, on)
  mock.clock(on)
  events(on)
  const started = signal(), finish = signal()
  on('tool.call', async (_, e) => {
    if (e.tool === 'Bash') {
      started.send()
      await finish.ready
    }
    return { result: 'ok' }
  })
  await $.turn.start(turn)
  await $.tool.call(readFile)
  await $.tool.call(readFile)
  const pending = $.tool.call(bash)
  await started.ready
  await $.tool.call({ tool, ...task })
  finish.send()
  expect(await pending).toEqual({ result: 'ok' })
  expect(values.activity).toMatchObject({ value: { calls: 3, progressCalls: 1, nudged: false } })
})

test('activity is not persisted when AUTO is folded and reopened', async ($, on) => {
  const data = storage(on)
  await startTurn($, on)
  for (let i = 0; i < 3; i++) await $.tool.call(bash)
  expect(data.size).toBe(0)
  const ui = await pane($, 40)
  await ui.press({ key: 'auto' })
  expect(await lines(ui)).toEqual(['▸ AUTO  3 calls'])
  expect(data.get('board:mine')).toEqual({
    savedAt: now, plan: null, task: null, waiting: [], waitSequence: 0, folded: { auto: true },
  })
  await ui.press({ key: 'auto' })
  expect(await lines(ui)).toContain('▣ Bash')
  await ui.unmount()
})

test('usage follows the task, excludes progress and survives plan, update and wait actions', async ($, on) => {
  const { call, values } = board($, on)
  const seen: string[] = []
  on('tool.call', (_, e) => {
    seen.push(e.tool === 'Bash' ? e.command : e.tool)
    return { result: 'original' }
  })
  await $.tool.call(readFile)
  const ui = await pane($, 40, 40)
  expect((await lines(ui))[0]).toBe('No checklist yet.')
  await call(task)
  expect(await $.tool.call(bash)).toEqual({ result: 'original' })
  await $.tool.call(bash)
  await $.tool.call(readFile)
  await $.tool.call({ tool: 'mcp__context7__query-docs' })
  await $.tool.call(skill)
  const progress = await $.tool.call({ tool, ...change })
  expect(progress.result).toBe('task "Fix login": 1/4 done')
  expect(seen).toEqual(['Read', 'x', 'x', 'Read', 'mcp__context7__query-docs', 'Skill'])
  await call(plan)
  await call(wait)
  const usage = ['▾ TOOLS  5 calls', 'Bash 2 · Read 1 · context7 1', 'Skill: cx-verify 1']
  expect((await lines(ui)).slice(-6)).toEqual(['☐ verify', ...usage, '▾ CHỜ BẠN  1', '◆ ' + wait.text])
  expect((await ui.findAll({ type: 'Text' })).some(t => t.text.trim() === '2' && t.props.color === '#B4AFC4')).toBe(true)
  await call({ action: 'wait_done', id: 'w1' })
  await call({ action: 'clear', list: 'plan' })
  expect((await lines(ui)).slice(-3)).toEqual(usage)
  await ui.press({ key: 'tools' })
  expect((await lines(ui)).at(-1)).toBe('▸ TOOLS  5 calls')
  await ui.press({ key: 'tools' })
  await call(task)
  expect((await lines(ui)).at(-1)).toBe('☐ verify')
  expect(values.usage).toEqual({ shape: 'pb-1', value: { tools: {}, skills: {} } })
  await ui.unmount()
})

for (const clear of [{ action: 'clear', list: 'task' }, { action: 'clear' }]) {
  test('clear ' + (clear.list ?? 'all') + ' resets tools and skills', async ($, on) => {
    const { call, values } = board($, on)
    on('tool.call', () => ({ result: {} }))
    await call(task)
    await $.tool.call(skill)
    await $.tool.call(readFile)
    expect(values.usage).toEqual({ shape: 'pb-1', value: { tools: { Read: 1 }, skills: { 'cx-verify': 1 } } })
    await call(clear)
    expect(values.usage).toEqual({ shape: 'pb-1', value: { tools: {}, skills: {} } })
  })
}

test('usage sorts and wraps whole entries, cutting only oversized entries and squeezing last', async ($, on) => {
  board($, on)
  on('tool.call', () => ({ result: {} }))
  await $.tool.call({ tool, ...task })
  await $.tool.call({ tool: 'mcp__claude_ai_Figma__get_screenshot' })
  await $.tool.call(readFile)
  await $.tool.call(skill)
  await $.tool.call({ ...skill, skill: 'z' })
  await $.tool.call({ ...skill, skill: 'z' })
  await $.tool.call({ ...skill, skill: 'a' })
  // A made-up server, so the name is outside the typed tool list.
  await $.tool.call({ tool: 'mcp__abcdefghijklmnopqrstuvwxyz__run' } as never)
  // 20 cells inside. 9 task rows without spacers + 3 header/border rows + 5 usage rows.
  const ui = await pane($, 24, 17)
  expect((await lines(ui)).slice(-6)).toEqual([
    '▾ TOOLS  7 calls', 'Figma 1 · Read 1', 'abcdefghijklmnopqrst', 'uvwxyz 1', 'Skill: z 2 · a 1', 'cx-verify 1',
  ])
  await ui.unmount()
  const short = await pane($, 24, 16)
  expect((await lines(short)).slice(-3)).toEqual(['☐ verify', '▾ TOOLS  7 calls', 'Figma 1 · Read 1'])
  await short.unmount()
})

function signal() {
  let send!: () => void
  const ready = new Promise<void>(resolve => { send = resolve })
  return { ready, send }
}

test('parallel Bash calls count twice and the band follows the newest outstanding call', async ($, on) => {
  const { call, step } = board($, on)
  const clock = mock.clock(on)
  on('ui.panes', () => ({ value: [] }))
  const both = signal(), release = signal(), started = signal(), finish = signal()
  let calls = 0
  on('tool.call', async (_, e) => {
    if (e.tool === 'Skill') {
      started.send()
      await finish.ready
    } else {
      if (++calls === 2) both.send()
      await release.ready
    }
    return { result: 'ok' }
  })
  await call(task)
  await step('t1', 'in_progress')
  await call(wait)
  const ui = await band($)
  const pending = Promise.all([$.tool.call(bash), $.tool.call(bash)])
  await both.ready
  await clock.advance(1499)
  expect((await lines(ui)).join('')).not.toContain('⚙')
  await clock.advance(1)
  expect((await lines(ui)).slice(2, 5)).toEqual(['read code', '⚙ Bash', '⏳ 1 việc chờ bạn'])
  expect((await ui.find({ type: 'Text', text: /⚙ Bash/ }))?.props.color).toBe('#B4AFC4')
  const card = await pane($, 40)
  expect(await lines(card)).toContain('Bash 2')
  await card.unmount()
  const latest = $.tool.call(skill)
  await started.ready
  await clock.advance(1500)
  expect(await lines(ui)).toContain('⚙ Skill cx-verify')
  finish.send()
  await latest
  expect(await lines(ui)).toContain('⚙ Bash')
  release.send()
  await pending
  expect((await lines(ui)).join('')).not.toContain('⚙')
  await ui.unmount()
})

test('a call that finishes after a task reset leaves the new count and running label intact', async ($, on) => {
  const { call, values } = board($, on)
  const clock = mock.clock(on)
  const old = signal(), current = signal(), endOld = signal(), endCurrent = signal()
  on('ui.panes', () => ({ value: [] }))
  on('tool.call', async (_, e) => {
    if (e.tool === 'Bash') {
      old.send()
      await endOld.ready
    } else {
      current.send()
      await endCurrent.ready
    }
    return { result: {} }
  })
  const ui = await band($)
  const first = $.tool.call(bash)
  await old.ready
  await clock.advance(1500)
  expect(await lines(ui)).toEqual(['⚙ Bash', 'Show board'])
  await call(task)
  const second = $.tool.call(readFile)
  await current.ready
  await clock.advance(1500)
  endOld.send()
  await first
  expect(await lines(ui)).toContain('⚙ Read')
  endCurrent.send()
  await second
  expect(values.usage).toEqual({ shape: 'pb-1', value: { tools: { Read: 1 }, skills: {} } })
  expect(values.running).toEqual({ shape: 'pb-1', value: [] })
  await ui.unmount()
})

test('a fast Read overlapping a slow Bash never writes a running label', async ($, on) => {
  const { call, writes, values } = board($, on)
  const clock = mock.clock(on)
  const started = signal(), finish = signal()
  on('ui.panes', () => ({ value: [] }))
  on('tool.call', async (_, e) => {
    if (e.tool === 'Read') await clock.sleep(40)
    else {
      started.send()
      await finish.ready
    }
    return { result: 'ok' }
  })
  await call(task)
  const ui = await band($)
  const slow = $.tool.call(bash)
  await started.ready
  const fast = $.tool.call(readFile)
  await clock.settle()
  expect(values.usage).toEqual({ shape: 'pb-1', value: { tools: { Bash: 1, Read: 1 }, skills: {} } })
  expect(writes.filter(key => key === 'running')).toEqual([])
  await clock.advance(40)
  expect(await fast).toEqual({ result: 'ok' })
  expect(writes.filter(key => key === 'running')).toEqual([])
  await clock.advance(1459)
  expect((await lines(ui)).join('')).not.toContain('⚙')
  await clock.advance(1)
  expect(await lines(ui)).toContain('⚙ Bash')
  expect(writes.filter(key => key === 'running')).toEqual(['running'])
  finish.send()
  await slow
  expect(values.running).toEqual({ shape: 'pb-1', value: [] })
  expect(writes.filter(key => key === 'running')).toEqual(['running', 'running'])
  await ui.unmount()
})

test('finishing during the delayed label write still removes the entry', async ($, on) => {
  const clock = mock.clock(on)
  const started = signal(), finish = signal(), writing = signal(), saved = signal()
  const writes: unknown[] = []
  on('tool.call', async () => {
    started.send()
    await finish.ready
    return { result: 'ok' }
  })
  on('state.set', async (_, e, next) => {
    if (e.plugin === 'progress-board' && e.key === 'running') {
      writes.push(e.value)
      if (writes.length === 1) {
        writing.send()
        await saved.ready
      }
    }
    return next(e)
  })
  const pending = $.tool.call(bash)
  await started.ready
  await clock.advance(1500)
  await writing.ready
  finish.send()
  await clock.settle()
  expect(writes).toHaveLength(1)
  saved.send()
  expect(await pending).toEqual({ result: 'ok' })
  expect(writes).toHaveLength(2)
  expect(writes[1]).toEqual({ shape: 'pb-1', value: [] })
})

test('an error result passes through with its metadata and counts once', async ($, on) => {
  const { call, values, writes } = board($, on)
  const clock = mock.clock(on)
  const failed = { isError: true, result: 'failed', text: 'exit 1', ref: 7 } as const
  on('tool.call', () => failed)
  await call(task)
  expect(await $.tool.call(bash)).toEqual(failed)
  expect(values.usage).toEqual({ shape: 'pb-1', value: { tools: { Bash: 1 }, skills: {} } })
  await clock.advance(1500)
  expect(values.running ?? { shape: 'pb-1', value: [] }).toEqual({ shape: 'pb-1', value: [] })
  expect(writes.filter(key => key === 'running')).toEqual([])
})

test('denial passes through, counts and cancels the pending running label', async ($, on) => {
  const { call, values, writes } = board($, on)
  const clock = mock.clock(on)
  on('tool.call', () => ({ deny: 'blocked' }))
  await call(task)
  expect(await $.tool.call(bash)).toEqual({ deny: 'blocked' })
  await clock.advance(1500)
  expect(values.running ?? { shape: 'pb-1', value: [] }).toEqual({ shape: 'pb-1', value: [] })
  expect(writes.filter(key => key === 'running')).toEqual([])
  expect(values.usage).toEqual({ shape: 'pb-1', value: { tools: { Bash: 1 }, skills: {} } })
})

test('throwing engine cancels the pending running label and keeps the count', async ($, on) => {
  const { call, values, writes } = board($, on)
  const clock = mock.clock(on)
  on('tool.call', () => { throw new Error('engine failed') })
  await call(task)
  await $.tool.call(bash).catch(() => undefined)
  await clock.advance(1500)
  expect(values.running ?? { shape: 'pb-1', value: [] }).toEqual({ shape: 'pb-1', value: [] })
  expect(writes.filter(key => key === 'running')).toEqual([])
  expect(values.usage).toEqual({ shape: 'pb-1', value: { tools: { Bash: 1 }, skills: {} } })
})

test('a missing skill name uses the question mark bucket', async ($, on) => {
  const { call, values } = board($, on)
  on('tool.call', () => ({ result: {} }))
  await call(task)
  await $.tool.call({ tool: 'Skill' } as never)
  expect(values.usage).toEqual({ shape: 'pb-1', value: { tools: {}, skills: { '?': 1 } } })
})

test('earlier usage and running shapes are declined with a current task', async ($, on) => {
  on('ui.panes', () => ({ value: [] }))
  on('state.get', { plugin: 'progress-board', key: 'task' }, () => ({
    value: { value: { shape: 'pb-1', value: {
      title: 'Now', items: [{ id: 't1', text: 'verify', status: 'pending' }],
    } }, version: 1 },
  }))
  on('state.get', { plugin: 'progress-board', key: 'usage' }, () => ({
    value: { value: { shape: 'pb-0', value: { tools: { Bash: 9 }, skills: {} } }, version: 1 },
  }))
  on('state.get', { plugin: 'progress-board', key: 'running' }, () => ({
    value: { value: { shape: 'pb-0', value: [{ id: 'old', label: 'Bash' }] }, version: 1 },
  }))
  const ui = await pane($, 40)
  expect((await lines(ui)).at(-1)).toBe('☐ verify')
  await ui.unmount()
  const strip = await band($)
  expect(await lines(strip)).toEqual(['▣ 0/1', '░░░░░░░░░░', 'Show board'])
  await strip.unmount()
})

const now = new Date(2026, 11, 23, 9, 22).getTime()
const iso = (minutes: number) => new Date(now - minutes * 60000).toISOString()
const state = (minutes: number, result?: string) => JSON.stringify({ mode: 'review', time: iso(minutes), result, pid: 1 })

test('worker rows: running, passed, failed, and nothing for old, missing or broken files', () => {
  expect(workerRow('agy', state(3), now)).toEqual({ text: '▶ agy review 3m', finished: false })
  expect(workerRow('codex', state(7, 'PASS'), now)).toEqual({ text: '✓ codex review PASS 7m ago', finished: true })
  expect(workerRow('agy', state(0, 'FAIL'), now)?.text).toBe('✗ agy review FAIL 0m ago')
  expect(workerRow('agy', state(12 * 60), now)?.text).toBe('▶ agy review 720m')
  for (const raw of [state(12 * 60 + 1), undefined, '{', '{}']) expect(workerRow('agy', raw, now)).toBeUndefined()
})

function host(on: On, env: Record<string, string>, session = () => 'mine') {
  const clock = mock.clock(on, { now })
  mock.env(on, env)
  const opened: string[] = []
  const specs: unknown[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => {
    specs.push([e.name, e.isDeferred, e.inputSchema.additionalProperties])
    return { value: { tool } }
  })
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('session.id', () => ({ value: session() }))
  return { clock, opened, specs }
}

const start = { cwd: '/', surface: 'terminal', isInteractive: true } as const

const savedPlan = {
  title: plan.title,
  items: plan.items.map((text, i) => ({ id: 'p' + (i + 1), text, status: i < 2 ? 'done' : 'pending' })),
}
const saved = {
  savedAt: now, plan: savedPlan, task: { title: 'Check', items: [{ id: 't1', text: 'Ship', status: 'done' }] },
  waiting: [{ id: 'w3', text: 'Approve' }], waitSequence: 3, folded: { task: true },
}

function storage(on: On, entries: Record<string, unknown> = {}, busy = () => false) {
  const data = new Map(Object.entries(entries))
  on('store.keys', () => ({ value: [...data.keys()] }))
  on('store.get', (_, e) => ({ value: data.get(e.key) }))
  on('store.set', (_, e) => {
    if (busy()) return { deny: 'lock busy' }
    data.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    data.delete(e.key)
    return { value: undefined }
  })
  return data
}

test('set_plan saves only the board fields under the current session id', async ($, on) => {
  const { call } = board($, on)
  host(on, {})
  const data = storage(on)
  await call(plan)
  expect(data.get('board:mine')).toEqual({
    savedAt: now, plan: { title: plan.title, items: savedPlan.items.map(item => ({ ...item, status: 'pending' })) },
    task: null, waiting: [], waitSequence: 0, folded: {},
  })
})

test('a busy store leaves the tool answer intact and the next change saves everything', async ($, on) => {
  const { call } = board($, on)
  host(on, {})
  let attempts = 0
  const data = storage(on, {}, () => ++attempts === 1)
  expect((await call(plan)).result).toBe('plan "Release": 0/5 done')
  expect(data.size).toBe(0)
  await call(wait)
  expect(attempts).toBe(2)
  expect(data.get('board:mine')).toMatchObject({ plan: { title: plan.title }, waitSequence: 1 })
})

test('fold, wait removal and clear each refresh the snapshot', async ($, on) => {
  const { call } = board($, on)
  host(on, {})
  const data = storage(on)
  const current = () => data.get('board:mine')
  await call(task)
  await call(wait)
  expect(current()).toMatchObject({ waiting: [{ id: 'w1', text: wait.text }] })
  const ui = await pane($, 40)
  await ui.press({ key: 'task' })
  expect(current()).toMatchObject({ folded: { task: true } })
  await call({ action: 'wait_done', id: 'w1' })
  expect(current()).toMatchObject({ waiting: [], waitSequence: 1 })
  await call({ action: 'clear' })
  expect(current()).toMatchObject({ task: null, waitSequence: 1 })
  await ui.unmount()
})

test('a held store write finishes before the next board snapshot', async ($, on) => {
  const { call } = board($, on)
  const { clock } = host(on, {})
  const started = signal(), release = signal()
  const snapshots: unknown[] = []
  on('store.set', async (_, e) => {
    snapshots.push(e.value)
    if (snapshots.length === 1) {
      started.send()
      await release.ready
    }
    return { value: undefined }
  })
  const first = call(plan)
  await Promise.race([started.ready, first])
  const second = call(task)
  await clock.settle()
  const overlap = snapshots.length
  release.send()
  await Promise.all([first, second])
  expect(overlap).toBe(1)
  expect(snapshots).toHaveLength(2)
  expect(snapshots[0]).toMatchObject({ plan: { title: plan.title }, task: null })
  expect(snapshots[1]).toMatchObject({ plan: { title: plan.title }, task: { title: task.title } })
})

test('session.start restores the 2/5 roadmap and all empty board fields', async ($, on) => {
  const { call, values } = board($, on)
  host(on, {})
  mock.store(on, { 'board:mine': saved })
  await $.session.start(start)
  for (const key of ['plan', 'task', 'waiting', 'waitSequence', 'folded'] as const)
    expect(values[key]).toEqual(shaped(saved[key]))
  const ui = await pane($, 40, 40)
  expect((await lines(ui)).slice(0, 2)).toEqual(['▾ ROADMAP  2/5', 'Release'])
  expect(await lines(ui)).toContain('▸ NOW  1/1')
  expect((await call(wait)).result).toBe('Waiting: w4')
  await ui.unmount()
})

test('session.start ignores a legacy ask and restores the checklists and folds', async ($, on) => {
  const { call, values } = board($, on)
  host(on, {})
  const folded = { ask: true, task: true }
  const data = storage(on, { 'board:mine': { ...saved, folded, ask: { text: 'Release it', state: 'working' } } })
  await $.session.start(start)
  expect(values.plan).toEqual(shaped(saved.plan))
  expect(values.task).toEqual(shaped(saved.task))
  expect(values.folded).toEqual(shaped(folded))
  expect(values.ask).toBeUndefined()
  const ui = await pane($, 40, 40)
  const rows = await lines(ui)
  expect(rows).toContain('▾ ROADMAP  2/5')
  expect(rows).toContain('▸ NOW  1/1')
  expect(rows.join('')).not.toContain('ASK')
  expect(rows.join('')).not.toContain('Release it')
  await call(wait)
  expect(data.get('board:mine')).not.toHaveProperty('ask')
  await ui.unmount()
})

test('session.start keeps a live plan while filling other empty atoms', async ($, on) => {
  const { call, values } = board($, on)
  host(on, {})
  const data = storage(on)
  await call({ ...plan, title: 'Live' })
  data.set('board:mine', saved)
  await $.session.start(start)
  expect(values.plan).toMatchObject({ value: { title: 'Live' } })
  expect(values.task).toEqual(shaped(saved.task))
})

test('session.start ignores another session’s board', async ($, on) => {
  const { status, values } = board($, on)
  host(on, {})
  mock.store(on, { 'board:other': saved })
  await $.session.start(start)
  expect(await status()).toBeUndefined()
  expect(values.plan).toBeUndefined()
})

test('writes follow the current session id after a switch', async ($, on) => {
  const { call } = board($, on)
  let session = 'mine'
  host(on, {}, () => session)
  const data = storage(on)
  await call(task)
  session = 'loaded'
  await call(wait)
  expect(data.get('board:mine')).toMatchObject({ task: { title: task.title }, waitSequence: 0 })
  expect(data.get('board:loaded')).toMatchObject({ waitSequence: 1 })
})

// Only core can answer session.load with an id. Supply its result and atom
// storage directly to the post-next handler. A veto can use the full chain.
function loadEngine() {
  const values: Record<string, unknown> = { task: shaped(saved.task) }
  const engine = {
    store: { get: async (key: string) => key === 'board:loaded' ? { ...saved, task: null } : undefined },
    state: {
      get: async ({ key }: { key: string }) => ({ value: values[key], version: 1 }),
      set: async ({ key }: { key: string }, value: unknown) => {
        values[key] = value
        return { isSet: true, version: 2 }
      },
    } as StateDollar['state'],
  }
  return { engine, values }
}

test('session.load replaces live atoms using the returned id', async () => {
  const { engine, values } = loadEngine()
  expect(await restoreLoaded(engine, { id: 'loaded' })).toEqual({ id: 'loaded' })
  expect(values.task).toEqual(shaped(null))
  expect(values.plan).toEqual(shaped(saved.plan))
  expect(values.folded).toEqual(shaped(saved.folded))
})

test('session.load keeps live atoms on a missing entry', async () => {
  const { engine, values } = loadEngine()
  expect(await restoreLoaded(engine, { id: 'missing' })).toEqual({ id: 'missing' })
  expect(values).toEqual({ task: shaped(saved.task) })
})

test('session.load keeps live atoms on veto', async ($, on) => {
  const { call, writes, status } = board($, on)
  host(on, {})
  mock.store(on, { 'board:other': saved })
  on('session.load', () => ({ skip: 'veto' }))
  await call(task)
  const before = [...writes]
  expect(await $.session.load({ id: 'other' })).toEqual({ skip: 'veto' })
  expect(writes).toEqual(before)
  expect(await status()).toBe('☑ task 0/4')
})

test('malformed stored fields are ignored individually without losing a valid task', async ($, on) => {
  const { values, status } = board($, on)
  host(on, {})
  mock.store(on, { 'board:mine': {
    ...saved, plan: { title: 'Bad', items: [null] }, waiting: [{ id: 3, text: false }],
    waitSequence: '3', folded: { task: 1 },
  } })
  await $.session.start(start)
  for (const key of ['plan', 'waiting', 'waitSequence', 'folded']) expect(values[key]).toBeUndefined()
  expect(await status()).toBe('☑ task 1/1')
})

test('a malformed snapshot has no known age and leaves the live board intact', async ($, on) => {
  const { call, status } = board($, on)
  host(on, {})
  const data = storage(on)
  await call(task)
  data.set('board:mine', 'invalid')
  await $.session.start(start)
  expect(await status()).toBe('☑ task 0/4')
  expect(data.get('board:mine')).toBe('invalid')
})

test('pruning removes boards older than 14 days and keeps the boundary and unrelated keys', async ($, on) => {
  host(on, {})
  const cutoff = now - 14 * 86_400_000
  const data = storage(on, {
    'board:old': { savedAt: cutoff - 1 }, 'board:boundary': { savedAt: cutoff }, 'other:board:old': { savedAt: 0 },
  })
  await $.session.start(start)
  expect([...data.keys()]).toEqual(['board:boundary', 'other:board:old'])
})

test('pruning keeps the 50 newest boards by timestamp regardless of insertion order', async ($, on) => {
  host(on, {})
  const data = storage(on, { untouched: 1 })
  for (let i = 0; i < 52; i++) data.set('board:' + i, { savedAt: now - i })
  await $.session.start(start)
  expect([...data.keys()]).toEqual(['untouched', ...Array.from({ length: 50 }, (_, i) => 'board:' + i)])
})

test('startup registers progress and the scan shows both state files, then clears them', async ($, on) => {
  const { clock, opened, specs } = host(on, { USERPROFILE: 'C:\\profile' })
  const paths: string[] = []
  let gone = false
  on('fs.read', (_, e) => {
    const name = e.path.replace(/\\/g, '/')
    paths.push(name)
    if (gone) return { deny: 'missing' }
    return { value: name.endsWith('codex-state.json') ? state(7, 'PASS') : state(3) }
  })
  const { writes } = board($, on)
  await $.session.start(start)
  expect(specs).toEqual([['progress', false, false]])
  expect(opened).toEqual(['progress-board'])
  const ui = await pane($, 100)
  await clock.advance(5_000)
  expect(paths).toEqual(['C:/profile/.gemini/jarvis/agy-state.json', 'C:/profile/.gemini/jarvis/codex-state.json'])
  expect((await lines(ui)).join('|')).toContain('▾ WORKERS  1 running|▶ agy review 3m|✓ codex review PASS 7m ago')
  await clock.advance(5_000)
  expect(writes.filter(key => key === 'runs')).toEqual(['runs'])
  gone = true
  await clock.advance(5_000)
  expect((await ui.find({ type: 'Text' }))?.text).toBe('No checklist yet.')
  await ui.unmount()
})

test('4 instructions text places roadmap guidance after set_plan', async ($, on) => {
  on('prompt.compose', () => ({ sections: [] }))
  const { sections } = await $.prompt.compose({
    model: 'test', promptModel: 'test', surfaces: ['terminal'], tools: [tool], outputStyle: null, traits: [],
  })
  expect(sections.find(section => section.id === 'progress-board:checklists')?.text).toContain(
    'Call set_plan when the user agrees to a multi-task plan. When a task starts or finishes a roadmap step, update the plan in the same turn. Call wait_add')
})

test('prompt appends one short session section after existing sections', async ($, on) => {
  const first = { id: 'intro', text: 'base', scope: 'shared' } as const
  on('prompt.compose', () => ({ sections: [first] }))
  const { sections } = await $.prompt.compose({
    model: 'test', promptModel: 'test', surfaces: ['terminal'], tools: [tool], outputStyle: null, traits: [],
  })
  expect(sections).toHaveLength(2)
  expect(sections[0]).toEqual(first)
  expect(sections[1]?.scope).toBe('session')
  expect(sections[1]?.text.split(/\s+/).length).toBeLessThan(120)
  for (const action of ['set_plan', 'set_task', 'update', 'wait_add', 'wait_done'])
    expect(sections[1]?.text).toContain(action)
})

test('/progress opens the same pane again', async ($, on) => {
  const opened: string[] = []
  on('ui.open', (_, e) => {
    opened.push(e.id + '/' + e.title)
    return { value: { isPlaced: true } }
  })
  await $.command.run({
    command: 'progress', args: '', origin: { kind: 'composer' },
    presentation: { columns: 120, isFullscreen: true },
  })
  expect(opened).toEqual(['progress-board/Progress'])
})

test('a long step hangs its continuation under the text', async ($, on) => {
  const { call, step } = board($, on)
  await call({ ...task, items: ['x'.repeat(60), 'read\ncode'] })
  await step('t1', 'done')
  await step('t2', 'in_progress')
  const ui = await pane($, 40, 30)
  expect((await lines(ui)).slice(5)).toEqual(['☑ ' + 'x'.repeat(34), '  ' + 'x'.repeat(26), '▣ read code'])
  await ui.unmount()
})

test('maximum list and text lengths, one-line status, plan visible alongside task', async ($, on) => {
  const { call, step, status } = board($, on)
  const full = 'x'.repeat(200)
  expect((await call({ ...plan, items: Array(30).fill(full) })).result).toBe('plan "Release": 0/30 done')
  await call(plan)
  await call({ ...task, items: ['read\ncode'] })
  await step('t1', 'in_progress', full)
  expect(await status()).toBe('☑ task 0/1 · read code')
  await call({ ...wait, text: full })
  const ui = await pane($, 100, 30)
  const rows = await lines(ui)
  expect(rows[0]).toBe('▾ ROADMAP  0/5')
  expect(rows).toContain('▾ NOW  0/1')
  const joined = rows.map(line => line.replace(/^ {2}/, '')).join('')
  expect(joined).toContain('▣ read code — ' + full + '▾ CHỜ BẠN  1◆ ' + full)
  await ui.unmount()
})
