# 修复与优化计划（滚动维护）

本清单来自对 `miniprogram/`（pages / components / core / shared）以及 `app.json`、`app.ts`、`project.config.json`、`sitemap.json` 的通读。
每条包含：编号、优先级、状态、定位、触发条件、修复方向。

- 状态：`- [ ]` 待办；`- [x]` 已修复（就地标记，保留编号与定位，便于追溯）。
- 编号：`P0-xx` 阻断、`P1-xx` 功能错误、`P2-xx` 体验与性能；编号只增不复用。
- 条目格式：`- [ ] 编号 | 标题 | 文件:行号 | 触发条件 | 修复方向（一句）`
- 静态校验现状：`npx tsc -p miniprogram/tsconfig.json --noEmit` 与 `node tools/lint-miniprogram.mjs` 均通过；下列条目都不属于这两类检查能发现的问题（页面路径、tabBar 图标、usingComponents、WXML 事件绑定、图标名均已核对存在）。

## P0 阻断

- [x] P0-01 | 单指拖动把"相对起点的总位移"重复累加到相机，地图瞬间滑到边界且不跟手 | miniprogram/components/ll-map/index.ts:316 | 在地图页或省份页单指拖动地图：`onTouchMove` 每次用 `t[0].clientX - r.touch.x` 的总位移去 `panBy` 已被改写过的 `r.state.camera`，而 `r.touch.x/y` 在 move 中从不更新，位移被反复叠加 | 按下时记录起始相机（或每次 move 把 `r.touch` 更新为上一帧坐标），用"起始相机 + 总位移"计算。

## P1 功能错误

- [x] P1-01 | 详情页从编辑页返回后不刷新，仍显示编辑前的数据 | miniprogram/pages/footprint/detail.ts:55 | 详情页 → 编辑足迹 → 保存 → 返回（页面只有 onLoad，没有 onShow） | 增加 onShow 重新拉取，或由编辑页保存后通知详情页刷新。
- [x] P1-02 | 省份页从编辑页/详情页返回后不刷新，统计与列表仍是旧数据 | miniprogram/pages/region/index.ts:78 | 省份页 → 记录足迹保存后返回，或进入详情删除后返回（页面只有 onLoad/onReady） | 增加 onShow 重新 load，并保留当前城市筛选。
- [x] P1-03 | "我的"页保存资料后没有同步 session 缓存，切回本页昵称/头像回退为旧值 | miniprogram/pages/me/index.ts:219 | 编辑资料保存成功或换头像 → 切到其他 tab → 切回"我的"：onShow 走 `session.ensureUser()` 命中旧缓存（首次设置头像时头像会直接消失） | 保存成功后把最新 user 写回 session（新增 `session.setUser`）。
- [x] P1-04 | 省份摘要的"首次到访"取的是列表第 5 条的日期，足迹超过 5 条时显示错误 | miniprogram/pages/map/index.ts:319 | 某省足迹多于 5 条时点选该省：列表按到访日期倒序取 5 条，`list[list.length - 1]` 是第 5 新而非最早 | 单独向服务端取最早一条（升序 pageSize 1），或在 overview 中提供省份级 firstVisitedAt。
- [x] P1-05 | 省份页列表硬上限 50 条且没有加载更多，超出部分无法查看 | miniprogram/pages/region/index.ts:48 | 某省足迹多于 50 条：服务端 pageSize 上限 50，`total` 已取到但页面未展示，也没有分页入口 | 触底分页加载，或在超出上限时给出"查看全部"入口。
- [x] P1-06 | 足迹页的年份/省份筛选项只在 onLoad 生成，之后新增的足迹筛不到 | miniprogram/pages/footprints/index.ts:70 | 首次进入足迹页时还没有足迹 → 新增一条往年足迹 → 回到足迹页，筛选栏仍只有当前年份与"全部省份" | 在 onShow 里按最新 overview 重建筛选项。
- [x] P1-07 | 地图页"查看全部 N 个足迹"跳转足迹页时没有带省份筛选 | miniprogram/pages/map/index.ts:358 | 选中省份 → 展开抽屉 → 点"查看全部 N 个足迹"，落到未筛选的全部列表 | 跳转前写入待应用筛选（参照 core/draft 的 pending 机制），并在足迹页 onShow 应用。
- [x] P1-08 | 延时 navigateBack 的定时器没有清理，页面已卸载后会多退一页 | miniprogram/pages/footprint/edit.ts:333 | 保存/删除/加载失败后的 400~800ms 内手动返回（edit.ts:90、:357 与 detail.ts:174 同样）；保存成功后未关闭离开前提示，还会误弹"还有未保存的修改" | 在 onUnload 清理定时器，保存成功后先 `disableAlertBeforeUnload`。
- [x] P1-09 | 抽屉展开时"记录足迹"仍悬浮在列表内容之上 | miniprogram/pages/map/index.wxml:85 | 在地图页展开底部抽屉 | 展开时淡出并禁用点击，收起后恢复。
- [x] P1-10 | 详情页切换公开状态后，足迹列表仍显示旧的公开图标 | miniprogram/pages/footprint/detail.ts:179 | 详情页点"公开足迹"→ 返回足迹页 | 切换后使概览缓存失效，列表按新概览重新拉取。

## P2 体验与性能优化

- [x] P2-01 | 主按钮按下态阴影仍是旧青色 rgba(18,128,154) | miniprogram/components/ll-button/index.wxss:84 | 按下任意 primary 按钮 | 换成与主色一致的 rgba(27,127,196,...)。
- [x] P2-02 | 按钮图标不跟随按钮类型着色，primary 上是深色 #10222e | miniprogram/components/ll-button/index.wxml:15 | 带 icon 的 primary/danger 按钮（详情页"编辑足迹"、ll-empty 的操作按钮） | 给 ll-icon 传 currentColor 或按 type 传色值。
- [x] P2-03 | 页面 backgroundColor 仍是旧暖色，与当前冷蓝底色不一致 | miniprogram/pages/footprints/index.json:4 | 足迹页下拉刷新露出 #F6F3EC（地图页 index.json:4 为 #F8F5EE） | 统一改为设计令牌对应的 #F7FAFD。
- [x] P2-04 | 图层只在 onReady 装载，组件 ready 事件不补装载，取不到组件时地图永久空白 | miniprogram/pages/map/index.ts:149 | onReady 时 `selectComponent('#map')` 返回 null（组件尚未注入）；省份页 region/index.ts:114 同理且未绑定 ready 事件 | 记录已装载标记，在 bind:ready 里补一次 loadLayer。
- [x] P2-05 | 云调用超时定时器在请求成功后没有清理 | miniprogram/core/api.ts:15 | 每次 `call()` 成功返回后仍留一个 15 秒定时器 | 在 finally 里 clearTimeout。
- [x] P2-06 | "我的"页每次 onShow 都重新请求最近足迹并重绘迷你地图 | miniprogram/pages/me/index.ts:158 | 每次切回"我的"tab 都会发一次 footprint list | 缓存最近列表，仅在 overview 变化时刷新。
- [x] P2-07 | 图标按钮热区只有 20px | miniprogram/pages/footprints/index.wxss:50 | 搜索清除按钮（编辑页标签删除 edit.wxss:261 同样 20px） | 用 padding 把可点击区域扩到 40px 以上。
- [x] P2-08 | 抽屉把手可拖动区域只有约 19px 高，peek 状态下很难展开 | miniprogram/components/ll-sheet/index.wxss:48 | 地图页 peek 状态下想展开省份列表，只能拖或点把手 | 加大把手上下 padding，或让标题栏也能拖动。
- [x] P2-09 | 搜索结果缺少行政区划时没有提示，保存阶段才报"缺少有效的省份信息" | miniprogram/pages/location/picker.ts:74 | 搜索并选中境外或 adcode 缺失的地点 | 选中时用 locateRegion 兜底识别，识别不到就置灰或提示。
- [x] P2-10 | 台湾省没有城市级数据，locateRegion 返回 null，地图选点落在台湾时提示"不在支持范围内" | miniprogram/core/region-locator.ts:82 | 在地图上选点或定位落在台湾省（data/regions 没有 710000） | 无城市数据时退化为省级（cityCode 取省级代码）。
- [x] P2-11 | 上传失败的照片在保存时被静默丢弃 | miniprogram/pages/footprint/edit.ts:301 | 有照片上传失败（files 中为 null）后点保存，`collect()` 直接过滤掉 | 保存前提示失败张数并提供重试，或阻止保存。
- [x] P2-12 | 非 tab 页在异步返回后未判断页面是否已卸载仍调用 setData | miniprogram/pages/footprint/edit.ts:231 | 上传/加载/保存请求返回前用户已返回上一页（省份页、详情页、选点页同样） | 回调前判断页面是否仍存活，或在 onUnload 置标记。
- [x] P2-13 | 失败时先 showToast 再 hideLoading，提示会被立即关掉 | miniprogram/pages/me/index.ts:203 | 头像上传失败或编辑页加载失败（edit.ts:89 同样）：showToast 与 showLoading 共用同一个原生提示组件 | 先 hideLoading 再 showToast，或失败时改用 showModal。
- [x] P2-14 | 地图选点被拒绝位置权限时只有一句 toast，没有去设置的入口 | miniprogram/pages/location/picker.ts:102 | 首次进入时拒绝了位置权限后点"在地图上选点" | 与地图页 onLocate 一致，改成带"去设置"的 showModal。
- [x] P2-15 | 足迹页每次切回都重新请求列表 | miniprogram/pages/footprints/index.ts:71 | 频繁切换 tab | 仅在概览对象或筛选条件变化、列表为空或上次加载失败时重新拉取。
- [x] P2-16 | ll-empty 的 preset 属性未生效，三种空状态外观完全相同 | miniprogram/components/ll-empty/index.wxml | 服务不可用 / 搜索无结果 / 尚未开始探索 | 按预设切换中心图形（光点或图标），并替换旧令牌。
- [x] P2-17 | 省份页选中城市胶囊使用深蓝，与全站选中态不一致 | miniprogram/pages/region/index.wxss:163 | 在省份页选中城市 | 改为主蓝渐变，眉标与统计数字统一配色。
- [x] P2-18 | 个人页编辑资料时昵称输入是下划线描边 | miniprogram/pages/me/index.wxss:93 | 点"编辑资料" | 改为浅色填充输入。
- [x] P2-19 | 地图页引用了未定义的 stats--glass 类 | miniprogram/pages/map/index.wxml:29 | 始终 | 移除。
- [x] P2-20 | 足迹页清除关键词时写入未声明的 this.searching | miniprogram/pages/footprints/index.ts:214 | 点搜索框的清除按钮 | 删除该死代码。
- [x] P2-21 | 地图已点亮区域与未点亮区域对比偏弱 | miniprogram/core/map/palette.ts:59 | 查看全国图 | 未探索区域更浅，已到访与详细记录的渐变加深（已用 `preview:map` 比对）。

## 已修复

- [x] FIX-01 | 画布未就绪时 loadLayer 以 0 宽高取景，地图塌缩成一个点 | miniprogram/components/ll-map/index.ts:247 | 页面 onReady 早于画布就绪时调用 loadLayer，相机缩放算成 0 | 画布就绪后按真实尺寸重新取景，并加入重试与 fail 事件。
- [x] FIX-02 | ll-icon 的 mask-image 缺少 url()，图标渲染成纯色方块 | miniprogram/components/ll-icon/index.wxml:3 | 任意使用 ll-icon 的位置 | 给 mask-image 补上 `url('{{mask}}')`。
- [x] FIX-03 | useCompilerPlugins 层级错误导致 TS 不编译 | project.config.json:23 | 开发者工具编译时 .ts 不被处理 | 把 useCompilerPlugins 移到 setting 下。
- [x] FIX-04 | region-locator 的 require 相对路径错误导致模块解析失败 | miniprogram/core/region-locator.ts:12 | 首次调用 nationalLayer() 时模块找不到 | 修正为 `require('../data/china.js')`。
- [x] FIX-05 | 个人页每次 onShow 都重新 loadLayer，重置相机并重复绘制 | miniprogram/pages/me/index.ts:101 | 频繁切换 tab | 图层只装载一次，之后只更新统计与光点。
- [x] FIX-06 | 地图页右侧控制按钮热区只有 38px | miniprogram/pages/map/index.wxss:208 | 点击定位/缩放按钮 | 放大到 44px。
- [x] FIX-07 | 省份页收到无效省份码时包围盒为无穷大，相机算成 NaN、整页空白 | miniprogram/pages/region/index.ts:87 | 传入不存在的省份码或该省无可用轮廓 | 退回全国图层并校验包围盒有效性。

## 本轮验证

- `npx tsc -p miniprogram/tsconfig.json --noEmit` 通过。
- `node tools/lint-miniprogram.mjs` 通过（7 页面 / 3 标签页 / 43 图标）。
- `npm test` 64/64 通过。
- `npm run preview:map` 已生成离线截图并人工比对地图配色。
- 未执行：开发者工具模拟器与真机走查。清单中所有条目均已标记为已修复，但都尚未在真实环境中回归确认；回归时若发现残留问题，按编号续写 `P1-xx` / `P2-xx`，不要复用旧编号。
- 待确认：地图页与足迹页的悬浮按钮、抽屉是否被原生 tabBar 遮挡。静态代码无法判定，需要在模拟器中查看；若确有遮挡，给底部偏移加上 tabBar 高度。
