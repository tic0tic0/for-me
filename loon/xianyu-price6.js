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
// 闲鱼查价 v4:网页版 pc.search(MD5 签名),结果存本地
// cookie 来源:优先 App 采集(XIANYU_APP_COOKIE),失败回退网页版(XIANYU_WEB_COOKIE)。
// 令牌自愈:_m_h5_tk 过期/缺失时,服务器在响应 Set-Cookie 下发新令牌,
// 合并进 cookie、重新签名自动重试(最多3次),不用重新登录。
(function () {
  var args = [];
  try {
    var a = $argument;
    if (typeof a === 'string') { a = a.trim(); a = a.replace(/^\[|\]$/g, ''); args = a.split(',').map(function (x) { return x.trim().replace(/^"|"$/g, ''); }); }
    else if (Array.isArray(a)) args = a;
  } catch (e) {}
  var keyword = args[0] || '渔民湾';
  var silent = String(args[1] === undefined ? 'true' : args[1]).toLowerCase() === 'true';
  // args[2] 可选:指定来源 app/web(手动验证用),不填则 app 优先、web 兜底
  var forceSource = (args[2] || '').toLowerCase();

  function save(obj) {
    obj.t = Date.now(); obj.keyword = keyword;
    try { $persistentStore.write(JSON.stringify(obj), 'XIANYU_PRICE_RESULT'); } catch (e) {}
    if (!silent) $notification.post('闲鱼查价', keyword, obj.msg || '');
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
      if (o && o.cookie) return { name: name, storeKey: key, cookie: parseCookie(o.cookie), collectedAt: o.t || null };
    } catch (e) {}
    return null;
  }

  var sources = [];
  if (forceSource === 'app' || forceSource === 'web') {
    var only = loadSource(forceSource);
    if (only) sources.push(only);
  } else {
    var app = loadSource('app'), web = loadSource('web');
    if (app) sources.push(app);
    if (web) sources.push(web);
  }
  if (!sources.length) {
    save({ ok: false, msg: '还没有可用cookie:打开闲鱼App逛一下(自动采集)或在Safari打开闲鱼网页版登录' });
    return;
  }

  var failures = [];
  function attemptSource(idx) {
    if (idx >= sources.length) {
      save({ ok: false, msg: '查价失败:' + failures.join(' | ') });
      return;
    }
    var src = sources[idx];
    var tries = 0;
    function attempt() {
      tries++;
      var tk = src.cookie.map['_m_h5_tk'] || '';
      var token = tk.split('_')[0];
      var appKey = '34839810';
      var t = Date.now();
      var data = JSON.stringify({
        pageNumber: 1, keyword: keyword, fromFilter: true, rowsPerPage: 30,
        sortValue: '', sortField: '', customDistance: '', gps: '',
        propValueStr: {}, customGps: '', searchReqFromPage: 'pcSearch',
        extraFilterValue: JSON.stringify({ divisionList: [{ province: '江西', city: '赣州' }] }), userPositionJson: '{}'
      });
      var sign = md5utf8(token + '&' + t + '&' + appKey + '&' + data);
      var url = 'https://h5api.m.goofish.com/h5/mtop.taobao.idlemtopsearch.pc.search/1.0/'
        + '?jsv=2.7.2&appKey=' + appKey + '&t=' + t + '&sign=' + sign
        + '&v=1.0&type=originaljson&accountSite=xianyu&dataType=json&timeout=20000'
        + '&api=mtop.taobao.idlemtopsearch.pc.search&sessionOption=AutoLoginOnly';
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
        if (err || !body) {
          failures.push(src.name + ':请求失败 ' + String(err || 'empty'));
          attemptSource(idx + 1);
          return;
        }
        var prices = [], items = [], rawCount = 0;
        try {
          var jj = JSON.parse(body);
          var list = (jj && jj.data && jj.data.resultList) || [];
          rawCount = list.length;
          var best = {};
          list.forEach(function (it) {
            var main = (((it || {}).data || {}).item || {}).main || {};
            var ex = main.exContent || {};
            var a = ((main.clickParam || {}).args) || {};
            var price = parseFloat(a.price || ex.soldPrice || 0);
            var title = String(ex.title || '');
            if (!(price > 0) || title.indexOf('渔民湾') < 0) return;
            var seller = a.seller_id || ex.userNickName || title;
            if (best[seller] && String(ex.itemId || '') > (best[seller].itemId || '')) best[seller].itemId = String(ex.itemId || '');
            if (!best[seller] || price < best[seller].price) {
              best[seller] = { price: price, nick: ex.userNickName || '', itemId: String(ex.itemId || '') };
            }
          });
          Object.keys(best).forEach(function (k) { items.push(best[k]); });
          items.sort(function (x, y) { return x.price - y.price; });
          prices = items.map(function (x) { return x.price; });
        } catch (e) {}
        if (!prices.length) {
          var re = /"price"\s*:\s*"?([\d]+(?:\.[\d]+)?)/g, mm;
          while ((mm = re.exec(body)) !== null) { var p = parseFloat(mm[1]); if (p > 0) prices.push(p); }
        }
        var tokenErr = /FAIL_SYS_TOKEN|TOKEN_EXOIRED|TOKEN_EMPTY|令牌过期/.test(body);
        // 不管成败,响应下发的新 cookie 都合并存回(令牌续命)
        var merged = mergeSetCookie(src.cookie, resp);
        if (merged) {
          try { $persistentStore.write(JSON.stringify({ t: Date.now(), cookie: stringify(src.cookie) }), src.storeKey); } catch (e) {}
        }
        if (prices.length) {
          prices.sort(function (x, y) { return x - y; });
          var median = prices[Math.floor(prices.length / 2)];
          var tkNow = src.cookie.map['_m_h5_tk'] || '';
          var exp = parseInt((tkNow.split('_')[1] || ''), 10) || null;
          save({ ok: true, source: src.name, tries: tries, count: prices.length, rawCount: rawCount, min: prices[0], median: median,
                 prices: prices.slice(0, 30), items: items.slice(0, 30), tokenExp: exp,
                 msg: '去重后' + prices.length + '个卖家 最低' + prices[0] + ' 中位' + median + ' (' + src.name + ',第' + tries + '次)' });
          return;
        }
        if (tokenErr && tries < 3) { attempt(); return; }
        var ret = (body.match(/"ret"\s*:\s*\[([^\]]{0,160})\]/) || [])[1] || body.slice(0, 160);
        failures.push(src.name + '(' + tries + '次):' + ret.replace(/\s+/g, ' '));
        attemptSource(idx + 1);
      });
    }
    attempt();
  }
  attemptSource(0);
})();
