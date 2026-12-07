/* Drafts for operator announcements. Applying a draft never publishes it. */
(function () {
  "use strict";
  var presets = [
    { key: "planned", label: "정기 점검 안내", time: true },
    { key: "urgent", label: "긴급 점검 안내", time: true },
    { key: "extend", label: "점검 연장 안내", until: true },
    { key: "done", label: "점검 완료 안내" },
    { key: "update", label: "업데이트 안내", version: true },
    { key: "issue", label: "오류 발생 안내", feature: true },
    { key: "recovered", label: "오류 복구 완료", feature: true },
  ];
  function build(key, input, channel) {
    var values = input || {}, when = values.when || "", until = values.until || "";
    var version = (values.version || "").trim(), feature = (values.feature || "").trim();
    var title, body, short;
    if (channel === "maintenance") {
      if (["planned", "urgent", "extend"].indexOf(key) < 0) return null;
      body = key === "urgent" ? "서비스 안정화를 위해 긴급 점검 중이에요. 이용에 불편을 드려 죄송해요." :
        key === "extend" ? "점검이 예정보다 길어지고 있어요. 이용에 불편을 드려 죄송해요." :
          "더 안정적인 서비스를 위해 점검 중이에요. 잠시 후 다시 이용해 주세요.";
      if (until) body += "\n종료 예정: " + until;
      return { title: "", body: body };
    }
    switch (key) {
      case "planned":
        title = "서버 점검 안내";
        body = "더 안정적인 서비스를 위해 서버 점검을 진행해요." + (when ? "\n\n점검 일정: " + when : "") +
          "\n\n점검 중에는 일부 기능의 이용이 제한될 수 있어요. 작성 중인 내용은 점검 전에 저장해 주세요.\n\n이용에 참고 부탁드리며, 더 나은 서비스로 찾아뵐게요.";
        short = "안정적인 서비스를 위해 서버 점검을 진행해요. 점검 중 일부 기능 이용이 제한될 수 있어요." + (when ? "\n일정: " + when : "");
        break;
      case "urgent":
        title = "긴급 점검 안내";
        body = "서비스 안정화를 위해 긴급 점검을 진행하고 있어요." + (when ? "\n\n점검 일정: " + when : "") +
          "\n\n점검 중에는 일부 기능의 이용이 제한될 수 있어요. 갑작스러운 이용 불편을 드려 죄송해요.\n\n점검이 끝나면 다시 안내해 드릴게요.";
        short = "서비스 안정화를 위해 긴급 점검 중이에요. 이용에 불편을 드려 죄송해요." + (when ? "\n일정: " + when : "");
        break;
      case "extend":
        title = "점검 연장 안내";
        body = "서버 점검이 예정보다 길어지고 있어요." + (until ? "\n\n종료 예정: " + until : "") +
          "\n\n이용에 불편을 드려 죄송해요. 점검이 끝나면 다시 안내해 드릴게요. 기다려 주셔서 감사해요.";
        short = "서버 점검이 예정보다 길어지고 있어요. 기다려 주셔서 감사해요." + (until ? "\n종료 예정: " + until : "");
        break;
      case "done":
        title = "점검이 끝났어요";
        body = "서버 점검이 완료되어 서비스를 정상적으로 이용할 수 있어요.\n\n기다려 주셔서 감사해요. 이용이 원활하지 않다면 앱을 완전히 종료한 뒤 다시 실행해 주세요.";
        short = "서버 점검이 끝났어요. 서비스를 정상적으로 이용할 수 있어요. 기다려 주셔서 감사해요.";
        break;
      case "update":
        title = version ? "배콕 " + version + " 업데이트 안내" : "새 버전 업데이트 안내";
        body = "배콕" + (version ? " " + version + " 버전" : "의 새 버전") + "이 나왔어요.\n\nApp Store 또는 Google Play에서 업데이트해 주세요.\n\n업데이트 후에도 이용이 원활하지 않다면 앱을 다시 실행해 주세요.";
        short = "배콕" + (version ? " " + version + " 버전" : "의 새 버전") + "이 나왔어요. App Store 또는 Google Play에서 업데이트해 주세요.";
        break;
      case "issue":
        title = "서비스 오류 안내";
        body = (feature || "일부 기능") + " 이용 중 오류가 발생하고 있어요.\n\n이용에 불편을 드려 죄송해요. 복구가 완료되면 다시 안내해 드릴게요.";
        short = (feature || "일부 기능") + " 이용 중 오류가 발생하고 있어요. 이용에 불편을 드려 죄송해요. 복구되면 다시 안내할게요.";
        break;
      case "recovered":
        title = "오류 복구 완료 안내";
        body = (feature ? feature + " 이용 중 발생한" : "서비스 이용 중 발생한") + " 오류가 해결되었어요.\n\n이용에 불편을 드려 죄송해요. 문제가 계속된다면 앱을 완전히 종료한 뒤 다시 실행해 주세요.";
        short = (feature ? feature + " 이용 중 발생한" : "서비스 이용 중 발생한") + " 오류가 해결되었어요. 이용에 불편을 드려 죄송해요.";
        break;
      default: return null;
    }
    return { title: title, body: channel === "home" ? short : body };
  }
  window.NoticeTemplates = { presets: presets, build: build };
})();
