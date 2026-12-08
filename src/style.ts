// 平面图的样式。面板和编辑器都是 Orca 生成的页面，这里在运行时注入一份 <style>，
// 不依赖外部 CSS 文件。颜色一律从 Orca 主题变量派生（--orca-*），不写死。
export const css = `
:root {
  --wall: color-mix(in srgb, var(--orca-foreground) 56%, transparent);
  --work: var(--orca-primary);
  --warn: var(--orca-destructive);
  --idle: var(--orca-muted-foreground);
  --off: var(--orca-border);
  --quiet: color-mix(in srgb, var(--orca-muted-foreground) 62%, transparent);
  --line: color-mix(in srgb, var(--orca-border) 72%, transparent);
  --tint: color-mix(in srgb, var(--orca-primary) 8%, var(--orca-card));
  --alarm: color-mix(in srgb, var(--orca-destructive) 12%, var(--orca-card));
}
html, body { height: 100%; margin: 0; }
body {
  overflow: hidden;
  background: var(--orca-background);
  color: var(--orca-foreground);
  font: 12.5px/1.45 var(--orca-font-sans, system-ui, sans-serif);
  -webkit-font-smoothing: antialiased;
}
.office { height: 100%; display: flex; flex-direction: column; }
button { font: inherit; }

/* 顶部汇总：四个大数字，下面一行小字标签 */
.ticker { padding: 10px 12px 8px; border-bottom: 1px solid var(--orca-border); background: var(--orca-background); }
.stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); }
.stat { min-width: 0; padding: 0 10px; border-left: 1px solid var(--line); }
.stat:first-child { padding-left: 0; border-left: 0; }
.stat b { display: block; font-size: 26px; font-weight: 700; line-height: 1.1; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
.stat span { display: flex; align-items: center; gap: 5px; font-size: 10.5px; color: var(--orca-muted-foreground); white-space: nowrap; }
.stat i { flex: none; width: 7px; height: 7px; box-sizing: border-box; }
.t-working i { background: var(--work); border-radius: 50%; }
.t-hand i { background: var(--warn); clip-path: polygon(50% 0, 100% 100%, 0 100%); }
.t-idle i { border: 1.5px solid var(--idle); border-radius: 50%; }
.t-reclaimed i { height: 0; border-top: 2px solid var(--idle); }
.t-hand b { color: var(--warn); }
.meta {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin-top: 8px;
  font: 10.5px/1.5 var(--orca-font-mono, monospace); color: var(--orca-muted-foreground);
}
.stamp { color: var(--orca-foreground); }
.stamp.bad { color: var(--orca-destructive); }
.lane { margin-right: auto; }
.meta button {
  font: inherit; color: var(--orca-foreground); background: var(--orca-secondary); border: 1px solid var(--orca-border);
  border-radius: var(--orca-radius, 6px); padding: 1px 8px; cursor: pointer;
}
.meta button:hover { background: var(--orca-accent); }
.meta button:disabled { opacity: .5; cursor: default; }

.banner { padding: 8px 12px; border-bottom: 1px solid var(--orca-border); background: color-mix(in srgb, var(--orca-destructive) 14%, var(--orca-background)); font-size: 12px; }
.banner:empty { display: none; }
.banner strong { display: block; font-size: 13px; }

.scroll { flex: 1; min-height: 0; overflow: auto; }
/* <720px 单列：侧栏 400–600px 必须满宽一间一间竖排；720–1100 两列；>1100 三列。 */
.floor { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 12px; align-items: start; }
.empty { padding: 28px 12px; color: var(--orca-muted-foreground); text-align: center; }

/* 房间：公司 -> 房间 -> 人 的中间一层 */
.room {
  position: relative; min-width: 0;
  padding: 12px;
  background: var(--orca-card); color: var(--orca-card-foreground);
  border: 1px solid var(--orca-border); border-radius: var(--orca-radius, 8px);
}
.room.has-hand { border-color: color-mix(in srgb, var(--orca-destructive) 60%, var(--orca-border)); }
.room.has-need { border-color: color-mix(in srgb, var(--orca-destructive) 70%, var(--orca-border)); }
.room.is-leave { border-style: dashed; }
.room.is-leave .desks, .room.is-leave .hands, .room.is-leave .main-seat { opacity: .6; }

/* 一级 bot 卡片：两行网格（头像跨行，名字/状态/计数各自一格），窄到 400px 也不挤。 */
.bot-head {
  all: unset; box-sizing: border-box; display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas: "face id chev" "face state counts";
  gap: 6px 10px; align-items: center; width: 100%; cursor: pointer; text-align: left;
  border-radius: var(--orca-radius, 8px);
}
.bot-head:focus-visible { outline: 2px solid var(--orca-ring, var(--orca-primary)); outline-offset: 2px; }
.bot-head:hover .bot-name { text-decoration: underline; text-underline-offset: 2px; }
.bot-head .chev { grid-area: chev; margin: 0 2px 2px 0; }
.bot-head[aria-expanded="true"] .chev { transform: rotate(45deg); margin-bottom: 0; }
.bot-face, .seat-face {
  display: grid; place-items: center; flex: none; box-sizing: border-box; border-radius: 50%;
  font-weight: 700; color: var(--orca-primary); background: var(--tint);
  border: 1.5px solid color-mix(in srgb, var(--orca-primary) 35%, transparent);
}
.bot-face { grid-area: face; width: 30px; height: 30px; font-size: 13px; align-self: start; }
.bot-face.is-common { color: var(--orca-muted-foreground); background: var(--orca-muted); border-color: var(--orca-border); }
.bot-id { grid-area: id; min-width: 0; display: grid; gap: 1px; }
.bot-name { font-size: 14.5px; font-weight: 700; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bot-sub { font-size: 11px; color: var(--orca-muted-foreground); overflow-wrap: anywhere; }
.bot-state { grid-area: state; display: inline-flex; align-items: center; gap: 4px; font-size: 10.5px; white-space: nowrap; color: var(--orca-muted-foreground); }
.bot-state i { flex: none; width: 7px; height: 7px; box-sizing: border-box; }
.bot-state.is-work i { background: var(--work); border-radius: 50%; }
.bot-state.is-need { color: var(--orca-destructive); }
.bot-state.is-need i { background: var(--warn); clip-path: polygon(50% 0, 100% 100%, 0 100%); }
.bot-state.is-idle i { border: 1.5px solid var(--idle); border-radius: 50%; }
.bot-state.is-leave i { height: 0; border-top: 2px solid var(--idle); }
.bot-counts { grid-area: counts; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; }
.bot-count {
  padding: 0 7px; font-size: 10.5px; line-height: 1.6; white-space: nowrap;
  color: var(--orca-muted-foreground); border: 1px solid var(--line); border-radius: 999px;
  font-variant-numeric: tabular-nums;
}
.bot-count.has { color: var(--orca-foreground); border-color: color-mix(in srgb, var(--orca-primary) 40%, var(--line)); background: var(--tint); }
.bot-count.need.has { color: var(--orca-destructive); background: var(--alarm); border-color: color-mix(in srgb, var(--orca-destructive) 45%, transparent); }
.room-body { margin-top: 10px; }
.badges { display: flex; flex-wrap: wrap; gap: 5px; }
.badge {
  display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px;
  font-size: 10.5px; white-space: nowrap; color: var(--orca-muted-foreground);
  border: 1px solid var(--line); border-radius: 999px;
}
.badge b { font-weight: 650; color: var(--orca-foreground); font-variant-numeric: tabular-nums; }
.badge i { flex: none; width: 6px; height: 6px; box-sizing: border-box; }
.b-working i { background: var(--work); border-radius: 50%; }
.b-hand i { background: var(--warn); clip-path: polygon(50% 0, 100% 100%, 0 100%); }
.b-idle i { border: 1.5px solid var(--idle); border-radius: 50%; }
.badge.is-zero { opacity: .55; }
.badge.b-hand:not(.is-zero) { color: var(--orca-destructive); background: var(--alarm); border-color: color-mix(in srgb, var(--orca-destructive) 45%, transparent); }
.badge.b-hand:not(.is-zero) b { color: var(--orca-destructive); }
.tag { padding: 1px 6px; font-size: 10.5px; white-space: nowrap; color: var(--orca-muted-foreground); border: 1px dashed var(--line); border-radius: 999px; }

/* 举在房间门口的待决事项 */
.hands { display: grid; gap: 5px; margin-top: 10px; }
.hands:empty { display: none; }
.hand-chip {
  position: relative;
  padding: 5px 8px 5px 21px; font-size: 11px; line-height: 1.4;
  background: var(--alarm); border-left: 3px solid var(--orca-destructive);
  overflow-wrap: anywhere;
}
.hand-chip::before {
  content: ''; position: absolute; left: 7px; top: 9px;
  border-left: 4px solid transparent; border-right: 4px solid transparent; border-bottom: 7px solid var(--orca-destructive);
}

/* 限两行、省略号收尾。必须放在 grid 项里面的 span 上：grid 项的 display 会被 blockify，
   -webkit-box 变成 flow-root，-webkit-line-clamp 就失效，文字被硬切一半。 */
.clamp2 { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }

/* 状态 chip：员工工位、主位、详情抽屉共用 */
.chip { flex: none; font-size: 10.5px; line-height: 1.5; padding: 0 6px; border: 1px solid var(--line); border-radius: 999px; white-space: nowrap; color: var(--orca-muted-foreground); }
.chip.s-working { color: var(--orca-primary-foreground); background: var(--orca-primary); border-color: transparent; }
.chip.s-hand { color: var(--orca-destructive-foreground); background: var(--orca-destructive); border-color: transparent; }

/* 主位：bot 自己的会话。整间房最宽的一张，头像更大 */
.main-seat {
  all: unset; box-sizing: border-box; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 10px; align-items: center;
  width: 100%; margin-top: 10px; padding: 9px 10px; cursor: pointer; text-align: left;
  background: var(--tint); border: 1px solid color-mix(in srgb, var(--orca-primary) 22%, transparent); border-radius: var(--orca-radius, 8px);
}
.main-seat:hover { background: color-mix(in srgb, var(--orca-primary) 13%, var(--orca-card)); }
.seat-face { width: 38px; height: 38px; font-size: 16px; }
.seat-body { min-width: 0; display: grid; gap: 2px; }
.seat-top { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 6px; min-width: 0; }
.seat-name { min-width: 0; font-size: 13.5px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.seat-tag { flex: none; font-size: 10.5px; font-weight: 650; line-height: 1.5; padding: 0 6px; border-radius: 3px; color: var(--orca-primary-foreground); background: var(--orca-primary); }
.seat-last { font-size: 11.5px; color: var(--orca-muted-foreground); overflow-wrap: anywhere; }
.main-seat.s-hand { background: var(--alarm); border-color: color-mix(in srgb, var(--orca-destructive) 45%, transparent); }
.main-seat.s-hand .seat-last { color: var(--orca-foreground); }

/* 员工工位：任务标题 / 状态 chip / 活动或最后一句 */
.desks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-top: 10px; }
.desks:empty { display: none; }
.desk {
  all: unset; box-sizing: border-box; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 7px; align-items: start;
  min-width: 0; padding: 7px 7px 8px 6px; cursor: pointer; text-align: left;
  border: 1px solid var(--line); border-left: 3px solid var(--line); border-radius: var(--orca-radius, 6px);
}
.desk:hover { background: var(--orca-accent); }
.main-seat:focus-visible, .desk:focus-visible, .off-row:focus-visible, .off-toggle:focus-visible,
.main-seat.is-open, .desk.is-open, .off-row.is-open { outline: 2px solid var(--orca-ring, var(--orca-primary)); outline-offset: 1px; }
.desk-text { min-width: 0; display: grid; gap: 2px; }
.desk-title { font-size: 12.5px; font-weight: 650; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.desk-chip-row { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; }
.desk-when { font-size: 10px; color: var(--orca-muted-foreground); white-space: nowrap; }
.desk-line { font-size: 11px; line-height: 1.35; color: var(--orca-muted-foreground); overflow-wrap: anywhere; }
.desk.s-working { border-left-color: var(--work); }
.desk.s-hand { background: var(--alarm); border-color: color-mix(in srgb, var(--orca-destructive) 40%, var(--line)); border-left-color: var(--warn); }
.desk.s-hand .desk-line { color: var(--orca-foreground); }
.desk.s-idle .desk-title { font-weight: 600; color: var(--quiet); }
.desk.s-idle .desk-line { color: var(--quiet); }

/* 工位上的小人 */
.mini { display: block; flex: none; width: 34px; height: 38px; overflow: visible; }
.mini .chair { fill: color-mix(in srgb, var(--orca-muted-foreground) 22%, transparent); }
.mini .body, .mini .head, .mini .palm { fill: var(--idle); }
.mini .arm { fill: none; stroke: var(--idle); stroke-width: 2.6; stroke-linecap: round; }
.mini .arm-up, .mini .palm { display: none; }
.mini .desk-top { fill: var(--wall); }
.mini .key { fill: var(--off); }
.s-working .mini .body, .s-working .mini .head { fill: var(--work); }
.s-working .mini .arm { stroke: var(--work); }
.s-working .mini .key { fill: color-mix(in srgb, var(--work) 42%, transparent); }
.s-working .mini .arm-l { animation: key-l .32s ease-in-out infinite alternate; }
.s-working .mini .arm-r { animation: key-r .32s ease-in-out infinite alternate; }
.s-working .mini .k1 { animation: keycap .9s steps(1) infinite; }
.s-working .mini .k2 { animation: keycap .9s steps(1) -.3s infinite; }
.s-working .mini .k3 { animation: keycap .9s steps(1) -.6s infinite; }
.s-hand .mini .body, .s-hand .mini .head, .s-hand .mini .palm { fill: var(--warn); }
.s-hand .mini .arm { stroke: var(--warn); }
.s-hand .mini .arm-l, .s-hand .mini .arm-r { display: none; }
.s-hand .mini .arm-up, .s-hand .mini .palm { display: inline; }
.s-hand .mini .arm-up { transform-box: fill-box; transform-origin: 0% 100%; animation: wave 1.1s ease-in-out infinite alternate; }
.s-idle .mini .body, .s-idle .mini .head { fill: var(--quiet); }
.s-idle .mini .arm { stroke: var(--quiet); }
.s-idle .mini .head { transform: translateY(3px); }

@keyframes key-l { from { transform: translateY(0); } to { transform: translateY(-1.6px); } }
@keyframes key-r { from { transform: translateY(-1.6px); } to { transform: translateY(0); } }
@keyframes keycap { 0%, 33% { opacity: 1; } 34%, 100% { opacity: .3; } }
@keyframes wave { from { transform: rotate(-7deg); } to { transform: rotate(9deg); } }

/* 已下班：房间底部一行，默认折叠 */
.off-work { margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--line); }
.off-toggle {
  all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 7px; width: 100%; padding: 2px 0;
  cursor: pointer; font-size: 11px; color: var(--orca-muted-foreground);
}
.off-toggle:hover { color: var(--orca-foreground); }
.chev { flex: none; width: 5px; height: 5px; margin: 0 2px 2px 1px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); transition: transform .15s ease; }
.off-toggle[aria-expanded="true"] .chev { transform: rotate(45deg); margin-bottom: 0; }
.off-list { display: grid; gap: 1px; margin-top: 4px; }
.off-row {
  all: unset; box-sizing: border-box; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px;
  padding: 2px 4px; cursor: pointer; font-size: 10.5px; color: var(--quiet);
}
.off-row:hover { background: var(--orca-accent); }
.off-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.off-when { white-space: nowrap; }
.more { margin: 8px 0 0; font-size: 10.5px; color: var(--orca-muted-foreground); }
.more:empty { display: none; }

/* 连接诊断 */
.diag { margin: 4px 12px 16px; padding-top: 10px; border-top: 1px solid var(--orca-border); font-size: 11px; color: var(--orca-muted-foreground); }
.diag summary { cursor: pointer; color: var(--orca-foreground); font-weight: 600; }
.diag h3 { margin: 10px 0 3px; font-size: 11px; font-weight: 600; color: var(--orca-foreground); }
.diag p { margin: 2px 0; }
.diag table { width: 100%; border-collapse: collapse; font: 10.5px/1.4 var(--orca-font-mono, monospace); }
.diag td { padding: 3px 8px 3px 0; vertical-align: top; border-top: 1px solid color-mix(in srgb, var(--orca-border) 60%, transparent); }
.diag td:last-child { padding-right: 0; }
.diag .bad { color: var(--orca-destructive); }
.diag .args { word-break: break-all; }

/* 员工详情 */
.drawer {
  position: fixed; z-index: 5; inset: auto 0 0 0; max-height: 82%;
  display: flex; flex-direction: column;
  background: var(--orca-popover); color: var(--orca-popover-foreground);
  border-top: 1px solid var(--orca-border);
  transform: translateY(100%); visibility: hidden; transition: transform .18s ease;
}
.office.has-drawer .drawer { transform: none; visibility: visible; }
.drawer-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px 6px; }
.drawer-head h2 { flex: 1; margin: 0; font-size: 14px; font-weight: 650; line-height: 1.3; }
.drawer-head button { font: inherit; font-size: 16px; line-height: 1; color: inherit; background: none; border: 0; padding: 2px 6px; cursor: pointer; border-radius: var(--orca-radius, 6px); }
.drawer-head button:hover { background: var(--orca-accent); }
.drawer-body { flex: 1; min-height: 0; overflow: auto; padding: 0 12px 10px; }
.facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 3px 10px; margin: 0 0 10px; }
.facts dt { color: var(--orca-muted-foreground); }
.facts dd { margin: 0; overflow-wrap: anywhere; }
.facts dd.mono { font: 11px/1.45 var(--orca-font-mono, monospace); }
.context { margin: 0 0 10px; }
.context-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-bottom: 4px; }
.context-title { margin-right: auto; font-weight: 600; }
.context-head button, .actions button {
  font: inherit; padding: 2px 10px; cursor: pointer; border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border); background: var(--orca-secondary); color: var(--orca-secondary-foreground);
}
.context-head button:disabled, .actions button:disabled { opacity: .5; cursor: not-allowed; }
.compose[hidden] { display: none; }
.drawer textarea {
  display: block; box-sizing: border-box; width: 100%; min-height: 68px; resize: vertical;
  padding: 6px 8px; font: inherit; color: var(--orca-foreground); background: var(--orca-background);
  border: 1px solid var(--orca-input, var(--orca-border)); border-radius: var(--orca-radius, 6px);
}
.drawer textarea:focus-visible, .drawer button:focus-visible, .meta button:focus-visible, .diag summary:focus-visible { outline: 2px solid var(--orca-ring, var(--orca-primary)); outline-offset: 1px; }
.drawer textarea:disabled { opacity: .55; cursor: not-allowed; }
.actions { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.actions button.primary { background: var(--orca-primary); color: var(--orca-primary-foreground); border-color: transparent; }
.note { margin: 6px 0 0; font-size: 11px; color: var(--orca-muted-foreground); }
.note.bad { color: var(--orca-destructive); }
.reply { margin: 0; padding: 6px 8px; white-space: pre-wrap; overflow-wrap: anywhere; font: 11px/1.5 var(--orca-font-mono, monospace); background: var(--orca-muted); border-radius: var(--orca-radius, 6px); }
.reply:empty { display: none; }
.reply.is-bad { border-left: 3px solid var(--orca-destructive); }

/* 720–1100：两列；抽屉从右侧推出来 */
@media (min-width: 720px) {
  .ticker { padding: 12px 16px 10px; }
  .floor { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; padding: 16px; }
  .diag { margin: 4px 16px 20px; }
  .drawer { inset: 0 0 0 auto; width: 380px; max-height: none; border-top: 0; border-left: 1px solid var(--orca-border); transform: translateX(100%); }
  .office.has-drawer .scroll, .office.has-drawer .ticker, .office.has-drawer .banner { margin-right: 380px; }
}
/* >1100：三列 */
@media (min-width: 1100px) {
  .floor { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; padding: 18px; }
}
.room.is-common .desks { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }

@media (prefers-reduced-motion: reduce) {
  .office *, .office *::before, .office *::after { animation: none !important; transition: none !important; }
}
`
