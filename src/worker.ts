// 插件自己的 worker：面板 / 编辑器第一次请求时由 Orca 启动，之后自己按 pollSeconds 轮询，
// 把平面图快照 post 给所有打开的界面。它只在 Orca 桌面版里跑（headless 的 orcad 没有插件服务）。
//
// 数据全是只读的 `orca` CLI（execFile + 参数数组，不走 shell）加两个只读宿主 API：
//   bot list / worktree ps / bot item list / orchestration worker-list / worker-show
//   workspace.list({includeStatus}) / agents.list({workspaceId})
// 唯一的写操作是 `orchestration send --to dispatch:<id>`（面板上点「下发指令」才发）。
import { execFile } from 'node:child_process'
import path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { buildOffice, clip, hostWorkspaceFor, replyChannel, transcriptText, windowMs, type Raw, type RawDispatch, type RawHostAgent, type RawHostWorkspace, type RawItem, type RawTranscriptEntry, type RawWorkerRow, type RawShow } from './model'
import type { CallDiag, OfficeSnapshot, OpenResult, ReadResult, SendResult } from './protocol'

const DEFAULT_SINCE = '12h'
const DEFAULT_POLL_SECONDS = 10
const MIN_POLL_SECONDS = 5
const MAX_POLL_SECONDS = 300
/** 终端未回收的派工：每个状态查一次，结果条数不随历史增长。 */
const LIVE_STATES = ['active', 'reclaimable', 'retained', 'release_pending', 'release_unknown']
/** 已回收的派工每页 100 条，最多翻这么多页。 */
const RELEASED_PAGES = 5
/** 已回收名单变化慢，60 秒才重查一次。 */
const RELEASED_TTL_MS = 60_000
/** 一条 CLI 调用最多等这么久。 */
const CALL_TIMEOUT_MS = 20_000
const MAX_BUFFER = 64 * 1024 * 1024
/** post 给面板的载荷上限是 256 KiB，留点余量。 */
const MAX_POST_CHARS = 240_000
/** 同一条错误最多每 60 秒记一次日志。 */
const LOG_INTERVAL_MS = 60_000
const MAX_AGENT_LIST = 40
const MAX_SHOWS_PER_POLL = 60
/** workspace.list 的 includeStatus 从宿主 API 1.7 起才有。 */
const STATUS_MINOR = 7
/** 面板自己按 pollSeconds 拉取；缓存比这新就直接回，不为每次拉取重跑一遍 CLI。 */
const CACHE_OK_MS = 1500

export type CliResult = { ok: boolean; json: unknown; error: string; ms: number }
export type CliRunner = (args: string[]) => Promise<CliResult>

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

function realRunner(args: string[]): Promise<CliResult> {
  const started = Date.now()
  return new Promise((resolve) => {
    const windows = process.platform === 'win32'
    // 桌面版起的 worker 不继承登录 shell 的 PATH，把 Orca 自带 CLI 的目录补进去（tok-speed 已在桌面版验证）。
    const dirs = [
      path.dirname(process.execPath),
      '/Applications/Orca.app/Contents/Resources/bin',
      '/opt/homebrew/bin',
      '/usr/local/bin'
    ]
    const env = { ...process.env, PATH: [...dirs, process.env.PATH ?? ''].filter(Boolean).join(path.delimiter) }
    execFile(
      process.env.ORCA_CLI_COMMAND || (windows ? 'orca.cmd' : 'orca'),
      args,
      { env, timeout: CALL_TIMEOUT_MS, shell: windows, maxBuffer: MAX_BUFFER },
      (error, stdout, stderr) => {
        const ms = Date.now() - started
        const out = String(stdout ?? '').trim()
        const err = String(stderr ?? '').trim()
        if (error) {
          resolve({ ok: false, json: null, error: `${error.message}${err === '' ? '' : ` | ${err.slice(0, 200)}`}`, ms })
          return
        }
        try {
          const json = JSON.parse(out) as { ok?: boolean; error?: { code?: string; message?: string } }
          if (json.ok === false) {
            resolve({ ok: false, json: null, error: `${json.error?.code ?? 'error'}：${json.error?.message ?? out.slice(0, 300)}`, ms })
            return
          }
          resolve({ ok: true, json, error: '', ms })
        } catch {
          resolve({ ok: false, json: null, error: `返回的不是 JSON：${(out || err).slice(0, 300)}`, ms })
        }
      }
    )
  })
}

const disabledRunner: CliRunner = async () => ({ ok: false, json: null, error: '外部 CLI 已停用', ms: 0 })

let runner: CliRunner = realRunner
let polling = true
let wanted = false
let timer: ReturnType<typeof setInterval> | undefined
let settingsSub: { dispose(): void } | undefined
let orcaRef: OrcaWorkerApi | undefined
let last: OfficeSnapshot | null = null
let inFlight: Promise<OfficeSnapshot> | null = null

/** worker-show 的结果按 dispatchId 记住：一条派工分到的面板不会变，不必每轮重查。 */
const shows = new Map<string, RawShow>()
let releasedCache: { at: number; rows: RawWorkerRow[]; more: boolean } | null = null
const lastLogged = new Map<string, number>()

/** Orca 或测试关掉轮询；面板直接请求时仍然回答。 */
export function setPollingEnabled(enabled: boolean): void {
  polling = enabled
  if (!enabled) stopTimer()
}

/** 测试用：关掉后 worker 不再 fork `orca` CLI。 */
export function setExternalCliEnabled(enabled: boolean): void {
  runner = enabled ? realRunner : disabledRunner
}

/** 测试用：换一个假的 CLI 执行器。 */
export function setCliRunner(next: CliRunner): void {
  runner = next
}

function logThrottled(orca: OrcaWorkerApi, key: string, message: string): void {
  const now = Date.now()
  if (now - (lastLogged.get(key) ?? 0) < LOG_INTERVAL_MS) return
  lastLogged.set(key, now)
  orca.log(`${key} 失败：${message}`)
}

function stopTimer(): void {
  if (timer !== undefined) clearInterval(timer)
  timer = undefined
}

/** 同时最多 `limit` 个在跑。 */
async function pool<T>(items: T[], limit: number, job: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next]
      next += 1
      await job(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

const resultOf = (json: unknown): Record<string, unknown> => (json as { result?: Record<string, unknown> } | null)?.result ?? {}

/** 已回收的派工：翻页取最近 RELEASED_PAGES 页，60 秒内复用。 */
async function releasedRows(orca: OrcaWorkerApi, envArgs: string[], calls: CallDiag[]): Promise<RawWorkerRow[]> {
  const now = Date.now()
  if (releasedCache && now - releasedCache.at < RELEASED_TTL_MS) return releasedCache.rows
  const rows: RawWorkerRow[] = []
  const seen = new Set<string>()
  let cursor = ''
  let more = false
  let failure = ''
  const started = now
  for (let page = 0; page < RELEASED_PAGES; page += 1) {
    const args = ['orchestration', 'worker-list', '--terminal-state', 'released', '--limit', '100', '--json', '--full']
    if (cursor !== '') args.push('--cursor', cursor)
    const result = await runner([...args, ...envArgs])
    if (!result.ok) {
      failure = result.error
      break
    }
    const body = resultOf(result.json)
    for (const row of (body.workers as RawWorkerRow[] | undefined) ?? []) {
      if (seen.has(row.dispatchId)) continue
      seen.add(row.dispatchId)
      rows.push(row)
    }
    const pageInfo = body.page as { hasMore?: boolean; nextCursor?: string } | undefined
    more = pageInfo?.hasMore === true
    if (!more || !pageInfo?.nextCursor) break
    cursor = pageInfo.nextCursor
  }
  calls.push({
    call: 'worker-list released',
    args: `orchestration worker-list --terminal-state released（最多 ${RELEASED_PAGES} 页）`,
    ok: failure === '',
    ms: Date.now() - started,
    error: failure
  })
  if (failure !== '') logThrottled(orca, 'worker-list released', failure)
  releasedCache = { at: Date.now(), rows, more }
  return rows
}

/** 一次完整采集：所有调用并行，失败的那条只影响它对应的那部分。 */
export async function collect(orca: OrcaWorkerApi): Promise<OfficeSnapshot> {
  const settings = await orca.settings.get()
  const environment = str(settings['environment']).trim()
  const wantedSince = str(settings['since']).trim() || DEFAULT_SINCE
  const since = windowMs(wantedSince) === null ? DEFAULT_SINCE : wantedSince
  const pollSeconds = Math.min(
    MAX_POLL_SECONDS,
    Math.max(MIN_POLL_SECONDS, Math.round(Number(settings['pollSeconds']) || DEFAULT_POLL_SECONDS))
  )
  const envArgs = environment === '' ? [] : ['--environment', environment]
  const calls: CallDiag[] = []
  const call = async (name: string, args: string[]): Promise<{ ok: boolean; json: unknown }> => {
    const full = [...args, ...envArgs]
    const result = await runner(full)
    calls.push({ call: name, args: full.join(' '), ok: result.ok, ms: result.ms, error: result.error })
    if (!result.ok) logThrottled(orca, name, result.error)
    return { ok: result.ok, json: result.json }
  }

  // 已回收名单和 ps 同时起跑（它最慢）；ps 挂了就不用它。
  const releasedPending = releasedRows(orca, envArgs, calls)
  const [botsCall, psCall, agentListCall, liveCalls] = await Promise.all([
    call('bot list', ['bot', 'list', '--json']),
    call('worktree ps', ['worktree', 'ps', '--since', since, '--json']),
    call('agent list', ['agent', 'list', '--json']),
    Promise.all(
      LIVE_STATES.map((state) =>
        call(`worker-list ${state}`, ['orchestration', 'worker-list', '--terminal-state', state, '--limit', '100', '--json', '--full'])
      )
    )
  ])
  const released = psCall.ok ? await releasedPending : []

  const bots = botsCall.ok ? ((resultOf(botsCall.json) as Raw['bots']) ?? {}) : null
  const ps = psCall.ok ? ((resultOf(psCall.json) as Raw['ps']) ?? {}) : null
  // 会话类型（chat / terminal）：只有 chat 能用 orca_session_id 直接回复。
  const agentKinds: Record<string, string> = {}
  for (const row of (resultOf(agentListCall.json).agents as { paneKey?: string; kind?: string }[] | undefined) ?? []) {
    if (str(row.paneKey) !== '' && str(row.kind) !== '') agentKinds[str(row.paneKey)] = str(row.kind)
  }
  const liveById = new Map<string, RawWorkerRow>()
  for (const entry of liveCalls) {
    for (const row of (resultOf(entry.json).workers as RawWorkerRow[] | undefined) ?? []) liveById.set(row.dispatchId, row)
  }
  const live = [...liveById.values()]

  // 没连上就没有房间可画：待决事项和 worker-show 都不用查了。
  const botNames = ps === null ? [] : (bots?.bots ?? []).map((bot) => str(bot.name)).filter((name) => name !== '')
  const itemCalls = await Promise.all(
    botNames.map(async (name) => ({
      name,
      result: await call(`bot item list ${name}`, ['bot', 'item', 'list', '--bot', name, '--status', 'needs_you', '--json'])
    }))
  )
  const items: Record<string, RawItem[]> = {}
  for (const { name, result } of itemCalls) {
    items[name] = (resultOf(result.json).items as RawItem[] | undefined) ?? []
  }

  // 派工 -> agent 面板只靠 worker-show 的 assigneePaneKey（规则见 model.ts / README）。
  const pending = ps === null ? [] : live.map((row) => row.dispatchId).filter((id) => !shows.has(id))
  const extraNotes: string[] = []
  if (pending.length > MAX_SHOWS_PER_POLL) extraNotes.push(`这一轮有 ${pending.length} 条新派工要查 worker-show，只查了前 ${MAX_SHOWS_PER_POLL} 条`)
  await pool(pending.slice(0, MAX_SHOWS_PER_POLL), 3, async (id) => {
    const result = await call('worker-show', ['orchestration', 'worker-show', '--dispatch', id, '--json', '--full'])
    if (!result.ok) return
    const dispatch = resultOf(result.json).dispatch as RawDispatch | undefined
    if (dispatch) shows.set(id, { dispatch })
  })
  if (shows.size > 5000) shows.clear()
  const showRecord: Raw['shows'] = {}
  for (const [id, show] of shows) showRecord[id] = show

  // 宿主 API：这台机器上 Orca 自己看到的工作区状态，和 CLI 互为补充；失败只记进诊断。
  let hostWorkspaces: RawHostWorkspace[] | null = null
  const hostAgents: Record<string, RawHostAgent[]> = {}
  const hostCalls: CallDiag[] = []
  try {
    if (!orca.host.has('workspace.list')) throw new Error('这个 Orca 没有 workspace.list')
    // includeStatus 是宿主 API 1.7 才有的参数，旧宿主不认识会把整条调用拒掉（invalid_params）。
    // 有版本号就先看；拿不到版本号就带上试一次，失败再去掉重查。只少掉「等权限」那类举手。
    const minor = typeof orca.api?.minor === 'number' ? orca.api.minor : null
    const withStatus = minor === null || minor >= STATUS_MINOR
    if (!withStatus) extraNotes.push(`该宿主不支持 includeStatus（宿主 API 1.${minor}），没查工作区状态，少掉「等权限」那类举手`)
    const list = async (params: { includeStatus?: boolean }): Promise<RawHostWorkspace[]> => {
      const at = Date.now()
      try {
        const answer = await orca.host.call('workspace.list', params)
        hostCalls.push({ call: 'workspace.list', args: JSON.stringify(params), ok: true, ms: Date.now() - at, error: '' })
        return answer.workspaces ?? []
      } catch (error) {
        hostCalls.push({ call: 'workspace.list', args: JSON.stringify(params), ok: false, ms: Date.now() - at, error: messageOf(error) })
        throw error
      }
    }
    try {
      hostWorkspaces = await list(withStatus ? { includeStatus: true } : {})
    } catch (error) {
      if (!withStatus) throw error
      logThrottled(orca, 'workspace.list', messageOf(error))
      hostWorkspaces = await list({})
      extraNotes.push('该宿主不支持 includeStatus，已改查不含状态的工作区列表，少掉「等权限」那类举手')
    }
  } catch (error) {
    if (!hostCalls.some((entry) => entry.call === 'workspace.list')) {
      hostCalls.push({ call: 'workspace.list', args: '（没发出去）', ok: false, ms: 0, error: messageOf(error) })
    }
    logThrottled(orca, 'workspace.list', messageOf(error))
  }
  if (hostWorkspaces) {
    const started = Date.now()
    const rows = hostWorkspaces
    const targets = (ps?.worktrees ?? [])
      .map((wt) => hostWorkspaceFor(wt, rows))
      .filter((id): id is string => id !== undefined)
      .filter((id) => {
        const row = rows.find((candidate) => candidate.id === id)
        return (ps?.worktrees ?? []).some((wt) => (wt.agents?.length ?? 0) > 0 && hostWorkspaceFor(wt, rows) === id) && row?.status?.state !== 'inactive'
      })
      .slice(0, MAX_AGENT_LIST)
    let failed = 0
    let firstError = ''
    await pool(targets, 4, async (id) => {
      try {
        const answer = await orca.host.call('agents.list', { workspaceId: id })
        hostAgents[id] = answer.agents ?? []
      } catch (error) {
        failed += 1
        if (firstError === '') firstError = messageOf(error)
      }
    })
    hostCalls.push({
      call: 'agents.list',
      args: `{ workspaceId } × ${targets.length} 个有 agent 的工作区`,
      ok: failed === 0,
      ms: Date.now() - started,
      error: failed === 0 ? '' : `${failed} 个工作区查询失败：${firstError}`
    })
    if (failed > 0) logThrottled(orca, 'agents.list', firstError)
  }

  const raw: Raw = {
    now: Date.now(),
    ps,
    psError: psCall.ok ? '' : (calls.find((entry) => entry.call === 'worktree ps')?.error ?? ''),
    bots,
    items,
    live,
    released,
    shows: showRecord,
    agentKinds,
    agentListError: agentListCall.ok ? '' : (calls.find((entry) => entry.call === 'agent list')?.error ?? 'agent list 失败'),
    hostWorkspaces,
    hostAgents,
    since,
    extraNotes
  }
  const built = buildOffice(raw)
  if (since !== wantedSince) built.diag.notes.unshift(`设置里的时间窗「${wantedSince}」看不懂，按 ${DEFAULT_SINCE} 查`)
  if (releasedCache?.more === true) built.diag.notes.push(`已回收的派工只取了最近 ${RELEASED_PAGES * 100} 条，更早的没统计`)
  built.diag.calls = [...calls, ...hostCalls]
  const snapshot: OfficeSnapshot = { ...built, pollSeconds, environment }
  return snapshot
}

/** 当前可回复的目标：dispatch:<id> 或 orca_session_id:<id>，和面板上看到的一致。 */
function replyTargets(): Set<string> {
  const ids = new Set<string>()
  for (const room of last?.rooms ?? []) {
    for (const desk of room.desks) {
      const channel = replyChannel(desk)
      if (channel === 'dispatch' && desk.dispatch) ids.add(`dispatch:${desk.dispatch.id}`)
      else if (channel === 'session') ids.add(desk.address)
    }
  }
  return ids
}

/** 当前图里的会话 id：读上下文前校验，不读图外的会话。 */
function sessionIds(): Set<string> {
  const ids = new Set<string>()
  for (const room of last?.rooms ?? []) {
    for (const desk of room.desks) if (desk.sessionId !== '') ids.add(desk.sessionId)
  }
  return ids
}

async function envArgs(orca: OrcaWorkerApi): Promise<string[]> {
  const environment = str((await orca.settings.get())['environment']).trim()
  return environment === '' ? [] : ['--environment', environment]
}

/**
 * 回复一个会话：有派工就 `--to dispatch:<id>`，否则 chat 会话 `--to orca_session_id:<id>`。
 * 绝不往任何 agent 的终端里打字。
 */
async function send(orca: OrcaWorkerApi, input: { text: string; dispatchId?: string; sessionId?: string }): Promise<SendResult> {
  const text = str(input?.text).trim()
  const dispatchId = str(input?.dispatchId)
  const sessionId = str(input?.sessionId)
  if (text === '') return { ok: false, message: '指令不能为空' }
  // 会话用 ps 给的 address（如 orca_session_id:<uuid>），不再自己拼，免得和实际可寻址地址漂移。
  // 只取真正走会话通道的工位：有派工的走 dispatch，终端/无地址的不发。
  const sessionDesk =
    sessionId === ''
      ? undefined
      : (last?.rooms ?? []).flatMap((room) => room.desks).find((desk) => desk.sessionId === sessionId && replyChannel(desk) === 'session')
  const target = dispatchId !== '' ? `dispatch:${dispatchId}` : (sessionDesk?.address ?? '')
  if (target === '') {
    return { ok: false, message: sessionId !== '' ? '这个会话已不在当前平面图里，或没有可用的回复通道，等刷新后再试' : '没有可回复的目标' }
  }
  if (!replyTargets().has(target)) return { ok: false, message: '这个会话已不在当前平面图里，或没有可用的回复通道，等刷新后再试' }
  const subject = clip(text.split('\n')[0], 60) || '平面图回复'
  const result = await runner([
    'orchestration',
    'send',
    '--to',
    target,
    '--type',
    'question',
    '--subject',
    subject,
    '--body',
    text,
    '--json',
    ...(await envArgs(orca))
  ])
  if (!result.ok) logThrottled(orca, 'orchestration send', result.error)
  return result.ok ? { ok: true, message: '已发送' } : { ok: false, message: result.error }
}

type TranscriptMessage = { role?: string; blocks?: { type?: string; text?: string }[] }

/** worker-read 的回应：最后几条 assistant 的文字。 */
function replyText(json: unknown): string {
  const body = resultOf(json)
  const messages = (body.transcript as { messages?: TranscriptMessage[] } | undefined)?.messages ?? []
  const texts = messages
    .filter((message) => message.role === 'assistant')
    .map((message) =>
      (message.blocks ?? [])
        .filter((block) => block.type === 'text' && str(block.text).trim() !== '')
        .map((block) => str(block.text).trim())
        .join('\n')
    )
    .filter((text) => text !== '')
  if (texts.length === 0) return str(body.text) || str(body.output) || '（还没有文字回应）'
  const joined = texts
    .slice(-3)
    .map((text) => clip(text, 400))
    .join('\n\n')
  return joined.length > 1200 ? `${joined.slice(0, 1200)}…` : joined
}

/**
 * 读上下文：会话走 `orca agent read`（chat / terminal 都能读），
 * 没有会话 id 的已回收派工回退到 `orchestration worker-read`。
 */
async function read(orca: OrcaWorkerApi, input: { sessionId?: string; dispatchId?: string; limit?: number }): Promise<ReadResult> {
  const sessionId = str(input?.sessionId)
  if (sessionId !== '') {
    if (!sessionIds().has(sessionId)) return { ok: false, text: '', error: '这个会话不在当前平面图里，等刷新后再试' }
    const limit = Math.min(100, Math.max(1, Math.round(Number(input?.limit) || 100)))
    const result = await runner(['agent', 'read', `orca_session_id:${sessionId}`, '--limit', String(limit), '--json', ...(await envArgs(orca))])
    if (!result.ok) {
      logThrottled(orca, 'agent read', result.error)
      return { ok: false, text: '', error: result.error }
    }
    return { ok: true, text: transcriptText(resultOf(result.json) as { entries?: RawTranscriptEntry[] }), error: '' }
  }
  const dispatchId = str(input?.dispatchId)
  if (dispatchId === '') return { ok: false, text: '', error: '缺少 sessionId 或 dispatchId' }
  const result = await runner(['orchestration', 'worker-read', '--dispatch', dispatchId, '--json', ...(await envArgs(orca))])
  if (!result.ok) {
    logThrottled(orca, 'orchestration worker-read', result.error)
    return { ok: false, text: '', error: result.error }
  }
  return { ok: true, text: replyText(result.json), error: '' }
}

/** 在 Orca 里显示会话所在的工作区（聊天 tab 目前没有 CLI 能直接打开）。 */
async function open(orca: OrcaWorkerApi, input: { worktreeId: string }): Promise<OpenResult> {
  const worktreeId = str(input?.worktreeId)
  if (worktreeId === '') return { ok: false, message: '缺少工作区 id' }
  const known = new Set((last?.rooms ?? []).flatMap((room) => room.desks.map((desk) => desk.worktreeId)).filter((id) => id !== ''))
  if (!known.has(worktreeId)) return { ok: false, message: '这个工作区不在当前平面图里，等刷新后再试' }
  const result = await runner(['worktree', 'activate', '--worktree', worktreeId, '--json', ...(await envArgs(orca))])
  if (!result.ok) logThrottled(orca, 'worktree activate', result.error)
  return result.ok ? { ok: true, message: '已在 Orca 显示这个工作区' } : { ok: false, message: result.error }
}

async function refresh(): Promise<OfficeSnapshot> {
  if (!inFlight) {
    const orca = orcaRef
    if (!orca) throw new Error('worker 还没启动')
    inFlight = collect(orca)
      .then(async (snapshot) => {
        last = snapshot
        // 推送只是加速通道：推不出去（面板没开、通道断了）不能把这一轮算作失败，否则轮询会被打断。
        if (JSON.stringify(snapshot).length > MAX_POST_CHARS) {
          logThrottled(orca, 'office.changed', '快照超过 256 KiB，没有推给面板')
          return snapshot
        }
        try {
          await orca.panels.post('office.changed', snapshot)
        } catch (error) {
          logThrottled(orca, 'office.changed', messageOf(error))
        }
        return snapshot
      })
      .finally(() => {
        inFlight = null
      })
  }
  return inFlight
}

function startPolling(): void {
  wanted = true
  if (!polling || timer !== undefined) return
  const timerMs = (last?.pollSeconds ?? DEFAULT_POLL_SECONDS) * 1000
  const tick = (): void => {
    refresh()
      .then(() => {
        // 设置里改了 pollSeconds：按新的间隔重排。
        if (last && last.pollSeconds * 1000 !== timerMs) {
          stopTimer()
          startPolling()
        }
      })
      .catch((error: unknown) => {
        if (orcaRef) logThrottled(orcaRef, '轮询', messageOf(error))
      })
  }
  tick()
  timer = setInterval(tick, timerMs)
}

export default function activate(orca: OrcaWorkerApi): void {
  orcaRef = orca
  orca.panels.handle('office.snapshot', async (input) => {
    startPolling()
    // 面板自己按 pollSeconds 定时拉：缓存够新就直接回（节流），点「刷新」带 force 才必须重新采集。
    const cached = last
    if (cached && input?.force !== true && Date.now() - cached.fetchedAt < Math.max(CACHE_OK_MS, cached.pollSeconds * 500)) return cached
    return refresh()
  })
  orca.panels.handle('office.send', async (input) => send(orca, input))
  orca.panels.handle('office.read', async (input) => read(orca, input))
  orca.panels.handle('office.open', async (input) => open(orca, input))
  settingsSub = orca.settings.onDidChange(() => {
    if (!wanted) return
    stopTimer()
    startPolling()
  })
}

export function deactivate(): void {
  stopTimer()
  wanted = false
  settingsSub?.dispose()
  settingsSub = undefined
  orcaRef = undefined
  last = null
  inFlight = null
  shows.clear()
  releasedCache = null
  lastLogged.clear()
}
