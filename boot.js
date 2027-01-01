// 시동 — 본체(entry.js·entry.css)를 매번 새로 받게 한다. GitHub Pages는 파일을 10분 기억시키므로,
// 거의 바뀌지 않는 이 파일과 index.html만 그렇게 두고 고친 것은 바로 보이게 한다.
(function () {
  "use strict";
  var t = Date.now();
  var css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "entry.css?t=" + t;
  document.head.appendChild(css);
  var js = document.createElement("script");
  js.src = "entry.js?t=" + t;
  document.head.appendChild(js);
})();
