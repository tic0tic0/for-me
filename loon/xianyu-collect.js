// 闲鱼网页版 cookie 采集(http-response,不阻塞):存入本地,cookie只存本机
(function () {
  try {
    var h = ($request && $request.headers) || {};
    var ck = h.Cookie || h.cookie || '';
    if (ck.indexOf('_m_h5_tk') !== -1) {
      $persistentStore.write(JSON.stringify({ t: Date.now(), cookie: ck }), 'XIANYU_WEB_COOKIE');
    }
  } catch (e) {}
  $done({});
})();
