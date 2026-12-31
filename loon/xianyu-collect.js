// 闲鱼搜索请求头采集:存入本地存储,供查价脚本复用。cookie 只存本机。
(function () {
  try {
    var h = $request.headers || {};
    var keep = {};
    Object.keys(h).forEach(function (k) { keep[k.toLowerCase()] = h[k]; });
    var rec = {
      t: Date.now(),
      url: $request.url,
      headers: keep,
      body: $request.body || ''
    };
    $persistentStore.write(JSON.stringify(rec), 'XIANYU_SEARCH_REQ');
  } catch (e) {}
  $done({});
})();
