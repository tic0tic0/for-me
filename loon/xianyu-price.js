// 闲鱼查价:复用采集到的搜索请求头,换关键词发请求,解析价格存本地
// 参数: 关键词,静默(true不弹通知)
(function () {
  var args = [];
  try {
    var a = $argument;
    if (typeof a === 'string') { a = a.trim(); args = a.charAt(0) === '[' ? JSON.parse(a) : a.split(','); }
    else if (Array.isArray(a)) args = a;
  } catch (e) {}
  var keyword = args[0] || '渔民湾肉蟹煲双人餐';
  var silent = String(args[1] === undefined ? 'true' : args[1]).toLowerCase() === 'true';
  function save(obj) {
    obj.t = Date.now(); obj.keyword = keyword;
    try { $persistentStore.write(JSON.stringify(obj), 'XIANYU_PRICE_RESULT'); } catch (e) {}
    if (!silent) $notification.post('闲鱼查价', keyword, obj.msg || '');
    $done();
  }
  var raw = $persistentStore.read('XIANYU_SEARCH_REQ');
  if (!raw) { save({ ok: false, msg: '还没有采集到请求,请打开闲鱼搜一次' }); return; }
  var rec;
  try { rec = JSON.parse(raw); } catch (e) { save({ ok: false, msg: '采集数据损坏' }); return; }
  // 换关键词:body 是 data=<urlencoded JSON>
  var body = rec.body || '';
  try {
    var m = body.match(/^data=([^&]*)/);
    if (m) {
      var data = JSON.parse(decodeURIComponent(m[1]));
      data.keyword = keyword; data.pageNumber = 1; data.rowsPerPage = 30;
      body = 'data=' + encodeURIComponent(JSON.stringify(data));
    }
  } catch (e) {}
  var headers = {};
  Object.keys(rec.headers || {}).forEach(function (k) {
    if (k === 'host' || k === 'content-length' || k === 'accept-encoding') return;
    headers[k] = rec.headers[k];
  });
  $httpClient.post({ url: rec.url, headers: headers, body: body, timeout: 30 }, function (err, resp, data) {
    if (err || !data) { save({ ok: false, msg: '请求失败:' + String(err || 'empty') }); return; }
    var prices = [];
    var re = /"price"\s*:\s*"?([\d]+(?:\.[\d]+)?)/g, mm;
    while ((mm = re.exec(data)) !== null) { var p = parseFloat(mm[1]); if (p > 0) prices.push(p); }
    if (!prices.length) { save({ ok: false, msg: '没解析到价格,响应前200字:' + data.slice(0, 200) }); return; }
    prices.sort(function (x, y) { return x - y; });
    var median = prices[Math.floor(prices.length / 2)];
    save({ ok: true, count: prices.length, min: prices[0], median: median, prices: prices.slice(0, 30),
           msg: '共' + prices.length + '条 最低' + prices[0] + ' 中位' + median });
  });
})();
