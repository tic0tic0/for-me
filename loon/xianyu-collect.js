// 闲鱼搜索请求采集(http-response,不阻塞请求):存入本地,cookie只存本机
(function () {
  try {
    var h = ($request && $request.headers) || {};
    var keep = {};
    Object.keys(h).forEach(function (k) { keep[k.toLowerCase()] = h[k]; });
    $persistentStore.write(JSON.stringify({ t: Date.now(), url: $request.url, headers: keep, body: $request.body || '' }), 'XIANYU_SEARCH_REQ');
  } catch (e) {}
  $done({});
})();
