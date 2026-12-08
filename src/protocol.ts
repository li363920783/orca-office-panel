// 面板 / 编辑器 <-> worker 的契约，只声明一次：src/worker.ts、src/floor.ts、src/model.ts 都读它。
export {}

export type DeskState = 'working' | 'hand' | 'idle' | 'reclaimed'

/** 一条派工记录（orca orchestration worker-list + worker-show），已连到某个 agent 面板。 */
export type DispatchInfo = {
  id: string
  /** worker-show 的 dispatch.status */
  status: string
  /** worker-list 的 workerState / dispatchStatus / terminalState */
  workerState: string
  dispatchStatus: string
  terminalState: string
  coordinatedFrom: string
  autoReleaseAt: string
  /** 靠哪条等式连上的：paneKey 全等；会话段 + 工作区两条等式；已回收的只按工作区放。 */
  link: 'pane' | 'session' | 'worktree'
}

export type Desk = {
  id: string
  state: DeskState
  /** main = bot 自己的会话（主位）；employee = 派来的 worker */
  role: 'main' | 'employee'
  name: string
  workspace: string
  /** 会话所在工作区 id，用于「在 Orca 打开」 */
  worktreeId: string
  /** 会话 id（orcaSessionId）；认不出则空 */
  sessionId: string
  /** `orca agent list` 的 kind：chat / terminal；没查到则空 */
  kind: string
  /** `worktree ps` 的原始 state：working / blocked / waiting / done；已回收的空 */
  agentState: string
  /** 按会话寻址的地址，如 `orca_session_id:<uuid>`；空 = 不能按会话发 */
  address: string
  /** 最后一句（lastAssistantMessage），已截断 */
  last: string
  /** 正在跑的工具：`<toolName>：<toolInput 截断>` */
  tool: string
  /** 状态开始时刻（毫秒）；已回收 = 终端回收完成时刻 */
  since: number
  /** 举手气泡里的待决问题；没有则空 */
  hand: string
  dispatch: DispatchInfo | null
  /** 空 = 可以回复；否则是不能回复的原因 */
  sendBlocked: string
}

export type RoomHand = {
  kind: 'bot_item' | 'permission' | 'agent'
  text: string
  detail: string
}

export type Room = {
  id: string
  kind: 'bot' | 'common'
  name: string
  specialty: string
  /** bot 所在的机器；本机为空 */
  host: string
  paused: boolean
  hands: RoomHand[]
  desks: Desk[]
  /** 进行中的会话：agentState = working（owner 2026-12-08 拍板，blocked 不算进行中） */
  inProgress: number
  /** 需要我：blocked 会话数 + 未落在这些会话上的 needs_you 待办数（按会话去重） */
  needsMe: number
  /** 超过每间房上限而没画的工位数 */
  hidden: number
  /** 没有在工作 / 举手 / 空闲的员工：整间房休假中 */
  onLeave: boolean
}

export type CallDiag = { call: string; args: string; ok: boolean; ms: number; error: string }

export type OfficeSnapshot = {
  /** false = 没拿到工作区数据，rooms 为空，failure 写明原因 */
  ok: boolean
  failure: string
  fetchedAt: number
  pollSeconds: number
  since: string
  environment: string
  counts: { working: number; hand: number; idle: number; reclaimed: number }
  rooms: Room[]
  diag: {
    calls: CallDiag[]
    hostScope: { hostIds: string[]; omittedHostIds: string[] } | null
    truncated: boolean
    totalCount: number | null
    /** 在册但连不到 agent 面板的派工 */
    unmatched: { dispatchId: string; status: string; terminalState: string; reason: string }[]
    notes: string[]
    clients: { name: string; bots: string[] }[]
    unreachable: string[]
  }
}

export type SendResult = { ok: boolean; message: string }
export type ReadResult = { ok: boolean; text: string; error: string }
export type OpenResult = { ok: boolean; message: string }

declare module 'orca' {
  interface PluginRequests {
    /** force = 点「刷新」时用，跳过节流直接重新采集。 */
    'office.snapshot': { input: { force?: boolean } | undefined; output: OfficeSnapshot }
    /** 回复一个会话：优先 dispatchId（派工记录），否则 sessionId（chat 会话）。 */
    'office.send': { input: { text: string; dispatchId?: string; sessionId?: string }; output: SendResult }
    /** 读上下文：sessionId 走 `orca agent read`，dispatchId 回退到 `worker-read`。 */
    'office.read': { input: { sessionId?: string; dispatchId?: string; limit?: number }; output: ReadResult }
    /** 在 Orca 里显示这个工作区（聊天 tab 暂时没有 CLI 能直接打开）。 */
    'office.open': { input: { worktreeId: string }; output: OpenResult }
  }
  interface PluginPanelEvents {
    'office.changed': OfficeSnapshot
  }
}
