# 轻聊 Android

轻聊的原生 Android 客户端，使用 Kotlin + Jetpack Compose（Material 3）与单 Activity 架构，不是 WebView 壳。

- 最低系统：Android 8.0（API 26）
- 目标 SDK：35
- 包名：`com.lyrnox.qingliao`
- 开发版本为 [4.0.0](../docs/4.0.md)（versionCode 400）
- 已发布版本为 [3.0.0](https://github.com/lyrnoxfan/cloudflare-anon-chat/releases/tag/android-v3.0.0)（versionCode 303）

## 构建

需要 JDK 17、Android SDK Platform 35 与 Build-Tools 35.0.0。

```bash
./gradlew :app:assembleDebug
```

产物位于 `app/build/outputs/apk/debug/app-debug.apk`。

需要与正式版并排安装时，使用 `./gradlew -Pqingliao.preview=true :app:assembleDebug`。预览包的应用 ID 为 `com.lyrnox.qingliao.preview`，本地会话独立，仍连接 `https://chat.lyrnox.com`。

常用检查：

```bash
./gradlew :app:testDebugUnitTest
./gradlew :app:lintDebug
./gradlew :app:assembleDebug
```

发布构建需要配置 `QINGLIAO_RELEASE_STORE_FILE`、`QINGLIAO_RELEASE_STORE_PASSWORD`、`QINGLIAO_RELEASE_KEY_ALIAS`、`QINGLIAO_RELEASE_KEY_PASSWORD` 与 `QINGLIAO_RELEASE_CERT_SHA256`，详见 `app/build.gradle.kts` 与 `.github/workflows/android-release.yml`。

## 后台消息提醒

在「我的 → 消息提醒」开启，Android 13 及以上还需授予通知权限。提醒默认关闭，退出或切换身份后需要重新开启。通知只显示通用文案，在锁屏上隐藏。点击后，仅当身份仍匹配且会话仍可用时才打开聊天。

- 启用后台消息提醒后，可打开定时免打扰并设置本地时间。跨午夜时段会持续到次日，起止时间相同时全天静默。系统在尝试弹出通知时判断当前时段，仍会更新未读。
- 切到后台后，当前房间的 WebSocket 最多保留约 30 秒，期间可即时提醒。
- 此后由 WorkManager 在联网时定期检查，每轮轮转最多 8 个未静音、未归档的好友或私人房间。每个房间只查最近 50 条，超过这一范围时未读数可能偏低。打开房间后会沿用原有的历史补拉流程。
- 轮询间隔至少 15 分钟，系统休眠、强行停止应用、房间授权过期等情况会延迟或中断提醒。后台不会自动重新输入口令或创建匿名身份。

### 真机回归

1. 两台设备进入同一私人房间，开启其中一台的提醒并切至后台。另一台发送两条消息，检查通知是否合并、是否隐藏正文，以及点按后能否打开对应会话并清除提醒。
2. 测试静音、归档、退出登录、拒绝通知权限。确认这些情况下不再显示对应消息通知。
3. 保持接收端在后台超过 30 秒后再次发送消息，等待系统调度一次轮询，再检查通知、未读数和历史补拉。

## 代码结构

```text
app/src/main/java/com/lyrnox/qingliao/
├── core/       # 网络、WebSocket 状态机、Room、加密存储、主题与基础组件
├── data/       # Repository 与领域模型
├── feature/    # auth / chat / contacts / home / media / call / settings
├── ui/         # AppShell、导航与路由
├── MainActivity.kt
└── QingliaoApplication.kt
```

更多项目说明见仓库根目录的 [README](../README.md) 与 [架构说明](../docs/ARCHITECTURE.md)。
