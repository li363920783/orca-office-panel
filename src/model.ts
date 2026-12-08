// 把 CLI / 宿主 API 的原始载荷拼成一张平面图。纯函数，不碰进程和宿主，方便单测。
import type { CallDiag, Desk, DispatchInfo, OfficeSnapshot, Room, RoomHand } from './protocol'

/** 每间房最多画多少个工位（超出只计数），免得 7d 窗把侧栏撑爆。 */
export const MAX_DESKS_PER_ROOM = 24

export type RawAgent = {
  paneKey: string
  orcaSessionId?: string | null
  /** 按会话寻址的地址，如 `orca_session_id:<uuid>` */
  address?: string | null
  /** 会话名；bot 自己的 home chat 就叫 bot 名 */
  conversationName?: string | null
  state?: string
  agentType?: string | null
  taskTitle?: string | null
  displayName?: string | null
  lastAssistantMessage?: string | null
  toolName?: string | null
  toolInput?: string | null
  stateStartedAt?: number
  updatedAt?: number
}
export type RawWorktree = {
  worktreeId: string
  hostId?: string | null
  path?: string
  repo?: string
  displayName?: string
  bot?: string | null
  isArchived?: boolean
  lastActivityAt?: number
  agents?: RawAgent[]
}
export type RawPs = {
  worktrees?: RawWorktree[]
  hostScope?: { hostIds?: string[]; omittedHostIds?: string[] }
  truncated?: boolean
  totalCount?: number
  otherBots?: RawBot[]
}
export type RawBot = { id?: string; name?: string; agent?: string; paused?: boolean; specialty?: string }
export type RawBots = {
  bots?: RawBot[]
  clients?: { name?: string; onClient?: string; bots?: { id?: string; name?: string }[] }[]
  unreachable?: unknown[]
}
export type RawItem = {
  number?: number
  title?: string
  status?: string
  question?: { text?: string; gist?: string }
  links?: { kind?: string; ref?: string; state?: string }[]
}
export type RawWorkerRow = {
  dispatchId: string
  workerState?: string
  dispatchStatus?: string
  terminalState?: string | null
  coordinatedFrom?: string | null
  resource?: { worktreeId?: string | null; autoReleaseAt?: string | null; releaseCompletedAt?: string | null }
}
export type RawShow = { dispatch?: { assigneePaneKey?: string | null; status?: string; createdAt?: string } }
export type RawDispatch = NonNullable<RawShow['dispatch']>
export type RawHostWorkspace = { id: string; name?: string; path?: string; hostId?: string | null; status?: { state?: string } }
export type RawHostAgent = { state?: string; title?: string | null; agent?: string | null }

export type Raw = {
  now: number
  /** 失败时为 null，psError 是 CLI 的原话 */
  ps: RawPs | null
  psError: string
  bots: RawBots | null
  /** bot 名 -> 它 needs_you 的事项 */
  items: Record<string, RawItem[]>
  /** worker-list 里终端未回收的派工 */
  live: RawWorkerRow[]
  /** worker-list 里终端已回收的派工（未筛时间窗） */
  released: RawWorkerRow[]
  /** dispatchId -> worker-show */
  shows: Record<string, RawShow | undefined>
  hostWorkspaces: RawHostWorkspace[] | null
  /** workspace.list 的行 id -> agents.list 的结果 */
  hostAgents: Record<string, RawHostAgent[]>
  /** `orca agent list` 的 paneKey -> kind（chat / terminal）；没查或没查到时缺省 */
  agentKinds?: Record<string, string>
  /** agent list 失败时的原话；空 = 没失败 */
  agentListError?: string
  /** 实际使用的时间窗（worker 已校验过） */
  since: string
  /** worker 侧补充的诊断说明 */
  extraNotes: string[]
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** 压成一行并截断，空值变空串。 */
export function clip(value: unknown, max = 160): string {
  const text = str(value).replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** 回复通道：派工优先（v0.2.0 起就在用），否则 chat 会话的 orca_session_id。 */
export function replyChannel(desk: Desk): 'dispatch' | 'session' | '' {
  if (desk.sendBlocked !== '') return ''
  if (desk.dispatch !== null) return 'dispatch'
  return desk.sessionId !== '' ? 'session' : ''
}

export type RawTranscriptEntry = { kind?: string; role?: string; text?: string; name?: string; state?: string }
/** `orca agent read` 的 entries 拼成可读文本。单条限长，整体上限 120k 字符。 */
export function transcriptText(body: { entries?: RawTranscriptEntry[] } | null | undefined): string {
  const lines: string[] = []
  for (const entry of body?.entries ?? []) {
    const kind = str(entry.kind)
    const text = str(entry.text).trim()
    if (kind === 'message') {
      if (text !== '') lines.push(`[${str(entry.role) || 'message'}]\n${clipText(text, 4000)}`)
    } else if (kind === 'tool') {
      const state = str(entry.state)
      lines.push(`[工具] ${str(entry.name) || '未知工具'}${state === '' ? '' : ` · ${state}`}`)
    } else if (text !== '') {
      lines.push(`[${kind || '记录'}] ${clipText(text, 4000)}`)
    }
  }
  const joined = lines.join('\n\n')
  if (joined === '') return '（没有可读的上下文）'
  return joined.length > 120_000 ? `${joined.slice(0, 120_000)}\n\n…（上下文太长，只显示前 12 万字符）` : joined
}

/** 保留换行的截断（transcript 要按原样看）。 */
function clipText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** `12h` / `30m` / `7d` / `2w` -> 毫秒；认不出来返回 null。 */
export function windowMs(since: string): number | null {
  const match = /^(\d+)\s*([mhdw])$/i.exec(since.trim())
  if (!match) return null
  const size = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[match[2].toLowerCase() as 'm' | 'h' | 'd' | 'w']
  return Number(match[1]) * size
}

/**
 * `structured-agent-session-<orcaSessionId>:<uuid>` 里的 orcaSessionId；不是这个形状返回空串。
 * 末尾的 uuid 是终端面板 id，和 ps 的 paneKey 末尾不是同一个（实测 1.4.284，见 README）。
 */
export function sessionOf(paneKey: string): string {
  const prefix = 'structured-agent-session-'
  if (!paneKey.startsWith(prefix)) return ''
  const rest = paneKey.slice(prefix.length)
  const colon = rest.indexOf(':')
  return colon < 0 ? rest : rest.slice(0, colon)
}

/** `2026-12-07 07:13:09`（本地时间，没有时区）-> 毫秒；解析不了返回 0。 */
export function localTime(value: unknown): number {
  const text = str(value).trim()
  if (text === '') return 0
  const at = Date.parse(text.replace(' ', 'T'))
  return Number.isFinite(at) ? at : 0
}

const STATE_ORDER: Record<Desk['state'], number> = { hand: 0, working: 1, idle: 2, reclaimed: 3 }

function dispatchInfo(row: RawWorkerRow, show: RawShow | undefined, link: DispatchInfo['link']): DispatchInfo {
  return {
    id: row.dispatchId,
    status: str(show?.dispatch?.status),
    workerState: str(row.workerState),
    dispatchStatus: str(row.dispatchStatus),
    terminalState: str(row.terminalState),
    coordinatedFrom: str(row.coordinatedFrom),
    autoReleaseAt: str(row.resource?.autoReleaseAt),
    link
  }
}

/** 没有派工时，按会话回复能不能用：只有 chat 会话有可寻址地址才能。 */
function replyBlocked(dispatch: DispatchInfo | null, address: string, kind: string): string {
  if (dispatch !== null) return ''
  if (address === '') return '这个会话没有可寻址的地址（也不是通过派工启动的），只能看上下文'
  if (kind === 'chat') return ''
  if (kind === 'terminal') return '终端型 agent 不收会话消息（要用终端 handle），只能看上下文'
  return '没查到会话类型（agent list 没数据），无法按会话回复'
}

function emptyRoom(id: string, kind: Room['kind'], name: string, specialty: string, host = '', paused = false): Room {
  return { id, kind, name, specialty, host, paused, hands: [], desks: [], inProgress: 0, needsMe: 0, hidden: 0, onLeave: true }
}

/**
 * ps 的工作区对应 workspace.list 的哪一行：行 id 与 worktreeId 相等，或同一台机器上路径相等。
 * 认不出返回 undefined（不猜）。
 */
export function hostWorkspaceFor(wt: RawWorktree, rows: RawHostWorkspace[]): string | undefined {
  const exact = rows.find((row) => row.id === wt.worktreeId)
  if (exact) return exact.id
  return rows.find((row) => row.path === wt.path && (row.hostId ?? 'local') === (wt.hostId ?? 'local'))?.id
}

/** bot 的 specialty 是 SOUL.md 第一段，取第一句当门牌副标题。 */
function doorPlate(specialty: unknown): string {
  const text = clip(specialty, 90)
  const end = text.search(/[。！？!?]/)
  return end > 0 ? text.slice(0, end + 1) : text
}

export function buildOffice(raw: Raw): Omit<OfficeSnapshot, 'pollSeconds' | 'environment'> {
  const notes: string[] = [...raw.extraNotes]
  const worktrees = (raw.ps?.worktrees ?? []).filter((wt) => wt.isArchived !== true)
  const worktreeById = new Map(worktrees.map((wt) => [wt.worktreeId, wt]))

  // ps 里每个 agent 面板：paneKey -> 所在工作区 + agent；以及 orcaSessionId -> 面板列表。
  const paneByKey = new Map<string, { wt: RawWorktree; agent: RawAgent }>()
  const panesBySession = new Map<string, { wt: RawWorktree; agent: RawAgent }[]>()
  for (const wt of worktrees) {
    for (const agent of wt.agents ?? []) {
      if (!agent.paneKey) continue
      const pane = { wt, agent }
      paneByKey.set(agent.paneKey, pane)
      const session = str(agent.orcaSessionId) || sessionOf(agent.paneKey)
      if (session === '') continue
      const list = panesBySession.get(session)
      if (list) list.push(pane)
      else panesBySession.set(session, [pane])
    }
  }

  // 派工 <-> agent 面板。规则（README「派工怎么连到人」）：
  //   1. assigneePaneKey === agents[].paneKey（1.4.284 实测 0/24 成立，但保留）；
  //   2. 否则 assigneePaneKey 的会话段 === agents[].orcaSessionId，ps 里该会话只有一个面板，
  //      并且这条派工的 resource.worktreeId === 该面板所在工作区的 worktreeId。两条等式都成立才连。
  // 连不上的一律进 diag.unmatched，不猜。
  const linked = new Map<string, DispatchInfo[]>()
  const dispatchToPane = new Map<string, string>()
  const unmatched: OfficeSnapshot['diag']['unmatched'] = []
  for (const row of raw.live) {
    const show = raw.shows[row.dispatchId]
    const paneKey = str(show?.dispatch?.assigneePaneKey)
    const worktreeId = str(row.resource?.worktreeId)
    const exact = paneByKey.get(paneKey)
    const session = sessionOf(paneKey)
    const candidates = session === '' ? undefined : panesBySession.get(session)
    let hit: { wt: RawWorktree; agent: RawAgent } | undefined
    let link: DispatchInfo['link'] = 'pane'
    let reason = ''
    if (exact) {
      hit = exact
    } else if (paneKey === '') {
      reason = 'worker-show 没给出 assigneePaneKey'
    } else if (!candidates) {
      reason = 'ps 时间窗里没有这个会话的 agent'
    } else if (candidates.length > 1) {
      reason = 'ps 里有多个同会话的 agent 面板'
    } else if (candidates[0].wt.worktreeId !== worktreeId) {
      reason = '派工的工作区与 agent 所在工作区不一致'
    } else {
      hit = candidates[0]
      link = 'session'
    }
    if (!hit) {
      unmatched.push({
        dispatchId: row.dispatchId,
        status: str(show?.dispatch?.status) || str(row.dispatchStatus),
        terminalState: str(row.terminalState),
        reason
      })
      continue
    }
    const list = linked.get(hit.agent.paneKey)
    if (list) list.push(dispatchInfo(row, show, link))
    else linked.set(hit.agent.paneKey, [dispatchInfo(row, show, link)])
    dispatchToPane.set(row.dispatchId, hit.agent.paneKey)
  }

  // 房间：bot 列表 -> ps 里的 otherBots -> 别的机器上能问的 bot -> ps 里出现但谁也不认识的 bot 名。
  const rooms = new Map<string, Room>()
  const addBot = (bot: RawBot, host = ''): void => {
    const name = str(bot.name)
    if (name === '' || rooms.has(name)) return
    rooms.set(name, emptyRoom(name, 'bot', name, doorPlate(bot.specialty), host, bot.paused === true))
  }
  for (const bot of raw.bots?.bots ?? []) addBot(bot)
  for (const bot of raw.ps?.otherBots ?? []) addBot(bot)
  const clients: OfficeSnapshot['diag']['clients'] = []
  for (const client of raw.bots?.clients ?? []) {
    const names = (client.bots ?? []).map((bot) => str(bot.name)).filter(Boolean)
    clients.push({ name: str(client.name), bots: names })
    for (const bot of client.bots ?? []) addBot(bot, str(client.name))
  }
  const common = emptyRoom('公共工位区', 'common', '公共工位区', '没有挂在任何 bot 名下的工作区')
  const roomOf = (wt: RawWorktree): Room => {
    const bot = str(wt.bot)
    if (bot === '') return common
    const known = rooms.get(bot)
    if (known) return known
    const made = emptyRoom(bot, 'bot', bot, '')
    rooms.set(bot, made)
    return made
  }

  // bot 的待决事项：links[].ref 是 dispatchId 的，连到那个员工头上；连不到的算这间房举手。
  const handByPane = new Map<string, string>()
  /** 每条 needs_you 落在哪间房、连到哪个会话；算「需要我」时按会话去重。 */
  const itemRecordsByRoom = new Map<string, { room: Room; paneKey: string | undefined }[]>()
  const handText = (item: RawItem): string =>
    clip(item.question?.gist || item.question?.text || item.title, 200) || '有待决事项'
  for (const [bot, items] of Object.entries(raw.items)) {
    const room = rooms.get(bot) ?? common
    for (const item of items) {
      if (str(item.status) !== 'needs_you') continue
      const pane = (item.links ?? [])
        .filter((link) => str(link.kind) === 'dispatch')
        .map((link) => dispatchToPane.get(str(link.ref)))
        .find((key): key is string => key !== undefined)
      const records = itemRecordsByRoom.get(room.id)
      const record = { room, paneKey: pane }
      if (records) records.push(record)
      else itemRecordsByRoom.set(room.id, [record])
      const text = handText(item)
      if (pane !== undefined) {
        if (!handByPane.has(pane)) handByPane.set(pane, text)
      } else {
        room.hands.push({ kind: 'bot_item', text, detail: item.number ? `#${item.number} ${clip(item.title, 80)}` : clip(item.title, 80) })
      }
    }
  }

  // 宿主 API：等工作区级别的「等人」，按 workspace.list 的行 id（或同机同路径）落到房间。
  const hostById = new Map<string, RawHostWorkspace>()
  for (const row of raw.hostWorkspaces ?? []) hostById.set(row.id, row)
  const hostRoom = (id: string): { room: Room; wt: RawWorktree } | null => {
    const row = hostById.get(id)
    if (!row) return null
    const wt =
      worktreeById.get(id) ??
      worktrees.find((candidate) => candidate.path === row.path && (candidate.hostId ?? 'local') === (row.hostId ?? 'local'))
    return wt ? { room: roomOf(wt), wt } : null
  }
  const hostHand = (id: string, kind: RoomHand['kind'], text: string, detail: string): void => {
    const found = hostRoom(id)
    if (!found) {
      notes.push(`宿主 API 报「${text}」，但工作区 ${id} 不在 ps 时间窗里，没画`)
      return
    }
    if (found.room.hands.some((hand) => hand.kind === kind && hand.detail === detail)) return
    found.room.hands.push({ kind, text, detail })
  }
  for (const row of raw.hostWorkspaces ?? []) {
    if (str(row.status?.state) === 'permission') {
      hostHand(row.id, 'permission', `「${str(row.name) || row.id}」在等权限批准`, 'workspace.list：status.state=permission')
    }
  }
  for (const [id, agents] of Object.entries(raw.hostAgents)) {
    for (const agent of agents) {
      const state = str(agent.state)
      if (state !== 'blocked' && state !== 'waiting') continue
      const name = str(agent.title) || str(hostById.get(id)?.name) || id
      hostHand(id, 'agent', `「${name}」在等人处理（${state}）`, `agents.list：state=${state}`)
    }
  }

  // 工位：每个 agent 面板一个；已回收的派工按 worktreeId 放回原工作区所在的房间。
  const counts = { working: 0, hand: 0, idle: 0, reclaimed: 0 }
  /** 每间房里 blocked 的会话 id；「需要我」按会话去重时用。 */
  const blockedByRoom = new Map<string, Set<string>>()
  const place = (desk: Desk, room: Room): void => {
    counts[desk.state] += 1
    if (desk.agentState === 'working') room.inProgress += 1
    if (desk.agentState === 'blocked') {
      const set = blockedByRoom.get(room.id)
      if (set) set.add(desk.id)
      else blockedByRoom.set(room.id, new Set([desk.id]))
    }
    room.desks.push(desk)
  }
  // bot 自己的会话（主位）候选：home chat 的会话名就是 bot 名（1.4.284 实测：小崔 / 老四 / 一诺随访都是）。
  // 认不出的（老宿主没有 conversationName、会话名不叫 bot 名）一律当员工，不猜。
  const mainSeats = new Map<string, Desk[]>()
  for (const wt of worktrees) {
    const bot = str(wt.bot)
    for (const agent of wt.agents ?? []) {
      if (!agent.paneKey) continue
      const hand = handByPane.get(agent.paneKey) ?? ''
      const agentState = str(agent.state)
      const state: Desk['state'] =
        hand !== '' || agentState === 'blocked' || agentState === 'waiting' ? 'hand' : agentState === 'working' ? 'working' : 'idle'
      // 同一个面板有多条派工时：paneKey 全等的那条最可靠，否则取最新创建的。
      const dispatches = (linked.get(agent.paneKey) ?? []).sort(
        (a, b) =>
          Number(b.link === 'pane') - Number(a.link === 'pane') ||
          localTime(raw.shows[b.id]?.dispatch?.createdAt) - localTime(raw.shows[a.id]?.dispatch?.createdAt)
      )
      const dispatch = dispatches[0] ?? null
      const address = str(agent.address)
      const kind = str(raw.agentKinds?.[agent.paneKey])
      const room = roomOf(wt)
      const desk: Desk = {
        id: agent.paneKey,
        state,
        role: 'employee',
        name: clip(agent.taskTitle || agent.displayName || wt.displayName, 60) || '未命名任务',
        workspace: clip(wt.displayName, 60) || str(wt.repo),
        worktreeId: wt.worktreeId,
        sessionId: str(agent.orcaSessionId) || sessionOf(agent.paneKey),
        kind,
        agentState,
        address,
        last: clip(agent.lastAssistantMessage, 160),
        tool: agent.toolName ? `${clip(agent.toolName, 24)}：${clip(agent.toolInput, 60)}` : '',
        since: num(agent.stateStartedAt) || num(agent.updatedAt),
        hand,
        dispatch,
        sendBlocked: replyBlocked(dispatch, address, kind)
      }
      place(desk, room)
      if (bot !== '' && str(agent.conversationName) === bot) {
        const list = mainSeats.get(room.id)
        if (list) list.push(desk)
        else mainSeats.set(room.id, [desk])
      }
    }
  }
  const window = windowMs(raw.since)
  let releasedOutside = 0
  for (const row of raw.released) {
    const at = localTime(row.resource?.releaseCompletedAt)
    if (window !== null && (at === 0 || at < raw.now - window)) continue
    const wt = worktreeById.get(str(row.resource?.worktreeId))
    if (!wt) {
      releasedOutside += 1
      continue
    }
    place(
      {
        id: `dispatch:${row.dispatchId}`,
        state: 'reclaimed',
        role: 'employee',
        name: clip(wt.displayName, 60) || str(wt.repo),
        workspace: clip(wt.displayName, 60) || str(wt.repo),
        worktreeId: wt.worktreeId,
        sessionId: '',
        kind: '',
        agentState: '',
        address: '',
        last: '',
        tool: '',
        since: at,
        hand: '',
        dispatch: dispatchInfo(row, raw.shows[row.dispatchId], 'worktree'),
        sendBlocked: '这个工位已回收，终端不在了'
      },
      roomOf(wt)
    )
  }
  // 同一个 bot 有多个同名会话面板时，最活跃的那个当主位，其余照常当员工。
  for (const candidates of mainSeats.values()) {
    candidates.sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.since - a.since)
    candidates[0].role = 'main'
  }
  if (releasedOutside > 0) notes.push(`${releasedOutside} 条已回收记录的工作区不在 ps 时间窗里，没画`)
  if (raw.ps?.truncated === true) notes.push(`ps 结果被截断（totalCount=${raw.ps.totalCount ?? '?'}），更早的工作区没画`)
  if (raw.bots === null) notes.push('bot list 失败，房间只按 ps 里出现的 bot 名建，门牌没有简介')
  if (raw.agentListError) notes.push(`agent list 失败，查不到会话类型（chat / terminal）：${clip(raw.agentListError, 120)}`)

  // 没连上就一间房也不画：拿不到数据时不拿 bot 名单充数。
  const all = raw.ps === null ? [] : [...rooms.values(), common]
  for (const room of all) {
    // 「需要我」= blocked 会话数 + 没有落在这些会话上的 needs_you 待办（按会话去重）。
    const blocked = blockedByRoom.get(room.id) ?? new Set<string>()
    const roomItems = itemRecordsByRoom.get(room.id) ?? []
    room.needsMe = blocked.size + roomItems.filter((entry) => entry.paneKey === undefined || !blocked.has(entry.paneKey)).length
    room.desks.sort((a, b) => Number(b.role === 'main') - Number(a.role === 'main') || STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.since - a.since)
    room.hidden = Math.max(0, room.desks.length - MAX_DESKS_PER_ROOM)
    room.desks = room.desks.slice(0, MAX_DESKS_PER_ROOM)
    room.onLeave = !room.desks.some((desk) => desk.state !== 'reclaimed')
    counts.hand += room.hands.length
  }

  const hostScope = raw.ps?.hostScope
  return {
    ok: raw.ps !== null,
    failure: raw.ps === null ? `没连到服务器：${raw.psError || 'worktree ps 没有返回数据'}` : '',
    fetchedAt: raw.now,
    since: raw.since,
    counts,
    rooms: all,
    diag: {
      calls: [] as CallDiag[],
      hostScope: hostScope ? { hostIds: hostScope.hostIds ?? [], omittedHostIds: hostScope.omittedHostIds ?? [] } : null,
      truncated: raw.ps?.truncated === true,
      totalCount: typeof raw.ps?.totalCount === 'number' ? raw.ps.totalCount : null,
      unmatched,
      notes,
      clients,
      unreachable: (raw.bots?.unreachable ?? []).map((entry) =>
        clip(typeof entry === 'string' ? entry : (entry as { name?: string })?.name ?? JSON.stringify(entry), 80)
      )
    }
  }
}
