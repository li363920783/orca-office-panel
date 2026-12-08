import { assert, test } from 'orca/testing'
import { buildOffice, clip, hostWorkspaceFor, localTime, replyChannel, sessionOf, transcriptText, windowMs, type Raw } from './model'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000

function raw(over: Partial<Raw> = {}): Raw {
  return {
    now: NOW,
    since: '12h',
    extraNotes: [],
    ps: {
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
              stateStartedAt: NOW - HOUR
            }
          ]
        },
        {
          worktreeId: 'repo::/b',
          path: '/b',
          displayName: 'B',
          bot: null,
          agents: [
            {
              paneKey: 'structured-agent-session-s2:chat2',
              orcaSessionId: 's2',
              state: 'done',
              lastAssistantMessage: '干完了',
              stateStartedAt: NOW - 2 * HOUR
            }
          ]
        },
        { worktreeId: 'repo::/c', path: '/c', displayName: 'C', bot: '老四', agents: [] }
      ],
      hostScope: { hostIds: ['local'], omittedHostIds: [] },
      truncated: false,
      totalCount: 3
    },
    psError: '',
    bots: { bots: [{ name: '小崔', specialty: '秘书机器人：收口待办。先查实再报。' }, { name: '老四' }] },
    items: {},
    live: [],
    released: [],
    shows: {},
    hostWorkspaces: null,
    hostAgents: {},
    ...over
  }
}

const room = (office: ReturnType<typeof buildOffice>, name: string) => {
  const found = office.rooms.find((entry) => entry.name === name)
  assert.ok(found, `没有房间 ${name}`)
  return found
}

test('时间窗、会话段、本地时间、截断', () => {
  assert.equal(windowMs('12h'), 12 * HOUR)
  assert.equal(windowMs('30m'), 30 * 60_000)
  assert.equal(windowMs('7d'), 7 * 24 * HOUR)
  assert.equal(windowMs('2w'), 14 * 24 * HOUR)
  assert.equal(windowMs('abc'), null)
  assert.equal(sessionOf('structured-agent-session-s1:chat1'), 's1')
  assert.equal(sessionOf('structured-agent-session-s1:pane:2'), 's1')
  assert.equal(sessionOf('term_123'), '')
  assert.equal(localTime('2026-12-07 07:13:09'), new Date(2026, 11, 7, 7, 13, 9).getTime())
  assert.equal(localTime(''), 0)
  assert.equal(clip('  a\n b  ', 3), 'a b')
  assert.equal(clip('abcdef', 4), 'abc…')
  assert.equal(clip(undefined), '')
})

test('每间房按工作区挂在哪个 bot 名下划分，没归属的进公共工位区', () => {
  const office = buildOffice(raw())
  assert.deepEqual(
    office.rooms.map((entry) => entry.name),
    ['小崔', '老四', '公共工位区']
  )
  assert.equal(room(office, '小崔').specialty, '秘书机器人：收口待办。')
  assert.deepEqual(room(office, '小崔').desks.map((desk) => desk.name), ['写周报'])
  assert.deepEqual(room(office, '公共工位区').desks.map((desk) => desk.state), ['idle'])
  assert.deepEqual(office.counts, { working: 1, hand: 0, idle: 1, reclaimed: 0 })
})

test('派工连到人：会话段 + 工作区两条等式；连不上的不猜', () => {
  const office = buildOffice(
    raw({
      live: [
        { dispatchId: 'ctx_1', workerState: 'ready', dispatchStatus: 'dispatched', terminalState: 'active', resource: { worktreeId: 'repo::/a' } },
        { dispatchId: 'ctx_2', workerState: 'succeeded', dispatchStatus: 'completed', terminalState: 'retained', resource: { worktreeId: 'repo::/b' } },
        { dispatchId: 'ctx_3', workerState: 'ready', dispatchStatus: 'dispatched', terminalState: 'active', resource: { worktreeId: 'repo::/a' } },
        { dispatchId: 'ctx_4', workerState: 'ready', dispatchStatus: 'dispatched', terminalState: 'active', resource: { worktreeId: 'repo::/zzz' } }
      ],
      shows: {
        ctx_1: { dispatch: { assigneePaneKey: 'structured-agent-session-s1:paneX', status: 'dispatched' } },
        ctx_2: { dispatch: { assigneePaneKey: 'structured-agent-session-s9:paneY', status: 'completed' } },
        ctx_3: { dispatch: { assigneePaneKey: 'structured-agent-session-s1:chat1', status: 'dispatched' } },
        ctx_4: { dispatch: { assigneePaneKey: 'structured-agent-session-s1:paneZ', status: 'dispatched' } }
      }
    })
  )
  const desk = room(office, '小崔').desks[0]
  assert.equal(desk.dispatch?.id, 'ctx_3', 'paneKey 全等的优先')
  assert.equal(desk.dispatch?.link, 'pane')
  assert.equal(desk.sendBlocked, '')
  assert.deepEqual(
    office.diag.unmatched.map((item) => [item.dispatchId, item.reason]),
    [
      ['ctx_2', 'ps 时间窗里没有这个会话的 agent'],
      ['ctx_4', '派工的工作区与 agent 所在工作区不一致']
    ]
  )
  const idle = room(office, '公共工位区').desks[0]
  assert.equal(idle.dispatch, null)
  assert.match(idle.sendBlocked, /这个会话没有可寻址的地址/)
})

test('同一面板有多条派工时，取最新的一条', () => {
  const office = buildOffice(
    raw({
      live: [
        { dispatchId: 'ctx_old', terminalState: 'retained', resource: { worktreeId: 'repo::/a' } },
        { dispatchId: 'ctx_new', terminalState: 'active', resource: { worktreeId: 'repo::/a' } }
      ],
      shows: {
        ctx_old: { dispatch: { assigneePaneKey: 'structured-agent-session-s1:paneX', createdAt: '2026-12-07 07:00:00' } },
        ctx_new: { dispatch: { assigneePaneKey: 'structured-agent-session-s1:paneX', createdAt: '2026-12-07 08:00:00' } }
      }
    })
  )
  assert.equal(room(office, '小崔').desks[0].dispatch?.id, 'ctx_new')
  assert.equal(office.counts.working, 1)
})

test('已回收的派工按工作区放回房间；时间窗外的和不在窗里的不画', () => {
  const at = new Date(NOW - HOUR)
  const stamp = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}:${String(at.getSeconds()).padStart(2, '0')}`
  const office = buildOffice(
    raw({
      now: at.getTime() + HOUR,
      released: [
        { dispatchId: 'ctx_in', terminalState: 'released', resource: { worktreeId: 'repo::/c', releaseCompletedAt: stamp } },
        { dispatchId: 'ctx_old', terminalState: 'released', resource: { worktreeId: 'repo::/c', releaseCompletedAt: '2020-01-01 00:00:00' } },
        { dispatchId: 'ctx_gone', terminalState: 'released', resource: { worktreeId: 'repo::/zzz', releaseCompletedAt: stamp } }
      ]
    })
  )
  assert.equal(office.counts.reclaimed, 1)
  const leave = room(office, '老四')
  assert.deepEqual(leave.desks.map((desk) => [desk.state, desk.sendBlocked]), [['reclaimed', '这个工位已回收，终端不在了']])
  assert.equal(leave.onLeave, true, '只有已回收工位的房间算休假中')
  assert.equal(room(office, '小崔').onLeave, false)
  assert.equal(office.diag.notes.some((note) => note.includes('1 条已回收记录')), true)
})

test('bot 的待决事项：连得到派工就举在那个员工头上，否则举在房间门口', () => {
  const office = buildOffice(
    raw({
      live: [{ dispatchId: 'ctx_1', terminalState: 'active', resource: { worktreeId: 'repo::/a' } }],
      shows: { ctx_1: { dispatch: { assigneePaneKey: 'structured-agent-session-s1:paneX' } } },
      items: {
        小崔: [{ number: 7, title: '周报发不发', status: 'needs_you', question: { gist: '发不发？' }, links: [{ kind: 'dispatch', ref: 'ctx_1' }] }],
        老四: [{ number: 9, title: '要不要发版', status: 'needs_you', question: { gist: '发版吗？' }, links: [{ kind: 'dispatch', ref: 'ctx_done' }] }]
      }
    })
  )
  assert.deepEqual(room(office, '小崔').desks.map((desk) => [desk.state, desk.hand]), [['hand', '发不发？']])
  assert.deepEqual(room(office, '小崔').hands, [])
  assert.deepEqual(room(office, '老四').hands.map((hand) => [hand.kind, hand.text, hand.detail]), [['bot_item', '发版吗？', '#9 要不要发版']])
  assert.equal(office.counts.hand, 2)
})

test('宿主 API 报的等人：落到工作区所在的房间；认不出的工作区只记诊断', () => {
  const office = buildOffice(
    raw({
      hostWorkspaces: [
        { id: 'repo::/b', name: 'B', path: '/b', hostId: 'local', status: { state: 'permission' } },
        { id: 'x', name: 'X', path: '/x', hostId: 'local', status: { state: 'permission' } }
      ],
      hostAgents: { 'repo::/b': [{ state: 'blocked', title: 'B' }, { state: 'working', title: 'B' }] }
    })
  )
  assert.deepEqual(
    room(office, '公共工位区').hands.map((hand) => hand.kind),
    ['permission', 'agent']
  )
  assert.equal(office.counts.hand, 2)
  assert.equal(office.diag.notes.some((note) => note.includes('工作区 x 不在 ps 时间窗里')), true)
})

test('工作区对应 workspace.list 的哪一行：id 相等，或同机同路径', () => {
  const rows = [{ id: 'w1', path: '/a', hostId: 'local' }]
  assert.equal(hostWorkspaceFor({ worktreeId: 'repo::/a', path: '/a', hostId: 'local' }, rows), 'w1')
  assert.equal(hostWorkspaceFor({ worktreeId: 'other', path: '/a', hostId: 'local' }, rows), 'w1')
  assert.equal(hostWorkspaceFor({ worktreeId: 'other', path: '/a', hostId: 'ssh:box' }, rows), undefined)
  assert.equal(hostWorkspaceFor({ worktreeId: 'other', path: '/zz', hostId: 'local' }, rows), undefined)
})

test('ps 失败：整张图不画，failure 写明原因；别的机器上的 bot 也建房间', () => {
  const office = buildOffice(
    raw({
      ps: null,
      psError: 'connect ECONNREFUSED',
      bots: { bots: [{ name: '小崔' }], clients: [{ name: 'MacBook Pro', bots: [{ name: '老五' }] }], unreachable: ['老三'] }
    })
  )
  assert.equal(office.ok, false)
  assert.equal(office.failure, '没连到服务器：connect ECONNREFUSED')
  assert.deepEqual(office.rooms, [], '没连上就一间房也不画')
  assert.deepEqual(office.diag.unreachable, ['老三'])
  assert.deepEqual(office.diag.clients, [{ name: 'MacBook Pro', bots: ['老五'] }])
})

test('每间房最多画 24 个工位，其余只计数', () => {
  const agents = Array.from({ length: 30 }, (_, index) => ({
    paneKey: `structured-agent-session-s${index}:c`,
    orcaSessionId: `s${index}`,
    state: 'done',
    stateStartedAt: NOW - index * 1000
  }))
  const office = buildOffice(raw({ ps: { worktrees: [{ worktreeId: 'repo::/a', displayName: 'A', bot: '小崔', agents }] } }))
  const xiaocui = office.rooms.find((entry) => entry.name === '小崔')
  assert.equal(xiaocui?.desks.length, 24)
  assert.equal(xiaocui?.hidden, 6)
  assert.equal(office.counts.idle, 30, '汇总数字不因上限而少算')
})

test('会话回复通道：有地址的 chat 直接回；terminal 和无地址不给回复入口', () => {
  const agent = (session: string, state: string, address: string) => ({
    paneKey: `structured-agent-session-${session}:pane`,
    orcaSessionId: session,
    address,
    state,
    stateStartedAt: NOW - HOUR
  })
  const pane = (session: string): string => `structured-agent-session-${session}:pane`
  const office = buildOffice(
    raw({
      ps: {
        worktrees: [
          {
            worktreeId: 'repo::/a',
            path: '/a',
            displayName: 'A',
            bot: '小崔',
            agents: [
              agent('chat1', 'working', 'orca_session_id:chat1'),
              agent('term1', 'working', 'orca_session_id:term1'),
              agent('noaddr', 'working', '')
            ]
          }
        ],
        hostScope: { hostIds: ['local'], omittedHostIds: [] },
        truncated: false,
        totalCount: 1
      },
      agentKinds: { [pane('chat1')]: 'chat', [pane('term1')]: 'terminal', [pane('noaddr')]: 'chat' }
    })
  )
  const desks = room(office, '小崔').desks
  const bySession = (session: string) => desks.find((desk) => desk.sessionId === session)
  assert.equal(bySession('chat1')?.sendBlocked, '')
  assert.equal(replyChannel(bySession('chat1')!), 'session')
  assert.match(bySession('term1')?.sendBlocked ?? '', /终端型 agent/)
  assert.equal(replyChannel(bySession('term1')!), '', '终端型 agent 不显示回复入口')
  assert.match(bySession('noaddr')?.sendBlocked ?? '', /没有可寻址的地址/)
  assert.equal(replyChannel(bySession('noaddr')!), '', '没有地址的会话不显示回复入口')
})

test('一级计数：进行中只算 working；需要我 = blocked + 未落上的 needs_you，按会话去重', () => {
  const pane = (session: string): string => `structured-agent-session-${session}:chat`
  const agent = (session: string, state: string) => ({
    paneKey: pane(session),
    orcaSessionId: session,
    address: `orca_session_id:${session}`,
    state,
    stateStartedAt: NOW - HOUR
  })
  const agents = [agent('w1', 'working'), agent('w2', 'working'), agent('b1', 'blocked'), agent('x1', 'waiting'), agent('d1', 'done')]
  const office = buildOffice(
    raw({
      ps: {
        worktrees: [{ worktreeId: 'repo::/a', path: '/a', displayName: 'A', bot: '小崔', agents }],
        hostScope: { hostIds: ['local'], omittedHostIds: [] },
        truncated: false,
        totalCount: 1
      },
      agentKinds: Object.fromEntries(agents.map((entry) => [entry.paneKey, 'chat'])),
      live: [{ dispatchId: 'ctx_b', terminalState: 'active', resource: { worktreeId: 'repo::/a' } }],
      shows: { ctx_b: { dispatch: { assigneePaneKey: pane('b1') } } },
      items: {
        小崔: [
          { number: 1, title: '落在 blocked 会话上', status: 'needs_you', links: [{ kind: 'dispatch', ref: 'ctx_b' }] },
          { number: 2, title: '房间门口 1', status: 'needs_you' },
          { number: 3, title: '房间门口 2', status: 'needs_you' }
        ]
      }
    })
  )
  const r = room(office, '小崔')
  assert.equal(r.inProgress, 2, 'blocked / waiting 不并进进行中')
  // blocked 1 个；落在它上面的待办去重掉；另外两个待办各算 1。
  assert.equal(r.needsMe, 3)
  const blocked = r.desks.find((desk) => desk.sessionId === 'b1')
  assert.equal(blocked?.state, 'hand', 'blocked 的会话显示为举手')
})

test('上下文文本：消息带角色，工具只留名字和状态，读不到给说明', () => {
  assert.equal(
    transcriptText({
      entries: [
        { kind: 'message', role: 'user', text: '指令' },
        { kind: 'tool', name: 'Bash', state: 'completed' },
        { kind: 'message', role: 'assistant', text: '好的' }
      ]
    }),
    '[user]\n指令\n\n[工具] Bash · completed\n\n[assistant]\n好的'
  )
  assert.equal(transcriptText({ entries: [] }), '（没有可读的上下文）')
  assert.equal(transcriptText(null), '（没有可读的上下文）')
})

test('主位：会话名与 bot 名相同的那个 agent；认不出的都当员工', () => {
  const agent = (session: string, state: string, name: string, conversationName?: string) => ({
    paneKey: `structured-agent-session-${session}:chat`,
    orcaSessionId: session,
    state,
    taskTitle: name,
    conversationName,
    stateStartedAt: NOW - HOUR
  })
  const office = buildOffice(
    raw({
      ps: {
        worktrees: [
          {
            worktreeId: 'repo::/a',
            path: '/a',
            displayName: 'A',
            bot: '小崔',
            agents: [
              agent('s1', 'working', '写周报'),
              agent('s3', 'done', '小崔', '小崔'),
              agent('s4', 'working', '小崔', '小崔'),
              agent('s5', 'working', '别的事', '别的事')
            ]
          },
          { worktreeId: 'repo::/b', path: '/b', displayName: 'B', bot: null, agents: [agent('s2', 'done', '无主', '小崔')] }
        ],
        hostScope: { hostIds: ['local'], omittedHostIds: [] },
        truncated: false,
        totalCount: 2
      }
    })
  )
  const desks = room(office, '小崔').desks
  assert.equal(desks[0].role, 'main', '主位排最前')
  assert.equal(desks[0].id, 'structured-agent-session-s4:chat', '两个同名会话里最活跃的那个当主位')
  assert.deepEqual(desks.filter((desk) => desk.role === 'main').map((desk) => desk.id), ['structured-agent-session-s4:chat'])
  assert.deepEqual(desks.filter((desk) => desk.role === 'employee').map((desk) => desk.name), ['写周报', '别的事', '小崔'])
  assert.deepEqual(room(office, '公共工位区').desks.map((desk) => desk.role), ['employee'], '没挂在 bot 名下的工作区不认主位')
  assert.deepEqual(office.counts, { working: 3, hand: 0, idle: 2, reclaimed: 0 }, '主位照样计入汇总')
})
