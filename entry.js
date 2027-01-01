// 고정 입구 — 받은 열쇠로 자기 칸만 풀어 그곳으로 넘긴다. 형식은 tools/entry/seal.py (v1)와 같아야 한다.
// 열쇠는 링크의 # 뒤로만 오고(서버로 가지 않는다), 꺼낼 수 없는 형태로 이 브라우저에만 둔다.
(function (root) {
  "use strict";

  var VERSION = 1;
  var REV = 3;                      // 화면 판 — 페이지를 고칠 때 올린다(어느 판을 보고 있는지 화면 아래에 보인다)
  var LABEL = new TextEncoder().encode("alfred-entry/v1");
  var subtle = root.crypto.subtle;

  function unb64(text) {
    var s = String(text).replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function b64(bytes) {
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function join(a, b) {
    var out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  }

  // 링크의 글(43자) → 꺼낼 수 없는 열쇠. 모양이 다르면 던진다.
  async function importKey(text) {
    if (typeof text !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(text)) throw new Error("열쇠 모양이 아닙니다");
    var raw = unb64(text);
    if (raw.length !== 32) throw new Error("열쇠 모양이 아닙니다");
    return subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  }

  // 붙여 넣은 글(받은 링크 전체, "#k=…", 열쇠만) → 열쇠 글 또는 null.
  function keyFromText(text) {
    var t = String(text || "").trim(), m = /(?:^|[#&?])k=([A-Za-z0-9_-]+)$/.exec(t);
    var key = m ? m[1] : t;
    return /^[A-Za-z0-9_-]{43}$/.test(key) ? key : null;
  }

  async function derive(master, info, bits) {
    var out = await subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: LABEL, info: new TextEncoder().encode(info) }, master, bits);
    return new Uint8Array(out);
  }

  function services(list) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (s) {
      var url = s && typeof s.url === "string" ? s.url : "";
      if (!/^https:\/\/[^\s"'<>]+$/.test(url)) return;       // https만 — 잠그는 쪽을 믿지 않는다
      out.push({ name: s.name ? String(s.name) : url, url: url });
    });
    return out;
  }

  // 공개 파일 + 열쇠 → {id, name, ts, services} 또는 null(내 칸이 없거나 손댄 칸).
  async function open(doc, master) {
    if (!doc || doc.v !== VERSION || !Array.isArray(doc.slots)) return null;
    var tag = await derive(master, "slot", 128), label = b64(tag);
    var slot = doc.slots.filter(function (s) { return s && s.t === label; })[0];
    if (!slot) return null;
    try {
      var key = await subtle.importKey("raw", await derive(master, "enc", 256), "AES-GCM", false, ["decrypt"]);
      var body = new Uint8Array(await subtle.decrypt(
        { name: "AES-GCM", iv: unb64(slot.n), additionalData: join(LABEL, tag) }, key, unb64(slot.c)));
      var size = (body[0] << 8) | body[1];
      var data = JSON.parse(new TextDecoder().decode(body.slice(2, 2 + size)));
      return { id: String(data.id || ""), name: String(data.name || ""), ts: String(data.ts || ""),
               services: services(data.services) };
    } catch (e) {
      return null;
    }
  }

  // ── 이 브라우저에 열쇠 두기(IndexedDB — 꺼낼 수 없는 CryptoKey 그대로) ──────────
  function store(mode, work) {
    return new Promise(function (resolve, reject) {
      var req = root.indexedDB.open("alfred-entry", 1);
      req.onupgradeneeded = function () { req.result.createObjectStore("k"); };
      req.onerror = function () { reject(req.error); };
      req.onsuccess = function () {
        var tx = req.result.transaction("k", mode), out = work(tx.objectStore("k"));
        tx.oncomplete = function () { resolve(out && out.result); };
        tx.onerror = function () { reject(tx.error); };
      };
    });
  }
  function load() { return store("readonly", function (s) { return s.get("master"); }).catch(function () { return null; }); }
  function save(key) { return store("readwrite", function (s) { return s.put(key, "master"); }).catch(function () { return null; }); }
  function forget() { return store("readwrite", function (s) { return s.delete("master"); }).catch(function () { return null; }); }

  // ── 화면 ─────────────────────────────────────────────
  function el(tag, text, attrs) {
    var node = document.createElement(tag);
    if (text) node.textContent = text;
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    return node;
  }

  function show(title, lines, extra) {
    var box = document.getElementById("box");
    while (box.firstChild) box.removeChild(box.firstChild);
    box.appendChild(el("h1", title));
    (lines || []).forEach(function (t) { box.appendChild(el("p", t)); });
    (extra || []).forEach(function (n) { box.appendChild(n); });
    box.appendChild(el("p", "화면 판 " + REV, { class: "rev" }));
  }

  function forgetButton() {
    var b = el("button", "이 기기에서 열쇠 지우기", { type: "button" });
    b.addEventListener("click", function () {
      forget().then(function () { show("열쇠를 지웠습니다", ["다시 쓰려면 받은 링크를 아래에 붙여 넣어 주세요."], [pasteBox()]); });
    });
    return b;
  }

  // 열쇠를 손으로 넣는 칸 — 열쇠 없는 주소로 먼저 들어온 기기, 링크가 잘린 경우.
  function pasteBox() {
    var wrap = el("div", "", { class: "paste" });
    var input = el("input", "", { type: "text", id: "paste", placeholder: "받은 링크 붙여 넣기",
      autocomplete: "off", autocapitalize: "off", autocorrect: "off", spellcheck: "false", "aria-label": "받은 링크" });
    var button = el("button", "열기", { type: "button", id: "go" }), note = el("p", "", { class: "dim", id: "note" });
    async function go() {
      var text = keyFromText(input.value);
      if (!text) { note.textContent = "링크나 열쇠가 온전하지 않습니다. 끝까지 복사했는지 확인해 주세요."; return; }
      input.value = "";
      var key = await importKey(text);
      await save(key);
      await enter(key);
    }
    button.addEventListener("click", function () { go().catch(function () { note.textContent = "문제가 생겼습니다. 다시 해 주세요."; }); });
    input.addEventListener("keydown", function (ev) { if (ev.key === "Enter") button.click(); });
    wrap.appendChild(input);
    wrap.appendChild(button);
    wrap.appendChild(note);
    return wrap;
  }

  async function main() {
    var key = null, m = /^#k=(.+)$/.exec(location.hash);
    if (m) {
      history.replaceState(null, "", location.pathname + location.search);   // 주소창·방문 기록에서 열쇠를 지운다
      try {
        key = await importKey(m[1]);
        await save(key);
      } catch (e) {
        return show("링크가 온전하지 않습니다", ["받은 링크를 끝까지 복사해 아래에 붙여 넣어 주세요."], [pasteBox()]);
      }
    } else {
      key = await load();
    }
    if (!key) return show("열쇠가 없습니다", ["이 기기(브라우저)에서는 처음입니다. 받은 링크를 아래에 붙여 넣으면 다음부터는 이 주소만으로 됩니다."], [pasteBox()]);
    return enter(key);
  }

  async function enter(key) {
    var params = new URLSearchParams(location.search);
    var doc;
    try {
      var res = await fetch("d.json?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      doc = await res.json();
    } catch (e) {
      return show("목록을 받지 못했습니다", ["잠시 뒤 새로 고쳐 주세요."]);
    }
    if (doc.v !== VERSION) return show("페이지가 오래됐습니다", ["새로 고친 뒤 다시 열어 주세요."]);

    var mine = await open(doc, key);
    if (!mine) return show("이 열쇠로 열 수 있는 곳이 없습니다", ["열쇠가 바뀌었거나 회수됐습니다. 새 링크를 받아 주세요."], [forgetButton()]);
    if (!mine.services.length) return show("지금은 열려 있는 곳이 없습니다", ["마지막으로 바뀐 때: " + mine.ts], [forgetButton()]);

    if (mine.services.length === 1 && !params.has("list")) {
      show("이동합니다", [mine.services[0].name]);
      return location.replace(mine.services[0].url);
    }
    var list = el("ul");
    mine.services.forEach(function (s) {
      var li = el("li");
      li.appendChild(el("a", s.name, { href: s.url, rel: "noreferrer" }));
      list.appendChild(li);
    });
    show(mine.name ? mine.name + "의 입구" : "입구", [], [list, el("p", "마지막으로 바뀐 때: " + mine.ts, { class: "dim" }), forgetButton()]);
  }

  root.AlfredEntry = { importKey: importKey, open: open, keyFromText: keyFromText };
  if (typeof document !== "undefined") {
    var run = function () { main().catch(function () { show("문제가 생겼습니다", ["새로 고쳐 주세요."]); }); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
    else run();                                   // 시동 파일이 늦게 실으면 문서는 이미 다 읽혀 있다
    // 열려 있는 탭의 주소창에 열쇠 링크를 넣으면 # 뒤만 바뀌고 페이지는 다시 돌지 않는다 — 그때도 받는다.
    root.addEventListener("hashchange", function () { if (/^#k=/.test(location.hash)) run(); });
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
