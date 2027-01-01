// 闲鱼网页版 cookie 采集(http-response,不阻塞):存入本地,cookie只存本机
// 只认登录态 cookie:必须带 unb/cookie2 登录标记才保存;
// _m_h5_tk 游客访问也会发,不能拿它当采集成功。
// 通知:登录态采集成功就弹,5分钟内只弹一次防刷屏(刷新页面会触发很多请求)
(function () {
  try {
    var h = ($request && $request.headers) || {};
    var ck = h.Cookie || h.cookie || '';
    var m = ck.match(/_m_h5_tk=([^;]+)/);
    var loggedIn = /(?:^|;\s*)(unb|cookie2)=[^;]+/.test(ck);
    if (m && loggedIn) {
      $persistentStore.write(JSON.stringify({ t: Date.now(), cookie: ck }), 'XIANYU_WEB_COOKIE');
      var last = parseInt($persistentStore.read('XIANYU_COOKIE_NOTIFY_T') || '0', 10) || 0;
      if (Date.now() - last > 5 * 60 * 1000) {
        $persistentStore.write(String(Date.now()), 'XIANYU_COOKIE_NOTIFY_T');
        $notification.post('闲鱼查价', 'Cookie 已更新', '网页版登录 cookie 采集成功,查价可以正常跑了');
      }
    }
  } catch (e) {}
  $done({});
})();
