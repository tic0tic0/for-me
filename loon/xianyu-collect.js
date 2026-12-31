// 闲鱼搜索请求采集:存入本地,cookie只存本机;原样放行请求
(function () {
  try {
    var h = ($request && $request.headers) || {};
    var keep = {};
    Object.keys(h).forEach(function (k) { keep[k.toLowerCase()] = h[k]; });
    $persistentStore.write(JSON.stringify({ t: Date.now(), url: $request.url, headers: keep, body: $request.body || '' }), 'XIANYU_SEARCH_REQ');
  } catch (e) {}
  $done({ body: $request.body });
})();
