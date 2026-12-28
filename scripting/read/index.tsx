/**
 * 阅读（小鱼自用阅读器）· Scripting 阅读器 v2
 * ---------------------------------------------------------------
 * 运行环境：Scripting App（iPhone / iPad），本文件为项目入口 index.tsx
 *
 * 与 v1 的区别（v1 只是个能跑的 List）：
 *  · 全屏：Navigation.present({ modalPresentationStyle: "fullScreen" })，
 *    阅读页再用 GeometryReader + ignoresSafeArea + statusBarHidden 做沉浸式（HUD 隐藏时连状态栏一起收起来）。
 *  · 结构：TabView（榜单 / 书架 / 设置 / 搜索）+ NavigationStack 推页，榜单页 → 书籍页 → 目录页；
 *    搜索只占 Tab 栏右侧那一个（role="search"），榜单里的起点卡片点一下就切到它并带上书名。
 *    iOS 26 的 Tab 栏开了 tabBarMinimizeBehavior，往下滚就缩成当前页那一颗图标。
 *  · 触感：所有点按都走 tapHaptic()（lightImpact，80ms 去抖），Button 的 action 统一用 tap() 包一层。
 *  · 阅读器：自绘 HUD（顶部深色条 + 底部深色条），点正文任意处呼出/收起；
 *    底部有章节滑杆、上一章 / 下一章、字号加减、目录抽屉、阅读设置面板；
 *    读到章末继续上拉可进入下一章（带下拉提示动画），换章自动回到章首。
 *  · 视觉：暖色纸感渐变底 + 玻璃材质 + 胶囊 Chip + 按书名生成的渐变书封占位。
 *
 * 取数方式沿用 v1（已验证）：站点拦裸 HTTP，必须用真实 WKWebView。
 *  · 打开页面 → 轮询 location + 选择器 → 在页面上下文用 DOM 取结构化 JSON
 *  · 全量目录走 /ajax_novels/chapterlist/{id}.html（页面内 fetch，带 cookie）
 *  · 三层兜底：90 秒超时 → 把网页显示出来重试；遇到盾 → 让用户手过验证
 *
 * 繁转简：内置 3222 条单字繁→简表 + 23 条异体字补丁（甦→苏、祇→只……）+ 白名单（著名、乾隆、神祇、慰藉 等不转），
 * 站点自带 zh_tran 转不干净的「看著→看着」在这里是彻底的。
 */

import {
  Button,
  Capsule,
  ColorPicker,
  Device,
  Divider,
  DragGesture,
  FlowLayout,
  Form,
  GeometryReader,
  HStack,
  Image,
  LazyVStack,
  List,
  Menu,
  NamespaceReader,
  Navigation,
  NavigationLink,
  NavigationStack,
  PathShape,
  Picker,
  ProgressView,
  Rectangle,
  RoundedRectangle,
  Script,
  ScrollView,
  ScrollViewReader,
  Section,
  Slider,
  Spacer,
  Stepper,
  Tab,
  TabView,
  Text,
  TextField,
  Toggle,
  VStack,
  WebView,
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
  type ScrollViewProxy,
} from "scripting"

const BASE = "https://101kks.com"

/* WebView / WebViewController 在部分 Scripting 版本里只有全局对象、不在模块导出里。
 * 一旦写进 import，取值会变成 undefined（报 undefined is not a constructor），
 * 所以这里统一按「全局探测」使用，探测不到就退回原生 Text 排版。 */
const HAS_WEBVIEW: boolean =
  typeof WebView !== "undefined" && typeof WebViewController !== "undefined"

/* ==========================================================================
 * 一、设计令牌（对齐参考项目的 token 命名：tint / fill / radius / 间距）
 * ========================================================================== */

/* ---- 统一色：按钮 / 选中态 / 开关 / 进度条的强调色，设置里可换 ---- */
type AccentTone = { key: string; name: string; light: string; dark: string }

const ACCENT_TONES: AccentTone[] = [
  { key: "brown", name: "咖啡", light: "#B4530A", dark: "#FFB37A" },
  { key: "blue", name: "海蓝", light: "#2F6BD8", dark: "#93BBFF" },
  { key: "green", name: "松绿", light: "#2E7A55", dark: "#8FD9B2" },
  { key: "red", name: "朱红", light: "#B63A30", dark: "#FF9F94" },
  { key: "violet", name: "藕紫", light: "#6B4CA8", dark: "#C6AEFF" },
  { key: "graphite", name: "石墨", light: "#4A4A52", dark: "#C2C2CB" },
]

function accentToneOf(key: string): { light: string; dark: string } {
  for (let i = 0; i < ACCENT_TONES.length; i++) {
    if (ACCENT_TONES[i].key === key) return { light: ACCENT_TONES[i].light, dark: ACCENT_TONES[i].dark }
  }
  if (isCustomColor(key)) {
    const hex = toHexColor(key) || ACCENT_TONES[0].light
    return { light: hex, dark: luminanceOf(hex) < 130 ? lightenOf(hex, 0.45) : hex }
  }
  return { light: ACCENT_TONES[0].light, dark: ACCENT_TONES[0].dark }
}

function accentColor(): DynamicShapeStyle {
  const tone = accentToneOf(prefs.accentKey)
  return { light: cssColor(tone.light), dark: cssColor(tone.dark) }
}

function accentSoft(): DynamicShapeStyle {
  const tone = accentToneOf(prefs.accentKey)
  return { light: cssColor(withAlpha(tone.light, 0.13)), dark: cssColor(withAlpha(tone.dark, 0.2)) }
}

/** 压在强调色上的文字：按亮度自动黑白 */
function onAccent(): DynamicShapeStyle {
  const tone = accentToneOf(prefs.accentKey)
  return {
    light: cssColor(luminanceOf(tone.light) > 168 ? "#20140A" : "#FFFFFF"),
    dark: cssColor(luminanceOf(tone.dark) > 168 ? "#20140A" : "#FFFFFF"),
  }
}

const PAGE_BG: DynamicShapeStyle = {
  light: { colors: ["#FCF8F1", "#F5EEE2", "#EDE4D6"], startPoint: "top", endPoint: "bottom" },
  dark: { colors: ["#131316", "#0C0C0F", "#060608"], startPoint: "top", endPoint: "bottom" },
}

const CARD_BG: DynamicShapeStyle = { light: "rgba(255,255,255,0.74)", dark: "rgba(255,255,255,0.055)" }
const CARD_EDGE: DynamicShapeStyle = { light: "rgba(0,0,0,0.055)", dark: "rgba(255,255,255,0.07)" }
const SOFT_FILL: DynamicShapeStyle = { light: "rgba(0,0,0,0.045)", dark: "rgba(255,255,255,0.09)" }

/* ---- 主页背景（设置里可选） ---- */
type PageTone = { key: string; name: string; style: DynamicShapeStyle }
const PAGE_TONES: PageTone[] = [
  { key: "warm", name: "暖砂", style: PAGE_BG },
  {
    key: "fog",
    name: "雾灰",
    style: {
      light: { colors: ["#F8F7F5", "#EDEBE7"], startPoint: "top", endPoint: "bottom" },
      dark: { colors: ["#101013", "#08080A"], startPoint: "top", endPoint: "bottom" },
    },
  },
  {
    key: "mint",
    name: "薄荷",
    style: {
      light: { colors: ["#F2F8F1", "#E2EEE0"], startPoint: "top", endPoint: "bottom" },
      dark: { colors: ["#0D1512", "#060A08"], startPoint: "top", endPoint: "bottom" },
    },
  },
  {
    key: "sky",
    name: "海盐",
    style: {
      light: { colors: ["#F1F6FA", "#E1EBF3"], startPoint: "top", endPoint: "bottom" },
      dark: { colors: ["#0B1218", "#05080C"], startPoint: "top", endPoint: "bottom" },
    },
  },
  {
    key: "rose",
    name: "藕粉",
    style: {
      light: { colors: ["#FBF3F1", "#F2E2DE"], startPoint: "top", endPoint: "bottom" },
      dark: { colors: ["#171011", "#0A0607"], startPoint: "top", endPoint: "bottom" },
    },
  },
  {
    key: "ink",
    name: "深墨",
    style: {
      light: { colors: ["#E9E9EC", "#D8D8DD"], startPoint: "top", endPoint: "bottom" },
      dark: { colors: ["#0A0A0C", "#040405"], startPoint: "top", endPoint: "bottom" },
    },
  },
]

function pageStyleOf(key: string): DynamicShapeStyle {
  for (let i = 0; i < PAGE_TONES.length; i++) if (PAGE_TONES[i].key === key) return PAGE_TONES[i].style
  if (isCustomColor(key)) return key as unknown as DynamicShapeStyle
  return PAGE_BG
}

/* 工具栏（阅读器上下条）已经全部改成液态玻璃：
 * 不再有可换的底色和字色，所以原来那套 HUD_TONES / HUD_TEXT_TONES 一并删掉了。 */

function styleOf(color: string): ShapeStyle {
  return color as ShapeStyle
}

/** CSS 颜色串（#RRGGBB / rgba() / 关键字）→ Scripting 的 Color。
 *  Color 在类型上是一组颜色字面量的联合，运行时就是普通字符串；
 *  自定义取色得到的字符串类型上只是 string，所以要显式断言，否则 tsc 会报
 *  「Type 'string' is not assignable to type 'Color'」。 */
function cssColor(color: string): Color {
  return color as unknown as Color
}

type RGB = { r: number; g: number; b: number; a: number }

/** 解析 #rgb / #rrggbb / rgb() / rgba()，认不出来就返回 null */
function parseColor(value: any): RGB | null {
  const text = String(value === undefined || value === null ? "" : value).trim().toLowerCase()
  if (!text) return null
  const hexMatch = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/)
  if (hexMatch) {
    let hex = hexMatch[1]
    if (hex.length === 3) hex = hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2)
    const n = parseInt(hex, 16)
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
  }
  const rgbMatch = text.match(/^rgba?\(([^)]+)\)$/)
  if (rgbMatch) {
    const parts = rgbMatch[1].split(",")
    if (parts.length >= 3) {
      const r = Number(parts[0].trim())
      const g = Number(parts[1].trim())
      const b = Number(parts[2].trim())
      const a = parts.length > 3 ? Number(parts[3].trim()) : 1
      if (isFinite(r) && isFinite(g) && isFinite(b)) {
        return { r: r, g: g, b: b, a: isFinite(a) ? a : 1 }
      }
    }
  }
  return null
}

function toHexColor(value: any): string {
  const c = parseColor(value)
  if (!c) return ""
  const part = (n: number) => {
    const v = Math.max(0, Math.min(255, Math.round(n)))
    const t = v.toString(16)
    return t.length === 1 ? "0" + t : t
  }
  return "#" + part(c.r) + part(c.g) + part(c.b)
}

function isCustomColor(value: string): boolean {
  return parseColor(value) !== null
}

function withAlpha(value: string, alpha: number): string {
  const c = parseColor(value)
  if (!c) return value
  return "rgba(" + Math.round(c.r) + "," + Math.round(c.g) + "," + Math.round(c.b) + "," + alpha + ")"
}

/** 往白色方向提亮（深色模式下让自定义强调色还能看清） */
function lightenOf(value: string, ratio: number): string {
  const c = parseColor(value)
  if (!c) return value
  const mix = (n: number) => Math.round(n + (255 - n) * ratio)
  return "rgba(" + mix(c.r) + "," + mix(c.g) + "," + mix(c.b) + "," + c.a + ")"
}

function luminanceOf(value: string): number {
  const c = parseColor(value)
  if (!c) return 0
  return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b
}

const R = { sm: 8, md: 12, lg: 18, xl: 26 } as const
/* 阅读器二级 sheet（目录 / 阅读设置）的底色。
 * 以前是 presentationBackground="clear" + 自己画一层 rect(26) 的斜纹材质 + presentationCornerRadius 24。
 * 系统的 sheet 底（iOS 26 是带折射的玻璃边）比自绘那层圆角更大，两者不重合，
 * 屏幕四个角就各露出一条系统底的边 —— 就是用户看到的「左上角/右上角一条怪边」。
 * 现在把底交回系统自己画（只指定颜色），圆角也交回系统，边就不再露。 */
const SHEET_BG = { light: cssColor("#414143"), dark: cssColor("#414143") } as any

function rect(cornerRadius: number): Shape {
  return { type: "rect", cornerRadius }
}

function capsule(): Shape {
  return { type: "capsule", style: "circular" }
}

/* 液态玻璃的 UIGlass 只在 iOS 26 的运行时里是全局对象，不在模块导出里。
 * 普通 glassEffect 只是一层静态材质，按下去没有任何反应；
 * 带上 .interactive() 才会有系统那种「按下有回弹 / 高光跟着手指走」的原生手感。
 * 老系统 / 老版本探测不到就退回静态胶囊玻璃，绝不因此崩掉整页。 */
declare const UIGlass: any
const HAS_UIGLASS: boolean = typeof UIGlass !== "undefined" && typeof UIGlass.regular === "function"

/** 可交互玻璃：有触摸反馈；不支持时退回静态胶囊玻璃 */
function glassTouch(shape: Shape = capsule()): any {
  if (!HAS_UIGLASS) return shape
  try {
    return { glass: UIGlass.regular().interactive(), shape: shape }
  } catch (e) {
    return shape
  }
}

/** 玻璃／材质底：iOS 26 以下就是普通毛玻璃，视觉一致 */
function glass(shape: Shape, material: Material = "regularMaterial") {
  return { background: { style: material as ShapeStyle, shape } }
}

/**
 * 导航栏返回钮：只画 chevron，不留任何自绘底色。
 * 系统工具栏会给 item 自动套一层玻璃底（详情页的系统返回钮就是这样），
 * 自己再画一层就会变成两个圆叠在一起 —— 所以这里必须用 plain。
 */
/** 仿系统导航栏返回钮：小号玻璃圆，只有 chevron，跟原生返回同一个样子 */
function NavBack({ onTap, tint }: { onTap: () => void; tint?: ShapeStyle }) {
  return (
    <Button buttonStyle="plain" action={tap(onTap)} accessibilityLabel="返回">
      <HStack
        frame={{ width: 44, height: 44 }}
        alignment="center"
        contentShape={capsule()}
        glassEffect={capsule()}
      >
        <Image
          systemName="chevron.left"
          font="title3"
          fontWeight="semibold"
          foregroundStyle={tint === undefined ? "label" : tint}
        />
      </HStack>
    </Button>
  )
}


/** 轻震动反馈：只走 Taptic，不放任何声音 */
let lastHapticAt = 0

/** 轻冲击一次；80ms 内重复调用只算一次，避免同一下点按震两回 */
function tapHaptic(): void {
  const now = Date.now()
  if (now - lastHapticAt < 80) return
  lastHapticAt = now
  try {
    const hf: any = HapticFeedback
    if (hf && typeof hf.lightImpact === "function") hf.lightImpact()
  } catch (e) {}
}

/** 把任意点击动作包一层：先震一下再执行。所有 Button 的 action 都过这一层 */
function tap(fn: () => any): () => any {
  return () => {
    tapHaptic()
    return fn()
  }
}

/** 导航栏左上角的关闭按钮：直接退出脚本 */
function CloseButton() {
  if ((Script as any).env === "home_screen") return null
  return (
    <Button buttonStyle="plain" action={tap(() => Script.exit())} accessibilityLabel="关闭">
      <Image systemName="xmark" font="subheadline" fontWeight="semibold" foregroundStyle="label" />
    </Button>
  )
}

function pad(horizontal: number, vertical: number) {
  return { horizontal, vertical }
}

/* ==========================================================================
 * 二、繁转简（表数据在下方 TS_TRAD / TS_SIMP，按码点对齐）
 * ========================================================================== */

const TS_TRAD = "㑯㑳㑶㓨㗲㘚㜄㜏㜢㠏㠣㥮㩜㩳㩵㺏䁪䁻䃮䊷䋙䋚䋹䋻䍦䎱䓣䙡䜀䝼䡵䥇䥑䥕䥱䦛䦟䧢䮄䯀䰾䱷䱽䲁䲘䴉丟並乾亂亙亞佇佈佔併來侖侶侷俁係俔俠俥俬倀倆倈倉個們倖倫倲偉偑側偵偽傌傑傖傘備傢傭傯傳傴債傷傾僂僅僉僑僕僞僤僥僨僱價儀儁儂億儈儉儎儐儔儕儘償優儲儷儸儺儻儼兇兌兒兗內兩冊冑冪凈凍凜凱別刪剄則剋剎剗剛剝剮剴創剷劃劄劇劉劊劌劍劏劑劚勁動務勛勝勞勢勣勩勱勳勵勸勻匭匯匱區協卹卻卽厙厠厤厭厲厴參叄叢吒吳吶呂咼員唄唸問啓啞啟啢喎喚喪喫喬單喲嗆嗇嗊嗎嗚嗩嗰嗶嘆嘍嘓嘔嘖嘗嘜嘩嘮嘯嘰嘵嘸嘽噁噓噚噝噠噥噦噯噲噴噸噹嚀嚇嚌嚐嚕嚙嚥嚦嚧嚨嚮嚲嚳嚴嚶囀囁囂囅囈囉囌囑囪圇國圍園圓圖團垻埡埨埰執堅堊堖堝堯報場塊塋塏塒塗塚塢塤塵塸塹塿墊墜墠墮墰墳墶墻墾壇壋壎壓壗壘壙壚壜壞壟壠壢壩壪壯壺壼壽夠夢夥夾奐奧奩奪奬奮奼妝姍姦娙娛婁婦婭媧媯媰媼媽嫋嫗嫵嫺嫻嫿嬀嬃嬈嬋嬌嬙嬡嬤嬪嬰嬸孃孋孌孫學孻孿宮寀寢實寧審寫寬寵寶將專尋對導尷屆屍屓屜屢層屨屬岡峯峴島峽崍崑崗崙崢崬嵐嵗嵽嵾嶁嶄嶇嶔嶗嶠嶢嶧嶨嶮嶸嶺嶼嶽巋巒巔巖巘巰巹帥師帳帶幀幃幓幗幘幟幣幫幬幷幹幾庫廁廂廄廈廎廕廚廝廞廟廠廡廢廣廩廬廳弒弔弳張強彄彆彈彌彎彔彙彠彥彫彲彿後徑從徠復徵徹恆恥悅悞悵悶悽惡惱惲惻愛愜愨愴愷愾慄態慍慘慚慟慣慤慪慫慮慳慶慺慼慾憂憊憐憑憒憖憚憤憫憮憲憶懇應懌懍懞懟懣懤懨懲懶懷懸懺懼懾戀戇戔戧戩戰戱戲戶扞拋拚挩挱挾捨捫捱捲掃掄掆掗掙掛採揀揚換揮揯損搖搗搧搵搶摑摜摟摯摳摶摺摻撈撏撐撓撝撟撣撥撫撲撳撻撾撿擁擄擇擊擋擓擔據擠擡擣擬擯擰擱擲擴擷擺擻擼擽擾攄攆攏攔攖攙攛攜攝攢攣攤攪攬敎敓敗敘敵數斂斃斆斕斬斷於旂旣昇時晉晛晝暈暉暐暘暢暫曄曆曇曉曏曖曠曥曨曬書會朥朧朮東枴柵柺査桱桿梔梘梜條梟梲棄棊棖棗棟棡棧棲棶椏椲楊楓楨業極榘榦榪榮榲榿構槍槓槤槧槨槮槳槶槼樁樂樅樑樓標樞樢樣樧樫樳樸樹樺樿橈橋機橢橫橯檁檉檔檜檟檢檣檮檯檳檸檻櫃櫍櫓櫚櫛櫝櫞櫟櫥櫧櫨櫪櫫櫬櫱櫳櫸櫻欄欅權欏欒欓欖欞欽歎歐歟歡歲歷歸歿殘殞殤殨殫殭殮殯殰殲殺殻殼毀毆毿氂氈氌氣氫氬氳氾汎汙決沒沖況泝洩洶浹浿涇涗涼淒淚淥淨淩淪淵淶淺渙減渢渦測渾湊湋湞湧湯溈準溝溫溮溳溼滄滅滌滎滙滬滯滲滷滸滻滾滿漁漊漍漚漢漣漬漲漵漸漿潁潑潔潕潙潚潛潤潯潰潷潿澀澆澇澐澗澠澤澦澩澫澮澱澾濁濃濄濆濕濘濚濛濜濟濤濧濫濰濱濺濼濾瀂瀅瀆瀇瀉瀋瀏瀕瀘瀝瀟瀠瀦瀧瀨瀰瀲瀾灃灄灑灒灕灘灙灝灡灣灤灧灩災為烏烴無煉煒煙煢煥煩煬煱熅熒熗熰熱熲熾燀燁燈燉燒燖燙燜營燦燬燭燴燶燻燼燾爍爐爛爭爲爺爾牀牆牘牴牽犖犛犢犧狀狹狽猙猶猻獁獃獄獅獎獨獪獫獮獰獱獲獵獷獸獺獻獼玀現琱琺琿瑋瑒瑣瑤瑩瑪瑲璉璊璕璗璡璣璦璫璯環璵璸璽璿瓅瓊瓏瓔瓚瓛甌甕產産畝畢畫異畵當疇疊痙痠痾瘂瘋瘍瘓瘞瘡瘧瘮瘲瘺瘻療癆癇癉癒癘癟癡癢癤癥癧癩癬癭癮癰癱癲發皁皚皰皸皺盃盜盞盡監盤盧盪眞眥眾睍睏睜睞瞘瞜瞞瞶瞼矇矓矚矯硃硜硤硨硯碕碩碭碸確碼碽磑磚磠磣磧磯磽磾礄礎礐礙礦礪礫礬礱祕祿禍禎禕禡禦禪禮禰禱禿秈稅稈稏稜稟種稱穀穇穌積穎穠穡穢穩穫穭窩窪窮窯窵窶窺竄竅竇竈竊竪競筆筍筧筴箇箋箏箚節範築篋篔篠篢篤篩篳篸簀簍簑簞簡簣簫簹簽簾籃籅籌籔籙籛籜籟籠籤籩籪籬籮籲粵糉糝糞糧糰糲糴糶糹糾紀紂紃約紅紆紇紈紉紋納紐紓純紕紖紗紘紙級紛紜紝紞紡紬紮細紱紲紳紵紹紺紼紿絀終絃組絅絆絎結絕絛絝絞絡絢給絨絪絰統絲絳絶絹絺綁綃綄綆綈綉綌綎綏綐綑經綖綜綝綞綠綡綢綣綧綪綫綬維綯綰綱網綳綴綵綸綹綺綻綽綾綿緄緇緊緋緑緒緓緔緗緘緙線緝緞締緡緣緦編緩緬緯緱緲練緶緹緻緼縈縉縊縋縐縑縕縗縛縝縞縟縣縧縫縭縮縯縱縲縳縴縵縶縷縹總績繃繅繆繒織繕繚繞繡繢繩繪繫繭繮繯繰繳繶繸繹繻繼繽繾繿纁纆纇纈纊續纍纏纓纔纕纖纘纜缽罃罈罌罎罰罵罷羅羆羈羋羣羥羨義羶習翫翬翹翽耬耮聖聞聯聰聲聳聵聶職聹聽聾肅脅脈脛脣脩脫脹腎腖腡腦腫腳腸膃膕膚膞膠膢膩膽膾膿臉臍臏臘臚臟臠臢臥臨臺與興舉舊舖舘艙艤艦艫艱艷芻苧茲荊莊莖莢莧華菴菸萇萊萬萴萵葉葒著葤葦葯葷蒍蒐蒓蒔蒕蒞蒼蓀蓆蓋蓮蓯蓴蓽蔄蔔蔘蔞蔣蔥蔦蔭蔯蔿蕁蕆蕎蕒蕓蕕蕘蕢蕩蕪蕭蕷薀薈薊薌薑薔薘薟薦薩薴薵薹薺藍藎藝藥藪藭藴藶藹藺蘀蘄蘆蘇蘊蘋蘚蘞蘟蘢蘭蘺蘿虆虉處虛虜號虧虯蛺蛻蜆蝀蝕蝟蝦蝨蝸螄螞螢螮螻螿蟄蟈蟎蟣蟬蟯蟲蟳蟶蟻蠁蠅蠆蠍蠐蠑蠔蠟蠣蠨蠱蠶蠻衆衊術衕衚衛衝袞袷裊裏補裝裡製複褌褘褲褳褸褻襀襇襉襏襖襝襠襤襪襬襯襲襴覈見覎規覓視覘覡覥覦親覬覯覲覷覺覽覿觀觴觶觸訁訂訃計訊訌討訏訐訒訓訕訖託記訛訝訟訢訣訥訩訪設許訴訶診註証詀詁詆詎詐詒詔評詖詗詘詛詝詞詠詡詢詣試詩詪詫詬詭詮詰話該詳詵詷詼詿誄誅誆誇誌認誑誒誕誘誚語誠誡誣誤誥誦誨說説誰課誶誹誼誾調諂諄談諉請諍諏諑諒諓論諗諛諜諝諞諟諡諢諤諦諧諫諭諮諱諲諳諴諶諷諸諺諼諾謀謁謂謄謅謊謎謏謐謔謖謗謙謚講謝謠謡謨謫謬謭謳謹謾譁證譎譏譓譖識譙譚譜譞譟譫譭譯議譴護譸譽譾讀讅變讋讌讎讒讓讕讖讚讜讞谿豈豎豐豔豬豶貍貓貙貝貞貟負財貢貧貨販貪貫責貯貰貲貳貴貶買貸貺費貼貽貿賀賁賂賃賄賅資賈賊賑賒賓賕賙賚賜賞賠賡賢賣賤賦賧質賫賬賭賰賴賵賺賻購賽賾贄贅贇贈贊贋贍贏贐贓贔贖贗贛贜赬趕趙趨趲跡踐踰踴蹌蹕蹟蹠蹣蹤蹺躂躉躊躋躍躎躑躒躓躕躚躡躥躦躪軀車軋軌軍軏軑軒軔軛軝軟軤軫軲軸軹軺軻軼軾較輄輅輇輈載輊輋輒輓輔輕輗輛輜輝輞輟輥輦輩輪輬輮輯輳輶輸輻輼輾輿轀轂轄轅轆轉轍轎轔轟轡轢轤辦辭辮辯農迴逕這連週進遊運過達違遙遜遞遠遡適遲遶遷選遺遼邁還邇邊邏邐郟郵鄆鄉鄒鄔鄖鄧鄩鄭鄰鄲鄳鄴鄶鄺酇酈醃醖醜醞醟醣醫醬醱醲釀釁釃釅釋釐釒釓釔釕釗釘釙針釣釤釦釧釩釴釵釷釹釺釾釿鈀鈁鈃鈄鈅鈇鈈鈉鈍鈎鈐鈑鈒鈔鈕鈞鈡鈣鈥鈦鈧鈮鈰鈳鈴鈷鈸鈹鈺鈽鈾鈿鉀鉅鉆鉈鉉鉊鉋鉍鉑鉕鉗鉚鉛鉝鉞鉢鉤鉥鉦鉧鉬鉭鉮鉳鉶鉷鉸鉺鉻鉿銀銃銅銈銍銑銓銖銘銚銛銜銠銣銥銦銨銩銪銫銬銱銳銶銷銹銻銼鋁鋃鋅鋇鋌鋏鋐鋒鋗鋙鋝鋟鋣鋤鋥鋦鋨鋩鋪鋭鋮鋯鋰鋱鋶鋸鋹鋼錀錁錄錆錇錈錏錐錒錕錘錙錚錛錞錟錠錡錢錤錦錨錩錫錮錯録錳錶錸錼鍀鍁鍃鍅鍆鍇鍈鍊鍋鍍鍔鍘鍚鍛鍠鍤鍥鍩鍬鍭鍰鍵鍶鍺鍼鍾鎂鎄鎇鎊鎌鎓鎔鎖鎘鎚鎛鎝鎡鎢鎣鎦鎧鎩鎪鎬鎭鎮鎰鎲鎳鎵鎶鎸鎿鏃鏇鏈鏌鏍鏏鏐鏑鏗鏘鏜鏝鏞鏟鏡鏢鏤鏨鏰鏵鏷鏹鏺鏻鏽鐃鐄鐇鐋鐍鐏鐐鐒鐓鐔鐘鐙鐝鐠鐥鐦鐧鐨鐩鐫鐮鐯鐲鐳鐵鐶鐸鐺鐽鐿鑄鑊鑌鑑鑒鑔鑕鑞鑠鑣鑥鑪鑭鑰鑱鑲鑷鑹鑼鑽鑾鑿钁钂長門閂閃閆閈閉開閌閎閏閑閒間閔閘閡閣閤閥閨閩閫閬閭閱閲閶閹閻閼閽閾閿闃闆闇闈闉闊闋闌闍闐闑闒闓闔闕闖關闞闠闡闢闤闥陘陝陞陣陰陳陸陽隉隊階隑隕際隤隨險隮隯隱隴隸隻雋雖雙雛雜雞離難雲電霑霢霧霽靂靄靆靈靉靚靜靝靦靨鞏鞝鞦鞽韁韃韆韉韋韌韍韓韙韜韝韞韻響頁頂頃項順頇須頊頌頍頎頏預頑頒頓頔頗領頜頠頡頤頦頫頭頮頰頲頴頵頷頸頹頻頽顆題額顎顏顒顓顔顗願顙顛類顢顥顧顫顬顯顰顱顳顴風颭颮颯颱颳颶颸颺颻颼飀飄飆飈飛飠飢飣飥飩飪飫飭飯飱飲飴飼飽飾飿餃餄餅餈餉養餌餎餏餑餒餓餕餖餗餘餚餛餜餞餡館餬餱餳餵餶餷餸餺餼餾餿饁饃饅饈饉饊饋饌饑饒饗饘饜饞饢馬馭馮馱馳馴馹馼駁駃駉駐駑駒駓駔駕駘駙駛駝駟駡駢駪駭駰駱駸駼駿騁騂騄騅騊騌騍騎騏騑騖騙騞騠騤騧騫騭騮騰騱騵騶騷騸騾驀驁驂驃驄驅驊驌驍驎驏驕驗驚驛驟驢驤驥驦驪驫骯髏髒體髕髖髮鬆鬍鬚鬢鬥鬧鬨鬩鬮鬱鬹魎魘魚魛魟魢魨魯魴魷魺鮀鮁鮃鮆鮈鮊鮋鮍鮎鮐鮑鮒鮓鮚鮜鮝鮞鮟鮠鮡鮣鮦鮪鮫鮭鮮鮳鮶鮸鮺鯀鯁鯇鯉鯊鯒鯔鯕鯖鯗鯛鯝鯡鯢鯤鯧鯨鯪鯫鯰鯴鯷鯻鯽鯿鰁鰂鰃鰆鰈鰉鰊鰌鰍鰏鰐鰒鰓鰛鰜鰟鰠鰣鰤鰥鰧鰨鰩鰭鰮鰱鰲鰳鰵鰶鰷鰹鰺鰻鰼鰾鱀鱂鱅鱇鱈鱉鱒鱔鱖鱗鱘鱚鱝鱟鱠鱣鱤鱧鱨鱭鱯鱲鱷鱸鱺鳥鳧鳩鳬鳲鳳鳴鳶鳾鴆鴇鴉鴒鴕鴛鴝鴞鴟鴣鴦鴨鴯鴰鴴鴷鴻鴿鵁鵂鵃鵏鵐鵑鵒鵓鵜鵝鵟鵠鵡鵪鵬鵮鵯鵰鵲鵷鵾鶄鶇鶉鶊鶓鶖鶘鶚鶠鶡鶥鶩鶪鶬鶯鶱鶲鶴鶹鶺鶻鶼鶿鷀鷁鷂鷄鷉鷊鷓鷖鷗鷙鷚鷟鷥鷦鷫鷭鷯鷲鷳鷴鷸鷹鷺鷽鸂鸇鸊鸌鸏鸑鸕鸘鸚鸛鸝鸞鹵鹹鹺鹼鹽麗麥麩麪麫麬麯麳麴麵麼麽黃黌點黨黲黴黶黷黽黿鼂鼉鼕鼴齊齋齎齏齒齔齕齗齘齙齜齟齠齡齣齦齧齪齬齮齯齲齶齷齼龍龎龐龑龔龕龜鿁鿓𠁞𠗣𡃕𡅏𡑍𡑭𡓾𡔖𡞵𡠹𡢃𡮉𡮣𡳳𡻕𡾱𢣚𢶫𢹿𣈶𣙎𣞻𣠩𣠲𣯶𣾷𤁣𤅶𤓩𤪺𤫩𤳸𥊝𥌃𥕥𥖅𥗽𥢢𥸠𥼽𦘧𦣎𦪙𧜗𧜵𧝞𧟀𧩙𧵳𧶧𨊰𨊸𨋢𨤻𨦫𨧀𨧜𨨏𨭆𨭎𨯅𩞯𩠴𩣑𩶘𰻞"
const TS_SIMP = "㑔㑇㐹刾𠵾㘎㚯㛣𡞱㟆𫵷㤘㨫㧐擜𤠋𥇢䀥鿎䌶䌺䌻䌿䌾䍠䎬𬜯䙌䜧䞍𫟦䦂鿏𬭯䥾䦶䦷𨸟𫠊䯅鲃䲣䲝鳚鳤鹮丢并干乱亘亚伫布占并来仑侣局俣系伣侠伡私伥俩俫仓个们幸伦㑈伟㐽侧侦伪㐷杰伧伞备家佣偬传伛债伤倾偻仅佥侨仆伪𫢸侥偾雇价仪俊侬亿侩俭傤傧俦侪尽偿优储俪㑩傩傥俨凶兑儿兖内两册胄幂净冻凛凯别删刭则克刹刬刚剥剐剀创铲划札剧刘刽刿剑㓥剂㔉劲动务勋胜劳势𪟝勚劢勋励劝匀匦汇匮区协恤却即厍厕历厌厉厣参叁丛咤吴呐吕呙员呗念问启哑启唡㖞唤丧吃乔单哟呛啬唝吗呜唢𠮶哔叹喽啯呕啧尝唛哗唠啸叽哓呒啴恶嘘㖊咝哒哝哕嗳哙喷吨当咛吓哜尝噜啮咽呖𠰷咙向亸喾严嘤啭嗫嚣冁呓啰苏嘱囱囵国围园圆图团坝垭𫭢采执坚垩垴埚尧报场块茔垲埘涂冢坞埙尘𫭟堑𪣻垫坠𫮃堕坛坟垯墙垦坛垱埙压𡋤垒圹垆坛坏垄垅坜坝塆壮壶壸寿够梦伙夹奂奥奁夺奖奋姹妆姗奸𫰛娱娄妇娅娲妫㛀媪妈袅妪妩娴娴婳妫媭娆婵娇嫱嫒嬷嫔婴婶娘㛤娈孙学𡥧孪宫采寝实宁审写宽宠宝将专寻对导尴届尸屃屉屡层屦属冈峰岘岛峡崃昆岗仑峥岽岚岁𫶇㟥嵝崭岖嵚崂峤峣峄峃崄嵘岭屿岳岿峦巅岩𪩘巯卺帅师帐带帧帏㡎帼帻帜币帮帱并干几库厕厢厩厦庼荫厨厮𫷷庙厂庑废广廪庐厅弑吊弪张强𫸩别弹弥弯录汇彟彦雕彨佛后径从徕复征彻恒耻悦悮怅闷凄恶恼恽恻爱惬悫怆恺忾栗态愠惨惭恸惯悫怄怂虑悭庆㥪戚欲忧惫怜凭愦慭惮愤悯怃宪忆恳应怿懔蒙怼懑㤽恹惩懒怀悬忏惧慑恋戆戋戗戬战戯戏户捍抛拼捝挲挟舍扪挨卷扫抡㧏挜挣挂采拣扬换挥搄损摇捣扇揾抢掴掼搂挚抠抟折掺捞挦撑挠㧑挢掸拨抚扑揿挞挝捡拥掳择击挡㧟担据挤抬捣拟摈拧搁掷扩撷摆擞撸㧰扰摅撵拢拦撄搀撺携摄攒挛摊搅揽教敚败叙敌数敛毙敩斓斩断于旗既升时晋𬀪昼晕晖𬀩旸畅暂晔历昙晓向暧旷𣆐昽晒书会𦛨胧术东拐栅拐查𣐕杆栀枧𬂩条枭棁弃棋枨枣栋㭎栈栖梾桠㭏杨枫桢业极矩干杩荣榅桤构枪杠梿椠椁椮桨椢椝桩乐枞梁楼标枢㭤样榝㭴桪朴树桦椫桡桥机椭横𣓿檩柽档桧槚检樯梼台槟柠槛柜𬃊橹榈栉椟橼栎橱槠栌枥橥榇蘖栊榉樱栏榉权椤栾𣗋榄棂钦叹欧欤欢岁历归殁残殒殇㱮殚僵殓殡㱩歼杀壳壳毁殴毵牦毡氇气氢氩氲泛泛污决没冲况溯泄汹浃𬇙泾涚凉凄泪渌净凌沦渊涞浅涣减沨涡测浑凑𣲗浈涌汤沩准沟温浉涢湿沧灭涤荥汇沪滞渗卤浒浐滚满渔溇𬇹沤汉涟渍涨溆渐浆颍泼洁𣲘沩㴋潜润浔溃滗涠涩浇涝沄涧渑泽滪泶𬇕浍淀㳠浊浓㳡𣸣湿泞溁蒙浕济涛㳔滥潍滨溅泺滤澛滢渎㲿泻沈浏濒泸沥潇潆潴泷濑弥潋澜沣滠洒𪷽漓滩𣺼灏㳕湾滦滟滟灾为乌烃无炼炜烟茕焕烦炀㶽煴荧炝𬉼热颎炽𬊤烨灯炖烧𬊈烫焖营灿毁烛烩㶶熏烬焘烁炉烂争为爷尔床墙牍抵牵荦牦犊牺状狭狈狰犹狲犸呆狱狮奖独狯猃狝狞㺍获猎犷兽獭献猕猡现雕珐珲玮玚琐瑶莹玛玱琏𫞩𬍤𬍡琎玑瑷珰㻅环玙瑸玺璇𬍛琼珑璎瓒𤩽瓯瓮产产亩毕画异画当畴叠痉酸疴痖疯疡痪瘗疮疟瘆疭瘘瘘疗痨痫瘅愈疠瘪痴痒疖症疬癞癣瘿瘾痈瘫癫发皂皑疱皲皱杯盗盏尽监盘卢荡真眦众𪾢困睁睐眍䁖瞒瞆睑蒙眬瞩矫朱硁硖砗砚埼硕砀砜确码䂵硙砖硵碜碛矶硗䃅硚础𬒈碍矿砺砾矾砻秘禄祸祯祎祃御禅礼祢祷秃籼税秆䅉棱禀种称谷䅟稣积颖秾穑秽稳获穞窝洼穷窑窎窭窥窜窍窦灶窃竖竞笔笋笕䇲个笺筝札节范筑箧筼筿𬕂笃筛筚𥮾箦篓蓑箪简篑箫筜签帘篮𥫣筹䉤箓篯箨籁笼签笾簖篱箩吁粤粽糁粪粮团粝籴粜纟纠纪纣𬘓约红纡纥纨纫纹纳纽纾纯纰纼纱纮纸级纷纭纴𬘘纺䌷扎细绂绁绅纻绍绀绋绐绌终弦组䌹绊绗结绝绦绔绞络绚给绒𬘡绖统丝绛绝绢𫄨绑绡𬘫绠绨绣绤𬘩绥䌼捆经𫄧综𬘭缍绿𫟅绸绻𬘯𬘬线绶维绹绾纲网绷缀彩纶绺绮绽绰绫绵绲缁紧绯绿绪绬绱缃缄缂线缉缎缔缗缘缌编缓缅纬缑缈练缏缇致缊萦缙缢缒绉缣缊缞缚缜缟缛县绦缝缡缩𬙂纵缧䌸纤缦絷缕缥总绩绷缫缪缯织缮缭绕绣缋绳绘系茧缰缳缲缴𫄷䍁绎𦈡继缤缱䍀𫄸𬙊颣缬纩续累缠缨才𬙋纤缵缆钵䓨坛罂坛罚骂罢罗罴羁芈群羟羡义膻习玩翚翘翙耧耢圣闻联聪声耸聩聂职聍听聋肃胁脉胫唇修脱胀肾胨脶脑肿脚肠腽腘肤䏝胶𦝼腻胆脍脓脸脐膑腊胪脏脔臜卧临台与兴举旧铺馆舱舣舰舻艰艳刍苎兹荆庄茎荚苋华庵烟苌莱万荝莴叶荭着荮苇药荤𫇭搜莼莳蒀莅苍荪席盖莲苁莼荜𬜬卜参蒌蒋葱茑荫𫈟𫇭荨蒇荞荬芸莸荛蒉荡芜萧蓣蕰荟蓟芗姜蔷荙莶荐萨苧䓓苔荠蓝荩艺药薮䓖蕴苈蔼蔺萚蕲芦苏蕴苹藓蔹𦻕茏兰蓠萝蔂𬟁处虚虏号亏虬蛱蜕蚬𬟽蚀猬虾虱蜗蛳蚂萤䗖蝼螀蛰蝈螨虮蝉蛲虫𫊻蛏蚁蚃蝇虿蝎蛴蝾蚝蜡蛎蟏蛊蚕蛮众蔑术同胡卫冲衮夹袅里补装里制复裈袆裤裢褛亵𫌀裥裥袯袄裣裆褴袜摆衬袭襕核见觃规觅视觇觋觍觎亲觊觏觐觑觉览觌观觞觯触讠订讣计讯讧讨𬣙讦讱训讪讫托记讹讶讼䜣诀讷讻访设许诉诃诊注证𧮪诂诋讵诈诒诏评诐诇诎诅𬣞词咏诩询诣试诗𬣳诧诟诡诠诘话该详诜𫍣诙诖诔诛诓夸志认诳诶诞诱诮语诚诫诬误诰诵诲说说谁课谇诽谊訚调谄谆谈诿请诤诹诼谅𬣡论谂谀谍谞谝𬤊谥诨谔谛谐谏谕咨讳𬤇谙𫍯谌讽诸谚谖诺谋谒谓誊诌谎谜𫍲谧谑谡谤谦谥讲谢谣谣谟谪谬谫讴谨谩哗证谲讥𬤝谮识谯谭谱𫍽噪谵毁译议谴护诪誉谫读谉变詟䜩雠谗让谰谶赞谠谳溪岂竖丰艳猪豮狸猫䝙贝贞贠负财贡贫货贩贪贯责贮贳赀贰贵贬买贷贶费贴贻贸贺贲赂赁贿赅资贾贼赈赊宾赇赒赉赐赏赔赓贤卖贱赋赕质赍账赌䞐赖赗赚赙购赛赜贽赘赟赠赞赝赡赢赆赃赑赎赝赣赃赪赶赵趋趱迹践逾踊跄跸迹跖蹒踪跷跶趸踌跻跃䟢踯跞踬蹰跹蹑蹿躜躏躯车轧轨军𫐄轪轩轫轭𬨂软轷轸轱轴轵轺轲轶轼较𨐈辂辁辀载轾𪨶辄挽辅轻𫐐辆辎辉辋辍辊辇辈轮辌𫐓辑辏𬨎输辐辒辗舆辒毂辖辕辘转辙轿辚轰辔轹轳办辞辫辩农回径这连周进游运过达违遥逊递远溯适迟绕迁选遗辽迈还迩边逻逦郏邮郓乡邹邬郧邓𬩽郑邻郸𫑡邺郐邝酂郦腌酝丑酝蒏糖医酱酦𬪩酿衅酾酽释厘钅钆钇钌钊钉钋针钓钐扣钏钒𬬩钗钍钕钎䥺𬬱钯钫钘钭钥𫓧钚钠钝钩钤钣钑钞钮钧钟钙钬钛钪铌铈钶铃钴钹铍钰钸铀钿钾巨钻铊铉𬬿铇铋铂钷钳铆铅𫟷钺钵钩𬬸钲𬭁钼钽𬬹锫铏𫟹铰铒铬铪银铳铜𫓯铚铣铨铢铭铫铦衔铑铷铱铟铵铥铕铯铐铞锐𨱇销锈锑锉铝锒锌钡铤铗𬭎锋𫓶铻锊锓铘锄锃锔锇铓铺锐铖锆锂铽锍锯𬬮钢𬬭锞录锖锫锩铔锥锕锟锤锱铮锛𬭚锬锭锜钱𫓹锦锚锠锡锢错录锰表铼镎锝锨锪钫钔锴锳炼锅镀锷铡钖锻锽锸锲锘锹𬭤锾键锶锗针钟镁锿镅镑镰𬭩镕锁镉锤镈𨱏镃钨蓥镏铠铩锼镐镇镇镒镋镍镓鿔镌镎镞旋链镆镙𬭬镠镝铿锵镗镘镛铲镜镖镂錾镚铧镤镪䥽𬭸锈铙𨱑𫔍铴𫔎𨱔镣铹镦镡钟镫镢镨䦅锎锏镄𬭼镌镰䦃镯镭铁镮铎铛𫟼镱铸镬镔鉴鉴镲锧镴铄镳镥𬬻镧钥镵镶镊镩锣钻銮凿镢镋长门闩闪闫闬闭开闶闳闰闲闲间闵闸阂阁合阀闺闽阃阆闾阅阅阊阉阎阏阍阈阌阒板暗闱𬮱阔阕阑阇阗𫔶阘闿阖阙闯关阚阓阐辟阛闼陉陕升阵阴陈陆阳陧队阶𬮿陨际𬯎随险𬯀陦隐陇隶只隽虽双雏杂鸡离难云电沾霡雾霁雳霭叇灵叆靓静靔腼靥巩绱秋鞒缰鞑千鞯韦韧韨韩韪韬鞲韫韵响页顶顷项顺顸须顼颂𫠆颀颃预顽颁顿𬱖颇领颌𬱟颉颐颏𫖯头颒颊颋颕𫖳颔颈颓频颓颗题额颚颜颙颛颜𫖮愿颡颠类颟颢顾颤颥显颦颅颞颧风飐飑飒台刮飓飔飏飖飕飗飘飙飚飞饣饥饤饦饨饪饫饬饭飧饮饴饲饱饰饳饺饸饼糍饷养饵饹饻饽馁饿馂饾𫗧余肴馄馃饯馅馆糊糇饧喂馉馇𩠌馎饩馏馊馌馍馒馐馑馓馈馔饥饶飨𫗴餍馋馕马驭冯驮驰驯驲𫘜驳𫘝𬳶驻驽驹𬳵驵驾骀驸驶驼驷骂骈𬳽骇骃骆骎𬳿骏骋骍𫘧骓𫘦骔骒骑骐𬴂骛骗𬴃𫘨骙䯄骞骘骝腾𫘬𫘪驺骚骟骡蓦骜骖骠骢驱骅骕骁𬴊骣骄验惊驿骤驴骧骥骦骊骉肮髅脏体髌髋发松胡须鬓斗闹哄阋阄郁鬶魉魇鱼鱽𫚉鱾鲀鲁鲂鱿鲄𬶍鲅鲆𫚖𬶋鲌鲉鲏鲇鲐鲍鲋鲊鲒鲘鲞鲕𩽾𬶏𬶐䲟鲖鲔鲛鲑鲜鲓鲪𩾃鲝鲧鲠鲩鲤鲨鲬鲻鲯鲭鲞鲷鲴鲱鲵鲲鲳鲸鲮鲰鲶鲺鳀𬶟鲫鳊鳈鲗鳂䲠鲽鳇𬶠䲡鳅鲾鳄鳆鳃鳁鳒鳑鳋鲥𫚕鳏䲢鳎鳐鳍鳁鲢鳌鳓鳘𬶭鲦鲣鲹鳗鳛鳔𬶨鳉鳙𩾌鳕鳖鳟鳝鳜鳞鲟𬶮鲼鲎鲙鳣鳡鳢鲿鲚鳠𫚭鳄鲈鲡鸟凫鸠凫鸤凤鸣鸢䴓鸩鸨鸦鸰鸵鸳鸲鸮鸱鸪鸯鸭鸸鸹鸻䴕鸿鸽䴔鸺鸼𬷕鹀鹃鹆鹁鹈鹅𫛭鹄鹉鹌鹏鹐鹎雕鹊鹓鹍䴖鸫鹑鹒鹋鹙鹕鹗𬸘鹖鹛鹜䴗鸧莺𬸣鹟鹤鹠鹡鹘鹣鹚鹚鹢鹞鸡䴘鹝鹧鹥鸥鸷鹨𬸦鸶鹪鹔𬸪鹩鹫鹇鹇鹬鹰鹭鸴㶉鹯䴙鹱鹲𬸚鸬鹴鹦鹳鹂鸾卤咸鹾碱盐丽麦麸面面𤿲曲𪎌曲面么么黄黉点党黪霉黡黩黾鼋鼌鼍冬鼹齐斋赍齑齿龀龁龂𬹼龅龇龃龆龄出龈啮龊龉𬺈𫠜龋腭龌𬺓龙厐庞䶮龚龛龟䜤鿒𠀾㓆𠴛𠲥𫭼𡋗𡋀𡍣㛟㛿㛠𡭜𡭬𡳃岁㟜𢘝𢫞𢬦暅㭣𣘓𣞎𣑶毶㳢𣺽𣷷𤊰㻘㻏𤳄𥅿𥅘𥐰𥐯𬒗䅪𥮋𥹥𡳒𦟗䑽䘞䙊䘛𧝧䜥䞌䞎䢀䢁䢂𨤰䦀𬭊䦁𬭛𬭶𬭳䥿䭪𩠠䯃䲞𰻝"

// 注意：表里有扩展区汉字（代理对），必须按「码点」对齐，不能按 UTF-16 下标
const TS_MAP: Record<string, string> = (() => {
  const m: Record<string, string> = {}
  const a = Array.from(TS_TRAD)
  const b = Array.from(TS_SIMP)
  const n = a.length < b.length ? a.length : b.length
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) m[a[i]] = b[i]
  }
  return m
})()

// zh2Hans 认为「著 / 乾」本来就是规范简体字，所以表里没有它们；
// 但台湾小说里「著」几乎都是「着」（看著 = 看着）。这里补上，靠白名单兜例外。
TS_MAP["著"] = "着"
TS_MAP["乾"] = "干"
// OpenCC 认为这几个是「正字」不动，但台湾小说里就是简体的 它 / 你 / 他
TS_MAP["牠"] = "它"
TS_MAP["妳"] = "你"
TS_MAP["祂"] = "他"
// 「鏈」在标准里是「链」，但繁体小说里它绝大多数是「炼」的写法（參考：这一本书里「炼气」写的就是 鏈氣）。
// 真正当链条用的那些词（项链 / 锁链 / 链条 / 链接 …）交给 FIX_PHRASES 按词兜住。
TS_MAP["鏈"] = "炼"

/* ---- 异体字补充表 ----
 * 站点给的正文是「繁简混排」的：同一个字有时写标准繁体（蘇），有时写异体（甦、伱）。
 * 主表 3222 条只按《通用规范汉字表》收标准繁体，异体字会原样漏到正文里 ——
 * 这就是「复苏」显示成「复甦」的原因（OpenCC 也把 甦 判成「正字」不动，只在人名里才允许）。
 * 只收能一锤定音的字；人名里常用的异体（喆 / 堃 / 犇 / 龢）和「神祇」的 祇 不收，免得把名字改错。 */
const TS_VARIANTS: [string, string][] = [
  ["甦", "苏"], // 复甦 → 复苏、甦醒 → 苏醒
  ["伱", "你"], // 你 的异体，正文里真的出现过
  ["瞭", "了"], // 瞭解 → 了解（瞭望 走白名单保留）
  ["椀", "碗"],
  ["澂", "澄"],
  ["筦", "管"],
  ["絜", "洁"],
  ["耑", "专"],
  ["菉", "绿"],
  ["迺", "乃"],
  ["邨", "村"],
  ["叚", "假"],
  ["衹", "只"],
  ["唚", "吣"],
  ["彞", "彝"],
  ["嶴", "岙"],
  ["祇", "只"], // 站点把「只有 / 只是」写成了「祇有 / 祇是」；神祇 走白名单
  ["祗", "只"],
  ["秖", "只"],
  ["藉", "借"], // 藉口 → 借口；慰藉 / 狼藉 走白名单
  ["敍", "叙"],
  ["塲", "场"],
  ["徧", "遍"],
  ["錬", "炼"], // 日本/古籍字形，也是炼 的异体
]
for (let i = 0; i < TS_VARIANTS.length; i++) {
  TS_MAP[TS_VARIANTS[i][0]] = TS_VARIANTS[i][1]
}

// 这些词里的「著 / 乾」不能简化（著名、乾隆……），命中就原样保留那个字
const KEEP_ZHU = [
  "著名", "著作", "著者", "著書", "著书", "土著", "名著", "原著", "巨著", "專著", "专著",
  "合著", "編著", "编著", "論著", "论著", "譯著", "译著", "遺著", "遗著", "拙著", "昭著",
  "卓著", "顯著", "显著", "著述", "著錄", "著录", "著稱", "著称", "著稱於", "遗作著",
]
const KEEP_QIAN = ["乾隆", "乾坤", "乾造", "乾卦", "乾陵", "乾清宮", "乾清宫", "乾嘉"]
// 规范简体里「瞭」只活在这一个词里，别把它简化成「了望」
const KEEP_LIAO = ["瞭望"]
// 「神祇」的祇、「慰藉 / 狼藉」的藉不能简化回去
const KEEP_ZHI = ["神祇", "祇園", "祇园", "祇陀", "祇樹", "祇树", "祇洹"]
const KEEP_JIE = ["慰藉", "狼藉", "蕴藉", "蘊藉", "藉藉"]

const PROTECT_LIST = KEEP_ZHU.concat(KEEP_QIAN)
  .concat(KEEP_LIAO)
  .concat(KEEP_ZHI)
  .concat(KEEP_JIE)
  .sort((a, b) => b.length - a.length)

function mapPlain(s: string): string {
  const arr = Array.from(s)
  let out = ""
  for (let i = 0; i < arr.length; i++) {
    const ch = arr[i]
    const v = TS_MAP[ch]
    out += v === undefined ? ch : v
  }
  return out
}

/** 命中白名单的那一段：段内「受保护的字」原样保留（乾 / 著 / 瞭 / 祇 / 藉），其余照常简化 */
const KEEP_CHARS = "乾著瞭祇藉"

function mapKeepSeg(seg: string): string {
  const arr = Array.from(seg)
  let out = ""
  for (let i = 0; i < arr.length; i++) {
    const ch = arr[i]
    if (KEEP_CHARS.indexOf(ch) >= 0) {
      out += ch
      continue
    }
    const v = TS_MAP[ch]
    out += v === undefined ? ch : v
  }
  return out
}

/* ---- 词级纠错表：站点把「炼 / 链」这一对繁化得很乱 ----
 * 「炼气」常被写成「鏈氣」（鏈 在标准里是「链」），照字面转就成「链气」；
 * 反过来「项链」的 鍊 又会按默认变成「项炼」。单字层面没法定，只能按词纠正。
 * 先做词替换，再走单字表 —— 替换出来的「炼 / 链」不在表里，不会被二次改动。 */
const FIX_PHRASES: [string, string][] = [
  // 修真语境里 鏈 其实是「炼」
  ["千錘百鏈", "千锤百炼"],
  ["千錘百鍊", "千锤百炼"],
  ["百鍊成鋼", "百炼成钢"],
  ["百鏈成鋼", "百炼成钢"],
  ["鏈氣", "炼气"],
  ["鏈丹", "炼丹"],
  ["鏈器", "炼器"],
  ["鏈化", "炼化"],
  ["鏈製", "炼制"],
  ["鏈獄", "炼狱"],
  ["鏈金", "炼金"],
  ["鏈體", "炼体"],
  ["鏈魂", "炼魂"],
  ["鏈藥", "炼药"],
  ["鏈劍", "炼剑"],
  ["鏈成", "炼成"],
  ["鏈就", "炼就"],
  ["鏈心", "炼心"],
  ["鏈骨", "炼骨"],
  ["鏈脈", "炼脉"],
  ["修鏈", "修炼"],
  ["淬鏈", "淬炼"],
  ["錘鏈", "锤炼"],
  ["鍛鏈", "锻炼"],
  ["冶鏈", "冶炼"],
  ["精鏈", "精炼"],
  ["提鏈", "提炼"],
  ["磨鏈", "磨炼"],
  ["熔鏈", "熔炼"],
  ["凝鏈", "凝炼"],
  ["百鏈", "百炼"],
  // 反过来，鍊 / 鏈 是「链」的常用词
  ["產業鍊", "产业链"],
  ["產業鏈", "产业链"],
  ["供應鏈", "供应链"],
  ["食物鏈", "食物链"],
  ["區塊鏈", "区块链"],
  ["項鍊", "项链"],
  ["項鏈", "项链"],
  ["鎖鍊", "锁链"],
  ["鎖鏈", "锁链"],
  ["鐵鍊", "铁链"],
  ["鐵鏈", "铁链"],
  ["錶鍊", "表链"],
  ["錶鏈", "表链"],
  ["手鍊", "手链"],
  ["手鏈", "手链"],
  ["腳鍊", "脚链"],
  ["腳鏈", "脚链"],
  ["拉鍊", "拉链"],
  ["拉鏈", "拉链"],
  ["鍊條", "链条"],
  ["鏈條", "链条"],
  ["鍊子", "链子"],
  ["鏈子", "链子"],
  ["金鍊", "金链"],
  ["金鏈", "金链"],
  ["銀鍊", "银链"],
  ["銀鏈", "银链"],
  ["鍊接", "链接"],
  ["鏈接", "链接"],
  ["鏈式", "链式"],
  ["鏈路", "链路"],
  ["鏈球", "链球"],
  ["鏈鋸", "链锯"],
  ["鏈狀", "链状"],
  ["鏈路層", "链路层"],
  ["資料鏈", "数据链"],
  ["價值鏈", "价值链"],
  ["生態鏈", "生态链"],
  ["生物鏈", "生物链"],
  ["冷鏈", "冷链"],
]
const FIX_MAP: Record<string, string> = (() => {
  const m: Record<string, string> = {}
  for (let i = 0; i < FIX_PHRASES.length; i++) m[FIX_PHRASES[i][0]] = FIX_PHRASES[i][1]
  return m
})()
// 长词优先：先命中「千錘百鏈」，才不会只替换成「千锤百鏈」
const FIX_RE = new RegExp(
  Object.keys(FIX_MAP)
    .sort((a, b) => b.length - a.length)
    .join("|"),
  "g"
)

function fixPhrases(input: string): string {
  if (!input) return input
  FIX_RE.lastIndex = 0
  return input.replace(FIX_RE, (m: string) => {
    const v = FIX_MAP[m]
    return v === undefined ? m : v
  })
}

/* ---- 兜底表：已经变成「链 X」的修真词再纠一次 ----
 * 站点有的章节原文本身就是「已被转坏的简体」（源里就写着 链气），单字表无从下手 ——
 * 下面这些词在中文里根本不存在（链气 / 链丹 / 链器 …），出现就是错字，按修真义直接纠正。
 * 只收「一定不是词」的组合，避免误伤 链条 / 链接 / 项链 这些真词。 */
const FIX_POST: [string, string][] = [
  ["链气", "炼气"], ["链丹", "炼丹"], ["链器", "炼器"], ["链化", "炼化"],
  ["链制", "炼制"], ["链狱", "炼狱"], ["链金", "炼金"], ["链体", "炼体"],
  ["链魂", "炼魂"], ["链药", "炼药"], ["链剑", "炼剑"], ["链成", "炼成"],
  ["链就", "炼就"], ["链心", "炼心"], ["链骨", "炼骨"], ["链脉", "炼脉"],
  ["链神", "炼神"], ["修链", "修炼"], ["淬链", "淬炼"], ["锤链", "锤炼"],
  ["锻链", "锻炼"], ["冶链", "冶炼"], ["精链", "精炼"], ["提链", "提炼"],
  ["磨链", "磨炼"], ["熔链", "熔炼"], ["凝链", "凝炼"], ["百链", "百炼"],
  ["千锤百链", "千锤百炼"], ["百链成钢", "百炼成钢"],
]
const FIX_POST_MAP: Record<string, string> = (() => {
  const m: Record<string, string> = {}
  for (let i = 0; i < FIX_POST.length; i++) m[FIX_POST[i][0]] = FIX_POST[i][1]
  return m
})()
const FIX_POST_RE = new RegExp(
  Object.keys(FIX_POST_MAP)
    .sort((a, b) => b.length - a.length)
    .join("|"),
  "g"
)

function fixPost(input: string): string {
  if (!input) return input
  FIX_POST_RE.lastIndex = 0
  return input.replace(FIX_POST_RE, (m: string) => {
    const v = FIX_POST_MAP[m]
    return v === undefined ? m : v
  })
}

/** 繁体 → 简体（只动汉字，标点与「」保持原样） */
const PROTECT_RE = new RegExp(PROTECT_LIST.join("|"), "g")

function toHans(input: string): string {
  if (!input) return ""
  // 先按词纠一遍「炼 / 链」这类单字层面分不出来的，再走单字表与白名单
  input = fixPhrases(input)
  let out = ""
  let last = 0
  PROTECT_RE.lastIndex = 0
  let m = PROTECT_RE.exec(input)
  while (m) {
    out += mapPlain(input.slice(last, m.index)) + mapKeepSeg(m[0])
    last = m.index + m[0].length
    m = PROTECT_RE.exec(input)
  }
  out += mapPlain(input.slice(last))
  // 最后兜一次：源文本本身就已经是「链气」这类坏简体的，单字表救不回来
  return fixPost(out)
}

/* ==========================================================================
 * 四、抓取引擎（隐藏 WKWebView，串行排队）
 * ========================================================================== */

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

function abs(u: string, base?: string): string {
  const raw = String(u || "").trim()
  if (!raw) return ""
  if (raw.indexOf("http://") === 0 || raw.indexOf("https://") === 0) return raw
  // 站点偶尔给协议相对地址（//cdn…/cover.jpg），旧写法会拼成 BASE + "//cdn…" 直接 404
  if (raw.indexOf("//") === 0) return "https:" + raw
  if (raw.indexOf("data:") === 0 || raw.indexOf("blob:") === 0) return raw
  // 抓到的 href 不该被当成可执行链接打开
  if (/^javascript:/i.test(raw)) return ""
  const root = base || BASE
  try {
    // ./ ../ 这类相对路径交给 URL 解析；运行时没有 URL 时走下面的旧逻辑
    return new URL(raw, root.charAt(root.length - 1) === "/" ? root : root + "/").href
  } catch (e) {}
  if (raw.charAt(0) === "/") return root + raw
  return root + "/" + raw
}

/** 给可能挂住的 Promise 兜一个超时：超时返回 fallback，原 Promise 后续结果直接丢弃。
 *  WKWebView 内容进程被回收时 evaluateJavaScript 可能永不返回，串行队列会跟着一起卡死，
 *  所以轮询类调用都应该过这一层（阅读页 read() 里那份 800ms 兜底是同一个思路）。 */
function withTimeout<T>(task: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: any = null
  const guard = new Promise<T>(resolve => {
    timer = setTimeout(() => resolve(fallback), ms)
  })
  return Promise.race([task, guard]).then(
    value => {
      if (timer) clearTimeout(timer)
      return value
    },
    () => {
      if (timer) clearTimeout(timer)
      return fallback
    }
  )
}

function pathOf(u: string): string {
  const s = u || ""
  const i = s.indexOf("://")
  if (i < 0) return s
  const rest = s.slice(i + 3)
  const slash = rest.indexOf("/")
  if (slash < 0) return "/"
  let p = rest.slice(slash)
  const q = p.indexOf("?")
  if (q >= 0) p = p.slice(0, q)
  const h = p.indexOf("#")
  if (h >= 0) p = p.slice(0, h)
  return p
}

function cut(s: string, n: number): string {
  const t = (s || "").replace(/\s+/g, " ").trim()
  return t.length > n ? t.slice(0, n) + "…" : t
}

/* ==========================================================================
 * 三、抓取引擎（隐藏 WKWebView）
 * ========================================================================== */

let engine: WebViewController | null = null
let chain: Promise<any> = Promise.resolve()
let challengeShown = false

function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task)
  chain = run.then(
    () => undefined,
    () => undefined
  )
  return run
}

async function getEngine(): Promise<WebViewController> {
  if (engine && !engine.isDisposed) return engine
  const v = new WebViewController({ preferredContentMode: "mobile" })
  try {
    // UI 之外继续跑 JS，避免收起界面后被挂起
    await v.setSettings({ inactiveSchedulingPolicy: "none" })
  } catch (e) {
    // 低版本系统忽略即可
  }
  engine = v
  return v
}

async function jsStr(v: WebViewController, body: string): Promise<string> {
  const r = await v.evaluateJavaScript<string>(body)
  return r == null ? "" : String(r)
}

/** 等用户把显示出来的网页划走 */
async function waitPresentClosed(v: WebViewController): Promise<void> {
  await new Promise<void>(resolve => {
    let done = false
    let timer: any = null
    const finish = () => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      resolve()
    }
    const handle = v.addEventListener("dismiss", finish) as any
    if (handle && typeof handle.catch === "function") handle.catch(() => {})
    timer = setTimeout(finish, 300000)
  })
}

/**
 * 设置页里的「过站点检测」：主动把网页显示出来，用户自己点 Cloudflare 的验证，
 * 划走之后这里再自检一次，把结果告诉用户。
 */
async function manualVerifySite(): Promise<{ ok: boolean; message: string }> {
  const v = await getEngine()
  try {
    await v.loadURL(BASE + "/")
  } catch (e) {}
  await sleep(600)
  // 先把「等页面关闭」挂上，再 present：有些实现 present 的 Promise 直到关闭才 resolve
  const closed = waitPresentClosed(v)
  try {
    await v.present({ fullscreen: true, navigationTitle: "完成站点验证后，下滑关闭本页" })
  } catch (e) {
    return { ok: false, message: "验证页打不开（" + msgOf(e) + "）。先把阅读界面退出，再点一次这个按钮。" }
  }
  await closed
  challengeShown = true
  try {
    await v.loadURL(BASE + "/")
  } catch (e) {}
  await sleep(1200)
  const blocked = await looksBlocked(v).catch(() => false)
  return blocked
    ? { ok: false, message: "看起来还在验证中。等页面自己跳转完成，再点一次这个按钮。" }
    : { ok: true, message: "已通过站点检测，现在可以正常取数了。" }
}

async function looksBlocked(v: WebViewController): Promise<boolean> {
  // 注意：正常页面里也有 __CF$cv$params，不能拿 challenge-platform 判断
  const js =
    'var t = (document.title || "").toLowerCase();' +
    'var b = document.body ? (document.body.innerText || "") : "";' +
    'return t.indexOf("just a moment") >= 0 || t.indexOf("attention required") >= 0 ||' +
    ' b.indexOf("Checking your browser") >= 0 || b.indexOf("验证您是人类") >= 0 ||' +
    ' b.indexOf("正在验证") >= 0 || !!document.querySelector("#challenge-form, #cf-challenge-running, .cf-browser-verification")'
  return await v.evaluateJavaScript<boolean>(js).catch(() => false)
}

/** 打开页面并等到 readyExpr 命中（不自动弹页面；被拦时提示去设置里手动过检测） */
async function openPage(url: string, readyExpr: string): Promise<WebViewController> {
  return await pollReady(url, readyExpr, true)
}

async function pollReady(url: string, readyExpr: string, allowManual: boolean): Promise<WebViewController> {
  const v = await getEngine()
  try {
    await v.loadURL(url)
  } catch (e) {
    // loadURL 在挑战页/被替换导航时可能返回 false，继续轮询即可
  }
  const target = pathOf(url)
  // 用真实时钟算截止时间：旧写法只累加 sleep 的 600ms，每轮 evaluateJavaScript
  // 本身的耗时没算进去，页面卡的时候实际等待会远超 90 秒，串行队列也跟着堵。
  const startedAt = Date.now()
  const deadline = startedAt + 90000
  let lastBlockedCheckAt = 0
  while (Date.now() < deadline) {
    const loc = await withTimeout(jsStr(v, "return location.href"), 3000, "")
    const same = pathOf(loc) === target
    if (same) {
      const ready = await withTimeout(
        v.evaluateJavaScript<boolean>(`return !!(${readyExpr})`),
        3000,
        false
      )
      if (ready) return v
    }
    // 风控判定每轮都要多跑一次页面 JS，3 秒查一次足够，别和就绪轮询抢 WebView
    if (allowManual && same && Date.now() - startedAt >= 7000 && Date.now() - lastBlockedCheckAt >= 3000) {
      lastBlockedCheckAt = Date.now()
      // 被风控拦下：不再自己弹页面（弹不出来还卡住），交给用户在设置里主动过检测
      if (await withTimeout(looksBlocked(v), 3000, false)) {
        throw new Error("被站点风控拦住了：请到「设置 → 过站点检测」点一下，过完再回来")
      }
    }
    await sleep(Math.min(600, Math.max(0, deadline - Date.now())))
  }
  throw new Error("页面打开超时（可能被站点拦截）：" + pathOf(url))
}

/* ==========================================================================
 * 五、页面内取数脚本（在 WebView 里跑，返回 JSON 字符串）
 * ========================================================================== */

const JS_RANK = `
const items = [];
function clean(s) { return (s || '').replace(/\\s+/g, ' ').trim(); }
document.querySelectorAll('#article_list_content > li').forEach(function (li) {
  const a = li.querySelector('.newnav h3 a') || li.querySelector('h3 a');
  if (!a) return;
  const href = a.getAttribute('href') || '';
  let id = '';
  if (href.indexOf('/book/') >= 0) id = href.split('/book/')[1].split('.')[0];
  const imgEl = li.querySelector('img');
  let cover = '';
  if (imgEl) {
    cover = imgEl.getAttribute('data-original') || imgEl.getAttribute('data-src') || imgEl.getAttribute('src') || '';
    if (cover) { try { cover = new URL(cover, location.href).href } catch (e2) {} }
    if (cover.indexOf('user.png') >= 0 || cover.indexOf('nopic') >= 0) cover = '';
  }
  const labels = li.querySelectorAll('.labelbox label');
  // labelbox 里可能有两项（作者、连载状态），也可能三项（作者、分类、状态）。
  // 这里把状态词单独挑出来，剩下的才当作者 / 分类 —— 卡片上就不会把分类当状态显示。
  const labs = [];
  for (let k = 0; k < labels.length; k++) {
    const tx = clean(labels[k].textContent).replace(/^作者[:：]\s*/, '');
    if (tx && labs.indexOf(tx) < 0) labs.push(tx);
  }
  const statWords = ['已完结', '连载中', '连载', '完本', '完结', '全本'];
  let stat = '';
  const rest = [];
  for (let k = 0; k < labs.length; k++) {
    let hitw = '';
    if (labs[k].length <= 8) {
      for (let w = 0; w < statWords.length; w++) {
        if (labs[k].indexOf(statWords[w]) >= 0) { hitw = statWords[w]; break; }
      }
    }
    if (hitw && !stat) stat = labs[k]; else rest.push(labs[k]);
  }
  // 有些榜单的 labelbox 只有「分类 + 状态」没有作者，别把分类当作者名显示
  const catWords = ['玄幻奇幻', '武侠仙侠', '现代都市', '历史军事', '科幻小说', '游戏竞技', '恐怖灵异', '言情小说', '动漫同人', '其他类型'];
  let au = rest.length > 0 ? rest[0] : '';
  let cat = rest.length > 1 ? rest[1] : '';
  if (au && catWords.indexOf(au) >= 0) { cat = au; au = ''; }
  const introEl = li.querySelector('ol.ellipsis_2');
  const latestEl = li.querySelector('.zxzj a');
  items.push({
    id: id,
    title: clean(a.textContent),
    author: au,
    cat: cat,
    status: stat,
    intro: introEl ? clean(introEl.textContent) : '',
    latest: latestEl ? clean(latestEl.textContent) : '',
    latestUrl: latestEl ? (latestEl.getAttribute('href') || '') : '',
    cover: cover
  });
});
let maxPage = 1;
const lastA = document.querySelector('#pagelink a.ngroup');
if (lastA) {
  const seg = (lastA.getAttribute('href') || '').split('_').pop() || '';
  const n = parseInt(seg.split('.')[0], 10);
  if (n > 0) maxPage = n;
}
let curPage = 1;
const curEl = document.querySelector('#pagelink strong');
if (curEl) {
  const m = parseInt(clean(curEl.textContent), 10);
  if (m > 0) curPage = m;
}
return JSON.stringify({ items: items, maxPage: maxPage, current: curPage });
`

const JS_BOOK = `
const out = { id: '', title: '', author: '', cat: '', size: '', status: '', update: '', intro: '', cover: '', startUrl: '', chapters: [], tags: [] };
function clean(s) { return (s || '').replace(/\\s+/g, ' ').trim(); }

const root = document.querySelector('.booknav2');
if (root) {
  const h1 = root.querySelector('h1 a');
  if (h1) {
    out.title = clean(h1.textContent);
    const href = h1.getAttribute('href') || '';
    if (href.indexOf('/book/') >= 0) out.id = href.split('/book/')[1].split('.')[0];
  }
  const ps = root.querySelectorAll('p');
  for (let i = 0; i < ps.length; i++) {
    const t = clean(ps[i].textContent);
    if (t.indexOf('作者') === 0) out.author = t.split(/[:：]/).pop().trim();
    else if (t.indexOf('分类') === 0) out.cat = t.split(/[:：]/).pop().trim();
    else if (t.indexOf('更新') === 0) {
      const d = t.match(/[0-9]{4}-[0-9]{2}-[0-9]{2}/);
      out.update = d ? d[0] : '';
    } else if (t.indexOf('万字') >= 0) {
      const arr = t.split('|');
      out.size = (arr[0] || '').trim();
      out.status = arr.length > 1 ? arr[1].trim() : '';
    }
  }
}
// 封面优先读 og:image（详情页 head 里有绝对直链，./files 那种相对路径也一并解析成绝对）
let cv = '';
const og = document.querySelector('meta[property="og:image"]') || document.querySelector('meta[name="og:image"]');
if (og) cv = og.getAttribute('content') || '';
if (!cv) {
  const coverEl = document.querySelector('.bookimg2 img') || document.querySelector('.bookimg img') || document.querySelector('#bookimg img') || document.querySelector('.booknav2 img');
  if (coverEl) cv = coverEl.getAttribute('data-original') || coverEl.getAttribute('data-src') || coverEl.getAttribute('src') || '';
}
if (cv) {
  try { cv = new URL(cv, location.href).href } catch (e2) {}
  if (cv.indexOf('user.png') >= 0) cv = '';
  if (cv.indexOf('nocover') >= 0) cv = '';
  out.cover = cv;
}
const introEl = document.querySelector('#tab_info .navtxt');
if (introEl) {
  const p = introEl.querySelector('p');
  let s = clean(p ? p.textContent : introEl.textContent);
  const kw = s.indexOf('小说关键词');
  if (kw > 0) s = s.slice(0, kw).trim();
  out.intro = s;
}
const starts = document.querySelectorAll('.addbtn a');
for (let i = 0; i < starts.length; i++) {
  const u = starts[i].getAttribute('href') || '';
  if (u.indexOf('index.html') >= 0) { out.startUrl = u; break; }
}
if (!out.startUrl && out.id) out.startUrl = '/book/' + out.id + '/index.html';
const chs = document.querySelectorAll('#tab_chapters li a');
for (let i = 0; i < chs.length && i < 12; i++) {
  const sp = chs[i].querySelector('span');
  const sm = chs[i].querySelector('small');
  out.chapters.push({
    title: clean(sp ? sp.textContent : chs[i].textContent),
    url: chs[i].getAttribute('href') || '',
    date: clean(sm ? sm.textContent : '')
  });
}
const tgs = document.querySelectorAll('#tagul a');
for (let i = 0; i < tgs.length; i++) out.tags.push(clean(tgs[i].textContent));
return JSON.stringify(out);
`

const JS_TOC = `
const out = [];
function clean(s) { return (s || '').replace(/\\s+/g, ' ').trim(); }
function harvest(nodes) {
  const arr = [];
  for (let i = 0; i < nodes.length; i++) {
    arr.push({ title: clean(nodes[i].textContent), url: nodes[i].getAttribute('href') || '' });
  }
  return arr;
}
let html = '';
try {
  const r = await fetch('/ajax_novels/chapterlist/__BOOK__.html', { credentials: 'include' });
  if (r && r.ok) html = await r.text();
} catch (e) { html = ''; }
if (html && html.length > 100) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const nodes = doc.querySelectorAll('li[data-num] a');
  if (nodes.length > 0) {
    const arr = harvest(nodes);
    for (let i = 0; i < arr.length; i++) out.push(arr[i]);
  }
}
if (out.length === 0) {
  const more = document.querySelector('#loadmore');
  if (more) more.click();
  for (let i = 0; i < 24; i++) {
    await new Promise(function (res) { setTimeout(res, 500); });
    if (document.querySelectorAll('#allchapter li').length > 100) break;
  }
  let nodes = document.querySelectorAll('#allchapter li[data-num] a');
  if (nodes.length === 0) nodes = document.querySelectorAll('#allchapter li a');
  const arr = harvest(nodes);
  for (let i = 0; i < arr.length; i++) out.push(arr[i]);
}
return JSON.stringify(out);
`

const JS_CHAP = `
const NL = String.fromCharCode(10);
const parts = [];
function walk(node) {
  if (!node) return;
  if (node.nodeType === 3) { parts.push(node.nodeValue || ''); return; }
  if (node.nodeType !== 1) return;
  const tag = (node.nodeName || '').toLowerCase();
  if (tag === 'br') { parts.push(NL); return; }
  if (tag === 'script' || tag === 'style' || tag === 'ins' || tag === 'iframe' || tag === 'a') return;
  const cls = node.className ? String(node.className) : '';
  if (cls.indexOf('txtad') >= 0) return;
  const block = (tag === 'p' || tag === 'div');
  if (block) parts.push(NL);
  const kids = node.childNodes || [];
  for (let i = 0; i < kids.length; i++) walk(kids[i]);
  if (block) parts.push(NL);
}
const box = document.querySelector('#txtcontent');
if (box) walk(box);
const h1 = document.querySelector('.txtnav h1');
const pager = [];
const pa = document.querySelectorAll('.page1 a');
for (let i = 0; i < pa.length; i++) {
  pager.push({
    title: (pa[i].textContent || '').replace(/\\s+/g, ' ').trim(),
    url: pa[i].getAttribute('href') || ''
  });
}
const infoEl = document.querySelector('.txtinfo');
return JSON.stringify({
  title: h1 ? (h1.textContent || '').replace(/\\s+/g, ' ').trim() : (document.title || ''),
  text: parts.join(''),
  pager: pager,
  info: infoEl ? (infoEl.textContent || '').replace(/\\s+/g, ' ').trim() : '',
  url: location.href
});
`

/* ==========================================================================
 * 六、数据层（类型、内存缓存、四个 getter、阅读记录）
 * ========================================================================== */

/** 状态词归一：只认这六种，分类名 / 字数一律当空，卡片上就不会「作者 · 玄幻奇幻」 */
function statusWord(s?: string): string {
  const text = flat(s || "")
  if (!text || text.length > 10) return ""
  const words = ["已完结", "连载中", "连载", "完本", "完结", "全本"]
  for (let i = 0; i < words.length; i++) if (text.indexOf(words[i]) >= 0) return words[i]
  return ""
}

/** 完本口径（全本 / 完本 / 完结 / 已完结） */
function isDoneStatus(s?: string): boolean {
  const w = statusWord(s)
  return w === "全本" || w === "完本" || w === "完结" || w === "已完结"
}

/** 老缓存里 status 可能存的是分类名：读缓存时统一过一遍状态词 */
function sanitizeRankData(d: RankData): RankData {
  const items: RankItem[] = []
  for (let i = 0; i < d.items.length; i++) {
    const it = d.items[i]
    const w = statusWord(it.status)
    // 老缓存把分类塞在 status 里：认不出状态词时把它挪到分类那一格，别丢信息
    const ct = it.cat || (w ? "" : flat(it.status))
    items.push({ ...it, status: w, cat: ct })
  }
  return { items: items, maxPage: d.maxPage, current: d.current }
}

type RankItem = {
  id: string
  title: string
  author: string
  status: string
  /** 分类名单独存一份：榜单 / 书架卡片只显示状态，搜索卡片才用它 */
  cat?: string
  intro: string
  latest: string
  latestUrl: string
  cover?: string
  // 起点榜单没有「最新章节」，用这一行放它自己的口径（月票数），样式和 latest 那行一致
  note?: string
}

type RankData = { items: RankItem[]; maxPage: number; current: number }

type TocItem = { title: string; url: string }

type BookData = {
  id: string
  title: string
  author: string
  cat: string
  size: string
  status: string
  update: string
  intro: string
  cover: string
  startUrl: string
  chapters: { title: string; url: string; date: string }[]
  tags: string[]
}

type ChapterData = {
  title: string
  text: string
  pager: { title: string; url: string }[]
  info: string
  url: string
  paragraphs?: string[]
  body?: string
  /** 缓存结构版本：广告清洗改成按词表判之后，老缓存（已被内置词表删干净）不再复用 */
  schema?: number
  prevUrl?: string
  nextUrl?: string
}

type Recent = {
  bookId: string
  bookTitle: string
  chapterUrl: string
  chapterTitle: string
  ts: number
  cover?: string
  /** 章内滚动位置（pt）：续读回到上次离开的那一段 */
  y?: number
}

const store = new Map<string, any>()
const storeTs = new Map<string, number>()
const STORE_LIMIT = 60

/** 读内存缓存并刷新 LRU 顺序：刚用过的别被下一批榜单 / 目录挤掉 */
function storeGet(key: string): any {
  if (!store.has(key)) return undefined
  const value = store.get(key)
  store.delete(key)
  store.set(key, value)
  return value
}

function storePut(key: string, value: any) {
  storePutAt(key, value, Date.now())
}

/** 带原始抓取时间入内存：从磁盘读回来的旧数据不能假装是刚抓的，过期判断靠它 */
function storePutAt(key: string, value: any, ts: number) {
  // 更新已有 key 时先删再写：既刷新顺序，也不会在满员时白白淘汰最旧的一项
  if (store.has(key)) store.delete(key)
  while (store.size >= STORE_LIMIT) {
    const first = store.keys().next()
    if (first.done) break
    store.delete(first.value)
    storeTs.delete(first.value)
  }
  store.set(key, value)
  storeTs.set(key, ts)
}

/** 这份内存缓存抓了多久了（毫秒）；没记过时间当作很旧 */
function storeAge(key: string): number {
  const ts = storeTs.get(key)
  return ts ? Date.now() - ts : Number.MAX_SAFE_INTEGER
}

/* --------------------------------------------------------------------------
 * 二级缓存：把 目录 / 章节正文 / 书籍详情 落到 Storage
 * 上面那个 Map 只活到脚本退出为止 —— 这就是「退出脚本再进来，同一本书还得重新加载」的原因。
 * 这里每一项单独一个 key，配一张索引表（最近使用的排前面），超出条数就淘汰最旧的；
 * 单项太大（几百万字的大目录）宁可不落盘，也不把 Storage 撑爆。
 * 设置 - 系统里的「清除章节缓存」会把内存和磁盘两级一起清空。
 * -------------------------------------------------------------------------- */
const DISK_CHAP_PREFIX = "cache.chap.v4."
const DISK_CHAP_INDEX = "cache.chap.index"
/**
 * 章节缓存结构版本：2 = 缓存里保留广告原文，清理由显示层按当前屏蔽词表做
 * 3 = 繁简表（含异体字补丁 / 词级纠错）改过一轮；4 = 追加「链 X → 炼 X」兜底，旧缓存里的正文是旧表转出来的，必须作废重取。
 * 注意：正文的繁转简是在「入缓存时」做的，所以以后只要动 toHans 的表，这个数字就要 +1，
 * 否则已经缓存过的章节会一直停在旧转换结果上 —— 表现就是「改了表却没变化」。
 */
const CHAP_SCHEMA = 4
// 目录 / 详情缓存里也存着「已经转好的标题」：版本一变就把旧 key 整个作废（旧条目交给 LRU 淘汰），
// 不然改完繁简表，目录里那些章名还是旧表转出来的字。
const DISK_TOC_PREFIX = "cache.toc.v4."
const DISK_TOC_INDEX = "cache.toc.index"
const DISK_BOOK_PREFIX = "cache.book.v4."
const DISK_BOOK_INDEX = "cache.book.index"
const DISK_RANK_PREFIX = "cache.rank.v1."
const DISK_RANK_INDEX = "cache.rank.index"
const DISK_KEEP_CHAP = 30
const DISK_KEEP_TOC = 20
const DISK_KEEP_BOOK = 20
const DISK_KEEP_RANK = 24
const DISK_MAX_CHAP = 60000
const DISK_MAX_TOC = 120000
const DISK_MAX_BOOK = 120000
const DISK_MAX_RANK = 120000
/* 过期口径：榜单 30 分钟、详情/目录 6 小时。过期不是删掉重等，而是先把旧的顶上显示、
   后台悄悄抓一份新的换上（stale-while-revalidate），页面靠 CACHE_CH 通知换数据。 */
const RANK_TTL = 30 * 60 * 1000
const BOOK_TTL = 6 * 3600 * 1000
const CACHE_CH = channel<[string]>()
// 当前 Tab 被再次点击时广播 Tab 下标：页面已在最顶部就刷新，不在顶部系统自己滚回顶部
const TAB_RESELECT_CH = channel<[number]>()

type DiskRef = { k: string; ts: number }

/** URL / bookId 太长不能直接当 key（部分运行环境有长度上限），压成一个短哈希 */
function refKey(id: string): string {
  let h = 5381
  for (let i = 0; i < id.length; i++) h = ((h * 33) ^ id.charCodeAt(i)) >>> 0
  return "c" + h.toString(36)
}

function diskIndex(indexKey: string): DiskRef[] {
  const raw = Storage.get<DiskRef[]>(indexKey)
  if (!raw || !Array.isArray(raw)) return []
  const out: DiskRef[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (item && item.k) out.push(item)
  }
  return out
}

/** 读盘：命中就把这一项提到索引最前面（LRU），没命中返回 null。ts 是当初抓取的时间 */
function diskReadEntry(indexKey: string, prefix: string, id: string): { data: any; ts: number } | null {
  const key = refKey(id)
  const list = diskIndex(indexKey)
  let at = -1
  for (let i = 0; i < list.length; i++) if (list[i].k === key) at = i
  if (at < 0) return null
  const hit: any = Storage.get(prefix + key)
  if (!hit || hit.id !== id) return null
  if (at > 0) {
    const next = list.slice()
    next.unshift(next.splice(at, 1)[0])
    Storage.set(indexKey, next)
  }
  return { data: hit.data, ts: Number(hit.ts) || 0 }
}

function diskRead(indexKey: string, prefix: string, id: string): any {
  const entry = diskReadEntry(indexKey, prefix, id)
  return entry ? entry.data : null
}

/** 写盘：超长直接放弃；写完顺手淘汰超出条数的旧项 */
function diskWrite(indexKey: string, prefix: string, id: string, data: any, keep: number, maxSize: number) {
  let size = 0
  if (data && typeof data.text === "string") size = data.text.length
  else {
    try {
      size = JSON.stringify(data).length
    } catch (e) {
      size = maxSize + 1
    }
  }
  if (size > maxSize) return
  const key = refKey(id)
  try {
    Storage.set(prefix + key, { id: id, data: data, ts: Date.now() })
  } catch (e) {
    return
  }
  const list = diskIndex(indexKey).filter(item => item.k !== key)
  list.unshift({ k: key, ts: Date.now() })
  const kept = list.slice(0, keep)
  for (let i = keep; i < list.length; i++) {
    try {
      Storage.remove(prefix + list[i].k)
    } catch (e) {}
  }
  Storage.set(indexKey, kept)
}

/**
 * 清除所有缓存：内存里的榜单/详情/正文，加上磁盘上的章节、目录、书籍详情。
 * 刻意不动的：书架（favs）、阅读记录与阅读位置（recent / progress）、
 * 书架卡片要用的简介与作者（book.meta / author.cache）、阅读偏好、榜单偏好、搜索记录。
 */
function clearAllCache() {
  store.clear()
  storeTs.clear()
  coverDiskClear()
  const pairs: { index: string; prefix: string }[] = [
    { index: DISK_CHAP_INDEX, prefix: DISK_CHAP_PREFIX },
    { index: DISK_TOC_INDEX, prefix: DISK_TOC_PREFIX },
    { index: DISK_BOOK_INDEX, prefix: DISK_BOOK_PREFIX },
    { index: DISK_RANK_INDEX, prefix: DISK_RANK_PREFIX },
  ]
  for (let p = 0; p < pairs.length; p++) {
    const list = diskIndex(pairs[p].index)
    for (let i = 0; i < list.length; i++) {
      try {
        Storage.remove(pairs[p].prefix + list[i].k)
      } catch (e) {}
    }
    try {
      Storage.remove(pairs[p].index)
    } catch (e) {}
  }
}

/* 过期缓存的后台刷新：同一份数据同时只抓一次，抓完广播 key，正在看的页面自己换上新数据。
   失败就静默留着旧的——反正旧的已经在显示了，下次打开再试。 */
const REFRESHING: Record<string, boolean> = {}
function refreshInBackground(key: string, job: () => Promise<any>): void {
  if (REFRESHING[key]) return
  REFRESHING[key] = true
  job()
    .then(() => {
      delete REFRESHING[key]
      CACHE_CH.emit(key)
    })
    .catch(() => {
      delete REFRESHING[key]
    })
}

/** 屏蔽词表清洗：去空、去重、单条 24 字上限、最多 200 条 */
function sanitizeBlockWords(list: any): string[] {
  const out: string[] = []
  const seen: Record<string, boolean> = {}
  if (!Array.isArray(list)) return out
  for (let i = 0; i < list.length && out.length < 200; i++) {
    const raw = typeof list[i] === "string" ? list[i] : ""
    const word = flat(raw).slice(0, 24)
    if (!word) continue
    const key = word.toLowerCase()
    if (seen[key]) continue
    seen[key] = true
    out.push(word)
  }
  return out
}

/**
 * 自定义屏蔽词：命中就整段删掉（广告词也走这条，用户能自己增删）。
 * 判定放宽一档 —— 先按原文小写匹配，再把空白和 ⊥ · ｜ 这类分隔符去掉再匹配一次，
 * 这样站点把关键词拆开写（「最⊥新⊥小⊥说」）也能拦住。
 */
function hitBlockWord(line: string, words: string[]): boolean {
  if (!words || words.length === 0) return false
  const low = line.toLowerCase()
  const key = low.replace(AD_GAP_RE, "").replace(AD_JUNK_RE, "")
  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (!word) continue
    const w = word.toLowerCase()
    if (low.indexOf(w) >= 0) return true
    const squeezed = w.replace(AD_GAP_RE, "").replace(AD_JUNK_RE, "")
    // 只有原文里真被塞了空白 / ⊥ · ｜ 之类，压缩后的 key 才和原文不同，这时才比对压缩词
    if (key !== low && squeezed && key.indexOf(squeezed) >= 0) return true
  }
  return false
}

function tidy(raw: string, block?: string[]): string[] {
  const out: string[] = []
  const lines = (raw || "").split("\n")
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/^[\s\u3000]+/, "").replace(/[\s\u3000]+$/, "")
    if (!line) continue
    if (/^https?:/i.test(line)) continue
    if (line.indexOf("101kks") >= 0) continue
    if (line.indexOf("101看书") >= 0 || line.indexOf("101看書") >= 0) continue
    // 屏蔽词：命中整段删掉
    if (block && block.length > 0 && hitBlockWord(line, block)) continue
    const cleaned = stripAdInline(line, block)
    if (!cleaned) continue
    out.push(toHans(cleaned))
  }
  return out
}

/* ---- 正文广告行清理 ----
 * 站点把广告塞在正文里，两种写法：
 *   1) 用 ⊥ · ｜ 这类分隔符把关键词拆开，绕开简单的字符串过滤，如「最⊥新⊥小⊥说⊥在⊥⊥⊥首⊥发！」；
 *   2) 整句塞站名与域名，如「本书首发 读小说选 101 看书网，101🅺🅺🅢.🅒🅞🅜超省心，提供给你无错章节…」。
 * 判法：先去掉空白和分隔符再查关键词（这样拆字也能命中），再补两条形态判据：
 * 分隔符密度、圈字母（🅺🅺🅢）个数。正常正文几乎不可能同时满足。
 */
const AD_GAP_RE = /[\s\u3000\u00a0\u200b-\u200d\u2060\ufeff]/g
const AD_JUNK_RE = /[⊥·•‧∙⋅・|｜︱┃┆│¦‖/\\_—–~～^*#@+=<>[\]()（）【】「」『』]/g
const AD_SEP_RE = /[⊥·•‧∙⋅・|｜︱┃┆│¦‖]/g
const AD_FANCY_RE = /[\u{1F130}-\u{1F189}]/gu

const AD_STRONG = [
  "101kks",
  "101看书",
  "101看書",
  "看书网",
  "看書網",
  "读小说",
  "讀小說",
  "小说选",
  "小說選",
  "无错章节",
  "無錯章節",
  "无乱序",
  "無亂序",
  "阅读体验",
  "閱讀體驗",
  "本书首发",
  "本書首發",
  "收藏本站",
  "加入书签",
  "加入書籤",
  "请记住本站",
  "請記住本站",
  "永久域名",
  "最新域名",
  "最新章节",
  "最新章節",
  "请勿转载",
  "請勿轉載",
  "www.",
]
const AD_WEAK = ["免费阅读", "免費閱讀", "全文字", "小说网", "小說網", "无错", "無錯", "txt下载", "章节报错", "章節報錯"]
/** 内置广告词表（= 默认屏蔽词表）。删掉表里某个词，就等于不再按这个词清广告 */
const DEFAULT_AD_WORDS = AD_STRONG.concat(AD_WEAK)

/**
 * 广告行判定。words 不传 = 用内置词表；传了（哪怕空数组）= 完全按这张表判，
 * 所以用户删掉的词不会再删正文，加进去的词立刻当广告词用。
 */
function isAdLine(line: string, words?: string[]): boolean {
  const key = line.replace(AD_GAP_RE, "").replace(AD_JUNK_RE, "").toLowerCase()
  if (!key) return true
  const list = words === undefined ? DEFAULT_AD_WORDS : words
  if (list.length > 0 && hitBlockWord(line, list)) return true
  // 101 + 字母（101kks / 101KKs.com 之类被拆过的域名）
  if (/101[a-z]{2,}/.test(key)) return true
  let weak = 0
  for (let i = 0; i < AD_WEAK.length; i++) {
    if (list.indexOf(AD_WEAK[i]) < 0) continue
    if (key.indexOf(AD_WEAK[i]) >= 0) weak++
  }
  if (weak >= 2) return true
  if (weak >= 1 && key.length <= 24) return true
  // 分隔符密度：正常行几乎不会出现 4 个以上的 ⊥ · ｜
  const compact = line.replace(AD_GAP_RE, "")
  const seps = (line.match(AD_SEP_RE) || []).length
  if (seps >= 4 && compact.length > 0 && seps / compact.length >= 0.18) return true
  // 圈字母（🅺🅢 之类）成串出现，基本只可能是伪装过的域名
  if ((line.match(AD_FANCY_RE) || []).length >= 2) return true
  return false
}

/** 按中文句末标点切句，避免用后行断言（不同 JS 引擎支持不一致） */
function splitSentences(line: string): string[] {
  const out: string[] = []
  let buf = ""
  for (let i = 0; i < line.length; i++) {
    const ch = line.charAt(i)
    buf += ch
    if (ch === "。" || ch === "！" || ch === "？" || ch === "!" || ch === "?" || ch === "；" || ch === ";") {
      out.push(buf)
      buf = ""
    }
  }
  if (buf) out.push(buf)
  return out
}

/** 广告关键词在原始行里第一次出现的位置；找不到返回 -1 */
function adCutIndex(line: string, words?: string[]): number {
  const list = words === undefined ? DEFAULT_AD_WORDS : words
  const low = line.toLowerCase()
  let best = -1
  for (let i = 0; i < list.length; i++) {
    const word = list[i]
    if (!word) continue
    const at = low.indexOf(word.toLowerCase())
    if (at > 0 && (best < 0 || at < best)) best = at
  }
  return best
}

/**
 * 行内去广告：广告常常粘在正文段落尾巴上（同一个 <br> 段），
 * 整行丢弃会把正文一起删掉，所以先按句切，只丢广告那几句；
 * 粘成一整句（没有句号隔开）时，从广告关键词处截断，保住前半段正文。
 */
function stripAdInline(line: string, words?: string[]): string {
  if (!isAdLine(line, words)) return line
  const parts = splitSentences(line)
  if (parts.length <= 1) {
    const cut = adCutIndex(line, words)
    if (cut >= 4) {
      const head = line.slice(0, cut).replace(/[\s\u3000]+$/, "")
      if (head.length >= 4 && !isAdLine(head, words)) return head
    }
    return ""
  }
  let kept = ""
  for (let i = 0; i < parts.length; i++) {
    if (isAdLine(parts[i], words)) continue
    kept += parts[i]
  }
  kept = kept.trim()
  return kept.length >= 4 ? kept : ""
}

/** 章节头部信息：站点给的是「2024-10-15 14:57:41 作者： 米饭的米」，阅读页只要时间 */
function readerInfoText(info?: string): string {
  const text = flat(punctOf(toHans(info || "")))
  if (!text) return ""
  const i = text.indexOf("作者")
  const head = i >= 0 ? text.slice(0, i) : text
  return head.replace(/[|｜,，、;；:：\s]+$/, "").trim()
}

function rankKeyOf(type: string, cat: number, status: number, page: number): string {
  if (isQidianRank(type)) return "qdrank:" + (type === "qdhotsales" ? "hotsales" : "yuepiao") + ":" + cat + ":" + page
  return "rank:" + `${BASE}/novels/${type}_${cat}_${status}_${page}.html`
}

/** 榜单读法：内存 → 磁盘 → 网络。30 分钟内的直接用；过期先顶上显示、后台刷新换新 */
async function getRank(type: string, cat: number, status: number, page: number): Promise<RankData> {
  const key = rankKeyOf(type, cat, status, page)
  const hit = storeGet(key)
  if (hit) {
    if (storeAge(key) > RANK_TTL) refreshInBackground(key, () => fetchRankFresh(type, cat, status, page))
    return sanitizeRankData(hit as RankData)
  }
  const disk = diskReadEntry(DISK_RANK_INDEX, DISK_RANK_PREFIX, key)
  if (disk && disk.data && Array.isArray(disk.data.items) && disk.data.items.length > 0) {
    storePutAt(key, disk.data, disk.ts)
    if (Date.now() - disk.ts > RANK_TTL) refreshInBackground(key, () => fetchRankFresh(type, cat, status, page))
    if (isQidianRank(type)) indexQdCovers(disk.data as RankData)
    return sanitizeRankData(disk.data as RankData)
  }
  return fetchRankFresh(type, cat, status, page)
}

async function fetchRankFresh(type: string, cat: number, status: number, page: number): Promise<RankData> {
  // 起点两个榜走 m.qidian.com（服务端直出），字段与分页规则都不一样，单独一条路
  if (isQidianRank(type)) return await fetchQidianRankFresh(type, cat, page)
  const url = `${BASE}/novels/${type}_${cat}_${status}_${page}.html`
  const key = "rank:" + url
  return serial(async () => {
    const v = await openPage(url, "document.querySelector('#article_list_content')")
    const raw = await jsStr(v, JS_RANK)
    const data = JSON.parse(raw) as RankData
    const list: RankItem[] = []
    const metas: { id: string; intro: string; status: string; cover: string; cat: string; title: string; author: string }[] = []
    for (let i = 0; i < data.items.length; i++) {
      const it = data.items[i]
      // 状态只留状态词：榜单卡片按「作者 · 状态」显示，不把分类混进去
      const rawStatus = toHans(it.status)
      const st = statusWord(rawStatus) || (isDoneStatus(rawStatus) ? "全本" : "")
      // 卡片统一显示「作者 · 分类 · 连载/全本」：卡片自带分类就用它，其次用详情页缓存过的分类，
      // 最后退回当前榜单筛的分类（榜单本身就是按这个分类筛出来的），选了「全部」且都没有则留空
      const ct = toHans(it.cat || "") || metaOf(it.id).cat || (cat > 0 ? nameOfCatIn(type, cat) : "")
      // 顺手把简介 / 连载状态 / 分类存进卡片缓存，书架卡片靠它显示（一页只写一次 Storage）
      const intro = toHans(it.intro)
      metas.push({
        id: it.id,
        intro: intro,
        status: st,
        cover: it.cover || "",
        cat: ct,
        title: toHans(it.title),
        author: toHans(it.author),
      })
      list.push({
        id: it.id,
        title: toHans(it.title),
        author: toHans(it.author),
        status: st,
        cat: ct,
        intro: intro,
        latest: toHans(it.latest),
        latestUrl: it.latestUrl,
        cover: it.cover || "",
      })
    }
    const res: RankData = { items: list, maxPage: data.maxPage, current: data.current }
    cacheMetaMany(metas)
    storePut(key, res)
    diskWrite(DISK_RANK_INDEX, DISK_RANK_PREFIX, key, res, DISK_KEEP_RANK, DISK_MAX_RANK)
    return res
  })
}

/* ---------------------------------------------------------------- 起点榜单
 * 起点 www 站有腾讯反爬（202 + probe.js），桌面直连拿不到书单；
 * m.qidian.com 的移动站是服务端直出，一页 20 本、没有分页，
 * 书名 / 封面 / 简介 / 作者·分类·字数 全在 HTML 里（月票榜多一个票数）。
 * 走和 101 站一样的隐藏 WebView 取数，避免 UA / CORS / 反爬三件事。
 */

/** true = 起点那两个榜（数据源、分类体系、分页规则都和 101 站不同） */
function isQidianRank(type: string): boolean {
  return type === "qdyuepiao" || type === "qdhotsales"
}

/** 起点榜单接口（页面自己翻页用的同一个）：一页 20 本、total 100，isLast 标最后一页 */
const QD_PAGE_JS = `
const hit = /(?:^|; )_csrfToken=([^;]+)/.exec(String(document.cookie || ''));
const tok = hit ? hit[1] : '';
const t = Math.floor(Date.now() / 1000);
const q = '/webcommon/rank/__TYPE__list?gender=male&pageNum=__PAGE__' + '__CAT__' + '&_csrfToken=' + encodeURIComponent(tok);
let text = '';
try {
  const r = await fetch(q, {
    credentials: 'include',
    headers: { 'X-Yuew-time': String(t), 'X-Yuew-sign': '', 'X-D': '0' }
  });
  text = await r.text();
} catch (e) {
  text = '';
}
return text;
`

type QdRecord = {
  bid: string
  bName: string
  bAuth: string
  cat: string
  cnt: string
  desc: string
  rankCnt: string
}

type QdPage = {
  code: number
  msg?: string
  data?: { total?: number; isLast?: number; records?: QdRecord[] }
}

function qdPageJs(type: string, cat: number, page: number): string {
  const path = type === "qdhotsales" ? "hotsales" : "yuepiao"
  return QD_PAGE_JS.replace("__TYPE__", path)
    .replace("__PAGE__", String(page))
    .replace("__CAT__", cat > 0 ? "&catId=" + cat : "")
}

/** 一页起点榜读过就把封面记进索引（缓存命中也补记，避免老缓存漏掉） */
function indexQdCovers(data: RankData): void {
  if (!data || !data.items || data.items.length === 0) return
  const rows: { title: string; author: string; cover: string }[] = []
  for (let i = 0; i < data.items.length; i++) {
    const it = data.items[i]
    if (!it || !it.title || !it.cover) continue
    rows.push({ title: it.title, author: it.author || "", cover: it.cover })
  }
  rememberQdCovers(rows)
}

async function fetchQidianRankFresh(type: string, cat: number, page: number): Promise<RankData> {
  const path = type === "qdhotsales" ? "hotsales" : "yuepiao"
  const key = "qdrank:" + path + ":" + cat + ":" + page
  return serial(async () => {
    const v = await getEngine()
    // 接口和榜单页同源就能用：WebView 还没站在 m.qidian.com 上时，先打开一页榜单把 cookie 带上
    const cur = await jsStr(v, "return location.href").catch(() => "")
    if (cur.indexOf("https://m.qidian.com/") !== 0) {
      const pageUrl = "https://m.qidian.com/rank/" + path + "/" + (cat > 0 ? "catid" + cat + "/" : "")
      await openPage(pageUrl, "document.querySelector('.y-list__item')")
    }
    const raw = String((await v.callAsyncJavaScript(qdPageJs(type, cat, page))) || "")
    let data: QdPage = { code: -1 }
    try {
      data = JSON.parse(raw || "{}") as QdPage
    } catch (e) {
      throw new Error("起点榜单返回的内容看不懂，稍后再试")
    }
    if (!data || data.code !== 0 || !data.data) {
      throw new Error("起点榜单读取失败（code " + (data ? data.code : "?") + "）")
    }
    const src = data.data.records || []
    const list: RankItem[] = []
    for (let i = 0; i < src.length; i++) {
      const it = src[i]
      if (!it.bid || !it.bName) continue
      // 起点榜单不给连载状态：分类那一格沿用「分类 · 字数」，状态留空
      const catText = it.cat && it.cnt ? it.cat + " · " + it.cnt : it.cat || it.cnt
      // 封面模板就是榜单页里那一个：qdbimg/349573/<bid>/180
      const coverUrl = "https://bookcover.yuewen.com/qdbimg/349573/" + it.bid + "/180"
      list.push({
        id: "qd" + it.bid,
        title: it.bName,
        author: it.bAuth || "",
        cat: catText || "",
        status: "",
        intro: it.desc || "",
        latest: "",
        latestUrl: "",
        cover: coverUrl,
        note: it.rankCnt || "",
      })
    }
    if (list.length === 0 && page === 1) throw new Error("起点榜单没取到书，稍后再试")
    // 不提前算总页数：还有下一页就报 page+1，最后一页把 maxPage 钉在当页
    const last = data.data.isLast === 1 || list.length === 0
    const out: RankData = { items: list, maxPage: last ? page : page + 1, current: page }
    // 顺手把「书名 → 起点封面」记下来：101 站同名的书没封面时直接用
    indexQdCovers(out)
    storePut(key, out)
    diskWrite(DISK_RANK_INDEX, DISK_RANK_PREFIX, key, out, DISK_KEEP_RANK, DISK_MAX_RANK)
    return out
  })
}

async function getBook(bookId: string): Promise<BookData> {
  const key = "book:" + bookId
  const hit = storeGet(key)
  if (hit) {
    if (storeAge(key) > BOOK_TTL) refreshInBackground(key, () => fetchBookFresh(bookId))
    return hit as BookData
  }
  // 上次运行留下的详情：直接顶上，不用再等网页；太旧了后台刷新，最新章节自己换上
  const disk = diskReadEntry(DISK_BOOK_INDEX, DISK_BOOK_PREFIX, bookId)
  if (disk && disk.data && disk.data.id) {
    storePutAt(key, disk.data, disk.ts)
    if (Date.now() - disk.ts > BOOK_TTL) refreshInBackground(key, () => fetchBookFresh(bookId))
    return disk.data as BookData
  }
  return fetchBookFresh(bookId)
}

async function fetchBookFresh(bookId: string): Promise<BookData> {
  const url = `${BASE}/book/${bookId}.html`
  const key = "book:" + bookId
  return serial(async () => {
    const v = await openPage(url, "document.querySelector('.booknav2 h1')")
    const raw = await jsStr(v, JS_BOOK)
    const d = JSON.parse(raw) as BookData
    const chapters: { title: string; url: string; date: string }[] = []
    for (let i = 0; i < d.chapters.length; i++) {
      const c = d.chapters[i]
      chapters.push({ title: toHans(c.title), url: c.url, date: c.date })
    }
    const res: BookData = {
      id: d.id || bookId,
      title: toHans(d.title) || "书籍 " + bookId,
      author: toHans(d.author),
      cat: toHans(d.cat),
      size: d.size,
      status: toHans(d.status),
      update: d.update,
      intro: toHans(d.intro),
      cover: d.cover || "",
      startUrl: d.startUrl,
      chapters: chapters,
      tags: d.tags.map(t => toHans(t)),
    }
    cacheMeta(res.id, res.intro, res.status, res.cover, res.cat, res.title, res.author)
    storePut(key, res)
    diskWrite(DISK_BOOK_INDEX, DISK_BOOK_PREFIX, bookId, res, DISK_KEEP_BOOK, DISK_MAX_BOOK)
    return res
  })
}

async function getToc(bookId: string): Promise<TocItem[]> {
  const key = "toc:" + bookId
  const hit = storeGet(key)
  if (hit) {
    if (storeAge(key) > BOOK_TTL) refreshInBackground(key, () => fetchTocFresh(bookId))
    return hit as TocItem[]
  }
  const disk = diskReadEntry(DISK_TOC_INDEX, DISK_TOC_PREFIX, bookId)
  if (disk && Array.isArray(disk.data) && disk.data.length > 0) {
    storePutAt(key, disk.data, disk.ts)
    if (Date.now() - disk.ts > BOOK_TTL) refreshInBackground(key, () => fetchTocFresh(bookId))
    return disk.data as TocItem[]
  }
  return fetchTocFresh(bookId)
}

async function fetchTocFresh(bookId: string): Promise<TocItem[]> {
  const key = "toc:" + bookId
  return serial(async () => {
    const v = await openPage(`${BASE}/book/${bookId}/index.html`, "document.querySelector('#allchapter')")
    const raw = await v.callAsyncJavaScript<string>(JS_TOC.replace("__BOOK__", encodeURIComponent(bookId)))
    const arr = JSON.parse(raw || "[]") as TocItem[]
    const list: TocItem[] = []
    for (let i = 0; i < arr.length; i++) {
      if (!arr[i].url) continue
      list.push({ title: toHans(arr[i].title), url: abs(arr[i].url) })
    }
    storePut(key, list)
    diskWrite(DISK_TOC_INDEX, DISK_TOC_PREFIX, bookId, list, DISK_KEEP_TOC, DISK_MAX_TOC)
    return list
  })
}

function pagerFind(pager: { title: string; url: string }[], kw: string): string {
  for (let i = 0; i < pager.length; i++) {
    if (pager[i].title.indexOf(kw) >= 0) return abs(pager[i].url)
  }
  return ""
}

async function getChapter(url: string): Promise<ChapterData> {
  const key = "chap:" + url
  const hit = storeGet(key)
  if (hit) return hit as ChapterData
  // 上次运行读过的同一章：直接从磁盘取，网页都不用打开
  const diskHit = diskRead(DISK_CHAP_INDEX, DISK_CHAP_PREFIX, url)
  if (diskHit && diskHit.paragraphs && diskHit.paragraphs.length > 0 && (diskHit as any).schema === CHAP_SCHEMA) {
    storePut(key, diskHit)
    return diskHit as ChapterData
  }
  return serial(async () => {
    const again = storeGet(key)
    if (again) return again as ChapterData
    const v = await openPage(url, "document.querySelector('#txtcontent')")
    const raw = await jsStr(v, JS_CHAP)
    const d = JSON.parse(raw) as ChapterData
    const title = toHans(d.title)
    // 缓存只做结构清洗（去空行、去站名行），广告词一律留到显示层按当前词表判：
    // 这样删掉某个屏蔽词，连已经缓存过的章节也会立刻恢复成不过滤（第 2 条要求）。
    const paras = tidy(d.text, [])
    // 正文容器开头会重复一遍章节标题，去掉
    const flat = title.replace(/\s+/g, "")
    while (paras.length > 0 && paras[0].replace(/\s+/g, "") === flat) paras.shift()
    const prevRaw = pagerFind(d.pager, "上一章")
    // 章节页的 .txtinfo 里是站点的真名（详情页反而给佚名），读到就顺手记下来
    const idMatch = /\/txt\/([0-9]+)\//.exec(url || "")
    if (idMatch) {
      const probed = authorOfInfo(d.info)
      if (probed) cacheAuthor(idMatch[1], probed)
    }
    const res: ChapterData = {
      title: title,
      text: d.text,
      pager: d.pager,
      info: d.info,
      url: d.url || url,
      paragraphs: paras,
      body: paras.map(p => "\u3000\u3000" + p).join("\n"),
      schema: CHAP_SCHEMA,
      prevUrl: prevRaw.indexOf("/index.html") >= 0 ? "" : prevRaw,
      nextUrl: pagerFind(d.pager, "下一章"),
    }
    storePut(key, res)
    diskWrite(DISK_CHAP_INDEX, DISK_CHAP_PREFIX, url, res, DISK_KEEP_CHAP, DISK_MAX_CHAP)
    return res
  })
}

function remember(p: Recent) {
  Storage.set("progress", p)
  const list = (Storage.get<Recent[]>("recent") || []).filter(x => x.bookId !== p.bookId)
  list.unshift(p)
  Storage.set("recent", list.slice(0, 12))
}

/* ----------------------------- 收藏 ----------------------------- */

type Fav = { bookId: string; bookTitle: string; author: string; ts: number; cover?: string }

const FAV_MAX = 60

function readFavs(): Fav[] {
  const raw = Storage.get<Fav[]>("favs")
  if (!raw || !Array.isArray(raw)) return []
  const out: Fav[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    if (item && item.bookId && item.bookTitle) out.push(item)
  }
  return out
}

/* ---- 追更提醒 ----
 * 每本收藏记一份基准：上次确认时的总章数 / 最新章。后台查到总章数变多就标「更新 N 章」，
 * 点开这本书（详情或正文）即视为看过，基准推进到最新章节、标记清除。
 * 检查走站点的目录接口（和取目录同一个），一本一次轻请求，不逐本开详情页。 */
type FollowRow = { count: number; latestUrl: string; latestTitle: string; seenCount: number; seenUrl: string; checkedAt: number }
const FOLLOW_KEY = "follow.v1"
const FOLLOW_TTL = 6 * 3600 * 1000
const FOLLOW_CH = channel<[]>()

function followAll(): Record<string, FollowRow> {
  const raw = Storage.get<Record<string, FollowRow>>(FOLLOW_KEY)
  return raw && typeof raw === "object" ? raw : {}
}

function followOf(bookId: string): FollowRow | null {
  const row = followAll()[bookId]
  return row && typeof row.count === "number" ? row : null
}

/** 有几章没看过的新更新；没基准 / 没更新都是 0 */
function followNewCount(bookId: string): number {
  const row = followOf(bookId)
  if (!row || row.latestUrl === row.seenUrl) return 0
  return Math.max(0, row.count - row.seenCount)
}

function followSave(bookId: string, row: FollowRow): void {
  const all = followAll()
  all[bookId] = row
  Storage.set(FOLLOW_KEY, all)
}

/** 点开这本书 = 看过了：基准推进到最新章节，标记清除 */
function markFollowSeen(bookId: string): void {
  const row = followOf(bookId)
  if (!row || (row.seenCount === row.count && row.seenUrl === row.latestUrl)) return
  followSave(bookId, { ...row, seenCount: row.count, seenUrl: row.latestUrl })
  FOLLOW_CH.emit()
}

const JS_FOLLOW = `
let html = '';
try {
  const r = await fetch('/ajax_novels/chapterlist/__BOOK__.html', { credentials: 'include' });
  if (r && r.ok) html = await r.text();
} catch (e) { html = ''; }
let count = 0; let url = ''; let title = '';
if (html && html.length > 100) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const nodes = doc.querySelectorAll('li[data-num] a');
  count = nodes.length;
  if (count > 0) {
    const last = nodes[count - 1];
    url = last.getAttribute('href') || '';
    title = (last.textContent || '').replace(/\s+/g, ' ').trim();
  }
}
return JSON.stringify({ count: count, url: url, title: title });
`

let followChecking = false
/**
 * 后台查收藏更新：连载中的书、6 小时内查过的不重复、最近读的优先、一次最多 12 本（手动 24 本）。
 * 全部走串行抓取引擎排队，不跟正在看的榜单 / 正文抢；失败静默，下次再试。
 */
async function checkFollowUpdates(force: boolean): Promise<number> {
  if (followChecking) return 0
  if (!force && !prefs.followAuto) return 0
  followChecking = true
  let updated = 0
  try {
    const favs = sortFavsByRecent(readFavs(), readRecent())
    const now = Date.now()
    const due: Fav[] = []
    for (let i = 0; i < favs.length; i++) {
      const item = favs[i]
      if (isDoneStatus(metaOf(item.bookId).status)) continue
      const row = followOf(item.bookId)
      if (!force && row && now - row.checkedAt < FOLLOW_TTL) continue
      due.push(item)
      if (due.length >= (force ? 24 : 12)) break
    }
    for (let i = 0; i < due.length; i++) {
      const item = due[i]
      const got = await serial(async () => {
        const v = await getEngine()
        const cur = await jsStr(v, "return location.href").catch(() => "")
        if (cur.indexOf(BASE + "/") !== 0) await openPage(BASE + "/", "document.body")
        const raw = await v.callAsyncJavaScript<string>(JS_FOLLOW.replace("__BOOK__", encodeURIComponent(item.bookId)))
        try {
          return JSON.parse(raw || "{}")
        } catch (e) {
          return null
        }
      }).catch(() => null)
      if (!got || !got.count || !got.url) continue
      const prev = followOf(item.bookId)
      const latestUrl = abs(got.url)
      if (!prev) {
        // 第一次建基准：以当前最新章节为准，不一上来全书架飘红
        followSave(item.bookId, {
          count: got.count,
          latestUrl: latestUrl,
          latestTitle: toHans(got.title || ""),
          seenCount: got.count,
          seenUrl: latestUrl,
          checkedAt: Date.now(),
        })
      } else {
        const row: FollowRow = {
          count: got.count,
          latestUrl: latestUrl,
          latestTitle: toHans(got.title || ""),
          seenCount: Math.min(prev.seenCount, got.count),
          seenUrl: prev.seenUrl,
          checkedAt: Date.now(),
        }
        followSave(item.bookId, row)
        if (followNewCount(item.bookId) > 0 && prev.latestUrl !== latestUrl) updated++
      }
      FOLLOW_CH.emit()
      if (i + 1 < due.length) await new Promise(ok => setTimeout(ok, 800))
    }
  } catch (e) {
    // 静默：没网 / 站点抽风都不打扰，下次打开再查
  } finally {
    followChecking = false
  }
  return updated
}

function isFav(bookId: string): boolean {
  const list = readFavs()
  for (let i = 0; i < list.length; i++) if (list[i].bookId === bookId) return true
  return false
}

/** 收藏 / 取消收藏，返回最新列表 */
function toggleFav(bookId: string, bookTitle: string, author?: string, cover?: string): Fav[] {
  const all = readFavs()
  let exists = false
  for (let i = 0; i < all.length; i++) if (all[i].bookId === bookId) exists = true
  const next: Fav[] = exists
    ? all.filter(item => item.bookId !== bookId)
    : [{ bookId: bookId, bookTitle: bookTitle, author: author || "", ts: Date.now(), cover: cover || "" } as Fav].concat(all)
  const trimmed = next.slice(0, FAV_MAX)
  Storage.set("favs", trimmed)
  return trimmed
}

/** 删除一条收藏，返回最新列表 */
function removeFav(bookId: string): Fav[] {
  const next = readFavs().filter(item => item.bookId !== bookId)
  Storage.set("favs", next)
  return next
}

/** 删除一条阅读记录（顺带清掉这本书的进度） */
function removeRecent(bookId: string): Recent[] {
  const next = (Storage.get<Recent[]>("recent") || []).filter(item => !!item && item.bookId !== bookId)
  Storage.set("recent", next)
  const progress: any = Storage.get<Recent>("progress")
  if (progress && progress.bookId === bookId) Storage.remove("progress")
  return next
}

/** 有阅读进度的那条（能直接续读）：只认带章节地址的 */
function findRecent(bookId: string): Recent | null {
  const list: Recent[] = Storage.get<Recent[]>("recent") || []
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (item && item.bookId === bookId && item.chapterUrl) return item
  }
  return null
}

/* ----------------------------- 阅读时长统计 ----------------------------- */
/**
 * 每本书累计读了多久：进正文就开始计时，切后台 / 退出时结算，
 * 书架卡片的右上角显示这个数。按秒存，显示时再折算成「x 小时 y 分」。
 */
const READ_TIME_KEY = "read.time"
const READ_TIME_MAX_BOOKS = 400
/** 按天记的阅读时长：{ "2026-12-22": 秒 }，书架顶部显示「今日已阅读 …」 */
const READ_TODAY_KEY = "read.today"
/** 留两年多的日记账（统计页要按周 / 月 / 年出图，7 天不够用；一天一条，体积很小） */
const READ_TODAY_KEEP_DAYS = 800

/** 本地日期戳 yyyy-mm-dd（跨天按手机本地时间算） */
function dayStamp(at?: Date): string {
  const d = at || new Date()
  const y = d.getFullYear()
  const m = d.getMonth() + 1
  const day = d.getDate()
  return y + "-" + (m < 10 ? "0" + m : String(m)) + "-" + (day < 10 ? "0" + day : String(day))
}

/** 读「键 → 秒数」这种计数表：丢掉非正数、四舍五入。今日表 / 总表共用。 */
function readCountBook(key: string): Record<string, number> {
  const raw: any = Storage.get<Record<string, number>>(key)
  const out: Record<string, number> = {}
  if (raw && typeof raw === "object") {
    const keys = Object.keys(raw)
    for (let i = 0; i < keys.length; i++) {
      const v = Number(raw[keys[i]])
      if (isFinite(v) && v > 0) out[keys[i]] = Math.round(v)
    }
  }
  return out
}

function readDayBook(): Record<string, number> {
  return readCountBook(READ_TODAY_KEY)
}

/** 今天一共读了多少秒 */
function readTodaySeconds(): number {
  return readDayBook()[dayStamp()] || 0
}

/** 所有书加起来的累计阅读秒数 */
function readTotalSeconds(): number {
  const all = readTimeBook()
  const keys = Object.keys(all)
  let sum = 0
  for (let i = 0; i < keys.length; i++) sum += all[keys[i]] || 0
  return Math.round(sum)
}

/** 最近 n 天（含今天）的每日阅读秒数，新的排前面；没读的那天补 0 */
function readRecentDays(n: number): { day: string; sec: number }[] {
  const all = readDayBook()
  const out: { day: string; sec: number }[] = []
  const today = new Date()
  for (let i = 0; i < n; i++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    const key = dayStamp(d)
    out.push({ day: key, sec: all[key] || 0 })
  }
  return out
}

/* ---- 统计页的日期小工具（都是纯函数，方便单测） ---- */

function dayAt(year: number, month: number, day: number): Date {
  return new Date(year, month, day)
}

function addDays(base: Date, n: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + n)
}

/** 周一算一周的第一天（和统计页「本周一至周日」的口径一致） */
function weekStartDay(base: Date): Date {
  const wd = (base.getDay() + 6) % 7
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() - wd)
}

function daySecOf(map: Record<string, number>, d: Date): number {
  return map[dayStamp(d)] || 0
}

/** [from, to] 闭区间内的总秒数和「有阅读的天数」 */
function sumDayRange(map: Record<string, number>, from: Date, to: Date): { sec: number; days: number } {
  let sec = 0
  let days = 0
  let cur = from
  let guard = 0
  while (cur.getTime() <= to.getTime() && guard < 4000) {
    const v = daySecOf(map, cur)
    sec += v
    if (v > 0) days++
    cur = addDays(cur, 1)
    guard++
  }
  return { sec: sec, days: days }
}

/** 月份天数 */
/** 秒 → 大字号用的 { 小时, 分钟 } */
function hourMinuteOf(sec: number): { h: number; m: number } {
  const total = Math.max(0, Math.round((Number(sec) || 0) / 60))
  return { h: Math.floor(total / 60), m: total % 60 }
}

/** 最省字的一句时长：「1 小时 43 分钟」/「53 分钟」/「不到 1 分钟」 */
function shortSpanText(sec: number): string {
  const hm = hourMinuteOf(sec)
  if (hm.h > 0) return hm.h + " 小时" + (hm.m > 0 ? " " + hm.m + " 分钟" : "")
  if (hm.m > 0) return hm.m + " 分钟"
  return "不到 1 分钟"
}

/**
 * bookId → 书名 / 作者 / 封面（阅读统计「阅读最久」榜用）。
 * 以前书名取收藏/最近、封面取另一份缓存，两边不是同一份记录，拼出来就会对不上；
 * 现在按同一个 bookId 统一取：优先用卡片缓存里成对存下的书名+封面（同一次抓取），
 * 缺的字段再用收藏 / 最近 / 作者缓存补，补也只补空缺，不覆盖已有的一对。
 */
type LocalBookInfo = { title: string; author: string; cover: string }
function localBookInfo(): Record<string, LocalBookInfo> {
  const map: Record<string, LocalBookInfo> = {}
  const ensure = (id: string): LocalBookInfo => {
    if (!map[id]) map[id] = { title: "", author: "", cover: "" }
    return map[id]
  }
  const authors = readAuthorBook()
  const metas = readMetaBook()
  const metaIds = Object.keys(metas)
  for (let i = 0; i < metaIds.length; i++) {
    const id = metaIds[i]
    const meta: any = metas[id]
    if (!id || !meta || typeof meta !== "object") continue
    const info = ensure(id)
    info.title = flat(meta.title || "")
    info.cover = String(meta.cover || "").trim()
    const metaAuthor = flat(meta.author || "")
    info.author = !isBadAuthor(metaAuthor) ? metaAuthor : !isBadAuthor(authors[id]) ? String(authors[id]) : ""
  }
  const favs = readFavs()
  for (let i = 0; i < favs.length; i++) {
    const fav = favs[i]
    if (!fav.bookId) continue
    const info = ensure(fav.bookId)
    if (!info.title) info.title = fav.bookTitle || ""
    if (!info.author && !isBadAuthor(fav.author)) info.author = fav.author
    if (!info.cover && fav.cover) info.cover = fav.cover
  }
  const rec = readRecent()
  for (let i = 0; i < rec.length; i++) {
    const item = rec[i]
    if (!item.bookId) continue
    const info = ensure(item.bookId)
    if (!info.title) info.title = item.bookTitle || ""
    if (!info.cover && item.cover) info.cover = item.cover
    if (!info.author && !isBadAuthor(authors[item.bookId])) info.author = String(authors[item.bookId])
  }
  return map
}

/** 今日秒数累加，顺便只留最近 800 天，别让 Storage 越长越大 */
function addTodaySeconds(seconds: number): void {
  const add = Math.round(seconds)
  if (!isFinite(add) || add <= 0) return
  const all = readDayBook()
  const key = dayStamp()
  all[key] = Math.max(0, Math.round((all[key] || 0) + add))
  const keys = Object.keys(all)
  if (keys.length > READ_TODAY_KEEP_DAYS) {
    keys.sort()
    const dropCount = keys.length - READ_TODAY_KEEP_DAYS
    for (let i = 0; i < dropCount; i++) delete all[keys[i]]
  }
  Storage.set(READ_TODAY_KEY, all)
}

function readTimeBook(): Record<string, number> {
  return readCountBook(READ_TIME_KEY)
}

/** 这本书累计读了多少秒 */
function readTimeOf(bookId: string): number {
  if (!bookId) return 0
  return readTimeBook()[bookId] || 0
}

// ---- 阅读计时的前台判定 ----
// 脚本进后台后 Timer 会停摆，回到前台时的一次 flush 会把「整段后台时间」一次性算进阅读时长；
// 所以两手都做：① 监听 scenePhase，非 active 期间干脆不计；② 给单次 delta 设上限兜底
// （万一拿不到 scenePhase，靠「这一跳异常地长」判定为被挂起，直接丢掉这一段）。
const READ_TICK_MS = 20000
const READ_TICK_MAX_DELTA = 45 // 单次最多认 45 秒，超过就当后台挂起丢掉

// 全局记一份当前前后台状态：计时循环要么用它初始化，要么订阅变化
let sceneActiveNow = true
let sceneWatchers: Array<(active: boolean) => void> = []
let scenePhaseWired = false

function sceneActive(): boolean {
  return sceneActiveNow
}

/** 只装一次全局监听，把 phase 落到 sceneActiveNow 并广播给订阅者 */
// AppEvents 只有较新的 Scripting 才挂在全局上，旧版本没有：这里先声明成 any，
// 运行时再用 typeof 探测。不声明的话宿主的类型检查会报「Cannot find name 'AppEvents'」。
declare const AppEvents: any
function wireScenePhase(): void {
  if (scenePhaseWired) return
  try {
    const ae: any = typeof AppEvents !== "undefined" ? (AppEvents as any) : null
    const mgr = ae && ae.scenePhase ? ae.scenePhase : null
    if (!mgr || typeof mgr.addListener !== "function") return
    scenePhaseWired = true
    mgr.addListener((phase: any) => {
      const next = phase === "active"
      if (next === sceneActiveNow) return
      sceneActiveNow = next
      const list = sceneWatchers.slice()
      for (let i = 0; i < list.length; i++) {
        try {
          list[i](next)
        } catch (e) {}
      }
    })
  } catch (e) {}
}

/** 监听 App 前后台切换；拿不到 AppEvents 时退化为空函数（只靠 delta 上限兜底） */
function watchScenePhase(onChange: (active: boolean) => void): () => void {
  wireScenePhase()
  sceneWatchers.push(onChange)
  return () => {
    sceneWatchers = sceneWatchers.filter((fn) => fn !== onChange)
  }
}

/**
 * 逐本逐日账：{ bookId: { "2026-12-21": 秒 } }。
 * 「本周 / 本月 / 本年 阅读最久」要按期间逐本排名，而 read.time 只有累计、
 * read.today 只有当天总量，都拆不出「某一本在某一段时间里读了多少」，所以另记一本账。
 */
const READ_BOOK_DAY_KEY = "read.book.day"

function readBookDayStore(): Record<string, Record<string, number>> {
  const raw: any = Storage.get<Record<string, Record<string, number>>>(READ_BOOK_DAY_KEY)
  const out: Record<string, Record<string, number>> = {}
  if (!raw || typeof raw !== "object") return out
  const books = Object.keys(raw)
  for (let i = 0; i < books.length; i++) {
    const row: any = raw[books[i]]
    if (!row || typeof row !== "object") continue
    const days = Object.keys(row)
    const kept: Record<string, number> = {}
    let any = false
    for (let j = 0; j < days.length; j++) {
      const v = Number(row[days[j]])
      if (isFinite(v) && v > 0) {
        kept[days[j]] = Math.round(v)
        any = true
      }
    }
    if (any) out[books[i]] = kept
  }
  return out
}

function addBookDaySeconds(bookId: string, seconds: number): void {
  const add = Math.round(seconds)
  if (!bookId || !isFinite(add) || add <= 0) return
  const all = readBookDayStore()
  const row: Record<string, number> = all[bookId] || {}
  const day = dayStamp()
  row[day] = Math.max(0, Math.round((row[day] || 0) + add))
  // 和日记账同一个保留窗口，别让这本账无限长
  const keys = Object.keys(row)
  if (keys.length > READ_TODAY_KEEP_DAYS) {
    keys.sort()
    const extra = keys.length - READ_TODAY_KEEP_DAYS
    for (let i = 0; i < extra; i++) delete row[keys[i]]
  }
  all[bookId] = row
  Storage.set(READ_BOOK_DAY_KEY, all)
}

/** 某段日期区间里每本书各读了多少秒，按时长倒序（区间用 yyyy-mm-dd 直接比字符串） */
function booksInRange(fromDay: string, toDay: string): { bookId: string; sec: number }[] {
  const all = readBookDayStore()
  const out: { bookId: string; sec: number }[] = []
  const books = Object.keys(all)
  for (let i = 0; i < books.length; i++) {
    const row = all[books[i]]
    const days = Object.keys(row)
    let sum = 0
    for (let j = 0; j < days.length; j++) {
      if (fromDay && days[j] < fromDay) continue
      if (toDay && days[j] > toDay) continue
      sum += row[days[j]] || 0
    }
    if (sum > 0) out.push({ bookId: books[i], sec: Math.round(sum) })
  }
  out.sort((a, b) => b.sec - a.sec)
  return out
}

/** 累计每本书读了多久，按时长倒序 */
function booksAllTime(): { bookId: string; sec: number }[] {
  const map = readTimeBook()
  const out: { bookId: string; sec: number }[] = []
  const ids = Object.keys(map)
  for (let i = 0; i < ids.length; i++) if (map[ids[i]] > 0) out.push({ bookId: ids[i], sec: map[ids[i]] })
  out.sort((a, b) => b.sec - a.sec)
  return out
}

/** 累加阅读秒数；超过上限就丢掉最小的一批，别让 Storage 无限长 */
function addReadSeconds(bookId: string, seconds: number): void {
  if (!bookId) return
  const add = Math.round(seconds)
  if (!isFinite(add) || add <= 0) return
  const all = readTimeBook()
  all[bookId] = Math.max(0, Math.round((all[bookId] || 0) + add))
  const keys = Object.keys(all)
  if (keys.length > READ_TIME_MAX_BOOKS) {
    keys.sort((a, b) => all[a] - all[b])
    const dropCount = keys.length - READ_TIME_MAX_BOOKS
    for (let i = 0; i < dropCount; i++) delete all[keys[i]]
  }
  Storage.set(READ_TIME_KEY, all)
  addTodaySeconds(add)
  addBookDaySeconds(bookId, add)
}

/* ---- 章速样本：「还需约多久」用最近读完的章节时长中位数估算 ----
 * 每读完一章（顺序进入下一章）记一个样本：这章实际计入的活跃秒数。
 * 只留最近 20 章，中位数天然剔除挂机 / 跳读的异常章；样本不足 3 个时
 * 调用方退回「已读时长 × 进度」等比估算。 */
const READ_PACE_KEY = "read.chapter.pace"
const READ_PACE_KEEP = 20
const READ_PACE_MIN_SEC = 20 // 太短多半是跳读，不算样本
const READ_PACE_MAX_SEC = 1800 // 太长多半是挂机，不算样本

function readPaceBook(): Record<string, number[]> {
  const raw: any = Storage.get<Record<string, number[]>>(READ_PACE_KEY)
  const out: Record<string, number[]> = {}
  if (raw && typeof raw === "object") {
    const keys = Object.keys(raw)
    for (let i = 0; i < keys.length; i++) {
      const arr = raw[keys[i]]
      if (!Array.isArray(arr)) continue
      const clean: number[] = []
      for (let j = 0; j < arr.length; j++) {
        const v = Math.round(Number(arr[j]))
        if (isFinite(v) && v >= READ_PACE_MIN_SEC && v <= READ_PACE_MAX_SEC) clean.push(v)
      }
      if (clean.length) out[keys[i]] = clean.slice(-READ_PACE_KEEP)
    }
  }
  return out
}

function addPaceSample(bookId: string, seconds: number): void {
  const sec = Math.round(seconds)
  if (!bookId || !isFinite(sec) || sec < READ_PACE_MIN_SEC || sec > READ_PACE_MAX_SEC) return
  const all = readPaceBook()
  const list = all[bookId] || []
  list.push(sec)
  all[bookId] = list.slice(-READ_PACE_KEEP)
  const keys = Object.keys(all)
  if (keys.length > READ_TIME_MAX_BOOKS) {
    for (let i = 0; i < keys.length - READ_TIME_MAX_BOOKS; i++) delete all[keys[i]]
  }
  Storage.set(READ_PACE_KEY, all)
}

/** 最近章节时长的中位数（秒）；样本不足 3 个返回 0，表示还估不准 */
function paceMedianSec(bookId: string): number {
  if (!bookId) return 0
  const list = readPaceBook()[bookId] || []
  if (list.length < 3) return 0
  const sorted = list.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

/** 秒 → 「1 小时 20 分」/「12 分钟」/「不到 1 分钟」；没读过返回空串 */
function readTimeText(seconds: number): string {
  const sec = Math.max(0, Math.round(Number(seconds) || 0))
  if (sec <= 0) return ""
  if (sec < 60) return "不到 1 分钟"
  const mins = Math.round(sec / 60)
  if (mins < 60) return mins + " 分钟"
  const hours = Math.floor(mins / 60)
  const rest = mins % 60
  return rest > 0 ? hours + " 小时 " + rest + " 分" : hours + " 小时"
}

/** 卡片右上角那行：「已经阅读 12 分钟」；没读过就不显示 */
function readTimeLabel(seconds: number): string {
  const t = readTimeText(seconds)
  return t ? "已经阅读 " + t : ""
}

/* ---- 本书阅读统计（阅读页左下角胶囊点开的那张卡） ----
 * 累计时长走 read.time 这本总账（最全）；阅读天数 / 开始日 / 单日最久 / 每日条
 * 走逐本逐日账。两本账的口径可能差一点（逐日账是后来才开始记的），
 * 所以「当月合计」可能略小于累计时长，这是正常的，不强行对齐。 */
type BookDayEntry = { day: string; sec: number }

function bookReadStats(bookId: string): {
  totalSec: number
  days: number
  firstDay: string
  lastDay: string
  bestDay: string
  bestSec: number
  monthKey: string
  monthSec: number
  monthMaxSec: number
  monthEntries: BookDayEntry[]
} {
  const row = readBookDayStore()[bookId] || {}
  const entries: BookDayEntry[] = Object.keys(row)
    .sort()
    .map((day) => ({ day: day, sec: row[day] || 0 }))
    .filter((e) => e.sec > 0)
  let bestDay = ""
  let bestSec = 0
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].sec > bestSec) {
      bestSec = entries[i].sec
      bestDay = entries[i].day
    }
  }
  const lastDay = entries.length > 0 ? entries[entries.length - 1].day : ""
  // 每日条展示「最近读过的那个月」：正在读就是本月，隔月打开也不会是一片空白
  const monthKey = lastDay ? lastDay.slice(0, 7) : dayStamp().slice(0, 7)
  const monthEntries = entries.filter((e) => e.day.slice(0, 7) === monthKey).reverse()
  let monthSec = 0
  let monthMaxSec = 0
  for (let i = 0; i < monthEntries.length; i++) {
    monthSec += monthEntries[i].sec
    if (monthEntries[i].sec > monthMaxSec) monthMaxSec = monthEntries[i].sec
  }
  return {
    totalSec: readTimeOf(bookId),
    days: entries.length,
    firstDay: entries.length > 0 ? entries[0].day : "",
    lastDay: lastDay,
    bestDay: bestDay,
    bestSec: bestSec,
    monthKey: monthKey,
    monthSec: monthSec,
    monthMaxSec: monthMaxSec,
    monthEntries: monthEntries,
  }
}

/** "2026-12-20" → "12月20日"；跨年时带上年份，免得和今年的混 */
function dayLabelCN(day: string): string {
  const parts = String(day || "").split("-")
  if (parts.length !== 3) return ""
  const y = Number(parts[0])
  const label = Number(parts[1]) + "月" + Number(parts[2]) + "日"
  return y && y !== new Date().getFullYear() ? y + "年" + label : label
}

/** 上次阅读离今天几天：「今天」/「昨天」/「4天前」 */
function relativeDayText(day: string): string {
  const parts = String(day || "").split("-")
  if (parts.length !== 3) return ""
  const then = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const diff = Math.round((today.getTime() - then.getTime()) / 86400000)
  if (diff <= 0) return "今天"
  if (diff === 1) return "昨天"
  return diff + "天前"
}

/* ----------------------------- 作者补全 ----------------------------- */
/**
 * 站点的老毛病：书籍详情页（还有目录页）对一批书都把 author 写成「佚名」，
 * 连页面里的 bookinfo.author 都是佚名；但榜单、搜索结果和章节页的 .txtinfo 里是真名。
 * 所以这里做三层兜底，详情页吐佚名时绝不覆盖已经拿到的真名：
 *   1. 详情页给的是真名 → 直接用；
 *   2. 从榜单 / 搜索带进来的 seed.author → 用；
 *   3. 本地作者缓存（读过一章就记下来）→ 用；
 *   4. 都没有 → 抓一章的 HTML 把 author 补回来（每本书只探一次，失败就静默）。
 */

const AUTHOR_BAD = ["佚名", "佚名作者", "佚名.", "无名", "無名", "未知", "未知作者", "作者", "不详", "不詳"]

function isBadAuthor(name?: string): boolean {
  const s = (name || "").replace(/\s+/g, "")
  if (!s) return true
  for (let i = 0; i < AUTHOR_BAD.length; i++) if (s === AUTHOR_BAD[i]) return true
  return false
}

/** 从章节页 .txtinfo 那串「时间 作者： xxx」里抠出作者 */
function authorOfInfo(info?: string): string {
  const t = (info || "").replace(/\s+/g, " ").trim()
  if (!t) return ""
  const i = t.indexOf("作者")
  if (i < 0) return ""
  let rest = t.slice(i + 2).replace(/^[:：\s]+/, "")
  rest = rest.split(/[|｜]/)[0] || ""
  rest = rest.replace(/\s.*$/, "").trim()
  return isBadAuthor(rest) ? "" : rest
}

const AUTHOR_MAX = 200

function readAuthorBook(): Record<string, string> {
  const raw = Storage.get<Record<string, string>>("author.cache")
  return raw && typeof raw === "object" ? raw : {}
}

function cachedAuthor(bookId: string): string {
  if (!bookId) return ""
  const all = readAuthorBook()
  const hit = all[bookId]
  return hit && !isBadAuthor(hit) ? String(hit) : ""
}

/** 记住一本书的作者；顺手把收藏里存成「佚名」的那条也修掉 */
function cacheAuthor(bookId: string, author?: string): void {
  if (!bookId || isBadAuthor(author)) return
  const name = String(author).replace(/\s+/g, " ").trim()
  if (!name) return
  const all = readAuthorBook()
  if (all[bookId] !== name) {
    all[bookId] = name
    const keys = Object.keys(all)
    for (let i = 0; i < keys.length - AUTHOR_MAX; i++) delete all[keys[i]]
    Storage.set("author.cache", all)
  }
  const favs = readFavs()
  let changed = false
  for (let i = 0; i < favs.length; i++) {
    if (favs[i].bookId === bookId && isBadAuthor(favs[i].author)) {
      favs[i].author = name
      changed = true
    }
  }
  if (changed) Storage.set("favs", favs)
}

/** 在页面上下文里抓一章的 HTML，取 bookinfo.author / .txtinfo 里的作者 */
const JS_AUTHOR_FROM_HTML = `
let out = '';
function clean(s) { return (s || '').replace(/\\s+/g, ' ').trim(); }
try {
  const m = html.match(/author:\\s*['"]([^'"]*)['"]/);
  if (m) out = clean(m[1]);
  if (!out) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const info = doc.querySelector('.txtinfo');
    if (info) {
      const t = clean(info.textContent);
      const i = t.indexOf('作者');
      if (i >= 0) out = clean(t.slice(i + 2).replace(/^[:：\\s]+/, '')).replace(/\\s.*$/, '');
    }
  }
} catch (e) {}
return out;
`

async function probeAuthor(bookId: string, chapterUrl: string): Promise<string> {
  if (!bookId) return ""
  const known = cachedAuthor(bookId)
  if (known) return known
  const key = "author.probe:" + bookId
  const hit = storeGet(key)
  if (hit != null) return String(hit)
  if (!chapterUrl) return ""
  return serial(async () => {
    const again = storeGet(key)
    if (again != null) return String(again)
    let name = ""
    try {
      const v = await getEngine()
      const body =
        "let html = '';\n" +
        "try {\n" +
        "  const res = await fetch(" +
        JSON.stringify(abs(chapterUrl)) +
        ", { credentials: 'include' });\n" +
        "  if (res && res.ok) html = await res.text();\n" +
        "} catch (e) {}\n" +
        JS_AUTHOR_FROM_HTML
      name = String((await v.callAsyncJavaScript<string>(body)) || "")
    } catch (e) {
      name = ""
    }
    name = name.replace(/\s+/g, " ").trim()
    if (isBadAuthor(name)) name = ""
    if (name) name = toHans(name)
    // 只有探到了才记，没探到下次进详情页再试一次（不在本次里死循环）
    if (name) {
      storePut(key, name)
      cacheAuthor(bookId, name)
    }
    return name
  })
}

/* ----------------------------- 卡片信息缓存 ----------------------------- */
/**
 * 书架卡片要和首页一样显示「作者 · 连载/全本」和两行简介，但收藏里只存了书名 + 作者、
 * 阅读记录里只有章节名。所以榜单和详情页顺手把简介 / 连载状态存一份，书架直接读。
 */

type BookMeta = { intro: string; status: string; cover: string; cat: string; title: string; author: string }

const META_MAX = 200

function readMetaBook(): Record<string, BookMeta> {
  const raw = Storage.get<Record<string, BookMeta>>("book.meta")
  return raw && typeof raw === "object" ? raw : {}
}

function metaOf(bookId: string): BookMeta {
  const all = readMetaBook()
  const hit = all[bookId]
  if (!hit || typeof hit !== "object") return { intro: "", status: "", cover: "", cat: "", title: "", author: "" }
  return {
    intro: hit.intro || "",
    status: hit.status || "",
    cover: hit.cover || "",
    cat: hit.cat || "",
    title: hit.title || "",
    author: hit.author || "",
  }
}

/** 书架卡片只有 bookId，封面靠这里存的直链 */
function coverOf(bookId: string): string {
  return metaOf(bookId).cover
}

function cacheMetaMany(
  rows: { id: string; intro?: string; status?: string; cover?: string; cat?: string; title?: string; author?: string }[]
): void {
  if (!rows || rows.length === 0) return
  const all = readMetaBook()
  let changed = false
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!row || !row.id) continue
    const intro = flat(row.intro || "")
    const status = (row.status || "").replace(/\s+/g, "")
    const cover = (row.cover || "").trim()
    const cat = flat(row.cat || "")
    // 书名和封面成对存：统计榜按 bookId 取这一对，不再书名一份、封面一份地拼
    const title = flat(row.title || "")
    const authorRaw = flat(row.author || "")
    const author = isBadAuthor(authorRaw) ? "" : authorRaw
    if (!intro && !status && !cover && !cat && !title && !author) continue
    const old: BookMeta = all[row.id] || { intro: "", status: "", cover: "", cat: "", title: "", author: "" }
    const next: BookMeta = {
      intro: intro || old.intro,
      status: status || old.status,
      cover: cover || old.cover,
      cat: cat || old.cat,
      title: title || old.title || "",
      author: author || old.author || "",
    }
    if (
      next.intro === old.intro &&
      next.status === old.status &&
      next.cover === old.cover &&
      next.cat === old.cat &&
      next.title === (old.title || "") &&
      next.author === (old.author || "")
    )
      continue
    all[row.id] = next
    changed = true
  }
  if (!changed) return
  const keys = Object.keys(all)
  for (let n = 0; n < keys.length - META_MAX; n++) delete all[keys[n]]
  Storage.set("book.meta", all)
}

function cacheMeta(
  bookId: string,
  intro?: string,
  status?: string,
  cover?: string,
  cat?: string,
  title?: string,
  author?: string
): void {
  if (!bookId) return
  cacheMetaMany([{ id: bookId, intro, status, cover, cat, title, author }])
}

/* --------------------- 起点封面（高清优先 + 主动补索引） ---------------------
 * 101 站的封面是小图（一两百像素宽），放大就糊；起点官方封面
 * （bookcover.yuewen.com）地址末尾的数字就是宽度规格，/180 换 /600 即高清版。
 * 索引来源两条：翻起点榜时顺手记（被动）；首页/收藏的书索引里没有时，
 * 后台去 m.qidian.com 按书名搜一次，书名+作者都对上才记（主动，见 ensureQdCovers）。
 * 用的时候作者核对一致的起点封面优先于 101 的图，加载失败逐级退回。
 */

const QD_COVER_KEY = "qd.cover.v1"
const QD_COVER_MAX = 1500

let qdCoverCache: Record<string, QdCoverRow> | null = null

type QdCoverRow = { c: string; a: string }

/** 书名归一：繁转简 + 只留汉字/字母/数字/下划线，去掉《》！：· 之类，小写 */
function titleKeyOf(title: string): string {
  const base = toHans(flat(title || ""))
  let out = ""
  for (let i = 0; i < base.length; i++) {
    const ch = base.charAt(i)
    if (/[0-9A-Za-z_\u3400-\u4DBF\u4E00-\u9FFF]/.test(ch)) out += ch
  }
  return out.toLowerCase()
}

function readQdCovers(): Record<string, QdCoverRow> {
  if (qdCoverCache) return qdCoverCache
  const raw = Storage.get<Record<string, QdCoverRow>>(QD_COVER_KEY)
  qdCoverCache = raw && typeof raw === "object" ? { ...raw } : {}
  return qdCoverCache
}

/** 把一批「书名 + 作者 + 封面」记进索引（起点榜单读到就调一次） */
function rememberQdCovers(rows: { title: string; author?: string; cover?: string }[]): void {
  if (!rows || rows.length === 0) return
  const all = readQdCovers()
  let changed = false
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!row) continue
    const key = titleKeyOf(row.title)
    const cover = (row.cover || "").trim()
    if (!key || !cover) continue
    const old = all[key]
    if (old && old.c === cover) continue
    all[key] = { c: cover, a: flat(row.author || "") }
    changed = true
  }
  if (!changed) return
  const keys = Object.keys(all)
  for (let n = 0; n < keys.length - QD_COVER_MAX; n++) delete all[keys[n]]
  Storage.set(QD_COVER_KEY, all)
  QD_COVER_CH.emit()
}

/** 索引变了（榜单顺手记 / 主动搜到）：主页和全站背景据此换上新封面 */
const QD_COVER_CH = channel<[]>()

/** 按书名取已记下的起点封面；作者对不上（且都不是「佚名」）就当没这本 */
function qdCoverOf(title: string, author?: string): string {
  const key = titleKeyOf(title)
  if (!key) return ""
  const hit = readQdCovers()[key]
  if (!hit || !hit.c) return ""
  const want = flat(author || "")
  if (want && want !== "佚名" && hit.a && hit.a !== want) return ""
  return hit.c
}

/** 起点封面按显示宽度取规格：地址末尾 /180 换成 /600、/300…；非阅文地址原样返回 */
function qdCoverSized(url: string, widthPt: number): string {
  const u = (url || "").trim()
  if (u.indexOf("bookcover.yuewen.com") < 0) return u
  const size = widthPt >= 120 ? 600 : widthPt >= 80 ? 300 : 180
  return u.replace(/\/(90|150|180|300|600)(\.webp)?$/, "/" + size)
}

/* 主动补封面：搜不到的记一笔，7 天内不再搜；本次运行试过的也不重复试 */
const QD_MISS_KEY = "qd.cover.miss.v1"
const QD_MISS_TTL = 7 * 24 * 3600 * 1000
const qdSearchTried: Record<string, boolean> = {}
let qdSearchChain: Promise<any> = Promise.resolve()

function qdMissAt(key: string): number {
  const raw = Storage.get<Record<string, number>>(QD_MISS_KEY)
  const hit = raw && typeof raw === "object" ? Number(raw[key]) : 0
  return hit > 0 ? hit : 0
}

function rememberQdMiss(key: string): void {
  const raw = Storage.get<Record<string, number>>(QD_MISS_KEY)
  const all: Record<string, number> = raw && typeof raw === "object" ? { ...raw } : {}
  all[key] = Date.now()
  const keys = Object.keys(all)
  for (let n = 0; n < keys.length - 500; n++) delete all[keys[n]]
  Storage.set(QD_MISS_KEY, all)
}

/** 在起点移动站搜一本书的封面：书名全等 + 作者对上才认；页面没打开不记 miss，下次还能试 */
async function searchQdCover(title: string, author: string): Promise<boolean> {
  const key = titleKeyOf(title)
  if (!key) return false
  return await serial(async () => {
    if (qdCoverOf(title, author)) return true
    const v = await getEngine()
    const url = "https://m.qidian.com/so/" + encodeURIComponent(flat(title)) + ".html"
    try {
      await v.loadURL(url)
    } catch (e) {}
    // 等结果列表出现，最多约 8 秒；串行队列里排着，别让一次搜索堵住取章太久
    let rows: { bid: string; title: string; text: string }[] = []
    const deadline = Date.now() + 8000
    while (Date.now() < deadline) {
      await sleep(700)
      const raw = await withTimeout(
        jsStr(
          v,
          "var out=[];var seen={};" +
            "document.querySelectorAll('a[href*=\"/book/\"]').forEach(function(a){" +
            "var m=/\\/book\\/(\\d+)/.exec(a.getAttribute('href')||'');if(!m)return;" +
            "var img=a.querySelector('img');" +
            "var t=((img&&img.getAttribute('alt'))||a.innerText||'').replace(/\\s+/g,' ').trim();" +
            "var box=a.closest('li')||a.parentElement;" +
            "var text=box?(box.innerText||'').replace(/\\s+/g,' ').trim():'';" +
            "if(seen[m[1]]){var old=out[seen[m[1]]-1];if(t&&!old.title)old.title=t;" +
            "if(text.length>old.text.length)old.text=text;return;}" +
            "seen[m[1]]=out.length+1;out.push({bid:m[1],title:t,text:text.slice(0,300)});});" +
            "return JSON.stringify(out.slice(0,30));"
        ),
        3000,
        ""
      )
      try {
        rows = JSON.parse(raw || "[]")
      } catch (e) {
        rows = []
      }
      if (rows.length > 0) break
    }
    if (rows.length === 0) return false
    const wantAuthor = isBadAuthor(author) ? "" : flat(author)
    const exact = rows.filter(r => titleKeyOf(r.title) === key)
    let hit: { bid: string; title: string; text: string } | null = null
    if (wantAuthor) {
      for (let i = 0; i < exact.length; i++) {
        if (exact[i].text.indexOf(wantAuthor) >= 0) hit = exact[i]
      }
    } else if (exact.length === 1) {
      hit = exact[0]
    }
    if (!hit) {
      rememberQdMiss(key)
      return false
    }
    rememberQdCovers([
      {
        title: flat(title),
        author: wantAuthor,
        cover: "https://bookcover.yuewen.com/qdbimg/349573/" + hit.bid + "/180",
      },
    ])
    return true
  })
}

/**
 * 给一批书补起点封面（主页传当前书 + 收藏列表）：索引里已有、近期搜不到、
 * 本次运行试过的都跳过；其余排队逐本搜，间隔 1.2 秒，不抢取章的串行队列太久。
 */
function ensureQdCovers(books: { title: string; author?: string }[]): void {
  const todo: { title: string; author: string }[] = []
  for (let i = 0; i < books.length && todo.length < 12; i++) {
    const title = flat(books[i].title || "")
    const author = flat(books[i].author || "")
    const key = titleKeyOf(title)
    if (!key || qdSearchTried[key]) continue
    if (qdCoverOf(title, author)) continue
    if (Date.now() - qdMissAt(key) < QD_MISS_TTL) continue
    qdSearchTried[key] = true
    todo.push({ title, author })
  }
  if (todo.length === 0) return
  qdSearchChain = qdSearchChain.then(async () => {
    for (let i = 0; i < todo.length; i++) {
      try {
        await searchQdCover(todo[i].title, todo[i].author)
      } catch (e) {}
      if (i + 1 < todo.length) await sleep(1200)
    }
  })
}

/* ----------------------------- 站内搜索 ----------------------------- */

type SearchItem = {
  id: string
  title: string
  author: string
  status: string
  cat: string
  latest: string
  cover: string
  intro: string
}
type SearchProbe = { action: string; key: string; method: string; links: string[] }

let searchProbeCache: SearchProbe | null = null

const JS_SEARCH_PROBE = `
const out = { action: '', key: '', method: 'get', links: [] };
const forms = document.querySelectorAll('form');
for (let i = 0; i < forms.length; i++) {
  const f = forms[i];
  const method = (f.getAttribute('method') || 'get').toLowerCase();
  const inputs = f.querySelectorAll('input');
  for (let j = 0; j < inputs.length; j++) {
    const inp = inputs[j];
    const type = (inp.getAttribute('type') || 'text').toLowerCase();
    if (type !== 'text' && type !== 'search') continue;
    const name = inp.getAttribute('name') || inp.getAttribute('id') || '';
    if (!name) continue;
    out.action = f.getAttribute('action') || location.href;
    out.key = name;
    out.method = method;
    break;
  }
  if (out.key) break;
}
const as = document.querySelectorAll('a[href]');
for (let k = 0; k < as.length; k++) {
  const h = as[k].getAttribute('href') || '';
  if (h.toLowerCase().indexOf('search') < 0) continue;
  let abs = h;
  try { abs = new URL(h, location.href).href } catch (e) { abs = h }
  if (out.links.indexOf(abs) < 0) out.links.push(abs);
}
return JSON.stringify(out);
`

const JS_SEARCH_RESULT = `
// 书名完全一致时站点会 302 到书籍详情页：那页没有结果列表，别把侧栏 / 推荐位当卡片
if (document.querySelector('.booknav2 h1 a')) return JSON.stringify([]);
function clean(s) { return String(s || '').replace(/[\\s\\u3000]+/g, ' ').replace(/^ +| +$/g, ''); }
function trimHead(s) {
  var i = 0;
  while (i < s.length) {
    var c = s.charAt(i);
    if (c === '：' || c === ':' || c === ' ' || c === '　') i++; else break;
  }
  return s.slice(i);
}
// 从 /book/<id>.html 这种链接里取书号；/book/<id>/<章节>.html 是章节链接，跳过
function idOf(href) {
  var at = href.indexOf('/book/');
  if (at < 0) return '';
  var rest = href.slice(at + 6);
  var id = '';
  for (var i = 0; i < rest.length; i++) {
    var c = rest.charAt(i);
    if (c >= '0' && c <= '9') id += c; else break;
  }
  if (!id) return '';
  var after = rest.slice(id.length);
  if (after.charAt(0) === '/' || after.charAt(0) === '_') return '';
  return id;
}
var out = [];
var seen = {};
var base = document.querySelector('#article_list_content, .result-list, .search-list, .novelslist, .book-result, .resultItem, .booklist') || document.body;
var broad = base === document.body;
var anchors = base.querySelectorAll('a[href*="/book/"]');
for (var i = 0; i < anchors.length && out.length < 60; i++) {
  var a = anchors[i];
  var href = a.getAttribute('href') || '';
  var id = idOf(href);
  if (!id || seen[id]) continue;
  var title = clean(a.textContent) || clean(a.getAttribute('title') || '');
  if (!title) continue;
  // 往上找一个「像卡片」的父级：书号不翻倍（别把整张列表当卡片），带图或有作者字样就停
  var box = a.parentElement;
  var hops = 0;
  var best = null;
  while (box && hops < 6) {
    var links = box.querySelectorAll('a[href*="/book/"]');
    var uniq = {};
    var n = 0;
    for (var j = 0; j < links.length; j++) {
      var other = idOf(links[j].getAttribute('href') || '');
      if (other && !uniq[other]) { uniq[other] = 1; n++; }
    }
    if (n > 1) break;
    best = box;
    var probe = clean(box.textContent);
    if (box.querySelector('img') && probe.length > title.length + 8) break;
    box = box.parentElement;
    hops++;
  }
  var scope = best || a.parentElement || a;
  var txt = clean(scope.textContent);
  if (broad && !(scope.querySelector('img') || txt.indexOf('作者') >= 0)) continue;
  var cover = '';
  var img = scope.querySelector('img');
  if (img) {
    cover = img.getAttribute('data-original') || img.getAttribute('data-src') || img.getAttribute('src') || '';
    if (cover) { try { cover = new URL(cover, location.href).href } catch (e) {} }
    if (/user\\.png|nopic|no-?cover|nocover|default\\.(jpg|png|gif|webp)|blank\\./i.test(cover)) cover = '';
  }
  var author = '';
  var status = '';
  var cat = '';
  var latest = '';
  var intro = '';
  // 搜索结果这个模板：作者 / 分类 / 状态 全在 div.labelbox 的 label 里，
  // 顺序是「作者、分类、状态」，而且没有「作者：」这种字样，靠文本正则抓不到。
  var labels = [];
  var lb = scope.querySelector('.labelbox');
  if (lb) {
    var ls = lb.querySelectorAll('label');
    for (var l1 = 0; l1 < ls.length; l1++) {
      var ltx = clean(ls[l1].textContent);
      if (ltx && labels.indexOf(ltx) < 0) labels.push(ltx);
    }
    if (!labels.length) {
      var hs = lb.querySelectorAll('.hottext, span, a');
      for (var l2 = 0; l2 < hs.length; l2++) {
        var htx = clean(hs[l2].textContent);
        if (htx && labels.indexOf(htx) < 0) labels.push(htx);
      }
    }
  }
  var marks = ['已完结', '连载中', '完本', '连载', '完结', '全本'];
  var stAt = -1;
  for (var l3 = 0; l3 < labels.length; l3++) {
    for (var m3 = 0; m3 < marks.length; m3++) {
      if (labels[l3].length <= 8 && labels[l3].indexOf(marks[m3]) >= 0) { status = labels[l3]; stAt = l3; break; }
    }
    if (stAt >= 0) break;
  }
  var rest = [];
  for (var l4 = 0; l4 < labels.length; l4++) { if (l4 !== stAt) rest.push(labels[l4]); }
  if (rest.length) author = rest[0];
  if (rest.length > 1) cat = rest[1];
  // labelbox 只有「分类 + 状态」时，别把分类当作者名
  var catWords = ['玄幻奇幻', '武侠仙侠', '现代都市', '历史军事', '科幻小说', '游戏竞技', '恐怖灵异', '言情小说', '动漫同人', '其他类型'];
  if (author && catWords.indexOf(author) >= 0) { cat = author; author = ''; }
  if (!author) {
    var ai = txt.indexOf('作者');
    if (ai >= 0) {
      var seg = trimHead(txt.slice(ai + 2, ai + 40));
      var cut = seg.length;
      for (var k = 0; k < seg.length; k++) {
        var ch = seg.charAt(k);
        if (ch === ' ' || ch === '·' || ch === '|' || ch === '｜' || ch === ',' || ch === '，' || ch === '/' || ch === '分' || ch === '状' || ch === '连' || ch === '更') { cut = k; break; }
      }
      author = seg.slice(0, cut);
    }
  }
  if (!author) {
    var ae = scope.querySelector('.author a, .author, .s4 a, .s4, .writer, .auth');
    if (ae) author = trimHead(clean(ae.textContent).replace('作者', ''));
  }
  if (!status) {
    for (var s = 0; s < marks.length; s++) {
      if (txt.indexOf(marks[s]) >= 0) { status = marks[s]; break; }
    }
  }
  var ci = txt.indexOf('分类');
  if (ci >= 0) {
    var cseg = trimHead(txt.slice(ci + 2, ci + 24));
    var ccut = cseg.length;
    for (var m2 = 0; m2 < cseg.length; m2++) {
      var cch = cseg.charAt(m2);
      if (cch === ' ' || cch === '·' || cch === '|' || cch === '｜' || cch === '/' || cch === '作' || cch === '状') { ccut = m2; break; }
    }
    cat = cseg.slice(0, ccut);
  }
  var iel = scope.querySelector('[class*="intro"], [class*="desc"], [class*="ellipsis"], [class*="summary"], [class*="jianjie"]');
  if (iel) intro = clean(iel.textContent);
  if (!intro) {
    var nodes = scope.querySelectorAll('p, div, span');
    for (var n2 = 0; n2 < nodes.length; n2++) {
      var nt = clean(nodes[n2].textContent);
      if (nt.length < 24 || nt === title) continue;
      if (nt.indexOf(title) === 0 && nt.length < title.length + 6) continue;
      if (nt.length > intro.length) intro = nt;
    }
  }
  if (intro.length > 180) intro = intro.slice(0, 180);
  // 最新章节：这个站是 /txt/<书号>/<章节号>.html，另有模板用 /book/<书号>/<章节>，两种都认
  var cl = scope.querySelectorAll('a');
  for (var q = 0; q < cl.length; q++) {
    var ch2 = cl[q].getAttribute('href') || '';
    var lt = clean(cl[q].textContent);
    if (!lt || lt === title) continue;
    if (ch2.indexOf('/txt/' + id + '/') >= 0 || ch2.indexOf('/book/' + id + '/') >= 0 || ch2.indexOf('/book/' + id + '_') >= 0) { latest = lt; break; }
  }
  seen[id] = 1;
  out.push({
    id: id,
    title: title,
    author: author,
    cat: cat,
    status: status,
    latest: latest,
    cover: cover,
    intro: intro
  });
}
return JSON.stringify(out);
`

/**
 * 搜索结果页落到哪儿了：站点对「书名完全一致」的关键词不再给列表，而是直接 302 到书籍详情页。
 * 这里回 { bookId, listCount }：bookId 非空且没有结果行，就说明命中的是唯一一本。
 */
const JS_SEARCH_LANDING = `
var h = document.querySelector('.booknav2 h1 a');
var href = h ? (h.getAttribute('href') || '') : '';
var id = '';
var at = href.indexOf('/book/');
if (at >= 0) {
  var rest = href.slice(at + 6);
  for (var i = 0; i < rest.length; i++) {
    var c = rest.charAt(i);
    if (c >= '0' && c <= '9') id += c; else break;
  }
}
var rows = document.querySelectorAll('#article_list_content > li, .result-list li, .search-list li').length;
return JSON.stringify({ bookId: id, listCount: rows });
`

/** 精确命中、被送到详情页时：拿详情页当「唯一一条搜索结果」 */
async function searchItemFromBookPage(v: WebViewController, bookId: string): Promise<SearchItem | null> {
  try {
    const raw = await jsStr(v, JS_BOOK).catch(() => "")
    if (!raw) return null
    const b = JSON.parse(raw) as BookData
    const id = String(b.id || bookId)
    if (!id || !b.title) return null
    const intro = toHans(b.intro)
    const cat = toHans(b.cat)
    const st = statusWord(toHans(b.status))
    const cover = b.cover || ""
    // 顺手写进卡片缓存，书架 / 榜单下次显示就是齐全的
    cacheMeta(id, intro, st, cover, cat, toHans(b.title), toHans(b.author))
    return {
      id: id,
      title: toHans(b.title),
      author: toHans(b.author),
      status: st,
      cat: cat,
      latest: "",
      cover: cover,
      intro: intro,
    }
  } catch (e) {
    return null
  }
}

/** 当前页面是不是「精确命中」的详情页；是的话直接合成一条结果 */
async function searchLandingItem(v: WebViewController): Promise<SearchItem | null> {
  const raw = await jsStr(v, JS_SEARCH_LANDING).catch(() => "{}")
  let info: { bookId?: string; listCount?: number } = {}
  try {
    info = JSON.parse(raw || "{}")
  } catch (e) {
    info = {}
  }
  const id = String(info.bookId || "")
  if (!id || Number(info.listCount || 0) > 0) return null
  return await searchItemFromBookPage(v, id)
}

function parseSearchItems(raw: string): SearchItem[] {
  let arr: any[] = []
  try {
    const parsed = JSON.parse(raw || "[]")
    if (Array.isArray(parsed)) arr = parsed
  } catch (e) {
    arr = []
  }
  const out: SearchItem[] = []
  const seen: Record<string, boolean> = {}
  for (let i = 0; i < arr.length; i++) {
    const it = arr[i]
    if (!it || !it.id || !it.title) continue
    const id = String(it.id)
    if (seen[id]) continue
    seen[id] = true
    const author = toHans(flat(it.author))
    let status = toHans(flat(it.status))
    // 老模板把作者当状态抓过一次，会出现「佚名 · 作者名」，这里直接去重
    if (status && status === author) status = ""
    const cat = toHans(flat(it.cat))
    if (status === cat) status = ""
    out.push({
      id: id,
      title: toHans(flat(it.title)),
      author: author,
      status: status,
      cat: cat,
      latest: toHans(flat(it.latest)),
      cover: typeof it.cover === "string" ? it.cover : "",
      intro: toHans(flat(it.intro)),
    })
  }
  return out
}

/** 在某个页面里探一次搜索表单（action / 输入框 name / 相关链接） */
async function probeSearchForm(v: WebViewController): Promise<SearchProbe> {
  const raw = await jsStr(v, JS_SEARCH_PROBE).catch(() => "{}")
  let parsed: SearchProbe = { action: "", key: "", method: "get", links: [] }
  try {
    const obj = JSON.parse(raw || "{}")
    parsed = {
      action: typeof obj.action === "string" ? obj.action : "",
      key: typeof obj.key === "string" ? obj.key : "",
      method: typeof obj.method === "string" ? obj.method : "get",
      links: Array.isArray(obj.links) ? obj.links : [],
    }
  } catch (e) {}
  return parsed
}

/** 首页的搜索表单探一次就够（action / 输入框 name），首页没表单就去站点自己的搜索页再探 */
async function ensureSearchProbe(): Promise<SearchProbe> {
  if (searchProbeCache && searchProbeCache.key) return searchProbeCache
  const home = await openPage(BASE + "/", "document.body && document.body.innerHTML.length > 600")
  let parsed = await probeSearchForm(home)
  const tried: string[] = []
  for (let i = 0; i < parsed.links.length && i < 3 && !parsed.key; i++) {
    const target = parsed.links[i]
    if (!target || tried.indexOf(target) >= 0) continue
    tried.push(target)
    try {
      const v = await openPage(target, "document.body && document.body.innerHTML.length > 300")
      const next = await probeSearchForm(v)
      if (next.key) {
        if (!next.action) next.action = target
        parsed = next
        break
      }
    } catch (e) {}
  }
  searchProbeCache = parsed
  return parsed
}

async function getSearch(keyword: string): Promise<SearchItem[]> {
  const kw = (keyword || "").trim()
  if (!kw) return []
  return serial(async () => {
    const probe = await ensureSearchProbe()
    if (!probe.key) throw new Error("没在首页找到站内搜索框，可能站点改版了")
    const v = await getEngine()
    // 先把网页放到「能提交搜索表单」的那一页（可能是首页，也可能是站点自己的搜索页）
    const formPage =
      probe.method !== "post" && probe.action && probe.action.indexOf("http") === 0 ? probe.action : BASE + "/"
    try {
      await openPage(formPage, "document.body && document.body.innerHTML.length > 300")
    } catch (e) {}
    const before = await jsStr(v, "return location.href").catch(() => BASE + "/")

    try {
      // probe.key 来自站点表单：双层 JSON.stringify 后拼进页面 JS，
      // 保证它在页面里是一个带引号的 CSS 属性值，key 里有引号也不会把脚本拼坏
      await v.evaluateJavaScript<string>(`
const forms = document.querySelectorAll('form');
for (let i = 0; i < forms.length; i++) {
  const f = forms[i];
  const inp = f.querySelector('input[name=' + ${JSON.stringify(JSON.stringify(probe.key))} + ']') || f.querySelector('input[type=text]') || f.querySelector('input[type=search]');
  if (!inp) continue;
  inp.value = ${JSON.stringify(kw)};
  if (f.requestSubmit) { try { f.requestSubmit(); return 'ok' } catch (e) {} }
  f.submit();
  return 'ok';
}
return 'none';
`)
    } catch (e) {
      // 提交后立即导航，evaluate 可能被打断，属正常
    }

    const deadline = Date.now() + 45000
    let landingCheckedFor = ""
    while (Date.now() < deadline) {
      const loc = await withTimeout(jsStr(v, "return location.href"), 3000, "")
      if (loc && loc !== before) {
        // 书名完全一致时站点直接跳到详情页：那就把这本书当成唯一结果。
        // 同一个 URL 只探一次详情页，旧写法每 700ms 都重跑一遍 JS_BOOK。
        if (landingCheckedFor !== loc) {
          landingCheckedFor = loc
          const single = await searchLandingItem(v)
          if (single) return [single]
        }
        const count = await withTimeout(
          v.evaluateJavaScript<number>(`const as = document.querySelectorAll('a[href*="/book/"]'); return as.length`),
          3000,
          0
        )
        if (count > 0) {
          const raw = await jsStr(v, JS_SEARCH_RESULT).catch(() => "[]")
          return parseSearchItems(raw)
        }
      }
      await sleep(Math.min(700, Math.max(0, deadline - Date.now())))
    }
    // 超时也再抓一次：有的搜索页是原地 AJAX 换内容，URL 不变
    const landed = await searchLandingItem(v)
    if (landed) return [landed]
    const last = await jsStr(v, JS_SEARCH_RESULT).catch(() => "[]")
    const fallback = parseSearchItems(last)
    if (fallback.length > 0) return fallback
    throw new Error("搜索超时：站点没有返回结果页（可能需要先过一次验证）")
  })
}

/* ==========================================================================
 * 七、阅读偏好（全局存储 + 订阅式刷新）
 * ========================================================================== */

type ReaderTheme = { key: string; name: string; bg: Color; text: Color; dim: Color }

const THEMES: ReaderTheme[] = [
  { key: "paper", name: "纸黄", bg: "#F6EFE0", text: "#3A3226", dim: "#8D8371" },
  { key: "green", name: "护眼", bg: "#E4EDE1", text: "#2B3A2C", dim: "#77876E" },
  { key: "white", name: "纯白", bg: "#FFFFFF", text: "#1B1B1D", dim: "#8A8A8E" },
  { key: "night", name: "夜间", bg: "#0C0C0E", text: "#C7C7CC", dim: "#6E6E73" },
]

type BodyFont = {
  key: string
  name: string
  /** 原生 Text 用的 PostScript 名候选：iOS 只认系统里已装的字体，取第一个 */
  ps: string[]
  /** WebView 里的 font-family 候选：CSS 会逐级回退，家族名和 PostScript 名都写进去，装哪种都能命中 */
  css: string[]
}

// Scripting 只能用系统已装字体（font 传 PostScript 名），不能随脚本打包字体文件。
// 所以这里的字体都要先在 iOS 里装好（「字体册」/ 描述文件 / 系统设置-已下载字体），
// 名字对不上时 CSS 会自动回退到下一个候选，最差退回衬线体。
const FONTS: BodyFont[] = [
  // 霞鹜文楷：把 LXGWWenKai-Medium.ttf 装进系统后可用，装的是别的字重就补上对应的 PostScript 名
  {
    key: "wenkai",
    name: "霞鹜文楷",
    ps: ["LXGWWenKai-Medium"],
    css: ["LXGWWenKai-Medium", "LXGW WenKai", "LXGWWenKai"],
  },
  // 方正盛世楷书简体（Regular）PostScript 名 FZSHENGSKS_JW--GB1-0；家族名「方正盛世楷书简体 / 方正盛世楷书」
  {
    key: "ssks",
    name: "方正盛世楷书",
    ps: ["FZSHENGSKS_JW--GB1-0", "FZShengShiKaiShuS"],
    css: ["方正盛世楷书简体", "方正盛世楷书", "FZSHENGSKS_JW--GB1-0", "FZShengShiKaiShuS", "STKaiti", "Kaiti SC"],
  },
  // AI楷（微信读书内置那款），字体文件常见名 AIKai / aik，家族名「AI楷 / AI楷体」
  {
    key: "aikai",
    name: "AI楷",
    ps: ["AIKai", "AIKai-Regular", "aik"],
    css: ["AI楷", "AI楷体", "AIKai", "AIKai-Regular", "AI Kai", "STKaiti", "Kaiti SC"],
  },
  { key: "system", name: "系统", ps: [], css: [] },
]

const CSS_SYSTEM_FAMILY = `-apple-system,"PingFang SC","Hiragino Sans GB",sans-serif`

/** 正文字体在 WebView 里的 font-family 串；custom 走用户在系统字体面板里挑的那个 PostScript 名 */
function cssFamilyOf(key: string, customPs?: string): string {
  if (key === "custom") {
    // PostScript 名只该有字母 / 数字 / 空格 / 连字符等；备份导入带进来的怪字符
    // （</style> 之类）不能原样拼进阅读页的 <style> 里
    const ps = String(customPs || "").replace(/[^A-Za-z0-9 _.-]/g, "").trim()
    return ps ? `"${ps}",serif` : CSS_SYSTEM_FAMILY
  }
  const item = FONTS.find(font => font.key === key) || FONTS[0]
  if (item.key === "system" || item.css.length === 0) return CSS_SYSTEM_FAMILY
  return item.css.map(name => `"${name}"`).join(",") + ",serif"
}

/** 字体在设置页里的显示名 */
function fontLabel(key: string, customPs?: string): string {
  if (key === "custom") return customPs ? "自定义（" + customPs + "）" : "自定义"
  return (FONTS.find(font => font.key === key) || FONTS[0]).name
}

/** 直角引号换成中文弯引号 */
function punctOf(text: string): string {
  if (!text) return ""
  return text
    .replace(/「/g, "“")
    .replace(/」/g, "”")
    .replace(/『/g, "‘")
    .replace(/』/g, "’")
}

function fontOf(key: string, size: number, customPs?: string): any {
  if (key === "custom") {
    const ps = String(customPs || "")
    return ps ? { name: ps, size } : { size }
  }
  const item = FONTS.find(font => font.key === key) || FONTS[0]
  const name = item.ps.length > 0 ? item.ps[0] : ""
  return name ? { name: name, size } : { size }
}

/* ---- WebView 排版：让 WebKit 自己完成断行、两端对齐、行距与首行缩进 ---- */

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/**
 * 整屏 WebView 的静态阅读页。它不是「只画正文、再让原生 ScrollView 量高」的内嵌画布：
 * 滚动、断行、两端对齐全部由这一个 WKWebView 负责，原生只叠加 HUD。
 * 页面内不依赖外网资源，也不使用 JS→原生消息通道；点击 / 下拉由原生定时读取状态。
 */
type WebOpts = {
  top: number
  bottom: number
  startAtEnd: boolean
  startY: number
  hasPrev: boolean
  hasNext: boolean
  bookTitle: string
  chapterTitle: string
  info: string
  chars: number
}

/**
 * 只产出页面的那段 CSS（含字号、字体、行距、段距、边距、纸面配色）。
 * 单独抽出来是为了「改排版不重建 WebView」：同一段 CSS 既写进首屏 HTML，
 * 也能在运行中整段替换页面里的 <style id="__rd_css">，滚动位置不会丢。
 */
function buildWebReaderCSS(
  p: Prefs,
  theme: ReaderTheme,
  opts: { top: number; bottom: number; hasPrev?: boolean; hasNext?: boolean }
): string {
  const family = cssFamilyOf(p.fontKey, p.customPs)
  const size = p.fontSize
  const lh = Math.round(size * 1.2) + p.lineHeight
  const indent = p.indent ? "2em" : "0"
  const color = String(theme.text)
  const bg = String(theme.bg)
  const dim = String(theme.dim)
  const ui = `-apple-system,"PingFang SC","Hiragino Sans GB",sans-serif`
  const top = Math.max(0, Math.round(opts.top))
  const bottom = Math.max(0, Math.round(opts.bottom))
  // 章末留白：手滑到底时不至于立刻触发「上拉下一章」，同时不参与选中（见 .tail）。
  // 3.41 曾加到 8 行，3.91 起收回到 6 行。
  const tail = Math.round(lh * 6)
  return (
    "*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}" +
    "html,body{margin:0;padding:0;background:" + bg + ";color:" + color + ";overflow-x:hidden;-webkit-text-size-adjust:none;scroll-behavior:auto;overflow-anchor:none;" +
    // 章界要能「文字跟着手一起走」：留出橡皮筋回弹，这就是上拉/下拉换章时那段位移。
    // 首章顶 / 末章底没有去处的时候关掉，免得白弹一下。
    "overscroll-behavior:" + (opts.hasPrev || opts.hasNext ? "auto" : "none") + ";}" +
    "body{font-family:" + family + ";font-size:" + size + "px;line-height:" + lh + "px;" +
    // 2.35.0 起放开选取：长按正文能选字并呼出系统菜单（拷贝 / 查询 / 翻译 / 分享）
    "-webkit-user-select:text;user-select:text;-webkit-touch-callout:default;}" +
    "::selection{background:rgba(0,122,255,0.28);}" +
    ".page{width:100%;min-height:100vh;padding:" + top + "px " + p.margin + "px " + bottom + "px;}" +
    ".book{font-family:" + ui + ";font-size:13px;line-height:18px;color:" + dim + ";margin:0 0 6px;text-align:left;}" +
    ".chapter{font-family:" + ui + ";font-size:28px;line-height:36px;font-weight:700;color:" + color + ";margin:0;text-align:left;}" +
    ".info{font-family:" + ui + ";font-size:13px;line-height:18px;color:" + dim + ";margin:6px 0 0;text-align:right;}" +
    ".len{font-family:" + ui + ";font-size:13px;line-height:18px;color:" + dim + ";margin:2px 0 0;text-align:right;}" +
    // 字数那一行和正文之间留一整行空白（= 一行正文的高度），
    // 这块在 <article> 外面，选中范围本来也够不到它，再显式关掉选择
    ".gap{height:" + lh + "px;-webkit-user-select:none;user-select:none;}" +
    "p{margin:0;padding:0;text-align:justify;text-align-last:left;-webkit-text-align-last:left;" +
    "text-justify:inter-character;-webkit-hyphens:none;hyphens:none;word-break:normal;overflow-wrap:break-word;letter-spacing:0;text-indent:" + indent + ";}" +
    "p + p{margin-top:" + p.paraSpacing + "px;}" +
    // 章末留白：只是垫高可滚区域，不能进选区 —— 否则往下拖选择柄时那几行空白也被框进去
    ".tail{height:" + tail + "px;-webkit-user-select:none;user-select:none;pointer-events:none;}"
  )
}

/**
 * 产出的是「模板」：CSS、初始滚动位置、是否落章末三处留占位符，挂载前由调用方填。
 * 这样同一章被系统回收后重建时，整章正文不用重新转义拼装，只做三次字符串替换；
 * 初始位置也直接写进页面，第一帧就落在原来读到的地方，不再先章首、揭盖后再跳。
 * cfg 放在 <head> 里：占位符的第一次出现一定在正文之前，正文里就算有同名字符串也替换不到它头上。
 */
function buildWebReaderHTML(paras: string[], p: Prefs, theme: ReaderTheme, opts: WebOpts): string {
  const h = paras.map(t => "<p>" + escapeHtml(t) + "</p>").join("")
  const cfg =
    '{"startAtEnd":__RD_START_AT_END__,"startY":__RD_START_Y__,"hasPrev":' +
    (!!opts.hasPrev) +
    ',"hasNext":' +
    (!!opts.hasNext) +
    ',"barShow":' +
    (p.barShow === false ? false : true) +
    "}"
  const js = [
    "(function(){",
    "var cfg=window.__rdCfg;",
    "var b={taps:0,seq:0,cmd:'',pull:0,pullDir:'',text:0,y:0,max:0};",
    "window.__readerBridge=b;",
    "function maxY(){var se=document.scrollingElement||document.documentElement;var h=se&&se.scrollHeight?se.scrollHeight:0;var v=window.innerHeight||(se&&se.clientHeight)||0;return Math.max(0,Math.floor(h-v));}",
    "var maxCache=0,maxAt=0;",
    "function syncMax(){maxCache=maxY();maxAt=Date.now();b.max=maxCache;}",
    "function syncPos(){b.y=Math.round(window.scrollY||window.pageYOffset||0);var now=Date.now();if(maxAt===0||now-maxAt>250){syncMax();}}",
    "function send(name){b.cmd=name;b.seq++;}",
    "function resetPull(){b.pull=0;b.pullDir='';dir='';}",
    "window.addEventListener('scroll',function(){syncPos();},{passive:true});",
    "function goEnd(){try{window.scrollTo(0,document.documentElement.scrollHeight);}catch(e){}}",
    "function goY(){try{window.scrollTo(0,cfg.startY);b.y=Math.round(window.scrollY||0);}catch(e){}}",
    "if(cfg.startAtEnd){goEnd();setTimeout(goEnd,60);setTimeout(goEnd,220);window.addEventListener('load',function(){goEnd();setTimeout(goEnd,80);});}",
    "else if(cfg.startY>0){goY();setTimeout(goY,60);setTimeout(goY,220);window.addEventListener('load',function(){goY();setTimeout(goY,80);});}",
    // 章末的上一章/下一章按钮已经去掉，点击只用来累计「点了正文」的次数（原生侧据此收工具栏）
    // 长按选字 / 拖动选择柄 / 点一下取消选择，都不该被当成「点了正文」（否则工具栏会跟着开关）
    "var holdStart=0,holdMs=0,lastSel=0;",
    "document.addEventListener('touchstart',function(e){if(e.touches.length===1)holdStart=Date.now();},true);",
    "document.addEventListener('touchend',function(){if(holdStart){holdMs=Date.now()-holdStart;holdStart=0;}},true);",
    "document.addEventListener('selectionchange',function(){var s='';try{s=String(window.getSelection().toString());}catch(e){}if(s)lastSel=Date.now();},true);",
    // 正在选字（选中范围非空）时，一切都让位给选择：拖选择柄、拖动查看选区，
    // 都不该被当成「上拉下一章 / 下拉上一章」。章首章末选字时尤其明显 —— 那两处
    // 一拖就会凑够 74px，直接把章换掉。
    "function hasSel(){var s='';try{s=String(window.getSelection().toString());}catch(e){}if(!s){try{s=String(document.getSelection());}catch(e2){}}return s.length>0;}",
    "document.addEventListener('click',function(){",
    "if(holdMs>420)return;",
    "if(Date.now()-lastSel<900)return;",
    "b.taps++;",
    "},true);",
    "var sy=0,dir='';",
    "document.addEventListener('touchstart',function(e){",
    "if(e.touches.length!==1||hasSel()){resetPull();return;}",
    "sy=e.touches[0].clientY;dir='';",
    "var y=window.scrollY||window.pageYOffset||0;",
    "var se=document.scrollingElement||document.documentElement;",
    "var max=Math.max(0,se.scrollHeight-window.innerHeight);",
    "if(y<=1&&cfg.hasPrev)dir='prev';else if(y>=max-2&&cfg.hasNext)dir='next';",
    "b.pull=0;b.pullDir=dir;",
    "},{passive:true});",
    "document.addEventListener('touchmove',function(e){",
    "if(e.touches.length!==1)return;",
    "if(hasSel()){resetPull();return;}",
    // 手滑到边界才停住是常态：dir 在 touchstart 可能还是空的，这里补一次判定，
    // 免得「一口气拖到底」的那一下只弹不计数（有位移却没有换章提示）。
    "if(!dir){var yy=window.scrollY||window.pageYOffset||0;var se2=document.scrollingElement||document.documentElement;var mm=Math.max(0,se2.scrollHeight-window.innerHeight);if(yy<=1&&cfg.hasPrev)dir='prev';else if(yy>=mm-2&&cfg.hasNext)dir='next';if(dir)b.pullDir=dir;}",
    "if(!dir)return;",
    "var raw=dir==='next'?sy-e.touches[0].clientY:e.touches[0].clientY-sy;",
    "b.pull=Math.max(0,Math.min(150,Math.round(raw)));",
    "},{passive:true});",
    "document.addEventListener('touchend',function(){",
    "if(hasSel()){resetPull();return;}",
    "if(dir&&b.pull>=74)send(dir==='prev'?'prevEnd':'next');",
    "resetPull();",
    "},{passive:true});",
    "document.addEventListener('touchcancel',resetPull,{passive:true});",
    "var content=document.getElementById('reader-body');",
    "b.text=content?(content.innerText||content.textContent||'').length:0;",
    "syncPos();",
    // 本章进度条改成原生画（原来那条 position:fixed 在 WKWebView 里会被橡皮筋回弹一起往上带）。
    // 页面这边只负责把 scrollY / 可滚动上限报给原生，比例由原生算、原生画。
    "window.addEventListener('resize',function(){syncPos();syncMax();});",
    "window.addEventListener('load',function(){syncPos();syncMax();setTimeout(syncMax,80);setTimeout(syncMax,240);});",
    "})();"
  ].join("")
  return (
    "<!doctype html><html><head><meta charset=\"utf-8\">" +
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no\">" +
    "<style id=\"__rd_css\">__RD_CSS__</style><script>window.__rdCfg=" + cfg + ";</script></head><body><main class=\"page\">" +
    "<div class=\"book\">" + escapeHtml(opts.bookTitle) + "</div>" +
    "<h1 class=\"chapter\">" + escapeHtml(opts.chapterTitle) + "</h1>" +
    (opts.info ? "<div class=\"info\">" + escapeHtml(opts.info) + "</div>" : "") +
    (opts.chars > 0 ? "<div class=\"len\">本章约 " + Math.round(opts.chars) + " 字</div>" : "") +
    // 章末留白挪到 article 外面：选中范围只认 #reader-body 里的正文，留白在它后面就框不到
    "<div class=\"gap\"></div><article id=\"reader-body\">" + h + "</article>" +
    "<div class=\"tail\"></div>" +
    "</main>" +
    
    "<script>" + js + "</script></body></html>"
  )
}

/** 改排版不重载页面：整段替换 <style id="__rd_css"> 的内容，并把「当前看的那一段」钉在原位 */
function restyleJS(css: string): string {
  return (
    "(function(css){" +
    "try{" +
    "var ps=document.querySelectorAll('#reader-body p');" +
    "var idx=-1,off=0;" +
    "for(var i=0;i<ps.length;i++){var r=ps[i].getBoundingClientRect();if(r.bottom>4){idx=i;off=r.top;break;}}" +
    "var el=document.getElementById('__rd_css');" +
    "if(!el){el=document.createElement('style');el.id='__rd_css';document.head.appendChild(el);}" +
    "el.textContent=css;" +
    "if(idx>=0&&ps[idx]){var r2=ps[idx].getBoundingClientRect();window.scrollTo(0,Math.max(0,(window.scrollY||0)+r2.top-off));}" +
    "if(window.__readerBridge){window.__readerBridge.y=Math.round(window.scrollY||window.pageYOffset||0);}" +
    
    "}catch(e){}" +
    "})(" + JSON.stringify(css) + ");return true"
  )
}

type Prefs = {
  fontSize: number
  fontKey: string
  lineHeight: number
  paraSpacing: number
  margin: number
  indent: boolean
  themeKey: string
  pageKey: string
  accentKey: string
  /** 底部本章进度条：只剩一个显示开关（位置、粗细、长度都写死在 CSS 里） */
  barShow: boolean
  /** fontKey === "custom" 时用的 PostScript 名（从系统字体面板里挑的） */
  customPs: string
  /** 关键词屏蔽：命中就整段删掉。默认把站点现有的去广告词都放进去，可自行增删 */
  blockWords: string[]
  /** 每日阅读目标（分钟）：书架那颗「今日已经阅读」按它画一圈进度 */
  dailyGoal: number
  /** 追更提醒：打开脚本时后台查收藏书有没有新章节 */
  followAuto: boolean
}

const DEFAULT_PREFS: Prefs = {
  fontSize: 19,
  // 楷体那款已经删掉，默认回到系统字体（不依赖装没装第三方字体）
  fontKey: "system",
  lineHeight: 9,
  paraSpacing: 8,
  margin: 22,
  indent: true,
  themeKey: "paper",
  pageKey: "warm",
  accentKey: "blue",
  barShow: true,
  customPs: "",
  // 默认屏蔽词 = 现在这台机器上在用的去广告词，用户可以在设置里继续加自己的
  blockWords: DEFAULT_AD_WORDS.slice(),
  dailyGoal: 30,
  followAuto: true,
}
/** 每日目标的可选档位（分钟） */
const GOAL_MIN = 5
const GOAL_MAX = 600
const FONT_MIN = 14
const FONT_MAX = 30
const LINE_MIN = 0
const LINE_MAX = 26
const PARASPACE_MIN = 0
const PARASPACE_MAX = 26
const MARGIN_MIN = 8
const MARGIN_MAX = 44
const ACCENT_MIG_KEY = "mig.accent.blue"

function clampInt(value: any, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

function loadPrefs(): Prefs {
  const raw: any = Storage.get<Prefs>("reader.prefs")
  const out: Prefs = {
    fontSize: DEFAULT_PREFS.fontSize,
    fontKey: DEFAULT_PREFS.fontKey,
    lineHeight: DEFAULT_PREFS.lineHeight,
    paraSpacing: DEFAULT_PREFS.paraSpacing,
    margin: DEFAULT_PREFS.margin,
    indent: DEFAULT_PREFS.indent,
    themeKey: DEFAULT_PREFS.themeKey,
    pageKey: DEFAULT_PREFS.pageKey,
    accentKey: DEFAULT_PREFS.accentKey,
    barShow: DEFAULT_PREFS.barShow,
    customPs: DEFAULT_PREFS.customPs,
    blockWords: DEFAULT_PREFS.blockWords.slice(),
    dailyGoal: DEFAULT_PREFS.dailyGoal,
    followAuto: DEFAULT_PREFS.followAuto,
  }
  if (raw && typeof raw === "object") {
    out.fontSize = clampInt(raw.fontSize, FONT_MIN, FONT_MAX, out.fontSize)
    // 老版本存的是 lineKey（紧凑 / 标准 / 宽松），迁移成数字行距
    if (typeof raw.lineHeight === "number") {
      out.lineHeight = clampInt(raw.lineHeight, LINE_MIN, LINE_MAX, out.lineHeight)
    } else if (raw.lineKey === "tight") {
      out.lineHeight = 4
    } else if (raw.lineKey === "loose") {
      out.lineHeight = 15
    }
    if (typeof raw.fontKey === "string" && (raw.fontKey === "custom" || FONTS.some(font => font.key === raw.fontKey))) out.fontKey = raw.fontKey
    out.paraSpacing = clampInt(raw.paraSpacing, PARASPACE_MIN, PARASPACE_MAX, out.paraSpacing)
    out.margin = clampInt(raw.margin, MARGIN_MIN, MARGIN_MAX, out.margin)
    if (typeof raw.indent === "boolean") out.indent = raw.indent
    if (typeof raw.themeKey === "string" && themeFor(raw.themeKey).key === raw.themeKey) out.themeKey = raw.themeKey
    if (typeof raw.pageKey === "string") out.pageKey = raw.pageKey
    if (typeof raw.accentKey === "string" && raw.accentKey) out.accentKey = raw.accentKey
    // 默认统一色换成海蓝：还停在旧默认「咖啡」的老用户跟着换一次，自己挑过的颜色不动
    if (!Storage.get<boolean>(ACCENT_MIG_KEY)) {
      Storage.set(ACCENT_MIG_KEY, true)
      if (out.accentKey === "brown") {
        out.accentKey = "blue"
        Storage.set("reader.prefs", out)
      }
    }
    if (typeof raw.barShow === "boolean") out.barShow = raw.barShow
    if (typeof raw.customPs === "string") out.customPs = raw.customPs.slice(0, 80)
    // 老版本没有 blockWords：缺就用默认那套广告词；存过（哪怕是空数组）就尊重用户的删除
    if (Array.isArray(raw.blockWords)) out.blockWords = sanitizeBlockWords(raw.blockWords)
    out.dailyGoal = clampInt(raw.dailyGoal, GOAL_MIN, GOAL_MAX, out.dailyGoal)
    if (typeof raw.followAuto === "boolean") out.followAuto = raw.followAuto
  }
  return out
}

function themeFor(key: string): ReaderTheme {
  for (let i = 0; i < THEMES.length; i++) if (THEMES[i].key === key) return THEMES[i]
  if (isCustomColor(key)) {
    const dark = luminanceOf(key) < 128
    return {
      key: key,
      name: "自定义",
      bg: cssColor(key),
      text: dark ? "#ECECEF" : "#22222A",
      dim: dark ? "rgba(236,236,239,0.66)" : "rgba(34,34,42,0.58)",
    }
  }
  return THEMES[0]
}

let prefs: Prefs = loadPrefs()
const prefListeners: (() => void)[] = []

function setPrefs(patch: Partial<Prefs>): void {
  prefs = {
    fontSize: clampInt(patch.fontSize === undefined ? prefs.fontSize : patch.fontSize, FONT_MIN, FONT_MAX, prefs.fontSize),
    fontKey:
      patch.fontKey && (patch.fontKey === "custom" || FONTS.some(font => font.key === patch.fontKey))
        ? patch.fontKey
        : prefs.fontKey,
    lineHeight: clampInt(patch.lineHeight === undefined ? prefs.lineHeight : patch.lineHeight, LINE_MIN, LINE_MAX, prefs.lineHeight),
    paraSpacing: clampInt(patch.paraSpacing === undefined ? prefs.paraSpacing : patch.paraSpacing, PARASPACE_MIN, PARASPACE_MAX, prefs.paraSpacing),
    margin: clampInt(patch.margin === undefined ? prefs.margin : patch.margin, MARGIN_MIN, MARGIN_MAX, prefs.margin),
    indent: typeof patch.indent === "boolean" ? patch.indent : prefs.indent,
    themeKey: typeof patch.themeKey === "string" ? themeFor(patch.themeKey).key : prefs.themeKey,
    pageKey: typeof patch.pageKey === "string" ? patch.pageKey : prefs.pageKey,
    accentKey: typeof patch.accentKey === "string" && patch.accentKey ? patch.accentKey : prefs.accentKey,
    barShow: typeof patch.barShow === "boolean" ? patch.barShow : prefs.barShow,
    customPs: typeof patch.customPs === "string" ? patch.customPs.slice(0, 80) : prefs.customPs,
    blockWords: Array.isArray(patch.blockWords) ? sanitizeBlockWords(patch.blockWords) : prefs.blockWords,
    dailyGoal: clampInt(patch.dailyGoal === undefined ? prefs.dailyGoal : patch.dailyGoal, GOAL_MIN, GOAL_MAX, prefs.dailyGoal),
    followAuto: typeof patch.followAuto === "boolean" ? patch.followAuto : prefs.followAuto,
  }
  Storage.set("reader.prefs", prefs)
  for (let i = 0; i < prefListeners.length; i++) prefListeners[i]()
}

/** 读取阅读偏好；任何 setPrefs 都会让所有挂载中的界面刷新 */
function usePrefs(): Prefs {
  const [, bump] = useState(0)
  useEffect(() => {
    const listener = () => bump(previous => previous + 1)
    prefListeners.push(listener)
    return () => {
      const index = prefListeners.indexOf(listener)
      if (index >= 0) prefListeners.splice(index, 1)
    }
  }, [])
  return prefs
}

/* ==========================================================================
 * 八、通用视图件
 * ========================================================================== */

function msgOf(error: any): string {
  if (error && typeof error.message === "string" && error.message) return error.message
  const text = String(error === undefined ? "" : error)
  return text || "未知错误"
}

/** 把网页里带换行 / 连续空格的简介压成一行，避免撑坏排版 */
function flat(value: any): string {
  return String(value === undefined || value === null ? "" : value)
    .replace(/\s+/g, " ")
    .trim()
}

/* ---- 全站模糊背景「跟着你进的那本书」 ----
 * 规则：每次进一本书，如果它在收藏夹里，就立刻把全站背景换成它的模糊封面；不在收藏夹就不动。
 * 换之前先把模糊烘焙好（和主页共用 bakeBlurPhoto 缓存），订阅者拿到时就是现成位图，不会闪白。 */
const AMBIENT: { url: string } = { url: "" }
const AMBIENT_CH = channel<[]>()

function ambientCoverUrl(): string {
  return AMBIENT.url
}

function onAmbientCoverChange(fn: () => void): () => void {
  return AMBIENT_CH.on(fn)
}

/** 封面选址：作者核对一致的起点封面（高清）优先，101 的小图退为兜底。
 *  alt 必须来自 qdCoverOf（已做作者校验），别把没核对过的地址传进来。 */
function pickCoverUrl(direct: string, alt: string): string {
  return alt || direct
}

/** 某本书该用的背景封面：和主页同一套判断（站点没封面 / 封面是占位图时，退到起点榜的同名封面） */
function bgCoverFor(bookId: string, title: string, author: string, cover?: string): string {
  return qdCoverSized(pickCoverUrl(abs(cover || coverOf(bookId) || ""), qdCoverOf(title || "", author || "")), 96)
}

let AMBIENT_TIMER: any = null

/** 换图的通知动作（真正把各页背景切过去） */
function fireAmbientCover(): void {
  AMBIENT_CH.emit()
}

/** 进书时调用：已收藏才换全站背景。
 *  模糊位图当场就烘（后台跑，不挡界面），但**换图延后** —— 点开书那一瞬阅读页正从底部弹起，
 *  背景跟着变会被看见；等它盖满了再换就没感觉了。 */
function enterBookCover(bookId: string, title: string, author: string, cover?: string, delay: number = 0): void {
  if (!bookId || !isFav(bookId)) return
  const url = bgCoverFor(bookId, title, author, cover)
  if (!url || url === AMBIENT.url) return
  AMBIENT.url = url
  bakeBlurPhoto(url)
  if (AMBIENT_TIMER) {
    clearTimeout(AMBIENT_TIMER)
    AMBIENT_TIMER = null
  }
  if (delay > 0) {
    AMBIENT_TIMER = setTimeout(() => {
      AMBIENT_TIMER = null
      fireAmbientCover()
    }, delay)
    return
  }
  fireAmbientCover()
}

/* 全站背景的「白纱 + 黑纱」：压在模糊封面上，字才读得清；跟随系统深浅色 */
const PAGE_VEIL: DynamicShapeStyle = { light: "rgba(255,255,255,0.5)", dark: "rgba(255,255,255,0.5)" }
/** 浮层（目录 / 阅读设置 / 取色）里同样的模糊封面，但它们强制深色，字是白的，所以压黑纱 */
const SHEET_VEIL: DynamicShapeStyle = { light: "rgba(0,0,0,0.58)", dark: "rgba(0,0,0,0.58)" }
/** 主页的背景纱比全站再重一档：背景封面压得更淡，中间那张真封面才浮得出来，不糊成一团 */
const HOME_VEIL: DynamicShapeStyle = { light: "rgba(255,255,255,0.62)", dark: "rgba(255,255,255,0.62)" }

/** 整屏背景画布：底色 +（可选）垫底图 + 主图 + 白纱。
 *  PageBackground 和主页背景共用这一份，少两处各自手写 GeometryReader 的尺寸计算。 */
function PhotoCanvas({
  tone,
  back,
  photo,
  fade = 1,
  url,
  veil = PAGE_VEIL,
}: {
  /** 页面底色（不传就只画图，底色由外面的 Rectangle 负责） */
  tone?: any
  back?: any
  photo?: any
  fade?: number
  /** 位图还没烘好时的退路：直接让系统按 URL 画一张重模糊的，至少不是白底 */
  url?: string
  /** 压在模糊封面上的那层纱，默认白纱；深色界面（浮层）传黑纱 */
  veil?: any
}) {
  return (
    <GeometryReader
      ignoresSafeArea={{ regions: "all", edges: "all" }}
      allowsHitTesting={false}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
    >
      {(canvas: any) => {
        const size = canvas && canvas.size ? canvas.size : { width: 0, height: 0 }
        const w = Math.max(1, Number(size.width) || 0)
        // Tab 页量到的高度比整屏小（底下约 200pt 归 TabView 自己），一律多画 480 往下溢出，多的被屏幕裁掉
        const h = Math.max(1, Number(size.height) || 0) + 480
        return (
          <ZStack alignment="top" frame={{ width: w, height: h }}>
            {tone ? <Rectangle fill={tone} frame={{ width: w, height: h }} /> : null}
            {back ? (
              <Image image={back} resizable={true} scaleToFill={true} frame={{ width: w, height: h }} />
            ) : null}
            {photo ? (
              <Image image={photo} resizable={true} scaleToFill={true} frame={{ width: w, height: h }} opacity={fade} />
            ) : url ? (
              <Image imageUrl={url} resizable={true} scaleToFill={true} frame={{ width: w, height: h }} blur={40} />
            ) : null}
            {/* 白纱压在模糊封面上，黑字才读得清 */}
            <Rectangle fill={veil} frame={{ width: w, height: h }} />
          </ZStack>
        )
      }}
    </GeometryReader>
  )
}

/** 全站背景：主页之外所有界面共用「当前这本书」的模糊封面（和主页同一份烘图缓存，不重复下载/模糊）。
 *  没有可用封面时只剩选中页面底色，不会留白。 */
function PageBackground({ veil }: { veil?: any }) {
  const prefs = usePrefs()
  const [photo, setPhoto] = useState<any>(BG_BAKE_LAST)
  // 和主页背景同一套两层交叉淡：新图淡入、旧图垫底，进出书籍时背景不再「啪」地硬切
  const [back, setBack] = useState<any>(null)
  const [fade, setFade] = useState<number>(1)
  const frontRef = useRef<any>(BG_BAKE_LAST)
  const timersRef = useRef<any[]>([])
  const swapPhoto = (img: any) => {
    if (!img || img === frontRef.current) return
    const prev = frontRef.current
    frontRef.current = img
    for (let i = 0; i < timersRef.current.length; i++) clearTimeout(timersRef.current[i])
    timersRef.current = []
    if (prev) {
      setBack(prev)
      setPhoto(img)
      setFade(0)
      timersRef.current.push(
        setTimeout(() => {
          withAnimation(Animation.easeOut(0.45), () => setFade(1))
          timersRef.current.push(setTimeout(() => setBack(null), 700))
        }, 20)
      )
      return
    }
    setPhoto(img)
    setFade(1)
  }
  useEffect(() => {
    let alive = true
    const sync = () => {
      // 和主页显示的完全是同一本：主页轮播停在谁，这里就是谁的模糊封面；
      // 收藏为空时才退回「进入过的那本」，再退到最近打开
      let cover = ""
      try {
        cover = homeShownBook().bgCover || ""
      } catch (e) {}
      if (!cover) cover = ambientCoverUrl()
      if (!cover) {
        try {
          cover = homeBookNow().bgCover || ""
        } catch (e) {}
      }
      if (!cover) return
      // 已经烘过的那张直接换，不经过异步，少一帧旧图
      const hit = BG_BAKE_CACHE[cover]
      if (hit) {
        swapPhoto(hit)
        return
      }
      bakeBlurPhoto(cover).then(img => {
        if (alive && img) swapPhoto(img)
      })
    }
    sync()
    const offAmbient = onAmbientCoverChange(sync)
    // 收藏 / 最近变动时兜一次底（此时 AMBIENT 为空才会真的换图）
    const offLib = onLibraryChanged(sync)
    // 主页左右滑换了一本，其它页跟着换
    const offCur = onHomeCurChange(sync)
    // 主动搜到起点封面后，背景也换成同一本的高清图
    const offQd = QD_COVER_CH.on(sync)
    return () => {
      alive = false
      offAmbient()
      offLib()
      offCur()
      offQd()
      for (let i = 0; i < timersRef.current.length; i++) clearTimeout(timersRef.current[i])
    }
  }, [])
  return (
    <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      <Rectangle fill={pageStyleOf(prefs.pageKey)} ignoresSafeArea={true} allowsHitTesting={false} />
      {photo ? <PhotoCanvas back={back} photo={photo} fade={fade} veil={veil} /> : null}
    </ZStack>
  )
}

function Chip({
  text,
  icon,
  selected = false,
  chevron = false,
  onTap,
}: {
  text: string
  icon?: string
  selected?: boolean
  chevron?: boolean
  onTap?: () => void
  key?: any
}) {
  const body = (
    <HStack
      spacing={5}
      padding={pad(12, 7)}
      background={selected ? accentSoft() : SOFT_FILL}
      clipShape={capsule()}
      contentShape={capsule()}
    >
      {icon ? (
        <Image systemName={icon} font="caption2" fontWeight="semibold" foregroundStyle={selected ? accentColor() : "secondaryLabel"} />
      ) : null}
      <Text font="footnote" fontWeight={selected ? "semibold" : "medium"} foregroundStyle={selected ? accentColor() : "label"} lineLimit={1}>
        {text}
      </Text>
      {chevron ? <Image systemName="chevron.down" font="caption2" foregroundStyle="tertiaryLabel" /> : null}
    </HStack>
  )
  if (!onTap) return body
  return (
    <Button buttonStyle="plain" action={tap(onTap)} accessibilityLabel={text}>
      {body}
    </Button>
  )
}

function ChipRow({ children }: { children: any }) {
  return (
    <ScrollView axes="horizontal" scrollIndicator="hidden">
      <HStack spacing={8} padding={pad(16, 2)}>
        {children}
      </HStack>
    </ScrollView>
  )
}

// FlowLayout 是 Scripting 自带的流式布局（一行排满自动换行）。
// 老版本没导出它时不能直接渲染，否则整页崩掉 —— 退回横向滑动的 ChipRow。
const HAS_FLOW = typeof FlowLayout === "function"

/** 一排会自动换行的胶囊：搜索历史用它，一行排满就往下排 */
function WrapRow({ children }: { children: any }) {
  if (!HAS_FLOW) return <ChipRow>{children}</ChipRow>
  return (
    <FlowLayout spacing={8} horizontalSpacing={8} verticalSpacing={8}>
      {children}
    </FlowLayout>
  )
}

/**
 * 搜索历史的小胶囊：点文字直接再搜一次，右侧叉号删掉这一条。
 * 两个 Button 平级（不能嵌套），整条靠胶囊底把两段拼在一起。
 */
/** 按书名取一个纯色（不用渐变对象，纯色在 fill / background 上最稳） */
const COVER_SOLID: string[] = [
  "#B4553C",
  "#3F6E5A",
  "#3C5C8A",
  "#8C5A2B",
  "#6B4C8A",
  "#2F6B72",
  "#9A4B6B",
  "#546A3F",
  "#7A6A4A",
  "#3A5A70",
  "#8A5340",
  "#5B6670",
]
function toneOf(title: string): string {
  let hash = 0
  for (let i = 0; i < title.length; i++) hash = (hash * 31 + title.charCodeAt(i)) | 0
  return COVER_SOLID[Math.abs(hash) % COVER_SOLID.length]
}

/* ----------------------------- 封面直链体检 ----------------------------- */
/**
 * 没有封面的书，站点会给一张通用占位图：要么是 .../nocover.jpg，要么把同一张
 * 180×240 的灰底图塞进这本书自己的路径（如 40/40539/40539s.jpg）。
 * 那张塞进各书路径的占位图，全站是同一个文件、固定 3.9 kB，所以只判这一个窄区间：
 * 拿得到 200 且体积落在 3.6–4.3 kB 之间才算没封面，画书名首字。
 * 真封面再小也不会正好是这 700 字节的窗口（2.33.0 用 ≤10 kB 一刀切，会误杀小封面，已改）。
 * 判定结果按 url 记一份，同一直链只探一次（老的收藏/缓存也会自动纠正）。
 */
const COVER_FAKE_MIN = 3600
const COVER_FAKE_MAX = 4300
const COVER_KIND_MAX = 400

let coverKindCache: Record<string, string> | null = null

function readCoverKinds(): Record<string, string> {
  if (coverKindCache) return coverKindCache
  const raw = Storage.get<Record<string, string>>("cover.kind.v2")
  coverKindCache = raw && typeof raw === "object" ? { ...raw } : {}
  return coverKindCache
}

function coverKindOf(url: string): string {
  if (!url) return ""
  if (url.indexOf("nocover") >= 0) return "bad"
  const all = readCoverKinds()
  const hit = all[url]
  return hit === "ok" || hit === "bad" ? hit : ""
}

function rememberCoverKind(url: string, kind: string): void {
  if (!url || !kind) return
  const all = readCoverKinds()
  if (all[url] === kind) return
  all[url] = kind
  const keys = Object.keys(all)
  for (let n = 0; n < keys.length - COVER_KIND_MAX; n++) delete all[keys[n]]
  Storage.set("cover.kind.v2", all)
}


/** 二级 sheet 的「往下拖就收起」：位移 / 速度 / 预测位移任一超阈值就关。
 *  书籍详情、章节目录、阅读统计三个抽屉共用这一份，别再各抄一段。 */
function swipeDownClose(onClose: () => void, dyLimit = 48, vyLimit = 700, pyLimit = 90) {
  return {
    minDistance: 10,
    onEnded: (d: any) => {
      const dy = d && d.translation ? Number(d.translation.height) || 0 : 0
      const vy = d && d.velocity ? Number(d.velocity.height) || 0 : 0
      const py = d && d.predictedEndTranslation ? Number(d.predictedEndTranslation.height) || 0 : 0
      if (dy > dyLimit || vy > vyLimit || py > pyLimit) onClose()
    },
  }
}

/** 极简订阅频道：注册 / 退订 / 广播。全站所有「通知一下」都共用这一份，别再各写一套数组增删。 */
type Channel<Args extends any[]> = {
  on: (fn: (...a: Args) => void) => () => void
  emit: (...a: Args) => void
}

function channel<Args extends any[]>(): Channel<Args> {
  const fns: Array<(...a: Args) => void> = []
  return {
    on(fn: (...a: Args) => void): () => void {
      fns.push(fn)
      return () => {
        const at = fns.indexOf(fn)
        if (at >= 0) fns.splice(at, 1)
      }
    },
    emit(...a: Args): void {
      const list = fns.slice()
      for (let i = 0; i < list.length; i++) {
        try {
          list[i](...a)
        } catch (e) {}
      }
    },
  }
}

/** 网络图 → UIImage。封面、背景模糊都走这一条，别再各写一份 fetch + 解码。 */
async function fetchImage(url: string): Promise<{ img: any; size: number; buf: any }> {
  const empty = { img: null, size: 0, buf: null }
  if (!url) return empty
  try {
    // 封面下载最多 2 并发：一张图挂住不返回，整个队列都会堵在它后面。
    // 12 秒还没回来就当失败（底层请求可能还在跑，结果丢弃即可），重试逻辑会再试一次。
    const res: any = await withTimeout(fetch(url), 12000, null)
    if (!res || !res.ok) return empty
    const buf = await withTimeout(res.arrayBuffer(), 12000, null)
    if (!buf) return empty
    const size = Number((buf && buf.byteLength) || 0)
    if (size <= 0) return empty
    const g: any = globalThis as any
    const data = g.Data && typeof g.Data.fromArrayBuffer === "function" ? g.Data.fromArrayBuffer(buf) : null
    const img = data && g.UIImage && typeof g.UIImage.fromData === "function" ? g.UIImage.fromData(data) : null
    return { img: img || null, size: size, buf: img ? buf : null }
  } catch (e) {
    return empty
  }
}

/* 封面位图缓存：自己 fetch + 解成 UIImage 后按 URL 记住。
   为什么需要它：<Image imageUrl> 是先占位、再下载、再验图，切书的那一刻才挂上去就会先看到
   底色 + 首字的"文字封面"。自己下好的 UIImage 是"有就能立刻画"，切换才是纯透明度动画。 */
const COVER_IMG: Record<string, any> = {}
const COVER_IMG_ORDER: string[] = []
const COVER_IMG_PENDING: Record<string, Promise<any>> = {}
const COVER_IMG_MAX = 80
/* 最近一次确实下不来的（防盗链/超时/非 200）：记个时间戳，这段时间内别再为它干等。
   只放内存、会过期，不会像 coverKind 那样把真封面永久判死。 */
function coverImageCached(url: string): any {
  if (!url) return null
  const hit = COVER_IMG[url]
  if (!hit) return null
  // 命中的封面提到队尾：主页常看的那几张别被榜单里刷过去的封面挤掉
  const at = COVER_IMG_ORDER.indexOf(url)
  if (at >= 0) {
    COVER_IMG_ORDER.splice(at, 1)
    COVER_IMG_ORDER.push(url)
  }
  return hit
}

/* 下载排队：列表里几十张封面同时挂上去就是几十个并发请求，站点会限流/403，
   一失败这张就一直没位图 → 切换时只能退回 <Image imageUrl>，也就是"先文字后图片"。
   所以封面图统一走这里，最多 2 个并发，失败退避重试一次。 */
const COVER_DL_Q: any[] = []
let coverDlActive = 0
const COVER_DL_MAX = 4

/* 封面磁盘缓存：图片是二进制，Storage 键值库存着别扭，改存文件（App Group 目录，
   「文件」App 里看不见）。索引记在 Storage 里管 LRU：最多 300 张 / 30MB，超了淘汰最旧的。
   任何一步出问题都静默退回纯内存模式，封面显示不受影响。 */
const COVER_DISK_INDEX = "cover.disk.index.v1"
const COVER_DISK_MAX = 300
const COVER_DISK_MAX_BYTES = 30 * 1024 * 1024
let coverDiskDirCache: string | null = null
let coverDiskIndexCache: { k: string; url: string; ts: number; size: number }[] | null = null
let coverDiskIndexDirtyAt = 0

function coverFm(): any {
  const g: any = globalThis as any
  return g.FileManager || null
}

function coverDiskDir(): string {
  if (coverDiskDirCache !== null) return coverDiskDirCache
  coverDiskDirCache = ""
  try {
    const fm = coverFm()
    const base = fm && (fm.appGroupDocumentsDirectory || fm.documentsDirectory)
    if (!base) return ""
    const dir = String(base).replace(/\/$/, "") + "/read-cover-cache"
    if (typeof fm.existsSync === "function" && !fm.existsSync(dir)) {
      if (typeof fm.createDirectorySync === "function") fm.createDirectorySync(dir, true)
    }
    coverDiskDirCache = dir
  } catch (e) {
    coverDiskDirCache = ""
  }
  return coverDiskDirCache
}

function coverDiskIndex(): { k: string; url: string; ts: number; size: number }[] {
  if (coverDiskIndexCache) return coverDiskIndexCache
  let list: any[] = []
  try {
    const raw = Storage.get<any[]>(COVER_DISK_INDEX)
    if (Array.isArray(raw)) list = raw
  } catch (e) {}
  coverDiskIndexCache = list.filter(x => x && x.k && x.url)
  return coverDiskIndexCache
}

function coverDiskSaveIndex(force: boolean): void {
  const now = Date.now()
  if (!force && now - coverDiskIndexDirtyAt < 5000) return
  coverDiskIndexDirtyAt = now
  try {
    Storage.set(COVER_DISK_INDEX, coverDiskIndex())
  } catch (e) {}
}

function coverDiskPath(k: string): string {
  const dir = coverDiskDir()
  return dir ? dir + "/" + k + ".img" : ""
}

/** 从磁盘读封面并解码；没存过 / 读坏了返回 null，调用方照常走网络 */
async function coverDiskLoad(url: string): Promise<any> {
  try {
    const fm = coverFm()
    const k = refKey(url)
    const list = coverDiskIndex()
    let at = -1
    for (let i = 0; i < list.length; i++) if (list[i].k === k && list[i].url === url) at = i
    if (at < 0 || !fm) return null
    const path = coverDiskPath(k)
    if (!path) return null
    let data: any = null
    if (typeof fm.readAsData === "function") data = await fm.readAsData(path)
    if (!data) return null
    const g: any = globalThis as any
    const img = g.UIImage && typeof g.UIImage.fromData === "function" ? g.UIImage.fromData(data) : null
    if (!img) return null
    if (at > 0) {
      list.unshift(list.splice(at, 1)[0])
      coverDiskSaveIndex(false)
    }
    return img
  } catch (e) {
    return null
  }
}

/** 下载到的封面原始字节落盘（不等它，失败就算了） */
function coverDiskWrite(url: string, buf: any): void {
  try {
    const fm = coverFm()
    if (!fm || !buf || typeof fm.writeAsBytes !== "function") return
    const k = refKey(url)
    const path = coverDiskPath(k)
    if (!path) return
    const bytes = new Uint8Array(buf)
    const size = bytes.byteLength
    if (size <= 0) return
    Promise.resolve(fm.writeAsBytes(path, bytes))
      .then(() => {
        const list = coverDiskIndex().filter(x => x.k !== k)
        list.unshift({ k: k, url: url, ts: Date.now(), size: size })
        let total = 0
        for (let i = 0; i < list.length; i++) total += Number(list[i].size) || 0
        while (list.length > COVER_DISK_MAX || total > COVER_DISK_MAX_BYTES) {
          const drop = list.pop()
          if (!drop) break
          total -= Number(drop.size) || 0
          try {
            if (typeof fm.removeSync === "function") fm.removeSync(coverDiskPath(drop.k))
          } catch (e) {}
        }
        coverDiskIndexCache = list
        coverDiskSaveIndex(true)
      })
      .catch(() => {})
  } catch (e) {}
}

function coverDiskClear(): void {
  try {
    const fm = coverFm()
    const dir = coverDiskDir()
    if (fm && dir && typeof fm.removeSync === "function") fm.removeSync(dir)
  } catch (e) {}
  coverDiskDirCache = null
  coverDiskIndexCache = []
  try {
    Storage.remove(COVER_DISK_INDEX)
  } catch (e) {}
}

/** 解好的位图进内存 LRU（磁盘读回来的和刚下载的共用） */
function coverRemember(url: string, img: any): void {
  COVER_IMG[url] = img
  const dup = COVER_IMG_ORDER.indexOf(url)
  if (dup >= 0) COVER_IMG_ORDER.splice(dup, 1)
  COVER_IMG_ORDER.push(url)
  while (COVER_IMG_ORDER.length > COVER_IMG_MAX) {
    const drop = COVER_IMG_ORDER.shift()
    if (drop && drop !== url) delete COVER_IMG[drop]
  }
}

async function coverFetchOnce(url: string): Promise<any> {
  const got = await fetchImage(url)
  if (!got.img) return null
  // 站点那张灰占位图（体积固定落在小窗里）：记成 bad，别当封面用
  if (got.size >= COVER_FAKE_MIN && got.size <= COVER_FAKE_MAX) {
    rememberCoverKind(url, "bad")
    return null
  }
  const img = got.img
  coverRemember(url, img)
  if (got.buf) coverDiskWrite(url, got.buf)
  // 顺手把"这是真封面"记进全局，列表里的 Cover 就不用再去探测
  rememberCoverKind(url, "ok")
  return img
}

function coverPump(): void {
  while (coverDlActive < COVER_DL_MAX && COVER_DL_Q.length > 0) {
    const job = COVER_DL_Q.shift()
    if (!job) break
    coverDlActive++
    coverFetchOnce(job.url).then((img: any) => {
      coverDlActive--
      job.done(img)
      coverPump()
    })
  }
}

function coverQueued(url: string): Promise<any> {
  return new Promise((resolve: any) => {
    COVER_DL_Q.push({ url: url, done: resolve })
    coverPump()
  })
}

async function loadCoverImage(url: string): Promise<any> {
  if (!url) return null
  const hit = COVER_IMG[url]
  if (hit) return hit
  const running = COVER_IMG_PENDING[url]
  if (running) return running
  const task = (async () => {
    // 先查磁盘：存过的封面本地解码，不走网络（榜单那几十本固定书靠这个秒出）
    const diskImg = await coverDiskLoad(url)
    if (diskImg) {
      coverRemember(url, diskImg)
      rememberCoverKind(url, "ok")
      return diskImg
    }
    let img = await coverQueued(url)
    if (!img) {
      // 一次失败很可能是被限流：退一下再试一次，别让"这张封面永远没位图"
      await new Promise((ok: any) => setTimeout(ok, 260))
      img = await coverQueued(url)
    }
    return img
  })()
  COVER_IMG_PENDING[url] = task
  try {
    return await task
  } finally {
    delete COVER_IMG_PENDING[url]
  }
}

function Cover({
  title,
  width,
  height,
  url,
  author,
  bitmap,
  flat,
}: {
  title: string
  width: number
  height: number
  url?: string
  /** 只在补起点封面时用来区分同名书 */
  author?: string
  /** 已经下好的位图：给了就直接贴，不走 imageUrl 的"占位→下载"流程（切书不闪靠它） */
  bitmap?: any
  /** 主页切书用：不画书名首字，图没到时宁可只有底色，也不要露"文字封面" */
  flat?: boolean
  key?: any
}) {
  const chars = Array.from(title || "书")
  const initial = chars.length > 0 ? chars[0] : "书"
  const fontSize = Math.max(13, Math.round(width * (width < 70 ? 0.44 : 0.36)))
  const direct = (url || "").trim()
  // 起点同名书封面（作者已核对；没有就是空串）
  const alt = qdCoverOf(title, author)
  // 候选链：起点高清规格 → 起点 300 → 101 原图，逐个试，下到哪张用哪张
  const candidates: string[] = []
  const pushCand = (u: string) => {
    if (u && candidates.indexOf(u) < 0) candidates.push(u)
  }
  if (alt) pushCand(qdCoverSized(alt, width))
  if (alt && width >= 120) pushCand(qdCoverSized(alt, 96))
  pushCand(qdCoverSized(direct, width))
  const firstCached = (): any => {
    for (let i = 0; i < candidates.length; i++) {
      const hit = coverImageCached(candidates[i])
      if (hit) return hit
    }
    return null
  }
  const [link, setLink] = useState<string>(candidates[0] || "")
  // 内存位图绑定「候选链」身份：列表重排时行组件可能被复用给另一本书，
  // 旧位图只在候选链没变时才显示，绝不串图（此前书架重排后头两本封面会变成同一张）
  const candKey = candidates.join("|")
  const [bmState, setBmState] = useState<{ key: string; img: any }>({ key: candKey, img: bitmap || firstCached() })
  const bm = bmState.key === candKey ? bmState.img : null
  const setBm = (img: any) => setBmState({ key: candKey, img: img })
  // "ok" = 真封面，"bad" = 站点占位图，"" = 还没验过
  const [kind, setKind] = useState<string>(link ? coverKindOf(link) : "")
  const [broken, setBroken] = useState<boolean>(false)
  // 位图确实下不来、系统图又不确定能显示：这种书就该显示"文字封面"，不能留一片纯色
  const [imgFailed, setImgFailed] = useState<boolean>(false)

  useEffect(() => {
    // 位图已经下好：不用再验图、也不用再挑起点封面
    if (bitmap) return
    setBroken(false)
    setImgFailed(false)
    if (candidates.length === 0) {
      setLink("")
      setBm(null)
      setKind("")
      return
    }
    let alive = true
    // 沿候选链逐个下成位图：高清下不来退 300，再退 101 原图，全挂才露文字封面
    const tryAt = (at: number) => {
      if (!alive) return
      if (at >= candidates.length) {
        setKind("bad")
        setImgFailed(true)
        return
      }
      const u = candidates[at]
      if (coverKindOf(u) === "bad") {
        tryAt(at + 1)
        return
      }
      setLink(u)
      const cached = coverImageCached(u)
      if (cached) {
        setBm(cached)
        setKind("ok")
        return
      }
      loadCoverImage(u).then((img: any) => {
        if (!alive) return
        if (img) {
          setBm(img)
          setKind("ok")
          return
        }
        tryAt(at + 1)
      })
    }
    tryAt(0)
    return () => {
      alive = false
    }
  }, [direct, alt, width])

  const pic = bitmap || bm
  // 封面淡入：首帧就有图（缓存命中）直接显示不播动画；下载到达的才 0.25 秒淡入，
  // 榜单 / 书架一排封面不再此起彼伏地「啪」地冒出来
  const [coverFade, setCoverFade] = useState<number>(pic ? 1 : 0)
  useEffect(() => {
    if (!pic || coverFade === 1) return
    const timer = setTimeout(() => {
      withAnimation(Animation.easeOut(0.25), () => setCoverFade(1))
    }, 20)
    return () => clearTimeout(timer)
  }, [pic])
  // 图片先照常异步加载（opacity 0 藏着），验明是真封面再露出来：
  // 这样永远不会闪一下站点的灰色占位图，等结果的时间也已经被图片下载盖住了。
  const showPhoto = link.length > 0 && kind === "ok" && !broken
  return (
    <ZStack frame={{ width, height }} clipShape={rect(R.md)}>
      {pic ? null : <Rectangle fill={cssColor(toneOf(title))} frame={{ width, height }} />}
      {!pic && (!flat || !link || broken || kind === "bad" || imgFailed) ? (
        <Text font={fontSize} fontWeight="bold" foregroundStyle="#FFFFFF" lineLimit={1}>
          {initial}
        </Text>
      ) : null}
      {pic ? (
        <Image image={pic} resizable={true} scaleToFill={true} frame={{ width, height }} opacity={coverFade} />
      ) : link.length > 0 ? (
        <Image
          imageUrl={link}
          resizable={true}
          scaleToFill={true}
          frame={{ width, height }}
          opacity={showPhoto ? 1 : 0}
          onError={() => setBroken(true)}
        />
      ) : null}
    </ZStack>
  )
}

/** 内容出现时的克制淡入：透明度 + 轻微上浮，delay 只给列表前几行错开一点。
 *  只动 opacity / offset，不动布局，长列表滚动时也不会拖沓。 */
function FadeIn({ children, delay = 0, rise = 6 }: { children: any; delay?: number; rise?: number }) {
  const [on, setOn] = useState<boolean>(false)
  useEffect(() => {
    const timer = setTimeout(() => {
      withAnimation(Animation.easeOut(0.3), () => setOn(true))
    }, 20 + delay)
    return () => clearTimeout(timer)
  }, [])
  return (
    <VStack spacing={0} frame={{ maxWidth: "infinity" }} opacity={on ? 1 : 0} offset={{ x: 0, y: on ? 0 : rise }}>
      {children}
    </VStack>
  )
}

function Card({ children, padding = 14 }: { children: any; padding?: number }) {
  return (
    <VStack spacing={0} frame={{ maxWidth: "infinity" }} padding={padding} background={CARD_BG} clipShape={rect(R.lg)}>
      {children}
    </VStack>
  )
}

function SectionTitle({ text, detail }: { text: string; detail?: string }) {
  return (
    <HStack spacing={8} alignment="center" frame={{ maxWidth: "infinity" }}>
      <Text font="headline" fontWeight="semibold" foregroundStyle="label">
        {text}
      </Text>
      {detail ? (
        <Text font="caption2" foregroundStyle="tertiaryLabel">
          {detail}
        </Text>
      ) : null}
      <Spacer />
    </HStack>
  )
}

function GhostLabel({
  title,
  icon,
  filled = false,
  disabled = false,
}: {
  title: string
  icon: string
  filled?: boolean
  disabled?: boolean
}) {
  return (
    <HStack
      spacing={6}
      padding={pad(16, 11)}
      background={filled ? accentColor() : SOFT_FILL}
      clipShape={capsule()}
      contentShape={capsule()}
      opacity={disabled ? 0.45 : 1}
    >
      <Image
        systemName={icon}
        font="subheadline"
        fontWeight="semibold"
        foregroundStyle={filled ? onAccent() : "label"}
        animation={{ animation: Animation.spring({ duration: 0.35, bounce: 0.35 }), value: icon }}
      />
      <Text font="subheadline" fontWeight="semibold" foregroundStyle={filled ? onAccent() : "label"} lineLimit={1}>
        {title}
      </Text>
    </HStack>
  )
}

function GhostButton({
  title,
  icon,
  filled = false,
  disabled = false,
  onTap,
}: {
  title: string
  icon: string
  filled?: boolean
  disabled?: boolean
  onTap: () => void
}) {
  return (
    <Button buttonStyle="plain" disabled={disabled} action={tap(onTap)} accessibilityLabel={title}>
      <GhostLabel title={title} icon={icon} filled={filled} disabled={disabled} />
    </Button>
  )
}

function LoadingBlock({ text }: { text: string }) {
  return (
    <VStack spacing={10} padding={{ top: 40 }} frame={{ maxWidth: "infinity" }}>
      <ProgressView progressViewStyle="circular" />
      <Text font="footnote" foregroundStyle="secondaryLabel">
        {text}
      </Text>
    </VStack>
  )
}

function ErrorBlock({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <VStack spacing={12} padding={{ top: 36, horizontal: 24 }} frame={{ maxWidth: "infinity" }}>
      <Image systemName="exclamationmark.triangle" font="title2" foregroundStyle="secondaryLabel" />
      <Text font="subheadline" foregroundStyle="secondaryLabel" multilineTextAlignment="center">
        {message}
      </Text>
      <Chip text="重试" icon="arrow.clockwise" onTap={onRetry} />
    </VStack>
  )
}

function EmptyBlock({ icon, title, hint }: { icon: string; title: string; hint?: string }) {
  return (
    <VStack spacing={10} padding={{ top: 60, horizontal: 32 }} frame={{ maxWidth: "infinity" }}>
      <Image systemName={icon} font="largeTitle" foregroundStyle="tertiaryLabel" />
      <Text font="headline" foregroundStyle="secondaryLabel">
        {title}
      </Text>
      {hint ? (
        <Text font="footnote" foregroundStyle="tertiaryLabel" multilineTextAlignment="center">
          {hint}
        </Text>
      ) : null}
    </VStack>
  )
}
function samePath(a: string, b: string): boolean {
  return pathOf(a) === pathOf(b)
}

/* ==========================================================================
 * 九、打开阅读器（全屏，无导航栏，HUD 自绘）
 * ========================================================================== */

type ReaderArgs = {
  bookId: string
  bookTitle: string
  startUrl: string
  startTitle: string
  cover?: string
  /** 上次离开时的章内滚动位置（pt），只有续读才给 */
  startY?: number
}

async function openReader(args: ReaderArgs): Promise<void> {
  markFollowSeen(args.bookId)
  if (!args.startUrl) {
    await Dialog.alert({ title: "无法打开", message: "这一章没有可用的链接。" })
    return
  }
  // 进正文就把这本书的封面先烘成模糊位图：读完退出来时主页能瞬间换上，不用等抓图
  try {
    const url = bgCoverFor(args.bookId, args.bookTitle || "", cachedAuthor(args.bookId), args.cover || "")
    if (url) bakeBlurPhoto(url)
    // 这本书在收藏里：直接把全站背景换成它（不在收藏里就不动）
    enterBookCover(args.bookId, args.bookTitle || "", cachedAuthor(args.bookId), args.cover || "", 1000)
  } catch (e) {}
  await Navigation.present({
    element: <ReaderScreen {...args} />,
    modalPresentationStyle: "fullScreen",
  })
  // 阅读界面一关就把主页那本、那张模糊底图换成新的（不等用户切回主页才开始换）
  notifyLibraryChanged(args.bookId)
}

/* ==========================================================================
 * 十、榜单
 * ========================================================================== */

const RANK_TYPES: { key: string; name: string }[] = [
  { key: "weekvisit", name: "人气榜" },
  { key: "allvote", name: "推荐榜" },
  { key: "newhot", name: "新书榜" },
  { key: "qdyuepiao", name: "月票榜" },
  { key: "qdhotsales", name: "畅销榜" },
]

const CATS: { id: number; name: string }[] = [
  { id: 0, name: "全部分类" },
  { id: 1, name: "玄幻奇幻" },
  { id: 2, name: "武侠仙侠" },
  { id: 3, name: "现代都市" },
  { id: 4, name: "历史军事" },
  { id: 5, name: "科幻小说" },
  { id: 6, name: "游戏竞技" },
  { id: 7, name: "恐怖灵异" },
  { id: 8, name: "言情小说" },
  { id: 9, name: "动漫同人" },
  { id: 10, name: "其他类型" },
]

// 起点自己的分类：id 与名称按 m.qidian.com 榜单页里的 catid 链接实测对齐（和 101 站编号不是一回事）
const QD_CATS: { id: number; name: string }[] = [
  { id: 0, name: "全站" },
  { id: 21, name: "玄幻" },
  { id: 1, name: "奇幻" },
  { id: 2, name: "武侠" },
  { id: 22, name: "仙侠" },
  { id: 4, name: "都市" },
  { id: 15, name: "现实" },
  { id: 6, name: "军事" },
  { id: 5, name: "历史" },
  { id: 7, name: "游戏" },
  { id: 8, name: "体育" },
  { id: 9, name: "科幻" },
  { id: 10, name: "悬疑灵异" },
  { id: 20109, name: "诸天无限" },
  { id: 12, name: "轻小说" },
]

/** 当前榜单该用哪套分类 */
function catsOf(type: string): { id: number; name: string }[] {
  return isQidianRank(type) ? QD_CATS : CATS
}

/** 两套分类 id 会串（切换榜单时），不在当前榜单里的 id 一律落回「全部/全站」 */
function normCat(type: string, id: number): number {
  const list = catsOf(type)
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return id
  return 0
}

function nameOfCatIn(type: string, id: number): string {
  const list = catsOf(type)
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i].name
  return "分类 " + id
}

/** 当前榜单的中文名：导航栏那颗「榜单」菜单的标题 */
function nameOfRankType(type: string): string {
  for (let i = 0; i < RANK_TYPES.length; i++) {
    if (RANK_TYPES[i].key === type) return RANK_TYPES[i].name
  }
  return RANK_TYPES[0].name
}

/** 菜单项标题：选中的那条前面打勾，和系统菜单的写法一致 */
function menuTitle(label: string, selected: boolean): string {
  return selected ? "✓ " + label : label
}

type RankPref = { type: string; cat: number; status: number }

function readRankPref(): RankPref {
  const raw = Storage.get<RankPref>("rank.pref")
  const out: RankPref = { type: "weekvisit", cat: 0, status: 0 }
  if (raw && typeof raw === "object") {
    for (let i = 0; i < RANK_TYPES.length; i++) {
      if (raw.type === RANK_TYPES[i].key) out.type = RANK_TYPES[i].key
    }
    if (typeof raw.cat === "number" && raw.cat >= 0 && raw.cat <= 100000) out.cat = Math.round(raw.cat)
    if (raw.status === 1) out.status = 1
  }
  return out
}

// 榜尾排名号的「灰」：用动态色替掉 tertiaryLabel，保证和前面 accentColor() 是同一种类型，
// 换统一色时不用等列表刷新就能重绘
const RANK_DIM: DynamicShapeStyle = { light: "rgba(60,60,67,0.32)", dark: "rgba(235,235,245,0.34)" }

function RankRow({
  item,
  rank,
  onReachEnd,
}: {
  item: RankItem
  rank: number
  onReachEnd?: () => void
}) {
  // 行内自己订阅偏好：换统一色时 no.1/2/3 立刻换色，不用先切一次榜单
  usePrefs()
  return (
    <ZStack alignment="topTrailing">
      <HStack spacing={10} alignment="center" padding={10} background={CARD_BG} clipShape={rect(R.lg)} frame={{ maxWidth: "infinity" }}>
      <Cover key={"rank-cover:" + item.title + ":" + (item.cover || "")} title={item.title} author={item.author} width={62} height={86} url={item.cover} />
      <VStack
        alignment="leading"
        spacing={4}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        padding={{ trailing: rank > 0 ? 36 : 0 }}
        onAppear={onReachEnd}
      >
        <Text
          font="headline"
          fontWeight="semibold"
          foregroundStyle="label"
          lineLimit={1}
          multilineTextAlignment="leading"
          frame={{ maxWidth: "infinity", alignment: "leading" }}
        >
          {item.title}
        </Text>
        <HStack spacing={6} alignment="center" frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
            {item.author || "佚名"}
          </Text>
          {item.cat ? (
            <>
              <Text font="caption2" foregroundStyle="tertiaryLabel">
                ·
              </Text>
              <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
                {item.cat}
              </Text>
            </>
          ) : null}
          {item.status ? (
            <>
              <Text font="caption2" foregroundStyle="tertiaryLabel">
                ·
              </Text>
              <Text font="caption2" foregroundStyle={isDoneStatus(item.status) ? accentColor() : "secondaryLabel"} lineLimit={1}>
                {item.status}
              </Text>
            </>
          ) : null}
        </HStack>
        {item.intro ? (
          <Text
            font="footnote"
            foregroundStyle="secondaryLabel"
            lineLimit={2}
            lineSpacing={2}
            multilineTextAlignment="leading"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {flat(item.intro)}
          </Text>
        ) : null}
        {item.latest ? (
          <Text
            font="caption2"
            foregroundStyle="tertiaryLabel"
            lineLimit={1}
            multilineTextAlignment="leading"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {"更新至 " + flat(item.latest)}
          </Text>
        ) : item.note ? (
          <Text
            font="caption2"
            foregroundStyle="tertiaryLabel"
            lineLimit={1}
            multilineTextAlignment="leading"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {flat(item.note)}
          </Text>
        ) : null}
      </VStack>
      </HStack>
      {rank > 0 ? (
        <Text
          font="caption2"
          fontWeight="heavy"
          foregroundStyle={rank <= 3 ? accentColor() : RANK_DIM}
          monospacedDigit={true}
          padding={{ top: 8, trailing: 10 }}
        >
          {"No." + rank}
        </Text>
      ) : null}
    </ZStack>
  )
}

function RankingScreen() {
  // 订阅偏好：改统一色时，榜单里的选中态立刻跟着变（不用再点一次分类）
  usePrefs()
  const initial = readRankPref()
  const [type, setType] = useState<string>(initial.type)
  const [cat, setCat] = useState<number>(normCat(initial.type, initial.cat))
  const [status, setStatus] = useState<number>(initial.status)
  const [page, setPage] = useState<number>(1)
  const [maxPage, setMaxPage] = useState<number>(1)
  const [items, setItems] = useState<RankItem[]>([])
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>("")
  const [tick, setTick] = useState<number>(0)
  // 书籍详情统一走大 sheet（和书架点封面同一个 BookModal），不再推页
  const [detailItem, setDetailItem] = useState<RankItem | null>(null)

  const pick = (nextType: string, nextCat: number, nextStatus: number) => {
    // 两套分类编号会串：切到另一套榜单时，认不出来的分类回落到「全部 / 全站」
    const safeCat = normCat(nextType, nextCat)
    Storage.set("rank.pref", { type: nextType, cat: safeCat, status: nextStatus })
    setType(nextType)
    setCat(safeCat)
    setStatus(nextStatus)
    setPage(1)
    setItems([])
  }

  // 起点卡片：101 站没有起点那本书的 id，点进去就按书名在站内搜（走 Tab 栏那个搜索）
  const openSearchFor = (word: string) => {
    requestSearchTab(word)
  }

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError("")
    getRank(type, cat, status, 1)
      .then(data => {
        if (!alive) return
        setItems(data.items)
        setMaxPage(data.maxPage > 0 ? data.maxPage : 1)
        setPage(1)
        setLoading(false)
      })
      .catch(e => {
        if (!alive) return
        setError(msgOf(e))
        setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [type, cat, status, tick])

  // 过期榜单后台刷新完：还停在第一页就直接换上新数据（翻过页的不打扰，避免列表跳动）
  useEffect(() => {
    return CACHE_CH.on(key => {
      if (page !== 1 || key !== rankKeyOf(type, cat, status, 1)) return
      const fresh = storeGet(key) as RankData | undefined
      if (fresh && Array.isArray(fresh.items)) {
        setItems(fresh.items)
        setMaxPage(fresh.maxPage > 0 ? fresh.maxPage : 1)
      }
    })
  }, [type, cat, status, page])

  const busyRef = useRef<boolean>(false)
  const atTopRef = useRef<boolean>(true)
  const refreshingRef = useRef<boolean>(false)
  const refreshRank = async () => {
    if (refreshingRef.current) return
    refreshingRef.current = true
    try {
      const data = await fetchRankFresh(type, cat, status, 1)
      setItems(data.items)
      setMaxPage(data.maxPage > 0 ? data.maxPage : 1)
      setPage(1)
      setError("")
    } catch (e) {
      setError(msgOf(e))
    } finally {
      refreshingRef.current = false
    }
  }
  // 已在最顶部时再点榜单 Tab = 下拉刷新；不在顶部时系统自己滚回顶部，不重复刷新
  useEffect(
    () =>
      TAB_RESELECT_CH.on(tab => {
        if (tab === 1 && atTopRef.current) void refreshRank()
      }),
    [type, cat, status]
  )
  const loadMore = () => {
    if (loading || busyRef.current) return
    if (page >= maxPage) return
    busyRef.current = true
    const next = page + 1
    getRank(type, cat, status, next)
      .then(data => {
        setItems(previous => {
          const seen: Record<string, boolean> = {}
          for (let i = 0; i < previous.length; i++) seen[previous[i].id] = true
          const merged = previous.slice()
          for (let i = 0; i < data.items.length; i++) {
            if (!seen[data.items[i].id]) merged.push(data.items[i])
          }
          return merged
        })
        if (data.maxPage > 0) setMaxPage(data.maxPage)
        setPage(next)
        busyRef.current = false
      })
      .catch(e => {
        busyRef.current = false
        setError(msgOf(e))
      })
  }

  return (
    <ZStack
      alignment="top"
      // 标题就是当前这份榜单（选了月票榜，这里就是「月票榜」）
      navigationTitle={nameOfRankType(type)}
      navigationBarTitleDisplayMode="inline"
      toolbar={{
        // 仿原生菜单：左边「榜单」、右边「状态 / 分类」，都在导航栏里，页面本体只有列表
        topBarLeading: [
          <Menu key="rank" title="榜单" systemImage="chart.bar">
            {RANK_TYPES.map(entry => (
              <Button
                key={entry.key}
                title={menuTitle(entry.name, entry.key === type)}
                action={tap(() => pick(entry.key, cat, status))}
              />
            ))}
          </Menu>,
        ],
        topBarTrailing: [
          // 起点两榜没有连载状态，这颗就不出现
          ...(isQidianRank(type)
            ? []
            : [
                <Button
                  key="status"
                  title={status === 1 ? "全本" : "不限"}
                  action={tap(() => pick(type, cat, status === 1 ? 0 : 1))}
                  foregroundStyle={status === 1 ? accentColor() : "secondaryLabel"}
                />,
              ]),
          <Menu key="cat" title={nameOfCatIn(type, cat)} systemImage="square.grid.2x2">
            {catsOf(type).map(entry => (
              <Button
                key={String(entry.id)}
                title={menuTitle(entry.name, entry.id === cat)}
                action={tap(() => pick(type, entry.id, status))}
              />
            ))}
          </Menu>,
        ],
      }}
      sheet={{
        isPresented: detailItem !== null,
        onChanged: (v: boolean) => {
          if (!v) setDetailItem(null)
        },
        content: detailItem ? (
          <BookModal bookId={detailItem.id} seed={detailItem} onClose={() => setDetailItem(null)} />
        ) : (
          <Rectangle fill="clear" />
        ),
      }}
    >
      <PageBackground />
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <ScrollView refreshable={refreshRank}>
          <LazyVStack spacing={10} padding={{ top: 8, horizontal: 16, bottom: 36 }}>
            {/* 顶部哨兵：可见 = 已在最顶部（点 Tab 刷新靠它判断） */}
            <Rectangle
              fill="clear"
              frame={{ maxWidth: "infinity", height: 1 }}
              onAppear={() => {
                atTopRef.current = true
              }}
              onDisappear={() => {
                atTopRef.current = false
              }}
            />
            {loading ? <LoadingBlock text="正在读取榜单…" /> : null}
            {!loading && error ? <ErrorBlock message={error} onRetry={() => setTick(tick + 1)} /> : null}
            {!loading && !error && items.length === 0 ? (
              <EmptyBlock icon="chart.bar" title="这个榜单暂时没有内容" hint="换个分类或连载状态试试" />
            ) : null}

            {items.map((item, index) =>
              isQidianRank(type) ? (
                // 起点书：站内没有它的 id，点一下弹搜索页、书名直接开搜
                <Button
                  key={item.id + ":" + index}
                  buttonStyle="plain"
                  action={tap(() => openSearchFor(item.title))}
                >
                  <RankRow
                    item={item}
                    rank={index + 1}
                    onReachEnd={index >= items.length - 3 ? loadMore : undefined}
                  />
                </Button>
              ) : (
                <Button
                  key={item.id + ":" + index}
                  buttonStyle="plain"
                  action={tap(() => setDetailItem(item))}
                >
                  <RankRow
                    item={item}
                    rank={index + 1}
                    onReachEnd={index >= items.length - 3 ? loadMore : undefined}
                  />
                </Button>
              )
            )}

            {!loading && !error && items.length > 0 ? (
              <VStack spacing={6} padding={{ top: 6 }} frame={{ maxWidth: "infinity" }}>
                {page < maxPage ? (
                  <>
                    <ProgressView progressViewStyle="circular" controlSize="small" />
                    <Text font="caption2" foregroundStyle="tertiaryLabel">
                      {"正在加载更多…"}
                    </Text>
                  </>
                ) : (
                  <Text font="caption2" foregroundStyle="tertiaryLabel">
                    {isQidianRank(type)
                      ? "到底了 · 共 " + items.length + " 本 · 点一本按书名搜站内"
                      : "已经到底了 · 共 " + items.length + " 本"}
                  </Text>
                )}
              </VStack>
            ) : null}
          </LazyVStack>
        </ScrollView>
      </VStack>
    </ZStack>
  )
}

/* ==========================================================================
 * 十一、书籍页
 * ========================================================================== */

function readProgress(bookId: string): Recent | null {
  const raw = Storage.get<Recent>("progress")
  if (raw && raw.bookId === bookId && raw.chapterUrl) return raw
  return null
}

function BookScreen({
  bookId,
  seed,
  root,
  modal,
  onClose,
  minimalBar,
}: {
  bookId: string
  seed?: RankItem
  root?: boolean
  modal?: boolean
  /** 只留收藏（从阅读器正文呼出的那一份用），默认三连按钮 */
  minimalBar?: boolean
  /** 浮层（sheet）形态时由外面给关闭动作，比 useDismiss 稳：sheet 是外面挂的 */
  onClose?: () => void
}) {
  const dismissSelf = Navigation.useDismiss()
  const closeSelf = onClose ? onClose : dismissSelf
  // 从榜单 / 搜索 / 书架点进来时补一次轻震动（列表行是 NavigationLink，没有 action 可包）
  // 注意：只点开详情不记「最近」——收藏排序只认真正读过的书（进度由 remember 写）
  useEffect(() => {
    tapHaptic()
    markFollowSeen(bookId)
  }, [])
  const [book, setBook] = useState<BookData | null>(null)
  useEffect(() => {
    // 进书就换全站模糊背景（只有已收藏的书才换）
    if (book) enterBookCover(bookId, book.title || "", book.author || "", book.cover || "", 1000)
  }, [book])
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>("")
  const [tick, setTick] = useState<number>(0)
  const [expanded, setExpanded] = useState<boolean>(false)
  const [busy, setBusy] = useState<boolean>(false)
  const [refresh, setRefresh] = useState<number>(0)
  const [fav, setFav] = useState<boolean>(isFav(bookId))
  const [probedAuthor, setProbedAuthor] = useState<string>("")

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError("")
    getBook(bookId)
      .then(data => {
        if (!alive) return
        setBook(data)
        setLoading(false)
      })
      .catch(e => {
        if (!alive) return
        setError(msgOf(e))
        setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [bookId, tick])

  // 过期详情后台刷新完：最新章节等信息直接换上，不用退出重进
  useEffect(() => {
    return CACHE_CH.on(key => {
      if (key !== "book:" + bookId) return
      const fresh = storeGet(key) as BookData | undefined
      if (fresh && fresh.id) setBook(fresh)
    })
  }, [bookId])

  const resume = readProgress(bookId)
  const title = book ? book.title : seed ? seed.title : "书籍 " + bookId
  // 详情页十有八九把作者写成「佚名」，所以真名优先：详情页真名 → 列表带进来的 → 本地缓存 → 补探
  const bookAuthor = book && !isBadAuthor(book.author) ? book.author : ""
  const seedAuthor = seed && !isBadAuthor(seed.author) ? seed.author : ""
  const author = bookAuthor || seedAuthor || cachedAuthor(bookId) || probedAuthor
  const intro = book ? book.intro : seed ? seed.intro : ""
  const cover =
    (book && book.cover ? book.cover : "") || (seed && seed.cover ? seed.cover : "") || coverOf(bookId)

  // 拿到真名就记下来（收藏里那条「佚名」也会被顺手修好）；一个来源都没有才去补探
  useEffect(() => {
    if (author) {
      cacheAuthor(bookId, author)
      return
    }
    if (!book) return
    let alive = true
    const first = book.chapters.length > 0 ? book.chapters[0].url : ""
    probeAuthor(bookId, first)
      .then(name => {
        if (alive && name) setProbedAuthor(name)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [book, author])

  const read = async (url: string, chapterTitle: string) => {
    // 续读：要打开的这一章正好是上次读到的那一章，就回到上次离开的段落，而不是章首
    const rec = readProgress(bookId)
    const same = !!rec && samePath(rec.chapterUrl, url)
    try {
      await openReader({
        bookId: bookId,
        bookTitle: title,
        startUrl: url,
        startTitle: chapterTitle,
        cover: cover,
        startY: same ? Math.max(0, Math.round(Number(rec!.y) || 0)) : 0,
      })
      // 关闭阅读器后刷新「上次读到」，这样继续阅读才是刚刚那一章
      setRefresh(refresh + 1)
    } catch (e) {
      await Dialog.alert({ title: "打开失败", message: msgOf(e) })
    }
  }

  const startReading = async () => {
    if (resume) {
      await read(resume.chapterUrl, resume.chapterTitle)
      return
    }
    setBusy(true)
    try {
      const list = await getToc(bookId)
      if (list.length === 0) throw new Error("目录还是空的，稍后再试")
      await read(list[0].url, list[0].title)
    } catch (e) {
      await Dialog.alert({ title: "打开失败", message: msgOf(e) })
    } finally {
      setBusy(false)
    }
  }

  // 右滑返回（浮层里没有导航栏，用系统那种「从左边往右划」的手势）
  const swipeBackToShelf = DragGesture().onEnded(gesture => {
    if (gesture.translation.width > 90 && Math.abs(gesture.translation.height) < 90) closeSelf()
  })

  const infoLine = book
    ? [book.size, book.status, book.update ? "更新 " + book.update : ""].filter(part => !!part).join(" · ")
    : ""

  return (
    <ZStack
      alignment="top"
      navigationTitle={root ? "" : title}
      navigationBarTitleDisplayMode="inline"
      navigationBarBackButtonHidden={!!root || !!modal}
      {...(root || modal ? { toolbarVisibility: "hidden" } : {})}
      {...(root || modal ? { simultaneousGesture: swipeBackToShelf } : {})}
    >
      <PageBackground />
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        {/* 浮层（从正文点书名进来的那份）：不画返回钮，改成「抓手上拉条 + 下拉关闭」。
            拖拽必须挂在这条不滚动的标题带上 —— 挂在 ZStack 上会被下面那条 ScrollView 吃掉
            （和章节目录抽屉同一个坑）。 */}
        {modal ? (
          <HStack
            spacing={0}
            frame={{ maxWidth: "infinity", height: 26 }}
            padding={{ top: 8 }}
            contentShape="rect"
            onDragGesture={swipeDownClose(closeSelf)}
          >
            <VStack
              frame={{ width: 36, height: 5 }}
              background={cssColor("rgba(60,60,67,0.32)")}
              clipShape={capsule()}
            />
          </HStack>
        ) : null}
        <ScrollView>
          <VStack spacing={14} padding={{ top: 8, horizontal: 16, bottom: 44 }}>
          <HStack spacing={14} alignment="top">
            <Cover title={title} author={author} width={96} height={132} url={cover} />
            <VStack alignment="leading" spacing={7} frame={{ maxWidth: "infinity" }}>
              <Text font="title2" fontWeight="bold" foregroundStyle="label" lineLimit={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                {title}
              </Text>
              <Text font="footnote" foregroundStyle="secondaryLabel" lineLimit={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                {author || "佚名"}
              </Text>
              {infoLine ? (
                <Text font="caption2" foregroundStyle="tertiaryLabel" lineLimit={2}>
                  {infoLine}
                </Text>
              ) : null}
              {book && book.tags.length > 0 ? (
                <HStack spacing={5} alignment="center">
                  {book.tags.slice(0, 3).map(tag => (
                    <HStack key={tag} padding={pad(7, 3)} background={SOFT_FILL} clipShape={rect(R.sm)}>
                      <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
                        {tag}
                      </Text>
                    </HStack>
                  ))}
                </HStack>
              ) : null}
            </VStack>
          </HStack>

          {/* 从阅读器正文呼出来的详情页只留一个操作：收藏，居中（在正文里点书名是来看详情的，
              继续阅读 / 目录 都在手边，多余）。榜单、书架那两处进来的详情页仍是三连按钮。 */}
          {minimalBar ? (
            <HStack frame={{ maxWidth: "infinity" }} alignment="center">
              <GhostButton
                title={fav ? "已收藏" : "收藏"}
                icon={fav ? "heart.fill" : "heart"}
                onTap={() => {
                  toggleFav(bookId, title, author, cover)
                  withAnimation(Animation.spring({ duration: 0.35, bounce: 0.35 }), () => setFav(!fav))
                }}
              />
            </HStack>
          ) : (
            <HStack spacing={10} alignment="center">
              <GhostButton
                title={busy ? "正在打开…" : resume ? "继续阅读" : "开始阅读"}
                icon="book.fill"
                filled={true}
                disabled={busy}
                onTap={startReading}
              />
              <NavigationLink
                destination={<TocScreen bookId={bookId} bookTitle={title} currentUrl={resume ? resume.chapterUrl : ""} />}
                buttonStyle="plain"
              >
                <GhostLabel title="目录" icon="list.bullet" />
              </NavigationLink>
              <Button
                buttonStyle="plain"
                accessibilityLabel={fav ? "取消收藏" : "收藏"}
                action={tap(() => {
                  toggleFav(bookId, title, author, cover)
                  withAnimation(Animation.spring({ duration: 0.35, bounce: 0.35 }), () => setFav(!fav))
                })}
              >
                <GhostLabel title={fav ? "已收藏" : "收藏"} icon={fav ? "heart.fill" : "heart"} />
              </Button>
            </HStack>
          )}

          {resume ? (
            <HStack spacing={6} padding={pad(12, 9)} background={accentSoft()} clipShape={rect(R.md)}>
              <Image systemName="bookmark.fill" font="caption2" foregroundStyle={accentColor()} />
              <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1} frame={{ maxWidth: "infinity" }}>
                {"上次读到 " + (resume.chapterTitle || "未知章节")}
              </Text>
            </HStack>
          ) : null}

          {loading ? <LoadingBlock text="正在读取书籍信息…" /> : null}
          {!loading && error ? <ErrorBlock message={error} onRetry={() => setTick(tick + 1)} /> : null}

          {intro ? (
            <FadeIn>
            <Card>
              <VStack alignment="leading" spacing={8}>
                <SectionTitle text="简介" />
                <Text font="subheadline" foregroundStyle="secondaryLabel" lineSpacing={4} lineLimit={expanded ? undefined : 5}>
                  {flat(intro)}
                </Text>
                <Chip
                  text={expanded ? "收起" : "展开全部"}
                  onTap={() => withAnimation(Animation.easeOut(0.3), () => setExpanded(!expanded))}
                />
              </VStack>
            </Card>
            </FadeIn>
          ) : null}

          {book && book.chapters.length > 0 ? (
            <FadeIn delay={60}>
            <Card>
              <VStack alignment="leading" spacing={0}>
                <SectionTitle text="最近更新" detail={book.status} />
                {book.chapters.map((chapter, index) => (
                  <Button
                    key={chapter.url + ":" + index}
                    buttonStyle="plain"
                    action={tap(() => read(abs(chapter.url), chapter.title))}
                  >
                    <HStack spacing={8} alignment="center" padding={{ vertical: 9 }} frame={{ maxWidth: "infinity" }}>
                      <Text font="footnote" foregroundStyle="label" lineLimit={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                        {chapter.title}
                      </Text>
                      <Text font="caption2" foregroundStyle="tertiaryLabel">
                        {chapter.date}
                      </Text>
                    </HStack>
                  </Button>
                ))}
              </VStack>
            </Card>
            </FadeIn>
          ) : null}
          </VStack>
        </ScrollView>
      </VStack>
    </ZStack>
  )
}

/* ==========================================================================
 * 十二、目录页（全量目录，支持定位当前与跳章）
 * ========================================================================== */

function TocScreen({ bookId, bookTitle, currentUrl }: { bookId: string; bookTitle: string; currentUrl: string }) {
  // 目录也是列表行点进来的，挂载时补一次轻震动
  useEffect(() => {
    tapHaptic()
  }, [])
  const [list, setList] = useState<TocItem[]>([])
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>("")
  const [tick, setTick] = useState<number>(0)
  const proxy = useRef<ScrollViewProxy | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError("")
    getToc(bookId)
      .then(data => {
        if (!alive) return
        setList(data)
        setLoading(false)
      })
      .catch(e => {
        if (!alive) return
        setError(msgOf(e))
        setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [bookId, tick])

  // 过期目录后台刷新完：新章节直接出现在列表里
  useEffect(() => {
    return CACHE_CH.on(key => {
      if (key !== "toc:" + bookId) return
      const fresh = storeGet(key) as TocItem[] | undefined
      if (fresh && Array.isArray(fresh) && fresh.length > 0) setList(fresh)
    })
  }, [bookId])

  const currentIndex = useMemo(() => {
    for (let i = 0; i < list.length; i++) if (samePath(list[i].url, currentUrl)) return i
    return -1
  }, [list, currentUrl])

  const jump = async () => {
    const raw = await Dialog.prompt({
      title: "跳转章节（1 - " + list.length + "）",
      placeholder: currentIndex >= 0 ? String(currentIndex + 1) : "1",
    })
    if (raw === null || raw === undefined) return
    const index = Number(String(raw).trim())
    if (!isFinite(index) || index < 1 || index > list.length) {
      await Dialog.alert({ title: "序号不对", message: "请输入 1 到 " + list.length + " 之间的数字。" })
      return
    }
    if (proxy.current) proxy.current.scrollTo(list[index - 1].url, "center")
  }

  const read = async (chapter: TocItem) => {
    try {
      await openReader({ bookId: bookId, bookTitle: bookTitle, startUrl: chapter.url, startTitle: chapter.title })
    } catch (e) {
      await Dialog.alert({ title: "打开失败", message: msgOf(e) })
    }
  }

  return (
    <ZStack alignment="top" navigationTitle={bookTitle} navigationBarTitleDisplayMode="inline">
      <PageBackground />
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        {!loading && !error && list.length > 0 ? (
          <HStack
            spacing={10}
            padding={{ horizontal: 16, top: 8, bottom: 10 }}
            alignment="center"
            frame={{ maxWidth: "infinity", alignment: "center" }}
          >
            <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit={true}>
              {"共 " + list.length + " 章"}
            </Text>
            <Chip text="跳章" icon="arrow.right.to.line" onTap={jump} />
            {currentIndex >= 0 ? (
              <Chip
                text="定位当前"
                icon="scope"
                onTap={() => {
                  if (proxy.current && currentIndex >= 0) proxy.current.scrollTo(list[currentIndex].url, "center")
                }}
              />
            ) : null}
          </HStack>
        ) : null}

        {loading ? <LoadingBlock text="正在展开全部目录…" /> : null}
        {!loading && error ? <ErrorBlock message={error} onRetry={() => setTick(tick + 1)} /> : null}

        {!loading && !error ? (
          <ScrollView>
            <ScrollViewReader>
              {(reader: ScrollViewProxy) => {
                proxy.current = reader
                return (
                  <LazyVStack spacing={2} padding={{ horizontal: 12, bottom: 40 }}>
                    {list.map((chapter, index) => {
                      const active = index === currentIndex
                      return (
                        <VStack key={chapter.url} tag={chapter.url} spacing={0} frame={{ maxWidth: "infinity" }}>
                          <Button buttonStyle="plain" action={tap(() => read(chapter))}>
                            <HStack
                              spacing={8}
                              padding={pad(12, 10)}
                              background={active ? accentSoft() : "clear"}
                              clipShape={rect(R.md)}
                              frame={{ maxWidth: "infinity" }}
                            >
                              <Text
                                font="caption2"
                                foregroundStyle={active ? accentColor() : "tertiaryLabel"}
                                monospacedDigit={true}
                                frame={{ width: 34, alignment: "trailing" }}
                              >
                                {String(index + 1)}
                              </Text>
                              <Text
                                font="footnote"
                                fontWeight={active ? "semibold" : "regular"}
                                foregroundStyle={active ? accentColor() : "label"}
                                lineLimit={1}
                                frame={{ maxWidth: "infinity", alignment: "leading" }}
                              >
                                {punctOf(chapter.title)}
                              </Text>
                              {active ? <Image systemName="bookmark.fill" font="caption2" foregroundStyle={accentColor()} /> : null}
                            </HStack>
                          </Button>
                        </VStack>
                      )
                    })}
                  </LazyVStack>
                )
              }}
            </ScrollViewReader>
          </ScrollView>
        ) : null}
      </VStack>
    </ZStack>
  )
}

/* ==========================================================================
 * 十三、阅读器（全屏沉浸式）
 * ========================================================================== */

type Insets = { top: number; bottom: number; leading: number; trailing: number }

function ReaderScreen(props: ReaderArgs) {
  const [hudVisible, setHudVisible] = useState<boolean>(false)
  return (
    <GeometryReader
      tabBarVisibility="hidden"
      navigationBarVisibility="hidden"
      statusBarHidden={!hudVisible}
    >
      {safe => (
        <GeometryReader ignoresSafeArea={true}>
          {canvas => (
            <ReaderBody
              {...props}
              viewport={canvas.size}
              insets={safe.safeAreaInsets}
              hudVisible={hudVisible}
              setHudVisible={setHudVisible}
            />
          )}
        </GeometryReader>
      )}
    </GeometryReader>
  )
}

function paperFill(theme: ReaderTheme): Color {
  return theme.key === "night" ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.055)"
}

function PaperButton({
  title,
  icon,
  theme,
  filled = false,
  disabled = false,
  onTap,
}: {
  title: string
  icon: string
  theme: ReaderTheme
  filled?: boolean
  disabled?: boolean
  onTap: () => void
}) {
  const ink: any = filled ? onAccent() : theme.text
  return (
    <Button buttonStyle="plain" disabled={disabled} action={tap(onTap)} accessibilityLabel={title}>
      <HStack
        spacing={6}
        padding={pad(18, 11)}
        background={filled ? accentColor() : paperFill(theme)}
        clipShape={capsule()}
        contentShape={capsule()}
        opacity={disabled ? 0.4 : 1}
      >
        <Image systemName={icon} font="subheadline" fontWeight="semibold" foregroundStyle={ink} />
        <Text font="subheadline" fontWeight="semibold" foregroundStyle={ink} lineLimit={1}>
          {title}
        </Text>
      </HStack>
    </Button>
  )
}

/**
 * 整屏正文 WebView：自己滚动，不再嵌进原生 ScrollView，也不回填高度。
 * 每次换章 / 改排版都换一个全新 controller（新实例首帧渲染最可靠）。
 * 点按、章末按钮、上下拉通过 evaluateJavaScript 轮询页面内的 __readerBridge 状态。
 */
function WebReaderSurface({
  html,
  css,
  width,
  height,
  bg,
  startAtEnd,
  startY,
  onTap,
  onCommand,
  onPull,
  onScroll,
  onProgress,
  onFail,
  onDead,
  onReady,
  restoreRef,
  restoreY,
}: {
  html: string
  css: string
  width: number
  height: number
  bg: string
  startAtEnd: boolean
  startY: number
  onTap: () => void
  onCommand: (cmd: string) => void
  onPull: (dir: string, distance: number) => void
  onScroll: (y: number) => void
  /** 本章阅读进度 0..1；-1 表示这一段短到没有可滚动的余地，条子该藏起来 */
  onProgress: (p: number) => void
  onFail: () => void
  /** 页面连续几秒一点回报都没有（内容进程被系统回收、白页）时通知外面重建 */
  onDead?: () => void
  /** 新页面已经报出正文文字（可以揭掉「恢复中」那层盖子） */
  onReady?: () => void
  /** 外面拿它把页面滚回某个位置：全屏浮层收起后 WKWebView 会把 contentOffset 复位，用它按回去 */
  restoreRef?: any
  /** 同一个 chapter.url 内 WebView 被重建时，加载完要回到的 y（0 = 从章首起） */
  restoreY?: number
}) {
  const cb = useRef<any>({})
  cb.current = { onTap, onCommand, onPull, onScroll, onProgress, onFail, onDead, onReady }
  // 这次挂载要不要「重建后回到原位置」：同一个 chapter.url 内换了 CSS 之外的东西时由外面给
  const keepYAtMount = useRef<number>(Math.max(0, Math.round(Number(restoreY) || 0)))
  // 样式外挂：css 变了只替换页面里的 <style>，绝不重建 WebView（重建就会跳回章首）
  const cssRef = useRef<string>(css)
  cssRef.current = css
  const loadedRef = useRef<boolean>(false)
  const holdScrollRef = useRef<boolean>(false)
  const controller = useMemo<any>(() => {
    if (!HAS_WEBVIEW) return null
    try {
      return new WebViewController({
        settings: {
          // WebView 自己的底色跟纸面一致：万一有 1～2 像素没铺满，也不会露出白边
          isOpaque: true,
          backgroundColor: bg || "#FFFFFF",
          showsVerticalScrollIndicator: false,
          showsHorizontalScrollIndicator: false,
          allowsLinkPreview: false,
          // 章末上拉 / 章首下拉换章时，让正文跟着手指做橡皮筋位移（原来关掉了，拖动时画面是死的）
          bounces: true,
        },
      })
    } catch (e) {
      try {
        return new WebViewController()
      } catch (e2) {
        return null
      }
    }
  }, [])

  useEffect(() => {
    if (!controller) {
      cb.current.onFail()
      return
    }
    let alive = true
    let timer: any = null
    let busy = false
    let tapsSeen = 0
    let seqSeen = 0
    // 首屏 HTML 里内联的就是这份 CSS；挂载后再改 css 会走 restyle 通道
    const cssAtLoad = css
    // -1 表示还没读到过初始位置：首次读数不算「滚动」，否则一进章就会误收起工具栏
    let lastY = -1
    // 9 是个不可能的进度值：第一次轮询一定回调一次，条子才能立刻对上位置
    let lastP = 9
    const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

    // 把「读 / 写页面滚动位置」的能力交出去：全屏浮层收起后视图重新入窗，
    // WKWebView 可能把 contentOffset 复位成 0，那既不是重建也不是改排版，页面自己不会纠。
    if (restoreRef) {
      restoreRef.current = {
        set: (y: number) => {
          try {
            controller.evaluateJavaScript("window.scrollTo(0, " + Math.round(y) + "); return true")
          } catch (e) {}
        },
        get: async (): Promise<number> => {
          try {
            const cur = await controller.evaluateJavaScript(
              "return window.__readerBridge && typeof window.__readerBridge.y === 'number' ? window.__readerBridge.y : (window.scrollY || 0)"
            )
            return Number(cur) || 0
          } catch (e) {
            return -1
          }
        },
        // 探活：注入的桥还在、并且正文不是空的，才算这一页还活着。
        // 系统的 Web 内容进程被回收后，这里会变成一张白页：桥没了、innerText 是空串，
        // 而且点击是页面里的 JS 报上来的 —— 所以白页上怎么点都呼不出工具栏。
        alive: async (): Promise<boolean> => {
          try {
            const raw = await controller.evaluateJavaScript(
              "return (window.__readerBridge ? '1' : '0') + ':' + (document.body && document.body.innerText ? document.body.innerText.length : 0)"
            )
            const text = typeof raw === "string" ? raw : ""
            const cut = text.indexOf(":")
            if (cut < 0) return false
            return text.slice(0, cut) === "1" && Number(text.slice(cut + 1)) > 0
          } catch (e) {
            return false
          }
        },
      }
    }

    // 800ms 兜一层：内容进程被回收时 evaluateJavaScript 可能挂在这里不再返回，
    // 挂住的话 busy 永远是 true，下面的轮询就彻底停了，也就再也没人发现这页已经死了。
    const read = async (): Promise<any | null> => {
      let timeout: any = null
      try {
        const raw = await Promise.race<any>([
          controller.evaluateJavaScript(
            "return window.__readerBridge ? JSON.stringify(window.__readerBridge) : ''"
          ),
          new Promise<any>(resolve => {
            timeout = setTimeout(() => resolve(""), 800)
          }),
        ])
        if (timeout) clearTimeout(timeout)
        if (typeof raw !== "string" || !raw) return null
        return JSON.parse(raw)
      } catch (e) {
        if (timeout) clearTimeout(timeout)
        return null
      }
    }

    // 内容进程被回收后，read() 会一直是 null、界面停在白页上却毫无提示。
    // 100ms 一轮，连续 30 轮（约 3 秒）都没有任何回报就上报，让外面把这一章重建。
    let missCount = 0
    let missReported = false
    const poll = async () => {
      if (!alive || busy) return
      busy = true
      try {
        const out = await read()
        if (!alive) return
        if (!out) {
          missCount++
          if (missCount >= 30 && !missReported) {
            missReported = true
            if (cb.current.onDead) cb.current.onDead()
          }
          return
        }
        missCount = 0
        const taps = Number(out.taps) || 0
        if (taps > tapsSeen) {
          tapsSeen = taps
          cb.current.onTap()
        }
        const pull = Math.max(0, Number(out.pull) || 0)
        cb.current.onPull(pull > 0 ? String(out.pullDir || "") : "", pull)
        // 滚动位置变了就通知原生：工具栏开着时，滚正文顺手把它收起
        const y = Math.round(Number(out.y) || 0)
        if (lastY < 0) {
          lastY = y
        } else if (Math.abs(y - lastY) >= 3) {
          lastY = y
          // 刚刚改过排版（页面自己修正过滚动位置），这一跳不算用户滚动
          if (holdScrollRef.current) holdScrollRef.current = false
          else cb.current.onScroll(y)
        }
        // 本章进度：原生那条细线用它算填充比例，页面里不再画条子
        const max = Math.max(0, Math.round(Number(out.max) || 0))
        const np = max > 16 ? Math.min(1, Math.max(0, y / max)) : -1
        if (np < 0 || lastP < 0 || Math.abs(np - lastP) >= 0.0015) {
          lastP = np
          cb.current.onProgress(np)
        }
        const seq = Number(out.seq) || 0
        if (seq > seqSeen) {
          seqSeen = seq
          const cmd = String(out.cmd || "")
          if (cmd) cb.current.onCommand(cmd)
        }
      } finally {
        busy = false
      }
    }

    const run = async () => {
      // controller 是这次挂载专属的新实例，loadHTML 打在它身上，不会串到旧实例，
      // 不用再固定等一截才开始——重建时那 80ms 是纯等待。
      let ok = false
      try {
        ok = (await controller.loadHTML(html)) as any
      } catch (e) {
        ok = false
      }
      if (!alive) return
      if (!ok) {
        cb.current.onFail()
        return
      }
      // 先打开点按 / 换章通道，再等正文。页面里的 __readerBridge 是 DOM 解析时就建好的，
      // 不依赖首帧有没有画出来 —— 之前把它挂在「正文文字 > 0」之后，页面一白屏就再也没有
      // 任何回调通道，连「点一下收起工具栏」都做不到，只能退出脚本。
      timer = setInterval(poll, 100)
      // 等 DOM 真正可用（有正文文字），只为决定「本章从章首还是章末起读」。
      // loadHTML 返回后立刻查、30ms 一轮：以前先固定睡 80ms 才查第一次，
      // 正文明明已经画好了，「恢复中」的盖子还多捂一截。总等待仍约 2 秒封顶。
      let textLength = 0
      for (let i = 0; i < 67; i++) {
        const out = await read()
        if (!alive) return
        if (out && typeof out.text === "number") textLength = out.text
        if (textLength > 0) break
        await wait(30)
        if (!alive) return
      }
      if (!alive) return
      if (textLength <= 0) {
        cb.current.onFail()
        return
      }
      // 正文已经在页面里了：让外面把「恢复中」那层盖子揭掉
      if (cb.current.onReady) cb.current.onReady()
      const targetY = keepYAtMount.current > 0 ? keepYAtMount.current : Math.round(Number(startY) || 0)
      if (startAtEnd) {
        try {
          await controller.evaluateJavaScript(
            "window.scrollTo(0, document.documentElement.scrollHeight); return true"
          )
        } catch (e) {}
      } else if (targetY > 0) {
        // 续读 / 同章重建：回到原来的位置。版面是异步排完的，补几次再对齐。
        const toY = "window.scrollTo(0, " + Math.round(targetY) + "); return true"
        try {
          await controller.evaluateJavaScript(toY)
          await wait(120)
          await controller.evaluateJavaScript(toY)
          await wait(220)
          await controller.evaluateJavaScript(toY)
        } catch (e) {}
      }
      // 挂载期间 css 可能已经被改过（首屏 HTML 里那份是旧的），这里补一次对齐
      if (alive && cssRef.current !== cssAtLoad) {
        try {
          holdScrollRef.current = true
          await controller.evaluateJavaScript(restyleJS(cssRef.current))
          await wait(400)
        } catch (e) {}
        holdScrollRef.current = false
      }
      loadedRef.current = true
    }
    run()
    return () => {
      alive = false
      loadedRef.current = false
      if (restoreRef) restoreRef.current = null
      if (timer) clearInterval(timer)
      try {
        controller.dispose()
      } catch (e) {}
    }
  }, [])

  // 改字号 / 字体 / 行距 / 段距 / 边距 / 缩进 / 主题：只换页面里的那段 CSS，不重建 WebView
  useEffect(() => {
    if (!controller || !loadedRef.current) return
    let alive = true
    ;(async () => {
      try {
        holdScrollRef.current = true
        await controller.evaluateJavaScript(restyleJS(css))
      } catch (e) {}
      await new Promise<void>(resolve => setTimeout(resolve, 400))
      if (alive) holdScrollRef.current = false
    })()
    return () => {
      alive = false
      holdScrollRef.current = false
    }
  }, [css])

  return (
    <ZStack alignment="top" frame={{ width, height }}>
      {controller ? <WebView controller={controller} frame={{ width, height }} /> : null}
    </ZStack>
  )
}

/** 进度总线：页面轮询把 0..1 的进度推给订阅者，不经过 ReaderBody 的 state */
type ProgressBus = Channel<[number]>

/**
 * 底部本章进度条（原生绘制，压在 WebView 之上）。
 * 进度自己用 state 收，父组件不会因为滚动而重渲染 —— 这是保证滑屏顺滑的关键。
 */
function ReaderProgressBar({ bus, width, color }: { bus: ProgressBus; width: number; color: string }) {
  const [p, setP] = useState<number>(-1)
  useEffect(() => {
    const fn = (next: number) => {
      setP(previous => {
        if (next < 0) return -1
        if (previous < 0) return next
        // 阈值要压到亚像素级：0.3% 屏宽在快滑时就是好几个像素的空档，看着一格一格跳
        return Math.abs(previous - next) >= 0.0008 ? next : previous
      })
    }
    return bus.on(fn)
  }, [bus])

  if (p < 0) return null
  // 页面 100ms 才报一次数，直接照着上报值画就是「一小段一小段动」。
  // 填充宽度用线性补间去追（时长略大于一次轮询间隔），快滑时看到的就是连续推进；
  // 宽度留小数、不取整，否则慢速滚动时又是一格一格。
  const fill = Math.max(1, width * Math.min(1, Math.max(0, p)))
  return (
    <VStack
      spacing={0}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "bottom" }}
      padding={{ bottom: 23 }}
      allowsHitTesting={false}
      zIndex={60}
    >
      <ZStack alignment="leading" frame={{ width, height: 5 }} clipShape={capsule()}>
        <Rectangle fill={cssColor(color)} frame={{ width, height: 5 }} opacity={0.12} />
        <Rectangle
          fill={cssColor(color)}
          frame={{ width: fill, height: 5 }}
          opacity={0.55}
          animation={{ animation: Animation.linear(0.16), value: p }}
        />
      </ZStack>
    </VStack>
  )
}

/**
 * 续读位置：调用方传进来的 startY 可能已经过时 —— 阅读器被整棵重建时，
 * 它还是「当初从书架 / 目录点进来」的那个值（多半是 0）。
 * 所以再和已存阅读记录里「同一本书同一章」的位置比一次，取较大的那个。
 */
// fallback 允许缺省：ReaderArgs.startY 是可选的（只有续读才给），直接往 number 形参里塞会报
// 「Type 'undefined' is not assignable to type 'number'」，这里自己兜底成 0。
function resumeYOf(bookId: string, chapterUrl: string, fallback?: number): number {
  const base = Math.max(0, Math.round(Number(fallback) || 0))
  try {
    const rec: any = Storage.get<Recent>("progress")
    if (rec && rec.bookId === bookId && samePath(String(rec.chapterUrl || ""), chapterUrl)) {
      const saved = Math.max(0, Math.round(Number(rec.y) || 0))
      if (saved > base) return saved
    }
  } catch (e) {}
  return base
}

function ReaderBody({
  bookId,
  bookTitle,
  startUrl,
  startTitle,
  startY: startYArg,
  cover,
  viewport,
  insets,
  hudVisible,
  setHudVisible,
}: ReaderArgs & {
  viewport: { width: number; height: number }
  insets: Insets
  hudVisible: boolean
  setHudVisible: (visible: boolean) => void
}) {
  const dismiss = Navigation.useDismiss()
  const prefs = usePrefs()
  const theme = themeFor(prefs.themeKey)

  const [url, setUrl] = useState<string>(startUrl)
  const [chapter, setChapter] = useState<ChapterData | null>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string>("")
  const [tick, setTick] = useState<number>(0)
  const [toc, setToc] = useState<TocItem[]>([])
  // 续读：只有「刚进来那一章」才恢复到上次的滚动位置，之后换章一律从章首起读。
  // 位置要和已存的阅读记录对一次：从这个界面推全屏浮层（书籍详情）再返回时，
  // 阅读器可能被整棵重建，这时 props 里的 startY 还是「当初进来时」的值（多半是 0），
  // 直接用就会跳回本章开头 —— 取两者较大值，重建后也能回到刚才读的那一段。
  const yInitRef = useRef<number>(-1)
  if (yInitRef.current < 0) yInitRef.current = resumeYOf(bookId, startUrl, startYArg)
  const [startY, setStartY] = useState<number>(yInitRef.current)
  // 「这一章要从末尾进入」——记的是**章 URL**，不是一个裸布尔。
  // 裸布尔会漏到下一次换章：2 章末 → 3 章（顶部）→ 又回 2 章末 → 再进 3 章时标记还是 true，
  // 于是 3 章直接开在末尾。带 URL 之后，标记只对「它指定的那一章」生效。
  const [landEnd, setLandEnd] = useState<string>("")
  const readerRef = useRef<ScrollViewProxy | null>(null)
  const [pullY, setPullY] = useState<number>(0)
  const [pullDown, setPullDown] = useState<number>(0)
  // 全屏 WebView 是主正文；只有它明确加载失败时才退回原生 Text（至少保住阅读）。
  const [webFailed, setWebFailed] = useState<boolean>(false)
  // 本章进度不放在 ReaderBody 的 state 里：滚动时页面每 100ms 报一次进度，
  // 一旦落成这里的 state，整棵正文 / 工具栏 / HUD 都跟着重渲染，滑屏就会一顿一顿。
  // 改成推给进度条自己的小组件（见 ReaderProgressBar），重画的只有那两个矩形。
  const barBus = useRef<ProgressBus>(channel<[number]>()).current

  // 阅读时长：进正文开始计时，每 20 秒落一次盘，退出时把零头补上。
  // 只计「活跃阅读」：App 在前台、没开抽屉、且最近 3 分钟内有过滚动 / 点按 / 换章。
  // 亮屏挂机超过 3 分钟就暂停，下一次滑动自动恢复——统计不再被挂机带偏。
  const READ_IDLE_MS = 180000
  const lastActivityRef = useRef<number>(Date.now())
  const sheetPausedRef = useRef<boolean>(false)
  // 当前章已计入的活跃秒数：顺序读完进下一章时记成一个章速样本
  const chapterTrackRef = useRef<{ url: string; index: number; sec: number }>({ url: "", index: -2, sec: 0 })
  const touchActivity = () => {
    lastActivityRef.current = Date.now()
  }
  useEffect(() => {
    if (!bookId) return
    let last = Date.now()
    let counting = sceneActive()
    const flush = () => {
      const now = Date.now()
      const prev = last
      const delta = Math.floor((now - prev) / 1000)
      last = now
      if (!counting || sheetPausedRef.current || delta <= 0) return
      // 一次跳了半分钟以上：中间肯定被挂起过，这段不可信，丢掉
      if (delta > READ_TICK_MAX_DELTA) return
      // 闲置截止点之后的秒数不计：挂机再久也只多算最后 3 分钟
      const activeUntil = lastActivityRef.current + READ_IDLE_MS
      const countable = Math.max(0, Math.min(delta, Math.floor((Math.min(now, activeUntil) - prev) / 1000)))
      if (countable <= 0) return
      addReadSeconds(bookId, countable)
      chapterTrackRef.current.sec += countable
    }
    const timer = setInterval(flush, READ_TICK_MS)
    const unwatch = watchScenePhase((active) => {
      if (active === counting) return
      if (!active) flush() // 进后台前把这一小段结掉
      counting = active
      last = Date.now()
      if (active) touchActivity() // 回前台重新给 3 分钟活跃窗口
    })
    return () => {
      flush()
      unwatch()
      clearInterval(timer)
    }
  }, [bookId])
  const hudVisibleRef = useRef<boolean>(hudVisible)
  hudVisibleRef.current = hudVisible
  // 手势回调里读 state 会读到旧值，阈值判定统一走 ref
  const pullYRef = useRef<number>(0)
  const pullDownRef = useRef<number>(0)
  const atEndRef = useRef<boolean>(false)
  const atStartRef = useRef<boolean>(false)
  // 章内滚动位置（pt）。收藏 / 最近阅读打开时靠它回到上次离开的那一段。
  // 初值就是续读位置：重建后没滚动就退出，也不能把记录写成 0（那等于把位置抹了）。
  const yRef = useRef<number>(startY)
  // 浮层推拉期间屏蔽「滚动回报」：收起时 WKWebView 会把 contentOffset 复位成 0，
  // 那一笔不是用户滚动，记下来就把位置清掉了。
  const muteYRef = useRef<boolean>(false)
  // WebReaderSurface 挂上来的「滚回某个位置」的函数，浮层收起后用它把位置按回去
  const restoreRef = useRef<any>(null)
  // WebView 的重建代数：回前台发现这一页已经白了，就 +1 让 WebReaderSurface 整个重挂一次
  const [webGen, setWebGen] = useState<number>(0)
  // 重建期间盖一层纸面色（下面这层 WebView 的内容进程死了就是纯白）
  const [webRestoring, setWebRestoring] = useState<boolean>(false)
  const webRestoringRef = useRef<boolean>(false)
  const restoreCoverTimerRef = useRef<any>(null)
  // 进后台的时刻：用来判断「离开多久」，久了就不给系统留恢复时间，直接探
  const awayAtRef = useRef<number>(0)
  // 重建节流：撞车时（探活失败 + 轮询判死 + 用户点击）只重建一次
  const lastRebuildAtRef = useRef<number>(0)
  // 第几次进章：只有第一次（续读进来的那一章）保留 startY，之后换章一律从章首
  const navCountRef = useRef<number>(0)
  const saveTimerRef = useRef<any>(null)
  const chapterRef = useRef<ChapterData | null>(null)
  chapterRef.current = chapter
  const urlRef = useRef<string>(url)
  urlRef.current = url
  const savePosRef = useRef<() => void>(() => {})
  savePosRef.current = () => {
    const data = chapterRef.current
    if (!data) return
    remember({
      bookId: bookId,
      bookTitle: bookTitle,
      chapterUrl: data.url || urlRef.current,
      chapterTitle: data.title || startTitle,
      ts: Date.now(),
      cover: cover || "",
      y: Math.max(0, Math.round(yRef.current)),
    })
  }
  // 滚动时不要每次都写 Storage：攒 700ms 写一次
  const bumpSave = () => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null
      try {
        savePosRef.current()
      } catch (e) {}
    }, 700)
  }
  // 退出阅读器时立刻落盘一次，别等那 700ms
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      try {
        savePosRef.current()
      } catch (e) {}
    }
  }, [])

  // Scripting 3.2.2 的原生 styledText.paragraphStyle 会忽略 justified / 行距 / 首行缩进，
  // 因此正文回到 WebView：整屏、自滚动，不再走旧的「ScrollView 内嵌并回填高度」路线。

  useEffect(() => {
    let alive = true
    getToc(bookId)
      .then(list => {
        if (alive) setToc(list)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [bookId])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError("")
    setWebFailed(false)
    setChapter(null)
    getChapter(url)
      .then(data => {
        if (!alive) return
        setChapter(data)
        setLoading(false)
        remember({
          bookId: bookId,
          bookTitle: bookTitle,
          chapterUrl: data.url || url,
          chapterTitle: data.title || startTitle,
          ts: Date.now(),
          cover: cover || "",
          // 用 yRef 而不是硬写 0：同一章被重建时 yRef 里还是刚才的位置，
          // 写 0 会把阅读记录冲掉（下次从书架进来就回章首了）
          y: Math.max(0, Math.round(yRef.current)),
        })
        if (data.nextUrl) getChapter(data.nextUrl).catch(() => {})
      })
      .catch(e => {
        if (!alive) return
        setError(msgOf(e))
        setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [url, tick])

  const index = useMemo(() => {
    for (let i = 0; i < toc.length; i++) if (samePath(toc[i].url, url)) return i
    return -1
  }, [toc, url])

  // 章速样本：顺序进入下一章 = 上一章读完了，把它累计的活跃秒数记下来。
  // 跳章 / 回上一章不记（没读完），样本时长本身也有上下限过滤。
  useEffect(() => {
    const track = chapterTrackRef.current
    if (track.url && !samePath(track.url, url)) {
      if (track.index >= 0 && index === track.index + 1) addPaceSample(bookId, track.sec)
      track.url = url
      track.index = index
      track.sec = 0
    } else {
      track.url = url
      if (index >= 0) track.index = index
    }
  }, [url, index])

  // 换章后回到本章开头：ScrollView 不再按章重建（WebView 必须常驻，重建会白屏），
  // 所以这里手动把滚动位置拉回章首；「上一章落到末行」由下面的 landEnd 逻辑接管。
  // 续读进来的那一章例外：保留 startY，由 WebView 按它滚到上次离开的地方。
  useEffect(() => {
    atEndRef.current = false
    atStartRef.current = true
    setPullY(0)
    pullDownRef.current = 0
    pullYRef.current = 0
    setPullDown(0)
    if (navCountRef.current > 0) {
      yRef.current = 0
      setStartY(0)
    }
    navCountRef.current += 1
    const toTop = () => {
      try {
        if (readerRef.current) readerRef.current.scrollTo("top", "top")
      } catch (e) {}
    }
    toTop()
    const timer = setTimeout(toTop, 120)
    return () => clearTimeout(timer)
  }, [url])

  /* ---- 换章过渡：纸面盖上（90ms）→ 换实例 → 新章首帧就绪后纸面揭开（220ms） ----
   * 关键一条：动画只作用在「遮罩层」上，**绝不给 WebView 本身设 opacity / offset**。
   * WKWebView 的 alpha 掉到 0 之后，系统会把它的渲染缓冲释放，回到 1 时可能就是一整片白、
   * 再也不重绘 —— 3.96 换完章直接白屏就是这么来的。遮罩是普通视图，随便动都没事。
   * 遮罩的底色直接用主题底色，纸黄 / 夜间 / 自定义取色都不用另外配色。 */
  const [veilOn, setVeilOn] = useState<boolean>(false)
  const transSwapRef = useRef<any>(null)
  const transFallbackRef = useRef<any>(null)

  const finishChapterTransition = () => {
    if (transFallbackRef.current) {
      clearTimeout(transFallbackRef.current)
      transFallbackRef.current = null
    }
    withAnimation(Animation.easeOut(0.22), () => setVeilOn(false))
  }

  const beginChapterTransition = (run: () => void) => {
    // 此时旧章还在屏上：纸面从 0 盖到 1，把旧章蒙住
    withAnimation(Animation.easeIn(0.09), () => setVeilOn(true))
    // 兜底 1.2 秒：新章迟迟不就绪（联网取章 / 取章失败）也得把纸面撤掉，露出「正在载入…」
    if (transFallbackRef.current) clearTimeout(transFallbackRef.current)
    transFallbackRef.current = setTimeout(() => {
      transFallbackRef.current = null
      setVeilOn(false)
    }, 1200)
    // 纸面盖满了再换 url：旧实例卸载、新实例 mount + loadHTML，全在不透明纸面底下完成
    if (transSwapRef.current) clearTimeout(transSwapRef.current)
    transSwapRef.current = setTimeout(() => {
      transSwapRef.current = null
      run()
    }, 95)
  }

  useEffect(() => {
    return () => {
      if (transSwapRef.current) clearTimeout(transSwapRef.current)
      if (transFallbackRef.current) clearTimeout(transFallbackRef.current)
    }
  }, [])

  const jumpTo = (nextUrl: string, landAtEnd?: boolean) => {
    touchActivity()
    if (!nextUrl) return
    if (samePath(nextUrl, url)) return
    // 「落到章末」只属于这一次换章，在这里统一写死：换章一律重写，不留上一次的残值
    setLandEnd(landAtEnd ? nextUrl : "")
    // 换章一律走这一条：先盖纸面，再真的换 url，新章就绪后揭纸面
    beginChapterTransition(() => setUrl(nextUrl))
  }
  // 目录里点「当前正在读的那一章」：从头再读。WebView 走 restoreRef 直接改滚动，
  // ScrollView 兜底路径走 scrollTo；同时把阅读位置写成 0，退出后下次也从章首起。
  const backToChapterTop = () => {
    yRef.current = 0
    pullDownRef.current = 0
    setPullDown(0)
    try {
      if (readerRef.current) readerRef.current.scrollTo("top", "top")
    } catch (e) {}
    const fn = restoreRef.current
    if (fn && typeof fn.set === "function") {
      fn.set(0)
      setTimeout(() => {
        try {
          fn.set(0)
        } catch (e) {}
      }, 160)
    }
    try {
      savePosRef.current()
    } catch (e) {}
  }

  const prevUrl = chapter && chapter.prevUrl ? chapter.prevUrl : index > 0 ? toc[index - 1].url : ""
  const nextUrl = chapter && chapter.nextUrl ? chapter.nextUrl : index >= 0 && index < toc.length - 1 ? toc[index + 1].url : ""

  const goPrev = (landAtEnd?: boolean) => {
    if (!prevUrl) return
    tapHaptic()
    jumpTo(prevUrl, !!landAtEnd)
  }
  const goNext = () => {
    if (!nextUrl) return
    tapHaptic()
    jumpTo(nextUrl)
  }

  // 目录抽屉的内容要能在内部主动收起（标题栏下拉），所以这里做成「传入 close 再返回节点」
  const chapterSheet = (close: () => void) => (
    <ChapterSheet
      chapters={toc}
      bookId={bookId}
      currentUrl={url}
      onPick={picked => {
        if (samePath(picked, url)) {
          sheetSkipRestoreRef.current = true
          backToChapterTop()
        } else {
          jumpTo(picked)
        }
        setHudVisible(false)
        close()
      }}
      onClose={close}
    />
  )

  const settingsSheet = (
    <ReadingSettingsSheet prefs={prefs} onChange={patch => setPrefs(patch)} />
  )

  const body = chapter ? chapter.body || "" : ""
  // ScrollView 的 key 直接用「请求的那一章 URL」：一次换章只重建一次。
  // 之前用 chapter.url（站点返回的最终地址）当 key，遇到两者不一致的章节会重建两次，
  // 第二次重建把刚灌好的 WebView 重新挂载成空白 —— 就是「下一章白屏、再下一章正常」。
  const chapterKey = url

  // 从章首返回到上一章时，落到上一章最后一行。
  // 正文高度是异步量出来的，所以按章再补滚几次，确保落点是真正的章末
  useEffect(() => {
    if (!landEnd || !chapter) return
    // 标记不是给现在这一章的（中途又换了章）：直接作废，别把这一章拽到末尾。
    // 但换章过渡的 95ms 窗口里 url 还没换过来，此刻 landEnd 必然对不上「当前章」——
    // 这时候清掉，就等于把「下拉回上一章、落在上一章末尾」这件事故意取消了，所以放过它。
    if (!samePath(landEnd, chapterKey)) {
      if (transSwapRef.current) return
      setLandEnd("")
      return
    }
    const toEnd = () => {
      try {
        if (readerRef.current) readerRef.current.scrollTo("end", "bottom")
      } catch (e) {}
    }
    const t1 = setTimeout(toEnd, 240)
    const t2 = setTimeout(toEnd, 700)
    const t3 = setTimeout(() => setLandEnd(""), 900)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
      clearTimeout(t3)
    }
  }, [landEnd, chapterKey, chapter])

  // 屏蔽词指纹：词表一变就要重排（缓存章节也得按新规则重新过滤）
  const blockKey = (prefs.blockWords || []).join("\u0001")
  // 按空行/换行切段：既能一段一段长按复制，也让排版更接近纸书
  const paragraphs = useMemo(() => {
    const raw = (chapter ? chapter.body || "" : "").split(/\n+/)
    const out: string[] = []
    // 清理由这一层统一做（缓存里是原文）：按当前词表判广告行，删词 / 加词都立刻生效
    const block = prefs.blockWords || []
    for (let i = 0; i < raw.length; i++) {
      const line = raw[i].trim()
      if (!line) continue
      const text = punctOf(line)
      if (block.length > 0 && hitBlockWord(text, block)) continue
      const kept = stripAdInline(text, block)
      if (!kept) continue
      out.push(kept)
    }
    return out
  }, [chapter, blockKey])

  // 整屏 WebView 不用回填高度；这里只取兜底后的视口尺寸。正文宽度由 CSS padding 控制。
  const viewW = viewport && typeof viewport.width === "number" ? viewport.width : 390
  const viewH = viewport && typeof viewport.height === "number" ? viewport.height : 844
  // 正文广告在 tidy() 里已经滤掉了，这里只是给头部显示用
  const webInfo = chapter && chapter.info ? readerInfoText(chapter.info) : ""
  const charCount = useMemo(() => {
    let n = 0
    for (let i = 0; i < paragraphs.length; i++) n += paragraphs[i].length
    return n
  }, [paragraphs])
  const useWebReader = HAS_WEBVIEW && !webFailed && !!chapter && !loading && paragraphs.length > 0

  // 盖在正文上的「恢复中」：判定这一页已死就立刻盖上，等新页面报出正文文字再揭掉。
  // 盖的是纸面色 + 一个原生转圈，不是白屏 —— 这才是以前「回前台盯着一片白等好几秒」的解法。
  const clearWebRestoring = () => {
    if (restoreCoverTimerRef.current) {
      clearTimeout(restoreCoverTimerRef.current)
      restoreCoverTimerRef.current = null
    }
    if (!webRestoringRef.current) return
    webRestoringRef.current = false
    setWebRestoring(false)
  }
  const requestWebRebuild = () => {
    const now = Date.now()
    if (now - lastRebuildAtRef.current < 1500) return
    lastRebuildAtRef.current = now
    webRestoringRef.current = true
    setWebRestoring(true)
    // 兜底：万一新页面既没报正文也没报失败，8 秒后也把盖子揭掉，别把阅读卡在转圈上
    if (restoreCoverTimerRef.current) clearTimeout(restoreCoverTimerRef.current)
    restoreCoverTimerRef.current = setTimeout(() => {
      restoreCoverTimerRef.current = null
      webRestoringRef.current = false
      setWebRestoring(false)
    }, 8000)
    setWebGen((g: number) => g + 1)
  }

  // 后台待久了再回来，系统的 Web 内容进程常已经被回收：正文页是一整片白，点击也没反应
  // （点屏幕是靠页面里的 JS 回报的），只能整页重建。回前台先探一下：
  // 桥没了 / 正文是空的 / 探活没答复，就当作死了，把这一章原地重建一次。
  // 两个时间参数按「离开多久」分档：
  //  - 秒进秒出（< 20 秒）：给系统 0.2 秒恢复时间，探活最多等 0.7 秒 ——
  //    这时页面多半还活着，急着重建反而白闪一下；
  //  - 久待回来（>= 20 秒）：内容进程基本都被收了，探活立刻发、只等 0.25 秒，
  //    判定越早、重建越早，白屏就越短。代价：页面还活着但恢复慢时可能误判重建、闪一下，
  //    重建会回到原位置，所以只是闪，不丢进度。
  useEffect(() => {
    if (!useWebReader) return
    let timer: any = null
    const unwatch = watchScenePhase((active: boolean) => {
      if (!active) {
        awayAtRef.current = Date.now()
        if (timer) clearTimeout(timer)
        timer = null
        return
      }
      const away = awayAtRef.current > 0 ? Date.now() - awayAtRef.current : 0
      awayAtRef.current = 0
      if (timer) clearTimeout(timer)
      timer = null
      const longAway = away > 20000
      timer = setTimeout(async () => {
        const api = restoreRef ? restoreRef.current : null
        if (!api || typeof api.alive !== "function") return
        let ok = false
        try {
          ok = await Promise.race<any>([
            api.alive(),
            new Promise<any>(resolve => setTimeout(() => resolve(false), longAway ? 250 : 700)),
          ])
        } catch (e) {
          ok = false
        }
        if (!ok) requestWebRebuild()
      }, longAway ? 0 : 200)
    })
    return () => {
      unwatch()
      if (timer) clearTimeout(timer)
    }
  }, [useWebReader])
  // 底部进度条的宽度：和原来那条 CSS 一致 —— 屏宽的 34%，下限 96、上限 168
  const barW = Math.min(168, Math.max(96, Math.round((viewW || 390) * 0.34)))
  // webKey = 「必须重建 WebView」的量：换章、换标题、上一/下一章有无变化。
  // 排版（字号 / 字体 / 行距 / 段距 / 边距 / 缩进 / 主题）不进 key —— 它们只换页面里的那段 CSS，
  // 一旦进了 key，改一次字号就重建一次 WebView、重新 loadHTML，滚动位置归零，正文跳回本章开头。
  // landEnd 也不放进 key：它只决定新页面初始滚到章首还是章末，不能让 WebView 重建两次。
  // 视口尺寸 / 安全区同样不进 key：呼出工具栏会切状态栏，这两个量跟着变，
  // 一旦进了 key，每点一次屏幕就重建一次 WebView —— 重建即白屏，这就是「一点就被点没」的真因。
  // 注意：目录条数 / 当前章序号 / 章节标题 都不进 key —— 目录是异步拉的，
  // 一旦进了 key，第一次呼出目录（toc 从 0 条变成 N 条、index 从 -1 变成 N）就会把 WebView 重建一次，
  // 正文直接弹回本章开头。这就是「打开目录再点那一章，跳回章首」的真凶。
  const webKey = [
    chapter ? chapter.url : "",
    webInfo,
    paragraphs.length,
    blockKey,
    prevUrl ? "has-prev" : "",
    nextUrl ? "has-next" : "",
    // 探活失败后的重建代数：只影响重挂，不影响换章判断
    "g" + String(webGen),
  ].join("|")

  // 同一个 chapter.url 内、key 里的次要项变了（页头信息 / 段落数 / 屏蔽词）导致重建时，
  // 记下当前位置，让新 WebView 加载完按回去；换章才回章首。
  const lastWebKeyRef = useRef<string>("")
  const lastWebChapterRef = useRef<string>("")
  const rebuildYRef = useRef<number>(0)
  // 新 WebView 第一帧要落的位置：同章重建（被系统回收 / 屏蔽词变了）落回刚才读到的地方，
  // 换章 / 首次进章用续读位置。写进 HTML 的 cfg，页面解析时就滚过去，
  // 不再等盖子揭开后由原生补滚（那一下跳动看着像还在加载）。
  // 注意同章重建时哪怕当前位置是 0 也要用 0，不能退回续读位置——用户可能已经滚回章首了。
  const webStartYRef = useRef<number>(0)
  if (lastWebKeyRef.current !== webKey) {
    const sameChapter = lastWebChapterRef.current !== "" && lastWebChapterRef.current === (chapter ? chapter.url : "")
    rebuildYRef.current = sameChapter ? Math.max(0, Math.round(yRef.current)) : 0
    webStartYRef.current = sameChapter ? rebuildYRef.current : Math.max(0, Math.round(startY || 0))
    lastWebKeyRef.current = webKey
    lastWebChapterRef.current = chapter ? chapter.url : ""
  }
  // 页面内只留「安全区 + 一点呼吸」：
  // 原来这里是 insets.bottom + 84（给常显工具栏预留的空间），工具栏收起后
  // 那 84pt 就成了一整条永远在的空白，正好约等于一条工具栏。
  const pageTop = Math.max(insets.top, 58) + 14
  const pageBottom = Math.max(insets.bottom, 16) + 12
  const webOpts: WebOpts = {
    top: pageTop,
    bottom: pageBottom,
    startAtEnd: !!landEnd,
    startY: webStartYRef.current,
    hasPrev: !!prevUrl,
    hasNext: !!nextUrl,
    bookTitle: bookTitle,
    chapterTitle: chapter ? punctOf(chapter.title) : "",
    info: webInfo,
    chars: charCount,
  }
  // 整章 HTML 模板的缓存键：刻意不含重建代数（webGen）和排版——
  // 被系统回收后重建同一章时模板直接复用，只填 CSS / 初始位置 / 落章末三个占位符，
  // 不再把整章正文重新转义拼一遍。排版走 webCSS 占位符，改字号照旧只换 <style>。
  const htmlKey = [
    chapter ? chapter.url : "",
    webInfo,
    paragraphs.length,
    charCount,
    blockKey,
    prevUrl ? "has-prev" : "",
    nextUrl ? "has-next" : "",
    bookTitle,
    chapter ? chapter.title : "",
    prefs.barShow === false ? "bar-off" : "bar-on",
  ].join("|")
  const webTemplate = useMemo(() => {
    if (!chapter || paragraphs.length === 0) return ""
    return buildWebReaderHTML(paragraphs, prefs, theme, webOpts)
  }, [htmlKey])
  // 排版 CSS：与 webHTML 分开算。变化时只推给页面替换 <style>，不重建 WebView。
  const webCSS = useMemo(
    () =>
      buildWebReaderCSS(prefs, theme, {
        top: pageTop,
        bottom: pageBottom,
        hasPrev: !!prevUrl,
        hasNext: !!nextUrl,
      }),
    [
      prefs.fontSize,
      prefs.fontKey,
      prefs.customPs,
      prefs.lineHeight,
      prefs.paraSpacing,
      prefs.margin,
      prefs.indent ? "indent" : "flush",
      theme.key,
      String(theme.bg),
      String(theme.text),
      String(theme.dim),
      pageTop,
      pageBottom,
      !!prevUrl,
      !!nextUrl,
    ]
  )
  // 模板填空：当前排版 CSS + 第一帧落点。landEnd 只在换章那一次为真，
  // 它变化时这里重填字符串，但 WebView 本身由 webKey 决定重不重建，不受影响。
  const webHTML = useMemo(() => {
    if (!webTemplate) return ""
    return webTemplate
      .replace("__RD_CSS__", () => webCSS)
      .replace('"startAtEnd":__RD_START_AT_END__', '"startAtEnd":' + (!!landEnd))
      .replace('"startY":__RD_START_Y__', '"startY":' + Math.max(0, Math.round(webStartYRef.current || 0)))
  }, [webTemplate, webCSS, !!landEnd, webKey])

  // 不要用全局 withAnimation 包 HUD 的显隐：它会同时切状态栏，
  // 动画过程中整个页面几何量反复抖动。HUD 上下条本身带 animation={slide}，过渡照样有。
  const setHud = (visible: boolean) => {
    setHudVisible(visible)
  }

  const webToggleHud = () => {
    touchActivity()
    tapHaptic()
    const next = !hudVisibleRef.current
    hudVisibleRef.current = next
    setHud(next)
  }

  // 不动手指点按也能收：正文一滚就收（滚动本身交给 WebView，原生只负责收工具栏）
  const webHideHud = () => {
    touchActivity()
    if (!hudVisibleRef.current) return
    hudVisibleRef.current = false
    setHud(false)
  }

  const webSetPull = (dir: string, distance: number) => {
    touchActivity()
    if (distance > 8) webHideHud()
    const nextBottom = dir === "next" ? distance : 0
    const nextTop = dir === "prev" ? distance : 0
    if (pullYRef.current !== nextBottom) {
      pullYRef.current = nextBottom
      setPullY(nextBottom)
    }
    if (pullDownRef.current !== nextTop) {
      pullDownRef.current = nextTop
      setPullDown(nextTop)
    }
  }

  const webCommand = (cmd: string) => {
    webSetPull("", 0)
    if (cmd === "next") goNext()
    else if (cmd === "prev") goPrev(false)
    else if (cmd === "prevEnd") goPrev(true)
  }

  // 书籍详情：和章节目录一样挂成二级 sheet（中/大两档、能往下拉收起），不再是全屏 present。
  // 全屏 present 会把下层视图移出窗口，WKWebView 的 contentOffset 被复位成 0 —— 那才是「返回回章首」的根因。
  const bookKeepYRef = useRef<number>(0)
  const [showBook, setShowBook] = useState<boolean>(false)

  const openBookDetail = () => {
    sheetPausedRef.current = true
    bookKeepYRef.current = Math.max(0, Math.round(yRef.current))
    // 收起时可能出现一笔「复位成 0」的滚动回报，那段期间不记账
    muteYRef.current = true
    try {
      savePosRef.current()
    } catch (e) {}
    setShowBook(true)
  }

  // sheet 收起后核对一次位置：sheet 不会把下层视图移出窗口，偏移通常没动，
  // 所以只在「真的漂了」的时候按回去 —— 没漂就什么都不做，不会出现跳一下。
  // 浮层收起后把位置按回去：只处理「真的漂了」的情况，没漂就什么都不做
  const restoreTo = async (keepY: number) => {
    const fn = restoreRef.current
    try {
      if (fn && typeof fn.get === "function") {
        const cur = Number(await fn.get())
        if (isFinite(cur) && Math.abs(cur - keepY) > 60) {
          yRef.current = keepY
          if (typeof fn.set === "function") {
            fn.set(keepY)
            setTimeout(() => {
              try {
                fn.set(keepY)
              } catch (e) {}
            }, 220)
          }
        }
      }
    } catch (e) {}
    setTimeout(() => {
      muteYRef.current = false
    }, 400)
  }

  const afterBookSheet = async () => {
    sheetPausedRef.current = false
    touchActivity()
    await restoreTo(bookKeepYRef.current)
  }

  // 目录 / 阅读设置 这两个浮层：打开前记位置并暂停记账，收起后核对一次。
  // 换章（在目录里点了别的章）不算「漂」，那种情况本来就该从新章开头起读。
  const sheetKeepYRef = useRef<number>(0)
  const sheetKeepUrlRef = useRef<string>("")
  // 目录里点了「当前正在读的那一章」= 主动回章首，收起浮层后不要再按回原位置
  const sheetSkipRestoreRef = useRef<boolean>(false)
  const beforeSheetOpen = () => {
    sheetPausedRef.current = true
    sheetKeepYRef.current = Math.max(0, Math.round(yRef.current))
    sheetKeepUrlRef.current = url
    sheetSkipRestoreRef.current = false
    muteYRef.current = true
    try {
      savePosRef.current()
    } catch (e) {}
  }
  const afterSheetClosed = async () => {
    sheetPausedRef.current = false
    touchActivity()
    if (sheetSkipRestoreRef.current) {
      sheetSkipRestoreRef.current = false
      setTimeout(() => {
        muteYRef.current = false
      }, 400)
      return
    }
    if (!samePath(sheetKeepUrlRef.current, url)) {
      setTimeout(() => {
        muteYRef.current = false
      }, 400)
      return
    }
    await restoreTo(sheetKeepYRef.current)
  }

  const bookSheet = (
    <BookModal
      bookId={bookId}
      minimalBar={true}
      onClose={() => setShowBook(false)}
      seed={{
        id: bookId,
        title: bookTitle,
        author: "",
        status: "",
        intro: "",
        latest: "",
        latestUrl: "",
        cover: cover || "",
      }}
    />
  )

  // 正文还没出来时，右滑退出阅读器
  const swipeBackOut = DragGesture().onEnded(gesture => {
    if (gesture.translation.width > 90 && Math.abs(gesture.translation.height) < 90) dismiss()
  })

  return (
    <ZStack
      alignment="top"
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      ignoresSafeArea={true}
      {...(!chapter ? { simultaneousGesture: swipeBackOut } : {})}
      sheet={{
        isPresented: showBook,
        onChanged: (v: boolean) => {
          setShowBook(v)
          if (!v) afterBookSheet()
        },
        content: bookSheet,
      }}
    >
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }} background={theme.bg} />

      {useWebReader ? (
        <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        {/* 让 WebView 的尺寸直接在它真正所在的那块地方量出来（吃满安全区），少一层推算就少一种底部空出一条的可能 */}
        <GeometryReader ignoresSafeArea={true}>
          {box => (
            <WebReaderSurface
              key={webKey}
              html={webHTML}
              css={webCSS}
              width={box && box.size && box.size.width > 1 ? box.size.width : viewW}
              height={box && box.size && box.size.height > 1 ? box.size.height : viewH}
              bg={String(theme.bg)}
              startAtEnd={!!landEnd}
              startY={webStartYRef.current}
              onTap={webToggleHud}
              onCommand={webCommand}
              onPull={webSetPull}
              onProgress={(p: number) => barBus.emit(p)}
              onScroll={(y: number) => {
                if (muteYRef.current) return
                yRef.current = y
                webHideHud()
                bumpSave()
              }}
              onFail={() => {
                clearWebRestoring()
                finishChapterTransition()
                setWebFailed(true)
              }}
              onDead={() => requestWebRebuild()}
              onReady={() => {
                clearWebRestoring()
                finishChapterTransition()
              }}
              restoreRef={restoreRef}
              restoreY={rebuildYRef.current}
            />
          )}
        </GeometryReader>
        {webRestoring ? (
          <VStack
            spacing={12}
            alignment="center"
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            background={theme.bg}
            ignoresSafeArea={true}
          >
            <ProgressView progressViewStyle="circular" />
            <Text font="footnote" foregroundStyle="secondaryLabel">
              正文恢复中…
            </Text>
          </VStack>
        ) : null}
        </ZStack>
      ) : (
      <ScrollViewReader>
        {(reader: ScrollViewProxy) => {
          readerRef.current = reader
          return (
      <ScrollView
        scrollIndicator="never"
        onScrollTargetVisibilityChange={{
          idType: "string",
          threshold: 0.15,
          onChanged: (ids: any[]) => {
            atEndRef.current = ids.indexOf("end") >= 0
            atStartRef.current = ids.indexOf("top") >= 0
          },
        }}
        simultaneousGesture={DragGesture()
          .onChanged(gesture => {
            const dy = gesture.translation.height
            if (atEndRef.current && dy < 0) {
              const value = Math.min(150, Math.round(-dy))
              pullYRef.current = value
              setPullY(value)
              return
            }
            if (atStartRef.current && dy > 0 && !!prevUrl) {
              const value = Math.min(150, Math.round(dy))
              pullDownRef.current = value
              setPullDown(value)
            }
          })
          .onEnded(() => {
            const armedNext = pullYRef.current >= 74 && !!nextUrl
            const armedPrev = pullDownRef.current >= 74 && !!prevUrl
            pullYRef.current = 0
            pullDownRef.current = 0
            setPullY(0)
            setPullDown(0)
            if (armedPrev) goPrev(true)
            else if (armedNext) goNext()
          })}
      >
        <VStack
          alignment="leading"
          spacing={0}
          padding={{ horizontal: prefs.margin }}
          scrollTargetLayout={true}
          onTapGesture={() => {
            touchActivity()
            tapHaptic()
            setHud(!hudVisible)
          }}
        >
          <VStack
            key="top"
            tag="top"
            spacing={0}
            frame={{ height: insets.top + (chapter ? 24 : 60) }}
            alignment="center"
          >
            <Text font="caption2" opacity={0}>
              章首
            </Text>
          </VStack>

          <VStack
            spacing={0}
            alignment={chapter ? "leading" : "center"}
            frame={{ maxWidth: "infinity" }}
          >
            <Text
              font="caption2"
              foregroundStyle={theme.dim}
              lineLimit={1}
              frame={{ maxWidth: "infinity" }}
              multilineTextAlignment={chapter ? "leading" : "center"}
            >
              {bookTitle}
            </Text>
            <Text
              font="title"
              fontWeight="bold"
              foregroundStyle={theme.text}
              lineSpacing={3}
              padding={{ top: 6 }}
              frame={{ maxWidth: "infinity" }}
              multilineTextAlignment={chapter ? "leading" : "center"}
            >
              {chapter ? punctOf(chapter.title) : "正在载入…"}
            </Text>
            {chapter && chapter.info ? (
              <Text
                font="caption2"
                foregroundStyle={theme.dim}
                padding={{ top: 6 }}
                lineLimit={2}
                frame={{ maxWidth: "infinity" }}
                multilineTextAlignment={chapter ? "trailing" : "center"}
              >
                {webInfo}
              </Text>
            ) : null}
            {chapter ? (
              <Text
                font="caption2"
                foregroundStyle={theme.dim}
                padding={{ top: 6 }}
                lineLimit={1}
                frame={{ maxWidth: "infinity" }}
                multilineTextAlignment={chapter ? "trailing" : "center"}
              >
                {"本章约 " + charCount + " 字"}
              </Text>
            ) : null}
          </VStack>

          <VStack spacing={0} frame={{ height: 14 }} />

          {loading ? (
            <VStack spacing={8} padding={{ top: 60, bottom: 40 }} frame={{ maxWidth: "infinity" }}>
              <ProgressView progressViewStyle="circular" />
              <Text font="footnote" foregroundStyle={theme.dim}>
                正在取正文（首次可能要过站点验证）…
              </Text>
              {!chapter ? (
                <Text font="caption2" foregroundStyle={theme.dim}>
                  右滑可退出阅读
                </Text>
              ) : null}
            </VStack>
          ) : null}

          {!loading && error ? (
            <VStack spacing={12} padding={{ top: 40, bottom: 40 }} frame={{ maxWidth: "infinity" }}>
              <Text font="subheadline" foregroundStyle={theme.dim} multilineTextAlignment="center">
                {error}
              </Text>
              <PaperButton title="重试" icon="arrow.clockwise" theme={theme} onTap={() => setTick(tick + 1)} />
            </VStack>
          ) : null}

          {/* WebView 明确失败时退回原生：保留行距 / 段距 / 缩进；原生无法两端对齐 */}
          {chapter ? (
            <VStack spacing={prefs.paraSpacing} alignment="leading" frame={{ maxWidth: "infinity" }}>
              {paragraphs.map((para, paraIndex) => (
                <Text
                  key={paraIndex}
                  font={fontOf(prefs.fontKey, prefs.fontSize, prefs.customPs)}
                  lineSpacing={prefs.lineHeight}
                  foregroundStyle={theme.text}
                >
                  {(prefs.indent ? "\u3000\u3000" : "") + para}
                </Text>
              ))}
            </VStack>
          ) : null}

          {chapter && !loading && paragraphs.length === 0 ? (
            <VStack spacing={12} padding={{ vertical: 30 }} frame={{ maxWidth: "infinity" }}>
              <Text font="subheadline" foregroundStyle={theme.dim} multilineTextAlignment="center">
                这一章没有取到正文（站点可能返回了验证页）
              </Text>
              <PaperButton title="重试" icon="arrow.clockwise" theme={theme} onTap={() => setTick(tick + 1)} />
            </VStack>
          ) : null}

          {chapter ? (
            <VStack key="end" tag="end" spacing={14} padding={{ top: 30 }} frame={{ maxWidth: "infinity" }}>
              <Text font="caption2" foregroundStyle={theme.dim} frame={{ maxWidth: "infinity" }} multilineTextAlignment="center">
                {index >= 0 ? "第 " + (index + 1) + " / " + toc.length + " 章" : ""}
              </Text>
              <HStack spacing={12} alignment="center" frame={{ maxWidth: "infinity" }}>
                <PaperButton
                  title="上一章"
                  icon="chevron.left"
                  theme={theme}
                  disabled={!prevUrl}
                  onTap={() => goPrev(false)}
                />
                <PaperButton
                  title="下一章"
                  icon="chevron.right"
                  theme={theme}
                  filled={true}
                  disabled={!nextUrl}
                  onTap={goNext}
                />
              </HStack>
            </VStack>
          ) : null}

          <VStack key="foot" spacing={0} frame={{ height: insets.bottom + 16 }} />
        </VStack>
      </ScrollView>
          )
        }}
      </ScrollViewReader>
      )}

      {/* 换章过渡的纸面遮罩：只动它自己的 opacity —— 绝不给 WebView 设 alpha（那会白屏） */}
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        background={theme.bg}
        opacity={veilOn ? 1 : 0}
        allowsHitTesting={veilOn}
        zIndex={40}
      />

      {pullDown > 0 ? (
        <VStack
          spacing={0}
          frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "top" }}
          padding={{ top: insets.top + 8 }}
          allowsHitTesting={false}
          zIndex={50}
        >
          <HStack
            spacing={7}
            padding={{ horizontal: 16, vertical: 9 }}
            glassEffect={glassTouch()}
            opacity={Math.min(1, pullDown / 55)}
            animation={{ animation: Animation.spring({ duration: 0.25, bounce: 0.2 }), value: pullDown }}
          >
            <Image
              systemName={pullDown >= 74 && !!prevUrl ? "arrow.down.circle.fill" : "arrow.up.circle"}
              font="footnote"
              foregroundStyle={cssColor(String(theme.text))}
            />
            <Text font="footnote" fontWeight="medium" foregroundStyle={cssColor(String(theme.text))}>
              {pullDown >= 74 && !!prevUrl ? "松开进入上一章末尾" : "继续下拉进入上一章末尾"}
            </Text>
          </HStack>
        </VStack>
      ) : null}

      {pullY > 0 ? (
        <VStack
          spacing={0}
          frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "bottom" }}
          padding={{ bottom: insets.bottom + 28 }}
          allowsHitTesting={false}
          zIndex={50}
        >
          <HStack
            spacing={7}
            padding={{ horizontal: 16, vertical: 9 }}
            glassEffect={glassTouch()}
            opacity={Math.min(1, pullY / 55)}
            animation={{ animation: Animation.spring({ duration: 0.25, bounce: 0.2 }), value: pullY }}
          >
            <Image
              systemName={pullY >= 74 && !!nextUrl ? "arrow.up.circle.fill" : "arrow.down.circle"}
              font="footnote"
              foregroundStyle={cssColor(String(theme.text))}
            />
            <Text font="footnote" fontWeight="medium" foregroundStyle={cssColor(String(theme.text))}>
              {pullY >= 74 && !!nextUrl ? "松开进入下一章" : "继续下拉进入下一章"}
            </Text>
          </HStack>
        </VStack>
      ) : null}

      {/* 底部本章进度条：原生画在 WebView 之上，随阅读从左往右填充。
          位置按底栏算：胶囊底边离屏幕底 42pt，条子底边离屏幕底 23pt（自身高 5），贴在胶囊下方偏底一点，
          比 Home 指示条略高，不压到它。
          纯指示器：allowsHitTesting 关掉，不拦正文的滑动 / 选字。
          进度走 bus 推给它自己：滚动时只有这条细线重画，正文 / 工具栏不跟着重渲染，滑屏才顺。 */}
      {prefs.barShow && useWebReader ? (
        <ReaderProgressBar key={webKey + "-bar"} bus={barBus} width={barW} color={String(theme.text)} />
      ) : null}

      <ReaderHUD
          visible={hudVisible}
          bookId={bookId}
          bookTitle={bookTitle}
          chapterTitle={chapter ? punctOf(chapter.title) : punctOf(startTitle)}
          insets={insets}
          index={index}
          total={toc.length}
          canPrev={!!prevUrl}
          canNext={!!nextUrl}
          onClose={() => dismiss()}
          onPrev={() => goPrev(false)}
          onNext={goNext}
          onOpenBook={openBookDetail}
          chapterSheet={chapterSheet}
          settingsSheet={settingsSheet}
          onSheetOpen={beforeSheetOpen}
          onSheetClosed={afterSheetClosed}
        />
    </ZStack>
  )
}

function BookModal({
  bookId,
  seed,
  onClose,
  minimalBar,
}: {
  bookId: string
  seed?: RankItem
  onClose?: () => void
  minimalBar?: boolean
}) {
  // 全站书籍详情的唯一形态：large 一档 sheet + 24 圆角 + 自绘抓手下拉收起。
  // 榜单/搜索/书架/主页/阅读器/统计所有入口都走这里，大小格式一致。
  // 系统导航栏在里面不画（BookScreen 的 modal 分支把 toolbar 隐了），标题由页面内容自己给。
  // 从书架用 openFav 走 Navigation.present 进来时没有外面给的关闭动作，退回 useDismiss。
  const dismissSelf = Navigation.useDismiss()
  const close = onClose ? onClose : dismissSelf
  return (
    <NavigationStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      presentationDetents={["large"]}
      presentationDragIndicator="hidden"
      presentationCornerRadius={24}
    >
      <BookScreen bookId={bookId} seed={seed} modal={true} onClose={close} minimalBar={minimalBar} />
    </NavigationStack>
  )
}


function ReaderHUD({
  visible,
  bookId,
  bookTitle,
  chapterTitle,
  insets,
  index,
  total,
  canPrev,
  canNext,
  onClose,
  onPrev,
  onNext,
  onOpenBook,
  chapterSheet,
  settingsSheet,
  onSheetOpen,
  onSheetClosed,
}: {
  visible: boolean
  bookId: string
  bookTitle: string
  chapterTitle: string
  insets: Insets
  index: number
  total: number
  canPrev: boolean
  canNext: boolean
  onClose: () => void
  onPrev: () => void
  onNext: () => void
  onOpenBook: () => void
  chapterSheet: (close: () => void) => any
  settingsSheet: any
  /** 浮层（目录 / 阅读设置）打开前：记位置、暂停记账 */
  onSheetOpen: () => void
  /** 浮层收起后：位置真的漂了才按回去 */
  onSheetClosed: () => void
}) {
  const prefs = usePrefs()
  const theme = themeFor(prefs.themeKey)
  const ink = cssColor(String(theme.text))
  const dimInk = cssColor(String(theme.dim))
  const [showChapters, setShowChapters] = useState<boolean>(false)
  const [showSettings, setShowSettings] = useState<boolean>(false)
  const [showBookStats, setShowBookStats] = useState<boolean>(false)
  // 本书已读时长胶囊：计时每 20 秒落一次盘，HUD 开着时跟着刷一次，
  // 不然胶囊上的数字会停在呼出工具栏那一刻。收起时停表，沉浸阅读零开销。
  const [, setStatsTick] = useState<number>(0)
  useEffect(() => {
    if (!visible) return
    const timer = setInterval(() => setStatsTick((n) => n + 1), READ_TICK_MS)
    return () => clearInterval(timer)
  }, [visible])
  const bookReadSec = readTimeOf(bookId)
  // 还需只精确到小时：满 1 小时四舍五入到整小时，不足 1 小时才显示分钟；已读精确到分钟
  const hourApproxText = (sec: number) =>
    sec >= 3600 ? Math.round(sec / 3600) + "小时" : Math.max(1, Math.round(sec / 60)) + "分钟"
  const bookReadText = bookReadSec > 0 ? "已读" + readTimeText(bookReadSec) : "刚开始读"
  // 还需约多久：优先用最近读完章节时长的中位数 × 剩余章数（跟着最近速度走，
  // 不被历史挂机污染）；样本不足时退回已读时长 × 进度等比估算；
  // 刚开书两者都估不准，就不给数字，显示「还需约 —」。
  const progressFrac = total > 1 && index > 0 ? index / (total - 1) : 0
  const paceSec = paceMedianSec(bookId)
  const remainText =
    !canNext && total > 0
      ? "已到最后一章"
      : paceSec > 0 && total > 0 && index >= 0
        ? "还需约" + hourApproxText(paceSec * Math.max(1, total - 1 - index))
        : bookReadSec > 0 && progressFrac >= 0.02
          ? "还需约" + hourApproxText(Math.round((bookReadSec * (1 - progressFrac)) / progressFrac))
          : "还需约 —"


  const percent = total > 0 && index >= 0 ? ((index + 1) / total) * 100 : 0
  // 收起和呼出必须看起来一样快。原来的 spring(0.26) 前段速度极快，位移又拉到 -180/+240，
  // 条子在动画头 30% 就飞出屏幕了，所以「收」比「出」显得快一倍。现在：
  // 1) 位移距离缩短到刚好出屏（顶 -120 / 底 +120），整段动画都能看见它在动；
  // 2) 曲线换成 smooth（对称缓入缓出），不再前段冲刺；
  // 3) 不透明度单独走一条「先等一会儿再淡出」的曲线，收起时不会瞬间透明掉。
  const slide = { animation: Animation.smooth({ duration: 0.32 }), value: visible }
  const fade = {
    animation: visible ? Animation.easeOut(0.12) : Animation.easeIn(0.18).delay(0.14),
    value: visible,
  }
  // 阅读页是 statusBarHidden 的沉浸式页面：工具栏收起的那些帧里 safeAreaInsets.top 会变成 0，
  // 直接拿来当上边距会把顶栏贴到屏幕最上沿（盖住状态栏）。所以记住最后一次有效值再兜底，
  // 否则收起瞬间顶栏会额外「跳」高 22pt，看起来就像动画没播、直接闪没了。
  const insetRef = useRef<number>(insets.top)
  if (insets.top > 20) insetRef.current = insets.top
  const topInset = Math.max(insetRef.current, 40)
  const bottomInset = Math.max(insets.bottom, 34)
  // 章序 + 全书百分比并成一条悬浮玻璃胶囊，点它就是开目录
  const posLine =
    total > 0 && index >= 0
      ? "第 " + (index + 1) + " / " + total + " 章" + (total > 1 ? " · " + percent.toFixed(1) + "%" : "")
      : "章节索引加载中…"

  return (
    <ZStack
      alignment="top"
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      ignoresSafeArea={true}
      zIndex={100}
      opacity={visible ? 1 : 0}
      allowsHitTesting={visible}
      animation={fade}
    >
      {/* 顶栏只剩三个东西：返回 · 书名/章节名（点它进书籍详情）· 阅读设置。
          底栏：中间上下叠两颗胶囊——上层章序（点它开目录），下层「已读 x · 还需约 y」
          （点它看本书统计），两颗都绝对居中；右边上下章只留符号圆钮、上一章叠在下一章上方，左下留空。
          整条都是浮在正文上的液态玻璃，不再有深色底条，也不放铺满全屏的点击层
          （工具栏开着时正文照样能滑）。 */}

      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "top" }}
        zIndex={2}
        offset={{ x: 0, y: visible ? 0 : -120 }}
        animation={slide}
      >
        <VStack
          spacing={0}
          padding={{ top: topInset, leading: 19, trailing: 19 }}
          frame={{ maxWidth: "infinity" }}
        >
          <HStack spacing={10} alignment="center" frame={{ maxWidth: "infinity", height: 44 }}>
            <NavBack tint={ink} onTap={onClose} />
            <HStack frame={{ maxWidth: "infinity", alignment: "center" }}>
              <Button buttonStyle="plain" action={tap(onOpenBook)} accessibilityLabel="书籍详情">
                {/* 修饰符顺序和 NavBack 一致：先定 44 的框，再 contentShape，最后铺玻璃。
                    反过来的话玻璃只按两行文字（约 29）铺出来，胶囊就显得扁。 */}
                <VStack
                  spacing={0}
                  alignment="center"
                  padding={pad(14, 0)}
                  frame={{ maxWidth: "infinity", height: 44 }}
                  contentShape={capsule()}
                  glassEffect={glassTouch()}
                >
                  <Text font="caption2" foregroundStyle={dimInk} lineLimit={1}>
                    {bookTitle}
                  </Text>
                  <Text font="footnote" fontWeight="semibold" foregroundStyle={ink} lineLimit={1}>
                    {chapterTitle}
                  </Text>
                </VStack>
              </Button>
            </HStack>
            <Button
              buttonStyle="plain"
              action={tap(() => {
                onSheetOpen()
                setShowSettings(true)
              })}
              accessibilityLabel="阅读设置"
              sheet={{
                isPresented: showSettings,
                onChanged: (v: boolean) => {
                  setShowSettings(v)
                  if (!v) onSheetClosed()
                },
                content: settingsSheet,
              }}
            >
              <HStack frame={{ width: 44, height: 44 }} contentShape={capsule()} alignment="center" glassEffect={glassTouch()}>
                <Image systemName="textformat.size" font="title3" fontWeight="semibold" foregroundStyle={ink} />
              </HStack>
            </Button>
          </HStack>
        </VStack>
      </VStack>

      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "bottom" }}
        zIndex={2}
        offset={{ x: 0, y: visible ? 0 : 170 }}
        animation={slide}
      >
        {/* 中间两颗胶囊单独一层绝对居中：右边圆钮多宽都不会把它们推偏 */}
        <ZStack
          alignment="bottom"
          padding={{ leading: 12, trailing: 12, bottom: bottomInset + 8 }}
          frame={{ maxWidth: "infinity" }}
        >
          <HStack spacing={0} alignment="bottom" frame={{ maxWidth: "infinity" }}>
            <Spacer />
            {/* 右下：上下章只留符号，两颗 44 圆形玻璃钮上下叠放 */}
            <VStack spacing={10} alignment="trailing">
              <Button buttonStyle="plain" disabled={!canPrev} action={tap(onPrev)} accessibilityLabel="上一章">
                <HStack
                  frame={{ width: 44, height: 44 }}
                  alignment="center"
                  contentShape={capsule()}
                  glassEffect={glassTouch()}
                  opacity={canPrev ? 1 : 0.45}
                >
                  <Image systemName="chevron.up" font="body" fontWeight="semibold" foregroundStyle={ink} />
                </HStack>
              </Button>
              <Button buttonStyle="plain" disabled={!canNext} action={tap(onNext)} accessibilityLabel="下一章">
                <HStack
                  frame={{ width: 44, height: 44 }}
                  alignment="center"
                  contentShape={capsule()}
                  glassEffect={glassTouch()}
                  opacity={canNext ? 1 : 0.45}
                >
                  <Image systemName="chevron.down" font="body" fontWeight="semibold" foregroundStyle={ink} />
                </HStack>
              </Button>
            </VStack>
          </HStack>

          {/* 中间：上层章序胶囊（开目录），下层已读 / 还剩胶囊（看本书统计）。
              两颗 44 高 + 间距 10，和右边两颗圆钮同高同底线 */}
          <VStack spacing={10} alignment="center">
            <Button
              buttonStyle="plain"
              action={tap(() => {
                onSheetOpen()
                setShowChapters(true)
              })}
              accessibilityLabel="章节目录"
              sheet={{
                isPresented: showChapters,
                onChanged: (v: boolean) => {
                  setShowChapters(v)
                  if (!v) onSheetClosed()
                },
                content: chapterSheet(() => {
                  setShowChapters(false)
                  onSheetClosed()
                }),
              }}
            >
              <HStack
                frame={{ minHeight: 44 }}
                padding={pad(14, 0)}
                contentShape={capsule()}
                glassEffect={glassTouch()}
                alignment="center"
              >
                <Text font="footnote" fontWeight="semibold" foregroundStyle={ink} monospacedDigit={true} lineLimit={1}>
                  {posLine}
                </Text>
              </HStack>
            </Button>

            <Button
              buttonStyle="plain"
              action={tap(() => {
                onSheetOpen()
                setShowBookStats(true)
              })}
              accessibilityLabel="本书阅读统计"
              sheet={{
                isPresented: showBookStats,
                onChanged: (v: boolean) => {
                  setShowBookStats(v)
                  if (!v) onSheetClosed()
                },
                content: (
                  <BookReadStatsSheet
                    bookId={bookId}
                    bookTitle={bookTitle}
                    onClose={() => {
                      setShowBookStats(false)
                      onSheetClosed()
                    }}
                  />
                ),
              }}
            >
              <HStack
                spacing={6}
                frame={{ minHeight: 44 }}
                padding={pad(14, 0)}
                contentShape={capsule()}
                glassEffect={glassTouch()}
                alignment="center"
              >
                <Text font="footnote" fontWeight="semibold" foregroundStyle={ink} monospacedDigit={true} lineLimit={1}>
                  {bookReadText}
                </Text>
                <Text font="footnote" foregroundStyle={dimInk}>
                  ·
                </Text>
                <Text font="footnote" fontWeight="medium" foregroundStyle={dimInk} monospacedDigit={true} lineLimit={1}>
                  {remainText}
                </Text>
              </HStack>
            </Button>
          </VStack>
        </ZStack>
      </VStack>
    </ZStack>
  )
}

/* -------------------------------------------------------------------------
 * 本书阅读统计卡：阅读页左下角时长胶囊点开
 * 版式照用户给的参考图：累计时长 / 阅读天数并排，单日最久在下，
 * 再下面是当月每日一条横条（新的在上）。外壳和目录 / 设置抽屉同一套：
 * 系统 sheet 底 + 模糊封面 + 液态玻璃卡，不自绘底色、不抢系统圆角。
 * ------------------------------------------------------------------------- */

/** 统计卡里的大号时长：「4小时 7分钟」，数字大、单位小，和参考图一个排法 */
function StatBigDuration({ sec }: { sec: number }) {
  const hm = hourMinuteOf(sec)
  return (
    <HStack spacing={3} alignment="bottom">
      {hm.h > 0 ? (
        <>
          <Text font={34} fontWeight="bold" foregroundStyle="label" lineLimit={1} monospacedDigit={true}>
            {String(hm.h)}
          </Text>
          <Text font="footnote" foregroundStyle="secondaryLabel" padding={{ bottom: 6 }}>
            小时
          </Text>
        </>
      ) : null}
      <Text
        font={34}
        fontWeight="bold"
        foregroundStyle="label"
        lineLimit={1}
        monospacedDigit={true}
        padding={{ leading: hm.h > 0 ? 3 : 0 }}
      >
        {String(hm.m)}
      </Text>
      <Text font="footnote" foregroundStyle="secondaryLabel" padding={{ bottom: 6 }}>
        分钟
      </Text>
    </HStack>
  )
}

/** 当月每日横条：底槽是强调色的浅色版，填充按当月最久那天等比；
 *  太短的条给一个最小宽度，保证「22日 · 3分钟」塞得进去、读得清 */
function BookDayBar({ entry, maxSec, width }: { entry: BookDayEntry; maxSec: number; width: number; key?: any }) {
  const ratio = maxSec > 0 ? entry.sec / maxSec : 0
  const fillW = Math.max(124, Math.min(width, Math.round(width * ratio)))
  const dayNum = Number(entry.day.slice(8, 10)) + "日"
  const span = shortSpanText(entry.sec)
  const wide = fillW >= 190
  return (
    <ZStack alignment="leading" frame={{ width: width, height: 44 }}>
      <Rectangle fill={accentSoft()} frame={{ width: width, height: 44 }} clipShape={rect(12)} />
      <Rectangle fill={accentColor()} frame={{ width: fillW, height: 44 }} clipShape={rect(12)} />
      <HStack spacing={8} alignment="center" padding={{ horizontal: 14 }} frame={{ width: fillW, height: 44 }}>
        <Text font="footnote" fontWeight="semibold" foregroundStyle={onAccent()} lineLimit={1} monospacedDigit={true}>
          {wide ? dayNum : dayNum + " · " + span}
        </Text>
        {wide ? <Spacer /> : null}
        {wide ? (
          <Text font="footnote" fontWeight="semibold" foregroundStyle={onAccent()} lineLimit={1} monospacedDigit={true}>
            {span}
          </Text>
        ) : null}
      </HStack>
    </ZStack>
  )
}

function BookReadStatsSheet({
  bookId,
  bookTitle,
  onClose,
}: {
  bookId: string
  bookTitle: string
  onClose: () => void
}) {
  const stats = bookReadStats(bookId)
  const monthNum = Number(stats.monthKey.slice(5, 7))
  const monthYear = Number(stats.monthKey.slice(0, 4))
  const monthTitle =
    (monthYear && monthYear !== new Date().getFullYear() ? monthYear + "年" : "") +
    monthNum +
    "月 · " +
    shortSpanText(stats.monthSec)
  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      environments={{ colorScheme: "dark" }}
      preferredColorScheme="dark"
      presentationBackground={SHEET_BG}
      ignoresSafeArea={{ edges: "bottom" }}
      presentationDetents={["medium"]}
      presentationContentInteraction="scrolls"
      presentationDragIndicator="visible"
    >
      <PageBackground veil={SHEET_VEIL} />
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack
          spacing={10}
          alignment="center"
          padding={{ top: 16, horizontal: 20, bottom: 10 }}
          contentShape="rect"
        >
          <VStack spacing={2} alignment="leading">
            <Text font="headline" fontWeight="bold" foregroundStyle="label">
              本书阅读
            </Text>
            <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
              {bookTitle}
            </Text>
          </VStack>
          <Spacer />
        </HStack>

        {/* 横条宽度要在滚动区外面量好再传进去，滚动区里不放 GeometryReader
            （和阅读统计页同一个坑：会把内容高度量成视口高，上下滑不动） */}
        <GeometryReader frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          {(box: any) => {
            const bs = box && box.size ? box.size : { width: 0, height: 0 }
            const colW = Math.max(1, Number(bs.width) || 0)
            const colH = Math.max(1, Number(bs.height) || 0)
            // 页面左右各 16 边距，卡片内边距 18，横条可用宽度再减 36
            const barW = Math.max(1, colW - 32 - 36)
            return (
              <ScrollView frame={{ width: colW, height: colH }}>
                <VStack spacing={0} padding={{ top: 6, horizontal: 16, bottom: 28 }} frame={{ maxWidth: "infinity" }}>
                  <VStack spacing={20} padding={18} {...glass(rect(R.xl))} frame={{ maxWidth: "infinity" }}>
                    <HStack spacing={16} alignment="top" frame={{ maxWidth: "infinity" }}>
                      <VStack spacing={6} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
                        <Text font="caption" foregroundStyle="secondaryLabel">
                          累计时长
                        </Text>
                        <StatBigDuration sec={stats.totalSec} />
                        <Text font="caption" foregroundStyle="tertiaryLabel" lineLimit={1}>
                          {stats.firstDay ? dayLabelCN(stats.firstDay) + "开始阅读" : "暂无逐日记录"}
                        </Text>
                      </VStack>
                      <VStack spacing={6} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
                        <Text font="caption" foregroundStyle="secondaryLabel">
                          阅读天数
                        </Text>
                        <HStack spacing={3} alignment="bottom">
                          <Text font={34} fontWeight="bold" foregroundStyle="label" lineLimit={1} monospacedDigit={true}>
                            {stats.days > 0 ? String(stats.days) : "—"}
                          </Text>
                          {stats.days > 0 ? (
                            <Text font="footnote" foregroundStyle="secondaryLabel" padding={{ bottom: 6 }}>
                              天
                            </Text>
                          ) : null}
                        </HStack>
                        <Text font="caption" foregroundStyle="tertiaryLabel" lineLimit={1}>
                          {stats.lastDay ? "上次阅读 · " + relativeDayText(stats.lastDay) : "还没开始计时"}
                        </Text>
                      </VStack>
                    </HStack>

                    <VStack spacing={6} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      <Text font="caption" foregroundStyle="secondaryLabel">
                        单日阅读最久
                      </Text>
                      <StatBigDuration sec={stats.bestSec} />
                      <Text font="caption" foregroundStyle="tertiaryLabel" lineLimit={1}>
                        {stats.bestDay ? dayLabelCN(stats.bestDay) : "暂无逐日记录"}
                      </Text>
                    </VStack>

                    <Divider />

                    <VStack spacing={10} alignment="leading" frame={{ maxWidth: "infinity" }}>
                      <Text font="footnote" fontWeight="medium" foregroundStyle="secondaryLabel">
                        {monthTitle}
                      </Text>
                      {stats.monthEntries.length > 0 ? (
                        stats.monthEntries.map((entry) => (
                          <BookDayBar key={entry.day} entry={entry} maxSec={stats.monthMaxSec} width={barW} />
                        ))
                      ) : (
                        <Text font="caption" foregroundStyle="tertiaryLabel">
                          这个月还没有阅读记录
                        </Text>
                      )}
                    </VStack>
                  </VStack>
                </VStack>
              </ScrollView>
            )
          }}
        </GeometryReader>
      </VStack>
    </ZStack>
  )
}

/* -------------------------------------------------------------------------
 * 章节目录抽屉
 * ------------------------------------------------------------------------- */

function ChapterSheet({
  chapters: initialChapters,
  bookId,
  currentUrl,
  onPick,
  onClose,
}: {
  chapters: TocItem[]
  bookId: string
  currentUrl: string
  onPick: (url: string) => void
  /** 收起抽屉：点选章节后主动收起用 */
  onClose: () => void
}) {
  const [chapters, setChapters] = useState<TocItem[]>(initialChapters)
  // 声明式定位：scrollPosition 绑的是「当前置顶那一行的 id」，把它设成当前章的 url，
  // SwiftUI 在第一次布局时就会把那一行滚到中间（不看计时器，也不看行有没有被实例化）。
  const [visibleId, setVisibleId] = useState<string>("")
  // 滑动时 SwiftUI 每秒会回报十几次「置顶行换了」。之前把它直接写回 state，
  // 每回报一次就重建 470 行 JSX 并再触发一次滚动回写 —— 越滑越卡。
  // 现在只记在 ref 里（不触发渲染），state 只在真正要跳转时才改。
  const leadRef = useRef<string>("")

  // 阅读器那边的目录还没回来时，抽屉自己再抓一次
  useEffect(() => {
    if (initialChapters.length > 0) {
      setChapters(initialChapters)
      return
    }
    let alive = true
    getToc(bookId)
      .then(list => {
        if (alive) setChapters(list)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [initialChapters.length, bookId])
  const currentIndex = useMemo(() => {
    for (let i = 0; i < chapters.length; i++) if (samePath(chapters[i].url, currentUrl)) return i
    return -1
  }, [chapters, currentUrl])

  const targetUrl = currentIndex >= 0 && chapters[currentIndex] ? chapters[currentIndex].url : ""

  const locate = () => {
    if (!targetUrl) return
    // 已经在目标行：不用动。
    // 点「定位」要「滚过去」，不是「啪一下出现在那儿」：包一层动画事务，
    // SwiftUI 就会从当前位置滑到目标行；不包就是瞬移。
    if (leadRef.current === targetUrl) return
    leadRef.current = targetUrl
    if (visibleId !== targetUrl) {
      void withAnimation(Animation.smooth({ duration: 0.36 }), () => setVisibleId(targetUrl))
      return
    }
    // state 已经等于目标（用户自己滑走了）：先松手再设一次，这次一定滚回去
    setVisibleId("")
    setTimeout(() => {
      void withAnimation(Animation.smooth({ duration: 0.36 }), () => setVisibleId(targetUrl))
    }, 24)
  }

  // 自动定位只在「第一次拿到目录」时做一次。
  // 用户点了某一章之后 currentUrl 会变 —— 但那不是「要重新定位」的理由：
  // 选中的那一行本来就有图标 / 底色 / 加粗三重指示，再把它滚到中间（anchor: center）
  // 只会让整张目录生硬地跳一下。要重新对准当前章，点标题栏的「定位」。
  const autoRef = useRef<boolean>(false)
  useEffect(() => {
    if (autoRef.current) return
    if (!targetUrl) return
    autoRef.current = true
    setVisibleId(targetUrl)
    leadRef.current = targetUrl
  }, [targetUrl, chapters.length])

  // 470 行一次性生成，只有目录或当前章变化时才重建：
  // 打开抽屉、点定位这些动作就不会再触发整表重算（原来每次 setState 都重算一遍，滑起来更卡）。
  const rows = useMemo(
    () =>
      chapters.map((item, i) => {
        const active = i === currentIndex
        return (
          <VStack key={item.url} spacing={0} frame={{ maxWidth: "infinity" }}>
            <HStack
              spacing={8}
              alignment="center"
              padding={pad(13, 10)}
              background={active ? accentSoft() : "clear"}
              clipShape={rect(R.md)}
              contentShape={rect(R.md)}
              frame={{ maxWidth: "infinity" }}
              onTapGesture={() => {
                tapHaptic()
                onPick(item.url)
              }}
            >
              <Image
                systemName={active ? "bookmark.fill" : "doc.text"}
                font="footnote"
                foregroundStyle={active ? accentColor() : "tertiaryLabel"}
              />
              <Text
                font="subheadline"
                fontWeight={active ? "semibold" : "regular"}
                foregroundStyle={active ? accentColor() : "label"}
                lineLimit={1}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
              >
                {item.title}
              </Text>
              <Text font="caption2" foregroundStyle="tertiaryLabel" monospacedDigit={true}>
                {String(i + 1)}
              </Text>
            </HStack>
          </VStack>
        )
      }),
    [chapters, currentIndex]
  )

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      environments={{ colorScheme: "dark" }}
      preferredColorScheme="dark"
      presentationBackground={SHEET_BG}
      ignoresSafeArea={{ edges: "bottom" }}
      presentationDetents={["medium"]}
      presentationContentInteraction="scrolls"
      presentationDragIndicator="visible"
      onAppear={() => {
        // 万一同一个抽屉被复用（没有重新挂载），重新出现时也要回到当前章
        locate()
      }}
    >
      {/* 和全站其它页面共用同一张「当前这本书的模糊封面」，只是压黑纱（本页强制深色） */}
      <PageBackground veil={SHEET_VEIL} />
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      {/* 标题栏不挂自定义下拉手势：它会抢走系统抽屉的跟手拖动，
          变成「一拉就整张收走、停不住」。收起交给系统 sheet 自己，
          下拉时整张抽屉跟着手指走、能悬停、拖回去能取消，和阅读设置一致。 */}
      <HStack
        spacing={10}
        alignment="center"
        padding={{ top: 16, horizontal: 20, bottom: 10 }}
        contentShape="rect"
      >
        <VStack spacing={2} alignment="leading">
          <Text font="headline" fontWeight="bold" foregroundStyle="label">
            章节目录
          </Text>
          <Text font="caption2" foregroundStyle="secondaryLabel">
            {chapters.length > 0 ? "共 " + chapters.length + " 章" : "正在展开目录…"}
          </Text>
        </VStack>
        <Spacer />
        {currentIndex >= 0 ? (
          <Button
            buttonStyle="plain"
            action={tap(locate)}
            accessibilityLabel="定位当前章节"
          >
            <HStack spacing={4} frame={{ minHeight: 40 }} contentShape="rect">
              <Image systemName="scope" font="caption2" foregroundStyle="secondaryLabel" />
              <Text font="caption" fontWeight="medium" foregroundStyle="secondaryLabel">
                定位
              </Text>
            </HStack>
          </Button>
        ) : null}
      </HStack>

      <Divider />

      <ScrollView
        scrollPosition={{
          value: visibleId,
          onChanged: (next: string | number | null) => {
            if (typeof next === "string") leadRef.current = next
          },
          anchor: "center",
        }}
      >
        <LazyVStack
          scrollTargetLayout={true}
          spacing={6}
          padding={{ horizontal: 14, vertical: 10 }}
          frame={{ maxWidth: "infinity" }}
        >
          {rows}
        </LazyVStack>
      </ScrollView>
      </VStack>
    </ZStack>
  )
}

/* -------------------------------------------------------------------------
 * 阅读设置面板（字号 / 行距 / 背景）
 * ------------------------------------------------------------------------- */

const DOT = 40

/** 所有外观色板的统一外形：40 圆点 + 下方说明，选中描边 */
function ColorDot({
  color,
  ink,
  mark,
  label,
  selected,
  onTap,
  accessibility,
}: {
  key?: any
  color: string
  ink: string
  mark: string
  label: string
  selected: boolean
  onTap: () => void
  accessibility?: string
}) {
  return (
    <Button buttonStyle="plain" action={tap(onTap)} accessibilityLabel={accessibility || label}>
      <VStack spacing={5} alignment="center">
        <ZStack frame={{ width: DOT, height: DOT }}>
          <Rectangle fill={cssColor(color)} frame={{ width: 30, height: 30 }} clipShape={capsule()} />
          <Text font="caption2" fontWeight="bold" foregroundStyle={styleOf(ink)}>
            {mark}
          </Text>
          <RoundedRectangle
            cornerRadius={DOT / 2}
            stroke={{
              shapeStyle: selected ? accentColor() : CARD_EDGE,
              strokeStyle: { lineWidth: selected ? 2 : 1 },
            }}
            frame={{ width: DOT, height: DOT }}
            allowsHitTesting={false}
          />
        </ZStack>
        <Text
          font="caption2"
          fontWeight={selected ? "semibold" : "regular"}
          foregroundStyle={selected ? accentColor() : "tertiaryLabel"}
          lineLimit={1}
        >
          {label}
        </Text>
      </VStack>
    </Button>
  )
}

function ThemeSwatch({ theme, selected, onTap }: { theme: ReaderTheme; selected: boolean; onTap: () => void; key?: any }) {
  return (
    <ColorDot
      color={theme.bg}
      ink={theme.text}
      mark="文"
      label={theme.name}
      selected={selected}
      onTap={onTap}
      accessibility={"背景 " + theme.name}
    />
  )
}

function FontSection({
  value,
  onChange,
  footer,
}: {
  value: string
  onChange: (patch: Partial<Prefs>) => void
  /** 这一组最后追加的一行（阅读设置面板里用来放关键词屏蔽入口） */
  footer?: any
}) {
  return (
    <Section title="正文字体">
      <FontMenuRow value={value} onChange={onChange} />
      {footer ? footer : null}
    </Section>
  )
}

/** 只管一行「正文字体 xxx」：设置页直接塞进「阅读」组，阅读设置面板里再套一层分组 */
function FontMenuRow({ value, onChange }: { value: string; onChange: (patch: Partial<Prefs>) => void }) {
  return (
    <Menu
      label={
        <HStack spacing={10} alignment="center" frame={{ maxWidth: "infinity" }}>
          <Text foregroundStyle="label">正文字体</Text>
          <Spacer />
          <Text foregroundStyle="secondaryLabel" lineLimit={1}>
            {fontLabel(value)}
          </Text>
          <Image systemName="chevron.up.chevron.down" font="caption2" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
        </HStack>
      }
    >
      {FONTS.map(item => (
        <Button key={item.key} title={item.name} action={tap(() => onChange({ fontKey: item.key }))} />
      ))}
    </Menu>
  )
}

/** 设置里的一行入口（不是独立分组）：点开单独一页管理屏蔽词 */
function BlockWordsRow({
  count,
  onOpen,
  glassRow,
}: {
  count: number
  onOpen: () => void
  glassRow?: boolean
}) {
  const row: any = glassRow ? { listRowBackground: <Rectangle fill="rgba(255,255,255,0.06)" />, listRowSeparator: "hidden" } : {}
  return (
    <Button buttonStyle="plain" action={tap(onOpen)} accessibilityLabel="关键词屏蔽" {...row}>
      <HStack spacing={8} alignment="center" frame={{ maxWidth: "infinity" }}>
        <Text foregroundStyle="label">关键词屏蔽</Text>
        <Spacer />
        <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
          {String(count)}
        </Text>
        <Image systemName="chevron.right" font="caption2" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
      </HStack>
    </Button>
  )
}

/** 屏蔽词的小胶囊：和搜索记录一个排法，点叉号删掉这一条 */
function BlockWordChip({ text, onDelete }: { text: string; onDelete: () => void; key?: any }) {
  return (
    <HStack spacing={0} background={SOFT_FILL} clipShape={capsule()} contentShape={capsule()}>
      <HStack padding={{ leading: 12, trailing: 6, vertical: 7 }}>
        <Text font="footnote" fontWeight="medium" foregroundStyle="label" lineLimit={1}>
          {text}
        </Text>
      </HStack>
      <Button buttonStyle="plain" action={tap(onDelete)} accessibilityLabel={"删除 " + text}>
        <HStack padding={{ leading: 2, trailing: 10, vertical: 7 }}>
          <Image systemName="xmark" font="caption2" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
        </HStack>
      </Button>
    </HStack>
  )
}

/** 关键词屏蔽：单独一页，新加的词排在最上面；整张表就是广告清理用的词表 */
function BlockWordsScreen() {
  const prefs = usePrefs()
  const dismiss = Navigation.useDismiss()
  const [draft, setDraft] = useState<string>("")
  const list = prefs.blockWords || []
  const add = () => {
    const word = flat(draft).slice(0, 24)
    if (!word) return
    setDraft("")
    for (let i = 0; i < list.length; i++) if (list[i].toLowerCase() === word.toLowerCase()) return
    // 新词放最前面
    setPrefs({ blockWords: [word, ...list] })
  }
  const drop = (word: string) => {
    setPrefs({ blockWords: list.filter(item => item !== word) })
  }
  const reset = () => {
    setPrefs({ blockWords: DEFAULT_AD_WORDS.slice() })
  }
  return (
    <ZStack
      alignment="top"
      navigationTitle="关键词屏蔽"
      navigationBarTitleDisplayMode="inline"
      presentationDragIndicator="visible"
      toolbar={{ topBarTrailing: <Button title="完成" action={tap(() => dismiss())} /> }}
    >
      <PageBackground />
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack spacing={10} alignment="center" padding={{ top: 2, horizontal: 16, bottom: 10 }}>
          <HStack
            spacing={8}
            alignment="center"
            padding={{ horizontal: 15, vertical: 12 }}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            contentShape={capsule()}
            glassEffect={glassTouch()}
          >
            <Image systemName="eye.slash" font="footnote" fontWeight="semibold" foregroundStyle="secondaryLabel" />
            <TextField
              label={<HStack frame={{ width: 0, height: 0 }} />}
              value={draft}
              onChanged={setDraft}
              prompt="输入要屏蔽的词"
              textFieldStyle="plain"
              submitLabel="done"
              onSubmit={add}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
            />
            {draft.length > 0 ? (
              <Button buttonStyle="plain" action={tap(() => setDraft(""))} accessibilityLabel="清空">
                <Image systemName="xmark.circle.fill" font="footnote" foregroundStyle="tertiaryLabel" />
              </Button>
            ) : null}
          </HStack>
          <Button buttonStyle="plain" action={tap(add)} accessibilityLabel="添加屏蔽词">
            <HStack frame={{ width: 46, height: 46 }} contentShape={capsule()} glassEffect={glassTouch()} alignment="center">
              <Image systemName="plus" font="body" fontWeight="semibold" foregroundStyle="label" />
            </HStack>
          </Button>
        </HStack>

        <ScrollView>
          <VStack spacing={10} padding={{ horizontal: 16, bottom: 44 }} frame={{ maxWidth: "infinity" }}>
            <HStack spacing={8} alignment="center" frame={{ maxWidth: "infinity" }}>
              <Text font="caption2" foregroundStyle="tertiaryLabel">
                {"屏蔽词（" + list.length + "）"}
              </Text>
              <Spacer />
              <Button buttonStyle="plain" action={tap(reset)} accessibilityLabel="恢复默认屏蔽词">
                <HStack spacing={4} padding={pad(10, 5)} background={SOFT_FILL} clipShape={capsule()} contentShape={capsule()}>
                  <Image systemName="arrow.counterclockwise" font="caption2" foregroundStyle="secondaryLabel" />
                  <Text font="caption2" fontWeight="medium" foregroundStyle="secondaryLabel">
                    恢复默认
                  </Text>
                </HStack>
              </Button>
            </HStack>

            {list.length === 0 ? (
              <Card>
                <VStack spacing={4} alignment="center" padding={{ vertical: 8 }} frame={{ maxWidth: "infinity" }}>
                  <Text font="footnote" foregroundStyle="secondaryLabel">
                    还没有屏蔽词
                  </Text>
                  <Text font="caption2" foregroundStyle="tertiaryLabel">
                    上面输入后点加号；正文里的广告也不会再被自动清掉
                  </Text>
                </VStack>
              </Card>
            ) : (
              <WrapRow>
                {list.map((word, index) => (
                  <BlockWordChip key={"bw:" + index + ":" + word} text={word} onDelete={() => drop(word)} />
                ))}
              </WrapRow>
            )}

            <Text font="caption2" foregroundStyle="tertiaryLabel">
              正文里只要有一段包含这些词，整段就不显示。这张表同时就是广告词表：删掉某个词，连内置的广告清理也不再按它删正文；加进来的词会一起当广告词用。
            </Text>
          </VStack>
        </ScrollView>
      </VStack>
    </ZStack>
  )
}

function BlockWordsModal() {
  return (
    <NavigationStack>
      <BlockWordsScreen />
    </NavigationStack>
  )
}

function openBlockWords() {
  Navigation.present({ element: <BlockWordsModal /> }).catch(() => {})
}

/* ==========================================================================
 * 阅读统计：周 / 月 / 年 / 总
 * 版式参考微信读书「我的阅读」，去掉挑战赛、阅历、年度报告这些跟本脚本无关的东西，
 * 卡片全部用液态玻璃。
 * ========================================================================== */

const STATS_TABS = [
  { key: "week", name: "周" },
  { key: "month", name: "月" },
  { key: "year", name: "年" },
  { key: "all", name: "总" },
]

type StatBar = {
  label: string
  sec: number
  show: boolean
  /** 这一根柱子覆盖的日期（yyyy-mm-dd 闭区间）：点柱子要能定位到「那一天 / 那一月 / 那一年」 */
  from: string
  to: string
}
type StatPeriod = {
  label: string
  /** 这一段覆盖的日期（yyyy-mm-dd），逐本排名按它筛 */
  fromDay: string
  toDay: string
  total: number
  days: number
  span: number
  prevTotal: number
  prevName: string
  bars: StatBar[]
  topIndex: number
  unit: string
  allRows?: { books: number; spanDays: number }
}

/** 按 tab + 偏移（0 = 当前这周/这月/这年）算出一屏要用的数 */
function buildStatPeriod(tab: string, offset: number): StatPeriod {
  const map = readDayBook()
  const now = new Date()
  const bars: StatBar[] = []
  let label = ""
  let from = now
  let to = now
  let span = 1
  let prevTotal = 0
  let prevName = ""
  let unit = ""
  let allRows: { books: number; spanDays: number } | undefined

  if (tab === "week") {
    const ws = addDays(weekStartDay(now), offset * 7)
    from = ws
    to = addDays(ws, 6)
    span = 7
    unit = "周"
    label = (offset === 0 ? "本周 " : "") + (from.getMonth() + 1) + "月" + from.getDate() + "日至" + (to.getMonth() + 1) + "月" + to.getDate() + "日"
    const names = ["一", "二", "三", "四", "五", "六", "日"]
    for (let i = 0; i < 7; i++) {
      const day = addDays(ws, i)
      bars.push({ label: names[i], sec: daySecOf(map, day), show: true, from: dayStamp(day), to: dayStamp(day) })
    }
    prevTotal = sumDayRange(map, addDays(ws, -7), addDays(ws, -1)).sec
    prevName = "上周"
  } else if (tab === "month") {
    const first = new Date(now.getFullYear(), now.getMonth() + offset, 1)
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0)
    from = first
    to = last
    span = last.getDate()
    unit = "日"
    label = first.getFullYear() + "年" + (first.getMonth() + 1) + "月"
    // 月视图：柱子还是每天一根（1~31 全有），横轴只标 1、5、10、15、20、25、30
    for (let d = 1; d <= span; d++) {
      const day = dayAt(first.getFullYear(), first.getMonth(), d)
      bars.push({
        label: String(d),
        sec: daySecOf(map, day),
        show: d === 1 || d % 5 === 0,
        from: dayStamp(day),
        to: dayStamp(day),
      })
    }
    prevTotal = sumDayRange(map, new Date(first.getFullYear(), first.getMonth() - 1, 1), new Date(first.getFullYear(), first.getMonth(), 0)).sec
    prevName = "上月"
  } else if (tab === "year") {
    const y = now.getFullYear() + offset
    from = new Date(y, 0, 1)
    to = new Date(y, 11, 31)
    span = sumDayRange(map, from, to).days >= 0 ? Math.round((to.getTime() - from.getTime()) / 86400000) + 1 : 365
    unit = "月"
    label = y + "年"
    for (let m = 0; m < 12; m++) {
      const mFrom = new Date(y, m, 1)
      const mTo = new Date(y, m + 1, 0)
      bars.push({ label: String(m + 1), sec: sumDayRange(map, mFrom, mTo).sec, show: true, from: dayStamp(mFrom), to: dayStamp(mTo) })
    }
    prevTotal = sumDayRange(map, new Date(y - 1, 0, 1), new Date(y - 1, 11, 31)).sec
    prevName = "去年"
  } else {
    const keys = Object.keys(map)
    keys.sort()
    let minYear = now.getFullYear()
    if (keys.length > 0) {
      const parts = keys[0].split("-")
      const y = Number(parts[0])
      if (isFinite(y) && y > 1900) minYear = y
    }
    const y2 = now.getFullYear()
    unit = "年"
    from = new Date(minYear, 0, 1)
    to = now
    span = Math.max(1, Math.round((now.getTime() - from.getTime()) / 86400000) + 1)
    label = minYear === y2 ? y2 + "年" : minYear + "年至" + y2 + "年"
    for (let y = minYear; y <= y2; y++) {
      const yFrom = new Date(y, 0, 1)
      const yTo = new Date(y, 11, 31)
      bars.push({ label: String(y), sec: sumDayRange(map, yFrom, yTo).sec, show: true, from: dayStamp(yFrom), to: dayStamp(yTo) })
    }
    prevTotal = 0
    prevName = ""
    let dayCount = 0
    for (let i = 0; i < keys.length; i++) if ((map[keys[i]] || 0) > 0) dayCount++
    allRows = { books: Object.keys(readTimeBook()).length, spanDays: dayCount }
  }

  let total = 0
  let days = 0
  for (let i = 0; i < bars.length; i++) {
    total += bars[i].sec
    if (bars[i].sec > 0) days++
  }
  // 「总」这一栏的累计时长用逐本累计的那本账（日记账只留 800 天，可能被截断）
  if (tab === "all") total = Math.max(total, readTotalSeconds())
  let topIndex = -1
  let topSec = 0
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].sec > topSec) {
      topSec = bars[i].sec
      topIndex = i
    }
  }
  return {
    label: label,
    fromDay: dayStamp(from),
    toDay: dayStamp(to),
    total: total,
    days: days,
    span: span,
    prevTotal: prevTotal,
    prevName: prevName,
    bars: bars,
    topIndex: topIndex,
    unit: unit,
    allRows: allRows,
  }
}

/** yyyy-mm-dd → 那一天的 Date */
function dateOfStamp(stamp: string): Date {
  const parts = String(stamp || "").split("-")
  return new Date(Number(parts[0]) || 1970, (Number(parts[1]) || 1) - 1, Number(parts[2]) || 1)
}

type StatSel = { from: string; to: string; kind: "day" | "week" | "month" | "year" | "period" }

/** 这一屏默认高亮哪一段：周视图=当天，月视图=本周，年视图=本月，总视图=本年 */
function defaultStatSel(tab: string, bars: StatBar[]): StatSel {
  const today = new Date()
  const todayStamp = dayStamp(today)
  // 这一屏里没有今天（翻到别的周 / 月 / 年）：退化成数据最多的那一格，全空就取最后一格
  let anchor = todayStamp
  let inside = false
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].from <= todayStamp && todayStamp <= bars[i].to) inside = true
  }
  if (!inside) {
    // 翻到过去的一屏：整屏一起当默认段（「这一周 / 这一月 / 这一年」），
    // 想细看哪天就点哪根柱子
    const pFrom = bars.length > 0 ? bars[0].from : todayStamp
    const pTo = bars.length > 0 ? bars[bars.length - 1].to : todayStamp
    return { from: pFrom, to: pTo, kind: "period" }
  }
  const d = dateOfStamp(anchor)
  // 这一屏自己的边界：默认段不许跑出这一屏（比如月初那几天所在的一周会跨到上个月）
  const first = bars.length > 0 ? bars[0].from : dayStamp(d)
  const last = bars.length > 0 ? bars[bars.length - 1].to : dayStamp(d)
  const clip = (from: string, to: string) => ({ from: from < first ? first : from, to: to > last ? last : to })
  if (tab === "week") return { from: dayStamp(d), to: dayStamp(d), kind: "day" }
  if (tab === "month") {
    const ws = weekStartDay(d)
    const range = clip(dayStamp(ws), dayStamp(addDays(ws, 6)))
    return { from: range.from, to: range.to, kind: "week" }
  }
  if (tab === "year") {
    return {
      from: dayStamp(new Date(d.getFullYear(), d.getMonth(), 1)),
      to: dayStamp(new Date(d.getFullYear(), d.getMonth() + 1, 0)),
      kind: "month",
    }
  }
  return {
    from: dayStamp(new Date(d.getFullYear(), 0, 1)),
    to: dayStamp(new Date(d.getFullYear(), 11, 31)),
    kind: "year",
  }
}

/** 底下那张榜的标题：本日 / 本周 / 本月 / 今年，翻到过去就写明是哪一天哪一周 */
function statSelTitle(sel: StatSel, tab: string): string {
  const today = new Date()
  const a = dateOfStamp(sel.from)
  if (sel.kind === "period") {
    return tab === "week" ? "这一周阅读最久" : tab === "month" ? "这一月阅读最久" : tab === "year" ? "这一年阅读最久" : "累计阅读最久"
  }
  if (sel.kind === "day") {
    return sel.from === dayStamp(today) ? "本日阅读最久" : a.getMonth() + 1 + "月" + a.getDate() + "日阅读最久"
  }
  if (sel.kind === "week") {
    if (sel.from === dayStamp(weekStartDay(today))) return "本周阅读最久"
    const b = dateOfStamp(sel.to)
    return a.getMonth() + 1 + "月" + a.getDate() + "日至" + (b.getMonth() + 1) + "月" + b.getDate() + "日阅读最久"
  }
  if (sel.kind === "month") {
    if (a.getFullYear() === today.getFullYear() && a.getMonth() === today.getMonth()) return "本月阅读最久"
    return a.getFullYear() + "年" + (a.getMonth() + 1) + "月阅读最久"
  }
  return a.getFullYear() === today.getFullYear() ? "今年阅读最久" : a.getFullYear() + "年阅读最久"
}

/** 统计页里的一块玻璃小卡 */
function GlassTile({ label, value }: { label: string; value: string; key?: any }) {
  return (
    <VStack spacing={6} alignment="leading" padding={14} {...glass(rect(R.lg))} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
        {label}
      </Text>
      <Text font="title3" fontWeight="bold" foregroundStyle="label" lineLimit={1} contentTransition="numericText">
        {value}
      </Text>
    </VStack>
  )
}

/** 最大的一块数字：小时和分钟分开排，小时位更大 */
function BigDuration({ sec }: { sec: number }) {
  const hm = hourMinuteOf(sec)
  return (
    <HStack spacing={3} alignment="bottom">
      {hm.h > 0 ? (
        <>
          <Text font={44} fontWeight="bold" foregroundStyle="label" lineLimit={1} contentTransition="numericText">
            {String(hm.h)}
          </Text>
          <Text font="footnote" foregroundStyle="secondaryLabel" padding={{ bottom: 8 }}>
            小时
          </Text>
        </>
      ) : null}
      <Text
        font={44}
        fontWeight="bold"
        foregroundStyle="label"
        lineLimit={1}
        padding={{ leading: hm.h > 0 ? 4 : 0 }}
        contentTransition="numericText"
      >
        {String(hm.m)}
      </Text>
      <Text font="footnote" foregroundStyle="secondaryLabel" padding={{ bottom: 8 }}>
        分钟
      </Text>
    </HStack>
  )
}

/** 阅读统计页 */
function ReadStatsScreen({ onClose }: { onClose: () => void }) {
  usePrefs()
  // 只有「书架顶部那颗胶囊」一个入口，统一挂成二级 sheet：由外面给关闭动作，
  // 满屏出现、抓手下拉收起、不再画「完成」按钮（和书籍详情同一套约定）
  const dismiss = onClose
  const [tab, setTab] = useState<string>("week")
  const [offset, setOffset] = useState<number>(0)
  // 用户点中的那根柱子（null = 用这一屏的默认高亮：当天 / 本周 / 本月 / 本年）
  const [sel, setSel] = useState<number | null>(null)
  // 横滑是否已经认成「换页」，避免纵向滚动被当成滑动
  const swipeArmed = useRef<boolean>(false)
  // 手指正在分段控件上按住玻璃块横拖：那一次换页由它逐格做，父层的 swipePage 不要再翻一页
  const knobDrag = useRef<boolean>(false)
  // 当前 tab 的镜像：拖拽回调里拿不到最新 state，用它判断「这一格是不是已经切过去了」
  const tabRef = useRef<string>(tab)
  tabRef.current = tab

  // 换 tab 必须走 withAnimation：matchedGeometryEffect 只有在一个动画事务里才会移动玻璃，
  // 否则那块玻璃只会「瞬移」过去 —— 这就是之前怎么调都像硬切的原因。
  // 换 tab 必须在一个动画事务里改状态，下面的柱高 / 日均 / 天数才会「长过去」而不是硬切。
  // 原生分段控件自己的玻璃位移不受影响（那是系统画的），这里只管内容。
  const pickTab = (key: string) => {
    if (key === tab) return
    void withAnimation(Animation.spring({ duration: 0.32, bounce: 0.12 }), () => {
      setTab(key)
      setOffset(0)
    })
  }

  const period = useMemo(() => buildStatPeriod(tab, offset), [tab, offset])
  const bookInfo = useMemo(() => localBookInfo(), [])
  // 「阅读最久」榜点开的书籍详情（和书架点封面同一个 sheet）
  const [detailBook, setDetailBook] = useState<{ bookId: string; title: string; author: string; cover: string } | null>(null)
  // 换视图 / 翻页就清掉手选的柱子，回到默认高亮
  useEffect(() => {
    setSel(null)
  }, [tab, offset])
  // 高亮段：手点了柱子就用那根柱子自己的日期区间，否则用这一屏的默认段
  const selInfo = useMemo<StatSel>(() => {
    if (sel !== null && period.bars[sel]) {
      const bar = period.bars[sel]
      const kind: StatSel["kind"] = tab === "year" ? "month" : tab === "all" ? "year" : "day"
      return { from: bar.from, to: bar.to, kind: kind }
    }
    return defaultStatSel(tab, period.bars)
  }, [sel, tab, period.bars])
  // 阅读最久榜：「总」没手选时还是累计账，其余看选中那一段（本日 / 本周 / 本月 / 那年那天）
  const rankRows = useMemo(
    () => (tab === "all" && sel === null ? booksAllTime() : booksInRange(selInfo.from, selInfo.to)),
    [tab, sel, selInfo.from, selInfo.to]
  )
  const rankTitle = tab === "all" && sel === null ? "累计阅读最久" : statSelTitle(selInfo, tab)
  // 柱子被高亮 = 它的日期区间和选中段有交集（月视图里「本周」会是连着的六七根）
  const barSelected = (bar: StatBar) => bar.from <= selInfo.to && selInfo.from <= bar.to

  const peak = Math.max(1, period.bars.reduce((best, item) => (item.sec > best ? item.sec : best), 0))
  const avg = period.total > 0 ? Math.round(period.total / Math.max(1, period.span)) : 0
  const pct = period.prevTotal > 0 ? Math.round(((period.total - period.prevTotal) / period.prevTotal) * 100) : 0
  const compareText =
    period.prevTotal > 0
      ? "比" + period.prevName + (pct >= 0 ? " ↑" : " ↓") + Math.abs(pct) + "%"
      : period.total > 0
        ? period.prevName + "还没读"
        : ""
  // 选中那一段一共读了多少秒（高亮段里各柱子加起来；「整段」直接用 period.total）
  const selSec = useMemo(() => {
    if (selInfo.kind === "period") return period.total
    let sum = 0
    for (let i = 0; i < period.bars.length; i++) {
      const bar = period.bars[i]
      if (bar.from <= selInfo.to && selInfo.from <= bar.to) sum += bar.sec
    }
    return sum
  }, [selInfo.from, selInfo.to, selInfo.kind, period])
  const empty = period.total <= 0 && period.days <= 0

  // 左右滑换视图：向左滑 = 往后一个（周→月→年→总），向右滑 = 往前一个。
  // 用 simultaneousGesture，纵向滚动照旧；只有横向明显大于纵向才算滑动。
  const swipePage = DragGesture({ minDistance: 10 })
    .onChanged(gesture => {
      const tx = gesture.translation.width
      const ty = gesture.translation.height
      if (Math.abs(tx) < 14) return
      if (Math.abs(tx) < Math.abs(ty) * 1.4) return
      swipeArmed.current = true
    })
    .onEnded(gesture => {
      if (!swipeArmed.current) {
        knobDrag.current = false
        return
      }
      swipeArmed.current = false
      // 刚才是在分段控件上按住玻璃块拖的：换页已经由那边逐格做掉了，这里不再翻一页
      if (knobDrag.current) {
        knobDrag.current = false
        return
      }
      const tx = gesture.translation.width
      if (Math.abs(tx) < 44) return
      const list = STATS_TABS
      let index = 0
      for (let i = 0; i < list.length; i++) if (list[i].key === tab) index = i
      const next = tx < 0 ? index + 1 : index - 1
      if (next < 0 || next >= list.length) return
      pickTab(list[next].key)
    })

  const detailSheet = detailBook ? (
    <BookModal
      bookId={detailBook.bookId}
      seed={{
        id: detailBook.bookId,
        title: detailBook.title,
        author: detailBook.author,
        status: "",
        intro: "",
        latest: "",
        latestUrl: "",
        cover: detailBook.cover,
      }}
      onClose={() => setDetailBook(null)}
    />
  ) : (
    <Rectangle fill="clear" />
  )

  return (
    <ZStack
      alignment="top"
      navigationTitle="我的阅读"
      navigationBarTitleDisplayMode="inline"
      presentationDragIndicator="hidden"
      toolbarVisibility="hidden"
      sheet={{
        isPresented: detailBook !== null,
        onChanged: (v: boolean) => {
          if (!v) setDetailBook(null)
        },
        content: detailSheet,
      }}
    >
      <PageBackground />
      {/* 左右滑换周期挂在这一层 —— 它是滚动容器的**父层**，不是一个祖先的旁系：
          ScrollView 自己在里面吞纵向 pan，横向留给这里，两者互不抢。只有手势挂在滚动内容里
          才会出现「有时候整页滑不动」。 */}
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        simultaneousGesture={swipePage}
      >
        {/* 抓手带 + 标题：拖拽必须挂在这条不滚动的带上，挂 ZStack 上会被下面的 ScrollView 吃掉
            （和书籍详情、章节目录抽屉同一个坑）。松手按位移 / 速度 / 预测位移判要不要收。 */}
        <HStack
          spacing={0}
          frame={{ maxWidth: "infinity", height: 26 }}
          padding={{ top: 8 }}
          contentShape="rect"
          onDragGesture={swipeDownClose(dismiss)}
        >
          <VStack frame={{ width: 36, height: 5 }} background={cssColor("rgba(60,60,67,0.32)")} clipShape={capsule()} />
        </HStack>
        {/* 标题这条也挂一份（命中区更宽）：它和上面父层注册的是同一条 swipePage，
            `swipeArmed` 保证一次手势只翻一格，不会翻两次。 */}
        <HStack
          frame={{ maxWidth: "infinity", height: 34 }}
          spacing={0}
          contentShape="rect"
          simultaneousGesture={swipePage}
        >
          <Text font="headline" fontWeight="semibold" foregroundStyle="label">
            我的阅读
          </Text>
        </HStack>
      {/* 宽度在滚动区外面量一次：横轴和分段控件都要用，滚动区里则一个 GeometryReader 都不放
          （滚动区内容只要有"要求无限尺寸"的子视图，整块高度会被量成视口高，就会「上下滑不动」）。 */}
      <GeometryReader frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        {(box: any) => {
          const bs = box && box.size ? box.size : { width: 0, height: 0 }
          const colW = Math.max(1, Number(bs.width) || 0)
          const colH = Math.max(1, Number(bs.height) || 0)
          // 这一列左右各 16 是页面边距；卡片自己还有 14 的内边距，图表可用宽度再减 28
          const segW = Math.max(1, colW - 32)
          const chartW = Math.max(1, segW - 28)
          const n = Math.max(1, period.bars.length)
          // 和柱状那一行同一个排法（等宽 + 6pt 间距），才算得出每根柱子的正中间
          const barW = Math.max(1, (chartW - (n - 1) * 6) / n)
          // 首尾两格的中心几乎贴着卡片边，夹回 6pt 内，免得「1」和「30」被卡片边切掉
          const labelX = (i: number) => Math.min(chartW - 6, Math.max(6, i * (barW + 6) + barW / 2))
          return (
          <ScrollView frame={{ width: colW, height: colH }}>
            <VStack
              spacing={16}
              padding={{ top: 14, horizontal: 16, bottom: 32 }}
              frame={{ maxWidth: "infinity" }}
            >
              {/* 周 / 月 / 年 / 总：系统原生分段控件（点按切换；iOS 自带液态玻璃滑块，换项由系统动画自己滑）。
                  宽度用滚动区外面量好的 segW 撑满 —— 原先靠一个 GeometryReader 撑宽，那东西要求无限尺寸，
                  会把这页内容高度量成和视口一样高，上下就滑不动。

                  另外支持「按住玻璃块横向拖，按手指落在第几格逐格切过去」（系统 tab 栏那种手感）：
                  四格等分，x → 序号直接除；纵向为主的拖动一律不管，交给下面的 ScrollView，
                  所以 minDistance 给到 8、还要求横向明显大于纵向才认。 */}
              <HStack
                spacing={0}
                frame={{ width: segW, height: 32 }}
                padding={{ top: 2 }}
                contentShape="rect"
                simultaneousGesture={DragGesture({ minDistance: 8, coordinateSpace: "local" })
                  .onChanged((d: any) => {
                    const tx = Number(d && d.translation ? d.translation.width : 0)
                    const ty = Number(d && d.translation ? d.translation.height : 0)
                    if (Math.abs(tx) < 10) return
                    if (Math.abs(tx) < Math.abs(ty) * 1.2) return
                    knobDrag.current = true
                    const slot = segW / STATS_TABS.length
                    const at = Math.floor(Number(d && d.location ? d.location.x : 0) / slot)
                    const key = STATS_TABS[Math.max(0, Math.min(STATS_TABS.length - 1, at))].key
                    if (key !== tabRef.current) pickTab(key)
                  })
                  .onEnded(() => {
                    // 松手后晚一帧再放开，等父层 swipePage 的 onEnded 先跑完
                    setTimeout(() => {
                      knobDrag.current = false
                    }, 60)
                  })}
              >
                <Picker
                  label={<Text font="footnote">阅读周期</Text>}
                  value={tab}
                  onChanged={(v: any) => pickTab(String(v))}
                  pickerStyle="segmented"
                >
                  <Text tag="week">周</Text>
                  <Text tag="month">月</Text>
                  <Text tag="year">年</Text>
                  <Text tag="all">总</Text>
                </Picker>
              </HStack>

              {/* 期间 + 左右翻：和上面的分段控件隔开一段（16 间距 + 这一行自己再留 8pt），
                  文字用 footnote / 次要色，位置靠左；两个按钮 34 见方、靠右，和文字同一条中线。 */}
              <HStack spacing={10} alignment="center" frame={{ maxWidth: "infinity", height: 34 }} padding={{ top: 10 }}>
                <Text font="footnote" fontWeight="medium" foregroundStyle="secondaryLabel" lineLimit={1}>
                  {period.label}
                </Text>
                <Spacer />
                <Button buttonStyle="plain" action={tap(() => setOffset(offset - 1))} accessibilityLabel="上一期">
                  <HStack frame={{ width: 34, height: 34 }} contentShape={capsule()} glassEffect={glassTouch()} alignment="center">
                    <Image systemName="chevron.left" font="caption2" fontWeight="semibold" foregroundStyle="label" />
                  </HStack>
                </Button>
                <Button
                  buttonStyle="plain"
                  disabled={offset >= 0}
                  action={tap(() => {
                    if (offset < 0) setOffset(offset + 1)
                  })}
                  accessibilityLabel="下一期"
                >
                  <HStack
                    frame={{ width: 34, height: 34 }}
                    contentShape={capsule()}
                    glassEffect={glassTouch()}
                    alignment="center"
                    opacity={offset >= 0 ? 0.35 : 1}
                  >
                    <Image systemName="chevron.right" font="caption2" fontWeight="semibold" foregroundStyle="label" />
                  </HStack>
                </Button>
              </HStack>

              {/* 大号时长 + 日均 / 环比 */}
              <VStack spacing={6} alignment="leading" padding={{ top: 4, bottom: 2 }} frame={{ maxWidth: "infinity" }}>
                <BigDuration sec={period.total} />
                <Text font="footnote" foregroundStyle="tertiaryLabel" lineLimit={1}>
                  {(period.days > 0 ? "日均阅读 " + shortSpanText(avg) : "这一期还没读") + (compareText ? " · " + compareText : "")}
                </Text>
              </VStack>

              {/* 阅读天数 / 读过几本 */}
              <HStack spacing={10} alignment="top" frame={{ maxWidth: "infinity" }}>
                <GlassTile label="阅读天数" value={period.days + " 天"} />
                {tab === "all" && period.allRows ? (
                  <GlassTile label="读过" value={period.allRows.books + " 本"} />
                ) : (
                  <GlassTile label="日均阅读" value={avg > 0 ? shortSpanText(avg) : "—"} />
                )}
              </HStack>

              {/* 阅读时长分布 */}
              <VStack spacing={10} padding={14} {...glass(rect(R.xl))} frame={{ maxWidth: "infinity" }}>
                <HStack spacing={8} alignment="center" frame={{ maxWidth: "infinity" }}>
                  <Text font="footnote" fontWeight="medium" foregroundStyle="label">
                    阅读时长分布
                  </Text>
                  <Spacer />
                  <Text font="caption2" foregroundStyle="tertiaryLabel" lineLimit={1}>
                    {"峰值 " + shortSpanText(peak)}
                  </Text>
                </HStack>

                {/* 柱状图：高亮的是「当日 / 本周 / 本月」，点任意一根就切到那一段，
                    下面的榜跟着换成那一段的书 */}
                <HStack spacing={6} alignment="bottom" frame={{ height: 132, maxWidth: "infinity" }}>
                  {period.bars.map((item, index) => (
                    <VStack
                      key={"bar:" + index}
                      spacing={0}
                      alignment="center"
                      frame={{ maxWidth: "infinity", height: 132 }}
                      contentShape="rect"
                      onTapGesture={() => {
                        tapHaptic()
                        setSel(sel === index ? null : index)
                      }}
                    >
                      <Spacer />
                      <Rectangle
                        fill={accentColor()}
                        opacity={item.sec <= 0 ? 0 : barSelected(item) ? 1 : 0.4}
                        frame={{
                          maxWidth: "infinity",
                          height: item.sec > 0 ? Math.max(3, Math.round(126 * (item.sec / peak))) : 0,
                        }}
                        clipShape={capsule()}
                        animation={{
                          animation: Animation.easeOut(0.35),
                          value: tab + ":" + offset + ":" + (sel === null ? -1 : sel),
                        }}
                      />
                    </VStack>
                  ))}
                </HStack>

                {/* 横轴：按比例「定位」到每根柱子的正中间（不按格子排版）。
                    日期塞进 1/31 宽的小格子里时，两位数（10 / 15 / 20…）会被截成「1）」「2」，
                    用 position 放在理想坐标上，文字就按自己需要的宽度显示，不再截断。
                    宽度由滚动区外面的 GeometryReader 量好传进来 —— 滚动区里一个 GeometryReader 都不放。 */}
                <ZStack alignment="topLeading" frame={{ width: chartW, height: 16 }}>
                  {period.bars.map((item, index) =>
                    item.show ? (
                      <Text
                        key={"lab:" + index}
                        font="caption2"
                        foregroundStyle={barSelected(item) ? "secondaryLabel" : "tertiaryLabel"}
                        lineLimit={1}
                        position={{ x: labelX(index), y: 8 }}
                      >
                        {item.label}
                      </Text>
                    ) : null
                  )}
                </ZStack>

                {empty ? (
                  <Text font="caption2" foregroundStyle="tertiaryLabel" padding={{ top: 2 }}>
                    这一期还没有阅读记录
                  </Text>
                ) : null}
              </VStack>

              {/* 当前高亮的那一段（本日 / 本周 / 本月，或点中的某一天）一共读了多少 */}
              {selSec > 0 ? (
                <HStack spacing={8} alignment="center" padding={12} {...glass(capsule())} frame={{ maxWidth: "infinity" }}>
                  <Image systemName="flame.fill" font="caption2" fontWeight="semibold" foregroundStyle={accentColor()} />
                  <Text font="footnote" fontWeight="medium" foregroundStyle="label" lineLimit={1} frame={{ maxWidth: "infinity" }}>
                    {statSelTitle(selInfo, tab).replace("阅读最久", "") + " · " + shortSpanText(selSec)}
                  </Text>
                </HStack>
              ) : null}

              {/* 阅读最久：周 / 月 / 年 / 总 都列同一张榜，按这一段时间里的阅读时长倒序，不限本数 */}
              {rankRows.length > 0 ? (
                <VStack spacing={12} padding={14} {...glass(rect(R.xl))} frame={{ maxWidth: "infinity" }}>
                  <Text font="footnote" fontWeight="medium" foregroundStyle="label">
                    {rankTitle}
                  </Text>
                  {rankRows.map((row, index) => {
                    const info = bookInfo[row.bookId] || { title: "", author: "", cover: "" }
                    const bookTitleOfRow = info.title || "这本书"
                    return (
                      <HStack
                        key={"rank:" + row.bookId}
                        spacing={12}
                        alignment="center"
                        frame={{ maxWidth: "infinity" }}
                        contentShape="rect"
                        onTapGesture={() => {
                          tapHaptic()
                          setDetailBook({
                            bookId: row.bookId,
                            title: info.title,
                            author: info.author,
                            cover: info.cover,
                          })
                        }}
                      >
                        <Text
                          font="caption2"
                          foregroundStyle="tertiaryLabel"
                          frame={{ width: 18, alignment: "trailing" }}
                          monospacedDigit={true}
                        >
                          {String(index + 1)}
                        </Text>
                        {/* key 按 bookId 绑定 + 传作者：列表重排不残留上一本书的封面图，
                            缺封面去起点索引找同名书时也按作者校验，不串同名不同作者的封面 */}
                        <Cover
                          key={"rank-cover:" + row.bookId}
                          title={bookTitleOfRow}
                          author={info.author}
                          width={40}
                          height={56}
                          url={info.cover}
                        />
                        <VStack spacing={4} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
                          <Text font="subheadline" fontWeight="semibold" foregroundStyle="label" lineLimit={2}>
                            {bookTitleOfRow}
                          </Text>
                          <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
                            {"已经阅读 " + shortSpanText(row.sec)}
                          </Text>
                        </VStack>
                        <Image systemName="chevron.right" font="caption2" fontWeight="semibold" foregroundStyle="tertiaryLabel" />
                      </HStack>
                    )
                  })}
                </VStack>
              ) : null}
            </VStack>
          </ScrollView>
          )
        }}
      </GeometryReader>
      </VStack>
    </ZStack>
  )
}

/** 阅读统计的二级 sheet：满屏出现、没有「完成」按钮、抓手下拉收起 */
function ReadStatsSheet({ onClose }: { onClose: () => void }) {
  return (
    <NavigationStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      presentationDetents={["large"]}
      presentationDragIndicator="hidden"
      presentationCornerRadius={24}
    >
      <ReadStatsScreen onClose={onClose} />
    </NavigationStack>
  )
}

function ReadingSettingsSheet({ prefs, onChange }: { prefs: Prefs; onChange: (patch: Partial<Prefs>) => void }) {
  /* 分组：排版（字号/行距/段距/边距/缩进）→ 正文字体 → 进度条 → 内容（关键词屏蔽）→ 背景。
   * 以前正文字体那组把「关键词屏蔽」当 footer 塞在一起，看着像字体的一部分，这里拆开独立成组。 */
  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      environments={{ colorScheme: "dark" }}
      preferredColorScheme="dark"
      presentationBackground={SHEET_BG}
      ignoresSafeArea={{ edges: "bottom" }}
      presentationDetents={["medium"]}
      presentationContentInteraction="scrolls"
      presentationDragIndicator="visible"
    >
      <PageBackground veil={SHEET_VEIL} />
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      <Text font="headline" fontWeight="bold" foregroundStyle="label" frame={{ maxWidth: "infinity", alignment: "leading" }} padding={{ top: 18, horizontal: 20, bottom: 6 }}>
        阅读设置
      </Text>

      <Form scrollContentBackground="hidden">
        <Section title="排版">
          <Stepper
            listRowBackground={<Rectangle fill="rgba(255,255,255,0.06)" />}
            listRowSeparator="hidden"
            onIncrement={() => onChange({ fontSize: prefs.fontSize + 1 })}
            onDecrement={() => onChange({ fontSize: prefs.fontSize - 1 })}
          >
            <HStack spacing={12} alignment="center">
              <Text foregroundStyle="label">字号</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
                {prefs.fontSize}
              </Text>
            </HStack>
          </Stepper>
          <Stepper
            listRowBackground={<Rectangle fill="rgba(255,255,255,0.06)" />}
            listRowSeparator="hidden"
            onIncrement={() => onChange({ lineHeight: prefs.lineHeight + 1 })}
            onDecrement={() => onChange({ lineHeight: prefs.lineHeight - 1 })}
          >
            <HStack spacing={12} alignment="center">
              <Text foregroundStyle="label">行距</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
                {prefs.lineHeight}
              </Text>
            </HStack>
          </Stepper>
          <Stepper
            listRowBackground={<Rectangle fill="rgba(255,255,255,0.06)" />}
            listRowSeparator="hidden"
            onIncrement={() => onChange({ paraSpacing: prefs.paraSpacing + 1 })}
            onDecrement={() => onChange({ paraSpacing: prefs.paraSpacing - 1 })}
          >
            <HStack spacing={12} alignment="center">
              <Text foregroundStyle="label">段间距</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
                {prefs.paraSpacing}
              </Text>
            </HStack>
          </Stepper>
          <Stepper
            listRowBackground={<Rectangle fill="rgba(255,255,255,0.06)" />}
            listRowSeparator="hidden"
            onIncrement={() => onChange({ margin: prefs.margin + 2 })}
            onDecrement={() => onChange({ margin: prefs.margin - 2 })}
          >
            <HStack spacing={12} alignment="center">
              <Text foregroundStyle="label">页边距</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
                {prefs.margin}
              </Text>
            </HStack>
          </Stepper>
          <Toggle
            title="段首缩进"
            value={prefs.indent}
            onChanged={value => {
              tapHaptic()
              onChange({ indent: value })
            }}
            tint={accentColor()}
            listRowBackground={<Rectangle fill="rgba(255,255,255,0.06)" />}
            listRowSeparator="hidden"
          />
        </Section>

        <FontSection value={prefs.fontKey} onChange={onChange} />

        <Section title="进度条">
          <Toggle
            title="显示本章进度条"
            value={prefs.barShow}
            onChanged={value => {
              tapHaptic()
              onChange({ barShow: value })
            }}
            tint={accentColor()}
            listRowBackground={<Rectangle fill="rgba(255,255,255,0.06)" />}
            listRowSeparator="hidden"
          />
        </Section>

        <Section title="内容">
          <BlockWordsRow count={(prefs.blockWords || []).length} onOpen={openBlockWords} glassRow={true} />
        </Section>

        <Section title="背景">
          <HStack spacing={7} alignment="center" frame={{ maxWidth: "infinity" }} padding={{ vertical: 6 }} listRowBackground={<Rectangle fill="rgba(255,255,255,0.06)" />} listRowSeparator="hidden">
            {THEMES.map(item => (
              <ThemeSwatch
                key={item.key}
                theme={item}
                selected={item.key === prefs.themeKey}
                onTap={() => onChange({ themeKey: item.key })}
              />
            ))}
            <PaletteDot
              label="背景"
              value={themeFor(prefs.themeKey).bg}
              onPick={color => onChange({ themeKey: color })}
            />
          </HStack>
        </Section>
      </Form>
      </VStack>
    </ZStack>
  )
}

/* ==========================================================================
 * 十四、搜索 / 书架（收藏 + 最近）
 * ========================================================================== */

function readRecent(): Recent[] {
  const raw = Storage.get<Recent[]>("recent")
  if (!raw || !Array.isArray(raw)) return []
  const out: Recent[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]
    // 只有书名、还没读过的也留着（点开过详情就算「最近」）
    if (item && item.bookId && item.bookTitle) out.push(item)
  }
  return out
}

/* 搜索只留 Tab 栏里那一个：任何页面调 requestSearchTab(word?)，切到 Tab 3 并把词递进去 */
let tabSelectionRef: any = null
let searchWordListener: ((word: string) => void) | null = null
let pendingSearchWord = ""

function requestSearchTab(word?: string): void {
  const text = (word || "").trim()
  const listener = searchWordListener
  if (text) {
    if (listener) listener(text)
    else pendingSearchWord = text
  }
  if (tabSelectionRef) tabSelectionRef.setValue(4)
}

function setSearchWordListener(fn: ((word: string) => void) | null): void {
  searchWordListener = fn
  if (fn && pendingSearchWord) {
    const text = pendingSearchWord
    pendingSearchWord = ""
    fn(text)
  }
}

/* 离开搜索 Tab 时通知搜索页清空（不能在搜索页挂 onDisappear：
   从结果里点开书籍详情也会触发它，回来就空了） */
let searchLeftListener: (() => void) | null = null

function setSearchLeftListener(fn: (() => void) | null): void {
  searchLeftListener = fn
}

function notifySearchLeft(): void {
  if (searchLeftListener) searchLeftListener()
}

function SearchScreen() {
  // 订阅偏好：结果行里的连载状态跟着统一色走
  usePrefs()
  const [kw, setKw] = useState<string>("")
  const [busy, setBusy] = useState<boolean>(false)
  const [items, setItems] = useState<SearchItem[]>([])
  const [error, setError] = useState<string>("")
  const [ran, setRan] = useState<boolean>(false)
  // 书籍详情统一走大 sheet（和书架点封面同一个 BookModal），不再推页
  const [detailSeed, setDetailSeed] = useState<RankItem | null>(null)
  // 搜索框交回系统（navigationBarDrawer），这里只管它显不显示
  const [searchShown, setSearchShown] = useState<boolean>(true)
  // 收起搜索（点系统搜索框的取消 / 离开这一页）就把词和结果清干净，
  // 免得从月票榜跳进来搜完、关掉再进还留着上一次的结果
  const resetSearch = () => {
    setKw("")
    setRan(false)
    setItems([])
    setError("")
    setBusy(false)
  }

  const run = async (word: string) => {
    const q = (word || "").trim()
    if (!q || busy) return
    setKw(q)
    setBusy(true)
    setRan(true)
    setError("")
    setItems([])
    try {
      const list = await getSearch(q)
      setItems(list)
    } catch (e) {
      setError(msgOf(e))
    } finally {
      setBusy(false)
    }
  }

  // 别的页面（起点月票榜 / 畅销榜的卡片）递词进来：切到本 Tab 就开始搜
  useEffect(() => {
    setSearchWordListener(word => {
      setKw(word)
      void run(word)
    })
    setSearchLeftListener(resetSearch)
    return () => {
      setSearchWordListener(null)
      setSearchLeftListener(null)
    }
  }, [])

  return (
    <ZStack
      alignment="top"
      navigationTitle="搜索"
      navigationBarTitleDisplayMode="inline"
      sheet={{
        isPresented: detailSeed !== null,
        onChanged: (v: boolean) => {
          if (!v) setDetailSeed(null)
        },
        content: detailSeed ? (
          <BookModal bookId={detailSeed.id} seed={detailSeed} onClose={() => setDetailSeed(null)} />
        ) : (
          <Rectangle fill="clear" />
        ),
      }}
    >
      <PageBackground />
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        searchable={{
          value: kw,
          onChanged: setKw,
          prompt: "搜书名 / 作者",
          placement: "navigationBarDrawerAlwaysDisplay" as const,
          presented: {
            value: searchShown,
            onChanged: (value: boolean) => {
              setSearchShown(value)
              if (!value) resetSearch()
            },
          },
        }}
        onSubmit={{ triggers: "search" as const, action: () => run(kw) }}
      >

        {/* 没搜之前整页只有这一块提示，居中放，不跟任何列表挤在一起 */}
        {!ran ? (
          <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
            <VStack spacing={10} padding={{ horizontal: 32 }} frame={{ maxWidth: "infinity" }}>
              <Image systemName="magnifyingglass" font="largeTitle" foregroundStyle="tertiaryLabel" />
              <Text font="headline" foregroundStyle="secondaryLabel">
                搜一本书
              </Text>
              <Text font="footnote" foregroundStyle="tertiaryLabel" multilineTextAlignment="center">
                输入书名或作者，按键盘上的「搜索」
              </Text>
            </VStack>
          </ZStack>
        ) : null}

        {ran ? (
        <ScrollView>
          <VStack spacing={10} padding={{ horizontal: 16, top: 16, bottom: 40 }}>
            {busy ? <LoadingBlock text="正在站内搜索…" /> : null}
            {!busy && error ? <ErrorBlock message={error} onRetry={() => run(kw)} /> : null}
            {!busy && !error && items.length === 0 ? (
              <EmptyBlock icon="magnifyingglass" title="没搜到" hint="换个书名或作者的片段试试" />
            ) : null}

            {items.map((item, index) => (
              <Button
                key={item.id + ":" + index}
                buttonStyle="plain"
                action={tap(() =>
                  setDetailSeed({
                    id: item.id,
                    title: item.title,
                    author: item.author,
                    status: item.status,
                    cat: item.cat,
                    intro: item.intro,
                    latest: item.latest,
                    latestUrl: "",
                    cover: item.cover,
                  })
                )}
              >
                <RankRow
                  item={{
                    id: item.id,
                    title: item.title,
                    author: item.author,
                    status: statusWord(item.status),
                    cat: item.cat,
                    intro: item.intro,
                    latest: item.latest,
                    latestUrl: "",
                    cover: item.cover,
                  }}
                  rank={0}
                />
              </Button>
            ))}
          </VStack>
        </ScrollView>
        ) : null}
      </VStack>
    </ZStack>
  )
}

/** 左滑露出删除按钮的行（ScrollView 里也能用，不依赖 List） */
/* ---- 自绘取色页：点圆点一步直达，三条 HSB 滑杆 + 十六进制输入，改一点立刻生效 ---- */

function hsvFromHex(hex: string): { h: number; s: number; v: number } {
  const c = parseColor(hex)
  if (!c) return { h: 24, s: 0.94, v: 0.71 }
  const r = c.r / 255
  const g = c.g / 255
  const b = c.b / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h = h * 60
    if (h < 0) h += 360
  }
  return { h: h, s: max <= 0 ? 0 : d / max, v: max }
}

function hexFromHsv(h: number, s: number, v: number): string {
  const hh = ((h % 360) + 360) % 360
  const ss = Math.max(0, Math.min(1, s))
  const vv = Math.max(0, Math.min(1, v))
  const c = vv * ss
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1))
  const m = vv - c
  let r = 0
  let g = 0
  let b = 0
  if (hh < 60) {
    r = c
    g = x
  } else if (hh < 120) {
    r = x
    g = c
  } else if (hh < 180) {
    g = c
    b = x
  } else if (hh < 240) {
    g = x
    b = c
  } else if (hh < 300) {
    r = x
    b = c
  } else {
    r = c
    b = x
  }
  const part = (n: number) => {
    const t = Math.max(0, Math.min(255, Math.round((n + m) * 255))).toString(16)
    return t.length === 1 ? "0" + t : t
  }
  return "#" + part(r) + part(g) + part(b)
}

function ColorSliderRow({
  name,
  value,
  min,
  max,
  unit,
  onValue,
}: {
  name: string
  value: number
  min: number
  max: number
  unit: string
  onValue: (value: number) => void
}) {
  return (
    <HStack spacing={10} alignment="center" frame={{ maxWidth: "infinity" }}>
      <Text font="caption" foregroundStyle="secondaryLabel" frame={{ width: 46, alignment: "leading" }}>
        {name}
      </Text>
      <Slider
        min={min}
        max={max}
        step={1}
        value={value}
        onChanged={next => onValue(Math.round(next))}
        accessibilityLabel={name}
        frame={{ maxWidth: "infinity" }}
      />
      <Text
        font="caption2"
        foregroundStyle="secondaryLabel"
        monospacedDigit={true}
        frame={{ width: 38, alignment: "trailing" }}
      >
        {Math.round(value) + unit}
      </Text>
    </HStack>
  )
}

/** 自定义颜色的常用色板：45 个。按色相环绕一圈再补中性色，浮窗里铺满五行 */
const COLOR_PRESETS: string[] = [
  // 红
  "#B63A30",
  "#D0453A",
  "#E2726A",
  "#C2456F",
  "#B8447E",
  // 橙黄
  "#B4530A",
  "#D9822B",
  "#E9963F",
  "#E3A62F",
  "#C9B037",
  // 绿
  "#6E8F2E",
  "#8FA33A",
  "#3C8A4A",
  "#2E7A55",
  "#1F6F5C",
  // 青蓝
  "#2F8F7A",
  "#2F8FA6",
  "#2A7FB0",
  "#2F6BD8",
  "#3F52B5",
  // 紫粉
  "#4A63D0",
  "#5A47B0",
  "#6B4CA8",
  "#8A4FA6",
  "#9B4C9B",
  // 棕
  "#8C3A2B",
  "#B0703C",
  "#7A4B33",
  "#6B4A3A",
  "#8A6A4F",
  // 冷灰
  "#4A5A6A",
  "#5B6773",
  "#6E7681",
  "#8C98A6",
  "#3B3F46",
  // 中性
  "#4A4A52",
  "#2B2B31",
  "#111114",
  "#7A7A82",
  "#A8A8B0",
  "#C8C6C2",
  "#D8D6D2",
  "#E7E5E1",
  "#F2F1EE",
  "#FFFFFF",
]

function ColorPickPage({
  label,
  initial,
  onPick,
  onDone,
}: {
  label: string
  initial: string
  onPick: (color: string) => void
  onDone: () => void
}) {
  const start = useMemo(() => hsvFromHex(initial), [])
  const [hue, setHue] = useState<number>(Math.round(start.h))
  const [sat, setSat] = useState<number>(Math.round(start.s * 100))
  const [bri, setBri] = useState<number>(Math.round(start.v * 100))
  const [text, setText] = useState<string>(toHexColor(initial) || "#B4530A")

  const push = (nh: number, ns: number, nb: number) => {
    const next = hexFromHsv(nh, ns / 100, nb / 100)
    setText(next)
    onPick(next)
  }

  const setHueOnly = (value: number) => {
    setHue(value)
    push(value, sat, bri)
  }
  const setSatOnly = (value: number) => {
    setSat(value)
    push(hue, value, bri)
  }
  const setBriOnly = (value: number) => {
    setBri(value)
    push(hue, sat, value)
  }

  const setFromHex = (raw: string) => {
    const clean = String(raw || "").trim()
    setText(clean)
    const ok = /^#?[0-9a-fA-F]{6}$/.test(clean)
    if (!ok) return
    const hex = "#" + clean.replace("#", "").toLowerCase()
    const hsv = hsvFromHex(hex)
    setHue(Math.round(hsv.h))
    setSat(Math.round(hsv.s * 100))
    setBri(Math.round(hsv.v * 100))
    setText(hex)
    onPick(hex)
  }

  // 常用色板：一下把三条滑杆同步过去，省得手动拖
  const applyPreset = (item: string) => {
    const hsv = hsvFromHex(item)
    setHue(Math.round(hsv.h))
    setSat(Math.round(hsv.s * 100))
    setBri(Math.round(hsv.v * 100))
    setText(item)
    onPick(item)
  }

  return (
    <ZStack
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "top" }}
      environments={{ colorScheme: "dark" }}
      preferredColorScheme="dark"
      presentationBackground={SHEET_BG}
      presentationDetents={[0.62, "large"]}
      presentationDragIndicator="visible"
      presentationCornerRadius={24}
    >
      {/* 这一页以前完全没设 presentationBackground：浮窗是透明的，
          于是下面那层「阅读设置」透上来，收起/展开时下半屏还会闪一下。
          现在整页自有底色 + 同一张模糊封面，就是一层一层叠上去。 */}
      <PageBackground veil={SHEET_VEIL} />
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "top" }}>
      {/* 靠 ScrollView 撑满 + alignment top：内容永远从浮窗左上角起排，
          色块多加几行也不会把标题挤到中间去 */}
      <ScrollView>
        <VStack spacing={12} padding={{ top: 16, horizontal: 20, bottom: 18 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <HStack spacing={10} alignment="center" frame={{ maxWidth: "infinity" }}>
            <Text font="headline" fontWeight="semibold" foregroundStyle="label" frame={{ maxWidth: "infinity", alignment: "leading" }}>
              {"自定义" + label}
            </Text>
            <Button buttonStyle="plain" action={tap(onDone)} accessibilityLabel="完成">
              <Text font="subheadline" fontWeight="semibold" foregroundStyle={accentColor()}>
                完成
              </Text>
            </Button>
          </HStack>

          <HStack spacing={12} alignment="center" frame={{ maxWidth: "infinity" }}>
            <RoundedRectangle
              cornerRadius={16}
              fill={cssColor(text)}
              stroke={{ shapeStyle: CARD_EDGE, strokeStyle: { lineWidth: 1 } }}
              frame={{ width: 58, height: 58 }}
            />
            <VStack alignment="leading" spacing={3}>
              <Text font="caption2" foregroundStyle="secondaryLabel">
                当前颜色 · 实时生效
              </Text>
              <Text font="subheadline" fontWeight="semibold" monospaced={true} foregroundStyle="label">
                {text.toUpperCase()}
              </Text>
            </VStack>
            <Spacer />
          </HStack>

          <VStack spacing={10} alignment="leading" frame={{ maxWidth: "infinity" }}>
            <ColorSliderRow name="色相" value={hue} min={0} max={360} unit="°" onValue={setHueOnly} />
            <ColorSliderRow name="饱和度" value={sat} min={0} max={100} unit="%" onValue={setSatOnly} />
            <ColorSliderRow name="亮度" value={bri} min={0} max={100} unit="%" onValue={setBriOnly} />
          </VStack>

          <HStack spacing={10} alignment="center" frame={{ maxWidth: "infinity" }}>
            <Text font="caption" foregroundStyle="secondaryLabel" frame={{ width: 46, alignment: "leading" }}>
              十六进制
            </Text>
            <TextField
              title="#RRGGBB"
              value={text}
              onChanged={setFromHex}
              textFieldStyle="roundedBorder"
              frame={{ maxWidth: "infinity" }}
            />
          </HStack>

          <VStack spacing={8} alignment="leading" frame={{ maxWidth: "infinity" }}>
            <Text font="caption" foregroundStyle="secondaryLabel">
              常用色
            </Text>
            <WrapRow>
              {COLOR_PRESETS.map(item => {
                const picked = item.toLowerCase() === text.toLowerCase()
                return (
                  <Button key={item} buttonStyle="plain" action={tap(() => applyPreset(item))} accessibilityLabel={item}>
                    <ZStack frame={{ width: 36, height: 36 }}>
                      <RoundedRectangle cornerRadius={11} fill={cssColor(item)} frame={{ width: 36, height: 36 }} />
                      <RoundedRectangle
                        cornerRadius={11}
                        stroke={{
                          shapeStyle: picked ? accentColor() : CARD_EDGE,
                          strokeStyle: { lineWidth: picked ? 2.5 : 1 },
                        }}
                        frame={{ width: 36, height: 36 }}
                        allowsHitTesting={false}
                      />
                      {picked ? (
                        <Image systemName="checkmark" font="caption2" fontWeight="bold" foregroundStyle="#FFFFFF" />
                      ) : null}
                    </ZStack>
                  </Button>
                )
              })}
            </WrapRow>
          </VStack>
        </VStack>
      </ScrollView>
      </VStack>
    </ZStack>
  )
}

/** 调色盘：同款圆点，点开直接进自绘取色页（不再走系统 ColorPicker 的二级弹窗） */
function PaletteDot({
  label,
  value,
  onPick,
}: {
  key?: any
  label: string
  value: string
  onPick: (color: string) => void
}) {
  const [open, setOpen] = useState<boolean>(false)
  const custom = isCustomColor(value)
  const tone = custom ? value : "#E7E5E1"
  return (
    <Button
      buttonStyle="plain"
      action={tap(() => setOpen(true))}
      accessibilityLabel={"自定义" + label}
      sheet={{
        isPresented: open,
        onChanged: setOpen,
        content: (
          <ColorPickPage
            label={label}
            initial={tone}
            onPick={color => onPick(color)}
            onDone={() => setOpen(false)}
          />
        ),
      }}
    >
      <VStack spacing={5} alignment="center">
        <ZStack frame={{ width: DOT, height: DOT }}>
          <Rectangle fill={cssColor(tone)} frame={{ width: 30, height: 30 }} clipShape={capsule()} />
          <RoundedRectangle cornerRadius={9} fill="rgba(255,255,255,0.94)" frame={{ width: 19, height: 19 }} />
          <Image systemName="eyedropper" font="caption2" fontWeight="semibold" foregroundStyle="#111114" />
          <RoundedRectangle
            cornerRadius={DOT / 2}
            stroke={{
              shapeStyle: custom ? accentColor() : CARD_EDGE,
              strokeStyle: { lineWidth: custom ? 2 : 1 },
            }}
            frame={{ width: DOT, height: DOT }}
            allowsHitTesting={false}
          />
        </ZStack>
        <Text font="caption2" fontWeight={custom ? "semibold" : "regular"} foregroundStyle={custom ? accentColor() : "tertiaryLabel"} lineLimit={1}>
          自定义
        </Text>
      </VStack>
    </Button>
  )
}

/** 书架卡片：版式和榜单（首页）的卡片完全一套 —— 同尺寸书封、作者·连载状态、两行简介，最下一行是「最近阅读 xxx章」 */
function ShelfRow({
  title,
  author,
  status,
  cat,
  intro,
  latest,
  cover,
  readText,
  onCoverTap,
  newCount,
}: {
  title: string
  author?: string
  status?: string
  cat?: string
  intro?: string
  latest?: string
  cover?: string
  /** 追更标记：有几章新更新，0 / 不传不显示 */
  newCount?: number
  /** 右上角的累计阅读时长，空串 / 不传就不显示 */
  readText?: string
  /** 点封面单独走这个（进书籍详情）；不传则封面和整行一样 */
  onCoverTap?: () => void
}) {
  // 和榜单 / 搜索完全一套的「作者 · 分类 · 连载/全本」：状态只认状态词，分类单独一格
  const st = statusWord(status)
  const catText = flat(cat || "")
  const done = isDoneStatus(st)
  return (
    <HStack
      spacing={10}
      alignment="center"
      padding={10}
      background={CARD_BG}
      clipShape={rect(R.lg)}
      frame={{ maxWidth: "infinity" }}
    >
      {onCoverTap ? (
        <Button buttonStyle="plain" action={tap(onCoverTap)} accessibilityLabel="书籍详情">
          <Cover key={"shelf-cover:" + title + ":" + (cover || "")} title={title} author={author} width={62} height={86} url={cover} />
        </Button>
      ) : (
        <Cover key={"shelf-cover:" + title + ":" + (cover || "")} title={title} author={author} width={62} height={86} url={cover} />
      )}
      <VStack
        alignment="leading"
        spacing={4}
        frame={{ maxWidth: "infinity", alignment: "leading", minHeight: 86 }}
      >
        <HStack spacing={8} alignment="center" frame={{ maxWidth: "infinity" }}>
          <Text
            font="headline"
            fontWeight="semibold"
            foregroundStyle="label"
            lineLimit={1}
            multilineTextAlignment="leading"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {title}
          </Text>
          {newCount && newCount > 0 ? (
            <FadeIn rise={0}>
            <HStack spacing={0} padding={pad(8, 3)} background={accentColor()} clipShape={capsule()}>
              <Text font="caption2" fontWeight="bold" foregroundStyle={onAccent()} lineLimit={1}>
                {"更新 " + newCount + " 章"}
              </Text>
            </HStack>
            </FadeIn>
          ) : null}
          {/* 卡片右上角：这本书累计读了多久（不带图标） */}
          {readText ? (
            <Text font="caption2" fontWeight="medium" foregroundStyle="tertiaryLabel" lineLimit={1} monospacedDigit={true}>
              {readText}
            </Text>
          ) : null}
        </HStack>
        <HStack spacing={6} alignment="center" frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
            {author || "佚名"}
          </Text>
          {catText ? (
            <>
              <Text font="caption2" foregroundStyle="tertiaryLabel">
                ·
              </Text>
              <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
                {catText}
              </Text>
            </>
          ) : null}
          {st ? (
            <>
              <Text font="caption2" foregroundStyle="tertiaryLabel">
                ·
              </Text>
              <Text font="caption2" foregroundStyle={done ? accentColor() : "secondaryLabel"} lineLimit={1}>
                {st}
              </Text>
            </>
          ) : null}
        </HStack>
        {intro ? (
          <Text
            font="footnote"
            foregroundStyle="secondaryLabel"
            lineLimit={2}
            lineSpacing={2}
            multilineTextAlignment="leading"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {flat(intro)}
          </Text>
        ) : null}
        {/* 这一行以前上面压了一个 <Spacer /> 想把它顶到卡片底部。Spacer 是纵向弹性视图，
            放进 ScrollView 的内容里会被当成「无限高」，整页内容高度算不出来，
            于是书架在「最近」这种每行都有最新章标题的列表里就完全拖不动了。
            现在不留弹性子视图，最新章标题直接跟在简介后面。 */}
        {latest ? (
          <Text
            font="caption2"
            foregroundStyle="tertiaryLabel"
            lineLimit={1}
            multilineTextAlignment="leading"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {"最近阅读 " + latest}
          </Text>
        ) : null}
      </VStack>
    </HStack>
  )
}

/**
 * 沿胶囊边走的进度圈：路径从左上那条横线的起点开始，顺时针绕一圈，
 * 所以 trim 的 0 → 1 正好是「左上起步、顺时针走到闭合」。
 * 单独抽出来是为了让它和里面那段文字共用同一个尺寸（充当文字的胶囊轮廓）。
 */
/** 收藏按「最近打开」排序：最近读过的排最上面，没打开过的排在后面（内部按收藏时间倒序） */
function sortFavsByRecent(list: Fav[], recs: Recent[]): Fav[] {
  const pos: Record<string, number> = {}
  for (let i = 0; i < recs.length; i++) {
    // 只认真正读过的（带章节地址）；只点开过详情的空记录不参与排序
    if (!recs[i].chapterUrl) continue
    const id = recs[i].bookId
    if (pos[id] === undefined) pos[id] = i
  }
  const copy = list.slice()
  copy.sort((a, b) => {
    const ia = pos[a.bookId] === undefined ? 9999 : pos[a.bookId]
    const ib = pos[b.bookId] === undefined ? 9999 : pos[b.bookId]
    if (ia !== ib) return ia - ib
    return (Number(b.ts) || 0) - (Number(a.ts) || 0)
  })
  return copy
}

function ShelfScreen() {
  // 订阅偏好：统一色 / 每日目标改了，书架顶部立刻跟着变
  const prefs = usePrefs()
  const [favs, setFavs] = useState<Fav[]>([])
  const [recent, setRecent] = useState<Recent[]>([])
  const [tick, setTick] = useState<number>(0)
  // 书架分两栏：收藏 / 最近，默认落在收藏
  const [mode, setMode] = useState<string>("fav")
  // 最近里点开的书籍详情：走 sheet（和正文里呼出的详情同一个 BookModal）
  const [detailItem, setDetailItem] = useState<Recent | null>(null)
  // 点封面进详情时，整行点击可能跟着一起触发：记个时间戳，400ms 内的整行点击忽略
  const coverTapAtRef = useRef<number>(0)
  const openDetailFromCover = (bookId: string, bookTitle: string) => {
    coverTapAtRef.current = Date.now()
    setDetailItem({ bookId: bookId, bookTitle: bookTitle, chapterUrl: "", chapterTitle: "", ts: Date.now() })
  }
  const reload = () => {
    const recs = readRecent()
    // 排序：刚读过的那本排最上面；其余有更新的排前面（内部仍按最近打开），一眼看到哪本更了
    const sorted = sortFavsByRecent(readFavs(), recs)
    const lastRead = recs.find(r => r.chapterUrl)
    const lastReadId = lastRead ? lastRead.bookId : ""
    sorted.sort((a, b) => {
      if (a.bookId === lastReadId) return -1
      if (b.bookId === lastReadId) return 1
      return (followNewCount(b.bookId) > 0 ? 1 : 0) - (followNewCount(a.bookId) > 0 ? 1 : 0)
    })
    // 带动画重排：查到更新的书滑到前面，而不是瞬间跳位
    withAnimation(Animation.easeOut(0.35), () => {
      setFavs(sorted)
      setRecent(recs)
    })
  }

  // 后台查到更新（或标记被清除）时书架立刻重排重画
  useEffect(() => FOLLOW_CH.on(reload), [])

  const shelfAtTopRef = useRef<boolean>(true)
  const shelfRefreshingRef = useRef<boolean>(false)
  const refreshShelf = async () => {
    if (shelfRefreshingRef.current) return
    shelfRefreshingRef.current = true
    try {
      if (mode === "fav") await checkFollowUpdates(true)
      reload()
    } finally {
      shelfRefreshingRef.current = false
    }
  }
  // 已在最顶部时再点书架 Tab = 下拉刷新
  useEffect(
    () =>
      TAB_RESELECT_CH.on(tab => {
        if (tab === 2 && shelfAtTopRef.current) void refreshShelf()
      }),
    [mode]
  )

  useEffect(() => {
    reload()
  }, [tick])

  const resume = async (item: Recent) => {
    try {
      await openReader({
        bookId: item.bookId,
        bookTitle: item.bookTitle,
        startUrl: item.chapterUrl,
        startTitle: item.chapterTitle,
        startY: Math.max(0, Math.round(Number(item.y) || 0)),
      })
      reload()
    } catch (e) {
      await Dialog.alert({ title: "打开失败", message: msgOf(e) })
    }
  }

  // 收藏里的书也直接续读：读过就跳上次那一章，没读过再进书籍页
  const openFav = async (item: Fav) => {
    const rec = findRecent(item.bookId)
    if (rec) {
      await resume(rec)
      return
    }
    try {
      // 详情统一大 sheet 形态，不再全屏推
      await Navigation.present({
        element: (
          <BookModal
            bookId={item.bookId}
            seed={{
              id: item.bookId,
              title: item.bookTitle,
              author: item.author,
              status: "",
              intro: "",
              latest: "",
              latestUrl: "",
            }}
          />
        ),
      })
      reload()
    } catch (e) {
      await Dialog.alert({ title: "打开失败", message: msgOf(e) })
    }
  }

  // 只点开过详情、还没有章节地址的：用和阅读正文里呼出详情同一个 sheet 形态打开
  // （BookModal 自带 large detent + 下拉收起，不再 Navigation.present 全屏推）
  const openRecentBook = (item: Recent) => {
    setDetailItem(item)
  }

  // 详情 sheet 的内容：只有真正要打开时才建 BookModal，避免空 bookId 去抓详情
  const detailSheet = detailItem ? (
    <BookModal
      bookId={detailItem.bookId}
      seed={{
        id: detailItem.bookId,
        title: detailItem.bookTitle,
        author: cachedAuthor(detailItem.bookId),
        status: "",
        intro: "",
        latest: "",
        latestUrl: "",
      }}
      onClose={() => setDetailItem(null)}
    />
  ) : (
    <Rectangle fill="clear" />
  )

  const clearRecent = async () => {
    let yes = false
    try {
      yes = await Dialog.confirm({
        title: "清空阅读记录？",
        message: "只会删掉本机的阅读进度，不影响站点数据。",
        confirmLabel: "清空",
        cancelLabel: "取消",
      })
    } catch (_) {
      yes = false
    }
    if (!yes) return
    Storage.set("recent", [])
    Storage.set("progress", {})
    setRecent([])
  }

  const dropFav = (item: Fav) => {
    // 只写 Storage 再 reload：直接 setFavs(removeFav(...)) 拿到的是「收藏时间倒序」，
    // 和列表一直用的「最近打开优先」不是同一个顺序，删一条就会看到整页重排
    removeFav(item.bookId)
    reload()
  }

  const dropRecent = (item: Recent) => {
    setRecent(removeRecent(item.bookId))
  }

  // 阅读统计：和目录 / 书籍详情同一套二级 sheet（满屏、抓手下拉收起）
  const [showStats, setShowStats] = useState<boolean>(false)

  // 卡片列表：收藏 / 最近共用同一份，每一行都是原生 <List> 的行。
  // 自绘的左滑行 + 自建 ScrollView 在「最近」这种长列表里量不准内容高度（整页拖不动），
  // 这一版把滚动和左滑都交给系统：List 自己滚，左滑用原生 trailingSwipeActions。
  const cardRow = (opts: { rowKey: string; onDelete: () => void; onOpen: () => void; extra?: any[]; children: any }) => (
    <HStack
      key={opts.rowKey}
      spacing={0}
      frame={{ maxWidth: "infinity" }}
      listRowInsets={{ top: 5, bottom: 5, leading: 16, trailing: 16 }}
      listRowSeparator="hidden"
      listRowBackground={<Rectangle fill="clear" />}
      trailingSwipeActions={{
        // 只有「删除」一颗时保留整条滑到底直接删；多一颗时关掉，
        // 免得整条滑到底误触到最外侧那颗（收藏）
        allowsFullSwipe: !opts.extra,
        // 原生 trailingSwipeActions 是「数组第一个贴屏幕右边缘」，所以删除写在前面，
        // 收藏排在它左边
        actions: [<Button key="del" title="删除" role="destructive" action={opts.onDelete} />, ...(opts.extra || [])],
      }}
      onTapGesture={() => {
        if (Date.now() - coverTapAtRef.current < 400) return
        tapHaptic()
        opts.onOpen()
      }}
    >
      {opts.children}
    </HStack>
  )

  const shelfCards: any[] =
    mode === "fav"
      ? favs.length === 0
        ? [
            <HStack
              key="fav-empty"
              spacing={0}
              frame={{ maxWidth: "infinity" }}
              listRowInsets={{ top: 5, bottom: 5, leading: 16, trailing: 16 }}
              listRowSeparator="hidden"
              listRowBackground={<Rectangle fill="clear" />}
            >
              <Card>
                <VStack spacing={4} alignment="center" padding={{ vertical: 8 }} frame={{ maxWidth: "infinity" }}>
                  <Text font="footnote" foregroundStyle="secondaryLabel">
                    还没有收藏的书
                  </Text>
                  <Text font="caption2" foregroundStyle="tertiaryLabel">
                    书籍页点「收藏」，就会收到这里
                  </Text>
                </VStack>
              </Card>
            </HStack>,
          ]
        : favs.map((item, index) => {
            const rec = findRecent(item.bookId)
            const meta = metaOf(item.bookId)
            return cardRow({
              rowKey: "fav:" + item.bookId,
              onDelete: () => dropFav(item),
              onOpen: () => openFav(item),
              children: (
                <ShelfRow
                  title={item.bookTitle}
                  author={!isBadAuthor(item.author) ? item.author : cachedAuthor(item.bookId)}
                  status={meta.status}
                  cat={meta.cat}
                  intro={meta.intro}
                  latest={rec ? rec.chapterTitle : ""}
                  cover={item.cover || meta.cover}
                  onCoverTap={() => openDetailFromCover(item.bookId, item.bookTitle)}
                  readText={readTimeLabel(readTimeOf(item.bookId))}
                  newCount={followNewCount(item.bookId)}
                />
              ),
            })
          })
      : [
          ...(recent.length === 0
            ? [
                <HStack
                  key="recent-empty"
                  spacing={0}
                  frame={{ maxWidth: "infinity" }}
                  listRowInsets={{ top: 5, bottom: 5, leading: 16, trailing: 16 }}
                  listRowSeparator="hidden"
                  listRowBackground={<Rectangle fill="clear" />}
                >
                  <Card>
                    <VStack spacing={4} alignment="center" padding={{ vertical: 8 }} frame={{ maxWidth: "infinity" }}>
                      <Text font="footnote" foregroundStyle="secondaryLabel">
                        还没有最近的记录
                      </Text>
                      <Text font="caption2" foregroundStyle="tertiaryLabel">
                        点开过书籍详情或进过正文的书，都会排在这里
                      </Text>
                    </VStack>
                  </Card>
                </HStack>,
              ]
            : []),
          ...recent.map((item, index) => {
            const meta = metaOf(item.bookId)
            const faved = isFav(item.bookId)
            return cardRow({
              rowKey: "recent:" + item.bookId,
              // 左滑多一颗收藏（排在删除前面）：已收藏的这颗变成「取消收藏」
              extra: [
                <Button
                  key="fav"
                  title={faved ? "取消收藏" : "收藏"}
                  action={() => {
                    toggleFav(item.bookId, item.bookTitle, cachedAuthor(item.bookId), item.cover || meta.cover)
                    reload()
                  }}
                />,
              ],
              onDelete: () => dropRecent(item),
              onOpen: () => (item.chapterUrl ? resume(item) : openRecentBook(item)),
              children: (
                <ShelfRow
                  title={item.bookTitle}
                  author={cachedAuthor(item.bookId)}
                  status={meta.status}
                  cat={meta.cat}
                  intro={meta.intro}
                  latest={item.chapterTitle}
                  cover={meta.cover}
                  onCoverTap={() => openDetailFromCover(item.bookId, item.bookTitle)}
                  readText={readTimeLabel(readTimeOf(item.bookId))}
                />
              ),
            })
          }),
        ]

  return (
    <ZStack
      alignment="top"
      navigationTitle="书架"
      navigationBarTitleDisplayMode="inline"
      onAppear={reload}
      toolbar={{
        topBarLeading: [
          <Menu key="mode" title={mode === "fav" ? "收藏" : "最近"} systemImage={mode === "fav" ? "heart" : "clock"}>
            <Button title={menuTitle("收藏", mode === "fav")} action={tap(() => setMode("fav"))} />
            <Button title={menuTitle("最近", mode === "recent")} action={tap(() => setMode("recent"))} />
          </Menu>,
        ],
        topBarTrailing: [
          ...(mode === "recent" && recent.length > 0
            ? [
                <Button
                  key="clear"
                  title="清除"
                  action={tap(clearRecent)}
                  foregroundStyle="secondaryLabel"
                />,
              ]
            : []),
        ],
      }}
      sheet={{
        isPresented: showStats,
        onChanged: (v: boolean) => setShowStats(v),
        content: <ReadStatsSheet onClose={() => setShowStats(false)} />,
      }}
    >
      <PageBackground />
      {/* 滚动交给系统 List：自建 ScrollView + 自绘左滑行在长列表里量不准内容高度，
          「最近」一页整页拖不动。List 自己滚，左滑删除用原生 trailingSwipeActions。 */}
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        sheet={{
          isPresented: detailItem !== null,
          onChanged: (v: boolean) => {
            if (!v) {
              setDetailItem(null)
              reload()
            }
          },
          content: detailSheet,
        }}
      >
        <List
          key={"shelf:" + mode}
          refreshable={refreshShelf}
          listStyle="plain"
          scrollContentBackground="hidden"
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        >
          {/* 顶部哨兵行：可见 = 已在最顶部（点 Tab 刷新靠它判断） */}
          <Rectangle
            fill="clear"
            frame={{ maxWidth: "infinity", height: 1 }}
            listRowInsets={{ top: 0, bottom: 0, leading: 16, trailing: 16 }}
            listRowSeparator="hidden"
            listRowBackground={<Rectangle fill="clear" />}
            onAppear={() => {
              shelfAtTopRef.current = true
            }}
            onDisappear={() => {
              shelfAtTopRef.current = false
            }}
          />
          {shelfCards}
        </List>
      </VStack>
    </ZStack>
  )
}

/* ==========================================================================
 * 十五、设置
 * ========================================================================== */


function ToneSwatch({
  color,
  label,
  selected,
  onTap,
}: {
  key?: any
  color: string
  label: string
  selected: boolean
  onTap: () => void
}) {
  return (
    <ColorDot
      color={color}
      ink={luminanceOf(color) > 150 ? "#111114" : "#FFFFFF"}
      mark={selected ? "✓" : ""}
      label={label}
      selected={selected}
      onTap={onTap}
    />
  )
}

/* 设置里那四块（阅读 / 内容 / 外观 / 系统）的底色：原来是系统那种不透明白卡片，
   压在模糊背景上很突兀，换成半透明玻璃（深色下是淡淡的提亮）。 */
const SECT_BG: DynamicShapeStyle = { light: "rgba(255,255,255,0.62)", dark: "rgba(255,255,255,0.08)" }

/* -------------------------------------------------------------------------
 * 关于：版本号 + 更新日志
 * ------------------------------------------------------------------------- */

/** 版本号直接读脚本元数据（script.json 里的 version），代码里不再抄一份 */
const APP_NAME = "阅读"

const APP_VERSION: string = (() => {
  try {
    const v = Script && Script.metadata ? Script.metadata.version : ""
    return v ? String(v) : "4.20"
  } catch (e) {
    return "4.20"
  }
})()

/** 这一版改了什么：每次发版只动这一行，版本号自动跟着 script.json 走 */
const THIS_VERSION_NOTE = "书架点封面进书籍详情（收藏 / 最近都一样），点卡片其它位置照旧续读"

/** 历史版本：新的在上，一条一行，只写「这一版解决/改了什么」，不写实现细节 */
const OLD_CHANGELOG: { v: string; t: string }[] = [
  { v: "4.7", t: "目录 / 本书统计抽屉去掉标题栏自定义下拉关闭，恢复系统跟手拖动（能悬停、拖回去取消），和阅读设置一致" },
  { v: "4.6", t: "计时改活跃口径：3 分钟无滚动 / 点按自动暂停，抽屉打开暂停；还需改用最近章节时长中位数估算" },
  { v: "4.5", t: "底栏时长胶囊：已读精确到分钟，还需只精确到小时（不足 1 小时显示分钟）" },
  { v: "4.4", t: "底栏时长胶囊：「还剩」改「还需」，已读 / 还需只精确到小时（不足 1 小时显示分钟），去掉时钟图标" },
  { v: "4.3", t: "紧急修复 4.2 工具栏呼不出来：还剩时长估算里用了不存在的变量名，工具栏一渲染就报错" },
  { v: "4.2", t: "阅读底栏再排：中间上层章序胶囊、下层「已读 x · 还剩约 y」胶囊（点开看本书统计），左下玻璃块撤掉，右边上下箭头圆钮不变" },
  { v: "4.1", t: "阅读底栏再排：上下章只留上下箭头圆钮，目录胶囊绝对居中，左下角改成与右边等高的本书已读玻璃块" },
  { v: "4.0", t: "阅读底栏改版：上一章移到下一章上方，左下角换成本书已读时长胶囊，点开看本书统计（累计 / 天数 / 单日最久 / 当月每日条）" },
  { v: "3.99", t: "稳定性优化：取数 / 搜索轮询改真实超时、封面下载防挂死、内存缓存改 LRU、链接与备份导入加校验" },
  { v: "3.98", t: "修章首下拉回上一章只落到章首（换章过渡的等待窗口把「落章末」标记清掉了）" },
  { v: "3.97", t: "修 3.96 换完章白屏：换章过渡改成纸面遮罩" },
  { v: "3.96", t: "换章过渡（第一版给 WebView 设了 opacity，换完章白屏）" },
  { v: "3.95", t: "改名「阅读」、作者小鱼、图标海蓝；回前台白屏改成盖「正文恢复中」并缩短探活等待" },
  { v: "3.94", t: "导出 / 导入备份数据（收藏、最近、进度、设置、屏蔽词、统计）" },
  { v: "3.93", t: "阅读统计导出 / 导入" },
  { v: "3.92", t: "选字时不再误触换章" },
  { v: "3.91", t: "五处修改" },
  { v: "3.85", t: "书架菜单换边 / 收藏图标改爱心 / 榜单标题跟着榜单走" },
  { v: "3.86 – 3.90", t: "收起工具栏那一帧掉帧的几次尝试（单帧尖峰抵消 / 状态栏延后 / 去掉玻璃透明度动画），实测都没解决，全部回滚，功能回到 3.85" },
  { v: "3.84", t: "榜单 / 书架的筛选改成导航栏原生菜单" },
  { v: "3.83", t: "榜单把分类胶囊挪到第一行" },
  { v: "3.82", t: "后台待久了回到正文页变白、点不动" },
  { v: "3.79", t: "唤回「按住玻璃块横拖逐格换」" },
  { v: "3.78", t: "左右滑换周期挂到滚动容器的父层" },
  { v: "3.77", t: "统计页\"偶尔整页滑不动\"再修 + 图表外观还原" },
  { v: "3.76", t: "阅读统计页\"有时候上下滑不动\"" },
  { v: "3.75", t: "全文件通读优化：能复用的复用、能删的删" },
  { v: "3.74", t: "读完书回主页会\"闪回上一本再切回来\"" },
  { v: "3.73", t: "切书变慢 + 纯色封面没有字" },
  { v: "3.72", t: "主页封面回到单卡：淡出 → 换书 → 淡入" },
  { v: "3.71", t: "封面并发限流 + 切换层不再有文字底座" },
  { v: "3.70", t: "封面只留一条渲染路径，收藏夹看过的就是现成的" },
  { v: "3.69", t: "修\"切换又出现文字封面\"" },
  { v: "3.68", t: "修\"有的封面切换会顿一下\"" },
  { v: "3.67", t: "修\"只有第一次换书有动画\"" },
  { v: "3.66", t: "切书不再先露\"文字封面\"" },
  { v: "3.65", t: "重构成\"单张封面 + 双缓冲交叉淡\"，轮播彻底删掉" },
  { v: "3.64", t: "封面不再左右露边，只有正中一张" },
  { v: "3.63", t: "榜单/书架/设置 的背景和主页一模一样" },
  { v: "3.62", t: "修「切换封面那条会闪一下」" },
  { v: "3.61", t: "左右滑只认方向、按固定速度翻；翻页更顺" },
  { v: "3.60", t: "读完回到主页要停在刚读那本；信息区不再先露字" },
  { v: "3.59", t: "背景换图改成交叉淡入、轮播不再自己跳回最近那本" },
  { v: "3.58", t: "滑动提帧、信息区淡入、进度条动画填充" },
  { v: "3.57", t: "换掉翻页机制：一次手势只翻一格、翻页不再跳、信息区也能横滑" },
  { v: "3.56", t: "修「翻几次之后封面直接跳到中间、没有动画」" },
  { v: "3.55", t: "修「翻完再闪一下」和「点封面进不去」" },
  { v: "3.54", t: "修文字压到封面上、修跨圈那一下\"飞过去\"" },
  { v: "3.53", t: "轮播：跟手更顺、点左右能滑、不再闪回第一张" },
  { v: "3.52", t: "轮播改成可循环的拖拽环，去掉自动切换" },
  { v: "3.51", t: "主页封面改成封面轮播" },
  { v: "3.50", t: "换背景图的时机再延后 1 秒" },
  { v: "3.49", t: "删掉主页背景色设置 + 设置卡片半透明 + 清除按钮配色" },
  { v: "3.48", t: "模糊背景改成「进哪本书换哪本」，只在已收藏时换" },
  { v: "3.47", t: "除阅读界面外，所有界面都铺上模糊封面背景" },
  { v: "3.46", t: "「链气」兜底：源文本本身就是坏简体也能纠正" },
  { v: "3.45", t: "真凶是章节缓存：表改了，缓存里的正文还是旧表转的" },
  { v: "3.44", t: "只有繁体那本书的「炼气」错：把 鏈 默认当「炼」" },
  { v: "3.43", t: "「炼气」不再变成「链气」" },
  { v: "3.42", t: "异体字补丁：复甦 → 复苏" },
  { v: "3.41", t: "章末留白不被框选，并加高" },
  { v: "3.39", t: "统计横轴两位数不再被截断" },
  { v: "3.38", t: "月视图横轴回到每 5 天一个刻度" },
  { v: "3.37", t: "阅读统计：榜名跟着视图走、柱子可点、月视图 1~31" },
  { v: "3.36", t: "左滑顺序、阅读设置重排、目录/阅读设置改原生 sheet" },
  { v: "3.35", t: "书架：删收藏不再打乱排序，「最近」左滑多一颗收藏" },
  { v: "3.32", t: "搜索页回原生搜索框，只留居中提示" },
  { v: "3.31", t: "搜索页不再上下跳 40pt，搜索框改成页内自绘" },
  { v: "3.30", t: "搜索页「搜索」两个字不再闪" },
  { v: "3.29", t: "目录里点「当前正在读的那一章」= 回到本章开头" },
  { v: "3.28", t: "目录锁半屏 + 不再莫名回章首" },
  { v: "3.27", t: "首页/details 小修 + 设置页重排" },
  { v: "3.26", t: "换书不闪：书和背景一起换" },
  { v: "3.25", t: "关掉阅读界面时就换主页的图和书" },
  { v: "3.24", t: "主页闪背景 / 收藏排序 / 统计入口 / 进度条" },
  { v: "3.23", t: "背景向下溢出补满" },
  { v: "3.22", t: "背景铺满整屏 + 点击范围收紧" },
  { v: "3.21", t: "模糊封面铺满全屏 + 关闭钮改用原生导航栏 item" },
  { v: "3.20", t: "背景真的糊上封面了 + 左上角关闭钮" },
  { v: "3.19", t: "主页左溢的真正元凶：模糊背景图把容器撑宽了" },
  { v: "3.18", t: "主页排版塌了的三处根因" },
  { v: "3.17", t: "新增「主页」Tab" },
  { v: "3.16", t: "最近里点开的详情改成 sheet" },
  { v: "3.15", t: "书架顶部钉住 / 卡片不再是一整条白 / 底色对齐" },
  { v: "3.14", t: "书架整页换成原生 List + swipeActions" },
  { v: "3.13", t: "书架列表拍平成 ScrollView → LazyVStack" },
  { v: "3.12", t: "找到书架「最近」拖不动的真因：行里的纵向 Spacer" },
  { v: "3.11", t: "书架容器改成榜单那一套，滚动区拿到确定高度" },
  { v: "3.10", t: "进度圈贴住文字 / 书架恢复滚动" },
  { v: "3.9", t: "搜索页对齐 / 关掉搜索就清空 / 进度圈贴着文字走" },
  { v: "3.8", t: "只留 Tab 里的搜索 / 书架顶栏重排 / 每日阅读目标" },
  { v: "3.7", t: "Tab 栏原生「滚动收起」+ 搜索独立成 Tab" },
  { v: "3.6", t: "阅读最久推广到周/月/年，撤掉均分" },
  { v: "3.5", t: "统计页把空白分掉，内容整体下移" },
  { v: "3.4", t: "统计页纵向排布" },
  { v: "3.3", t: "统计页换 tab 的动画 + 按住玻璃块横滑换页" },
  { v: "3.2", t: "修 Picker 缺 label、四格不显示" },
  { v: "3.1", t: "周月年总换成系统原生分段控件" },
  { v: "3.0", t: "版本号改制 + 阅读统计改成二级 sheet" },
  { v: "2.62.12", t: "修装机报错 `undefined` not assignable to `number`" },
  { v: "2.62.11", t: "修「2→3→2→3 停在第 3 章末尾」" },
  { v: "2.62.10", t: "章界换章时正文跟着手走" },
  { v: "2.62.9", t: "只有「正文呼出的详情页」才瘦身" },
  { v: "2.62.8", t: "详情页满屏打开、只留收藏" },
  { v: "2.62.7", t: "详情页改成二级 sheet，返回不再跳" },
  { v: "2.62.6", t: "返回位置 + 详情页下拉关闭" },
  { v: "2.62.5", t: "推全屏浮层返回后不跳回章首" },
  { v: "2.62.4", t: "进度条填充做连续化" },
  { v: "2.62.3", t: "底部进度条往下挪" },
  { v: "2.62.2", t: "修 2.62.1 引入的两个错" },
  { v: "2.62.1", t: "目录抽屉两处修正" },
  { v: "2.63.5", t: "探针常显 + 改深" },
  { v: "2.54.0", t: "楷体对到华文楷体 / 屏蔽词独立页 / 时长文案 / 滑动流畅度" },
  { v: "2.53.0", t: "字体菜单 / 进度条改原生 / 关键词屏蔽 / 阅读时长" },
  { v: "2.52.0", t: "正文新增「方正盛世楷书」「AI楷」，并支持从系统字体面板自选" },
  { v: "2.51.1", t: "精确搜索命中详情页时不再解析出「登录」假卡片" },
  { v: "2.51.0", t: "卡片统一成「作者 · 分类 · 连载/全本」" },
  { v: "2.50.0", t: "进度条挪到底部当指示器 / 卡片只显示状态或分类" },
  { v: "2.49.1", t: "搜索卡片按真实结构解析" },
  { v: "2.49.0", t: "章末留白 / 进度条不再被选中·可调位置 / 搜索卡片补全" },
  { v: "2.48.0", t: "起点两个榜能一直往下翻" },
  { v: "2.47.0", t: "榜单接上起点的月票榜 / 畅销榜" },
  { v: "2.46.0", t: "跳转交给浏览器自己滚" },
  { v: "2.45.0", t: "落地改成分 10 小步" },
  { v: "2.44.0", t: "跳转改成先\"演\"再落地" },
  { v: "2.43.0", t: "跳转提速 + 到位不再抽搐" },
  { v: "2.42.0", t: "进度条改为点击跳转" },
  { v: "2.41.0", t: "填充完全跟手，页面延迟追帧" },
  { v: "2.40.0", t: "拖动改成逐帧追帧 + 按住震一下" },
  { v: "2.39.0", t: "进度条实时生效 + 拖动顺手" },
  { v: "2.38.0", t: "进度条位置/长度/粗细可调" },
  { v: "2.37.0", t: "右侧本章进度条" },
  { v: "2.36.0", t: "书名胶囊补齐 44" },
  { v: "2.35.0", t: "正文可长按选取" },
  { v: "2.34.0", t: "只认那张 3.9 kB 的占位图" },
  { v: "2.33.0", t: "占位图不再当封面" },
  { v: "2.32.0", t: "目录滑动不再卡" },
  { v: "2.31.0", t: "目录定位改用声明式 scrollPosition" },
  { v: "2.30.0", t: "收起动画、目录定位、真封面" },
  { v: "2.29.0", t: "阅读顶栏左右顶到边、圆钮 44pt" },
  { v: "2.28.0", t: "按截图实测值对齐返回钮" },
  { v: "2.27.0", t: "顶栏真正对齐到导航栏坐标" },
  { v: "2.26.0", t: "顶栏两个圆钮对齐原生导航栏" },
  { v: "2.25.0", t: "工具栏去掉两个图标钮、按钮回到原生尺寸" },
  { v: "2.24.0", t: "阅读工具栏全玻璃化" },
  { v: "2.23.0", t: "45 色板 / 清除所有缓存 / 玻璃胶囊" },
  { v: "2.22.0", t: "缓存落盘 / 玻璃按钮 / 取色浮窗排版" },
  { v: "2.21.0", t: "书架分栏下沉 / 底部栏变矮 / 章末清空 / 搜索顺手" },
  { v: "2.20.0", t: "改字号不跳章首 / 记忆阅读位置 / 书架分类 / 搜索记录换行" },
  { v: "2.19.0", t: "浮层返回钮叠成两个" },
  { v: "2.18.0", t: "详情浮层对齐详情页" },
  { v: "2.17.0", t: "工具栏开着也能滑 / 设置精简" },
  { v: "2.16.0", t: "滑动收起 / 正文广告 / 字数" },
  { v: "2.15.0", t: "工具栏白屏 / 底部整条留白 / 类型报错" },
  { v: "2.14.0", t: "独立整屏 WebView 正文" },
  { v: "2.12.0", t: "清掉自检痕迹，回到干净界面" },
]

/** 更新日志 = 当前版本（版本号自动取）+ 历史，永远不会漏掉当前这一版 */
const CHANGELOG: { v: string; t: string }[] = ((): { v: string; t: string }[] => {
  const list: { v: string; t: string }[] = [{ v: APP_VERSION, t: THIS_VERSION_NOTE }]
  for (let i = 0; i < OLD_CHANGELOG.length; i++) {
    if (OLD_CHANGELOG[i].v !== APP_VERSION) list.push(OLD_CHANGELOG[i])
  }
  return list
})()

function ChangeLogScreen() {
  const dismiss = Navigation.useDismiss()
  return (
    <ZStack
      alignment="top"
      navigationTitle="更新日志"
      navigationBarTitleDisplayMode="inline"
      presentationDragIndicator="visible"
      toolbar={{ topBarTrailing: <Button title="完成" action={tap(() => dismiss())} /> }}
    >
      <PageBackground />
      <ScrollView>
        <VStack spacing={10} padding={{ top: 10, horizontal: 16, bottom: 30 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="caption2" foregroundStyle="secondaryLabel" padding={{ leading: 4 }}>
            {APP_NAME + " · 当前 v" + APP_VERSION + " · 共 " + String(CHANGELOG.length) + " 条"}
          </Text>
          {CHANGELOG.map((row, i) => (
            <VStack
              key={"cl-" + row.v + "-" + String(i)}
              spacing={3}
              alignment="leading"
              padding={12}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
              background={CARD_BG}
              clipShape={rect(R.md)}
            >
              <HStack spacing={6} alignment="center">
                <Text font="caption" fontWeight="bold" monospaced foregroundStyle={accentColor()}>
                  {"v" + row.v}
                </Text>
                {row.v === APP_VERSION ? (
                  <Text font="caption2" foregroundStyle="secondaryLabel">
                    当前
                  </Text>
                ) : null}
              </HStack>
              <Text font="footnote" foregroundStyle="label">
                {row.t}
              </Text>
            </VStack>
          ))}
        </VStack>
      </ScrollView>
    </ZStack>
  )
}

function ChangeLogModal() {
  return (
    <NavigationStack>
      <ChangeLogScreen />
    </NavigationStack>
  )
}

function openChangeLog() {
  Navigation.present({ element: <ChangeLogModal /> }).catch(() => {})
}

/* -------------------------------------------------------------------------
 * 备份数据：导出 / 导入
 * 只带「本机自己攒出来的东西」：收藏、最近阅读、阅读进度、阅读设置（含屏蔽词 /
 * 统一色 / 阅读背景）、榜单偏好、阅读统计。凡是能从网上再抓一次的（目录、正文、
 * 书籍详情、封面 URL 表、作者缓存）一律不进备份 —— 那些重新联网就有。
 * ------------------------------------------------------------------------- */

const BACKUP_KEYS = ["favs", "recent", "progress", "reader.prefs", "rank.pref", READ_TIME_KEY, READ_TODAY_KEY, READ_BOOK_DAY_KEY, READ_PACE_KEY]

function twoOf(n: number): string {
  return (n < 10 ? "0" : "") + String(n)
}

function backupStamp(): string {
  const d = new Date()
  return (
    String(d.getFullYear()) +
    twoOf(d.getMonth() + 1) +
    twoOf(d.getDate()) +
    "-" +
    twoOf(d.getHours()) +
    twoOf(d.getMinutes())
  )
}

function backupFileName(): string {
  return "阅读-备份-" + backupStamp() + ".json"
}

function backupText(): string {
  const data: Record<string, any> = {}
  for (let i = 0; i < BACKUP_KEYS.length; i++) {
    const key = BACKUP_KEYS[i]
    let value: any = null
    try {
      value = Storage.get<any>(key)
    } catch (e) {}
    data[key] = value === undefined ? null : value
  }
  return JSON.stringify(
    { app: APP_NAME, kind: "backup", version: APP_VERSION, exportedAt: new Date().toISOString(), data: data },
    null,
    2
  )
}

function numMapOf(value: any): Record<string, number> {
  const out: Record<string, number> = {}
  if (!value || typeof value !== "object") return out
  const keys = Object.keys(value)
  // 导入文件不可信：条数和 key 长度都封顶，别把 Storage 撑爆
  for (let i = 0; i < keys.length && i < 5000; i++) {
    const key = String(keys[i]).slice(0, 80)
    const n = Math.round(Number(value[keys[i]]))
    if (key && isFinite(n) && n > 0) out[key] = Math.max(out[key] || 0, n)
  }
  return out
}

function mergeNumMap(a: any, b: any): Record<string, number> {
  const out: Record<string, number> = {}
  const left = numMapOf(a)
  const right = numMapOf(b)
  Object.keys(left).forEach(k => {
    out[k] = left[k]
  })
  Object.keys(right).forEach(k => {
    out[k] = Math.max(out[k] || 0, right[k])
  })
  return out
}

function mergeBookDay(a: any, b: any): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {}
  const rows = [a, b]
  for (let i = 0; i < rows.length; i++) {
    const src = rows[i]
    if (!src || typeof src !== "object") continue
    const books = Object.keys(src)
    for (let j = 0; j < books.length; j++) {
      const id = books[j]
      const map = numMapOf(src[id])
      const dst = out[id] || {}
      Object.keys(map).forEach(day => {
        dst[day] = Math.max(dst[day] || 0, map[day])
      })
      out[id] = dst
    }
  }
  return out
}

function listOf(value: any): any[] {
  return Array.isArray(value) ? value : []
}

/** 收藏：按书 id 合并，本地顺序不动，备份里多出来的排在后面；封面 / 作者缺的补上 */
function mergeFavs(local: any, incoming: any): { list: Fav[]; added: number } {
  const out: Fav[] = []
  const at: Record<string, number> = {}
  const take = (item: any) => {
    if (!item || !item.bookId || !item.bookTitle) return
    const id = String(item.bookId)
    const hit = at[id]
    if (hit !== undefined) {
      const row = out[hit]
      if (!row.cover && item.cover) row.cover = String(item.cover)
      if (!row.author && item.author) row.author = String(item.author)
      if ((Number(item.ts) || 0) > (Number(row.ts) || 0)) row.ts = Number(item.ts) || row.ts
      return
    }
    at[id] = out.length
    out.push({
      bookId: id.slice(0, 80),
      bookTitle: String(item.bookTitle).slice(0, 200),
      author: item.author ? String(item.author).slice(0, 100) : "",
      ts: Number(item.ts) || Date.now(),
      cover: item.cover ? String(item.cover).slice(0, 500) : undefined,
    })
  }
  listOf(local).forEach(take)
  const before = out.length
  listOf(incoming).forEach(take)
  return { list: out.slice(0, FAV_MAX), added: out.length - before }
}

/** 最近阅读：按书 id 合并，同一本以时间更新的那份为准（章节 / 位置 / 封面） */
function mergeRecents(local: any, incoming: any): { list: Recent[]; added: number } {
  const map: Record<string, Recent> = {}
  const order: string[] = []
  const take = (item: any) => {
    if (!item || !item.bookId || !item.bookTitle) return
    const id = String(item.bookId)
    const ts = Number(item.ts) || 0
    const cur = map[id]
    if (!cur) {
      map[id] = {
        bookId: id,
        bookTitle: String(item.bookTitle),
        chapterUrl: item.chapterUrl ? String(item.chapterUrl) : "",
        chapterTitle: item.chapterTitle ? String(item.chapterTitle) : "",
        ts: ts,
        cover: item.cover ? String(item.cover) : undefined,
        y: typeof item.y === "number" ? item.y : undefined,
      }
      order.push(id)
      return
    }
    if (ts > (cur.ts || 0)) {
      cur.chapterUrl = item.chapterUrl ? String(item.chapterUrl) : cur.chapterUrl
      cur.chapterTitle = item.chapterTitle ? String(item.chapterTitle) : cur.chapterTitle
      cur.ts = ts
      if (item.cover) cur.cover = String(item.cover)
      if (typeof item.y === "number") cur.y = item.y
    }
  }
  listOf(local).forEach(take)
  const before = order.length
  listOf(incoming).forEach(take)
  const list: Recent[] = []
  for (let i = 0; i < order.length; i++) list.push(map[order[i]])
  list.sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))
  return { list: list.slice(0, 12), added: order.length - before }
}

/** 进度只保留已知字段并限长：导入的备份不能把任意结构原样塞进 Storage */
function sanitizeProgress(item: any): Recent | null {
  if (!item || !item.bookId || !item.bookTitle) return null
  return {
    bookId: String(item.bookId).slice(0, 80),
    bookTitle: String(item.bookTitle).slice(0, 200),
    chapterUrl: item.chapterUrl ? String(item.chapterUrl).slice(0, 500) : "",
    chapterTitle: item.chapterTitle ? String(item.chapterTitle).slice(0, 200) : "",
    ts: Number(item.ts) || 0,
    cover: item.cover ? String(item.cover).slice(0, 500) : undefined,
    y: typeof item.y === "number" && isFinite(item.y) ? Math.max(0, item.y) : undefined,
  }
}

function pickNewerProgress(local: any, incoming: any): any {
  const next = sanitizeProgress(incoming)
  const cur = sanitizeProgress(local)
  if (!next) return cur
  if (!cur) return next
  return (Number(next.ts) || 0) >= (Number(cur.ts) || 0) ? next : cur
}

async function exportBackup(): Promise<string> {
  try {
    const name = backupFileName()
    const text = backupText()
    let data: any = null
    try {
      data = Data.fromRawString(text, "utf-8")
    } catch (e) {}
    if (!data) data = Data.fromString(text)
    if (!data) return "导出失败：文件内容没能生成"
    const paths = await DocumentPicker.exportFiles({ files: [{ data: data, name: name }] })
    return paths && paths.length > 0
      ? "已导出：" + name + "\n\n收藏、最近阅读、阅读进度、阅读设置（含屏蔽词）、榜单偏好、阅读统计都在里面。存进「文件」后可以发给别的设备或留作备份。"
      : "已取消"
  } catch (e) {
    return "导出失败：" + msgOf(e)
  }
}

async function importBackup(): Promise<string> {
  try {
    const picked = await DocumentPicker.pickFiles({ types: ["public.json", "public.data", "public.text"] })
    if (!picked || picked.length === 0) return "已取消"
    const bin = Data.fromFile(picked[0])
    if (!bin) return "读不到这个文件"
    let text = ""
    try {
      text = bin.toRawString("utf-8") || ""
    } catch (e) {}
    if (!text) text = bin.toDecodedString("utf8") || ""
    if (!text) return "这个文件是空的"
    let parsed: any = null
    try {
      parsed = JSON.parse(text)
    } catch (e) {
      return "这个文件不是 JSON，读不了"
    }
    const bag = parsed && parsed.data ? parsed.data : parsed
    if (!bag || typeof bag !== "object") return "这个文件不是备份"
    let any = false
    for (let i = 0; i < BACKUP_KEYS.length; i++) {
      const v = bag[BACKUP_KEYS[i]]
      if (v !== undefined && v !== null) any = true
    }
    if (!any) return "这个文件里没有可用的数据"

    // 书架：合并
    const fav = mergeFavs(Storage.get<any>("favs"), bag["favs"])
    const rec = mergeRecents(Storage.get<any>("recent"), bag["recent"])
    Storage.set("favs", fav.list)
    Storage.set("recent", rec.list)
    // 进度：谁更新用谁
    const prog = pickNewerProgress(Storage.get<any>("progress"), bag["progress"])
    if (prog && prog.bookId) Storage.set("progress", prog)
    // 设置：走 setPrefs，界面立刻跟着变（直接写 Storage 会被内存里的旧值盖回去）
    let settings = ""
    if (bag["reader.prefs"] && typeof bag["reader.prefs"] === "object") {
      setPrefs(bag["reader.prefs"])
      settings = "阅读设置、"
    }
    if (bag["rank.pref"] && typeof bag["rank.pref"] === "object") {
      Storage.set("rank.pref", bag["rank.pref"])
      settings = settings + "榜单偏好"
    }
    // 阅读统计：取较大值，反复导入不会重复计时
    const timeNext = mergeNumMap(Storage.get<any>(READ_TIME_KEY), bag[READ_TIME_KEY])
    const todayNext = mergeNumMap(Storage.get<any>(READ_TODAY_KEY), bag[READ_TODAY_KEY])
    const bookDayNext = mergeBookDay(Storage.get<any>(READ_BOOK_DAY_KEY), bag[READ_BOOK_DAY_KEY])
    Storage.set(READ_TIME_KEY, timeNext)
    Storage.set(READ_TODAY_KEY, todayNext)
    Storage.set(READ_BOOK_DAY_KEY, bookDayNext)
    // 章速样本：逐本取样本更多的那份（反复导入不叠加）
    if (bag[READ_PACE_KEY] && typeof bag[READ_PACE_KEY] === "object") {
      const paceNext = readPaceBook()
      const paceBag: any = bag[READ_PACE_KEY]
      const paceKeys = Object.keys(paceBag)
      for (let i = 0; i < paceKeys.length; i++) {
        const arr = paceBag[paceKeys[i]]
        if (Array.isArray(arr) && arr.length > (paceNext[paceKeys[i]] || []).length) {
          paceNext[paceKeys[i]] = arr
        }
      }
      Storage.set(READ_PACE_KEY, paceNext)
    }
    // 书架 / 主页跟着刷新
    try {
      notifyLibraryChanged()
    } catch (e) {}

    const parts: string[] = []
    parts.push("收藏 " + String(fav.list.length) + " 本（新增 " + String(Math.max(0, fav.added)) + "）")
    parts.push("最近 " + String(rec.list.length) + " 本")
    if (prog && prog.bookId) parts.push("进度已对齐")
    if (settings) parts.push(settings + "已恢复")
    parts.push("统计 " + String(Object.keys(todayNext).length) + " 天")
    return "已导入：\n" + parts.join("\n") + "\n\n书架类都是合并（同一本以更新的那份为准），设置以备份为准，统计取较大值。"
  } catch (e) {
    return "导入失败：" + msgOf(e)
  }
}

function SettingsScreen() {
  const prefs = usePrefs()
  const [verifying, setVerifying] = useState<boolean>(false)
  // 每个 Section 的每一行都换掉系统底色（listRowBackground 会替掉 cell 自带的白底）
  const sectionGlass = { listRowBackground: <Rectangle fill={SECT_BG} /> }

  return (
    <ZStack
      alignment="top"
      navigationTitle="设置"
      navigationBarTitleDisplayMode="inline"
      toolbar={{ topBarLeading: <CloseButton /> }}
    >
      <PageBackground />
      <Form scrollContentBackground="hidden">
        {/* 阅读：从字体到段首缩进，都是「正文长什么样」 */}
        <Section title="阅读" {...sectionGlass}>
          <FontMenuRow value={prefs.fontKey} onChange={setPrefs} />

          <Stepper
            onIncrement={() => setPrefs({ fontSize: prefs.fontSize + 1 })}
            onDecrement={() => setPrefs({ fontSize: prefs.fontSize - 1 })}
          >
            <HStack spacing={12} alignment="center">
              <Text>正文字号</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
                {prefs.fontSize}
              </Text>
            </HStack>
          </Stepper>

          <Stepper
            onIncrement={() => setPrefs({ lineHeight: prefs.lineHeight + 1 })}
            onDecrement={() => setPrefs({ lineHeight: prefs.lineHeight - 1 })}
          >
            <HStack spacing={12} alignment="center">
              <Text>行距</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
                {prefs.lineHeight}
              </Text>
            </HStack>
          </Stepper>

          <Stepper
            onIncrement={() => setPrefs({ paraSpacing: prefs.paraSpacing + 1 })}
            onDecrement={() => setPrefs({ paraSpacing: prefs.paraSpacing - 1 })}
          >
            <HStack spacing={12} alignment="center">
              <Text>段间距</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
                {prefs.paraSpacing}
              </Text>
            </HStack>
          </Stepper>

          <Stepper
            onIncrement={() => setPrefs({ margin: prefs.margin + 2 })}
            onDecrement={() => setPrefs({ margin: prefs.margin - 2 })}
          >
            <HStack spacing={12} alignment="center">
              <Text>页边距</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel" monospacedDigit={true}>
                {prefs.margin}
              </Text>
            </HStack>
          </Stepper>

          <Toggle
            title="段首缩进"
            value={prefs.indent}
            onChanged={value => {
              tapHaptic()
              setPrefs({ indent: value })
            }}
            tint={accentColor()}
          />
        </Section>

        {/* 追更：收藏书的新章节提醒 */}
        <Section title="追更" {...sectionGlass}>
          <Toggle
            title="自动检查更新"
            value={prefs.followAuto}
            onChanged={value => {
              tapHaptic()
              setPrefs({ followAuto: value })
            }}
            tint={accentColor()}
          />
          <Text font="caption2" foregroundStyle="secondaryLabel">
            打开脚本时后台查收藏里连载中的书有没有新章节，有更新的在书架标「更新 N 章」并排到最前面。点开这本书后标记自动清除。书架右上角也能手动检查。
          </Text>
        </Section>

        {/* 内容：屏蔽词不是排版，单独一组 */}
        <Section title="内容" {...sectionGlass}>
          <BlockWordsRow count={(prefs.blockWords || []).length} onOpen={openBlockWords} />
          <Text font="caption2" foregroundStyle="secondaryLabel">
            命中的段落会被整段删掉，正文里不会再出现这些广告行。
          </Text>
        </Section>

        {/* 外观：统一色 + 主页背景 + 阅读背景 */}
        <Section title="外观" {...sectionGlass}>
          <VStack alignment="leading" spacing={8} padding={{ vertical: 6 }}>
            <Text font="caption" foregroundStyle="secondaryLabel">
              统一色（按钮 / 选中 / 开关）
            </Text>
            <HStack spacing={7} alignment="center">
              {ACCENT_TONES.map(item => (
                <ToneSwatch
                  key={"accent:" + item.key}
                  color={item.light}
                  label={item.name}
                  selected={item.key === prefs.accentKey}
                  onTap={() => setPrefs({ accentKey: item.key })}
                />
              ))}
              <PaletteDot
                label="统一色"
                value={(isCustomColor(prefs.accentKey) ? prefs.accentKey : null) as any}
                onPick={color => setPrefs({ accentKey: color })}
              />
            </HStack>
            <HStack spacing={8} alignment="center">
              <HStack spacing={5} padding={pad(13, 6)} background={accentColor()} clipShape={capsule()}>
                <Text font="caption2" fontWeight="semibold" foregroundStyle={onAccent()} lineLimit={1}>
                  开始阅读
                </Text>
              </HStack>
              <HStack spacing={5} padding={pad(13, 6)} background={accentSoft()} clipShape={capsule()}>
                <Text font="caption2" fontWeight="semibold" foregroundStyle={accentColor()} lineLimit={1}>
                  周榜
                </Text>
              </HStack>
            </HStack>
            <Text font="caption2" foregroundStyle="tertiaryLabel">
              按钮、选中态、开关、进度条统一用这个色，深浅底自动配字色。
            </Text>
          </VStack>

          <VStack alignment="leading" spacing={8} padding={{ vertical: 6 }}>
            <Text font="caption" foregroundStyle="secondaryLabel">
              阅读背景
            </Text>
            <HStack spacing={7} alignment="center">
              {THEMES.map(item => (
                <ThemeSwatch
                  key={item.key}
                  theme={item}
                  selected={item.key === prefs.themeKey}
                  onTap={() => setPrefs({ themeKey: item.key })}
                />
              ))}
              <PaletteDot label="阅读背景" value={themeFor(prefs.themeKey).bg} onPick={color => setPrefs({ themeKey: color })} />
            </HStack>
          </VStack>
        </Section>

        {/* 数据：整机备份的导出 / 导入 */}
        <Section title="数据" {...sectionGlass}>
          <Button
            title="导出备份数据"
            action={tap(async () => {
              const msg = await exportBackup()
              await Dialog.alert({ title: msg.indexOf("已导出") === 0 ? "已导出" : "导出", message: msg })
            })}
          />
          <Text font="caption2" foregroundStyle="secondaryLabel">
            一份 JSON 装下本机所有自己攒的数据：收藏夹、最近阅读、阅读进度、阅读设置（含屏蔽词、统一色、阅读背景）、榜单偏好、阅读统计。目录 / 正文 / 书籍详情 / 封面这类联网就能重新抓的缓存不进备份。
          </Text>
          <Button
            title="导入备份数据"
            action={tap(async () => {
              const msg = await importBackup()
              await Dialog.alert({ title: msg.indexOf("已导入") === 0 ? "已导入" : "导入", message: msg })
            })}
          />
          <Text font="caption2" foregroundStyle="secondaryLabel">
            书架类（收藏 / 最近 / 进度）是合并，同一本以更新的那份为准；阅读设置与榜单偏好以备份为准；阅读统计取较大值，反复导入不会算两遍。
          </Text>
        </Section>

        {/* 系统：站点验证与缓存 */}
        <Section title="系统" {...sectionGlass}>
          <Button
            title={verifying ? "等待验证中…" : "过站点检测"}
            action={tap(async () => {
              if (verifying) return
              setVerifying(true)
              const result = await manualVerifySite()
              setVerifying(false)
              await Dialog.alert({ title: result.ok ? "已通过" : "还没通过", message: result.message })
            })}
          />
          <Text font="caption2" foregroundStyle="secondaryLabel">
            取不到内容、提示被风控拦住时点这里：会弹出网页，点完站点验证、等页面自己跳走后再划掉本页
          </Text>
          <Button
            title="清除所有缓存"
            action={tap(async () => {
              clearAllCache()
              await Dialog.alert({
                title: "已清除",
                message: "榜单、封面、章节、目录、书籍详情的缓存都清空了（内存 + 磁盘）。书架、阅读记录和阅读位置保留。",
              })
            })}
          />
          <Text font="caption2" foregroundStyle="secondaryLabel">
            榜单、封面、读过的章节都会存在本地，退出脚本再进来也不用重新下载；这里把它们一起清掉，书架和读到哪里不受影响。
          </Text>
        </Section>

        {/* 关于：版本号 + 更新日志（放在最底部） */}
        <Section title="关于" {...sectionGlass}>
          <Button buttonStyle="plain" action={tap(openChangeLog)} accessibilityLabel="查看更新日志">
            <HStack spacing={10} alignment="center" frame={{ maxWidth: "infinity" }} padding={{ vertical: 2 }}>
              <Image systemName="info.circle" font="footnote" foregroundStyle={accentColor()} />
              <Text foregroundStyle="label">{APP_NAME}</Text>
              <Spacer />
              <Text font="footnote" foregroundStyle="secondaryLabel" monospacedDigit={true}>
                {"v" + APP_VERSION}
              </Text>
              <Image systemName="chevron.right" font="caption2" foregroundStyle="tertiaryLabel" />
            </HStack>
          </Button>
          <Text font="caption2" foregroundStyle="secondaryLabel">
            点这一行看更新日志：每个版本改了什么都在里面。
          </Text>
        </Section>
      </Form>
    </ZStack>
  )
}

/* ==========================================================================
 * 十五点五、主页（仿 Apple Books：封面模糊打底 + 大日期 + 继续阅读）
 * ========================================================================== */

const HOME_WEEK = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"]

/* 主页封面的量：216×312（最初照 Apple Books 给的尺寸）。只有一张，不再有间距/环。
   中间因为 101 小图放大糊缩小过两档，现在优先用起点 600 规格高清封面，
   216pt 在 3 倍屏上要 648 像素，600 规格基本喂得饱，恢复原尺寸。 */
const CARD_W = 216
const CARD_H = 312

/** 连续阅读天数：今天还没读就从昨天往前数 */
function readStreakDays(): number {
  const days = readRecentDays(400)
  let at = days.length > 0 && (days[0].sec || 0) > 0 ? 0 : 1
  let n = 0
  while (at < days.length && (days[at].sec || 0) > 0) {
    n++
    at++
  }
  return n
}

/* 主页背景：模糊位图按「封面 URL」缓存。切到别的书再回主页时直接复用上一次烘好的位图，
   既不重新下载重烘，也不会因为中途没有图而闪一下白。 */
const BG_BAKE_CACHE: Record<string, any> = {}
let BG_BAKE_LAST: any = null

/** 烘一张「模糊好的」位图：同一 URL 只烘一次，同时只跑一份，失败返回 null */
const BG_BAKE_PENDING: Record<string, any> = {}

async function bakeBlurPhoto(url: string): Promise<any> {
  const hit = BG_BAKE_CACHE[url]
  if (hit) {
    BG_BAKE_LAST = hit
    return hit
  }
  const running = BG_BAKE_PENDING[url]
  if (running) return running
  const task = (async () => {
    const got = await fetchImage(url)
    const img = got.img
    let soft = img
    if (img && typeof img.blurred === "function") soft = img.blurred(10)
    if (!soft) return null
    BG_BAKE_CACHE[url] = soft
    BG_BAKE_LAST = soft
    return soft
  })()
  BG_BAKE_PENDING[url] = task
  try {
    return await task
  } finally {
    delete BG_BAKE_PENDING[url]
  }
}

/** 在书列表里按书 id 找下标；找不到给 -1。全站只留这一份写法，不要再各写一个 for。 */
function indexOfBook(list: Array<{ bookId: string }>, id: string | null): number {
  if (!id || !list) return -1
  for (let i = 0; i < list.length; i++) {
    const it = list[i]
    if (it && it.bookId === id) return i
  }
  return -1
}

type HomeBook = {
  bookId: string
  bookTitle: string
  author: string
  cover: string
  chapterUrl: string
  chapterTitle: string
  startY: number
  bgCover: string
}

/** 主页「当前这本书」：收藏里最近打开的那本；收藏里都没打开过就退化成收藏第一本 */
function homeBookNow(): HomeBook {
  const favs = readFavs()
  const recent = readRecent()
  let bookId = ""
  let bookTitle = ""
  let author = ""
  let cover = ""
  let chapterUrl = ""
  let chapterTitle = ""
  let startY = 0
  for (let i = 0; i < recent.length; i++) {
    let hit: Fav | null = null
    for (let j = 0; j < favs.length; j++) {
      if (favs[j].bookId === recent[i].bookId) hit = favs[j]
    }
    if (!hit) continue
    bookId = recent[i].bookId
    bookTitle = recent[i].bookTitle || hit.bookTitle
    author = hit.author || ""
    // 站点给的封面大多是「/files/...」相对路径，<Image> 不认，必须先补成完整 URL
    cover = abs(coverOf(bookId) || recent[i].cover || hit.cover || "")
    chapterUrl = recent[i].chapterUrl || ""
    chapterTitle = recent[i].chapterTitle || ""
    startY = Math.max(0, Math.round(Number(recent[i].y) || 0))
    break
  }
  if (!bookId && favs.length > 0) {
    bookId = favs[0].bookId
    bookTitle = favs[0].bookTitle
    author = favs[0].author || ""
    cover = abs(coverOf(bookId) || favs[0].cover || "")
  }
  // 背景要用「屏幕上真正显示出来的那张封面」：站点没给封面时，Cover 会去起点榜的同名索引里取，
  // 这里必须走同一套判断，否则背景拿到的是空串（背景一片白就是这个）
  const qdAlt = qdCoverOf(bookTitle, author)
  const bgCover = qdCoverSized(pickCoverUrl(cover, qdAlt), 96)
  return { bookId, bookTitle, author, cover, chapterUrl, chapterTitle, startY, bgCover }
}

/** 主页轮播的每一屏：收藏夹里的书，按「最近打开」排序（没读过的排在后面） */
function homeSlideList(): HomeBook[] {
  const favs = sortFavsByRecent(readFavs(), readRecent())
  const recs = readRecent()
  const out: HomeBook[] = []
  for (let i = 0; i < favs.length; i++) {
    const f = favs[i]
    let rec: Recent | null = null
    for (let j = 0; j < recs.length; j++) {
      if (recs[j].bookId === f.bookId) {
        rec = recs[j]
        break
      }
    }
    const cover = abs(coverOf(f.bookId) || (rec ? rec.cover : "") || f.cover || "")
    const title = (rec && rec.bookTitle) || f.bookTitle || ""
    const qdAlt = qdCoverOf(title, f.author || "")
    out.push({
      bookId: f.bookId,
      bookTitle: title,
      author: f.author || "",
      cover: cover,
      chapterUrl: rec ? rec.chapterUrl || "" : "",
      chapterTitle: rec ? rec.chapterTitle || "" : "",
      startY: rec ? Math.max(0, Math.round(Number(rec.y) || 0)) : 0,
      bgCover: qdCoverSized(pickCoverUrl(cover, qdAlt), 96),
    })
  }
  return out
}

/* 书库变化（阅读界面关闭）时通知各页面：主页据此立刻换成新书 + 新背景 */
const HOME_CH = channel<[string | null]>()
/** 主页轮播停在那一本：放模块级，Tab 切走再回来（组件重建）也不会自己跳回最近阅读的那本 */
let HOME_CUR_ID: string | null = null

/* 主页轮播换了一本（左右滑 / 刚读完）时通知全站背景：其它 Tab 的背景要一直和主页是同一本 */
const HOME_CUR_CH = channel<[]>()

function onHomeCurChange(fn: () => void): () => void {
  return HOME_CUR_CH.on(fn)
}

function notifyHomeCur(): void {
  HOME_CUR_CH.emit()
}

/** 主页现在显示的到底是哪本（轮播停在 HOME_CUR_ID；它不在收藏里才退回第一位） */
function homeShownBook(): HomeBook {
  const list = homeSlideList()
  const keep = HOME_CUR_ID
  if (keep) {
    for (let i = 0; i < list.length; i++) {
      if (list[i].bookId === keep) return list[i]
    }
  }
  if (list.length > 0) return list[0]
  return homeBookNow()
}

function onLibraryChanged(fn: (bookId: string | null) => void): () => void {
  return HOME_CH.on(fn)
}

function notifyLibraryChanged(bookId?: string): void {
  // 先把新书的模糊底图烘好（异步，不挡关闭动画），主页命中缓存就能瞬间换上
  let readId: string | null = bookId || null
  try {
    const hb = homeBookNow()
    if (hb.bgCover) bakeBlurPhoto(hb.bgCover)
    if (!readId) readId = hb.bookId || null
  } catch (e) {}
  HOME_CH.emit(readId)
}

/** 主页那张封面：**始终只有一张**居中，左右滑 / 点左右两侧 / 揭下面文字横滑都换下一本。
 *
 *  换书的实现是「双缓冲交叉淡」，不是轮播：
 *  - 一直挂两张封面，分别待在固定槽 0 / 槽 1 里（`key` 只跟槽位绑定，所以两张的视图永不重挂载）；
 *  - 任何时刻只有一张的 `opacity > 0`，另一张恒为 0（看不见，但图已经加载好了）；
 *  - 切换时把「要换来的那本」写进**当前不可见**的那个槽（此刻它透明度是 0，换内容谁也看不见），
 *    再把 `t` 从 0 动到 1：旧的一张淡出并轻微朝滑动反方向退 18pt，新的一张淡入并归位。
 *  因为"内容变化"永远发生在不可见的那一层，所以不存在先露一帧旧内容/占位色块的闪烁；
 *  也没有任何横向露边的第二张、没有需要换下标重排的环。 */
function HomeCover(props: {
  items: HomeBook[]
  /** 当前是哪本书：外部（读完书回来 / 收藏变动）换书时按书 id 对齐 */
  currentId: string | null
  index: number
  /** 手势热区宽度（整条，比封面宽，点左右两侧也能换） */
  width: number
  cardWidth: number
  cardHeight: number
  onIndex: (next: number) => void
  onOpen: () => void
  /** 交给外面用：底下信息区横滑也能换书 */
  api?: { current: any }
}) {
  const items = props.items
  const n = items.length
  const w = Math.max(1, props.width)
  /* 只有一张卡：换书 = 淡出 → 在完全看不见的那一刻换书 → 淡入。
     不做两张图交叉淡，所以全站只需要一份图（列表/收藏已经在显示的那份），
     不存在"第二张图还没准备好"这种问题，也就不会在切换里露出文字封面。 */
  /* 记「书 id」而不是下标：收藏会按最近阅读重排，下标一错位就会"闪回上一本再切回现在这本" */
  const initId = (): string | null => {
    const last = Math.max(0, props.items.length - 1)
    const i0 = Math.max(0, Math.min(props.index, last))
    return props.items.length > 0 ? props.items[i0].bookId : null
  }
  const [curBookId, setCurBookId] = useState<string | null>(initId())
  // 卡片不透明度：1 = 在位，0 = 完全不可见（换书就发生在 0 的时候）
  const [op, setOp] = useState<number>(1)
  // 淡入时从下面浮几个点上来，看起来才像"换了一本"而不是硬切
  const [dy, setDy] = useState<number>(0)
  const [pressed, setPressed] = useState<boolean>(false)
  const idRef = useRef<string | null>(curBookId)
  idRef.current = curBookId
  const axisRef = useRef<string>("")
  const firedRef = useRef<boolean>(false)
  const genRef = useRef<number>(0)
  const outRef = useRef<any>(null)
  const inRef = useRef<any>(null)

  useEffect(() => {
    return () => {
      if (outRef.current) clearTimeout(outRef.current)
      if (inRef.current) clearTimeout(inRef.current)
    }
  }, [])

  const clearTimers = () => {
    if (outRef.current) clearTimeout(outRef.current)
    if (inRef.current) clearTimeout(inRef.current)
    outRef.current = null
    inRef.current = null
  }

  const idxOfId = (id: string | null): number => (n <= 0 ? -1 : indexOfBook(items, id))

  const curIdxOf = (): number => {
    if (n <= 0) return 0
    const at = idxOfId(idRef.current)
    return at >= 0 ? at : 0
  }

  const OUT_MS = 170
  const GAP_MS = 110
  const IN_MS = 230

  /** 换到 target：淡出 → 换书 → 淡入（全程只有一张卡，换书发生在看不见的那一段） */
  const show = (target: number) => {
    if (n < 1 || target < 0 || target >= n) return
    if (target === curIdxOf()) return
    // 上一次还没播完就直接接管：计时器全撤、世代 +1，从当前状态继续淡出
    clearTimers()
    const gen = ++genRef.current
    withAnimation(Animation.easeOut(OUT_MS / 1000), () => {
      setOp(0)
      setDy(4)
    })
    const fadeIn = () => {
      if (gen !== genRef.current) return
      withAnimation(Animation.easeOut(IN_MS / 1000), () => {
        setOp(1)
        setDy(0)
      })
    }
    outRef.current = setTimeout(() => {
      outRef.current = null
      if (gen !== genRef.current) return
      // 已经完全看不见了，这时候换书：图没到也看不到
      const nextId = items[target] ? items[target].bookId : null
      idRef.current = nextId
      setCurBookId(nextId)
      props.onIndex(target)
      inRef.current = setTimeout(() => {
        inRef.current = null
        if (gen !== genRef.current) return
        const u = items[target]
          ? qdCoverSized(
              pickCoverUrl(items[target].cover, qdCoverOf(items[target].bookTitle, items[target].author)),
              props.cardWidth
            )
          : ""
        // 这一小段本来就看不见，顺手等图：在"不可见"里等，一分钱视觉代价都没有
        if (u && !coverImageCached(u)) {
          let settled = false
          const go = () => {
            if (settled) return
            settled = true
            if (inRef.current) {
              clearTimeout(inRef.current)
              inRef.current = null
            }
            fadeIn()
          }
          loadCoverImage(u).then(() => {
            go()
          })
          inRef.current = setTimeout(() => {
            inRef.current = null
            go()
          }, 260)
          return
        }
        fadeIn()
      }, GAP_MS)
    }, OUT_MS)
  }

  /** 按方向换一格（首尾相接） */
  const turn = (d: number) => {
    if (n < 2) return
    turn2(d)
  }

  const turn2 = (d: number) => {
    const next = ((curIdxOf() + d) % n + n) % n
    show(next)
  }

  if (props.api) props.api.current = { go: turn }

  // 外部换书（读完书回来 / 收藏重排）：按书 id 找到新下标，走同一条淡出淡入
  useEffect(() => {
    const want = props.currentId
    if (!want || n < 1) return
    const here = items[curIdxOf()]
    if (here && here.bookId === want) return
    const at = indexOfBook(items, want)
    if (at >= 0) show(at)
  }, [props.currentId, items])

  const atRaw = idxOfId(curBookId)
  const at = n > 0 ? (atRaw >= 0 ? atRaw : 0) : 0
  const item = items[at]

  return (
    <VStack spacing={0} padding={{ top: 22 }} frame={{ maxWidth: "infinity" }}>
      <ZStack
        alignment="center"
        frame={{ width: w, height: props.cardHeight }}
        contentShape="rect"
        onTapGesture={{
          perform: (point: any) => {
            const x = point && typeof point.x === "number" ? Number(point.x) : w / 2
            if (x < w / 2 - props.cardWidth / 2) {
              tapHaptic()
              turn(-1)
              return
            }
            if (x > w / 2 + props.cardWidth / 2) {
              tapHaptic()
              turn(1)
              return
            }
            props.onOpen()
          },
        }}
        simultaneousGesture={
          DragGesture({ minDistance: 0 })
            .onChanged((g: any) => {
              if (!pressed) withAnimation(Animation.easeOut(0.15), () => setPressed(true))
              if (n < 2) return
              const tr = g && g.translation ? g.translation : { width: 0, height: 0 }
              const tx = Number(tr.width) || 0
              const ty = Number(tr.height) || 0
              if (!axisRef.current) {
                if (Math.abs(tx) < 3) return
                // 先往上/下走的这一手交给外层纵向滚动
                if (Math.abs(tx) < Math.abs(ty) * 1.15) {
                  axisRef.current = "v"
                  return
                }
                axisRef.current = "h"
              }
              if (axisRef.current !== "h") return
              // 不跟手：封面不随手指走，只认方向，划过 26pt 就换一本
              if (firedRef.current) return
              if (Math.abs(tx) < 26) return
              firedRef.current = true
              turn2(tx < 0 ? 1 : -1)
            })
            .onEnded(() => {
              withAnimation(Animation.spring({ duration: 0.3, bounce: 0.25 }), () => setPressed(false))
              axisRef.current = ""
              firedRef.current = false
            })
        }
      >
        {item ? (
          <VStack
            spacing={0}
            frame={{ width: props.cardWidth, height: props.cardHeight }}
            opacity={op * (pressed ? 0.92 : 1)}
            offset={{ x: 0, y: dy + (pressed ? 3 : 0) }}
          >
            <ZStack frame={{ width: props.cardWidth, height: props.cardHeight }}>
              {/* 投影：这版运行时没有可用的 shadow / blur 修饰，用三层尺寸递减、透明度递增的
                  圆角矩形向下错开叠，边缘一层层变淡，看起来就是柔和的落影 */}
              <RoundedRectangle
                cornerRadius={R.md + 6}
                fill="rgba(0,0,0,0.10)"
                frame={{ width: props.cardWidth - 18, height: props.cardHeight - 12 }}
                offset={{ x: 0, y: 20 }}
              />
              <RoundedRectangle
                cornerRadius={R.md + 3}
                fill="rgba(0,0,0,0.12)"
                frame={{ width: props.cardWidth - 9, height: props.cardHeight - 7 }}
                offset={{ x: 0, y: 13 }}
              />
              <RoundedRectangle
                cornerRadius={R.md}
                fill="rgba(0,0,0,0.14)"
                frame={{ width: props.cardWidth - 2, height: props.cardHeight - 2 }}
                offset={{ x: 0, y: 7 }}
              />
              <Cover
                title={item.bookTitle}
                author={item.author}
                width={props.cardWidth}
                height={props.cardHeight}
                url={item.cover}
                flat={true}
              />
              {/* 发丝描边：封面边缘和模糊背景之间留一条亮线，轮廓立刻清楚 */}
              <RoundedRectangle
                cornerRadius={R.md}
                fill="clear"
                stroke={{ shapeStyle: "rgba(255,255,255,0.45)", strokeStyle: { lineWidth: 1 } }}
                frame={{ width: props.cardWidth, height: props.cardHeight }}
              />
            </ZStack>
          </VStack>
        ) : null}
      </ZStack>
    </VStack>
  )
}

function HomeScreen() {
  const prefs = usePrefs()
  // 从阅读页回来要重算「最近打开的书」和进度，用一个计数器把 effect 顶一下
  const [tick, setTick] = useState<number>(0)
  const [total, setTotal] = useState<number>(0)
  const [index, setIndex] = useState<number>(-1)
  // 背景那张「已经模糊好的」位图：先用 UIImage 把高斯模糊烘进像素，再交给 <Image image={}>
  // 渲染（直接给 <Image blur={...}> 在这版运行时里不生效，背景会是一片空白）
  const [bgPhoto, setBgPhoto] = useState<any>(BG_BAKE_LAST)
  // 换背景用两层交叉淡：新图淡入、旧图垫在下面，避免整块下半屏"啪"地跳一下
  const [bgBack, setBgBack] = useState<any>(BG_BAKE_LAST)
  const [bgFade, setBgFade] = useState<number>(1)
  const bgFrontRef = useRef<any>(BG_BAKE_LAST)
  // 背景淡入用的计时器：连着换几本时要能全部撤掉，否则旧的"撤垫图"会把新图一起撤了
  const bgTimersRef = useRef<any[]>([])
  const bgPhotoRef = useRef<string>("")
  // 最近一次"轮播翻页"的时间：这种换书背景晚一点再淡，不和翻页动画抢帧
  const carouselTurnRef = useRef<number>(0)
  // 阅读统计：入口就在「今天已读 / 连续 N 天」这两颗胶囊上
  const [showStats, setShowStats] = useState<boolean>(false)
  // 主页是一排封面轮播：收藏夹里的书按「最近打开」排，中间那本是当前书，左右各露一点
  const boot = useMemo(() => homeSlideList(), [])
  const [slides, setSlides] = useState<HomeBook[]>(boot)
  // 不再有轮播环：slides 就是收藏列表本身，currentId 在里面的下标就是"当前这张"
  const ring = slides
  // 用「书 id」记当前这一屏，而不是下标：收藏重排 / 列表刷新时下标会错位，看起来就是"闪回第一张"
  const initCurId = (): string | null => {
    const keep = HOME_CUR_ID
    if (keep && indexOfBook(boot, keep) >= 0) return keep
    return boot.length > 0 ? boot[0].bookId : null
  }
  const [curId, setCurId] = useState<string | null>(initCurId())
  const curIdRef = useRef<string | null>(curId)
  curIdRef.current = curId
  HOME_CUR_ID = curId
  const tickRef = useRef<number>(0)
  // 轮播把手：底下信息区横滑时借它翻页
  const carouselApi = useRef<any>(null)

  // 当前这一屏：按 id 在环里找回下标；这本书不在收藏里了才退回第一屏
  const curIdxFound = indexOfBook(ring, curId)
  const curIdx = curIdxFound >= 0 ? curIdxFound : 0
  const shown: HomeBook = ring.length > 0 ? ring[curIdx] : homeBookNow()

  const bookId = shown.bookId
  const bookTitle = shown.bookTitle
  const author = shown.author
  const cover = shown.cover
  const chapterUrl = shown.chapterUrl
  const chapterTitle = shown.chapterTitle
  const startY = shown.startY
  const bgCover = shown.bgCover

  const bumpTick = () => {
    tickRef.current += 1
    setTick(tickRef.current)
  }

  /** 换背景：新图先透明叠上去，再淡入；旧图留在底下，所以中间任何一帧都不会露出底色 */
  const clearBgTimers = () => {
    const list = bgTimersRef.current
    bgTimersRef.current = []
    for (let i = 0; i < list.length; i++) clearTimeout(list[i])
  }

  const swapBg = (img: any, delay?: number) => {
    if (!img) return
    const prev = bgFrontRef.current
    bgFrontRef.current = img
    clearBgTimers()
    if (prev && prev !== img) {
      setBgBack(prev)
      setBgPhoto(img)
      setBgFade(0)
      bgTimersRef.current.push(
        setTimeout(() => {
          withAnimation(Animation.easeOut(0.45), () => setBgFade(1))
          // 淡完把垫在底下那张撤掉：平时只叠一张全屏模糊图，翻页/滚动时省一半合成开销
          bgTimersRef.current.push(setTimeout(() => setBgBack(null), 700))
        }, delay === undefined ? 20 : delay)
      )
      return
    }
    setBgPhoto(img)
    setBgFade(1)
  }

  useEffect(() => clearBgTimers, [])

  useEffect(() => {
    const url = bgCover
    // 没有 URL 时保留上一张，别清空——清空就会闪一下白底
    if (!url) return
    const hit = BG_BAKE_CACHE[url]
    if (hit) {
      BG_BAKE_LAST = hit
      if (bgPhotoRef.current !== url) {
        bgPhotoRef.current = url
        const late = carouselTurnRef.current > 0 && new Date().getTime() - carouselTurnRef.current < 1500
        swapBg(hit, late ? 160 : 20)
      }
      return
    }
    if (bgPhotoRef.current === url) return
    bgPhotoRef.current = url
    let alive = true
    // 换书那一下先让封面把淡出淡入播完（约 0.5s），再去 fetch + 解码 + 高斯模糊。
    // 模糊是同步算的，跟封面切换抢主线程就会让"有的书切换慢好几秒"。
    const wait = setTimeout(() => {
      bakeBlurPhoto(url).then(soft => {
        if (alive && soft) swapBg(soft)
      })
    }, 480)
    return () => {
      alive = false
      clearTimeout(wait)
    }
  }, [bgCover])

  // 阅读界面关闭 / 书架变动：重排轮播（刚读完那本排第一屏）并切到它
  useEffect(() => {
    return onLibraryChanged((readId: string | null) => {
      const list = homeSlideList()
      setSlides(list)
      // 阅读界面一关，「最近打开」就是刚读那本：它在收藏里就切到它（用户去书架点开别的小说也照样切）
      const keep = curIdRef.current
      let still = false
      let readIn = false
      for (let i = 0; i < list.length; i++) {
        if (list[i].bookId === keep) still = true
        if (readId && list[i].bookId === readId) readIn = true
      }
      let want: string | null = keep
      if (readId && readIn) want = readId
      else if (!still) want = list.length > 0 ? list[0].bookId : null
      if (want !== keep) {
        curIdRef.current = want
        HOME_CUR_ID = want
        setCurId(want)
      }
      bumpTick()
    })
  }, [])

  // 章序 / 总章节：和阅读页工具栏同一口径（index 是当前章在目录里的位置，total 是目录条数）
  useEffect(() => {
    if (!bookId) {
      setTotal(0)
      setIndex(-1)
      return
    }
    let alive = true
    getToc(bookId)
      .then(list => {
        if (!alive) return
        setTotal(list.length)
        let at = -1
        for (let i = 0; i < list.length; i++) {
          if (samePath(list[i].url, chapterUrl)) {
            at = i
            break
          }
        }
        setIndex(at)
      })
      .catch(() => {
        if (!alive) return
        setTotal(0)
        setIndex(-1)
      })
    return () => {
      alive = false
    }
  }, [bookId, chapterUrl, tick])

  // 换书时信息区淡入 + 轻微上浮：先透明、下一帧带缓动浮回原位
  const [infoKey, setInfoKey] = useState<string>("")
  const infoKeyRef = useRef<string>("")
  const [infoOp, setInfoOp] = useState<number>(1)
  const [infoDy, setInfoDy] = useState<number>(0)
  // 这次渲染要显示的书是否已经"就位"：不是就整体透明 + 下移 8pt（渲染期同帧生效，不会先露字）
  const infoReady = infoKey === (bookId || "")
  const infoOpacity = infoReady ? infoOp : 0
  const infoShift = infoReady ? infoDy : 8

  // 换书：信息区透明 + 下移 8pt，下一帧带缓动浮回原位。
  // 注意「透明」必须在渲染期就算出来（infoReady），不能等 effect 再 setState ——
  // effect 是画完之后才跑的，那样新文字会先不透明地露一帧，然后才淡入。
  useEffect(() => {
    const id = bookId || ""
    // 用 ref 记"已经挂上的那本"，别再把这个 effect 自己的依赖挂成 infoKey：
    // 那样 setInfoKey 会触发一轮重跑，清理把计时器清掉，动画就永远不播（字一直透明）
    if (infoKeyRef.current === id) return
    infoKeyRef.current = id
    setInfoKey(id)
    setInfoOp(0)
    setInfoDy(8)
    const timer = setTimeout(() => {
      withAnimation(Animation.easeOut(0.3), () => {
        setInfoOp(1)
        setInfoDy(0)
      })
    }, 16)
    return () => clearTimeout(timer)
  }, [bookId])

  // 主页换了哪本，其它 Tab 的背景跟着换（和主页保持同一张模糊封面）
  useEffect(() => {
    notifyHomeCur()
  }, [curId])

  // 索引里没有的收藏书，后台去起点搜封面补上（当前书排第一）；搜到后刷新轮播换上高清图
  useEffect(() => {
    const timer = setTimeout(() => {
      const books = [{ title: bookTitle, author: author }]
      for (let i = 0; i < ring.length; i++) books.push({ title: ring[i].bookTitle, author: ring[i].author })
      ensureQdCovers(books)
    }, 2500)
    return () => clearTimeout(timer)
  }, [curId, slides])

  useEffect(() => {
    return QD_COVER_CH.on(() => {
      setSlides(homeSlideList())
      bumpTick()
    })
  }, [])

  // 打开主页停几秒后后台查追更（和补封面错开，别同时抢引擎）
  useEffect(() => {
    const timer = setTimeout(() => {
      void checkFollowUpdates(false)
    }, 4500)
    return () => clearTimeout(timer)
  }, [])

  useEffect(() => FOLLOW_CH.on(bumpTick), [])

  // 章节索引加载完（或换到另一本）时，进度条沿缓动从当前长度填到新长度；
  // 章节还没读到（total 为 0）时先保持原样，避免先漏空再重填
  useEffect(() => {
    if (total <= 0 || index < 0) return
    withAnimation(Animation.easeOut(0.55), () =>
      setBarPct(100 * ((index + 1) / total))
    )
  }, [total, index])


  const percent = total > 0 && index >= 0 ? ((index + 1) / total) * 100 : 0

  // 进度条沿缓动填过去（1% → 30% 是一段动画，不是硬跳）
  const [barPct, setBarPct] = useState<number>(0)

  const now = new Date()
  const weekText = HOME_WEEK[now.getDay()] || ""
  const dateText = now.getMonth() + 1 + "月" + now.getDate() + "日"
  const todayMin = Math.max(0, Math.floor(readTodaySeconds() / 60))
  const streak = readStreakDays()

  const openBook = async () => {
    if (!bookId) return
    try {
      if (chapterUrl) {
        await openReader({
          bookId,
          bookTitle,
          startUrl: chapterUrl,
          startTitle: chapterTitle,
          startY,
          cover,
        })
      } else {
        // 详情统一大 sheet 形态，不再全屏推
        await Navigation.present({
          element: (
            <BookModal
              bookId={bookId}
              seed={{
                id: bookId,
                title: bookTitle,
                author,
                status: "",
                intro: "",
                latest: "",
                latestUrl: "",
              }}
            />
          ),
        })
      }
    } catch (e) {
      await Dialog.alert({ title: "打开失败", message: msgOf(e) })
    }
  }

  // 只有这几个地方响应：封面、作者、书名、章节名、阅读进度条
  const tapRead = tap(openBook)

  // 尺寸全部从 GeometryReader 里取固定的宽高再传给图片：封面是 3:4 的图，
  // 只给 maxWidth/maxHeight infinity + scaleToFill 时它会按高度反算出 655pt 宽，
  // 把整个 ZStack 撑到比屏幕还宽（整页左溢就是这个）。给死 width/height 就不会了。
  const pageTone = pageStyleOf(prefs.pageKey)

  return (
    <GeometryReader frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      {(box: any) => {
        const boxSize = box && box.size ? box.size : { width: 0, height: 0 }
        const bw = Math.max(1, Number(boxSize.width) || 0)
        const bh = Math.max(1, Number(boxSize.height) || 0)
        return (
          <ZStack
            alignment="top"
            frame={{ width: bw, height: bh }}
            toolbar={{ topBarLeading: <CloseButton /> }}
            navigationBarTitleDisplayMode="inline"
            onAppear={() => {
              setSlides(homeSlideList())
              bumpTick()
            }}
            sheet={{
              isPresented: showStats,
              onChanged: (v: boolean) => setShowStats(v),
              content: <ReadStatsSheet onClose={() => setShowStats(false)} />,
            }}
          >
            {/* 背景层：自己 ignoresSafeArea，按整屏宽高画，所以能顶到状态栏、也能铺到 Tab 栏底下。
                外层 ZStack 有确定宽高，它才量得到「整屏」而不是「内容有多高」。 */}
            <PhotoCanvas tone={pageTone} back={bgBack} photo={bgPhoto} fade={bgFade} url={bgPhoto ? "" : bgCover} veil={HOME_VEIL} />

            {!bookId ? (
              <VStack
                spacing={10}
                padding={{ top: 24, horizontal: 40 }}
                frame={{ width: bw, height: bh }}
              >
                <Image systemName="books.vertical" font="largeTitle" foregroundStyle="secondaryLabel" />
                <Text font="headline" foregroundStyle="secondaryLabel" multilineTextAlignment="center">
                  收藏里还没有最近打开的书
                </Text>
                <Text font="footnote" foregroundStyle="secondaryLabel" multilineTextAlignment="center">
                  去书架收藏几本、随便点开读一段，这里就会出现继续阅读
                </Text>
              </VStack>
            ) : (
              <ScrollView scrollBounceBehavior="always" frame={{ width: bw, height: bh }}>
                <VStack spacing={0} padding={{ top: 8, horizontal: 24, bottom: 130 }} frame={{ maxWidth: "infinity" }}>
                  <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                    <Text font="subheadline" foregroundStyle="secondaryLabel">
                      {weekText}
                    </Text>
                    <Text font="largeTitle" fontWeight="bold" foregroundStyle="label" lineLimit={1}>
                      {dateText}
                    </Text>
                  </VStack>

                  {/* 这两颗胶囊就是阅读统计的入口（今日已读 / 已读天数） */}
                  <HStack spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }} padding={{ top: 14 }}>
                    <HStack
                      spacing={6}
                      padding={pad(12, 7)}
                      background="rgba(255,255,255,0.55)"
                      clipShape={capsule()}
                      contentShape={capsule()}
                      onTapGesture={tap(() => setShowStats(true))}
                    >
                      <Image systemName="book.fill" font="caption" foregroundStyle="label" />
                      <Text font="footnote" fontWeight="semibold" foregroundStyle="label">
                        {"今天已读 " + todayMin + " 分钟"}
                      </Text>
                    </HStack>
                    <HStack
                      spacing={6}
                      padding={pad(12, 7)}
                      background="rgba(255,255,255,0.55)"
                      clipShape={capsule()}
                      contentShape={capsule()}
                      onTapGesture={tap(() => setShowStats(true))}
                    >
                      <Image systemName="flame.fill" font="caption" foregroundStyle="#FF3B30" />
                      <Text font="footnote" fontWeight="semibold" foregroundStyle="label">
                        {"已读 " + streak + " 天"}
                      </Text>
                    </HStack>
                  </HStack>

                  {/* 封面：始终一张居中。左右滑 / 点左右两侧 / 揭下面文字横滑都换下一本，
                      点封面上继续阅读；换书走 HomeCover 里的双缓冲交叉淡 */}
                  <HomeCover
                    items={ring}
                    currentId={curId}
                    index={curIdx}
                    width={Math.max(1, bw - 48)}
                    cardWidth={CARD_W}
                    cardHeight={CARD_H}
                    onIndex={(next: number) => {
                      carouselTurnRef.current = new Date().getTime()
                      const target = ring[next]
                      if (target) setCurId(target.bookId)
                    }}
                    onOpen={tapRead}
                    api={carouselApi}
                  />

                  <VStack
                    alignment="leading"
                    spacing={7}
                    padding={{ top: 26 }}
                    frame={{ maxWidth: "infinity" }}
                    opacity={infoOpacity}
                    offset={{ x: 0, y: infoShift }}
                    contentShape="rect"
                    simultaneousGesture={
                      DragGesture({ minDistance: 4 }).onEnded((g: any) => {
                        const tr = g && g.translation ? g.translation : { width: 0, height: 0 }
                        const tx = Number(tr.width) || 0
                        const ty = Number(tr.height) || 0
                        if (Math.abs(tx) < 44) return
                        if (Math.abs(tx) < Math.abs(ty) * 1.15) return
                        const api = carouselApi.current
                        if (api && api.go) api.go(tx < 0 ? 1 : -1)
                      })
                    }
                  >
                    <Text
                      font="footnote"
                      foregroundStyle="secondaryLabel"
                      lineLimit={1}
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                      contentShape="rect"
                      onTapGesture={tapRead}
                    >
                      {author || "佚名"}
                    </Text>
                    <Text
                      font="title2"
                      fontWeight="bold"
                      foregroundStyle="label"
                      lineLimit={3}
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                      contentShape="rect"
                      onTapGesture={tapRead}
                    >
                      {bookTitle}
                    </Text>
                    <Text
                      font="footnote"
                      foregroundStyle="secondaryLabel"
                      lineLimit={1}
                      frame={{ maxWidth: "infinity", alignment: "leading" }}
                      contentShape="rect"
                      onTapGesture={tapRead}
                    >
                      {chapterTitle || "还没开始读"}
                    </Text>
                    {/* 进度条照 Apple Books 那张的量：120×8 的胶囊，黑填充压在浅灰底轨上，右边跟百分比 */}
                    <HStack spacing={10} padding={{ top: 8 }} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect" onTapGesture={tapRead}>
                      <ZStack alignment="leading" frame={{ width: 120, height: 8 }}>
                        <Rectangle fill="rgba(120,120,128,0.24)" frame={{ width: 120, height: 8 }} clipShape={capsule()} />
                        {total > 0 && index >= 0 ? (
                          <Rectangle
                            fill="#111114"
                            frame={{ width: Math.max(8, (120 * Math.min(100, Math.max(0, barPct))) / 100), height: 8 }}
                            clipShape={capsule()}
                          />
                        ) : null}
                      </ZStack>
                      <Text font="subheadline" foregroundStyle="secondaryLabel" monospacedDigit={true}>
                        {total > 0 && index >= 0 ? Math.round(percent) + "%" : "—"}
                      </Text>
                    </HStack>
                    <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      {total > 0 && index >= 0 ? "第 " + (index + 1) + " / " + total + " 章" : "章节索引加载中…"}
                    </Text>
                    {followNewCount(bookId) > 0 ? (
                      <HStack spacing={6} alignment="center" frame={{ maxWidth: "infinity", alignment: "leading" }}>
                        <Rectangle fill={accentColor()} frame={{ width: 7, height: 7 }} clipShape={capsule()} />
                        <Text font="caption2" fontWeight="semibold" foregroundStyle={accentColor()} lineLimit={1}>
                          {"更新 " + followNewCount(bookId) + " 章 · 最新 " + ((followOf(bookId) || ({} as FollowRow)).latestTitle || "")}
                        </Text>
                      </HStack>
                    ) : null}
                  </VStack>
                </VStack>
              </ScrollView>
            )}
          </ZStack>
        )
      }}
    </GeometryReader>
  )
}

/* ==========================================================================
 * 十六、入口
 * ========================================================================== */

function App() {
  const selection = useObservable<number>(0)
  // iOS 26 才有原生的「滚动收起 Tab 栏」（收起后只剩当前页的那个图标）
  const ios26 = Number.parseInt(String((Device as any).systemVersion || ""), 10) >= 26
  // 订阅偏好：改了统一色，Tab 栏和所有挂载中的界面一起换
  usePrefs()
  // 全程盯着前后台切换，阅读计时只在 active 时累加
  useEffect(() => {
    wireScenePhase()
  }, [])
  // 把 Tab 选中项挂到模块级，榜单点起点卡片时能直接切到搜索 Tab
  useEffect(() => {
    tabSelectionRef = selection
    let prevIndex = Number(selection.value)
    const watch = (next: any) => {
      const index = Number(next === undefined ? selection.value : next)
      if (index !== 4) notifySearchLeft()
      // 值没变还收到通知 = 再次点了当前 Tab（系统会先把页面滚回顶部）
      if (index === prevIndex) TAB_RESELECT_CH.emit(index)
      prevIndex = index
    }
    selection.subscribe(watch)
    return () => {
      selection.unsubscribe(watch)
      if (tabSelectionRef === selection) tabSelectionRef = null
    }
  }, [])
  return (
    <ZStack tint={accentColor()}>
      <PageBackground />
      <TabView
        selection={selection}
        {...(ios26
          ? ({
              tabBarMinimizeBehavior: "onScrollDown",
              tabViewSearchActivation: "searchTabSelection",
            } as const)
          : ({} as Record<string, never>))}
      >
        {/* 主页排第一个：不写 navigationTitle（所以顶栏没有「主页」两个字，只有左上角那颗原生关闭钮） */}
        <Tab title="主页" systemImage="house.fill" value={0}>
          <NavigationStack>
            <HomeScreen />
          </NavigationStack>
        </Tab>
        <Tab title="榜单" systemImage="chart.bar.fill" value={1}>
          <NavigationStack>
            <RankingScreen />
          </NavigationStack>
        </Tab>
        <Tab title="书架" systemImage="books.vertical.fill" value={2}>
          <NavigationStack>
            <ShelfScreen />
          </NavigationStack>
        </Tab>
        <Tab title="设置" systemImage="gearshape.fill" value={3}>
          <NavigationStack>
            <SettingsScreen />
          </NavigationStack>
        </Tab>
        {/* 搜索独立成一个 Tab：iOS 26 会把它画成 Tab 栏右侧那颗单独的放大镜钮，
            和参考脚本一致；收起时和其它 Tab 一起缩成一颗胶囊 */}
        <Tab title="搜索" systemImage="magnifyingglass" value={4} role="search">
          <NavigationStack>
            <SearchScreen />
          </NavigationStack>
        </Tab>
      </TabView>
    </ZStack>
  )
}

async function main() {
  try {
    await Navigation.present({
      element: <App />,
      modalPresentationStyle: "fullScreen",
    })
  } finally {
    try {
      if (engine) engine.dispose()
    } catch (_) {}
    engine = null
    Script.exit()
  }
}

void main()
