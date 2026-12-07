// 平面图界面。右侧边栏（窄）和编辑器 tab（宽）跑的是同一份代码，布局只跟宽度走。
// 它只做两件事：向 worker 要快照、把快照画出来；指令交给 worker 用 `orchestration send` 发。
import { ago, clock, duration } from './format'
import type { Desk, OfficeSnapshot, Room } from './protocol'
import { css } from './style'

const STATE_LABEL: Record<Desk['state'], string> = {
  working: '工作中',
  hand: '举手待决策',
  idle: '干完空闲',
  reclaimed: '已回收下班'
}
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

// 工位小场景（正面看一张桌子）。形状固定，状态靠外层 class 切换。
const SCENE = `<svg class="scene" viewBox="0 0 100 76" aria-hidden="true">
<rect class="chair" x="31" y="17" width="38" height="38" rx="9"/>
<g class="person">
<path class="arm arm-l" d="M38 40 L31 51"/>
<path class="arm arm-r" d="M62 40 L69 51"/>
<rect class="body" x="34" y="31" width="32" height="25" rx="10"/>
<circle class="head" cx="50" cy="21" r="9.5"/>
</g>
<rect class="kbd" x="39" y="49" width="22" height="2.4" rx="1"/>
<rect class="monitor" x="64" y="33" width="25" height="16" rx="2"/>
<rect class="screen" x="66" y="35" width="21" height="12" rx="1"/>
<rect class="desk-top" x="7" y="51" width="86" height="5" rx="1.5"/>
<rect class="desk-front" x="11" y="56" width="78" height="18"/>
<path class="lamp-arm" d="M17 51 L17 43 L22 40"/>
<circle class="lamp" cx="23.5" cy="39.5" r="2.8"/>
<path class="arm arm-up" d="M62 40 L73 15"/>
<circle class="palm" cx="74" cy="11" r="3.6"/>
</svg>`

const DOOR = `<svg class="door" viewBox="0 0 34 34" aria-hidden="true">
<rect class="gap" x="4" y="0" width="30" height="4"/>
<path class="leaf-open" d="M34 2 L34 32"/>
<path class="arc" d="M34 32 A30 30 0 0 1 4 2"/>
<path class="leaf-closed" d="M4 2 L34 2"/>
</svg>`

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className !== '') node.className = className
  if (text !== '') node.textContent = text
  return node
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))
/** 请求 worker 失败后，隔这么久再试一次。 */
const RETRY_MS = 30_000
const list = (values: string[]): string => (values.length > 0 ? values.join('、') : '无')

let snapshot: OfficeSnapshot | null = null
let pullError = ''
let pulling = false
let heardAt = Date.now()
let retryAt = 0
let openId: string | null = null
let filledId: string | null = null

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

function renderTicker(): void {
  ticker.replaceChildren()
  const counts = snapshot?.counts ?? { working: 0, hand: 0, idle: 0, reclaimed: 0 }
  const rows: [Desk['state'], number, string][] = [
    ['working', counts.working, '人工作'],
    ['hand', counts.hand, '举手'],
    ['idle', counts.idle, '空闲'],
    ['reclaimed', counts.reclaimed, '已回收']
  ]
  for (const [state, count, label] of rows) {
    const tally = el('div', `tally t-${state}`)
    tally.append(el('i'), el('b', '', String(count)), el('span', '', label))
    ticker.append(tally)
  }
  const stamp = el('div', 'stamp')
  stamp.append(el('span', '', snapshot ? `刷新于 ${clock(snapshot.fetchedAt)}` : pulling ? '连接中…' : '未连接'))
  const refresh = el('button', '', '刷新')
  refresh.type = 'button'
  refresh.disabled = pulling
  refresh.addEventListener('click', () => void pull())
  stamp.append(refresh)
  ticker.append(stamp)
}

function renderBanner(): void {
  banner.replaceChildren()
  if (pullError !== '') {
    banner.append(el('strong', '', '读取平面图失败'), document.createTextNode(pullError))
  } else if (snapshot && !snapshot.ok) {
    banner.append(
      el('strong', '', '没连到服务器'),
      document.createTextNode(`原因：${snapshot.failure.replace(/^没连到服务器：/, '')}`)
    )
  }
}

function renderDesk(desk: Desk, now: number): HTMLButtonElement {
  const node = el('button', `desk s-${desk.state}`)
  node.type = 'button'
  node.dataset.id = desk.id
  if (desk.id === openId) node.classList.add('is-open')
  node.setAttribute('aria-label', `${desk.name}，${STATE_LABEL[desk.state]}，工作区 ${desk.workspace}`)
  // 卡片本身是 grid 项，display 会被 blockify，-webkit-line-clamp 就失效了（文字被硬切）。
  // 所以限行放在里面的 span 上（.clamp2），外层只管排版。
  if (desk.state === 'hand' && desk.hand !== '') {
    const bubble = el('span', 'bubble')
    bubble.append(el('span', 'clamp2', desk.hand))
    node.append(bubble)
  }
  node.insertAdjacentHTML('beforeend', SCENE)
  node.append(el('span', 'who', desk.name))
  let what = ''
  let when = ''
  if (desk.state === 'working') {
    what = desk.tool === '' ? '正在工作' : `正在跑 ${desk.tool}`
    when = `已持续 ${duration(desk.since, now)}`
  } else if (desk.state === 'hand') {
    what = '等你拍板'
    when = `已持续 ${duration(desk.since, now)}`
  } else if (desk.state === 'idle') {
    what = desk.last === '' ? '（没有留下话）' : desk.last
    when = `干完于 ${ago(desk.since, now)}`
  } else {
    what = '工位已回收'
    when = `回收于 ${ago(desk.since, now)}`
  }
  const whatNode = el('span', 'what')
  whatNode.append(el('span', 'clamp2', what))
  node.append(whatNode, el('span', 'when', when))
  return node
}

function renderRoom(room: Room, now: number): HTMLElement {
  const node = el('section', `room${room.onLeave ? ' is-leave' : ''}${room.kind === 'common' ? ' is-common' : ''}`)
  const plate = el('header', 'plate')
  plate.append(el('span', 'plate-name', room.name))
  if (room.specialty !== '') plate.append(el('span', 'plate-sub', room.specialty))
  if (room.host !== '') plate.append(el('span', 'plate-tag', `在 ${room.host}`))
  if (room.paused) plate.append(el('span', 'plate-tag', '已暂停'))
  const tally = room.desks.reduce(
    (sum, desk) => {
      sum[desk.state] += 1
      return sum
    },
    { working: 0, hand: 0, idle: 0, reclaimed: 0 }
  )
  // 举手数 = 举手的工位 + 举在房间门口的（待你拍板 / 等权限 / 等处理），和顶部汇总一个口径。
  const handCount = tally.hand + room.hands.length
  if (room.desks.length > 0 || handCount > 0) {
    const parts = [`${tally.working} 工作`, handCount > 0 ? `${handCount} 举手` : '', `${tally.idle} 空闲`]
    plate.append(el('span', 'plate-tag', parts.filter((part) => part !== '').join(' · ')))
  }
  node.append(plate)
  node.insertAdjacentHTML('beforeend', DOOR)
  node.append(el('div', 'sign', room.kind === 'common' ? '空着' : '休息中'))
  const hands = el('div', 'hands')
  for (const hand of room.hands) {
    const chipNode = el('div', 'hand-chip', `${HAND_LABEL[hand.kind]}：${hand.text}`)
    chipNode.title = hand.detail
    hands.append(chipNode)
  }
  node.append(hands)
  const desks = el('div', 'desks')
  for (const desk of room.desks) desks.append(renderDesk(desk, now))
  node.append(desks)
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
  if (!s) {
    line(pullError === '' ? '还没有采集过。' : `请求 worker 失败：${pullError}`, pullError !== '')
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
  fact('所属工作区', desk.workspace || '（未知）')
  const since =
    desk.state === 'reclaimed'
      ? `回收于 ${ago(desk.since, now)}`
      : desk.state === 'idle'
        ? `干完于 ${ago(desk.since, now)}`
        : `已持续 ${duration(desk.since, now)}`
  fact('状态', `${STATE_LABEL[desk.state]} · ${since}`)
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

async function pull(): Promise<void> {
  if (pulling) return
  pulling = true
  renderTicker()
  try {
    snapshot = await orca.plugin.request('office.snapshot')
    pullError = ''
    heardAt = Date.now()
  } catch (error) {
    pullError = messageOf(error)
    retryAt = Date.now() + RETRY_MS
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
  const target = (event.target as Element).closest('.desk')
  if (target instanceof HTMLElement && target.dataset.id) open(target.dataset.id)
})
close.addEventListener('click', closeDrawer)
send.addEventListener('click', () => void sendInstruction())
read.addEventListener('click', () => void readReply())
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeDrawer()
})
orca.plugin.on('office.changed', (next) => {
  snapshot = next
  pullError = ''
  heardAt = Date.now()
  renderAll()
})
// worker 空闲时会被 Orca 停掉，post 就断了；两轮没动静就主动要一次，把它叫起来。
setInterval(() => {
  const stale = (snapshot?.pollSeconds ?? 10) * 2000 + 8000
  if (pullError !== '' ? Date.now() > retryAt : Date.now() - heardAt > stale) void pull()
}, 4000)

// 自定义编辑器必须向 Orca 要一次文档；平面图只读，不改文件。
if (orca.document) void orca.document.get().catch(() => undefined)

renderAll()
void pull()
