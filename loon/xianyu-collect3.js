(function () {
  try {
    var h = ($request && $request.headers) || {};
    var ck = h.Cookie || h.cookie || '';
    $persistentStore.write(JSON.stringify({t:Date.now(),url:$request.url,keys:Object.keys(h),ckLen:ck.length,hasTk:ck.indexOf('_m_h5_tk')!==-1}), 'XIANYU_DEBUG');
    if (ck.indexOf('_m_h5_tk') !== -1) {
      $persistentStore.write(JSON.stringify({ t: Date.now(), cookie: ck }), 'XIANYU_WEB_COOKIE');
    }
  } catch (e) { try{$persistentStore.write('err '+e,'XIANYU_DEBUG')}catch(_){} }
  $done({});
})();
