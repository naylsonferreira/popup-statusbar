import type { EngineInterface, Register } from 'claude-code'

const TIMEOUT_SECONDS = 540
const MAX_DETAIL = 1500
const DOES_NOT_FIT_EXIT_CODE = 2
const HIDDEN_CHARACTERS = /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu
const OTHER_LABEL = 'Other answer…'
const ALLOW_LABEL = 'Allow'
const DENY_LABEL = 'Deny'
const TERMINAL_LABEL = 'Back to terminal'

type PopupRequest = {
  title: string
  text: string
  multi?: boolean
  mustFit?: boolean
  options: readonly { label: string; detail?: string }[]
}

type Question = {
  question: string
  header: string
  multiSelect: boolean
  options: readonly { label: string; description: string }[]
}

const escapeMarkup = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

async function zenity($: EngineInterface, args: readonly string[]) {
  try {
    return await $.process.run(['zenity', `--timeout=${TIMEOUT_SECONDS}`, ...args], {
      timeoutMs: (TIMEOUT_SECONDS + 30) * 1000,
    })
  } catch {
    return undefined
  }
}

async function typeAnswer($: EngineInterface, question: Question) {
  const typed = await zenity($, [
    '--entry',
    `--title=Claude: ${question.header}`,
    `--text=${escapeMarkup(question.question)}`,
    '--width=600',
  ])
  const text = typed?.exitCode === 0 ? typed.stdout.trim() : ''

  return text === '' ? undefined : text
}

function revealHidden(text: string) {
  return text.replace(HIDDEN_CHARACTERS, character => `\\u{${character.codePointAt(0)?.toString(16)}}`)
}

async function popup($: EngineInterface, request: PopupRequest) {
  try {
    const ran = await $.process.run(['/usr/bin/python3', `${$.plugin.root}/popup.py`], {
      stdin: JSON.stringify(request),
      timeoutMs: (TIMEOUT_SECONDS + 30) * 1000,
    })
    if (ran.exitCode === DOES_NOT_FIT_EXIT_CODE) {
      $.ui.toast('Request does not fit in the popup: answer in the terminal.')
    }
    return ran.exitCode === 0 ? (JSON.parse(ran.stdout) as { picked: number[] }).picked : undefined
  } catch {
    return undefined
  }
}

async function askQuestion($: EngineInterface, question: Question) {
  const picked = await popup($, {
    title: `Claude: ${question.header}`,
    text: question.question,
    multi: question.multiSelect,
    options: [
      ...question.options.map(option => ({ label: option.label, detail: option.description })),
      { label: OTHER_LABEL },
    ],
  })
  if (picked === undefined) return undefined

  const labels = picked.flatMap(index => question.options[index]?.label ?? [])
  if (picked.includes(question.options.length)) {
    const typed = await typeAnswer($, question)
    if (typed === undefined) return undefined
    labels.push(typed)
  }

  return labels.length === 0 ? undefined : labels.join(', ')
}

const BAR_CELLS = 16
const WARNING_PERCENT = 60
const CRITICAL_PERCENT = 85
const CACHE_TTL_MS = { '5m': 300_000, '1h': 3_600_000 }
const PANEL = 'status'
const PANEL_TITLE = 'Session'
const PANEL_COMMAND = 'panel'
const PANEL_COLUMNS = 28
const SYSTEM_REFRESH_MS = 5000
const RATE_LIMIT_LABELS: Record<string, string> = { five_hour: '5h', seven_day: '7d' }

function progressBar(percent: number) {
  const filled = Math.min(BAR_CELLS, Math.max(0, Math.round((percent / 100) * BAR_CELLS)))
  return `${'█'.repeat(filled)}${'░'.repeat(BAR_CELLS - filled)} ${Math.round(percent)}%`
}

function cacheCountdown(expiresAt: number | undefined, now: number) {
  if (expiresAt === undefined) return undefined

  const seconds = Math.ceil((expiresAt - now) / 1000)
  if (seconds <= 0) return 'Cache cold'

  return `Cache ${seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}min`}`
}

function loadColor(percent: number) {
  if (percent >= CRITICAL_PERCENT) return 'error'
  return percent >= WARNING_PERCENT ? 'warning' : 'success'
}

function meter(label: string, percent: number): Row[] {
  return [
    { text: label, isBold: true },
    { text: progressBar(percent), color: loadColor(percent) },
  ]
}

function cacheRows(expiresAt: number | undefined, ttl: '5m' | '1h', now: number): Row[] {
  const countdown = cacheCountdown(expiresAt, now)
  if (expiresAt === undefined || countdown === undefined) return []

  const percent = Math.max(0, Math.min(100, ((expiresAt - now) / CACHE_TTL_MS[ttl]) * 100))
  const color = loadColor(100 - percent)

  return [
    { text: countdown, isBold: true },
    { text: progressBar(percent), color },
  ]
}

async function currentBranch($: EngineInterface) {
  try {
    const ran = await $.process.run(['git', 'branch', '--show-current'])
    return ran.exitCode === 0 ? ran.stdout.trim() : ''
  } catch {
    return ''
  }
}

type CpuSample = { busy: number; total: number }

let previousCpu: CpuSample | undefined
type Row = { text: string; color?: string; isBold?: boolean }

let panelRows: readonly Row[] = []

async function systemLoad($: EngineInterface) {
  try {
    const ran = await $.process.run(['cat', '/proc/stat', '/proc/meminfo'])
    if (ran.exitCode !== 0) return {}

    const ticks = (/^cpu +(.+)$/m.exec(ran.stdout)?.[1] ?? '').split(' ').slice(0, 8).map(Number)
    const total = ticks.reduce((sum, tick) => sum + tick, 0)
    const sample = { busy: total - (ticks[3] ?? 0) - (ticks[4] ?? 0), total }
    const elapsed = sample.total - (previousCpu?.total ?? 0)
    const cpu = elapsed > 0 ? ((sample.busy - (previousCpu?.busy ?? 0)) / elapsed) * 100 : undefined
    previousCpu = sample

    const memoryTotal = Number(/^MemTotal: +(\d+)/m.exec(ran.stdout)?.[1])
    const memoryFree = Number(/^MemAvailable: +(\d+)/m.exec(ran.stdout)?.[1])
    const memory = memoryTotal > 0 ? ((memoryTotal - memoryFree) / memoryTotal) * 100 : undefined

    return { cpu, memory }
  } catch {
    return {}
  }
}

async function refreshStatus($: EngineInterface, effort?: string) {
  const [model, cwd, usage, branch, load, now] = await Promise.all([
    $.session.model(),
    $.session.cwd(),
    $.session.usage(),
    currentBranch($),
    systemLoad($),
    $.clock.now(),
  ])
  const { percent, tokens, window } = usage.context
  const context: Row[] =
    percent === undefined || tokens === undefined
      ? []
      : [
          ...meter('Context', percent),
          { text: `${Math.round(tokens / 1000)}k/${Math.round(window / 1000)}k` },
        ]
  const { expiresAt, ttl = '1h' } = usage.promptCache ?? {}

  panelRows = [
    { text: model, color: 'claude', isBold: true },
    ...(effort === undefined ? [] : [{ text: `effort ${effort}`, color: 'suggestion' }]),
    { text: cwd.replace(/^\/home\/[^/]+/, '~'), color: 'permission' },
    ...(branch === '' ? [] : [{ text: `branch ${branch}`, color: 'permission' }]),
    { text: '' },
    ...context,
    { text: '' },
    ...cacheRows(expiresAt, ttl, now),
    { text: '' },
    ...(load.cpu === undefined ? [] : meter('CPU', load.cpu)),
    ...(load.memory === undefined ? [] : meter('Memory', load.memory)),
    ...usage.rateLimits.flatMap(limit =>
      meter(`Limit ${RATE_LIMIT_LABELS[limit.kind] ?? limit.kind}`, limit.percentUsed),
    ),
    ...(usage.cost === undefined ? [] : [{ text: `~US$ ${usage.cost.usd.toFixed(2)}` }]),
  ]

  $.ui.invalidate('ui.render')
}

export const register: Register = on => {
  let effort: string | undefined

  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined) {
      effort = e.effort === undefined ? undefined : String(e.effort)
      await refreshStatus($, effort)
    }

    return yield* next(e)
  })

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: PANEL_COMMAND, description: 'Open the session side panel' })
    void $.ui.open({ id: PANEL, title: PANEL_TITLE, columns: PANEL_COLUMNS })
    $.clock.every(SYSTEM_REFRESH_MS, () => refreshStatus($, effort))
    await refreshStatus($, effort)
    return started
  })

  on('command.run', { command: PANEL_COMMAND }, async $ => {
    await $.ui.open({ id: PANEL, title: PANEL_TITLE, columns: PANEL_COLUMNS })
    return { text: 'Panel opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANEL }, ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {panelRows.map(row => (
          <Text color={row.color} bold={row.isBold}>
            {row.text === '' ? ' ' : row.text}
          </Text>
        ))}
      </Box>
    )
  })

  on('session.measure', async ($, e, next) => {
    const measured = await next(e)
    await refreshStatus($, effort)
    return measured
  })

  on('turn.complete', async ($, e, next) => {
    const completed = await next(e)
    await refreshStatus($, effort)
    return completed
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const answers: Record<string, string> = {}
    for (const question of e.questions) {
      const answer = await askQuestion($, question)
      if (answer === undefined) return next(e)
      answers[question.question] = answer
    }

    return { result: { questions: e.questions, answers } }
  })

  on('classic.PermissionRequest', async ($, e, next) => {
    if (e.tool_name === 'AskUserQuestion') return next(e)

    const detail = JSON.stringify(e.tool_input, null, 2) ?? ''
    if (detail.length > MAX_DETAIL) {
      $.ui.toast(`Request too long for the popup: answer ${e.tool_name} in the terminal.`)
      return next(e)
    }

    const picked = await popup($, {
      title: 'Claude asks for permission',
      text: revealHidden(`${e.tool_name}\n${e.cwd}\n\n${detail}`),
      mustFit: true,
      options: [{ label: ALLOW_LABEL }, { label: DENY_LABEL }, { label: TERMINAL_LABEL }],
    })
    if (picked?.[0] === 0) return { decision: { behavior: 'allow' } }
    if (picked?.[0] === 1)
      return { decision: { behavior: 'deny', message: 'Denied by the user in the popup.' } }

    return next(e)
  })
}
