// Telegramdan tashqarida (o'rnatilgan ilovada) QR kodni telefon kamerasi bilan skanerlash.
// Ko'rinishi kanvasdagi «QR davomat skaneri» dizayni bo'yicha.
// BarcodeDetector bo'lmasa (masalan iPhone Safari) false qaytaradi — unda kod qo'lda kiritiladi.
window.ytScanQR = function (onCode, onManual) {
  if (!("BarcodeDetector" in window) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
  var det;
  try { det = new window.BarcodeDetector({ formats: ["qr_code"] }); } catch (e) { return false; }
  var btn = "border:1px solid rgba(255,255,255,0.15);background:rgba(30,35,42,0.85);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;";
  var corner = function (pos) {
    var b = { tl: "left:0;top:0;border-left:5px solid #fff;border-top:5px solid #fff;border-radius:18px 0 0 0", tr: "right:0;top:0;border-right:5px solid #fff;border-top:5px solid #fff;border-radius:0 18px 0 0",
      bl: "left:0;bottom:0;border-left:5px solid #fff;border-bottom:5px solid #fff;border-radius:0 0 0 18px", br: "right:0;bottom:0;border-right:5px solid #fff;border-bottom:5px solid #fff;border-radius:0 0 18px 0" }[pos];
    return '<span style="position:absolute;width:52px;height:52px;' + b + '"></span>';
  };
  var wrap = document.createElement("div");
  wrap.style.cssText = "position:fixed;inset:0;z-index:100;display:flex;flex-direction:column;align-items:center;font-family:Onest,Inter,system-ui,sans-serif;color:#fff;background:radial-gradient(120% 70% at 50% 40%,#4a5360 0%,#2a3038 45%,#14181d 100%);padding:max(env(safe-area-inset-top),14px) 16px max(env(safe-area-inset-bottom),24px);box-sizing:border-box";
  wrap.innerHTML =
    '<div style="width:100%;display:flex;justify-content:flex-start"><button data-a="close" aria-label="Yopish" style="width:52px;height:52px;border-radius:50%;' + btn + '"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>' +
    '<span style="font-size:24px;font-weight:700;margin-top:28px">QR kodni skanerlang</span>' +
    '<span style="font-size:15px;color:#c9d3df;margin-top:8px;text-align:center;max-width:290px;line-height:1.4">Ustoz ekranidagi davomat kodini ramka ichiga to\'g\'rilang</span>' +
    '<div style="position:relative;width:min(72vw,268px);aspect-ratio:1;margin-top:30px">' +
      '<video playsinline muted style="position:absolute;inset:10px;width:calc(100% - 20px);height:calc(100% - 20px);object-fit:cover;border-radius:14px"></video>' +
      corner("tl") + corner("tr") + corner("bl") + corner("br") +
      '<span style="position:absolute;left:22px;right:22px;top:46%;height:3px;border-radius:2px;background:#5aa9f2;box-shadow:0 0 18px #5aa9f2"></span>' +
    '</div>' +
    '<div style="display:flex;gap:48px;margin-top:36px">' +
      '<label aria-label="Galereyadan QR rasm" style="width:72px;height:72px;border-radius:50%;' + btn + '"><input type="file" accept="image/*" style="display:none"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg></label>' +
      '<button data-a="torch" aria-label="Fonar" style="width:72px;height:72px;border-radius:50%;' + btn + '"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3h8l-1.5 6h-5Z"/><path d="M9.5 9h5v11a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1Z"/><path d="M12 13v2.5"/></svg></button>' +
    '</div>' +
    '<span data-a="msg" style="font-size:14px;color:#ffb3b3;min-height:20px;margin-top:14px"></span>' +
    '<button data-a="manual" style="margin-top:auto;width:100%;max-width:420px;height:50px;border-radius:16px;' + btn + 'font:inherit;font-size:15px;font-weight:600">6 raqamli kodni qo\'lda kiritish</button>';
  document.body.appendChild(wrap);
  var video = wrap.querySelector("video"), stream = null, done = false, torch = false;
  var msg = function (t) { wrap.querySelector('[data-a="msg"]').textContent = t || ""; };
  function stop() { done = true; if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); wrap.remove(); }
  wrap.querySelector('[data-a="close"]').onclick = stop;
  wrap.querySelector('[data-a="manual"]').onclick = function () { stop(); if (onManual) onManual(); };
  wrap.querySelector('[data-a="torch"]').onclick = function () {
    var tr = stream && stream.getVideoTracks()[0];
    if (!tr || !tr.applyConstraints) return msg("Bu telefonda fonar yoqib bo'lmaydi");
    torch = !torch;
    tr.applyConstraints({ advanced: [{ torch: torch }] }).catch(function () { torch = false; msg("Bu telefonda fonar yoqib bo'lmaydi"); });
  };
  wrap.querySelector('input[type="file"]').onchange = function (e) {
    var f = e.target.files && e.target.files[0]; if (!f) return;
    createImageBitmap(f).then(function (bm) { return det.detect(bm); }).then(function (codes) {
      var c = codes && codes[0] && codes[0].rawValue;
      if (c) { stop(); onCode(c); } else msg("Rasmda QR kod topilmadi");
    }).catch(function () { msg("Rasmni o'qib bo'lmadi"); });
  };
  navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }).then(function (s) {
    stream = s; video.srcObject = s; video.play();
    (function tick() {
      if (done) return;
      det.detect(video).then(function (codes) {
        var c = codes && codes[0] && codes[0].rawValue;
        if (c) { stop(); onCode(c); } else setTimeout(tick, 250);
      }).catch(function () { setTimeout(tick, 400); });
    })();
  }).catch(function () { msg("Kameraga ruxsat berilmadi — kodni qo'lda kiriting"); });
  return true;
};
