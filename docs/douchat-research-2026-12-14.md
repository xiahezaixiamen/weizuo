# 从 Douchat 看围坐下一版能做什么

2026-12-14 · 对照 [Douchat dd5cf3e](https://github.com/thinkany-ai/douchat/tree/dd5cf3e) 和本地围坐（含本轮已实现的 12 项功能）。阅读了公开源码、测试用例和文档，未运行 Douchat 客户端或付费模型。下文的产品建议与验收场景均为围坐设计草案。

## 最值得先试的一次体验

群里聊周末去哪。你引用林序上周说的“坐地铁半小时就能到”，问“那下雨呢？”只有林序先接话。他发现你还没决定，问“要不要我私下问问阿棠有没有室内备选？”你同意后，林序只把问题发过去。阿棠回他一条建议，林序转述并注明来源。你说“周五六点再问我一次”。林序展示约定卡，你确认后，群里就停在这里。

这段体验能检验四件事：能否找到原话、能否只让合适的人开口、能否控制信息给谁、能否在约好的时间接着聊。以下按建议开发顺序排列。

## 第一批 · 让每次接话都有来由

### 1. 从旧消息直接追问

- **依据**　Douchat 的消息菜单提供复制、引用和删除，[引用会回到输入框](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/renderer/src/components/ChatPane.tsx#L1817-L1844)，[发送失败会还原草稿及引用](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/renderer/src/components/ChatPane.tsx#L1589-L1628)。它也能[搜索当前会话正文](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/store.ts#L2254-L2267)，结果最多 100 条。
- **围坐现状**　[消息操作](../web/app.js#L416)有跳回原话、收藏共识和悄悄话。[自然追问](../web/conversation.js#L96)主要在上一轮找人。记忆搜索只覆盖已进入记忆的内容。
- **建议**　消息长按或右键给出「引用追问」「复制」「私下问他」「从这里另聊」。先支持当前房间搜索，按发言人、时间、关键词过滤。结果点一下定位，再点一下引用。跨会话只带选中的原话和来源，另开分支属于围坐扩展。
- **验收**　引用 300 条以前的消息，目标角色看到原文。引用里的旧 @ 不触发点名。显式新 @ 优先于原作者。原作者离场时提示选择，不能按同名替代。更正、忘记后不重新注入被排除的旧文。公开搜索不返回私聊。

### 2. 一次模型回答可以分成几条短消息

- **依据**　Douchat [先尊重模型分隔，再按自然段拆分](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/shared/bot/messages.ts#L82-L108)，最多四条，保护结构化内容。每条有自己的消息 ID，同时[共享一次回复的标识](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/runtime.ts#L2902-L2945)。
- **围坐现状**　[发言处理](../web/app.js#L919)有延迟、语气、表情和语音，一次回答主要发一个气泡。
- **建议**　给角色增加「习惯一条说完 / 偶尔连发 / 喜欢短句」。一份回复只计一次请求、一次发言和一次关系变化。语音、表格、投票、总结默认不拆。
- **验收**　第一条出现后用户插话，剩余内容取消，不进历史、记忆或下一轮提示。每个气泡可单独引用，整组可复制。不要为模拟打字额外调用模型。

### 3. 允许问完就等，用户回答后恢复原题

- **依据**　Douchat [等待用户时只允许一位成员先开口](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/shared/bot/group.ts#L215-L219)，[保留此前任务和参与者](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/docs/group-collaboration.md#L61-L66)。
- **围坐现状**　[主持讨论](../web/app.js#L1227)按开场、成员发言、总结向下执行。主持人提出问题时，仍可能有人替用户作答。
- **建议**　主持人可提出一个必要问题，此刻停止后续请求。输入区显示「等你补充预算 · 继续原讨论 / 另起话题」。回答后沿用原题、成员、已发表观点和剩余额度。
- **验收**　用户答“500 以内”时，不重复开场，不另开一轮讨论预算。用户说“算了”或切换话题时能取消等待。暂停期间不发生模型轮询。

### 4. 把换话题和删记录分开

- **依据**　Douchat [界面分别提供清空记录和重置上下文](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/renderer/src/components/InspectorRail.tsx#L210-L219)，[测试验证重启后仍保留旧记录](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/store.test.ts#L41-L69)。
- **建议**　群里插入一条“从这里开始新话题”的分隔线。下次回答不再附带此前的原文、摘要和追问对象。单列「保留房间记忆」「这次不带长期记忆」，说明后者覆盖哪些记忆来源。搜索仍可找到旧记录。
- **验收**　之前聊过的代号不经摘要、[记忆召回](../web/library.js#L76)、主动问候或悄悄话公开背景偷偷带回。用户明确引用时只恢复所选材料。

## 第二批 · 让联系人和房间真正连起来

### 5. 角色也可以主动给你发悄悄话

- **依据**　Douchat [把群里的私人投递送进发件人的单聊，带群来源和未读数](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/runtime.ts#L3004-L3024)。[测试检查公共记录、主持控制器、其他成员、用户私聊各自能看到什么](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/runtime.test.ts#L1156-L1190)。
- **围坐现状**　[私聊和悄悄话](../web/table.js#L34)由用户进入，历史分别保存。角色不能在一次公开发言中另投递一条私信。
- **建议**　角色可向用户附送一句私信，侧栏联系人亮未读标记，点开能看见「来自日常客厅」，点来源回到当时的群聊。先让用户逐房间开启。两种历史按来源关联，别把全部私聊灌进群聊。
- **验收**　私信不出现在群聊、公开搜索、公开摘要、群日志、系统通知预览、角色摘记或备份中。格式不完整时整段拒绝公开。用户可以禁止某角色主动私信。

### 6. 告知、请教和请对方直接来找我

- **依据**　Douchat [区分仅告知与需要回应的私信](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/docs/group-collaboration.md#L54-L66)，[单聊委托还可选择只回委托人](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/runtime.ts#L1631-L1642)。
- **建议**　阿棠可以说“我能问一下林序吗？”展开预览要转述的两句话，并选「只让他知道」「问完你转告」「让他直接回我」。默认不转发整段私聊、个人附件或角色档案。只告知不新增接收者的模型调用。
- **验收**　同一件事最多转交一跳，禁止两人互相无限追问。接收人不可用时明确告知，不能悄悄换一个人看。系统确认实际送达后才显示回执。

### 7. 从聊天里建立有时间、有归属的约定

- **依据**　Douchat [能通过对话创建和去重](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/runtime.test.ts#L532-L565)，[支持单次、间隔和每周调度](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/scheduler.ts#L1-L32)，[关闭期间错过的任务在下次启动补一次](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/README.md#L114-L123)。[测试覆盖余额不足及失败重试](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/scheduler.test.ts#L42-L105)。
- **围坐现状**　[约定跟进](../web/rhythm.js#L35)从公开消息找线索，是否开口取决于空闲、作息和预算。不能据此承诺准时提醒。
- **建议**　“周五六点来问我结果”生成一张待确认卡，写清日期、上午或下午、谁来问、在哪问、是否重复。提供本机固定提醒和付费角色问候两个选择。卡片可完成、改期、暂停、取消。
- **验收**　同一句话重复发送不创建两份。完全退出后不承诺准时送达，恢复运行只补一次。超预算时能显示普通提示。Douchat [执行时取活跃话题](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/runtime.ts#L4176-L4193)，围坐建议固定原会话，删除后暂停，避免发错地方。

### 8. 角色对我的了解，要有出处和适用范围

- **依据**　Douchat [分开保存通用资料、个人关系和群内信息](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/docs/user-memory.md#L3-L44)，用稳定字段和原话保存事实，检测编辑版本冲突。模型判断仍可能出错。
- **围坐现状**　已支持原话摘记、授权和更正。最值得补的是用户能理解的入口。
- **建议**　从头像进入「他眼里的我」，每条展示原话、时间、谁能用、最近哪条回复参考过。将“用户自己说过”“角色的看法”“全房间共识”分栏。模型推测不得自动变成事实。
- **验收**　两位角色观点相反时可并存。用户纠正一项，过期版本不再参与召回。展示“提供给模型的依据”，不声称知道模型内部的真实原因。

## 第三批 · 先用现有能力做小实验

| 方向 | Douchat 可核实依据 | 围坐可以先试什么 |
|---|---|---|
| 角色入场 | [新话题仅一位角色或主持人开场](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/main/runtime.ts#L4098-L4139) | 新成员用一句话认识大家。用户先发言就取消开场，沿用主动预算和开关。 |
| 可复用的玩法 | [人设文件与技能包分开，导入不迁移个人记忆](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/docs/agent-archives.md#L1-L29) | 房间模板附带“读书会、模拟面试、圆桌复盘”的规则、节奏和结束条件，角色可换，不导入脚本或私密资料。 |
| 活动裁判 | [卧底和狼人杀属于测试场景，正式界面没有启动器](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/docs/group-collaboration.md#L149-L183) | 先试原创信息差推理活动。本地程序保管线索、计票、决定回合，角色只负责表达。真人尚未投票就等待，不能让模型替投。 |
| 分批并行 | [一次最多四个并行执行者](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/src/shared/bot/group.ts#L635-L652) | 围坐目前[一次发起全部独立回答](../web/app.js#L1290)。可限制并发，同时固定历史、记忆和角色状态，后发的人也看不到先发答案。降低瞬时压力，调用总量不会因此减少。 |
| 讨论断点 | [记录完成步骤，恢复时避免重做](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/docs/group-collaboration.md#L181-L192) | 重开后提供“已有 4 人发言，继续剩余 2 人 / 直接总结 / 结束”。已完成的不再收费，状态未知先提示。 |
| 新成员的知情范围 | [链接邀请加入的真人只看到加入后的历史](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/docs/social-chat.md#L218-L221) | 把同一思路用于 AI 入群，选「从现在开始」「只给一份背景」「允许看历史」。旧摘记和群共识也必须遵循选择。 |
| 跨模型 | [支持自带 OpenAI 或 Anthropic 兼容模型服务](https://github.com/thinkany-ai/douchat/blob/dd5cf3e/README.md#L125-L133) | 围坐现有[按角色选择 DeepSeek 两种模型](../web/app.js#L530)。扩展前先显示每次资料发往哪家、价格是否已知，并让用户逐个授权。 |

## 下一次迭代怎样判断是否有效

建议先用同一段 6 人群聊手工比较新旧版本。记录一次追问要重复粘贴几次、被问到的角色是否第一个回答、主持人等用户时还有几次收费请求、插话后是否出现过时回复。隐私测试给不同角色放入不同的虚构暗号，核对实际请求、可见记录、日志和备份，不能只看屏幕。以上是建议的验收办法，尚未对新方案做用户测试。
