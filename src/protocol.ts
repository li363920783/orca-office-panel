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
  /** 最后一句（lastAssistantMessage），已截断 */
  last: string
  /** 正在跑的工具：`<toolName>：<toolInput 截断>` */
  tool: string
  /** 状态开始时刻（毫秒）；已回收 = 终端回收完成时刻 */
  since: number
  /** 举手气泡里的待决问题；没有则空 */
  hand: string
  dispatch: DispatchInfo | null
  /** 空 = 可以下发指令；否则是不能发的原因 */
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

declare module 'orca' {
  interface PluginRequests {
    /** force = 点「刷新」时用，跳过节流直接重新采集。 */
    'office.snapshot': { input: { force?: boolean } | undefined; output: OfficeSnapshot }
    'office.send': { input: { dispatchId: string; text: string }; output: SendResult }
    'office.read': { input: { dispatchId: string }; output: ReadResult }
  }
  interface PluginPanelEvents {
    'office.changed': OfficeSnapshot
  }
}
