// 起点签到包装脚本:原版全部功能 + 静默开关
// 参数顺序(插件 argument 传入): 调试,激励,每日,抽奖,兑换,章节卡,大咖,静默
(function () {
  var KEY = 'QDREADER_LAST_NOTIFY';
  var args = [];
  try {
    var a = $argument;
    if (typeof a === 'string') {
      a = a.trim();
      if (a.charAt(0) === '[') args = JSON.parse(a);
      else if (a) args = a.split(',');
    } else if (Array.isArray(a)) args = a;
  } catch (e) { args = []; }
  function sw(i, dft) {
    if (args[i] === undefined || args[i] === null || args[i] === '') return dft;
    return String(args[i]).trim().toLowerCase() === 'true';
  }
  var silent = sw(7, true);
  try {
    $persistentStore.write(String(sw(0, false)), 'QDREADER_DEBUG');
    $persistentStore.write(String(sw(1, true)), 'QDREADER_ADV_JOB_ENABLE');
    $persistentStore.write(String(sw(2, true)), 'QDREADER_EXTRA_ADV_JOB_ENABLE');
    $persistentStore.write(String(sw(3, true)), 'QDREADER_LOTTERY_ENABLE');
    $persistentStore.write(String(sw(4, true)), 'QDREADER_WEEKLY_EXCHANGE_ENABLE');
    $persistentStore.write(String(sw(5, true)), 'QDREADER_CHAPTER_CARD_ENABLE');
    $persistentStore.write(String(sw(6, false)), 'QDREADER_MESSAGE_BOX_ENABLE');
  } catch (e) {}
  var origPost = $notification.post.bind($notification);
  $notification.post = function (title, subtitle, body) {
    try {
      var list = [];
      var old = $persistentStore.read(KEY);
      if (old) { try { list = JSON.parse(old) || []; } catch (e) { list = []; } }
      list.push({ t: Date.now(), title: title || '', subtitle: subtitle || '', body: body || '' });
      if (list.length > 7) list = list.slice(list.length - 7);
      $persistentStore.write(JSON.stringify(list), KEY);
    } catch (e) {}
    if (!silent) origPost(title, subtitle, body);
  };
  $httpClient.get('https://raw.githubusercontent.com/Yuheng0101/X/main/Tasks/QDReader/qdreader.js', function (err, resp, data) {
    if (err || !data) {
      $notification.post('起点读书', '签到脚本加载失败', String(err || 'empty'));
      $done();
      return;
    }
    try { eval(data); } catch (e) {
      $notification.post('起点读书', '签到脚本执行失败', String(e));
      $done();
    }
  });
})();
