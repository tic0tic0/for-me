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
// 闲鱼网页版查价:MD5签名 pc.search,结果存本地
(function () {
  var args = [];
  try {
    var a = $argument;
    if (typeof a === 'string') { a = a.trim(); a=a.replace(/^\[|\]$/g,''); args=a.split(',').map(function(x){return x.trim().replace(/^"|"$/g,'')}); }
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
  var raw = $persistentStore.read('XIANYU_WEB_COOKIE');
  if (!raw) { save({ ok: false, msg: '还没有网页cookie,请在Safari打开闲鱼网页版登录并搜一次' }); return; }
  var cookie;
  try { cookie = JSON.parse(raw).cookie; } catch (e) { save({ ok: false, msg: 'cookie数据损坏' }); return; }
  var m = cookie.match(/_m_h5_tk=([^;]+)/);
  if (!m) { save({ ok: false, msg: 'cookie里没有_m_h5_tk,请重新登录网页版' }); return; }
  var token = m[1].split('_')[0];
  var appKey = '34839810';
  var t = Date.now();
  var data = JSON.stringify({
    pageNumber: 1, keyword: keyword, fromFilter: false, rowsPerPage: 30,
    sortValue: '', sortField: '', customDistance: '', gps: '',
    propValueStr: {}, customGps: '', searchReqFromPage: 'pcSearch',
    extraFilterValue: '{}', userPositionJson: '{}'
  });
  var sign = md5utf8(token + '&' + t + '&' + appKey + '&' + data);
  var url = 'https://h5api.m.goofish.com/h5/mtop.taobao.idlemtopsearch.pc.search/1.0/'
    + '?jsv=2.7.2&appKey=' + appKey + '&t=' + t + '&sign=' + sign
    + '&v=1.0&type=originaljson&accountSite=xianyu&dataType=json&timeout=20000'
    + '&api=mtop.taobao.idlemtopsearch.pc.search&sessionOption=AutoLoginOnly';
  $httpClient.post({
    url: url,
    headers: {
      'cookie': cookie,
      'content-type': 'application/x-www-form-urlencoded',
      'referer': 'https://www.goofish.com/',
      'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    },
    body: 'data=' + encodeURIComponent(data)
  }, function (err, resp, body) {
    if (err || !body) { save({ ok: false, msg: '请求失败:' + String(err || 'empty') }); return; }
    var prices = [];
    var re = /"price"\s*:\s*"?([\d]+(?:\.[\d]+)?)/g, mm;
    while ((mm = re.exec(body)) !== null) { var p = parseFloat(mm[1]); if (p > 0) prices.push(p); }
    if (!prices.length) { save({ ok: false, msg: '没解析到价格,响应前300字:' + body.slice(0, 300) }); return; }
    prices.sort(function (x, y) { return x - y; });
    var median = prices[Math.floor(prices.length / 2)];
    save({ ok: true, count: prices.length, min: prices[0], median: median, prices: prices.slice(0, 30),
           msg: '共' + prices.length + '条 最低' + prices[0] + ' 中位' + median });
  });
})();
