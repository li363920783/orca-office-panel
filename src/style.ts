// 平面图的样式。面板和编辑器都是 Orca 生成的页面，这里在运行时注入一份 <style>，
// 不依赖外部 CSS 文件。颜色一律从 Orca 主题变量派生（--orca-*），不写死。
export const css = `
:root {
  --wall: color-mix(in srgb, var(--orca-foreground) 56%, transparent);
  --floor-dot: color-mix(in srgb, var(--orca-border) 75%, transparent);
  --work: var(--orca-primary);
  --warn: var(--orca-destructive);
  --idle: var(--orca-muted-foreground);
  --off: var(--orca-border);
  --quiet: color-mix(in srgb, var(--orca-muted-foreground) 62%, transparent);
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

/* 顶部汇总条 */
.ticker {
  display: flex; flex-wrap: wrap; align-items: center; row-gap: 6px;
  padding: 9px 10px 8px;
  border-bottom: 1px solid var(--orca-border);
  background: var(--orca-background);
}
.tally { display: flex; align-items: baseline; gap: 5px; padding: 0 10px; border-left: 1px solid var(--orca-border); white-space: nowrap; }
.tally:first-child { padding-left: 0; border-left: 0; }
.tally b { font-size: 19px; font-weight: 650; line-height: 1; font-variant-numeric: tabular-nums; }
.tally span { font-size: 11px; color: var(--orca-muted-foreground); }
.tally i { align-self: center; width: 8px; height: 8px; box-sizing: border-box; }
.t-working i { background: var(--work); border-radius: 50%; animation: beat 1.8s ease-in-out infinite; }
.t-hand i { background: var(--warn); clip-path: polygon(50% 0, 100% 100%, 0 100%); }
.t-idle i { border: 1.5px solid var(--idle); border-radius: 50%; }
.t-reclaimed i { height: 0; border-top: 2px solid var(--idle); }
.t-hand b { color: var(--warn); }
.stamp { margin-left: auto; display: flex; align-items: center; gap: 8px; font: 10.5px var(--orca-font-mono, monospace); color: var(--orca-muted-foreground); }
.stamp button {
  font: inherit; color: var(--orca-foreground); background: var(--orca-secondary); border: 1px solid var(--orca-border);
  border-radius: var(--orca-radius, 6px); padding: 2px 8px; cursor: pointer;
}
.stamp button:hover { background: var(--orca-accent); }
.stamp button:disabled { opacity: .5; cursor: default; }

.banner { padding: 8px 10px; border-bottom: 1px solid var(--orca-border); background: color-mix(in srgb, var(--orca-destructive) 14%, var(--orca-background)); font-size: 12px; }
.banner:empty { display: none; }
.banner strong { display: block; font-size: 13px; }

.scroll { flex: 1; min-height: 0; overflow: auto; }
.floor { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; padding: 20px 10px 6px; }
.empty { padding: 28px 12px; color: var(--orca-muted-foreground); text-align: center; }

/* 房间：墙、门、门牌 */
.room {
  position: relative;
  border: 2px solid var(--wall); border-radius: 2px;
  padding: 30px 8px 10px;
  background: radial-gradient(var(--floor-dot) 1px, transparent 1.3px) 0 0 / 12px 12px, var(--orca-background);
}
.plate {
  position: absolute; top: -2px; left: 10px; transform: translateY(-50%);
  display: flex; align-items: baseline; gap: 8px; min-width: 0; max-width: calc(100% - 64px);
  padding: 3px 9px 3px 8px;
  background: var(--orca-card); color: var(--orca-card-foreground);
  border: 1px solid var(--orca-border); border-left: 3px solid var(--work);
}
.plate-name { font-size: 13px; font-weight: 650; white-space: nowrap; }
.plate-sub { flex: 0 1 auto; min-width: 0; font-size: 11px; color: var(--orca-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.plate-tag { flex: none; font-size: 10.5px; color: var(--orca-muted-foreground); border: 1px solid var(--orca-border); padding: 0 5px; white-space: nowrap; }
.door { position: absolute; top: -2px; right: 12px; width: 34px; height: 34px; }
.door path { fill: none; stroke: var(--wall); stroke-width: 1.5; }
.door .gap { fill: var(--orca-background); stroke: none; }
.door .leaf-closed { display: none; }
.hands { display: grid; gap: 5px; margin-bottom: 8px; }
.hands:empty { display: none; }
.hand-chip {
  position: relative;
  padding: 4px 8px 4px 21px; font-size: 11px; line-height: 1.35;
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-destructive) 12%, var(--orca-background));
  border-left: 3px solid var(--orca-destructive);
  overflow-wrap: anywhere;
}
.hand-chip::before {
  content: ''; position: absolute; left: 7px; top: 8px;
  border-left: 4px solid transparent; border-right: 4px solid transparent; border-bottom: 7px solid var(--orca-destructive);
}
.desks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; }
.more { margin: 6px 0 0; font-size: 11px; color: var(--orca-muted-foreground); }
.more:empty { display: none; }
.sign { display: none; }
.room.is-leave { border-style: dashed; border-color: color-mix(in srgb, var(--wall) 60%, transparent); }
.room.is-leave .plate { border-left-color: var(--idle); }
.room.is-leave .desks, .room.is-leave .hands { opacity: .55; }
.room.is-leave .door .leaf-open, .room.is-leave .door .arc { display: none; }
.room.is-leave .door .leaf-closed { display: inline; }
.room.is-leave .sign {
  display: block; position: absolute; top: 12px; right: 10px; transform: rotate(-3deg);
  padding: 1px 8px; font-size: 11px;
  color: var(--orca-muted-foreground); background: var(--orca-muted); border: 1px solid var(--orca-border);
}

/* 工位 */
.desk {
  all: unset; box-sizing: border-box; position: relative; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1px; align-content: start;
  padding: 6px 6px 7px; border-radius: var(--orca-radius, 6px); cursor: pointer; text-align: left;
}
.desk:hover { background: var(--orca-accent); }
.desk:focus-visible, .desk.is-open { outline: 2px solid var(--orca-ring, var(--orca-primary)); outline-offset: -2px; }
.scene { display: block; width: 100%; max-width: 112px; height: auto; justify-self: center; overflow: visible; }
.who { font-size: 11.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.what, .when { font-size: 10.5px; line-height: 1.35; color: var(--orca-muted-foreground); overflow-wrap: anywhere; }
.what { font-family: var(--orca-font-mono, monospace); }
/* 限两行、省略号收尾。必须放在 grid 项里面的 span 上：grid 项的 display 会被 blockify，
   -webkit-box 变成 flow-root，-webkit-line-clamp 就失效，文字被硬切一半。 */
.clamp2 { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.bubble {
  position: relative; box-sizing: border-box; justify-self: center; max-width: 100%; margin-bottom: 3px; padding: 3px 7px;
  font-size: 10.5px; line-height: 1.3;
  color: var(--orca-destructive-foreground); background: var(--orca-destructive);
  border-radius: 6px 6px 6px 2px;
}
.bubble::after { content: ''; position: absolute; left: 12px; bottom: -4px; border: 4px solid transparent; border-top-color: var(--orca-destructive); border-bottom: 0; }

.scene .chair { fill: color-mix(in srgb, var(--orca-muted-foreground) 26%, transparent); }
.scene .body, .scene .head, .scene .palm { fill: var(--idle); }
.scene .arm { fill: none; stroke: var(--idle); stroke-width: 4.2; stroke-linecap: round; }
.scene .arm-up, .scene .palm { display: none; }
.scene .desk-top { fill: var(--wall); }
.scene .desk-front { fill: color-mix(in srgb, var(--orca-muted) 85%, var(--orca-background)); stroke: var(--orca-border); stroke-width: 1; }
.scene .monitor { fill: var(--orca-muted); stroke: var(--orca-border); stroke-width: 1; }
.scene .screen { fill: color-mix(in srgb, var(--orca-muted-foreground) 16%, transparent); }
.scene .lamp { fill: var(--off); }
.scene .kbd { fill: var(--orca-border); }
.s-working .body, .s-working .head { fill: var(--work); }
.s-working .arm { stroke: var(--work); }
.s-working .screen { fill: color-mix(in srgb, var(--work) 36%, transparent); }
.s-working .lamp { fill: var(--work); }
.s-working .arm-l { animation: key-l .32s ease-in-out infinite alternate; }
.s-working .arm-r { animation: key-r .32s ease-in-out infinite alternate; }
.s-working .head { animation: nod 2.6s ease-in-out infinite; }
.s-hand .body, .s-hand .head, .s-hand .palm { fill: var(--warn); }
.s-hand .arm { stroke: var(--warn); }
.s-hand .arm-l, .s-hand .arm-r { display: none; }
.s-hand .arm-up, .s-hand .palm { display: inline; }
.s-hand .arm-up { transform-box: fill-box; transform-origin: 0% 100%; animation: wave 1.1s ease-in-out infinite alternate; }
.s-idle .body, .s-idle .head { fill: var(--quiet); }
.s-idle .arm { stroke: var(--quiet); }
.s-idle .head { transform: translateY(19px); }
.s-idle .body { transform: translateY(4px); }
.s-reclaimed .person, .s-reclaimed .arm-up, .s-reclaimed .palm { display: none; }
.s-reclaimed .chair { fill: none; stroke: var(--orca-border); stroke-dasharray: 2 3; }
.s-reclaimed .who { color: var(--orca-muted-foreground); font-weight: 500; }

@keyframes beat { 50% { opacity: .35; } }
@keyframes key-l { from { transform: translateY(0); } to { transform: translateY(-2.4px); } }
@keyframes key-r { from { transform: translateY(-2.4px); } to { transform: translateY(0); } }
@keyframes nod { 50% { transform: translateY(1.2px); } }
@keyframes wave { from { transform: rotate(-7deg); } to { transform: rotate(9deg); } }

/* 连接诊断 */
.diag { margin: 12px 10px 16px; padding-top: 10px; border-top: 1px solid var(--orca-border); font-size: 11px; color: var(--orca-muted-foreground); }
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
.chip { flex: none; font-size: 11px; padding: 1px 7px; border: 1px solid var(--orca-border); border-radius: 999px; white-space: nowrap; }
.chip.s-working { color: var(--orca-primary-foreground); background: var(--orca-primary); border-color: transparent; }
.chip.s-hand { color: var(--orca-destructive-foreground); background: var(--orca-destructive); border-color: transparent; }
.drawer-body { flex: 1; min-height: 0; overflow: auto; padding: 0 12px 10px; }
.facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 3px 10px; margin: 0 0 10px; }
.facts dt { color: var(--orca-muted-foreground); }
.facts dd { margin: 0; overflow-wrap: anywhere; }
.facts dd.mono { font: 11px/1.45 var(--orca-font-mono, monospace); }
.drawer textarea {
  display: block; box-sizing: border-box; width: 100%; min-height: 68px; resize: vertical;
  padding: 6px 8px; font: inherit; color: var(--orca-foreground); background: var(--orca-background);
  border: 1px solid var(--orca-input, var(--orca-border)); border-radius: var(--orca-radius, 6px);
}
.drawer textarea:focus-visible, .drawer button:focus-visible, .stamp button:focus-visible, .diag summary:focus-visible { outline: 2px solid var(--orca-ring, var(--orca-primary)); outline-offset: 1px; }
.drawer textarea:disabled { opacity: .55; cursor: not-allowed; }
.actions { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.actions button {
  font: inherit; padding: 4px 12px; cursor: pointer; border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border); background: var(--orca-secondary); color: var(--orca-secondary-foreground);
}
.actions button.primary { background: var(--orca-primary); color: var(--orca-primary-foreground); border-color: transparent; }
.actions button:disabled { opacity: .5; cursor: not-allowed; }
.note { margin: 6px 0 0; font-size: 11px; color: var(--orca-muted-foreground); }
.note.bad { color: var(--orca-destructive); }
.reply { margin: 8px 0 0; padding: 6px 8px; white-space: pre-wrap; overflow-wrap: anywhere; font: 11px/1.5 var(--orca-font-mono, monospace); background: var(--orca-muted); border-radius: var(--orca-radius, 6px); }
.reply:empty { display: none; }

/* 编辑器 tab 的全宽大屏：房间平铺 */
@media (min-width: 760px) {
  .ticker { padding: 11px 18px 10px; }
  .floor { grid-template-columns: repeat(auto-fill, minmax(400px, 1fr)); gap: 20px 18px; padding: 24px 18px 8px; align-items: start; }
  .room { padding: 32px 12px 12px; }
  .room.is-common { grid-column: 1 / -1; }
  .desks { grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 6px; }
  .diag { margin: 14px 18px 20px; }
  .drawer { inset: 0 0 0 auto; width: 380px; max-height: none; border-top: 0; border-left: 1px solid var(--orca-border); transform: translateX(100%); }
  .office.has-drawer .scroll { margin-right: 380px; }
}

@media (prefers-reduced-motion: reduce) {
  .office *, .office *::before, .office *::after { animation: none !important; transition: none !important; }
}
`
