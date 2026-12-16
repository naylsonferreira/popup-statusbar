import { expect, test } from 'claude-code/testing'

const QUESTION = {
  question: 'Qual cor?',
  header: 'Cor',
  multiSelect: false,
  options: [
    { label: 'Azul', description: 'a' },
    { label: 'Verde', description: 'v' },
  ],
}

const ran = (exitCode: number, stdout: string) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

test('question when option is picked then returns its label', async ($, on) => {
  on('process.run', () => ran(0, '{"picked":[1]}'))

  const answered = await $.tool.call({ tool: 'AskUserQuestion', questions: [QUESTION] })

  expect(answered.result).toEqual({ questions: [QUESTION], answers: { 'Qual cor?': 'Verde' } })
})

test('question when popup is closed then falls back to terminal', async ($, on) => {
  on('process.run', () => ran(1, ''))
  on('tool.call', () => ({ result: 'terminal' }))

  const answered = await $.tool.call({ tool: 'AskUserQuestion', questions: [QUESTION] })

  expect(answered.result).toBe('terminal')
})

for (const [name, exitCode, stdout, behavior] of [
  ['permission when allow is picked then returns allow', 0, '{"picked":[0]}', 'allow'],
  ['permission when deny is picked then returns deny', 0, '{"picked":[1]}', 'deny'],
  ['permission when terminal is picked then returns no decision', 0, '{"picked":[2]}', undefined],
  ['permission when popup is closed then returns no decision', 1, '', undefined],
] as const) {
  test(name, async ($, on) => {
    on('process.run', () => ran(exitCode, stdout))
    on('classic.PermissionRequest', () => ({}))

    const answered = await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'ls' } })

    expect(answered.decision?.behavior).toBe(behavior)
  })
}

const PANE = {
  plugin: 'popup-statusbar',
  component: 'Pane',
  requestId: 'status',
  surface: 'terminal',
  props: { title: 'Session', isFocused: false, bodyColumns: 28, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('panel when turn steps then shows session info in rows', async ($, on) => {
  on('process.run', (_, e) =>
    ran(0, e.argv[0] === 'cat' ? 'cpu  30 0 10 60 0 0 0 0\nMemTotal: 100 kB\nMemAvailable: 50 kB\n' : 'main\n'),
  )
  on('clock.now', () => ({ value: 120_000 }))
  on('session.model', () => ({ value: 'sonnet' }))
  on('session.cwd', () => ({ value: '/home/x/workspace' }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 50000, window: 200000, percent: 25 },
      rateLimits: [{ kind: 'five_hour', percentUsed: 12 }],
      cost: { usd: 1.5 },
      promptCache: { isWarm: true, ttl: '1h', expiresAt: 3_000_000 },
    },
  }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('turn.step', async function* () {
    return { turnId: 't', index: 0, answer: '', toolUses: [] } as never
  })

  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'sonnet', effort: 'high', messageCount: 1 })) continue
  const ui = await $.ui.mount(PANE)

  for (const row of [/effort high/, /~\/workspace/, /branch main/, /████░+ 25%/, /Cache 48min/, /█{13}░{3} 80%/, /CPU/, /Memory/, /Limit 5h/, /US\$ 1\.50/]) {
    expect(await ui.find({ type: 'Text', text: row })).toBeDefined()
  }
})

test('permission when input has hidden characters then popup shows them escaped', async ($, on) => {
  let shown = ''
  on('process.run', (_, e) => {
    shown = JSON.parse(e.init?.stdin ?? '{}').text
    return ran(1, '')
  })
  on('classic.PermissionRequest', () => ({}))

  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'ls \u202Egnp.exe' } })

  expect(shown).toContain('ls \\u{202e}gnp.exe')
})

test('permission when popup cannot show everything then returns no decision', async ($, on) => {
  on('process.run', () => ran(2, ''))
  on('ui.toast', () => ({ value: undefined }))
  on('classic.PermissionRequest', () => ({}))

  const answered = await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'ls' } })

  expect(answered.decision).toBeUndefined()
})
