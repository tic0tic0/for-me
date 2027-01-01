// 闲鱼 cookie 采集 v5(http-response,不读请求体):只存手机本地
// 限流:同来源10分钟只采一次,其余响应直接放行,避免每个App请求都被脚本拖慢
// 来源分两路:App 接口域名(acs/g-acs)存 XIANYU_APP_COOKIE,
// 网页版域名(www/h5api)存 XIANYU_WEB_COOKIE。
// 只认登录态:必须带 unb/cookie2 才保存;_m_h5_tk 游客也有,不作判断。
// 响应 Set-Cookie 里的新值合并后再存。键名清单存 XIANYU_COOKIE_META(无值)。
(function () {
  try {
    var url = ($request && $request.url) || '';
    var host = (url.match(/^https?:\/\/([^\/]+)/) || [])[1] || '';
    var isApp = /(^|\.)(acs|g-acs)\.m\.goofish\.com$/.test(host) || host.indexOf('acs.m.goofish.com') >= 0;
    // 限流先行:10分钟内采过就直接放行,不碰这个响应
    var meta0 = {};
    try { meta0 = JSON.parse($persistentStore.read('XIANYU_COOKIE_META') || '{}'); } catch (e) {}
    var lastT = (meta0[isApp ? 'app' : 'web'] || {}).t || 0;
    if (Date.now() - lastT < 10 * 60 * 1000) { $done({}); return; }
    var h = ($request && $request.headers) || {};
    var ck = h.Cookie || h.cookie || '';
    if (!ck) { $done({}); return; }

    function parseCookie(s) {
      var map = {}, order = [];
      s.split(';').forEach(function (p) {
        var i = p.indexOf('=');
        if (i <= 0) return;
        var k = p.slice(0, i).trim(), v = p.slice(i + 1).trim();
        if (!k) return;
        if (!(k in map)) order.push(k);
        map[k] = v;
      });
      return { map: map, order: order };
    }
    function stringify(c) {
      return c.order.map(function (k) { return k + '=' + c.map[k]; }).join('; ');
    }

    var c = parseCookie(ck);
    // 合并响应下发的新 cookie(只认已知键,避免把 expires/path 等属性混进来)
    var rh = ($response && $response.headers) || {};
    var sc = rh['Set-Cookie'] || rh['set-cookie'] || '';
    if (Array.isArray(sc)) sc = sc.join(', ');
    if (sc) {
      ['_m_h5_tk_enc', '_m_h5_tk', 'cookie2', 'unb', 'sgcookie', '_tb_token_', 'tracknick', 'xlly_s', 'tfstk', 'csg', 'cna', 't'].forEach(function (name) {
        var m = sc.match(new RegExp('(?:^|,\\s*)' + name.replace(/_/g, '_') + '=([^;,]+)'));
        if (m) {
          if (!(name in c.map)) c.order.push(name);
          c.map[name] = m[1];
        }
      });
    }

    var loggedIn = !!(c.map.unb || c.map.cookie2);
    if (!loggedIn) { $done({}); return; }

    var storeKey = isApp ? 'XIANYU_APP_COOKIE' : 'XIANYU_WEB_COOKIE';
    var merged = stringify(c);
    var prev = null;
    try { prev = JSON.parse($persistentStore.read(storeKey) || 'null'); } catch (e) {}
    var changed = !prev || prev.cookie !== merged;
    if (changed) {
      $persistentStore.write(JSON.stringify({ t: Date.now(), host: host, cookie: merged }), storeKey);
    }
    // 元信息:只存键名和时间,供 Muse 核对采集是否触发、App cookie 有哪些键
    var meta = {};
    try { meta = JSON.parse($persistentStore.read('XIANYU_COOKIE_META') || '{}'); } catch (e) {}
    meta[isApp ? 'app' : 'web'] = { t: Date.now(), host: host, keys: c.order };
    $persistentStore.write(JSON.stringify(meta), 'XIANYU_COOKIE_META');

    // 通知:网页版采集成功弹(5分钟防刷屏);App 路静默(天天开 App,不能吵)
    if (!isApp && changed) {
      var last = parseInt($persistentStore.read('XIANYU_COOKIE_NOTIFY_T') || '0', 10) || 0;
      if (Date.now() - last > 5 * 60 * 1000) {
        $persistentStore.write(String(Date.now()), 'XIANYU_COOKIE_NOTIFY_T');
        $notification.post('闲鱼查价', 'Cookie 已更新', '网页版登录 cookie 采集成功,查价可以正常跑了');
      }
    }
  } catch (e) {}
  $done({});
})();
