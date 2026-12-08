// Chat uchun ovozli xabar va dumaloq video yozish (Telegram'dagidek).
// window.YTRec.start("audio" | "video", { onTick }) -> boshqaruvchi: stop(), cancel(), flip()
(function () {
  var pick = function (list) {
    if (!window.MediaRecorder) return "";
    for (var i = 0; i < list.length; i++) { try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) {} }
    return "";
  };
  var AUDIO_T = ["audio/mp4", "audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm"];
  var VIDEO_T = ["video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"];
  var SIZE = 384;               // dumaloq video o'lchami (px)
  var MAX = { audio: 300, video: 60 };

  function camErr(e) {
    var n = e && e.name;
    if (n === "NotAllowedError" || n === "SecurityError") return new Error("Mikrofon/kameraga ruxsat berilmadi. Telefon sozlamalarida ruxsat bering");
    if (n === "NotFoundError") return new Error("Mikrofon yoki kamera topilmadi");
    return new Error((e && e.message) || "Yozib bo'lmadi");
  }

  // Ovoz va kamera ruxsatini oldindan olish (birinchi bosishda so'raladi)
  function ask(kind) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error("Bu qurilmada yozib olish ishlamaydi"));
    return navigator.mediaDevices.getUserMedia(kind === "video" ? { audio: true, video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 640 } } } : { audio: true })
      .catch(function (e) { throw camErr(e); });
  }

  function overlay() {
    var o = document.createElement("div");
    o.style.cssText = "position:fixed;inset:0;z-index:9998;background:rgba(10,16,24,0.82);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;touch-action:none;pointer-events:none";
    o.innerHTML = '<div style="position:relative;width:min(76vw,300px);height:min(76vw,300px);border-radius:50%;overflow:hidden;box-shadow:0 0 0 4px #ff5b5b,0 10px 40px rgba(0,0,0,0.5);background:#000" data-c></div>' +
      '<div style="color:#fff;font:700 18px Onest,system-ui,sans-serif;display:flex;align-items:center;gap:8px"><span style="width:10px;height:10px;border-radius:50%;background:#ff5b5b"></span><span data-t>0:00</span></div>' +
      '<button type="button" data-f style="pointer-events:auto;width:56px;height:56px;border-radius:50%;border:none;background:rgba(255,255,255,0.16);color:#fff;font-size:26px;display:flex;align-items:center;justify-content:center"><i class="ph-bold ph-camera-rotate"></i></button>' +
      '<div style="color:#c9d3df;font:600 13px Onest,system-ui,sans-serif">Tugmani qo\'yib yuboring — tayyor</div>';
    document.body.appendChild(o);
    return o;
  }

  function start(kind, opt) {
    opt = opt || {};
    var mime = pick(kind === "video" ? VIDEO_T : AUDIO_T);
    if (!window.MediaRecorder) return Promise.reject(new Error("Bu qurilmada yozib olish ishlamaydi. Telegram yoki brauzerni yangilang"));
    return ask(kind).then(function (stream) {
      var chunks = [], t0 = Date.now(), ticker, rec, ov = null, cv, raf, vid, facing = "user", camStream = stream, done = false, stopRes;
      var out = stream;
      if (kind === "video") {
        // Kameradan canvas'ga chizamiz: kvadrat qirqish, old kamerada ko'zgu, va yozuv davomida kamerani almashtirish mumkin
        vid = document.createElement("video"); vid.muted = true; vid.playsInline = true; vid.setAttribute("playsinline", ""); vid.srcObject = camStream; vid.play().catch(function () {});
        cv = document.createElement("canvas"); cv.width = cv.height = SIZE; cv.style.cssText = "width:100%;height:100%;display:block";
        var g = cv.getContext("2d");
        var draw = function () {
          if (vid.videoWidth) {
            var w = vid.videoWidth, h = vid.videoHeight, s = Math.min(w, h);
            g.save();
            if (facing === "user") { g.translate(SIZE, 0); g.scale(-1, 1); }
            g.drawImage(vid, (w - s) / 2, (h - s) / 2, s, s, 0, 0, SIZE, SIZE);
            g.restore();
          }
          raf = requestAnimationFrame(draw);
        };
        draw();
        if (cv.captureStream) {
          out = cv.captureStream(30);
          stream.getAudioTracks().forEach(function (t) { out.addTrack(t); });
        }   // eski telefonlarda — kameraning o'zidan yozamiz (kamerani almashtirish yozuvga tushmaydi)
        ov = overlay(); ov.querySelector("[data-c]").appendChild(cv);
        ov.querySelector("[data-f]").addEventListener("pointerdown", function (e) { e.stopPropagation(); ctl.flip(); });
      }
      try { rec = mime ? new MediaRecorder(out, { mimeType: mime, audioBitsPerSecond: 48000, videoBitsPerSecond: 650000 }) : new MediaRecorder(out); }
      catch (e) { rec = new MediaRecorder(out); }
      rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
      var cleanup = function () {
        clearInterval(ticker); cancelAnimationFrame(raf);
        [stream, camStream].forEach(function (s) { if (s) s.getTracks().forEach(function (t) { t.stop(); }); });
        if (ov) ov.remove();
      };
      rec.onstop = function () {
        cleanup();
        var type = (rec.mimeType || mime || (kind === "video" ? "video/webm" : "audio/webm")).split(";")[0];
        var blob = new Blob(chunks, { type: type });
        if (stopRes) stopRes({ blob: blob, mime: type, dur: Math.max(1, Math.round((Date.now() - t0) / 1000)), kind: kind });
      };
      rec.start(500);
      var sec = function () { return Math.floor((Date.now() - t0) / 1000); };
      ticker = setInterval(function () {
        var s = sec();
        if (ov) ov.querySelector("[data-t]").textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
        if (opt.onTick) opt.onTick(s);
        if (s >= MAX[kind]) ctl.stop();
      }, 250);
      var ctl = {
        kind: kind,
        stop: function () {
          return new Promise(function (ok) {
            if (done) return ok(null);
            done = true; stopRes = ok;
            try { rec.state !== "inactive" ? rec.stop() : rec.onstop(); } catch (e) { cleanup(); ok(null); }
          });
        },
        cancel: function () { if (done) return; done = true; stopRes = null; try { rec.stop(); } catch (e) {} cleanup(); },
        flip: function () {
          if (kind !== "video") return;
          var nf = facing === "user" ? "environment" : "user";
          navigator.mediaDevices.getUserMedia({ video: { facingMode: nf, width: { ideal: 640 }, height: { ideal: 640 } } }).then(function (s2) {
            if (camStream !== stream) camStream.getTracks().forEach(function (t) { t.stop(); });
            else stream.getVideoTracks().forEach(function (t) { t.stop(); });
            camStream = s2; facing = nf; vid.srcObject = s2; vid.play().catch(function () {});
          }).catch(function () {});
        }
      };
      return ctl;
    });
  }

  function toDataUrl(blob, mime) {
    return new Promise(function (ok, bad) {
      var r = new FileReader();
      r.onload = function () { var s = String(r.result); ok("data:" + mime + ";base64," + s.slice(s.indexOf(",") + 1)); };
      r.onerror = function () { bad(new Error("Faylni o'qib bo'lmadi")); };
      r.readAsDataURL(blob);
    });
  }

  window.YTRec = { start: start, ask: ask, toDataUrl: toDataUrl, supported: !!(window.MediaRecorder && navigator.mediaDevices) };
})();
