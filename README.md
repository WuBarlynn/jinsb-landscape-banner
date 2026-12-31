# 横屏小横幅 · JinSB

在横屏游戏或视频顶部保留一条窄通知。0.2.1 延续 0.2.0 的默认样式，使用 **UIKit 原生液态玻璃**，将图标、标题和消息预览排成一行。短消息按内容收窄，长消息在末尾显示省略号。

![浅色横幅示意图](docs/banner.svg)

*图中仅展示位置与尺寸。0.2.1 是面向 iOS 27 的测试版，玻璃材质和触摸效果尚未在 iPhone 上实测。*

## 添加到 JinSB

在「源 / Sources」里添加以下地址。

```text
https://wubarlynn.github.io/jinsb-landscape-banner/repo.json
```

打开「日常 · 横屏小横幅」，安装「横屏小横幅」。在「插件 / Tweaks」中启用，按 JinSB 正常流程执行 Inject。更新后如仍看到旧样式，请完全退出 JinSB，重新打开并再次 Inject。

已安装 0.1.0 或 0.2.0 的用户只需刷新原来的源，更新至 0.2.1 并重新 Inject。原有高度、宽度、外观和消息预览设置继续生效。

如果 GitHub Pages 暂时无法连接，可改用[备用源](https://raw.githubusercontent.com/WuBarlynn/jinsb-landscape-banner/main/repo.json)。两个地址指向同一套文件，添加一个即可。

## 调整外观

| 设置 | 默认值 | 可选范围 |
|---|---|---|
| 高度 | 30 pt | 24–40 pt，想更容易点按可试 36 pt |
| 最大宽度 | 340 pt | 220–520 pt，同时受系统横幅宽度限制 |
| 横幅外观 | 跟随系统 | 也可固定深色或浅色 |
| 标题后的消息预览 | 开启 | 关闭后只保留第一个可见文本字段 |
| 适配信息 | 关闭 | 开启后，在 JinSB 日志中查找「横屏小横幅」 |

## 工作方式和边界

- 以 [JinSB 的脚本接口](https://github.com/34306/jinsb/blob/b112d9cbf6ee372037bc17dda60ddb2a584a76f6/source_template/README.md) 为目标。系统版本和安装条件以 [JinSB 官方说明](https://github.com/34306/jinsb) 为准。
- 仅在识别到已解锁设备上的横屏短通知时处理。竖屏、锁屏、通知列表、已识别的展开视图和系统时钟通知保留系统外观。如果无法确认方向、解锁状态或横幅宿主，插件会跳过。
- 使用 [UIGlassEffect](https://developer.apple.com/documentation/uikit/uiglasseffect) 的标准材质和系统胶囊圆角。图标与文字放在 [UIVisualEffectView](https://developer.apple.com/documentation/uikit/uivisualeffectview) 的内容区，使用系统动态文字颜色。若无法创建玻璃组件，自动改用纯色窄横幅。
- 玻璃视图不接收触摸。插件临时隐藏原横幅的子图层，保留系统手势与过渡动画。若视图层级已有蒙版，会保留原通知，以免玻璃效果失效。图标优先使用通知视图提供的图标，缺失时尝试应用图标，再回退到铃铛。
- 从界面中可见的文字控件读取内容，不读取通知请求的原始正文。脚本不联网、不写入通知文本，诊断信息不含通知内容。关闭「预览」只控制排版，系统的隐私预览设置仍应在 iOS 中管理。
- 对已识别的通知视图与容器收窄触摸区域。不同 iOS 版本的上层窗口可能继续拦截触摸。原生动画、点按、上滑、下拉和卡片外的触摸传递需要在具体机型上确认。
- 0.2.1 会在卡片存续期间每 0.35 秒重新核对当前通知的宿主、方向、解锁状态、遮罩及可见文字，不依赖额外的布局回调。若通知移入列表、被展开或不再符合条件，即撤下卡片并恢复原样；不会反复扫描全部窗口。
- 如遇异常，在「插件」中关闭本插件。正常关闭会移除卡片、恢复系统子图层与背景色。如 JinSB 意外退出，当前横幅可能暂时保留样式，待其消失后再测试。

## 真机检查

1. 在竖屏下收到一条普通通知，确认保持系统原样。进入横屏游戏，分别在左右横屏下接收新消息，确认看到单行圆角横幅。
2. 收到长消息时，试着点按小横幅、上滑关闭和下拉展开。另发一条消息，点按原横幅下半部分所在的游戏控件，检查能否操作。
3. 横幅显示时转回竖屏。锁屏、打开通知中心，再测试隐藏预览、连续两条通知和关闭插件，检查是否有文字残留。另测横幅仍显示时展开、关闭预览或进入通知中心，确认即使没有新的布局回调，也不会保留旧文字或继续收窄原通知的触摸区。
4. 在设置里开启「记录适配信息」，重新接收一条横屏通知。在 JinSB 日志中查找「已启用原生液态玻璃」或「已回退纯色」。前者表示已创建系统组件，仍需在明暗背景上检查可读性、玻璃效果和有无原通知重影。反馈时请附上机型、iOS 版本、JinSB 版本和本插件的日志行，避免分享私人通知内容。

## 开发与验证

源文件在 [source/tweaks/LandscapeBanner](source/tweaks/LandscapeBanner)。使用 Node.js 20 或更高版本，无需安装依赖。发布新版本时先修改 `package.json` 的版本号，再运行以下命令。

```sh
node tools/build.mjs
node --test
```

构建生成根目录的 `repo.json`、`icon.png` 和 `packages/` 下的版本包。提交时保留旧版本包，以便旧索引仍能下载对应文件。测试通过模拟 JinSB 和 UIKit 检查方向、触摸、还原、预览、复用、无布局回调下的状态变化和包校验，无法模拟 SpringBoard 的实际渲染。

## 参考实现

[Nanobanners](https://github.com/NepetaDev/Nanobanners/blob/78704638591b8c5b1cd8cbd581ad6d33e591fa8c/Tweak/Tweak.xm) 的单行横幅有底色和图标，高度为 34 pt。[Chhotabanner](https://github.com/yashsidhu26/chhotabanner/blob/426a1cb019a58a0a76b64ca284830a5e501ca029/Tweak/Tweak.xm) 加了方向判断，横幅背景透明。本项目用 JavaScript 独立实现横屏触发和带底色的窄横幅。识别横幅宿主时也参考了 [HorizontalIsland 的 JinSB 适配](https://github.com/hazerbvisor/haze-tweaks/blob/7b7462436c13df478c4f3dcca9a2338647ac2765a7966881265706b6d5a007a3/tweaks/HorizontalIsland/tweak.js)。
