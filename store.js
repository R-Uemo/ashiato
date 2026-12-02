/* にっぽん足あと帳：保存の部品
   claude.ai の db / assets の代わりに、GitHub の非公開リポジトリ（R-Uemo/ashiato-data）へ保存する。
   ページ側は window.claude.use("db") / use("assets") のまま動く。
   合言葉＝GitHub のトークン（この端末の localStorage にだけ保存。ページのコードには入れない）。
   記録：data/<コレクション>.json（{id: 中身}）／写真：photos/<id>／ポケモンの絵：assets/mons.webp・lids.webp */
(function () {
  "use strict";
  var OWNER = "R-Uemo", REPO = "ashiato-data";
  var PREFIX = window.ASHIATO_PREFIX || "";           // 試験用：test/ などを付けると本番の記録に触れない
  var API = "https://api.github.com/repos/" + OWNER + "/" + REPO + "/contents/";
  var TK = "ashiato-token";
  var COLLS = ["prefs", "done", "items", "visits"];
  var readOnly = false;

  function token() { try { return localStorage.getItem(TK) || ""; } catch (e) { return ""; } }
  function hdr(raw) {
    return { "Authorization": "Bearer " + token(), "Accept": raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  }
  function err(code, msg) { var e = new Error(msg || code); e.code = code; return e; }
  function b64ToUtf8(b64) {
    var bin = atob(b64.replace(/\n/g, "")), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(u);
  }
  function utf8ToB64(s) {
    var u = new TextEncoder().encode(s), bin = "";
    for (var i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function blobToB64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(String(r.result).split(",")[1] || ""); };
      r.onerror = function () { rej(err("read_failed")); };
      r.readAsDataURL(blob);
    });
  }

  // ---------- 合言葉の入力画面 ----------
  function askToken(message) {
    return new Promise(function (resolve) {
      var wrap = document.createElement("div");
      wrap.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(43,39,34,.55);display:grid;place-items:center;padding:16px;font-family:'BIZ UDPGothic',sans-serif";
      wrap.innerHTML = '<form style="background:#FFFDF8;color:#2B2722;max-width:420px;width:100%;border-radius:14px;padding:22px 20px;box-shadow:0 8px 30px rgba(0,0,0,.25)">' +
        '<h2 style="margin:0 0 8px;font-size:1.1rem">にっぽん足あと帳</h2>' +
        '<p style="margin:0 0 12px;font-size:.9rem;line-height:1.6" id="tkmsg"></p>' +
        '<input id="tkin" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="合言葉（github_pat_… で始まる文字）" style="width:100%;box-sizing:border-box;font-size:1rem;padding:11px;border:1px solid #B8AE9E;border-radius:8px;background:#fff">' +
        '<p id="tkerr" style="color:#B5342C;font-size:.85rem;min-height:1.2em;margin:6px 0"></p>' +
        '<button type="submit" style="width:100%;font-size:1rem;font-weight:700;padding:12px;border:0;border-radius:8px;background:#2F6F5E;color:#fff">はじめる</button></form>';
      document.body.appendChild(wrap);
      wrap.querySelector("#tkmsg").textContent = message || "家族だけの記録帳です。教えてもらった合言葉を入れてください（この端末に1回だけ入れます）。";
      var form = wrap.querySelector("form"), input = wrap.querySelector("#tkin"), eln = wrap.querySelector("#tkerr");
      form.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        var t = input.value.trim();
        if (!t) return;
        eln.textContent = "確かめています…";
        try {
          var r = await fetch("https://api.github.com/repos/" + OWNER + "/" + REPO, { headers: { "Authorization": "Bearer " + t, "Accept": "application/vnd.github+json" } });
          if (!r.ok) { eln.textContent = r.status === 401 ? "合言葉が正しくありません。" : "この合言葉では記録にさわれません（" + r.status + "）。"; return; }
          localStorage.setItem(TK, t);
          wrap.remove(); resolve();
        } catch (e) { eln.textContent = "通信できませんでした。電波のあるところでもう一度。"; }
      });
      input.focus();
    });
  }
  function banner(text) {
    var b = document.getElementById("ashiato-banner");
    if (!b) {
      b = document.createElement("div"); b.id = "ashiato-banner";
      b.style.cssText = "position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:9000;background:#2B2722;color:#fff;font-size:.8rem;padding:6px 14px;border-radius:999px;opacity:.88;pointer-events:none;font-family:'BIZ UDPGothic',sans-serif";
      document.body.appendChild(b);
    }
    b.textContent = text; b.hidden = !text;
  }

  // ---------- GitHub の読み書き ----------
  async function gh(path, opt) {
    var r = await fetch(API + PREFIX_PATH(path), opt);
    if (r.status === 401) { try { localStorage.removeItem(TK); } catch (e) {} throw err("revoked", "合言葉が無効です"); }
    return r;
  }
  function PREFIX_PATH(p) { return /^(data|photos)\//.test(p) ? PREFIX + p : p; }

  var cache = {};   // コレクションごと: { map, sha }
  var listeners = {};
  COLLS.forEach(function (c) {
    listeners[c] = [];
    try { var s = JSON.parse(localStorage.getItem("ashiato-c-" + PREFIX + c) || "null"); cache[c] = s && s.map ? s : { map: {}, sha: null, loaded: false }; } catch (e) { cache[c] = { map: {}, sha: null, loaded: false }; }
  });
  function persist(c) { try { localStorage.setItem("ashiato-c-" + PREFIX + c, JSON.stringify({ map: cache[c].map, sha: cache[c].sha })); } catch (e) {} }
  function snapshotOf(c, fromCache) {
    var m = cache[c].map;
    return { docs: Object.keys(m).map(function (id) { var v = m[id]; return { id: id, data: function () { return JSON.parse(JSON.stringify(v)); } }; }), metadata: { fromCache: !!fromCache } };
  }
  function notify(c, fromCache) { listeners[c].forEach(function (l) { try { l.ok(snapshotOf(c, fromCache)); } catch (e) { console.error(e); } }); }
  function fail(c, e) { listeners[c].forEach(function (l) { if (l.bad) try { l.bad(e); } catch (x) {} }); }

  async function fetchColl(c) {
    var r = await gh("data/" + c + ".json?ref=main&t=" + Date.now(), { headers: hdr(false), cache: "no-store" });
    if (r.status === 404) return { map: {}, sha: null };
    if (!r.ok) throw err("http_" + r.status);
    var j = await r.json();
    var text;
    if (j.content) text = b64ToUtf8(j.content);
    else { var rr = await gh("data/" + c + ".json?ref=main", { headers: hdr(true), cache: "no-store" }); text = await rr.text(); }
    return { map: JSON.parse(text || "{}"), sha: j.sha };
  }
  var refreshing = {}, firstDone = {};
  async function refresh(c) {
    if (refreshing[c]) return; refreshing[c] = true;
    try {
      var f = await fetchColl(c);
      if (!pending[c]) {
        var changed = f.sha !== cache[c].sha || !firstDone[c];
        cache[c] = { map: f.map, sha: f.sha, loaded: true }; firstDone[c] = true; persist(c);
        if (changed) notify(c, false);
      }
    } catch (e) { fail(c, e); }
    finally { refreshing[c] = false; }
  }
  function refreshAll() { COLLS.forEach(refresh); }

  var pending = {};   // 書き込み中の数
  var chain = {};     // コレクションごとの順番待ち
  function write(c, mutate) {
    if (readOnly) return Promise.reject(err("read_only", "見るだけの合言葉です"));
    // すぐ画面に反映（楽観的に）
    var before = JSON.parse(JSON.stringify(cache[c].map));
    mutate(cache[c].map); notify(c, false);
    pending[c] = (pending[c] || 0) + 1;
    var p = (chain[c] || Promise.resolve()).then(async function () {
      for (var i = 0; i < 6; i++) {
        var f = await fetchColl(c);
        mutate(f.map);
        var body = { message: "記録を更新（" + c + "）", content: utf8ToB64(JSON.stringify(f.map)), branch: "main" };
        if (f.sha) body.sha = f.sha;
        var r = await gh("data/" + c + ".json", { method: "PUT", headers: Object.assign({ "Content-Type": "application/json" }, hdr(false)), body: JSON.stringify(body) });
        if (r.ok) { var j = await r.json(); cache[c] = { map: f.map, sha: j.content.sha, loaded: true }; persist(c); return; }
        if (r.status === 409 || r.status === 422) { await new Promise(function (ok) { setTimeout(ok, 300 + Math.random() * 500); }); continue; }
        if (r.status === 403 || r.status === 404) { readOnly = true; banner("見るだけの合言葉です（記録は保存されません）"); throw err("read_only"); }
        throw err("http_" + r.status);
      }
      throw err("conflict", "書き込みが重なりました");
    });
    chain[c] = p.catch(function () {});
    return p.then(function () { pending[c]--; notify(c, false); }, function (e) {
      pending[c]--; cache[c].map = before; notify(c, false); refresh(c); throw e;
    });
  }

  var db = {
    collection: function (c) {
      return { limit: function () { return {
        onSnapshot: function (ok, bad) {
          var l = { ok: ok, bad: bad }; listeners[c].push(l);
          if (cache[c].loaded || Object.keys(cache[c].map).length) setTimeout(function () { ok(snapshotOf(c, true)); }, 0);
          refresh(c);
          return function () { listeners[c] = listeners[c].filter(function (x) { return x !== l; }); };
        } }; } };
    },
    doc: function (path) {
      var a = path.split("/"), c = a[0], id = a.slice(1).join("/");
      return {
        set: function (v) { var data = JSON.parse(JSON.stringify(v)); return write(c, function (m) { m[id] = data; }); },
        delete: function () { return write(c, function (m) { delete m[id]; }); }
      };
    }
  };

  // ---------- 写真・ポケモンの絵（非公開側のファイル） ----------
  var urlCache = {};
  function within(p, ms) { return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(err("timeout")); }, ms); })]); }
  async function privBlobUrl(path) {
    if (urlCache[path]) return urlCache[path];
    var p = (async function () {
      var key = new Request("https://ashiato.local/" + PREFIX_PATH(path));
      var store = null, blob = null;
      try { if ("caches" in window) store = await within(caches.open("ashiato-private-v1"), 2000); } catch (e) { store = null; }
      try { var hit = store && await within(store.match(key), 2000); if (hit) blob = await hit.blob(); } catch (e) { blob = null; }
      if (!blob) {
        var r = await gh(path + "?ref=main", { headers: hdr(true) });
        if (!r.ok) throw err("http_" + r.status);
        blob = await r.blob();
        if (store) { try { await within(store.put(key, new Response(blob, { headers: { "Content-Type": blob.type || "application/octet-stream" } })), 4000); } catch (e) {} }
      }
      return URL.createObjectURL(blob);
    })();
    urlCache[path] = p;
    p.catch(function () { delete urlCache[path]; });
    return p;
  }
  var assets = {
    upload: async function (blob, opt) {
      if (readOnly) throw err("read_only");
      if (blob.size > 20 * 1024 * 1024) throw err("too_large");
      var type = blob.type || (opt && opt.type) || "image/jpeg";
      if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) throw err("unsupported_type");
      var id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + (type === "image/png" ? ".png" : type === "image/webp" ? ".webp" : ".jpg");
      var body = { message: "写真を追加", content: await blobToB64(blob), branch: "main" };
      var r = await gh("photos/" + id, { method: "PUT", headers: Object.assign({ "Content-Type": "application/json" }, hdr(false)), body: JSON.stringify(body) });
      if (!r.ok) throw err(r.status === 403 || r.status === 404 ? "read_only" : "quota_or_state");
      return { id: id };
    },
    delete: async function (id) {
      var r = await gh("photos/" + id + "?ref=main", { headers: hdr(false) });
      if (!r.ok) return;
      var j = await r.json();
      await gh("photos/" + id, { method: "DELETE", headers: Object.assign({ "Content-Type": "application/json" }, hdr(false)), body: JSON.stringify({ message: "写真を削除", sha: j.sha, branch: "main" }) });
      delete urlCache["photos/" + id];
    }
  };

  // ページから使う：写真の URL（img.src に入れる）とポケモンの絵
  window.ashiatoPhoto = function (img, id) {
    img.removeAttribute("src");
    privBlobUrl("photos/" + id).then(function (u) { img.src = u; }, function () { img.alt = "写真を読み込めませんでした"; });
  };
  async function loadArt() {
    [["assets/mons.webp", "--mons-img"], ["assets/lids.webp", "--lids-img"]].forEach(function (x) {
      privBlobUrl(x[0]).then(function (u) { document.documentElement.style.setProperty(x[1], "url(" + u + ")"); }, function () {});
    });
  }

  // ---------- window.claude.use の代わり ----------
  var ready = null;
  async function start() {
    if (!token()) await askToken();
    try {
      var r = await fetch("https://api.github.com/repos/" + OWNER + "/" + REPO, { headers: { "Authorization": "Bearer " + token(), "Accept": "application/vnd.github+json" } });
      if (r.status === 401) { localStorage.removeItem(TK); await askToken("合言葉が使えなくなりました。新しい合言葉を入れてください。"); }
      else if (r.ok) { var info = await r.json(); if (info.permissions && info.permissions.push === false) { readOnly = true; banner("見るだけモード"); } }
    } catch (e) { /* 電波がないときは前回の記録を表示する */ }
    loadArt();
    setInterval(function () { if (!document.hidden) refreshAll(); }, 60000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) refreshAll(); });
    window.addEventListener("online", refreshAll);
  }
  window.claude = window.claude || {};
  window.claude.use = async function (name) {
    if (!ready) ready = start();
    await ready;
    if (name === "db") return db;
    if (name === "assets") return assets;
    throw err("unknown_capability");
  };
})();
