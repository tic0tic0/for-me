/**
 * 电脑唤醒 · Loon 插件脚本
 * 拦截 http://wol.loon/ 返回一个模拟网页，点按钮时由本脚本代发唤醒请求。
 *
 * 能力边界（2026-12-27 在真机 Loon 3.5.5 上探针确认）：
 * Loon 脚本没有原始 UDP 接口（无 $udp/$socket），发不了真正的魔术包载荷。
 * 能用的是两条近似路线，脚本会全都试一遍：
 * 1. $dns.query 指定服务器为电脑地址:9 —— 这会真的发出 UDP 包到电脑
 *    （本地可发广播地址、异地发公网 IPv6 单播），但包里是 DNS 查询格式，
 *    不是魔术包图案。电脑睡眠且网卡开「唤醒模式匹配/定向包唤醒」时可能叫醒。
 * 2. $httpClient 向电脑 9/7/检测端口发带魔术包载荷的 HTTP 请求（TCP）——
 *    电脑睡眠时连接请求本身可能触发模式匹配唤醒；完全关机时握手完不成。
 * 完全关机（S5）只认魔术包图案，这条路大概率无效，仍需路由器代发。
 * 发完后网页会轮询检测端口（默认 Sunshine 47990）确认电脑是否上线。
 */

var STORE_KEY = "wol_pc_config_v1";
var DEFAULTS = {
  mac: "",
  ipv6: "",
  ipv4: "",
  broadcast: "255.255.255.255",
  port: "9",
  checkPort: "47990"
};

function loadConfig() {
  try {
    var raw = $persistentStore.read(STORE_KEY);
    if (raw) {
      var saved = JSON.parse(raw);
      var cfg = {};
      for (var k in DEFAULTS) cfg[k] = saved[k] != null ? String(saved[k]) : DEFAULTS[k];
      return cfg;
    }
  } catch (e) {}
  var copy = {};
  for (var key in DEFAULTS) copy[key] = DEFAULTS[key];
  return copy;
}

function saveConfig(cfg) {
  $persistentStore.write(JSON.stringify(cfg), STORE_KEY);
}

function parseMac(mac) {
  var hex = String(mac || "").replace(/[^0-9a-fA-F]/g, "");
  if (hex.length !== 12) return null;
  var bytes = [];
  for (var i = 0; i < 12; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  return bytes;
}

function magicPacket(mac) {
  var macBytes = parseMac(mac);
  if (!macBytes) return null;
  var packet = new Uint8Array(102);
  for (var i = 0; i < 6; i++) packet[i] = 0xff;
  for (var r = 0; r < 16; r++) packet.set(macBytes, 6 + r * 6);
  return packet;
}

function hostForUrl(host) {
  host = String(host || "").trim();
  if (host.indexOf(":") >= 0 && host.charAt(0) !== "[") return "[" + host + "]";
  return host;
}

function dnsAttempt(server, domain) {
  return new Promise(function (resolve) {
    if (typeof $dns === "undefined" || !$dns || typeof $dns.query !== "function") {
      resolve({ target: server, kind: "udp-dns", ok: false, note: "当前 Loon 没有 $dns.query" });
      return;
    }
    try {
      $dns.query(
        { domain: domain, protocol: "udp", server: server, timeout: 1500 },
        function (error, result) {
          if (!error) {
            resolve({ target: server, kind: "udp-dns", ok: true, note: "有响应" });
          } else if (error.code === "TIMEOUT") {
            // 包已发出、对方没回 DNS 响应——唤醒场景下这正是预期结果
            resolve({ target: server, kind: "udp-dns", ok: true, note: "UDP 包已发出（无响应，符合预期）" });
          } else {
            resolve({
              target: server,
              kind: "udp-dns",
              ok: false,
              note: "发送失败 " + (error.code || "") + " " + (error.message || "")
            });
          }
        }
      );
    } catch (e) {
      resolve({ target: server, kind: "udp-dns", ok: false, note: "异常 " + String(e && e.message ? e.message : e) });
    }
  });
}

function httpAttempt(url, packet) {
  return new Promise(function (resolve) {
    try {
      $httpClient.post(
        {
          url: url,
          timeout: 2000,
          node: "DIRECT",
          headers: { "Content-Type": "application/octet-stream" },
          body: packet
        },
        function (error, response) {
          if (!error && response) {
            resolve({ target: url, kind: "tcp-http", ok: true, note: "已连通，状态 " + response.status });
          } else {
            resolve({
              target: url,
              kind: "tcp-http",
              ok: false,
              note: "连接未完成（睡眠/关机时正常）：" + String(error || "无响应")
            });
          }
        }
      );
    } catch (e) {
      resolve({ target: url, kind: "tcp-http", ok: false, note: "异常 " + String(e && e.message ? e.message : e) });
    }
  });
}

function delay(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

async function doWake(cfg) {
  var packet = magicPacket(cfg.mac);
  if (!packet) {
    return { ok: false, message: "MAC 地址不对，要填有线网卡的 12 位十六进制地址，如 AA:BB:CC:DD:EE:FF", attempts: [] };
  }
  var port = parseInt(cfg.port, 10) || 9;
  var macHex = String(cfg.mac).replace(/[^0-9a-fA-F]/g, "").toLowerCase();
  var domain = "wake-" + macHex + ".wol.loon";
  var attempts = [];

  // 1) UDP 定向包（借 $dns.query 发出）：广播 + IPv4 单播 + IPv6 单播，两轮
  var dnsServers = [];
  var broadcast = String(cfg.broadcast || "").trim();
  var ipv4 = String(cfg.ipv4 || "").trim();
  var ipv6 = String(cfg.ipv6 || "").trim();
  if (broadcast) dnsServers.push(broadcast + ":" + port);
  if (ipv4 && ipv4 !== broadcast) dnsServers.push(ipv4 + ":" + port);
  if (ipv6) dnsServers.push(hostForUrl(ipv6) + ":" + port);
  for (var round = 0; round < 2; round++) {
    for (var i = 0; i < dnsServers.length; i++) {
      attempts.push(await dnsAttempt(dnsServers[i], domain));
    }
    if (round === 0) await delay(300);
  }

  // 2) TCP 连接尝试（带魔术包载荷）：IPv6 / IPv4 的 9、7、检测端口
  var hosts = [];
  if (ipv6) hosts.push(ipv6);
  if (ipv4) hosts.push(ipv4);
  var checkPort = parseInt(cfg.checkPort, 10) || 47990;
  var ports = [port, 7, checkPort].filter(function (p, idx, arr) {
    return arr.indexOf(p) === idx;
  });
  for (var h = 0; h < hosts.length; h++) {
    for (var p = 0; p < ports.length; p++) {
      attempts.push(await httpAttempt("http://" + hostForUrl(hosts[h]) + ":" + ports[p] + "/", packet));
    }
  }

  var sent = attempts.filter(function (a) {
    return a.ok;
  }).length;
  return {
    ok: sent > 0,
    message:
      sent > 0
        ? "唤醒请求已发出（" + sent + "/" + attempts.length + " 条送达或已发出），正在等电脑上线…"
        : "唤醒请求一条都没发出去，检查填写的地址和 Loon 是否在运行",
    attempts: attempts
  };
}

function checkOne(url) {
  return new Promise(function (resolve) {
    try {
      $httpClient.get(
        { url: url, timeout: 2500, node: "DIRECT", insecure: true },
        function (error, response) {
          if (!error && response) resolve({ url: url, online: true, note: "状态 " + response.status });
          else resolve({ url: url, online: false, note: String(error || "无响应") });
        }
      );
    } catch (e) {
      resolve({ url: url, online: false, note: String(e && e.message ? e.message : e) });
    }
  });
}

async function doCheck(cfg) {
  var hosts = [];
  if (String(cfg.ipv6 || "").trim()) hosts.push(String(cfg.ipv6).trim());
  if (String(cfg.ipv4 || "").trim()) hosts.push(String(cfg.ipv4).trim());
  if (hosts.length === 0) return { online: false, message: "先填电脑的 IPv6 或局域网 IPv4 才能检测在线", details: [] };
  var checkPort = parseInt(cfg.checkPort, 10) || 47990;
  var details = [];
  for (var i = 0; i < hosts.length; i++) {
    var base = hostForUrl(hosts[i]) + ":" + checkPort;
    var httpsResult = await checkOne("https://" + base + "/");
    details.push(httpsResult);
    if (httpsResult.online) return { online: true, message: "电脑在线 ✅", details: details };
    var httpResult = await checkOne("http://" + base + "/");
    details.push(httpResult);
    if (httpResult.online) return { online: true, message: "电脑在线 ✅", details: details };
  }
  return { online: false, message: "电脑不在线（或检测端口 " + checkPort + " 没开服务）", details: details };
}

function esc(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function pageHtml(cfg) {
  var fields = [
    ["mac", "MAC 地址（必填）", "AA:BB:CC:DD:EE:FF", "有线网卡的物理地址，Windows 里 ipconfig /all 查看"],
    ["ipv6", "电脑 IPv6 / DDNS 域名（异地用）", "240e:xxxx::xxxx 或 xxx.example.com", "IPv6 会变，建议填 DDNS 域名"],
    ["ipv4", "电脑局域网 IPv4（本地用）", "192.168.1.50", ""],
    ["broadcast", "本地广播地址", "255.255.255.255", "发不出去时试网段广播，如 192.168.1.255"],
    ["port", "唤醒端口", "9", ""],
    ["checkPort", "上线检测端口", "47990", "默认 Sunshine 网页端口 47990"]
  ];
  var inputs = fields
    .map(function (f) {
      return (
        '<label>' + f[1] + "</label>" +
        '<input id="' + f[0] + '" value="' + esc(cfg[f[0]]) + '" placeholder="' + esc(f[2]) +
        '" autocapitalize="off" autocorrect="off" spellcheck="false">' +
        (f[3] ? '<div class="hint">' + f[3] + "</div>" : "")
      );
    })
    .join("\n");

  return (
    "<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"utf-8\">" +
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
    "<title>电脑唤醒</title><style>" +
    "body{font-family:-apple-system,sans-serif;margin:0;padding:24px 20px 40px;background:#f2f2f7;color:#1c1c1e}" +
    "@media(prefers-color-scheme:dark){body{background:#000;color:#f2f2f7}input{background:#1c1c1e;color:#f2f2f7;border-color:#38383a}.card{background:#1c1c1e}}" +
    "h1{font-size:26px;margin:0 0 6px}.sub{color:#8e8e93;font-size:14px;margin-bottom:18px;line-height:1.5}" +
    ".card{background:#fff;border-radius:16px;padding:16px;margin-bottom:16px}" +
    "label{display:block;font-size:13px;font-weight:600;color:#8e8e93;margin:12px 0 4px}" +
    "label:first-child{margin-top:0}" +
    "input{width:100%;box-sizing:border-box;font-size:16px;padding:10px 12px;border:1px solid #d1d1d6;border-radius:10px;background:#fff}" +
    ".hint{font-size:12px;color:#8e8e93;margin-top:4px}" +
    "button{width:100%;font-size:17px;font-weight:600;padding:14px;border:0;border-radius:999px;margin-top:12px}" +
    "#wake{background:#1f7ae0;color:#fff}#check{background:rgba(120,120,128,.16);color:inherit}" +
    "button:disabled{opacity:.5}" +
    "#status{font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-all;margin-top:14px}" +
    "</style></head><body>" +
    "<h1>⏻ 电脑唤醒</h1>" +
    '<div class="sub">点按钮后由 Loon 插件代发唤醒请求（UDP 定向包 + TCP 连接尝试）。' +
    "对睡眠中的电脑可能有效；完全关机只认魔术包，Loon 发不了那种包，仍需路由器代发。</div>" +
    '<div class="card">' + inputs + "</div>" +
    '<button id="wake">唤醒电脑</button>' +
    '<button id="check">检测是否在线</button>' +
    '<div id="status"></div>' +
    "<script>" +
    "var ids=['mac','ipv6','ipv4','broadcast','port','checkPort'];" +
    "function cfg(){var o={};ids.forEach(function(id){o[id]=document.getElementById(id).value.trim()});return o}" +
    "function show(t){document.getElementById('status').textContent=t}" +
    "function busy(b){document.getElementById('wake').disabled=b;document.getElementById('check').disabled=b}" +
    "async function post(path,body){var r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});return r.json()}" +
    "async function save(){await post('/api/save',cfg())}" +
    "document.getElementById('check').onclick=async function(){busy(true);show('检测中…');" +
    "try{await save();var r=await post('/api/check');show(r.message+'\\n'+(r.details||[]).map(function(d){return d.url+' → '+d.note}).join('\\n'))}" +
    "catch(e){show('出错：'+e.message)}busy(false)};" +
    "document.getElementById('wake').onclick=async function(){busy(true);show('正在发唤醒请求…');" +
    "try{await save();var r=await post('/api/wake');" +
    "var lines=[r.message].concat((r.attempts||[]).map(function(a){return (a.ok?'✓ ':'✗ ')+a.target+' '+a.note}));" +
    "show(lines.join('\\n'));" +
    "if(r.ok){var waited=0;var timer=setInterval(async function(){waited+=3;" +
    "try{var c=await post('/api/check');if(c.online){clearInterval(timer);show(lines.join('\\n')+'\\n电脑已上线 ✅（约 '+waited+' 秒）');busy(false);return}}" +
    "catch(e){}" +
    "if(waited>=90){clearInterval(timer);show(lines.join('\\n')+'\\n90 秒内没检测到上线：可能检测端口不对、电脑还在开机，或关机状态下这类请求叫不醒（需路由器代发魔术包）');busy(false)}" +
    "else{show(lines.join('\\n')+'\\n等电脑上线…已等 '+waited+' 秒')}},3000);return}" +
    "}catch(e){show('出错：'+e.message)}busy(false)};" +
    "</script></body></html>"
  );
}

function reply(status, contentType, body) {
  $done({
    response: {
      status: status,
      headers: { "Content-Type": contentType, "Cache-Control": "no-store" },
      body: body
    }
  });
}

function replyJson(obj) {
  reply(200, "application/json; charset=utf-8", JSON.stringify(obj));
}

(async function main() {
  var url = ($request && $request.url) || "";
  var path = url.replace(/^https?:\/\/[^\/]+/, "").split("?")[0] || "/";
  var cfg = loadConfig();
  try {
    if (path === "/" || path === "/index.html") {
      reply(200, "text/html; charset=utf-8", pageHtml(cfg));
    } else if (path === "/api/ping") {
      replyJson({
        ok: true,
        loon: typeof $loon !== "undefined" ? String($loon) : "",
        dnsQuery: typeof $dns !== "undefined" && $dns ? typeof $dns.query : "undefined"
      });
    } else if (path === "/api/save") {
      var body = {};
      try {
        body = JSON.parse($request.body || "{}");
      } catch (e) {}
      for (var k in DEFAULTS) if (body[k] != null) cfg[k] = String(body[k]).trim();
      saveConfig(cfg);
      replyJson({ ok: true });
    } else if (path === "/api/wake") {
      replyJson(await doWake(cfg));
    } else if (path === "/api/check") {
      replyJson(await doCheck(cfg));
    } else {
      reply(404, "text/plain; charset=utf-8", "not found: " + path);
    }
  } catch (e) {
    replyJson({ ok: false, message: "脚本出错：" + String(e && e.message ? e.message : e) });
  }
})();
