function md5utf8(input){
  var str=unescape(encodeURIComponent(input));
  var S=[7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  var K=[];for(var i=0;i<64;i++)K[i]=Math.floor(Math.abs(Math.sin(i+1))*4294967296);
  var bytes=[];for(var i=0;i<str.length;i++)bytes.push(str.charCodeAt(i)&0xff);
  var bitLen=bytes.length*8;
  bytes.push(0x80);while(bytes.length%64!==56)bytes.push(0);
  for(var i=0;i<8;i++)bytes.push(Math.floor(bitLen/Math.pow(2,8*i))&0xff);
  var a0=0x67452301,b0=0xefcdab89,c0=0x98badcfe,d0=0x10325476;
  function rotl(x,c){return (x<<c)|(x>>>(32-c))}
  for(var chunk=0;chunk<bytes.length;chunk+=64){
    var M=[];for(var i=0;i<16;i++){var j=chunk+i*4;M[i]=bytes[j]|(bytes[j+1]<<8)|(bytes[j+2]<<16)|(bytes[j+3]<<24)}
    var A=a0,B=b0,C=c0,D=d0;
    for(var i=0;i<64;i++){
      var F,g;
      if(i<16){F=(B&C)|(~B&D);g=i}
      else if(i<32){F=(D&B)|(~D&C);g=(5*i+1)%16}
      else if(i<48){F=B^C^D;g=(3*i+5)%16}
      else{F=C^(B|~D);g=(7*i)%16}
      F=(F+A+K[i]+M[g])|0;
      A=D;D=C;C=B;
      B=(B+rotl(F,S[i]))|0;
    }
    a0=(a0+A)|0;b0=(b0+B)|0;c0=(c0+C)|0;d0=(d0+D)|0;
  }
  function hex(n){var s='';for(var j=0;j<4;j++){var b=(n>>>(j*8))&0xff;s+=('0'+b.toString(16)).slice(-2)}return s}
  return hex(a0)+hex(b0)+hex(c0)+hex(d0);
}
// 闲鱼定时一键擦亮:拉自己在售列表,逐个调 mtop.taobao.idle.item.polish
// cookie 优先 App 采集、回退网页版;令牌过期接 Set-Cookie 自动重试(同查价 v4)。
// 免费擦亮每宝贝每天一次:当天第二次跑服务器回已擦亮类提示,算正常跳过。
// 结果存 XIANYU_POLISH_RESULT 供 Muse 读取。
(function () {
  var args = [];
  try {
    var a = $argument;
    if (typeof a === 'string') { a = a.trim(); a = a.replace(/^\[|\]$/g, ''); args = a.split(',').map(function (x) { return x.trim().replace(/^"|"$/g, ''); }); }
    else if (Array.isArray(a)) args = a;
  } catch (e) {}
  var silent = String(args[0] === undefined ? 'true' : args[0]).toLowerCase() === 'true';

  function save(obj) {
    obj.t = Date.now();
    try { $persistentStore.write(JSON.stringify(obj), 'XIANYU_POLISH_RESULT'); } catch (e) {}
    if (!silent) $notification.post('闲鱼擦亮', obj.ok ? '完成' : '失败', obj.msg || '');
    $done();
  }
  function parseCookie(s) {
    var map = {}, order = [];
    (s || '').split(';').forEach(function (p) {
      var i = p.indexOf('=');
      if (i <= 0) return;
      var k = p.slice(0, i).trim(), v = p.slice(i + 1).trim();
      if (!k) return;
      if (!(k in map)) order.push(k);
      map[k] = v;
    });
    return { map: map, order: order };
  }
  function stringify(c) { return c.order.map(function (k) { return k + '=' + c.map[k]; }).join('; '); }
  function mergeSetCookie(c, resp) {
    var rh = (resp && resp.headers) || {};
    var sc = rh['Set-Cookie'] || rh['set-cookie'] || '';
    if (Array.isArray(sc)) sc = sc.join(', ');
    if (!sc) return false;
    var changed = false;
    ['_m_h5_tk_enc', '_m_h5_tk', 'cookie2', 'unb', 'sgcookie', '_tb_token_', 'tracknick', 'xlly_s', 'tfstk', 'csg', 'cna', 't'].forEach(function (name) {
      var m = sc.match(new RegExp('(?:^|,\\s*)' + name + '=([^;,]+)'));
      if (m && c.map[name] !== m[1]) {
        if (!(name in c.map)) c.order.push(name);
        c.map[name] = m[1];
        changed = true;
      }
    });
    return changed;
  }
  function loadSource(name) {
    var key = name === 'app' ? 'XIANYU_APP_COOKIE' : 'XIANYU_WEB_COOKIE';
    try {
      var o = JSON.parse($persistentStore.read(key) || 'null');
      if (o && o.cookie) return { name: name, storeKey: key, cookie: parseCookie(o.cookie) };
    } catch (e) {}
    return null;
  }
  var src = loadSource('app') || loadSource('web');
  if (!src) { save({ ok: false, msg: '还没有可用cookie:打开闲鱼App逛一下自动采集' }); return; }

  // 通用 mtop 调用:令牌过期自动换新重试,最多3次
  function mtop(api, dataObj, cb) {
    var tries = 0;
    function attempt() {
      tries++;
      var tk = src.cookie.map['_m_h5_tk'] || '';
      var token = tk.split('_')[0];
      var appKey = '34839810';
      var t = Date.now();
      var data = JSON.stringify(dataObj);
      var sign = md5utf8(token + '&' + t + '&' + appKey + '&' + data);
      var url = 'https://h5api.m.goofish.com/h5/' + api + '/1.0/'
        + '?jsv=2.7.2&appKey=' + appKey + '&t=' + t + '&sign=' + sign
        + '&v=1.0&type=originaljson&accountSite=xianyu&dataType=json&timeout=20000'
        + '&api=' + api + '&sessionOption=AutoLoginOnly';
      $httpClient.post({
        url: url,
        headers: {
          'cookie': stringify(src.cookie),
          'content-type': 'application/x-www-form-urlencoded',
          'referer': 'https://www.goofish.com/',
          'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
        },
        body: 'data=' + encodeURIComponent(data)
      }, function (err, resp, body) {
        if (err || !body) { cb('请求失败:' + String(err || 'empty'), null, tries); return; }
        if (mergeSetCookie(src.cookie, resp)) {
          try { $persistentStore.write(JSON.stringify({ t: Date.now(), cookie: stringify(src.cookie) }), src.storeKey); } catch (e) {}
        }
        var json = null;
        try { json = JSON.parse(body); } catch (e) {}
        var ret = (json && json.ret && json.ret[0]) || '';
        if (/FAIL_SYS_TOKEN|TOKEN_EXOIRED|TOKEN_EMPTY/.test(ret) && tries < 3) { attempt(); return; }
        cb(null, { ret: ret, json: json, body: body }, tries);
      });
    }
    attempt();
  }

  var userId = src.cookie.map['unb'] || src.cookie.map['munb'] || '';
  if (!userId) { save({ ok: false, source: src.name, msg: 'cookie里没有unb/munb,无法拉在售列表' }); return; }

  // 在售列表分页拉(每页30条会被拒,实测超限;用20条/页,最多5页)
  var allItems = [], allSeen = {}, page = 1, triedWeb = false, lastData = {}, lastCardCount = null;
  function fetchPage() {
  mtop('mtop.idle.web.xyh.item.list',
    { needGroupInfo: true, pageNumber: page, userId: String(userId), pageSize: 20 },
    function (err, res) {
      if (err) { save({ ok: false, source: src.name, msg: '拉在售列表失败:' + err }); return; }
      if (!/SUCCESS/.test(res.ret)) {
        // App cookie 会话可能不被账号接口认,换网页版 cookie 重试一次
        if (src.name === 'app' && !triedWeb) {
          var web = loadSource('web');
          if (web) {
            triedWeb = true;
            src = web;
            userId = src.cookie.map['unb'] || src.cookie.map['munb'] || userId;
            page = 1; allItems = []; allSeen = {};
            fetchPage();
            return;
          }
        }
        save({ ok: false, source: src.name, msg: '拉在售列表被拒:' + res.ret, bodyHead: res.body.slice(0, 200) });
        return;
      }
      // 从 cardList 里递归找带 itemId 的对象
      var items = [], seen = {};
      function walk(o) {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) { o.forEach(walk); return; }
        var id = o.itemId || o.item_id || o.id;
        if (id && /^\d{9,}$/.test(String(id)) && (o.title || o.itemTitle || o.name)) {
          if (!seen[id]) {
            seen[id] = true;
            items.push({ id: String(id), title: String(o.title || o.itemTitle || o.name).slice(0, 40),
                         status: (o.itemStatus !== undefined ? o.itemStatus : (o.status !== undefined ? o.status : null)) });
          }
        }
        Object.keys(o).forEach(function (k) { walk(o[k]); });
      }
      var data = (res.json && res.json.data) || {};
      lastData = data;
      lastCardCount = Array.isArray(data.cardList) ? data.cardList.length : null;
      walk(data.cardList || data);
      var fresh = items.filter(function (it) { return !allSeen[it.id]; });
      fresh.forEach(function (it) { allSeen[it.id] = true; allItems.push(it); });
      if (fresh.length && page < 5) { page++; fetchPage(); return; }
      items = allItems;
      if (!items.length) {
        save({ ok: false, source: src.name, msg: '在售列表里没找到宝贝', dataKeys: Object.keys(lastData),
               cardCount: lastCardCount,
               firstCardKeys: (lastData.cardList && lastData.cardList[0]) ? Object.keys(lastData.cardList[0]) : null });
        return;
      }
      items = items.filter(function (it) { return it.status === null || it.status === 0 || it.status === '0'; }).slice(0, 30);
      var results = [], idx = 0;
      function next() {
        if (idx >= items.length) {
          var okN = results.filter(function (r) { return r.state === 'ok'; }).length;
          var alreadyN = results.filter(function (r) { return r.state === 'already'; }).length;
          var failN = results.length - okN - alreadyN;
          save({ ok: failN === 0, source: src.name, total: results.length, polished: okN, already: alreadyN, failed: failN,
                 items: results,
                 msg: '共' + results.length + '件 擦亮' + okN + ' 已擦过' + alreadyN + ' 失败' + failN });
          return;
        }
        var item = items[idx++];
        mtop('mtop.taobao.idle.item.polish', { itemId: item.id }, function (e2, r2) {
          var state, ret = e2 || (r2 && r2.ret) || '';
          if (!e2 && /SUCCESS/.test(ret)) state = 'ok';
          else if (/已擦亮|擦亮过|重复|明天|次数|上限|冷却|一天只能|DUPLICATE|already/i.test(ret)) state = 'already';
          else state = 'fail';
          results.push({ id: item.id, title: item.title, status: item.status, state: state, ret: String(ret).slice(0, 120) });
          if (typeof setTimeout === 'function' && idx < items.length) setTimeout(next, 2500);
          else next();
        });
      }
      next();
    });
  }
  fetchPage();
})();
