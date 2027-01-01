// 闲鱼网页版 cookie 采集(http-response,不阻塞):存入本地,cookie只存本机
// cookie 变化(首次采集/重新登录刷新)时弹一次通知,和起点抓 Cookie 通知一样;没变不打扰
(function () {
  try {
    var h = ($request && $request.headers) || {};
    var ck = h.Cookie || h.cookie || '';
    var m = ck.match(/_m_h5_tk=([^;]+)/);
    if (m) {
      var old = '';
      try {
        var raw = $persistentStore.read('XIANYU_WEB_COOKIE');
        if (raw) {
          var om = (JSON.parse(raw).cookie || '').match(/_m_h5_tk=([^;]+)/);
          if (om) old = om[1];
        }
      } catch (e) {}
      $persistentStore.write(JSON.stringify({ t: Date.now(), cookie: ck }), 'XIANYU_WEB_COOKIE');
      if (old !== m[1]) {
        $notification.post('闲鱼查价', 'Cookie 已更新', '网页版 cookie 采集成功,查价可以正常跑了');
      }
    }
  } catch (e) {}
  $done({});
})();
