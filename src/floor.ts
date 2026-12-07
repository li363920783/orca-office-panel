// 平面图界面。右侧边栏（窄）和编辑器 tab（宽）跑的是同一份代码，布局只跟宽度走。
// 它只做三件事：按 pollSeconds 自己向 worker 拉快照（推送到了就立刻更新）、把快照画出来、
// 把指令交给 worker 用 `orchestration send` 发。
import { ago, clock, duration } from './format'
import type { Desk, OfficeSnapshot, Room } from './protocol'
import { css } from './style'

const STATE_LABEL: Record<Desk['state'], string> = {
  working: '工作中',
  hand: '举手待决策',
  idle: '干完空闲',
  reclaimed: '已回收下班'
}
const STATE_SHORT: Record<Desk['state'], string> = { working: '工作中', hand: '举手', idle: '空闲', reclaimed: '已回收' }
const HAND_LABEL: Record<Room['hands'][number]['kind'], string> = {
  bot_item: '待你拍板',
  permission: '等权限',
  agent: '等处理'
}
const LINK_LABEL: Record<NonNullable<Desk['dispatch']>['link'], string> = {
  pane: 'assigneePaneKey 与 paneKey 全等',
  session: 'assigneePaneKey 的会话段 = orcaSessionId，且派工工作区 = agent 工作区',
  worktree: '已回收，只按派工的工作区放回原房间'
}

/** 工位上的小人（侧身坐姿）。形状固定，状态靠外层 class 切换：敲键盘 / 抬手 / 趴着。 */
const MINI = `<svg class="mini" viewBox="0 0 36 40" aria-hidden="true">
<rect class="chair" x="9" y="7" width="18" height="21" rx="5"/>
<g class="person">
<path class="arm arm-l" d="M13.5 22 L10.5 29"/>
<path class="arm arm-r" d="M22.5 22 L25.5 29"/>
<rect class="body" x="11" y="17" width="14" height="13" rx="5"/>
<circle class="head" cx="18" cy="11" r="5.5"/>
</g>
<rect class="key k1" x="9.5" y="29.4" width="4.5" height="2.6" rx=".8"/>
<rect class="key k2" x="15.75" y="29.4" width="4.5" height="2.6" rx=".8"/>
<rect class="key k3" x="22" y="29.4" width="4.5" height="2.6" rx=".8"/>
<rect class="desk-top" x="3" y="32.4" width="30" height="3" rx="1"/>
<path class="arm arm-up" d="M22.5 22 L29 10"/>
<circle class="palm" cx="29.6" cy="7.6" r="2.4"/>
</svg>`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className !== '') node.className = className
  if (text !== '') node.textContent = text
  return node
}

/** 限两行、省略号收尾。必须套在 grid 项里面的 span 上（见 style.ts 的 .clamp2）。 */
function clamp2(text: string): HTMLSpanElement {
  return el('span', 'clamp2', text)
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const list = (values: string[]): string => (values.length > 0 ? values.join('、') : '无')
const DEFAULT_POLL_SECONDS = 10
const MIN_POLL_MS = 2000

let snapshot: OfficeSnapshot | null = null
let pullError = ''
let pulling = false
let lastHeardAt = 0
let lastPushAt = 0
let pushCount = 0
let lastPullAt = 0
let openId: string | null = null
let filledId: string | null = null
/** 点了「已下班 N 人」展开的房间 */
const expanded = new Set<string>()

const style = document.createElement('style')
style.textContent = css
document.head.append(style)

const root = el('div', 'office')
const ticker = el('header', 'ticker')
const banner = el('div', 'banner')
banner.setAttribute('role', 'alert')
const scroll = el('div', 'scroll')
const floor = el('main', 'floor')
const diag = el('section', 'diag')
scroll.append(floor, diag)

// 员工详情：结构只建一次，之后只换内容，输入框里打到一半的字不会因为刷新丢掉。
const drawer = el('aside', 'drawer')
drawer.setAttribute('aria-label', '员工详情')
const head = el('div', 'drawer-head')
const chip = el('span', 'chip')
const title = el('h2')
const close = el('button', '', '×')
close.type = 'button'
close.setAttribute('aria-label', '关闭详情')
head.append(chip, title, close)
const body = el('div', 'drawer-body')
const facts = el('dl', 'facts')
const input = el('textarea')
input.rows = 3
input.placeholder = '写下要这个 worker 做的事…'
const actions = el('div', 'actions')
const send = el('button', 'primary', '下发指令')
send.type = 'button'
const read = el('button', '', '读取回应')
read.type = 'button'
actions.append(send, read)
const note = el('p', 'note')
const reply = el('pre', 'reply')
body.append(facts, input, actions, note, reply)
drawer.append(head, body)
root.append(ticker, banner, scroll, drawer)
document.body.append(root)

const allDesks = (): Desk[] => (snapshot?.rooms ?? []).flatMap((room) => room.desks)
const deskById = (id: string | null): Desk | undefined => (id === null ? undefined : allDesks().find((desk) => desk.id === id))
const pollMs = (): number => Math.max(MIN_POLL_MS, (snapshot?.pollSeconds ?? DEFAULT_POLL_SECONDS) * 1000)
const initial = (name: string): string => Array.from(name)[0] ?? '·'

function renderTicker(): void {
  ticker.replaceChildren()
  const counts = snapshot?.counts ?? { working: 0, hand: 0, idle: 0, reclaimed: 0 }
  const stats = el('div', 'stats')
  const rows: [Desk['state'], number, string][] = [
    ['working', counts.working, '人工作'],
    ['hand', counts.hand, '举手'],
    ['idle', counts.idle, '空闲'],
    ['reclaimed', counts.reclaimed, '已回收']
  ]
  for (const [state, count, label] of rows) {
    const stat = el('div', `stat t-${state}`)
    const caption = el('span')
    caption.append(el('i'), document.createTextNode(label))
    stat.append(el('b', '', String(count)), caption)
    stats.append(stat)
  }
  const meta = el('div', 'meta')
  const stamp = el(
    'span',
    pullError === '' ? 'stamp' : 'stamp bad',
    lastHeardAt === 0 ? (pulling ? '连接中…' : '未连接') : `刷新于 ${clock(lastHeardAt)}`
  )
  const refresh = el('button', '', pullError === '' ? '刷新' : '重试')
  refresh.type = 'button'
  refresh.disabled = pulling
  refresh.addEventListener('click', () => void pull(true))
  // 推送和拉取分开写：推送通道断了（一直「还没收到」）也看得见。
  const lane = el(
    'span',
    'lane',
    `推送 ${lastPushAt === 0 ? '还没收到' : clock(lastPushAt)} · 拉取 ${lastPullAt === 0 ? '还没拉过' : clock(lastPullAt)}`
  )
  meta.append(stamp, lane, refresh)
  ticker.append(stats, meta)
}

function renderBanner(): void {
  banner.replaceChildren()
  if (pullError !== '') {
    banner.append(el('strong', '', '读取平面图失败'), document.createTextNode(`${pullError}（点「重试」再拉一次）`))
  } else if (snapshot && !snapshot.ok) {
    banner.append(
      el('strong', '', '没连到服务器'),
      document.createTextNode(`原因：${snapshot.failure.replace(/^没连到服务器：/, '')}`)
    )
  }
}

/** 第三行：正在做什么 / 等你拍板什么 / 最后一句。 */
function activityOf(desk: Desk): string {
  if (desk.state === 'working') return desk.tool === '' ? '正在工作' : `正在跑 ${desk.tool}`
  if (desk.state === 'hand') return desk.hand === '' ? '等你拍板' : `等你拍板：${desk.hand}`
  if (desk.state === 'idle') return desk.last === '' ? '（没有留下话）' : desk.last
  return '工位已回收'
}

function whenOf(desk: Desk, now: number): string {
  if (desk.state === 'reclaimed') return `回收于 ${ago(desk.since, now)}`
  if (desk.state === 'idle') return `干完于 ${ago(desk.since, now)}`
  return `已持续 ${duration(desk.since, now)}`
}

function mark(node: HTMLElement, desk: Desk, extra = ''): void {
  node.dataset.id = desk.id
  if (desk.id === openId) node.classList.add('is-open')
  node.setAttribute('aria-label', `${desk.name}，${STATE_LABEL[desk.state]}${extra}，工作区 ${desk.workspace}`)
}

/** 主管桌：bot 自己的会话。整间房最宽的一张，头像更大，标「主位」。 */
function renderMain(desk: Desk, room: Room, now: number): HTMLButtonElement {
  const node = el('button', `main-seat s-${desk.state}`)
  node.type = 'button'
  mark(node, desk, '，主位')
  node.title = desk.name
  node.append(el('span', 'seat-face', initial(room.name)))
  const bodyNode = el('span', 'seat-body')
  const top = el('span', 'seat-top')
  top.append(el('span', 'seat-name', desk.name), el('span', 'seat-tag', '主位'), el('span', `chip s-${desk.state}`, STATE_SHORT[desk.state]))
  const last = el('span', 'seat-last')
  last.append(clamp2(activityOf(desk)))
  bodyNode.append(top, last, el('span', 'desk-when', whenOf(desk, now)))
  node.append(bodyNode)
  return node
}

/** 员工工位：任务标题 / 状态 chip / 活动或最后一句。 */
function renderDesk(desk: Desk, now: number): HTMLButtonElement {
  const node = el('button', `desk s-${desk.state}`)
  node.type = 'button'
  mark(node, desk)
  node.title = desk.name
  node.insertAdjacentHTML('beforeend', MINI)
  const text = el('span', 'desk-text')
  const chipRow = el('span', 'desk-chip-row')
  chipRow.append(el('span', `chip s-${desk.state}`, STATE_SHORT[desk.state]), el('span', 'desk-when', whenOf(desk, now)))
  const line = el('span', 'desk-line')
  line.append(clamp2(activityOf(desk)))
  text.append(el('span', 'desk-title', desk.name), chipRow, line)
  node.append(text)
  return node
}

/** 已下班的人：折叠区里的一行，点开看详情。 */
function renderOff(desk: Desk, now: number): HTMLButtonElement {
  const node = el('button', 'off-row')
  node.type = 'button'
  mark(node, desk)
  node.append(el('span', 'off-name', desk.name), el('span', 'off-when', whenOf(desk, now)))
  return node
}

function badge(kind: 'working' | 'hand' | 'idle', count: number, label: string): HTMLSpanElement {
  const node = el('span', `badge b-${kind}${count === 0 ? ' is-zero' : ''}`)
  node.append(el('i'), el('b', '', String(count)), document.createTextNode(label))
  return node
}

function renderRoom(room: Room, now: number): HTMLElement {
  const tally = { working: 0, hand: 0, idle: 0, reclaimed: 0 }
  for (const desk of room.desks) tally[desk.state] += 1
  // 举手数 = 举手的工位 + 举在房间门口的（待你拍板 / 等权限 / 等处理），和顶部汇总一个口径。
  const handCount = tally.hand + room.hands.length
  const node = el('section', `room${room.onLeave ? ' is-leave' : ''}${room.kind === 'common' ? ' is-common' : ''}${handCount > 0 ? ' has-hand' : ''}`)

  const headNode = el('header', 'room-head')
  headNode.append(el('span', `bot-face${room.kind === 'common' ? ' is-common' : ''}`, initial(room.name)))
  const idNode = el('div', 'room-id')
  idNode.append(el('h3', 'room-name', room.name))
  if (room.specialty !== '') {
    const sub = el('p', 'room-sub')
    sub.append(clamp2(room.specialty))
    sub.title = room.specialty
    idNode.append(sub)
  }
  headNode.append(idNode)
  const badges = el('div', 'badges')
  badges.append(badge('working', tally.working, '工作'), badge('hand', handCount, '举手'), badge('idle', tally.idle, '空闲'))
  if (room.host !== '') badges.append(el('span', 'tag', `在 ${room.host}`))
  if (room.paused) badges.append(el('span', 'tag', '已暂停'))
  if (room.onLeave) badges.append(el('span', 'tag', room.kind === 'common' ? '空着' : '休假中'))
  headNode.append(badges)
  node.append(headNode)

  const hands = el('div', 'hands')
  for (const hand of room.hands) {
    const chipNode = el('div', 'hand-chip', `${HAND_LABEL[hand.kind]}：${hand.text}`)
    chipNode.title = hand.detail
    hands.append(chipNode)
  }
  node.append(hands)

  // 主位排最前，员工两列；已回收的收进房间底部的折叠区，不把在岗的人挤下去。
  const desks = el('div', 'desks')
  const off = el('div', 'off-list')
  for (const desk of room.desks) {
    if (desk.role === 'main') node.append(renderMain(desk, room, now))
    else if (desk.state === 'reclaimed') off.append(renderOff(desk, now))
    else desks.append(renderDesk(desk, now))
  }
  node.append(desks)
  if (off.childElementCount > 0) {
    const wrap = el('div', 'off-work')
    const open = expanded.has(room.id)
    const toggle = el('button', 'off-toggle')
    toggle.type = 'button'
    toggle.setAttribute('aria-expanded', String(open))
    toggle.append(el('span', 'chev'), document.createTextNode(`已下班 ${off.childElementCount} 人`))
    toggle.addEventListener('click', () => {
      if (expanded.has(room.id)) expanded.delete(room.id)
      else expanded.add(room.id)
      renderFloor()
    })
    wrap.append(toggle)
    if (open) wrap.append(off)
    node.append(wrap)
  }
  node.append(el('p', 'more', room.hidden > 0 ? `还有 ${room.hidden} 个工位没画（时间窗内）` : ''))
  return node
}

function renderFloor(): void {
  const top = scroll.scrollTop
  floor.replaceChildren()
  if (!snapshot) {
    floor.append(el('p', 'empty', pullError === '' ? '正在连接 Orca…' : '没拿到平面图，原因见上方横幅。'))
  } else if (!snapshot.ok) {
    floor.append(el('p', 'empty', '没有数据可画。逐条调用的结果见下方「连接诊断」。'))
  } else {
    const now = Date.now()
    for (const room of snapshot.rooms) floor.append(renderRoom(room, now))
  }
  scroll.scrollTop = top
}

function renderDiag(): void {
  diag.replaceChildren()
  const s = snapshot
  const failed = s?.diag.calls.filter((call) => call.ok === false).length ?? 0
  const details = el('details')
  // 有失败时默认展开：没连上就得先看见原因。
  if (pullError !== '' || failed > 0 || s?.ok === false) details.open = true
  details.append(
    el('summary', '', s ? `连接诊断：${s.diag.calls.length} 条调用，${failed > 0 ? `${failed} 条失败` : '全部成功'}` : '连接诊断')
  )
  const line = (text: string, bad = false): void => {
    details.append(el('p', bad ? 'bad' : '', text))
  }

  details.append(el('h3', '', '刷新通道'))
  line(
    lastPushAt === 0
      ? '最后一次推送：还没收到过。推送只是加速通道，没收到不影响更新（面板自己按刷新间隔拉）。'
      : `最后一次推送：${clock(lastPushAt)}（${ago(lastPushAt, Date.now())}，累计 ${pushCount} 次）`
  )
  line(
    lastPullAt === 0
      ? pullError === ''
        ? '最后一次拉取：还没拉过'
        : `最后一次拉取：失败 —— ${pullError}`
      : pullError === ''
        ? `最后一次拉取：${clock(lastPullAt)} · 成功`
        : `最后一次拉取：${clock(lastPullAt)} · 失败 —— ${pullError}`,
    pullError !== ''
  )
  if (s) line(`这份数据采集于：${clock(s.fetchedAt)}；面板每 ${s.pollSeconds} 秒自己拉一次，隐藏时不拉。`)

  if (!s) {
    diag.append(details)
    return
  }
  details.append(el('h3', '', '这次采集用了什么'))
  line(`环境选择器：${s.environment === '' ? '（没设，只查本机）' : `--environment ${s.environment}`}`)
  line(`时间窗：${s.since}　刷新间隔：${s.pollSeconds} 秒`)
  if (s.diag.hostScope) {
    line(`hostScope：hostIds = ${list(s.diag.hostScope.hostIds)}；omittedHostIds = ${list(s.diag.hostScope.omittedHostIds)}`)
  } else {
    line('hostScope：没拿到（worktree ps 失败）', true)
  }
  line(`worktree ps：totalCount = ${s.diag.totalCount ?? '?'}，truncated = ${s.diag.truncated ? '是' : '否'}`)
  if (s.diag.clients.length > 0) {
    line(`别的机器上能问的 bot：${s.diag.clients.map((client) => `${client.name}（${list(client.bots)}）`).join('；')}`)
  }
  if (s.diag.unreachable.length > 0) line(`连不上的 bot：${list(s.diag.unreachable)}`, true)

  details.append(el('h3', '', '每条调用'))
  const table = el('table')
  for (const call of s.diag.calls) {
    const row = el('tr')
    row.append(
      el('td', call.ok ? '' : 'bad', call.ok ? '✓' : '✗'),
      el('td', '', `${call.call} · ${call.ms} ms`),
      el('td', 'args', call.ok ? call.args : `${call.args}　${call.error}`)
    )
    table.append(row)
  }
  details.append(table)

  if (s.diag.unmatched.length > 0) {
    details.append(el('h3', '', `在册但连不到 agent 的派工（${s.diag.unmatched.length}）`))
    for (const item of s.diag.unmatched) {
      line(`${item.dispatchId} · ${item.status} · 终端 ${item.terminalState || '未知'} · ${item.reason}`)
    }
  }
  if (s.diag.notes.length > 0) {
    details.append(el('h3', '', '其他'))
    for (const text of s.diag.notes) line(text)
  }
  details.append(el('h3', '', '口径'))
  line('房间按「工作区挂在哪个 bot 名下」划分，不代表是谁派的工。')
  line('主位 = bot 自己的会话（会话名与 bot 名相同）；认不出的会话一律当员工，不猜。')
  line('派工与员工的对应只用可证明的等式，连不上的不猜。')
  diag.append(details)
}

function fact(label: string, value: string, mono = false): void {
  facts.append(el('dt', '', label), el('dd', mono ? 'mono' : '', value))
}

function fillDrawer(desk: Desk): void {
  const now = Date.now()
  chip.className = `chip s-${desk.state}`
  chip.textContent = STATE_LABEL[desk.state]
  title.textContent = desk.name
  facts.replaceChildren()
  fact('身份', desk.role === 'main' ? '主位（bot 自己的会话）' : '员工（派来的 worker）')
  fact('所属工作区', desk.workspace || '（未知）')
  fact('状态', `${STATE_LABEL[desk.state]} · ${whenOf(desk, now)}`)
  fact('最后一句', desk.last === '' ? '（没有）' : desk.last)
  fact('正在跑的工具', desk.tool === '' ? '（没在跑工具）' : desk.tool, true)
  if (desk.hand !== '') fact('待决问题', desk.hand)
  const dispatch = desk.dispatch
  if (dispatch) {
    fact('派工', dispatch.id, true)
    fact(
      '派工状态',
      [dispatch.status, `worker ${dispatch.workerState}`, `dispatch ${dispatch.dispatchStatus}`, `终端 ${dispatch.terminalState}`]
        .filter((part) => part !== '' && !part.endsWith(' '))
        .join(' · ') || '（未知）',
      true
    )
    fact('协调方', dispatch.coordinatedFrom === '' ? '（无）' : dispatch.coordinatedFrom, true)
    fact('连法', LINK_LABEL[dispatch.link])
  } else {
    fact('派工', '（没有对应的派工记录）')
  }
  const blocked = desk.sendBlocked
  input.disabled = blocked !== ''
  send.disabled = blocked !== '' || pulling
  read.disabled = dispatch === null
  if (filledId !== desk.id) {
    input.value = ''
    reply.textContent = ''
    note.className = 'note'
    note.textContent = blocked
    filledId = desk.id
  }
}

function renderDrawer(): void {
  const desk = deskById(openId)
  if (openId !== null && !desk) {
    openId = null
    filledId = null
  }
  root.classList.toggle('has-drawer', openId !== null)
  if (desk) fillDrawer(desk)
}

function renderAll(): void {
  renderTicker()
  renderBanner()
  renderFloor()
  renderDiag()
  renderDrawer()
}

function open(id: string): void {
  if (openId !== id) filledId = null
  openId = id
  renderAll()
  close.focus()
}

function closeDrawer(): void {
  if (openId === null) return
  const node = floor.querySelector<HTMLElement>(`[data-id="${CSS.escape(openId)}"]`)
  openId = null
  filledId = null
  renderAll()
  node?.focus()
}

// 面板自己的定时拉取：按设置里的 pollSeconds 走，不靠推送。隐藏时停表，回来立刻拉一次。
let pollTimer: ReturnType<typeof setInterval> | undefined
let timerMs = 0

function stopTimer(): void {
  if (pollTimer !== undefined) clearInterval(pollTimer)
  pollTimer = undefined
}

function startTimer(): void {
  stopTimer()
  if (document.hidden) return
  timerMs = pollMs()
  pollTimer = setInterval(() => {
    if (!document.hidden) void pull()
  }, timerMs)
}

/** 快照里的 pollSeconds 变了（设置改了）就按新间隔重排。 */
function syncTimer(): void {
  if (pollTimer !== undefined && timerMs !== pollMs()) startTimer()
}

async function pull(force = false): Promise<void> {
  if (pulling) return
  pulling = true
  renderTicker()
  try {
    snapshot = await orca.plugin.request('office.snapshot', force ? { force: true } : undefined)
    pullError = ''
    lastHeardAt = Date.now()
    lastPullAt = lastHeardAt
    syncTimer()
  } catch (error) {
    pullError = messageOf(error)
  } finally {
    pulling = false
    renderAll()
  }
}

async function sendInstruction(): Promise<void> {
  const desk = deskById(openId)
  if (!desk?.dispatch || desk.sendBlocked !== '') return
  const text = input.value.trim()
  if (text === '') {
    note.className = 'note bad'
    note.textContent = '先写下要它做什么。'
    return
  }
  send.disabled = true
  note.className = 'note'
  note.textContent = '发送中…'
  try {
    const result = await orca.plugin.request('office.send', { dispatchId: desk.dispatch.id, text })
    note.className = result.ok ? 'note' : 'note bad'
    note.textContent = result.ok ? '已发送。它收到后会回应，点「读取回应」看。' : `没发出去：${result.message}`
    if (result.ok) input.value = ''
  } catch (error) {
    note.className = 'note bad'
    note.textContent = `没发出去：${messageOf(error)}`
  } finally {
    send.disabled = desk.sendBlocked !== ''
  }
}

async function readReply(): Promise<void> {
  const desk = deskById(openId)
  if (!desk?.dispatch) return
  read.disabled = true
  reply.textContent = '读取中…'
  try {
    const result = await orca.plugin.request('office.read', { dispatchId: desk.dispatch.id })
    reply.textContent = result.ok ? result.text : `读取失败：${result.error}`
  } catch (error) {
    reply.textContent = `读取失败：${messageOf(error)}`
  } finally {
    read.disabled = false
  }
}

floor.addEventListener('click', (event) => {
  const target = (event.target as Element).closest('.desk, .main-seat, .off-row')
  if (target instanceof HTMLElement && target.dataset.id) open(target.dataset.id)
})
close.addEventListener('click', closeDrawer)
send.addEventListener('click', () => void sendInstruction())
read.addEventListener('click', () => void readReply())
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeDrawer()
})
// 推送是加速通道：到了就立刻更新；没到也无所谓，定时拉取兜着。
orca.plugin.on('office.changed', (next) => {
  snapshot = next
  pullError = ''
  lastPushAt = Date.now()
  lastHeardAt = lastPushAt
  pushCount += 1
  syncTimer()
  renderAll()
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopTimer()
    return
  }
  void pull()
  startTimer()
})

// 自定义编辑器必须向 Orca 要一次文档；平面图只读，不改文件。
if (orca.document) void orca.document.get().catch(() => undefined)

renderAll()
void pull()
startTimer()
