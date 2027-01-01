// 闲鱼网页版 cookie 采集(http-response,不阻塞):存入本地,cookie只存本机
// 只认登录态 cookie:必须带 unb/cookie2 登录标记才保存并通知;
// _m_h5_tk 游客访问也会发,不能拿它当采集成功。cookie 变化时弹一次通知,没变不打扰
(function () {
  try {
    var h = ($request && $request.headers) || {};
    var ck = h.Cookie || h.cookie || '';
    var m = ck.match(/_m_h5_tk=([^;]+)/);
    var loggedIn = /(?:^|;\s*)(unb|cookie2)=[^;]+/.test(ck);
    if (m && loggedIn) {
      var old = '', oldLoggedIn = false;
      try {
        var raw = $persistentStore.read('XIANYU_WEB_COOKIE');
        if (raw) {
          var oc = JSON.parse(raw).cookie || '';
          var om = oc.match(/_m_h5_tk=([^;]+)/);
          if (om) old = om[1];
          oldLoggedIn = /(?:^|;\s*)(unb|cookie2)=[^;]+/.test(oc);
        }
      } catch (e) {}
      $persistentStore.write(JSON.stringify({ t: Date.now(), cookie: ck }), 'XIANYU_WEB_COOKIE');
      if (!oldLoggedIn || old !== m[1]) {
        $notification.post('闲鱼查价', 'Cookie 已更新', '网页版登录 cookie 采集成功,查价可以正常跑了');
      }
    }
  } catch (e) {}
  $done({});
})();
