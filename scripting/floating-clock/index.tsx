/**
 * 悬浮时钟 · Scripting 脚本 v1.7
 * ---------------------------------------------------------------
 * 给凌晨抢美团券用的悬浮时钟，只显示时间，不做倒计时。
 *
 *  · 悬浮窗：Scripting 3.2.2 的自定义界面画中画实测不工作，
 *    改走视频画中画：开启时把接下来几分钟的时钟画面逐帧生成
 *    MP4，再用 VideoPictureInPictureController 悬到美团上面，
 *    播放位置与校准时间对齐。样式照原「悬浮时钟」App：深灰蓝圆角窗，
 *    左上延迟、右上时间源名，中间大字时间到十分之一秒（十分位橙红），
 *    左下 60Hz，右下是校准偏移（Scripting 拿不到系统流量计数，
 *    原样式的上下行网速测不到真值，所以换成抢券更关心的校准偏移）。
 *  · 时间源：设备 / 北京时间 / 淘宝 / 天猫 / 京东 / 大麦 / 拼多多 /
 *    云闪付 / 美团（默认美团 cube.meituan.com）+ 自定义。
 *    校准方法：多次请求源的毫秒时间戳接口，偏移 = 服务器时间 −
 *    请求往返中点时刻，取低延迟样本的中位数；拿不到毫秒级时间的
 *    源直接标「暂不可用」，不拿秒级 Date 头凑假精度。
 *  · 网络延迟：照原 App 名单（阿里云 DNS / 腾讯 DNS / 大麦 / 淘宝 /
 *    京东 / 百度 / 美团 / 拼多多 / 抖音 / 哔哩哔哩）+ 自定义。
 *    优先 TCP 连接耗时（DNS 目标连 53 端口，其余 443），
 *    运行时不支持 TCP 时退回 HTTPS 请求耗时；连测 3 次取中位数。
 *  · 界面：iOS 26 原生液态玻璃（glassEffect + UIGlass.interactive），
 *    老系统退回普通毛玻璃材质。悬浮窗里渲染的是画面帧、看不到
 *    背景，所以窗内是玻璃质感的高对比样式，不是真折射。
 */

import {
  Button,
  Device,
  HStack,
  Image,
  List,
  Navigation,
  NavigationLink,
  NavigationStack,
  AVPlayerView,
  ProgressView,
  Rectangle,
  RoundedRectangle,
  Script,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useObservable,
  useRef,
  useState,
  type Color,
  type DynamicShapeStyle,
  type Material,
  type Shape,
  type ShapeStyle,
} from "scripting"

declare const UIGlass: any
declare const Storage: any
declare const Dialog: any
declare const HapticFeedback: any
declare const AVPlayer: any
declare const VideoPictureInPictureController: any
declare const SharedAudioSession: any
declare const AVAssetWriter: any
declare const AVAssetWriterInput: any
declare const MediaTime: any
declare const FileManager: any

/* ==========================================================================
 * 一、设计令牌（照截图：浅蓝紫柔和渐变底 + 玻璃卡 + 选中浅蓝描边）
 * ========================================================================== */

function cssColor(color: string): Color {
  return color as unknown as Color
}
function styleOf(color: string): ShapeStyle {
  return color as ShapeStyle
}

const PAGE_BG: DynamicShapeStyle = {
  light: {
    colors: ["#E8F2F7", "#EEF0FA", "#F3EDF6", "#EAF4EE"],
    startPoint: "topLeading",
    endPoint: "bottomTrailing",
  },
  dark: {
    colors: ["#10151D", "#14131F", "#0E1512"],
    startPoint: "topLeading",
    endPoint: "bottomTrailing",
  },
}
const CARD_EDGE: DynamicShapeStyle = {
  light: "rgba(255,255,255,0.85)",
  dark: "rgba(255,255,255,0.14)",
}
const SELECT_EDGE = cssColor("#7FB6E8")
const SELECT_FILL: DynamicShapeStyle = {
  light: "rgba(186,225,250,0.45)",
  dark: "rgba(80,150,220,0.22)",
}
const ACCENT = cssColor("#2F8FE0")
const TENTH_COLOR = cssColor("#FF5A36")
const PIP_BG = cssColor("#4A5468")
const PIP_SUB = cssColor("rgba(255,255,255,0.72)")

const R = { md: 16, lg: 22, xl: 28 } as const

function rect(cornerRadius: number): Shape {
  return { type: "rect", cornerRadius }
}
function capsule(): Shape {
  return { type: "capsule", style: "circular" }
}

const HAS_UIGLASS: boolean =
  typeof UIGlass !== "undefined" && typeof UIGlass.regular === "function"

/** 可交互液态玻璃（按钮）：按下有系统回弹/高光；不支持时退回静态玻璃 */
function glassTouch(shape: Shape = capsule()): any {
  if (!HAS_UIGLASS) return shape
  try {
    return { glass: UIGlass.regular().interactive(), shape: shape }
  } catch (e) {
    return shape
  }
}

/** 玻璃卡片底：真液态玻璃；老系统退回毛玻璃材质，视觉一致 */
function glassCard(shape: Shape, material: Material = "regularMaterial"): any {
  if (HAS_UIGLASS) {
    try {
      return { glassEffect: { glass: UIGlass.regular(), shape: shape } }
    } catch (e) {}
  }
  return { background: { style: material as ShapeStyle, shape } }
}

let lastHapticAt = 0
function tapHaptic(): void {
  const now = Date.now()
  if (now - lastHapticAt < 80) return
  lastHapticAt = now
  try {
    if (HapticFeedback && typeof HapticFeedback.lightImpact === "function")
      HapticFeedback.lightImpact()
  } catch (e) {}
}
function tap(fn: () => any): () => any {
  return () => {
    tapHaptic()
    return fn()
  }
}

function PageBackground() {
  return (
    <Rectangle
      fill={PAGE_BG as any}
      ignoresSafeArea={true}
      allowsHitTesting={false}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
    />
  )
}

/** 卡片描边层：叠在玻璃卡上，选中时是截图里那种浅蓝粗描边 */
function CardEdge({ radius, selected }: { radius: number; selected?: boolean }) {
  return (
    <RoundedRectangle
      cornerRadius={radius}
      stroke={{
        shapeStyle: selected ? SELECT_EDGE : CARD_EDGE,
        strokeStyle: { lineWidth: selected ? 2 : 1 },
      }}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      allowsHitTesting={false}
    />
  )
}

/* ==========================================================================
 * 二、数据：时间源与延迟目标
 * ========================================================================== */

type SourceDef = {
  id: string
  name: string
  badge: string
  color: string
  host: string
  urls: string[]
  custom?: boolean
}

const BUILTIN_SOURCES: SourceDef[] = [
  { id: "device", name: "设备时间", badge: "◷", color: "#F43F5E", host: "本机时钟", urls: [] },
  {
    id: "beijing",
    name: "北京时间",
    badge: "北京",
    color: "#C81E1E",
    host: "worldtimeapi.org",
    urls: [
      "https://worldtimeapi.org/api/timezone/Asia/Shanghai",
      "https://timeapi.io/api/time/current/zone?timeZone=Asia%2FShanghai",
    ],
  },
  {
    id: "taobao",
    name: "淘宝",
    badge: "淘",
    color: "#F97316",
    host: "api.m.taobao.com",
    urls: [
      "https://api.m.taobao.com/rest/api3.do?api=mtop.common.getTimestamp",
      "https://acs.m.taobao.com/gw/mtop.common.getTimestamp/",
    ],
  },
  {
    id: "tmall",
    name: "天猫",
    badge: "天猫",
    color: "#DC2626",
    host: "acs.m.taobao.com",
    urls: [
      "https://acs.m.taobao.com/gw/mtop.common.getTimestamp/",
      "https://h5api.m.tmall.com/h5/mtop.common.getTimestamp/1.0/",
    ],
  },
  {
    id: "jd",
    name: "京东",
    badge: "京",
    color: "#E1251B",
    host: "a.jd.com",
    urls: [
      "https://a.jd.com/ajax/queryServerData.html",
      "https://api.m.jd.com/client.action?functionId=serverTime&client=wh5",
    ],
  },
  {
    id: "damai",
    name: "大麦",
    badge: "麦",
    color: "#7C3AED",
    host: "mtop.damai.cn",
    urls: [
      "https://mtop.damai.cn/h5/mtop.common.getTimestamp/1.0/",
      "https://acs.m.taobao.com/gw/mtop.common.getTimestamp/",
    ],
  },
  {
    id: "pdd",
    name: "拼多多",
    badge: "拼",
    color: "#E02E24",
    host: "apiv2.pinduoduo.com",
    urls: [
      "https://apiv2.pinduoduo.com/api/server/_stm",
      "https://api.pinduoduo.com/api/server/_stm",
    ],
  },
  {
    id: "unionpay",
    name: "云闪付",
    badge: "云",
    color: "#0E7C86",
    host: "m.unionpay.com",
    urls: ["https://m.unionpay.com/mtweb/time", "https://open.unionpay.com/tjweb/api/time"],
  },
  {
    id: "meituan",
    name: "美团",
    badge: "美团",
    color: "#F5C518",
    host: "cube.meituan.com",
    urls: ["https://cube.meituan.com/ipromotion/cube/toc/component/base/getServerCurrentTime"],
  },
]

type TargetDef = {
  id: string
  name: string
  host: string
  port: number
  custom?: boolean
}

const BUILTIN_TARGETS: TargetDef[] = [
  { id: "alidns", name: "阿里云公共 DNS", host: "223.5.5.5", port: 53 },
  { id: "tencentdns", name: "腾讯公共 DNS", host: "119.29.29.29", port: 53 },
  { id: "damai", name: "大麦网", host: "mtop.damai.cn", port: 443 },
  { id: "taobao", name: "淘宝", host: "h5api.m.taobao.com", port: 443 },
  { id: "jd", name: "京东", host: "api.m.jd.com", port: 443 },
  { id: "baidu", name: "百度", host: "api.baidu.com", port: 443 },
  { id: "meituan", name: "美团", host: "lx1.meituan.net", port: 443 },
  { id: "pdd", name: "拼多多", host: "apiv2.pinduoduo.com", port: 443 },
  { id: "douyin", name: "抖音", host: "mssdk.bytedance.com", port: 443 },
  { id: "bilibili", name: "哔哩哔哩", host: "api.bilibili.com", port: 443 },
]

type SyncRecord = { offsetMs: number; at: number; rttMs: number }
type Prefs = {
  sourceId: string
  manualMs: number
  syncs: Record<string, SyncRecord>
  targetId: string
  latencies: Record<string, { ms: number; at: number }>
  customSources: SourceDef[]
  customTargets: TargetDef[]
}

const PREFS_KEY = "floatingClock.v1"

function loadPrefs(): Prefs {
  const fallback: Prefs = {
    sourceId: "meituan",
    manualMs: 0,
    syncs: {},
    targetId: "alidns",
    latencies: {},
    customSources: [],
    customTargets: [],
  }
  try {
    const raw = Storage.get(PREFS_KEY)
    if (!raw || typeof raw !== "object") return fallback
    return {
      sourceId: typeof raw.sourceId === "string" ? raw.sourceId : fallback.sourceId,
      manualMs: isFinite(raw.manualMs) ? raw.manualMs : 0,
      syncs: raw.syncs && typeof raw.syncs === "object" ? raw.syncs : {},
      targetId: typeof raw.targetId === "string" ? raw.targetId : fallback.targetId,
      latencies: raw.latencies && typeof raw.latencies === "object" ? raw.latencies : {},
      customSources: Array.isArray(raw.customSources) ? raw.customSources : [],
      customTargets: Array.isArray(raw.customTargets) ? raw.customTargets : [],
    }
  } catch (e) {
    return fallback
  }
}

function savePrefs(p: Prefs): void {
  try {
    Storage.set(PREFS_KEY, p)
  } catch (e) {}
}

/* 悬浮窗和主页预览读的实时值：模块级引用，改设置时同步更新，
 * 这样 PiP 里不用订阅整棵状态树也能拿到最新偏移/源名/延迟。 */
const LIVE = {
  offsetMs: 0, // 校准偏移 + 手动微调，显示时间 = Date.now() + offsetMs
  calibMs: 0, // 纯校准偏移（右下角显示这个）
  sourceName: "美团",
  latencyMs: -1, // -1 = 还没测
}

function nowCalibrated(): number {
  return Date.now() + LIVE.offsetMs
}

/* ==========================================================================
 * 三、时间格式化与校准
 * ========================================================================== */

function pad2(n: number): string {
  return n < 10 ? "0" + n : String(n)
}

/** HH:MM:SS. 与十分位分开返回，十分位要单独上橙红色 */
function splitTime(ts: number): { main: string; tenth: string } {
  const d = new Date(ts)
  const main =
    pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()) + "."
  return { main: main, tenth: String(Math.floor(d.getMilliseconds() / 100)) }
}

function fmtOffsetSec(ms: number): string {
  const sign = ms >= 0 ? "+" : "-"
  return sign + (Math.abs(ms) / 1000).toFixed(4) + "s"
}
function fmtOffsetMs(ms: number): string {
  const sign = ms >= 0 ? "+" : "-"
  return sign + Math.abs(ms).toFixed(1) + "ms"
}

function median(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * 从接口返回里挖毫秒级时间戳。
 * 认三种形态：13 位数字/数字串、带小数秒的 ISO 时间串、
 * 以及嵌套在 JSON 任意层级里的同类值。只到秒的时间戳不认——
 * 拿它校准误差能到半秒，比设备时钟本身还差。
 */
function extractServerTs(payload: any, depth: number): number | null {
  if (depth > 6 || payload === null || payload === undefined) return null
  const now = Date.now()
  const plausible = (ts: number) => Math.abs(ts - now) < 5 * 60 * 1000
  if (typeof payload === "number") {
    if (payload > 1e12 && payload < 3e12 && plausible(payload)) return payload
    return null
  }
  if (typeof payload === "string") {
    const text = payload.trim()
    if (/^\d{13}(\.\d+)?$/.test(text)) {
      const ts = Number(text)
      if (plausible(ts)) return ts
    }
    const iso = text.match(
      /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}\.\d+/
    )
    if (iso) {
      const ts = Date.parse(text.replace(" ", "T"))
      if (isFinite(ts) && plausible(ts)) return ts
    }
    // JSONP / 纯文本里埋的 13 位时间戳
    const buried = text.match(/\b(1[6-9]\d{11}|2\d{12})\b/)
    if (buried) {
      const ts = Number(buried[1])
      if (plausible(ts)) return ts
    }
    return null
  }
  if (Array.isArray(payload)) {
    for (let i = 0; i < payload.length; i++) {
      const hit = extractServerTs(payload[i], depth + 1)
      if (hit !== null) return hit
    }
    return null
  }
  if (typeof payload === "object") {
    // 优先看名字像时间戳的字段，避免误抓别的 13 位数字
    const keys = Object.keys(payload)
    const ranked = keys.slice().sort((a, b) => {
      const score = (k: string) =>
        /time|timestamp|server|current|now|date|stm|t$/i.test(k) ? 0 : 1
      return score(a) - score(b)
    })
    for (let i = 0; i < ranked.length; i++) {
      const hit = extractServerTs(payload[ranked[i]], depth + 1)
      if (hit !== null) return hit
    }
  }
  return null
}

async function fetchServerTsOnce(
  url: string
): Promise<{ serverTs: number; rttMs: number } | null> {
  const sep = url.indexOf("?") >= 0 ? "&" : "?"
  const bust = url + sep + "_fc=" + Date.now() + Math.floor(Math.random() * 100000)
  const t0 = Date.now()
  try {
    const resp: any = await fetch(bust, {
      headers: { Accept: "application/json, text/plain, */*" },
      timeout: 4,
    } as any)
    const t1 = Date.now()
    let payload: any = null
    try {
      payload = await resp.json()
    } catch (e) {
      try {
        payload = await resp.text()
      } catch (e2) {}
    }
    const serverTs = extractServerTs(payload, 0)
    if (serverTs === null) return null
    // 服务器时间戳是在往返途中生成的，按中点估算它对应的本机时刻
    return { serverTs: serverTs - (t0 + t1) / 2 + t1, rttMs: t1 - t0 }
  } catch (e) {
    return null
  }
}

/**
 * 校准一个时间源：依次试它的候选接口，第一个能用的连采 5 次，
 * 取延迟最低的 3 个样本的偏移中位数。
 * 返回 null = 这个源现在拿不到毫秒级时间。
 */
async function syncSource(def: SourceDef): Promise<SyncRecord | null> {
  if (def.id === "device") {
    return { offsetMs: 0, at: Date.now(), rttMs: 0 }
  }
  for (let u = 0; u < def.urls.length; u++) {
    const samples: { offsetMs: number; rttMs: number }[] = []
    for (let i = 0; i < 5; i++) {
      const hit = await fetchServerTsOnce(def.urls[u])
      if (hit) {
        samples.push({ offsetMs: hit.serverTs - Date.now(), rttMs: hit.rttMs })
      } else if (samples.length === 0) {
        break // 这个接口第一下就不通，换下一个候选
      }
    }
    if (samples.length >= 2) {
      const best = samples
        .slice()
        .sort((a, b) => a.rttMs - b.rttMs)
        .slice(0, 3)
      return {
        offsetMs: median(best.map(s => s.offsetMs)),
        at: Date.now(),
        rttMs: median(best.map(s => s.rttMs)),
      }
    }
  }
  return null
}

/* ==========================================================================
 * 四、网络延迟测量
 * ========================================================================== */

let netModulePromise: Promise<any> | null = null
function loadNetModule(): Promise<any> {
  if (!netModulePromise) {
    netModulePromise = (async () => {
      try {
        // 动态导入：老版本 Scripting 没有 node:net 时不拖垮整个脚本
        const mod: any = await import("node:net" as any)
        if (mod && typeof mod.createConnection === "function") return mod
      } catch (e) {}
      return null
    })()
  }
  return netModulePromise
}

function tcpConnectMs(net: any, host: string, port: number): Promise<number | null> {
  return new Promise(resolve => {
    const t0 = Date.now()
    let settled = false
    const done = (value: number | null) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    try {
      const socket = net.createConnection({ host: host, port: port }, () => {
        const ms = Date.now() - t0
        try {
          socket.destroy()
        } catch (e) {}
        done(ms)
      })
      socket.setTimeout(3000, () => {
        try {
          socket.destroy()
        } catch (e) {}
        done(null)
      })
      socket.on("error", () => done(null))
    } catch (e) {
      done(null)
    }
  })
}

async function httpsProbeMs(host: string): Promise<number | null> {
  const t0 = Date.now()
  try {
    await fetch("https://" + host + "/", { method: "HEAD", timeout: 4 } as any)
    return Date.now() - t0
  } catch (e) {
    // 连上了但被拒/证书问题也会抛错，耗时本身仍是参考；
    // 完全不通的（超时）不算数
    const ms = Date.now() - t0
    return ms < 3500 ? ms : null
  }
}

/** 连测 3 次取中位数；第一次带 DNS/建连预热，不计入 */
async function measureLatency(target: TargetDef): Promise<number | null> {
  const net = await loadNetModule()
  const probe = async (): Promise<number | null> => {
    if (net) {
      const ms = await tcpConnectMs(net, target.host, target.port)
      if (ms !== null) return ms
    }
    if (target.port === 53) return null // DNS 的 IP 没法用 HTTPS 探
    return httpsProbeMs(target.host)
  }
  await probe()
  const samples: number[] = []
  for (let i = 0; i < 3; i++) {
    const ms = await probe()
    if (ms !== null) samples.push(ms)
  }
  if (samples.length === 0) return null
  return Math.round(median(samples))
}

/* ==========================================================================
 * 五、悬浮窗本体（主页预览与 PiP 共用同一张脸）
 * ========================================================================== */

/** 每 10ms 检查一次，十分位变了才重渲染 */
function useTenthTick(active: boolean): number {
  const [ts, setTs] = useState<number>(nowCalibrated())
  useEffect(() => {
    if (!active) return
    let lastTenth = Math.floor(nowCalibrated() / 100)
    const timer = setInterval(() => {
      const now = nowCalibrated()
      const tenth = Math.floor(now / 100)
      if (tenth !== lastTenth) {
        lastTenth = tenth
        setTs(now)
      }
    }, 10)
    return () => clearInterval(timer)
  }, [active])
  return ts
}

/**
 * 照截图复刻的悬浮窗脸：
 * 左上延迟 / 右上源名 / 中间大字（十分位橙红）/ 左下 60Hz / 右下校准偏移。
 * width 是当前渲染宽度，字号按宽度缩放，PiP 被捏大捏小都保持比例。
 */
function ClockFace({
  width,
  ts,
  latencyMs,
  sourceName,
  calibMs,
  screenshotRef,
}: {
  width: number
  ts: number
  latencyMs: number
  sourceName: string
  calibMs: number
  screenshotRef?: any
}) {
  const time = splitTime(ts)
  const mainFont = Math.max(20, width * 0.155)
  const subFont = Math.max(11, width * 0.052)
  const pad = Math.max(10, width * 0.045)
  return (
    <ZStack
      frame={{ width: width, height: width * 0.46 }}
      background={PIP_BG}
      clipShape={rect(Math.max(14, width * 0.055))}
      screenshotRef={screenshotRef}
    >
      <VStack spacing={0} padding={pad} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack alignment="center">
          <Text
            font={subFont}
            fontWeight="medium"
            foregroundStyle={PIP_SUB}
            monospacedDigit={true}
          >
            {latencyMs >= 0 ? latencyMs + "ms" : "--ms"}
          </Text>
          <Spacer />
          <Text font={subFont} fontWeight="medium" foregroundStyle={PIP_SUB}>
            {sourceName}
          </Text>
        </HStack>
        <Spacer />
        <HStack spacing={0} alignment="center" frame={{ maxWidth: "infinity" }}>
          <Spacer />
          <Text
            font={mainFont}
            fontWeight="regular"
            foregroundStyle={cssColor("#FFFFFF")}
            monospacedDigit={true}
            lineLimit={1}
          >
            {time.main}
          </Text>
          <Text
            font={mainFont}
            fontWeight="regular"
            foregroundStyle={TENTH_COLOR}
            monospacedDigit={true}
            lineLimit={1}
          >
            {time.tenth}
          </Text>
          <Spacer />
        </HStack>
        <Spacer />
        <HStack alignment="center">
          <Text font={subFont} fontWeight="medium" foregroundStyle={PIP_SUB}>
            60Hz
          </Text>
          <Spacer />
          <Text
            font={subFont}
            fontWeight="medium"
            foregroundStyle={PIP_SUB}
            monospacedDigit={true}
          >
            {"校准 " + fmtOffsetMs(calibMs)}
          </Text>
        </HStack>
      </VStack>
      <RoundedRectangle
        cornerRadius={Math.max(14, width * 0.055)}
        stroke={{
          shapeStyle: cssColor("rgba(255,255,255,0.28)"),
          strokeStyle: { lineWidth: 1 },
        }}
        frame={{ width: width, height: width * 0.46 }}
        allowsHitTesting={false}
      />
    </ZStack>
  )
}

/** 悬浮窗生命周期状态，主页小字提示读它，方便真机排查 */
const PIP_STATE = { status: "未开启" }

/**
 * 视频悬浮窗宿主。
 * Scripting 3.2.2 的自定义界面 PiP 修饰符真机实测不工作（官方示例也弹不出），
 * 改走 3.2.2 新增的视频 PiP：开启时把接下来 2 分钟的时钟画面逐帧截图、
 * 用 AVAssetWriter 编成 MP4，再对齐校准时间播放并请求系统画中画。
 * 延迟/校准值是生成那一刻的，生成后不再刷新。
 */
const VIDEO_SECONDS = 120
const VIDEO_FPS = 10


const PIP_HOST: {
  player: any
  pip: any
  captureFrame: ((ts: number) => Promise<any>) | null
  generating: boolean
} = { player: null, pip: null, captureFrame: null, generating: false }

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function generateClockVideo(startTs: number): Promise<string> {
  const capture = PIP_HOST.captureFrame
  if (!capture) throw new Error("帧生成器未就绪")
  const first = await capture(startTs)
  if (!first) throw new Error("截图失败")
  const scale = Number(first.scale) || 1
  const width = Math.round(first.width * scale) - (Math.round(first.width * scale) % 2)
  const height = Math.round(first.height * scale) - (Math.round(first.height * scale) % 2)
  // 每次用新文件名：AVAssetWriter 写已存在的文件会直接失败（1.3 卡死留下的残文件就是坑）
  const path = String(FileManager.temporaryDirectory).replace(/\/$/, "") + "/floating-clock-" + Date.now() + ".mp4"
  const writer = new AVAssetWriter(path, "mp4")
  const videoInput = AVAssetWriterInput.video({
    width: width,
    height: height,
    codec: "h264",
    frameRate: VIDEO_FPS,
    bitRate: 1200000,
  })
  const audioInput = AVAssetWriterInput.audio({ sampleRate: 44100, channels: 1, codec: "aac" })
  try {
    ;(videoInput as any).expectsMediaDataInRealTime = false
    ;(audioInput as any).expectsMediaDataInRealTime = false
  } catch (e) {}
  writer.add(videoInput)
  writer.add(audioInput)
  if (!writer.startWriting()) {
    throw new Error("写入器启动失败 " + String(writer.status) + " " + String(writer.error ?? ""))
  }
  writer.startSession(MediaTime.zero())
  const totalFrames = VIDEO_SECONDS * VIDEO_FPS
  // 音视频必须交错写入：只喂视频不喂音频，写入器等音频等到队列满就拒绝新帧
  const silence = new Float32Array(44100)
  let audioSec = 0
  const appendAudioUpTo = async (sec: number) => {
    while (audioSec < sec && audioSec < VIDEO_SECONDS) {
      const time = MediaTime.make({ value: audioSec * 44100, timescale: 44100 })
      let ok = audioInput.appendPCMSamples(silence, 44100, 1, time)
      for (let retry = 0; !ok && retry < 50; retry++) {
        await Promise.race([audioInput.whenReady(), sleep(100)])
        ok = audioInput.appendPCMSamples(silence, 44100, 1, time)
      }
      audioSec++
    }
  }
  for (let i = 0; i < totalFrames; i++) {
    await appendAudioUpTo(Math.floor(i / VIDEO_FPS) + 1)
    const image = i === 0 ? first : await capture(startTs + i * (1000 / VIDEO_FPS))
    if (!image) throw new Error("截图失败（第 " + i + " 帧）")
    const time = MediaTime.make({ value: i, timescale: VIDEO_FPS })
    let appended = videoInput.appendVideoFrame(image, time)
    for (let retry = 0; !appended && retry < 100; retry++) {
      await Promise.race([videoInput.whenReady(), sleep(100)])
      appended = videoInput.appendVideoFrame(image, time)
    }
    if (!appended) {
      throw new Error(
        "视频帧写入卡住（第 " + i + " 帧，" + width + "x" + height + "，状态 " +
          String(writer.status) + " " + String(writer.error ?? "") + "）"
      )
    }
    if (i % 20 === 0) {
      PIP_STATE.status = "生成视频 " + Math.round((i / totalFrames) * 100) + "%"
    }
  }
  await appendAudioUpTo(VIDEO_SECONDS)
  videoInput.markAsFinished()
  audioInput.markAsFinished()
  await writer.finishWriting()
  return path
}

function VideoPipHost() {
  const pipStatus = useObservable<any>()
  const [loaded, setLoaded] = useState<boolean>(false)
  const [forgeTs, setForgeTs] = useState<number>(nowCalibrated())
  const shotRef = useRef<any>(null)
  const forgeWidth = 220

  if (!PIP_HOST.player) PIP_HOST.player = new AVPlayer()
  if (!PIP_HOST.pip) PIP_HOST.pip = new VideoPictureInPictureController()
  const player = PIP_HOST.player
  const pip = PIP_HOST.pip

  useEffect(() => {
    pip.onStateChanged = (state: string) => {
      if (state === "failedToStart") {
        PIP_STATE.status = "启动失败：" + String(pip.lastError ?? state)
      } else if (state === "didStart") {
        PIP_STATE.status = "已启动"
      } else if (state === "didStop") {
        PIP_STATE.status = "已停止"
      }
    }
    PIP_HOST.captureFrame = async (ts: number) => {
      setForgeTs(ts)
      await sleep(16)
      return shotRef.current ? shotRef.current.screenshot() : null
    }
    ;(PIP_HOST as any).setLoaded = setLoaded
    return () => {
      PIP_HOST.captureFrame = null
    }
  }, [])

  return (
    <ZStack frame={{ width: forgeWidth, height: forgeWidth * 0.46 }}>
      {/* 帧生成器：被预览盖住，生成视频时逐帧截图它 */}
      <ClockFace
        width={forgeWidth}
        ts={forgeTs}
        latencyMs={LIVE.latencyMs}
        sourceName={LIVE.sourceName}
        calibMs={LIVE.calibMs}
        screenshotRef={shotRef}
      />
      {loaded ? (
        <AVPlayerView
          player={player}
          pipStatus={pipStatus}
          renderingMode="layer"
          pictureInPictureController={pip}
          frame={{ width: forgeWidth, height: forgeWidth * 0.46 }}
        />
      ) : null}
    </ZStack>
  )
}

/** 当前选中的延迟目标，给 PiP 里的复测用 */
const CURRENT_TARGET: { current: TargetDef | null } = { current: null }

/* ==========================================================================
 * 六、通用小组件
 * ========================================================================== */

function SectionTitle({ text }: { text: string }) {
  return (
    <Text
      font="subheadline"
      fontWeight="semibold"
      foregroundStyle="label"
      frame={{ maxWidth: "infinity", alignment: "leading" }}
    >
      {text}
    </Text>
  )
}

function SourceBadge({ def, size }: { def: SourceDef; size: number }) {
  const isYellow = def.color === "#F5C518"
  return (
    <ZStack frame={{ width: size, height: size }}>
      <Rectangle fill={cssColor(def.color)} frame={{ width: size, height: size }} clipShape={rect(size * 0.28)} />
      <Text
        font={def.badge.length > 1 ? size * 0.34 : size * 0.52}
        fontWeight="bold"
        foregroundStyle={cssColor(isYellow ? "#3A2E00" : "#FFFFFF")}
        lineLimit={1}
      >
        {def.badge}
      </Text>
    </ZStack>
  )
}

/** 底部同步状态条：照截图，源 ←→ 已同步 ←→ 显示时间 */
function SyncStatusBar({ def, synced }: { def: SourceDef; synced: boolean }) {
  const ts = useTenthTick(true)
  const time = splitTime(ts)
  return (
    <ZStack frame={{ maxWidth: "infinity" }}>
      <HStack
        spacing={10}
        alignment="center"
        padding={10}
        frame={{ maxWidth: "infinity" }}
        {...glassCard(rect(R.xl))}
      >
        <VStack
          spacing={2}
          alignment="center"
          padding={{ horizontal: 14, vertical: 8 }}
          background={SELECT_FILL}
          clipShape={rect(R.lg)}
        >
          <Text font="subheadline" fontWeight="semibold" foregroundStyle="label">
            {def.name}
          </Text>
          <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
            {def.host}
          </Text>
        </VStack>
        <Spacer />
        <VStack spacing={2} alignment="center">
          <Image
            systemName={synced ? "checkmark.circle.fill" : "exclamationmark.circle.fill"}
            font="body"
            foregroundStyle={synced ? cssColor("#22A355") : cssColor("#E8912D")}
          />
          <Text font="caption2" foregroundStyle="secondaryLabel">
            {synced ? "已同步" : "未同步"}
          </Text>
        </VStack>
        <Spacer />
        <VStack
          spacing={2}
          alignment="center"
          padding={{ horizontal: 14, vertical: 8 }}
          background={
            { light: "rgba(255,205,200,0.55)", dark: "rgba(255,120,100,0.20)" } as DynamicShapeStyle
          }
          clipShape={rect(R.lg)}
        >
          <Text font="caption2" foregroundStyle="secondaryLabel">
            显示时间
          </Text>
          <Text font="subheadline" fontWeight="semibold" foregroundStyle="label" monospacedDigit={true}>
            {time.main + time.tenth}
          </Text>
        </VStack>
      </HStack>
      <CardEdge radius={R.xl} />
    </ZStack>
  )
}

/* ==========================================================================
 * 七、主页
 * ========================================================================== */

type Ctx = {
  prefs: Prefs
  sources: SourceDef[]
  targets: TargetDef[]
  source: SourceDef
  target: TargetDef
  calibMs: number
  synced: boolean
  busySourceId: string
  busyTargetId: string
  message: string
  selectSource: (def: SourceDef) => void
  refreshSource: (def: SourceDef) => void
  setManualMs: (ms: number) => void
  selectTarget: (def: TargetDef) => void
  measureAllTargets: () => void
  addCustomSource: () => void
  addCustomTarget: () => void
  removeCustomSource: (def: SourceDef) => void
  removeCustomTarget: (def: TargetDef) => void
  recordLatency: (ms: number) => void
}

function glassTintTouch(color: string, shape: Shape = capsule()): any {
  if (HAS_UIGLASS) {
    try {
      return { glassEffect: { glass: UIGlass.regular().interactive().tint(cssColor(color)), shape: shape } }
    } catch (e) {}
  }
  return { background: cssColor(color), clipShape: shape }
}

function ClockPreview({ ctx }: { ctx: Ctx }) {
  const ts = useTenthTick(true)
  const latency = ctx.prefs.latencies[ctx.target.id]
  return (
    <ClockFace
      width={Device.screen.width - 32}
      ts={ts}
      latencyMs={latency ? latency.ms : -1}
      sourceName={ctx.source.name}
      calibMs={ctx.calibMs}
    />
  )
}

function PipToggleButton({ togglePip }: { togglePip: () => Promise<boolean> }) {
  const [on, setOn] = useState<boolean>(false)
  return (
    <Button
      buttonStyle="plain"
      action={tap(async () => setOn(await togglePip()))}
      accessibilityLabel={on ? "关闭悬浮窗" : "开启悬浮窗"}
    >
      <HStack
        spacing={8}
        alignment="center"
        frame={{ maxWidth: "infinity", height: 58 }}
        contentShape={capsule()}
        {...glassTintTouch(on ? "#E5484D" : "#2F8FE0")}
      >
        <Spacer />
        <Image
          systemName={on ? "pip.exit" : "pip.enter"}
          font="body"
          fontWeight="semibold"
          foregroundStyle={cssColor("#FFFFFF")}
        />
        <Text font="headline" fontWeight="semibold" foregroundStyle={cssColor("#FFFFFF")}>
          {on ? "关闭悬浮窗" : "开启悬浮窗"}
        </Text>
        <Spacer />
      </HStack>
    </Button>
  )
}

function PipStatusText() {
  const [status, setStatus] = useState<string>(PIP_STATE.status)
  useEffect(() => {
    const timer = setInterval(() => {
      if (PIP_STATE.status !== status) setStatus(PIP_STATE.status)
    }, 400)
    return () => clearInterval(timer)
  }, [status])
  return (
    <Text
      font="caption"
      foregroundStyle="tertiaryLabel"
      frame={{ maxWidth: "infinity", alignment: "center" }}
    >
      {"悬浮窗状态：" + status + " · 环境 " + String((Script as any).env || "?")}
    </Text>
  )
}

function HomeScreen({
  ctx,
  togglePip,
  syncAndMeasure,
  busyAll,
}: {
  ctx: Ctx
  togglePip: () => Promise<boolean>
  syncAndMeasure: () => void
  busyAll: boolean
}) {
  const syncRecord = ctx.prefs.syncs[ctx.source.id]
  const latency = ctx.prefs.latencies[ctx.target.id]

  return (
    <List
      listStyle="plain"
      navigationTitle="悬浮时钟"
      navigationBarTitleDisplayMode="inline"
      toolbar={{
        topBarTrailing: (
          <Button buttonStyle="plain" action={tap(() => Script.exit())} accessibilityLabel="关闭">
            <HStack frame={{ width: 38, height: 38 }} alignment="center" contentShape={capsule()} glassEffect={glassTouch()}>
              <Image systemName="xmark" font="subheadline" fontWeight="semibold" foregroundStyle="label" />
            </HStack>
          </Button>
        ),
      }}
      background={PAGE_BG}
    >
      <VStack
        spacing={16}
        padding={{ horizontal: 16, top: 8, bottom: 36 }}
        frame={{ maxWidth: "infinity" }}
        listRowInsets={0}
        listRowSeparator="hidden"
        listRowBackground={<Rectangle fill="clear" />}
      >
          <ZStack>
            <VideoPipHost />
            <ClockPreview ctx={ctx} />
          </ZStack>

          <PipToggleButton togglePip={togglePip} />
          <PipStatusText />

          <Button buttonStyle="plain" action={tap(syncAndMeasure)} accessibilityLabel="重新同步并测延迟">
            <HStack
              spacing={8}
              alignment="center"
              frame={{ maxWidth: "infinity", height: 50 }}
              contentShape={capsule()}
              glassEffect={glassTouch()}
            >
              <Spacer />
              {busyAll ? (
                <ProgressView />
              ) : (
                <Image systemName="arrow.triangle.2.circlepath" font="body" fontWeight="semibold" foregroundStyle={ACCENT} />
              )}
              <Text font="body" fontWeight="medium" foregroundStyle="label">
                {busyAll ? "同步中…" : "重新同步" + ctx.source.name + "时间并测延迟"}
              </Text>
              <Spacer />
            </HStack>
          </Button>

          {ctx.message ? (
            <Text font="footnote" foregroundStyle={cssColor("#C2410C")} frame={{ maxWidth: "infinity", alignment: "center" }}>
              {ctx.message}
            </Text>
          ) : null}

          <HStack spacing={12} alignment="center" frame={{ maxWidth: "infinity" }}>
            <NavigationLink destination={<SourceScreen ctx={ctx} />} buttonStyle="plain">
              <ZStack frame={{ maxWidth: "infinity" }}>
                <VStack
                  spacing={6}
                  alignment="leading"
                  padding={16}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  {...glassCard(rect(R.lg))}
                >
                  <HStack spacing={8} alignment="center">
                    <SourceBadge def={ctx.source} size={30} />
                    <Text font="headline" fontWeight="semibold" foregroundStyle="label">
                      时间源
                    </Text>
                    <Spacer />
                    <Image systemName="chevron.right" font="caption" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
                  </HStack>
                  <Text font="subheadline" foregroundStyle="label">
                    {ctx.source.name}
                  </Text>
                  <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit={true}>
                    {syncRecord
                      ? "已校准 " + fmtOffsetSec(syncRecord.offsetMs)
                      : ctx.source.id === "device"
                        ? "设备时间"
                        : "尚未同步"}
                  </Text>
                </VStack>
                <CardEdge radius={R.lg} />
              </ZStack>
            </NavigationLink>

            <NavigationLink destination={<LatencyScreen ctx={ctx} />} buttonStyle="plain">
              <ZStack frame={{ maxWidth: "infinity" }}>
                <VStack
                  spacing={6}
                  alignment="leading"
                  padding={16}
                  frame={{ maxWidth: "infinity", alignment: "leading" }}
                  {...glassCard(rect(R.lg))}
                >
                  <HStack spacing={8} alignment="center">
                    <ZStack frame={{ width: 30, height: 30 }}>
                      <Rectangle fill={cssColor("#22A355")} frame={{ width: 30, height: 30 }} clipShape={rect(9)} />
                      <Image systemName="antenna.radiowaves.left.and.right" font="caption" fontWeight="bold" foregroundStyle={cssColor("#FFFFFF")} />
                    </ZStack>
                    <Text font="headline" fontWeight="semibold" foregroundStyle="label">
                      网络延迟
                    </Text>
                    <Spacer />
                    <Image systemName="chevron.right" font="caption" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
                  </HStack>
                  <Text font="subheadline" foregroundStyle="label" lineLimit={1}>
                    {ctx.target.name}
                  </Text>
                  <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit={true}>
                    {latency ? latency.ms + "ms · " + ctx.target.host : "尚未测速"}
                  </Text>
                </VStack>
                <CardEdge radius={R.lg} />
              </ZStack>
            </NavigationLink>
          </HStack>

          <SyncStatusBar def={ctx.source} synced={ctx.synced} />

          <Text font="footnote" foregroundStyle="secondaryLabel" frame={{ maxWidth: "infinity", alignment: "leading" }}>
            {"点开启后会先生成接下来 2 分钟的时钟视频，生成完自动弹出悬浮窗，再切到美团即可，可拖动、双指捏合缩放。视频播完（2 分钟）后重新点开启。手动微调当前 " +
              fmtOffsetMs(ctx.prefs.manualMs) +
              "，在「时间源」页里调整。"}
          </Text>
      </VStack>
    </List>
  )
}

/* ==========================================================================
 * 八、时间源页（照截图：手动微调 + 两列玻璃卡 + 底部状态条）
 * ========================================================================== */

function SourceCard({
  ctx,
  def,
  ts,
}: {
  ctx: Ctx
  def: SourceDef
  ts: number
}) {
  const selected = ctx.prefs.sourceId === def.id
  const record = ctx.prefs.syncs[def.id]
  const busy = ctx.busySourceId === def.id
  const cardTs = Date.now() + (record ? record.offsetMs : 0)
  const time = splitTime(cardTs)
  return (
    <Button buttonStyle="plain" action={tap(() => ctx.selectSource(def))} accessibilityLabel={"选择" + def.name}>
      <ZStack frame={{ maxWidth: "infinity" }}>
        <VStack
          spacing={5}
          alignment="leading"
          padding={14}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
          {...glassCard(rect(R.lg))}
          background={selected ? SELECT_FILL : undefined}
        >
          <HStack spacing={8} alignment="center">
            <SourceBadge def={def} size={32} />
            <Text font="headline" fontWeight="semibold" foregroundStyle="label" lineLimit={1}>
              {def.name}
            </Text>
            <Spacer />
            {def.id !== "device" ? (
              <Button buttonStyle="plain" action={tap(() => ctx.refreshSource(def))} accessibilityLabel={"刷新" + def.name}>
                <ZStack frame={{ width: 30, height: 30 }}>
                  <Rectangle fill={cssColor("rgba(120,160,200,0.16)")} frame={{ width: 30, height: 30 }} clipShape={capsule()} />
                  {busy ? (
                    <ProgressView />
                  ) : (
                    <Image systemName="arrow.clockwise" font="caption" fontWeight="semibold" foregroundStyle={ACCENT} />
                  )}
                </ZStack>
              </Button>
            ) : null}
          </HStack>
          <Text font="title3" fontWeight="medium" foregroundStyle="label" monospacedDigit={true}>
            {time.main + time.tenth}
          </Text>
          <Text font="caption" foregroundStyle={ACCENT} monospacedDigit={true} lineLimit={1}>
            {busy
              ? "同步中…"
              : def.id === "device"
                ? "设备时间"
                : record
                  ? "已校准:" + fmtOffsetSec(record.offsetMs)
                  : "未同步 · 点按校准"}
          </Text>
          {def.custom ? (
            <Button buttonStyle="plain" action={tap(() => ctx.removeCustomSource(def))} accessibilityLabel={"删除" + def.name}>
              <HStack spacing={4} alignment="center">
                <Image systemName="trash" font="caption2" foregroundStyle={cssColor("#E5484D")} />
                <Text font="caption2" foregroundStyle={cssColor("#E5484D")}>
                  删除
                </Text>
              </HStack>
            </Button>
          ) : null}
        </VStack>
        <CardEdge radius={R.lg} selected={selected} />
      </ZStack>
    </Button>
  )
}

function SourceScreen({ ctx }: { ctx: Ctx }) {
  const ts = useTenthTick(true)
  const [step, setStep] = useState<number>(10)
  const rows: SourceDef[][] = []
  for (let i = 0; i < ctx.sources.length; i += 2) {
    rows.push(ctx.sources.slice(i, i + 2))
  }

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTitle="时间源"
      navigationBarTitleDisplayMode="inline"
    >
      <PageBackground />
      <ScrollView>
        <VStack spacing={14} padding={{ horizontal: 16, top: 8, bottom: 36 }} frame={{ maxWidth: "infinity" }}>
          <SectionTitle text="手动调整时间" />
          <ZStack frame={{ maxWidth: "infinity" }}>
            <VStack spacing={12} padding={16} frame={{ maxWidth: "infinity" }} {...glassCard(rect(R.lg))}>
              <HStack spacing={10} alignment="center">
                <VStack spacing={2} alignment="leading">
                  <Text font="body" foregroundStyle="label">
                    手动微调
                  </Text>
                  <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit={true}>
                    {"当前 " + fmtOffsetMs(ctx.prefs.manualMs)}
                  </Text>
                </VStack>
                <Spacer />
                <Button
                  buttonStyle="plain"
                  action={tap(() => ctx.setManualMs(ctx.prefs.manualMs - step))}
                  accessibilityLabel="微调减少"
                >
                  <HStack frame={{ width: 52, height: 40 }} alignment="center" contentShape={capsule()} glassEffect={glassTouch()}>
                    <Image systemName="minus" font="body" fontWeight="semibold" foregroundStyle="label" />
                  </HStack>
                </Button>
                <Button
                  buttonStyle="plain"
                  action={tap(() => ctx.setManualMs(ctx.prefs.manualMs + step))}
                  accessibilityLabel="微调增加"
                >
                  <HStack frame={{ width: 52, height: 40 }} alignment="center" contentShape={capsule()} glassEffect={glassTouch()}>
                    <Image systemName="plus" font="body" fontWeight="semibold" foregroundStyle="label" />
                  </HStack>
                </Button>
              </HStack>
              <HStack spacing={8} alignment="center">
                {[1, 10, 50].map(value => (
                  <Button
                    key={value}
                    buttonStyle="plain"
                    action={tap(() => setStep(value))}
                    accessibilityLabel={"步进" + value + "毫秒"}
                  >
                    <HStack
                      padding={{ horizontal: 14, vertical: 7 }}
                      background={step === value ? ACCENT : cssColor("rgba(120,130,150,0.16)")}
                      clipShape={capsule()}
                      contentShape={capsule()}
                    >
                      <Text
                        font="caption"
                        fontWeight="semibold"
                        foregroundStyle={step === value ? cssColor("#FFFFFF") : "secondaryLabel"}
                      >
                        {value + "ms"}
                      </Text>
                    </HStack>
                  </Button>
                ))}
                <Spacer />
                <Button buttonStyle="plain" action={tap(() => ctx.setManualMs(0))} accessibilityLabel="微调归零">
                  <Text font="caption" fontWeight="medium" foregroundStyle={ACCENT}>
                    归零
                  </Text>
                </Button>
              </HStack>
            </VStack>
            <CardEdge radius={R.lg} />
          </ZStack>

          <SectionTitle text="选择时间源" />
          {rows.map((row, rowIndex) => (
            <HStack key={rowIndex} spacing={12} alignment="center" frame={{ maxWidth: "infinity" }}>
              {row.map(def => (
                <SourceCard key={def.id} ctx={ctx} def={def} ts={ts} />
              ))}
              {row.length === 1 ? (
                <Button buttonStyle="plain" action={tap(ctx.addCustomSource)} accessibilityLabel="添加自定义时间源">
                  <ZStack frame={{ maxWidth: "infinity" }}>
                    <VStack
                      spacing={6}
                      alignment="center"
                      padding={14}
                      frame={{ maxWidth: "infinity", minHeight: 108 }}
                      {...glassCard(rect(R.lg))}
                    >
                      <Spacer />
                      <Image systemName="plus" font="title2" fontWeight="light" foregroundStyle="tertiaryLabel" />
                      <Text font="caption" foregroundStyle="tertiaryLabel">
                        自定义时间源
                      </Text>
                      <Spacer />
                    </VStack>
                    <CardEdge radius={R.lg} />
                  </ZStack>
                </Button>
              ) : null}
            </HStack>
          ))}
          {ctx.sources.length % 2 === 0 ? (
            <Button buttonStyle="plain" action={tap(ctx.addCustomSource)} accessibilityLabel="添加自定义时间源">
              <ZStack frame={{ maxWidth: "infinity" }}>
                <HStack
                  spacing={8}
                  alignment="center"
                  padding={16}
                  frame={{ maxWidth: "infinity" }}
                  {...glassCard(rect(R.lg))}
                >
                  <Spacer />
                  <Image systemName="plus" font="body" fontWeight="semibold" foregroundStyle="secondaryLabel" />
                  <Text font="body" foregroundStyle="secondaryLabel">
                    自定义时间源
                  </Text>
                  <Spacer />
                </HStack>
                <CardEdge radius={R.lg} />
              </ZStack>
            </Button>
          ) : null}

          {ctx.message ? (
            <Text font="footnote" foregroundStyle={cssColor("#C2410C")} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              {ctx.message}
            </Text>
          ) : null}

          <SyncStatusBar def={ctx.source} synced={ctx.synced} />
          <Text font="footnote" foregroundStyle="secondaryLabel" frame={{ maxWidth: "infinity", alignment: "leading" }}>
            校准时连采多次服务器毫秒时间戳，取低延迟样本的中位数。某个源标「未同步」且刷新失败，说明它的接口现在拿不到毫秒级时间，换一个源或稍后再试。
          </Text>
        </VStack>
      </ScrollView>
    </ZStack>
  )
}

/* ==========================================================================
 * 九、网络延迟页（照截图：玻璃列表 + 选中高亮 + 右下添加）
 * ========================================================================== */

function LatencyScreen({ ctx }: { ctx: Ctx }) {
  const measuringAll = ctx.busyTargetId === "__all__"
  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTitle="网络延迟"
      navigationBarTitleDisplayMode="inline"
      toolbar={{
        topBarTrailing: (
          <Button buttonStyle="plain" action={tap(ctx.measureAllTargets)} accessibilityLabel="全部测速">
            <HStack
              spacing={5}
              alignment="center"
              padding={{ horizontal: 13, vertical: 8 }}
              contentShape={capsule()}
              glassEffect={glassTouch()}
            >
              {measuringAll ? (
                <ProgressView />
              ) : (
                <Image systemName="bolt.fill" font="caption" fontWeight="semibold" foregroundStyle={ACCENT} />
              )}
              <Text font="subheadline" fontWeight="medium" foregroundStyle="label">
                全部测速
              </Text>
            </HStack>
          </Button>
        ),
      }}
    >
      <PageBackground />
      <ScrollView>
        <VStack spacing={12} padding={{ horizontal: 16, top: 8, bottom: 36 }} frame={{ maxWidth: "infinity" }}>
          <Text font="body" fontWeight="medium" foregroundStyle="label" frame={{ maxWidth: "infinity", alignment: "leading" }}>
            请选择测量网络延迟的地址
          </Text>
          {ctx.targets.map(def => {
            const selected = ctx.prefs.targetId === def.id
            const record = ctx.prefs.latencies[def.id]
            const busy = ctx.busyTargetId === def.id || measuringAll
            return (
              <Button key={def.id} buttonStyle="plain" action={tap(() => ctx.selectTarget(def))} accessibilityLabel={"选择" + def.name}>
                <ZStack frame={{ maxWidth: "infinity" }}>
                  <HStack
                    spacing={10}
                    alignment="center"
                    padding={{ horizontal: 18, vertical: 15 }}
                    frame={{ maxWidth: "infinity" }}
                    {...glassCard(rect(R.lg))}
                    background={selected ? SELECT_FILL : undefined}
                  >
                    <VStack spacing={3} alignment="leading">
                      <Text font="body" foregroundStyle="label">
                        {def.name}
                      </Text>
                      <Text font="subheadline" foregroundStyle="secondaryLabel" monospacedDigit={true}>
                        {def.host}
                      </Text>
                    </VStack>
                    <Spacer />
                    {def.custom ? (
                      <Button buttonStyle="plain" action={tap(() => ctx.removeCustomTarget(def))} accessibilityLabel={"删除" + def.name}>
                        <Image systemName="trash" font="subheadline" foregroundStyle={cssColor("#E5484D")} />
                      </Button>
                    ) : null}
                    {busy ? (
                      <ProgressView />
                    ) : (
                      <Text
                        font="body"
                        fontWeight="medium"
                        foregroundStyle={record ? ACCENT : "tertiaryLabel"}
                        monospacedDigit={true}
                      >
                        {record ? record.ms + "ms" : "—"}
                      </Text>
                    )}
                  </HStack>
                  <CardEdge radius={R.lg} selected={selected} />
                </ZStack>
              </Button>
            )
          })}

          <HStack frame={{ maxWidth: "infinity" }}>
            <Spacer />
            <Button buttonStyle="plain" action={tap(ctx.addCustomTarget)} accessibilityLabel="添加自定义测速地址">
              <HStack
                frame={{ width: 58, height: 58 }}
                alignment="center"
                contentShape={capsule()}
                {...glassTintTouch("#2F8FE0")}
              >
                <Image systemName="plus" font="title3" fontWeight="semibold" foregroundStyle={cssColor("#FFFFFF")} />
              </HStack>
            </Button>
          </HStack>

          {ctx.message ? (
            <Text font="footnote" foregroundStyle={cssColor("#C2410C")} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              {ctx.message}
            </Text>
          ) : null}
          <Text font="footnote" foregroundStyle="secondaryLabel" frame={{ maxWidth: "infinity", alignment: "leading" }}>
            延迟为 TCP 连接耗时（DNS 地址连 53 端口，其余连 443 端口），连测 3 次取中位数；悬浮窗左上角显示生成视频那一刻选中地址的延迟。
          </Text>
        </VStack>
      </ScrollView>
    </ZStack>
  )
}

/* ==========================================================================
 * 十、App 状态与入口
 * ========================================================================== */

function App() {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs())
  const [busySourceId, setBusySourceId] = useState<string>("")
  const [busyTargetId, setBusyTargetId] = useState<string>("")
  const [busyAll, setBusyAll] = useState<boolean>(false)
  const [message, setMessage] = useState<string>("")
  const pipOnRef = useRef<boolean>(false)
  const prefsRef = useRef<Prefs>(prefs)
  prefsRef.current = prefs

  const sources = BUILTIN_SOURCES.concat(prefs.customSources)
  const targets = BUILTIN_TARGETS.concat(prefs.customTargets)
  const source =
    sources.filter(s => s.id === prefs.sourceId)[0] ||
    sources.filter(s => s.id === "meituan")[0]
  const target =
    targets.filter(t => t.id === prefs.targetId)[0] || targets[0]
  const record = prefs.syncs[source.id]
  const calibMs = source.id === "device" ? 0 : record ? record.offsetMs : 0
  const synced = source.id === "device" || !!record

  // 实时值同步给悬浮窗/预览
  LIVE.offsetMs = calibMs + prefs.manualMs
  LIVE.calibMs = calibMs
  LIVE.sourceName = source.name
  const latencyRecord = prefs.latencies[target.id]
  if (latencyRecord) LIVE.latencyMs = latencyRecord.ms
  CURRENT_TARGET.current = target

  const updatePrefs = (patch: Partial<Prefs>) => {
    const next = Object.assign({}, prefsRef.current, patch)
    prefsRef.current = next
    setPrefs(next)
    savePrefs(next)
  }

  const runSync = async (def: SourceDef): Promise<boolean> => {
    if (busySourceId) return false
    setBusySourceId(def.id)
    setMessage("")
    try {
      const result = await syncSource(def)
      if (!result) {
        setMessage(def.name + "现在拿不到毫秒级时间，已保持原校准。换个源或稍后再刷新。")
        return false
      }
      const syncs = Object.assign({}, prefsRef.current.syncs)
      syncs[def.id] = result
      updatePrefs({ syncs: syncs })
      setMessage("")
      return true
    } finally {
      setBusySourceId("")
    }
  }

  const runMeasure = async (def: TargetDef): Promise<boolean> => {
    const ms = await measureLatency(def)
    if (ms === null) {
      setMessage(def.name + "（" + def.host + "）测速失败，检查网络或换一个地址。")
      return false
    }
    const latencies = Object.assign({}, prefsRef.current.latencies)
    latencies[def.id] = { ms: ms, at: Date.now() }
    updatePrefs({ latencies: latencies })
    if (prefsRef.current.targetId === def.id) LIVE.latencyMs = ms
    setMessage("")
    return true
  }

  const syncAndMeasure = async () => {
    if (busyAll) return
    setBusyAll(true)
    try {
      await runSync(source)
      await runMeasure(target)
    } finally {
      setBusyAll(false)
    }
  }

  // 打开脚本先自动校准当前源 + 测一次延迟，抢券时不用再点
  useEffect(() => {
    const stale = !record || Date.now() - record.at > 10 * 60 * 1000
    if (source.id !== "device" && stale) {
      void runSync(source)
    }
    void runMeasure(target)
  }, [])

  const togglePip = async (): Promise<boolean> => {
    if (pipOnRef.current) {
      pipOnRef.current = false
      try {
        PIP_HOST.pip?.stop()
        PIP_HOST.player?.pause()
      } catch (e) {}
      PIP_STATE.status = "已关闭"
      return false
    }
    if (PIP_HOST.generating) return false
    // 先校准再生成，帧里的时间才是准的
    if (source.id !== "device" && (!record || Date.now() - record.at > 10 * 60 * 1000)) {
      PIP_STATE.status = "同步时间中…"
      await runSync(source)
    }
    PIP_HOST.generating = true
    try {
      await SharedAudioSession.setCategory("playback", ["mixWithOthers"])
      await SharedAudioSession.setActive(true)
      // 视频从 15 秒后的整十分之一秒开始，生成耗时再长也能靠 seek 对齐
      const startTs = Math.ceil((nowCalibrated() + 15000) / 100) * 100
      PIP_STATE.status = "生成视频 0%"
      const path = await generateClockVideo(startTs)
      const player = PIP_HOST.player
      const pip = PIP_HOST.pip
      if (!player.setSource(path)) throw new Error("视频加载失败")
      ;(PIP_HOST as any).setLoaded?.(true)
      player.volume = 0
      // 对齐：播放位置 = 校准现在 − 视频起始时刻
      player.currentTime = Math.max(0, (nowCalibrated() - startTs) / 1000)
      player.play()
      PIP_STATE.status = "启动中…"
      // 等系统认为可以 PiP 再请求，最多等 3 秒
      for (let i = 0; i < 30 && !pip.isPossible; i++) await sleep(100)
      if (!pip.start()) {
        PIP_STATE.status = "启动失败：" + String(pip.lastError ?? "系统未接住")
        return false
      }
      pipOnRef.current = true
      return true
    } catch (error) {
      PIP_STATE.status = "出错：" + String(error)
      return false
    } finally {
      PIP_HOST.generating = false
    }
  }

  const ctx: Ctx = {
    prefs: prefs,
    sources: sources,
    targets: targets,
    source: source,
    target: target,
    calibMs: calibMs,
    synced: synced,
    busySourceId: busySourceId,
    busyTargetId: busyTargetId,
    message: message,
    selectSource: (def: SourceDef) => {
      updatePrefs({ sourceId: def.id })
      const rec = prefsRef.current.syncs[def.id]
      if (def.id !== "device" && (!rec || Date.now() - rec.at > 10 * 60 * 1000)) {
        void runSync(def)
      }
    },
    refreshSource: (def: SourceDef) => {
      updatePrefs({ sourceId: def.id })
      void runSync(def)
    },
    setManualMs: (ms: number) => {
      updatePrefs({ manualMs: Math.max(-5000, Math.min(5000, Math.round(ms))) })
    },
    selectTarget: (def: TargetDef) => {
      updatePrefs({ targetId: def.id })
      LIVE.latencyMs = prefsRef.current.latencies[def.id]
        ? prefsRef.current.latencies[def.id].ms
        : -1
      setBusyTargetId(def.id)
      void runMeasure(def).then(() => setBusyTargetId(""))
    },
    measureAllTargets: async () => {
      if (busyTargetId) return
      setBusyTargetId("__all__")
      setMessage("")
      try {
        for (let i = 0; i < targets.length; i++) {
          await runMeasure(targets[i])
        }
      } finally {
        setBusyTargetId("")
      }
    },
    addCustomSource: async () => {
      const name = await Dialog.prompt({ title: "自定义时间源名称", placeholder: "例如：苏宁" })
      if (!name || !String(name).trim()) return
      const url = await Dialog.prompt({
        title: "时间接口地址",
        placeholder: "https://…（返回毫秒时间戳的接口）",
      })
      if (!url || !/^https?:\/\//.test(String(url).trim())) {
        await Dialog.alert({ title: "地址不对", message: "请输入以 http:// 或 https:// 开头的接口地址。" })
        return
      }
      const cleanUrl = String(url).trim()
      let host = cleanUrl
      try {
        host = cleanUrl.split("/")[2] || cleanUrl
      } catch (e) {}
      const def: SourceDef = {
        id: "custom-" + Date.now(),
        name: String(name).trim(),
        badge: String(name).trim().charAt(0),
        color: "#64748B",
        host: host,
        urls: [cleanUrl],
        custom: true,
      }
      updatePrefs({ customSources: prefsRef.current.customSources.concat([def]), sourceId: def.id })
      void runSync(def)
    },
    addCustomTarget: async () => {
      const name = await Dialog.prompt({ title: "测速地址名称", placeholder: "例如：美团外卖" })
      if (!name || !String(name).trim()) return
      const hostRaw = await Dialog.prompt({
        title: "域名或 IP",
        placeholder: "例如：lx1.meituan.net",
      })
      const host = String(hostRaw || "")
        .trim()
        .replace(/^https?:\/\//, "")
        .split("/")[0]
        .split(":")[0]
      if (!host || !/^[a-zA-Z0-9.\-]+$/.test(host)) {
        await Dialog.alert({ title: "地址不对", message: "请输入域名或 IP，例如 lx1.meituan.net。" })
        return
      }
      const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(host)
      const def: TargetDef = {
        id: "custom-" + Date.now(),
        name: String(name).trim(),
        host: host,
        port: isIp ? 53 : 443,
        custom: true,
      }
      updatePrefs({ customTargets: prefsRef.current.customTargets.concat([def]), targetId: def.id })
      setBusyTargetId(def.id)
      void runMeasure(def).then(() => setBusyTargetId(""))
    },
    removeCustomSource: async (def: SourceDef) => {
      const yes = await Dialog.confirm({
        title: "删除「" + def.name + "」？",
        message: "自定义时间源会被移除。",
        confirmLabel: "删除",
        cancelLabel: "取消",
      })
      if (!yes) return
      const patch: Partial<Prefs> = {
        customSources: prefsRef.current.customSources.filter(s => s.id !== def.id),
      }
      if (prefsRef.current.sourceId === def.id) patch.sourceId = "meituan"
      updatePrefs(patch)
    },
    removeCustomTarget: async (def: TargetDef) => {
      const yes = await Dialog.confirm({
        title: "删除「" + def.name + "」？",
        message: "自定义测速地址会被移除。",
        confirmLabel: "删除",
        cancelLabel: "取消",
      })
      if (!yes) return
      const patch: Partial<Prefs> = {
        customTargets: prefsRef.current.customTargets.filter(t => t.id !== def.id),
      }
      if (prefsRef.current.targetId === def.id) patch.targetId = "alidns"
      updatePrefs(patch)
    },
    recordLatency: (ms: number) => {
      const latencies = Object.assign({}, prefsRef.current.latencies)
      latencies[prefsRef.current.targetId] = { ms: ms, at: Date.now() }
      updatePrefs({ latencies: latencies })
    },
  }

  return (
    <NavigationStack>
      <HomeScreen
        ctx={ctx}
        togglePip={togglePip}
        syncAndMeasure={syncAndMeasure}
        busyAll={busyAll}
      />
    </NavigationStack>
  )
}

async function main() {
  try {
    await Navigation.present({
      element: <App />,
    })
  } finally {
    Script.exit()
  }
}

void main()
