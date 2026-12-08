# 办公室平面图（orca-office-panel）

把 Orca 的 bot 和会话画成一张办公室平面图：一级是 bot 卡片，点开看会话，点会话直接回复并读上下文。

- **一级**：每个 bot 一张卡片，显示当前状态、有几个进行中的会话、几个需要我；默认收起。
- **二级**：点开卡片，沿用 v0.2.0 的房间平面图（主位 + 员工工位 + 已下班折叠区）。
- **三级**：点会话打开详情，面板内只读最近 100 条转录，能直接回复，也能让 Orca 显示会话所在工作区。

只画平面图，不做状态栏条目和桌面通知。

## 安装

需要 Orca 桌面版 ≥ 1.4.248（用到 manifest v2、`ui: "html"` 面板、自定义编辑器 `frame: "isolated"`、`newFiles`、插件设置）。

```sh
orca plugin install li363920783/orca-office-panel@v0.3.0
```

首次安装会要你批准三样东西（只读）：

| 能力 | 用途 |
|---|---|
| `settings:own` | 读插件自己的三个设置 |
| `workspace:read` | `workspace.list`：看哪个工作区在等权限批准 |
| `agent:read` | `agents.list`：看哪个 agent 在等人处理 |

插件不申请 `terminal:send`，也不往任何 agent 的终端里打字。

## 两种打开方式

- **右侧边栏**：面板「办公室平面图」。
- **编辑器 tab**：标签栏 `+` →「办公室平面图」，新建一个 `.office` 文件用全宽大屏打开。

两者是同一份代码，布局只跟宽度走（房间最小宽约 340px）：

| 宽度 | 房间 |
|---|---|
| < 720px（侧栏 400–600px 属于这一档） | 单列，房间竖排、满宽，房间内工位两列 |
| 720–1100px | 两列 |
| > 1100px | 三列 |

## 设置

| 设置 | 默认 | 说明 |
|---|---|---|
| `environment` | 空 | 公司主体在另一台机器时填 environment 选择器，所有 CLI 调用都带 `--environment <值>`；留空只查本机 |
| `pollSeconds` | 10 | 刷新间隔（5–300 秒） |
| `since` | `12h` | 时间窗，数字加 `m` / `h` / `d` / `w`。只看这个时间内活跃过的工作区，已回收的工位也只统计窗内回收的 |

## 画的是什么

| 状态 | 判据 |
|---|---|
| 工作中 | `worktree ps` 里 agent 的 `state=working` |
| 举手 | bot 有 `needs_you` 的待决事项（连得到派工就举在那个员工头上，否则举在房间门口）；或宿主 API 报这个工作区在等权限 / 有 agent `blocked`、`waiting` |
| 空闲 | `state=done`，显示最后一句和干完多久 |
| 已回收 | `orchestration worker-list` 里 `terminalState=released` 且回收时间在窗内，按派工的工作区放回原房间 |

房间按「工作区挂在哪个 bot 名下」划分（`ps` 的 `bot` 字段），没归属的进公共工位区。
这只是工作区的归属，不代表是谁派的工。没有活跃员工的房间整体「休假中」。

### 一级卡片上的两个数

| 数 | 判据 |
|---|---|
| 进行中 | 该 bot 名下 `state=working` 的会话数；`blocked` / `waiting` **不算**进行中（owner 2026-12-08 拍板） |
| 需要我 | 该 bot 的 `needs_you` 待办数 + 该 bot 名下 `state=blocked` 的会话数，按会话去重（落在 blocked 会话上的待办不重复算）。**这条口径 owner 未单独拍，属暂定** |

**主位**：bot 自己的会话（home chat）排在房间最前面，是一张整宽的「主管桌」，标「主位」。
判据是 `worktree ps` 里这个 agent 的 `conversationName` 与所在工作区的 `bot` 名相同（1.4.284 实测：小崔 / 老四 / 一诺随访的 home chat 都是这样命名的）。
同一个 bot 有多个同名会话面板时，最活跃的那个当主位；认不出的（老宿主没有 `conversationName`、会话名不叫 bot 名）一律当员工，不猜。

**已下班的人**收在房间底部一行「已下班 N 人」里，默认折叠，点开才列出空工位，免得把在岗的人挤下去。

每间房最多画 24 个工位，其余只计数；顶部汇总数字不受这个上限影响。

## 派工怎么连到人

按派工回复要 `dispatchId`，而 `ps` 只给 agent 的面板。连接只用可证明的等式，连不上的不猜：

1. `worker-show` 的 `dispatch.assigneePaneKey` === `ps` 的 `agents[].paneKey`；
2. 或者：`assigneePaneKey` 的会话段（`structured-agent-session-<orcaSessionId>:<uuid>` 的前半）=== `agents[].orcaSessionId`，`ps` 里这个会话只有一个面板，**并且**这条派工的 `resource.worktreeId` === 该面板所在工作区的 `worktreeId`。

**为什么有第 2 条**：在 Orca 1.4.284（L-hermes）上把全部 24 条未回收派工逐条对比过，第 1 条 **0/24 成立**——
两者前半段相同，末尾的 uuid 不同（`assigneePaneKey` 末尾是终端面板 id，`ps` 的 `paneKey` 末尾是会话的 chat id）。
第 2 条 11/24 命中，且这 11 条的 `worktreeId` 也都对得上。写在这里免得下一个人以为是笔误。

连不上的派工（终端已退出、retained 等）列在「连接诊断」里；连不到派工的员工（bot 自己的会话等）输入框禁用并写明原因。

## 刷新

面板自己按设置里的 `pollSeconds` 定时向 worker 拉快照，不依赖推送：

- worker 每轮采集完会 `panels.post('office.changed')` 推一次，推到了面板立刻更新；推不到也不影响更新。
- 顶部的「刷新于 HH:MM:SS」每次成功拉到或收到推送都会动；拉取失败时横幅显示原因，「刷新」按钮变成「重试」。
- 面板隐藏（`visibilitychange`）时停表，回来立刻拉一次。
- worker 对面板的拉取做了节流：缓存比 `max(1.5 秒, pollSeconds / 2)` 新就直接回，不为每次拉取重跑一遍 CLI；点「刷新」带 `force` 一定重新采集。
- 推送给面板失败（面板没开、通道断了）只记日志，不会打断 worker 的轮询。
- 顶部和「连接诊断」里分开写「最后一次推送」「最后一次拉取」，推送通道通不通一眼可见。

## 会话详情、回复、上下文

点会话打开详情抽屉：

- **上下文**：自动读最近 100 条转录（`orca agent read orca_session_id:<id> --limit 100 --json`）。
  消息带角色，工具调用只留名字和状态。读失败只在这一块显示错误 + 最后一句，面板照常刷新。
- **回复**：有派工的会话走 `orchestration send --to dispatch:<id>`（v0.2.0 起就在用）；
  没有派工的 chat 会话走 `orchestration send --to orca_session_id:<id>`。
  终端型 agent 今天不收会话 ID 消息（要用终端 handle），所以只显示上下文，不显示回复入口。
  没有可寻址地址的会话同样不显示回复入口。
- **在 Orca 打开**：调 `worktree activate` 让 Orca 显示会话所在工作区。聊天 tab 目前没有 CLI
  能直接聚焦，所以还需要在 Orca 里点一下那个会话；`orca://` 深链只支持 connector 会话
  （slack / discord / linear / github / webhook），不适用于原生 chat。

发送永远只在人点击时发生；插件不会自己给任何 agent 发消息。

## 连接诊断

面板底部「连接诊断」逐条列出每次调用：参数、耗时、失败原因原样显示，以及 `hostScope`（`hostIds` / `omittedHostIds`）、`environment` 选择器、`truncated`。
任何一条失败只影响它对应的那部分显示；`worktree ps` 失败时整张图不画，直接显示「没连到服务器」和原因。

## 目录

```
orca-plugin.json      manifest v2（trusted-worker）
src/worker.ts         CLI（execFile + 参数数组，不走 shell）+ 两个只读宿主 API，轮询并 post 快照
src/model.ts          原始载荷 -> 平面图，纯函数
src/floor.ts          界面（边栏和编辑器共用）
src/style.ts          样式，全部从 --orca-* 主题变量派生
src/format.ts         时间说法
src/protocol.ts       面板 <-> worker 的契约
```

## 开发

```sh
orca plugin types .      # 生成 .orca/types
orca plugin validate .
orca plugin check .
orca plugin test .
tsc -p .
```

`.ts` 入口由 Orca 直接转译加载，没有构建步骤；仓库不带 `package.json` 和 `@types/node`。

## 许可

MIT
