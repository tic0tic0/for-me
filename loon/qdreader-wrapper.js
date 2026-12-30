// 起点签到包装:拦截通知存入本地存储,不弹通知;Muse 每日读取,临期前一天提醒
(function () {
  var KEY = "QDREADER_LAST_NOTIFY";
  var notes = [];
  $notification.post = function (title, subtitle, body) {
    notes.push({ t: Date.now(), title: title || "", subtitle: subtitle || "", body: body || "" });
    try { $persistentStore.write(JSON.stringify(notes), KEY); } catch (e) {}
  };
  // 任务开关(与原插件参数一致:激励/每日/抽奖/每周兑换/章节卡片开,大咖荐书关)
  ["QDREADER_ADV_JOB_ENABLE","QDREADER_EXTRA_ADV_JOB_ENABLE","QDREADER_LOTTERY_ENABLE","QDREADER_WEEKLY_EXCHANGE_ENABLE","QDREADER_CHAPTER_CARD_ENABLE"].forEach(function (k) { $persistentStore.write("true", k); });
  $persistentStore.write("false", "QDREADER_MESSAGE_BOX_ENABLE");
  $persistentStore.write("false", "QDREADER_DEBUG");
  $httpClient.get("https://raw.githubusercontent.com/Yuheng0101/X/main/Tasks/QDReader/qdreader.js", function (err, resp, data) {
    if (err || !data) {
      try { $persistentStore.write(JSON.stringify([{ t: Date.now(), title: "起点签到包装", subtitle: "拉取原脚本失败", body: String(err || "empty") }]), KEY); } catch (e) {}
      $done();
      return;
    }
    try { eval(data); } catch (e) {
      try { $persistentStore.write(JSON.stringify([{ t: Date.now(), title: "起点签到包装", subtitle: "原脚本执行异常", body: String(e) }]), KEY); } catch (e2) {}
      $done();
    }
  });
})();
