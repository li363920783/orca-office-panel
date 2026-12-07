// 用 Orca 传给 worker 的 orca 对象跑 src/worker.ts 的 activate(orca)，CLI 换成假的。
import { afterEach, assert, hostError, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import * as main from './worker'
import type { OfficeSnapshot } from './protocol'
import type { CliResult, CliRunner } from './worker'

// 两个开关都要关：否则 worker 一启动就轮询，并且真的去 fork `orca` CLI。
main.setExternalCliEnabled(false)
main.setPollingEnabled(false)

// 每个用例结束都把 worker 停掉：模块级的缓存（上一张快照、worker-show 结果）不留到下一个用例。
let running: TestWorker | undefined
afterEach(async () => {
  await running?.deactivate()
  running = undefined
})

const HOUR = 3_600_000
const stamp = (msAgo: number): string => {
  const at = new Date(Date.now() - msAgo)
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`
}

const PS = {
  worktrees: [
    {
      worktreeId: 'repo::/a',
      path: '/a',
      displayName: 'A',
      bot: '小崔',
      agents: [
        {
          paneKey: 'structured-agent-session-s1:chat1',
          orcaSessionId: 's1',
          state: 'working',
          taskTitle: '写周报',
          lastAssistantMessage: '好',
          toolName: 'Bash',
          toolInput: 'ls -la',
          stateStartedAt: Date.now() - HOUR
        }
      ]
    },
    { worktreeId: 'repo::/c', path: '/c', displayName: 'C', bot: '老四', agents: [] }
  ],
  hostScope: { hostIds: ['local'], omittedHostIds: [] },
  truncated: false,
  totalCount: 2
}
const LIVE = {
  active: [{ dispatchId: 'ctx_1', workerState: 'ready', dispatchStatus: 'dispatched', terminalState: 'active', resource: { worktreeId: 'repo::/a' } }],
  retained: [{ dispatchId: 'ctx_2', workerState: 'succeeded', dispatchStatus: 'completed', terminalState: 'retained', resource: { worktreeId: 'repo::/c' } }]
}
const SHOWS: Record<string, unknown> = {
  ctx_1: { assigneePaneKey: 'structured-agent-session-s1:paneX', status: 'dispatched' },
  ctx_2: { assigneePaneKey: 'structured-agent-session-s9:paneY', status: 'completed' }
}

type Answers = {
  bots?: unknown
  ps?: unknown
  items?: Record<string, unknown[]>
  released?: unknown[]
  read?: unknown
  fail?: (args: string[]) => string | null
}

/** 假 CLI：按参数回答，calls 记下每次调用的参数。 */
function cli(answers: Answers, calls: string[][]): CliRunner {
  return async (args: string[]): Promise<CliResult> => {
    calls.push(args)
    const bad = answers.fail?.(args)
    if (bad) return { ok: false, json: null, error: bad, ms: 3 }
    const good = (result: unknown): CliResult => ({ ok: true, json: { ok: true, result }, error: '', ms: 3 })
    const value = (flag: string): string => args[args.indexOf(flag) + 1] ?? ''
    if (args[0] === 'bot' && args[1] === 'list') return good(answers.bots ?? { bots: [{ name: '小崔' }, { name: '老四' }] })
    if (args[0] === 'worktree') return good(answers.ps ?? PS)
    if (args[0] === 'bot' && args[1] === 'item') return good({ items: answers.items?.[value('--bot')] ?? [] })
    if (args[0] === 'orchestration' && args[1] === 'worker-list') {
      const state = value('--terminal-state')
      if (state === 'released') return good({ workers: answers.released ?? [], page: { hasMore: false } })
      return good({ workers: LIVE[state as keyof typeof LIVE] ?? [], page: { hasMore: false } })
    }
    if (args[0] === 'orchestration' && args[1] === 'worker-show') return good({ dispatch: SHOWS[value('--dispatch')] })
    if (args[0] === 'orchestration' && args[1] === 'worker-read') return good(answers.read ?? { transcript: { messages: [] } })
    if (args[0] === 'orchestration' && args[1] === 'send') return good({})
    return { ok: false, json: null, error: `没预期的调用：${args.join(' ')}`, ms: 0 }
  }
}

test('快照：汇总、房间、诊断都来自 CLI，worker-show 只查一次', async () => {
  const calls: string[][] = []
  main.setCliRunner(cli({ items: { 老四: [{ number: 3, title: '发版吗', status: 'needs_you', question: { gist: '发版吗？' } }] } }, calls))
  const worker = running = await mountWorker(main, {
    host: mockHost({
      results: {
        'workspace.list': {
          workspaces: [
            {
              id: 'repo::/c',
              kind: 'worktree',
              name: 'C',
              path: '/c',
              branch: 'main',
              hostId: 'local',
              status: { state: 'permission', unread: false, terminalCount: 1, lastActivityAt: null }
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] }
      }
    })
  })
  const snapshot = await worker.request('office.snapshot')
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.since, '12h')
  assert.equal(snapshot.pollSeconds, 10)
  assert.deepEqual(snapshot.counts, { working: 1, hand: 2, idle: 0, reclaimed: 0 })
  assert.deepEqual(snapshot.rooms.map((room) => room.name), ['小崔', '老四', '公共工位区'])
  assert.equal(snapshot.rooms[0].desks[0].dispatch?.id, 'ctx_1')
  assert.equal(snapshot.rooms[0].desks[0].dispatch?.link, 'session')
  assert.deepEqual(snapshot.rooms[1].hands.map((hand) => hand.kind), ['bot_item', 'permission'])
  assert.deepEqual(snapshot.diag.unmatched.map((item) => item.dispatchId), ['ctx_2'])
  assert.deepEqual(snapshot.diag.hostScope, { hostIds: ['local'], omittedHostIds: [] })
  assert.equal(snapshot.diag.calls.every((call) => call.ok), true)
  assert.deepEqual(worker.posts.map((post) => post.event), ['office.changed'])
  assert.deepEqual(worker.refusals, [])

  // 第二轮：派工已经记住，不再查 worker-show。
  const before = calls.filter((args) => args[1] === 'worker-show').length
  await worker.request('office.snapshot')
  assert.equal(calls.filter((args) => args[1] === 'worker-show').length, before)
  assert.equal(calls.filter((args) => args[0] === 'bot' && args[1] === 'list').every((args) => args.includes('--json')), true)
})

test('worktree ps 失败：整张图不画，原样带出原因；其他失败只影响各自那部分', async () => {
  const calls: string[][] = []
  main.setCliRunner(
    cli(
      {
        fail: (args) => (args[0] === 'worktree' ? 'connect ECONNREFUSED 127.0.0.1:1' : args[1] === 'item' ? 'A bot can reach only its own work.' : null)
      },
      calls
    )
  )
  const worker = running = await mountWorker(main)
  const snapshot = await worker.request('office.snapshot')
  assert.equal(snapshot.ok, false)
  assert.equal(snapshot.failure, '没连到服务器：connect ECONNREFUSED 127.0.0.1:1')
  assert.deepEqual(snapshot.rooms, [])
  assert.equal(snapshot.diag.calls.find((call) => call.call === 'worktree ps')?.error, 'connect ECONNREFUSED 127.0.0.1:1')
  assert.equal(
    calls.some((args) => args[1] === 'item' || args[1] === 'worker-show'),
    false,
    '没连上就不查待决事项和 worker-show'
  )
  assert.equal(snapshot.diag.calls.find((call) => call.call === 'bot list')?.ok, true)
  assert.deepEqual(worker.refusals, [])
})

test('设置：environment 加到每条 CLI 调用上；since / pollSeconds 生效', async () => {
  const calls: string[][] = []
  main.setCliRunner(cli({}, calls))
  const worker = running = await mountWorker(main, { host: mockHost({ settings: { environment: 'L-hermes', since: '7d', pollSeconds: 30 } }) })
  const snapshot = await worker.request('office.snapshot')
  assert.equal(snapshot.environment, 'L-hermes')
  assert.equal(snapshot.since, '7d')
  assert.equal(snapshot.pollSeconds, 30)
  assert.equal(calls.length > 0 && calls.every((args) => args.includes('--environment') && args[args.indexOf('--environment') + 1] === 'L-hermes'), true)
  assert.deepEqual(calls.find((args) => args[0] === 'worktree'), ['worktree', 'ps', '--since', '7d', '--json', '--environment', 'L-hermes'])
})

test('下发指令：只发 dispatch:<id>；不在图里的派工和空内容都拒绝', async () => {
  const calls: string[][] = []
  main.setCliRunner(cli({}, calls))
  const worker = running = await mountWorker(main)
  await worker.request('office.snapshot')
  assert.deepEqual(await worker.request('office.send', { dispatchId: 'ctx_1', text: '   ' }), { ok: false, message: '指令不能为空' })
  assert.deepEqual(await worker.request('office.send', { dispatchId: 'ctx_2', text: '你好' }), {
    ok: false,
    message: '这条派工已不在当前平面图里，等刷新后再试'
  })
  assert.deepEqual(await worker.request('office.send', { dispatchId: 'ctx_1', text: '把周报发了\n第二行' }), { ok: true, message: '已发送' })
  assert.deepEqual(calls.at(-1), [
    'orchestration',
    'send',
    '--to',
    'dispatch:ctx_1',
    '--type',
    'question',
    '--subject',
    '把周报发了',
    '--body',
    '把周报发了\n第二行',
    '--json'
  ])
  assert.equal(calls.some((args) => args.includes('terminal')), false, '不许出现 terminal 相关调用')
})

test('读取回应：取最后几条 assistant 的文字', async () => {
  const calls: string[][] = []
  main.setCliRunner(
    cli(
      {
        read: {
          transcript: {
            messages: [
              { role: 'user', blocks: [{ type: 'text', text: '指令' }] },
              { role: 'assistant', blocks: [{ type: 'tool-call', name: 'Bash' }, { type: 'text', text: '第一句' }] },
              { role: 'reasoning', blocks: [{ type: 'text', text: '想一下' }] },
              { role: 'assistant', blocks: [{ type: 'text', text: '第二句' }] }
            ]
          }
        }
      },
      calls
    )
  )
  const worker = running = await mountWorker(main)
  assert.deepEqual(await worker.request('office.read', { dispatchId: 'ctx_1' }), { ok: true, text: '第一句\n\n第二句', error: '' })
  assert.deepEqual(calls.at(-1), ['orchestration', 'worker-read', '--dispatch', 'ctx_1', '--json'])
})

test('已回收的派工：时间窗内的画成空工位', async () => {
  const calls: string[][] = []
  main.setCliRunner(
    cli({ released: [{ dispatchId: 'ctx_3', terminalState: 'released', resource: { worktreeId: 'repo::/c', releaseCompletedAt: stamp(HOUR) } }] }, calls)
  )
  const worker = running = await mountWorker(main)
  const snapshot = await worker.request('office.snapshot')
  assert.equal(snapshot.counts.reclaimed, 1)
  assert.equal(snapshot.rooms[1].onLeave, true)
  assert.equal(snapshot.rooms[1].desks[0].sendBlocked, '这个工位已回收，终端不在了')
  assert.deepEqual(await worker.request('office.send', { dispatchId: 'ctx_3', text: '你好' }), {
    ok: false,
    message: '这条派工已不在当前平面图里，等刷新后再试'
  })
})

test('worker-show 查不到时，派工留在诊断里，不连任何 agent', async () => {
  const calls: string[][] = []
  main.setCliRunner(cli({ fail: (args) => (args[1] === 'worker-show' ? 'timeout' : null) }, calls))
  const worker = running = await mountWorker(main)
  const snapshot = await worker.request('office.snapshot')
  assert.equal(snapshot.rooms[0].desks[0].dispatch, null)
  assert.deepEqual(snapshot.diag.unmatched.map((item) => item.reason), ['worker-show 没给出 assigneePaneKey', 'worker-show 没给出 assigneePaneKey'])
})

test('旧宿主不认识 includeStatus：去掉它重查，只少掉「等权限」那类举手', async () => {
  const calls: string[][] = []
  main.setCliRunner(cli({}, calls))
  const worker = running = await mountWorker(main, {
    host: mockHost({
      results: {
        'workspace.list': (params: { includeStatus?: boolean }) => {
          if (params?.includeStatus) throw hostError('invalid_params', 'unknown field includeStatus')
          return { workspaces: [{ id: 'repo::/c', kind: 'worktree', name: 'C', path: '/c', branch: 'main', hostId: 'local' }], truncated: false }
        },
        'agents.list': { agents: [] }
      }
    })
  })
  const snapshot = await worker.request('office.snapshot')
  assert.equal(snapshot.ok, true)
  const lists = snapshot.diag.calls.filter((call) => call.call === 'workspace.list')
  assert.deepEqual(lists.map((call) => [call.args, call.ok]), [['{"includeStatus":true}', false], ['{}', true]])
  assert.deepEqual(worker.host.callsOf('workspace.list'), [{ includeStatus: true }, {}])
  assert.equal(snapshot.diag.notes.some((note) => note.includes('该宿主不支持 includeStatus')), true)
  assert.deepEqual(snapshot.rooms[1].hands, [], '没有状态就没有「等权限」，别的照常')
})

test('宿主 API 版本低于 1.7：压根不带 includeStatus', async () => {
  const calls: string[][] = []
  main.setCliRunner(cli({}, calls))
  const asked: unknown[] = []
  const orca = {
    api: { major: 1, minor: 6 },
    settings: { get: async () => ({}) },
    log: () => undefined,
    host: {
      has: () => true,
      call: async (method: string, params: unknown) => {
        if (method === 'workspace.list') {
          asked.push(params)
          return { workspaces: [], truncated: false }
        }
        return { agents: [] }
      }
    }
  } as unknown as OrcaWorkerApi
  const snapshot = await main.collect(orca)
  assert.deepEqual(asked, [{}])
  assert.equal(snapshot.diag.calls.find((call) => call.call === 'workspace.list')?.ok, true)
  assert.equal(snapshot.diag.notes.some((note) => note.includes('该宿主不支持 includeStatus')), true)
})

test('面板拉取节流：缓存够新就直接回，带 force 才重新采集', async () => {
  const calls: string[][] = []
  main.setCliRunner(cli({}, calls))
  const worker = running = await mountWorker(main)
  const psCalls = (): number => calls.filter((args) => args[0] === 'worktree').length
  const first = await worker.request('office.snapshot')
  assert.equal(psCalls(), 1)
  const second = await worker.request('office.snapshot')
  assert.equal(second.fetchedAt, first.fetchedAt)
  assert.equal(psCalls(), 1, '缓存还新就不为这次拉取重跑 CLI')
  await worker.request('office.snapshot', { force: true })
  assert.equal(psCalls(), 2, '点「刷新」必须重新采集')
  assert.deepEqual(worker.posts.map((post) => post.event), ['office.changed', 'office.changed'])
})

test('post 抛错不打断轮询：这一轮照样拿到快照，下一轮照样采集', async () => {
  const calls: string[][] = []
  main.setCliRunner(cli({}, calls))
  const handlers = new Map<string, (input?: unknown) => unknown>()
  // 用手写的 orca：只有它能让 panels.post 抛错（测试宿主里的 post 只记录、不失败）。
  const orca = {
    api: { major: 1, minor: 10 },
    settings: { get: async () => ({}), onDidChange: () => ({ dispose: () => undefined }) },
    log: () => undefined,
    panels: {
      handle: (name: string, handler: (input?: unknown) => unknown) => {
        handlers.set(name, handler)
        return { dispose: () => undefined }
      },
      post: async () => {
        throw new Error('panel gone')
      }
    },
    host: { has: () => false, call: async () => ({}) }
  } as unknown as OrcaWorkerApi
  main.default(orca)
  try {
    const snapshot = (await handlers.get('office.snapshot')?.()) as OfficeSnapshot | undefined
    assert.equal(snapshot?.ok, true, '推不出去不算这一轮失败')
    const psCalls = (): number => calls.filter((args) => args[0] === 'worktree').length
    assert.equal(psCalls(), 1)
    await handlers.get('office.snapshot')?.({ force: true })
    assert.equal(psCalls(), 2, '推不出去之后不留「在飞」状态，下一次照常采集')
  } finally {
    main.deactivate()
  }
})
