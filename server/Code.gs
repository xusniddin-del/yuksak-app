/**
 * USTOZIM APP (Yuksak ta'lim) — Mini app serveri va Telegram bot (Google Apps Script)
 * ---------------------------------------------------------------------
 * Baza: shu skript ulangan Google Jadval.
 *   DB         — ilova ma'lumotlari (JSON, qo'lda tahrirlamang)
 *   O'quvchilar — o'quvchilar ro'yxati (faqat ko'rish uchun, har saqlashda yangilanadi)
 *   To'lovlar   — barcha to'lovlar (faqat ko'rish uchun)
 *   Log         — bot va xatolar jurnali
 *
 * O'rnatish: QOLLANMA.md dagi qadamlarni bajaring (BOT_TOKEN, APP_URL, setup()).
 */

// ===================== SOZLAMALAR =====================
var CFG = {
  CENTER: "Yuksak ta'lim",
  PAY_DEADLINE_DAY: 15,           // to'lov muddati (oyning shu kunigacha)
  SESSION_DAYS: 30,               // kirish necha kun eslab qolinadi
  DEFAULT_TEACHER_PIN: "0000",
  TZ: "Asia/Tashkent",
  SMS_PHONE: "90 832-44-36",      // har bir SMS oxirida chiqadigan raqam
  SMS_APK: "https://github.com/xusniddin-del/yuksak-app/releases/latest/download/UstozimSMS.apk",
  APP_BASE: "https://xusniddin-del.github.io/yuksak-app/"
};
var KEYS = ["groups", "students", "lessons", "hw", "tasks", "att", "grades", "actv", "custom", "outbox", "botCfg", "teacher", "pins", "notif", "seq", "teachers", "shop", "orders", "habit"];
var MON = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
var CHUNK = 40000;

function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ""; }
function setProp_(k, v) { PropertiesService.getScriptProperties().setProperty(k, v); }

// ===================== HTTP =====================
function doGet(e) {
  return json_({ ok: true, app: CFG.CENTER, time: new Date().toISOString() });
}

function doPost(e) {
  var body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || "{}"); } catch (err) { return json_({ ok: false, error: "bad json" }); }
  if (body.update_id !== undefined) {
    try { handleUpdate_(body); } catch (err) { log_("bot xato", String(err && err.stack || err)); }
    return json_({ ok: true });
  }
  try {
    var res = api_(body);
    return json_(res);
  } catch (err) {
    log_("api xato", String(err && err.stack || err));
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ===================== BAZA =====================
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function sheet_(name, header) {
  var sh = ss_().getSheetByName(name);
  if (!sh) { sh = ss_().insertSheet(name); if (header) { sh.appendRow(header); sh.setFrozenRows(1); sh.getRange(1, 1, 1, header.length).setFontWeight("bold"); } }
  return sh;
}

function readAll_() {
  var sh = sheet_("DB", ["key", "part", "json"]);
  var n = sh.getLastRow();
  var parts = {};
  if (n > 1) {
    var rows = sh.getRange(2, 1, n - 1, 3).getValues();
    rows.forEach(function (r) { if (!r[0]) return; (parts[r[0]] = parts[r[0]] || [])[r[1]] = String(r[2]); });
  }
  var data = {};
  Object.keys(parts).forEach(function (k) { try { data[k] = JSON.parse(parts[k].join("")); } catch (e) { log_("DB o'qish", k + ": " + e); } });
  return withDefaults_(data);
}

function withDefaults_(d) {
  d.groups = d.groups || [];
  d.students = d.students || [];
  d.lessons = d.lessons || [];
  d.hw = d.hw || [];
  d.tasks = d.tasks || [];
  d.att = d.att || {};
  d.grades = d.grades || {};
  d.actv = d.actv || {};
  d.custom = d.custom || {};
  d.outbox = d.outbox || [];
  d.botCfg = d.botCfg || { daily: true, payRemind: true, overdue: true, monthly: true, cancel: true };
  ["smsAtt", "smsPay", "smsMonthly", "smsAbs"].forEach(function (k) { if (d.botCfg[k] === undefined) d.botCfg[k] = true; });
  d.teacher = d.teacher || { name: "Ustoz", spec: "", phone: "", tg: "", email: "", dirs: "", exp: "", branch: "", birth: "", bio: "", photo: null };
  d.pins = d.pins || { teacher: CFG.DEFAULT_TEACHER_PIN };
  if (d.notif === undefined) d.notif = true;
  d.seq = d.seq || { receipt: 0, outboxSent: 0 };
  d.teachers = d.teachers || [];
  d.shop = d.shop || [];
  d.orders = d.orders || [];
  d.habit = d.habit || { on: false, groups: [], students: [] };
  return d;
}

function writeKeys_(data, keys) {
  var sh = sheet_("DB", ["key", "part", "json"]);
  var n = sh.getLastRow();
  var rows = n > 1 ? sh.getRange(2, 1, n - 1, 3).getValues() : [];
  var keep = rows.filter(function (r) { return r[0] && keys.indexOf(r[0]) < 0; });
  keys.forEach(function (k) {
    var s = JSON.stringify(data[k] === undefined ? null : data[k]);
    for (var i = 0, p = 0; i < s.length || p === 0; i += CHUNK, p++) keep.push([k, p, s.substr(i, CHUNK)]);
  });
  if (n > 1) sh.getRange(2, 1, n - 1, 3).clearContent();
  if (keep.length) sh.getRange(2, 1, keep.length, 3).setValues(keep);
}

// Ko'rish uchun jadvallar (ustoz Google Jadvalda ko'rib turadi)
function refreshViews_(d) {
  try {
    var gName = function (id) { var g = d.groups.filter(function (x) { return x.id === id; })[0]; return g ? g.name : ""; };
    var sh = sheet_("O'quvchilar");
    sh.clearContents();
    var head = ["ID", "Ism familiya", "Telefon", "Guruh", "Ustoz", "Parol", "Telegram ID", "Ota-ona", "Ota-ona tel.", "Ota-ona Telegram", "Oylik to'lov", "Imtiyoz", "Coin", "Bot xabari", "Holat"];
    var rows = d.students.map(function (x) {
      var b = x.benefit || {};
      return [x.id, x.name, x.phone, gName(x.g), x.teacher || d.teacher.name, "'" + (x.pw || ""), x.tg ? "'" + x.tg : "", x.pname || "", x.pphone || "", x.ptg ? "'" + x.ptg : "",
        x.fee || "", b.type === "kam" ? "Kam ta'minlangan" : b.type === "chegirma" ? "Chegirma " + b.pct + "%" : "", x.coins || 0,
        x.botMsg === "pending" ? "Kutilmoqda" : "Yuborilgan", x.left ? "Chiqib ketgan" : "O'qiyapti"];
    });
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight("bold");
    if (rows.length) sh.getRange(2, 1, rows.length, head.length).setValues(rows);
    sh.setFrozenRows(1);

    var ps = sheet_("To'lovlar");
    ps.clearContents();
    var ph = ["Sana", "Qaysi oy uchun", "O'quvchi", "Guruh", "Summa", "Usul", "Qabul qildi", "Izoh", "Chek №"];
    var prow = [];
    d.students.forEach(function (x) { (x.payments || []).forEach(function (p) { var pm = payMon_(p); prow.push([p.date, MON[Number(pm.slice(5, 7)) - 1] + " " + pm.slice(0, 4), x.name, gName(x.g), p.amount, p.method, p.admin || "", p.note || "", p.receipt ? p.receipt.no : ""]); }); });
    prow.sort(function (a, b) { return String(b[0]).localeCompare(String(a[0])); });
    ps.getRange(1, 1, 1, ph.length).setValues([ph]).setFontWeight("bold");
    if (prow.length) ps.getRange(2, 1, prow.length, ph.length).setValues(prow);
    ps.setFrozenRows(1);
  } catch (e) { log_("jadval yangilash", String(e)); }
}

function log_(what, text) {
  try { var sh = sheet_("Log", ["Vaqt", "Nima", "Matn"]); sh.appendRow([new Date(), what, String(text).slice(0, 2000)]); if (sh.getLastRow() > 600) sh.deleteRows(2, 200); } catch (e) {}
}

// ===================== SESSIYA =====================
function newToken_(sess) {
  var t = Utilities.getUuid().replace(/-/g, "");
  sess.exp = Date.now() + CFG.SESSION_DAYS * 864e5;
  setProp_("tok_" + t, JSON.stringify(sess));
  return t;
}
function session_(token) {
  if (!token) return null;
  var raw = prop_("tok_" + token);
  if (!raw) return null;
  var s = JSON.parse(raw);
  if (s.exp < Date.now()) { PropertiesService.getScriptProperties().deleteProperty("tok_" + token); return null; }
  return s;
}
function cleanTokens_() {
  var p = PropertiesService.getScriptProperties(), all = p.getProperties(), now = Date.now();
  Object.keys(all).forEach(function (k) { if (k.indexOf("tok_") === 0) { try { if (JSON.parse(all[k]).exp < now) p.deleteProperty(k); } catch (e) { p.deleteProperty(k); } } });
}

// Telegram WebApp initData tekshiruvi (haqiqiy Telegram foydalanuvchisi ekanini bilish uchun)
function tgUser_(initData) {
  var token = prop_("BOT_TOKEN");
  if (!initData || !token) return null;
  try {
    var pairs = initData.split("&").map(function (kv) { var i = kv.indexOf("="); return [decodeURIComponent(kv.slice(0, i)), decodeURIComponent(kv.slice(i + 1).replace(/\+/g, "%20"))]; });
    var hash = ""; var rest = [];
    pairs.forEach(function (p) { if (p[0] === "hash") hash = p[1]; else rest.push(p); });
    rest.sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    var dcs = rest.map(function (p) { return p[0] + "=" + p[1]; }).join("\n");
    var secret = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, Utilities.newBlob(token).getBytes(), Utilities.newBlob("WebAppData").getBytes());
    var sig = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, Utilities.newBlob(dcs).getBytes(), secret);
    var hex = sig.map(function (b) { return ("0" + (b & 255).toString(16)).slice(-2); }).join("");
    if (hex !== hash) return null;
    var u = rest.filter(function (p) { return p[0] === "user"; })[0];
    return u ? JSON.parse(u[1]) : null;
  } catch (e) { return null; }
}

// ===================== API =====================
function api_(b) {
  var a = b.action;
  if (a === "ping") return { ok: true };
  if (a === "login") return login_(b);
  if (a === "pub") return pubReport_(b);
  if (a && a.indexOf("d_") === 0) return devApi_(b);
  if (a === "faceLogin") return faceLogin_(b);
  if (a === "dirSetup") return dirSetup_(b);
  if (a === "intruder") return intruder_(b);
  if (a === "dirMode") return { ok: true, hasLogin: !!prop_("DIR_LOGIN") };
  var sess = session_(b.token);
  if (!sess) return { ok: false, error: "auth", message: "Qaytadan kiring" };
  if (sess.role === "teacher" && !sess.tid) sess.role = "director";   // 1-versiyadagi ustoz sessiyasi = direktor
  // Direktor sessiyasi faqat joriy login/parol bilan ochilgan bo'lsa amal qiladi
  if (sess.role === "director" && String(sess.dv || "") !== String(prop_("DIR_VER") || "")) { PropertiesService.getScriptProperties().deleteProperty("tok_" + b.token); return { ok: false, error: "auth", message: "Qaytadan kiring" }; }
  if (sess.role === "director" && sess.setup) return { ok: false, error: "auth", message: "Avval login va parol o'rnating" };
  touch_(sess);
  if (a === "ping") return { ok: true };
  if (a === "photo") return photo_(sess, b);
  if (a === "upload") return upload_(sess, b);
  if (a === "chat") return chat_(sess, b);
  if (a === "rooms") return rooms_(sess);
  if (a === "contacts") return contacts_(sess);
  if (a === "coinlog") return coinLog_(sess, b);
  if (a === "intruders") return intruders_(sess);
  if (a === "habitToday") return habitToday_(sess);
  if (a === "habitSubmit") return habitSubmit_(sess, b);
  if (a === "habitPending") return habitPending_(sess);
  if (a === "habitReview") return habitReview_(sess, b);
  if (a === "dirChange") return dirChange_(sess, b);
  if (a === "media") return media_(sess, b);
  if (a === "load") {
    var d = readAll_();
    if (sess.role === "student" && !findStudent_(d, sess.sid)) return { ok: false, error: "auth" };
    if (sess.role === "teacher" && !findTeacher_(d, sess.tid)) return { ok: false, error: "auth" };
    return { ok: true, role: sess.role, tid: sess.tid || null, meId: sess.sid || null, data: viewFor_(d, sess) };
  }
  if (a === "save") return save_(sess, b.patch || {});
  if (a === "receipt") return sendReceipt_(sess, b);
  if (a === "qr") return qrCheck_(sess, b);
  if (a === "att") return attOf_(sess, b);
  if (a === "remind") return remind_(sess, b);
  if (a === "sms_code") return smsCode_(sess);
  if (a === "sms_status") return smsStatus_(sess);
  if (a === "sms_mass") return smsMass_(sess, b);
  if (a === "logout") { PropertiesService.getScriptProperties().deleteProperty("tok_" + b.token); return { ok: true }; }
  return { ok: false, error: "unknown action" };
}

function findStudent_(d, id) { return d.students.filter(function (x) { return String(x.id) === String(id) && !x.left; })[0]; }
function findTeacher_(d, id) { return d.teachers.filter(function (t) { return t.id === id; })[0]; }
function myGroupIds_(d, tid) { return d.groups.filter(function (g) { return g.teacherId === tid; }).map(function (g) { return g.id; }); }

// ===================== URINISH LIMITI (parolni terib topishdan himoya) =====================
// Telegram orqali kirgan har bir odam: 15 daqiqada 5 ta xato. Telegram'siz (sayt/APK) kirishlar
// umumiy hisoblanadi: 1 soatda 15 ta xato bo'lsa, 1 soat blok. Telegram'dagi foydalanuvchilarga ta'sir qilmaydi.
function limKey_(scope, user) { return "lim:" + scope + ":" + (user ? "u" + user.id : "anon"); }
function limCfg_(user) { return user ? { max: 5, sec: 900 } : { max: 15, sec: 3600 }; }
function limBlocked_(scope, user) { var n = Number(CacheService.getScriptCache().get(limKey_(scope, user)) || 0); return n >= limCfg_(user).max; }
function limFail_(scope, user) {
  var c = CacheService.getScriptCache(), k = limKey_(scope, user), cfg = limCfg_(user);
  var n = Number(c.get(k) || 0) + 1; c.put(k, String(n), cfg.sec);
  if (n === cfg.max) log_("blok", scope + " · " + (user ? "tg " + user.id : "Telegram'siz") + " · " + n + " ta xato");
}
function limMsg_(user) { return { ok: false, error: "limit", message: "Juda ko'p xato urinish. " + (user ? "15 daqiqadan" : "1 soatdan") + " keyin qayta urinib ko'ring" }; }

// ===================== DIREKTOR LOGIN/PAROL =====================
function passHash_(pw, salt) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(salt) + "|" + String(pw), Utilities.Charset.UTF_8);
  return raw.map(function (x) { return ("0" + ((x + 256) % 256).toString(16)).slice(-2); }).join("");
}
function dirCheck_(login, pw) {
  var l = String(login || "").trim().toLowerCase();
  if (!/^[a-z0-9_.]{4,32}$/.test(l)) return "Login 4–32 belgi: lotin harflari, raqam, _ yoki .";
  if (String(pw || "").length < 6) return "Parol kamida 6 belgi bo'lsin";
  if (/^(\d)\1+$/.test(pw) || ["123456", "1234567", "12345678", "qwerty", "password", "parol123"].indexOf(String(pw).toLowerCase()) >= 0) return "Parol juda oddiy, boshqasini tanlang";
  return "";
}
function dirSave_(login, pw) {
  var salt = Utilities.getUuid().replace(/-/g, ""), ver = String(Date.now());
  setProp_("DIR_LOGIN", String(login).trim().toLowerCase());
  setProp_("DIR_SALT", salt);
  setProp_("DIR_HASH", passHash_(pw, salt));
  setProp_("DIR_VER", ver);   // eski barcha direktor sessiyalari endi ishlamaydi
  return ver;
}
// Birinchi marta: eski PIN bilan kirgach login va parol o'rnatish
function dirSetup_(b) {
  var c = CacheService.getScriptCache(), key = "dirsetup_" + String(b.setupToken || "");
  if (!c.get(key) || prop_("DIR_LOGIN")) return { ok: false, message: "Vaqt tugadi. Qaytadan kiring" };
  var err = dirCheck_(b.login, b.password); if (err) return { ok: false, message: err };
  c.remove(key);
  var ver = dirSave_(b.login, b.password);
  var d = readAll_();
  var su = tgUser_(b.initData);
  if (su) { d.teacher.tgId = String(su.id); writeKeys_(d, ["teacher"]); unlinkStaff_(d); }
  log_("direktor", "Login va parol o'rnatildi");
  if (d.teacher.tgId) send_(d.teacher.tgId, "🔐 <b>Direktor login va paroli o'rnatildi</b>\nLogin: <b>" + esc_(String(b.login).trim().toLowerCase()) + "</b>\nEski 4 xonali PIN endi direktor paneliga kirmaydi.");
  return { ok: true, token: newToken_({ role: "director", dv: ver }), role: "director", meId: null, data: viewFor_(d, { role: "director" }) };
}
// Profil → login/parolni o'zgartirish (eski parol kerak)
function dirChange_(sess, b) {
  if (sess.role !== "director") return { ok: false, message: "Ruxsat yo'q" };
  if (passHash_(String(b.old || ""), prop_("DIR_SALT")) !== prop_("DIR_HASH")) return { ok: false, message: "Hozirgi parol noto'g'ri" };
  var lg = String(b.login || prop_("DIR_LOGIN")).trim().toLowerCase();
  var err = dirCheck_(lg, b.password); if (err) return { ok: false, message: err };
  var ver = dirSave_(lg, b.password);
  var d = readAll_();
  if (d.teacher.tgId) send_(d.teacher.tgId, "🔐 Direktor paroli o'zgartirildi. Boshqa qurilmalardagi direktor sessiyalari yopildi.");
  return { ok: true, token: newToken_({ role: "director", dv: ver }), login: lg };
}
// Apps Script'da qo'lda ishga tushiriladi: parol unutilsa — login/parolni o'chiradi (keyin eski PIN bilan qayta o'rnatiladi)
function direktorParolniTiklash() {
  ["DIR_LOGIN", "DIR_SALT", "DIR_HASH"].forEach(function (k) { PropertiesService.getScriptProperties().deleteProperty(k); });
  setProp_("DIR_VER", String(Date.now()));
  Logger.log("Direktor login/paroli o'chirildi. Ilovada Direktor → eski 4 xonali PIN bilan kirib, yangisini o'rnating.");
}

// ===================== BEGONA URINISHLAR (direktor paneli) =====================
// Direktor paroli xato kiritilganda old kameradan rasm keladi: Drive'ga saqlanadi, direktorga Telegram'da yuboriladi
function intrSheet_() { return sheet_("Urinishlar", ["Vaqt", "Kiritilgan login", "Qurilma", "Rasm"]); }
function intruder_(b) {
  var c = CacheService.getScriptCache(), n = Number(c.get("intr_n") || 0);
  if (n >= 30) return { ok: false };   // soatiga 30 tadan ko'p emas
  c.put("intr_n", String(n + 1), 3600);
  var d = readAll_(), fileId = "", when = Utilities.formatDate(new Date(), CFG.TZ, "dd.MM.yyyy HH:mm:ss");
  var login = String(b.login || "").slice(0, 40), dev = String(b.device || "").slice(0, 160);
  var m = String(b.photo || "").match(/^data:image\/jpeg;base64,(.+)$/);
  var blob = null;
  if (m && m[1].length < 600000) {
    try {
      blob = Utilities.newBlob(Utilities.base64Decode(m[1]), "image/jpeg", "urinish-" + Date.now() + ".jpg");
      fileId = folder_().createFile(blob).getId();
    } catch (e) { log_("urinish rasm", String(e)); }
  }
  intrSheet_().appendRow([when, login, dev, fileId]);
  var cap = "🚨 <b>Direktor paneliga xato kirish urinishi</b>\n🕒 " + when + (login ? "\n👤 Login: <code>" + esc_(login) + "</code>" : "") + "\n📱 " + esc_(dev.slice(0, 90));
  if (d.teacher.tgId) {
    var token = prop_("BOT_TOKEN");
    if (blob && token) {
      try { UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/sendPhoto", { method: "post", muteHttpExceptions: true, payload: { chat_id: d.teacher.tgId, caption: cap, parse_mode: "HTML", photo: blob } }); }
      catch (e) { send_(d.teacher.tgId, cap); }
    } else send_(d.teacher.tgId, cap + "\n(rasm olinmadi — kamera ruxsati yo'q)");
  }
  return { ok: true };
}
function intruders_(sess) {
  if (sess.role !== "director") return { ok: false };
  var sh = intrSheet_(), last = sh.getLastRow();
  if (last < 2) return { ok: true, list: [] };
  var from = Math.max(2, last - 59);
  var list = sh.getRange(from, 1, last - from + 1, 4).getValues().map(function (r) { return { at: String(r[0]), login: String(r[1]), device: String(r[2]), photo: String(r[3]) }; }).reverse();
  return { ok: true, list: list };
}

// ===================== COIN TARIXI =====================
// Har bir saqlashda coin o'zgarishi yoziladi: kim, qachon, kimga, qancha
function coinSheet_() { return sheet_("Coin tarixi", ["Vaqt", "Kim o'zgartirdi", "Rol", "O'quvchi", "Guruh", "Oldin", "Keyin", "Farq", "Izoh", "sid", "ts"]); }
function logCoins_(d, sess, prev, notes) {
  var before = {}; (prev || []).forEach(function (x) { before[x.id] = Number(x.coins) || 0; });
  var who = sess.role === "director" ? d.teacher.name + " (direktor)" : sess.role === "teacher" ? ((findTeacher_(d, sess.tid) || {}).name || "Ustoz") : "Tizim";
  var role = sess.role === "director" ? "Direktor" : sess.role === "teacher" ? "Ustoz" : "Tizim";
  var rows = [], big = [], now = new Date(), when = Utilities.formatDate(now, CFG.TZ, "dd.MM.yyyy HH:mm");
  d.students.forEach(function (x) {
    if (!(x.id in before)) return;
    var a = before[x.id], z = Number(x.coins) || 0;
    if (a === z) return;
    var note = String((notes || {})[x.id] || "").slice(0, 120);
    rows.push([when, who, role, x.name, groupOf_(d, x.g).name || "", a, z, z - a, note, String(x.id), now.getTime()]);
    if (Math.abs(z - a) >= 100) big.push(x.name + ": " + a + " → " + z + " (" + (z - a > 0 ? "+" : "") + (z - a) + ")");
  });
  if (!rows.length) return;
  var sh = coinSheet_(); sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  if (big.length && d.teacher.tgId) send_(d.teacher.tgId, "🪙 <b>Katta coin o'zgarishi</b>\n👤 " + esc_(who) + " · " + when + "\n" + big.map(esc_).join("\n"));
}
function coinLog_(sess, b) {
  var d = readAll_(), sh = coinSheet_(), last = sh.getLastRow();
  if (last < 2) return { ok: true, list: [] };
  var from = Math.max(2, last - 1999);
  var allowed = null;
  if (sess.role === "teacher") { var gids = myGroupIds_(d, sess.tid); allowed = {}; d.students.forEach(function (x) { if (gids.indexOf(x.g) >= 0) allowed[String(x.id)] = 1; }); }
  if (sess.role === "student") { allowed = {}; allowed[String(sess.sid)] = 1; }
  var want = b.sid ? String(b.sid) : null;
  var list = sh.getRange(from, 1, last - from + 1, 11).getValues().filter(function (r) {
    var sid = String(r[9]); return (!allowed || allowed[sid]) && (!want || want === sid);
  }).map(function (r) { return { at: String(r[0]), by: String(r[1]), role: String(r[2]), name: String(r[3]), group: String(r[4]), from: Number(r[5]), to: Number(r[6]), delta: Number(r[7]), note: String(r[8]), sid: String(r[9]) }; }).reverse().slice(0, 400);
  return { ok: true, list: list };
}

// ===================== KUNDALIK VAZIFALAR =====================
// Har kuni 3 ta ertalabki (04:00–06:00) va 3 ta kechki (22:00 gacha) vazifa. Ustoz/direktor ✅/❌ bosadi — coin shunga qarab beriladi/ayiriladi.
// Muddat o'tib ham yuklanmasa — avtomatik "bajarilmadi": coin ayiriladi, ota-onaga SMS+bot, direktorga xabar (habitMorningCheck/habitEveningCheck trigerlari).
var HABIT_TASKS = [
  { slot: "m1", when: "morning", title: "Ertalabki mashq", desc: "Soat 4:30da turib ertalabki mashq qiling — mashq jarayonining TUMALOQ videosini yuboring", kind: "video", coin: 1, icon: "💪" },
  { slot: "m2", when: "morning", title: "Ota-onaga mehribonlik", desc: "Ota-onangizga mehribonlik ko'rsating, qo'llarini o'ping — shu lahzaning TUMALOQ rasmini yuboring", kind: "photo", coin: 5, icon: "🤗" },
  { slot: "m3", when: "morning", title: "Kitob o'qish", desc: "Kamida 1 bet kitob o'qing — nima o'qiganingiz haqida OVOZLI xabar yuboring", kind: "voice", coin: 1, icon: "📖" },
  { slot: "e1", when: "evening", title: "Ota-onaga g'amxo'rlik", desc: "Ota-onangizning oyoq-qo'llarini ovqalab bering — shu lahzaning rasmini yuboring", kind: "photo", coin: 5, icon: "🦶" },
  { slot: "e2", when: "evening", title: "Darsni aytib berish", desc: "Kursda o'tilgan darsni oilangizga qisqacha aytib bering (kamida 2 daqiqa) — OVOZLI xabar yuboring", kind: "voice", coin: 1, icon: "🧔" },
  { slot: "e3", when: "evening", title: "Kechki tasdiq", desc: "Bugungi vazifalarni bajarganingizni ayting, soat 22:00 da uxlashga tayyorlaning", kind: "voice", coin: 2, icon: "😴" }
];
function habitTask_(slot) { return HABIT_TASKS.filter(function (t) { return t.slot === slot; })[0]; }
function todayKey_() { return Utilities.formatDate(new Date(), CFG.TZ, "yyyy-MM-dd"); }
function habitActive_(d, x) {
  var h = d.habit || {};
  if (!h.on) return false;
  if ((h.students || []).indexOf(x.id) >= 0) return true;
  return (h.groups || []).indexOf(x.g) >= 0;
}
var HABIT_HDR = ["id", "sid", "slot", "date", "kind", "file", "status", "coin", "at", "by", "note"];
function habitSheet_() { return sheet_("Kunlik vazifalar", HABIT_HDR); }
function habitRows_(date) {
  var sh = habitSheet_(), n = sh.getLastRow();
  if (n < 2) return [];
  var vals = sh.getRange(2, 1, n - 1, HABIT_HDR.length).getValues(), out = [];
  vals.forEach(function (r, i) {
    if (date && String(r[3]) !== date) return;
    out.push({ row: i + 2, id: String(r[0]), sid: String(r[1]), slot: r[2], date: String(r[3]), kind: r[4], file: r[5], status: r[6], coin: Number(r[7]) || 0, at: r[8], by: r[9], note: r[10] });
  });
  return out;
}
function habitList_(d, x) {
  var date = todayKey_(), hh = Number(Utilities.formatDate(new Date(), CFG.TZ, "H"));
  var mine = {}; habitRows_(date).filter(function (r) { return r.sid === String(x.id); }).forEach(function (r) { mine[r.slot] = r; });
  return HABIT_TASKS.map(function (t) {
    var r = mine[t.slot];
    var winOpen = t.when === "morning" ? (hh >= 4 && hh < 6) : true;
    var winClosed = t.when === "morning" ? hh >= 6 : hh >= 22;
    return {
      slot: t.slot, when: t.when, title: t.title, desc: t.desc, kind: t.kind, coin: t.coin, icon: t.icon,
      status: r ? r.status : "yoq", canSend: !r && winOpen && !winClosed, closed: !r && winClosed, note: r ? r.note : "",
      open: winOpen && !winClosed
    };
  });
}
function habitToday_(sess) {
  if (sess.role !== "student") return { ok: false };
  var d = readAll_(), x = findStudent_(d, sess.sid);
  if (!x) return { ok: false };
  if (!habitActive_(d, x)) return { ok: true, on: false };
  return { ok: true, on: true, list: habitList_(d, x) };
}
function habitSubmit_(sess, b) {
  if (sess.role !== "student") return { ok: false };
  var t = habitTask_(String(b.slot || ""));
  if (!t) return { ok: false, message: "Vazifa topilmadi" };
  var m = String(b.data || "").match(/^data:([\w\/+.-]+)(?:;[^,]*)?;base64,(.+)$/);
  if (!m) return { ok: false, message: "Fayl o'qilmadi" };
  var mime = m[1];
  if (!UPLOAD_MIME.test(mime)) return { ok: false, message: "Bu turdagi faylni yuborib bo'lmaydi" };
  var bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 12 * 1024 * 1024) return { ok: false, message: "Fayl 12 MB dan katta bo'lmasin" };
  var r = habitSaveCore_(sess.sid, t, Utilities.newBlob(bytes, mime, "vazifa"));
  if (r.ok) habitNotify_(r.d, r.x, t, r.id, null);
  return { ok: r.ok, message: r.ok ? "Yuborildi! Ustoz ko'rib chiqadi." : r.message };
}
// Ilova ham, bot ham shu yerdan saqlaydi: oyna/holat tekshiruvi, Drive'ga yozish, jadvalga qator
function habitSaveCore_(sid, t, blob) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var d = readAll_(), x = findStudent_(d, sid);
    if (!x || !habitActive_(d, x)) return { ok: false, message: "Bu vazifa sizga yoqilmagan" };
    var now = new Date(), hh = Number(Utilities.formatDate(now, CFG.TZ, "H")), date = todayKey_();
    if (t.when === "morning" && (hh < 4 || hh >= 6)) return { ok: false, message: "Ertalabki vazifalar faqat 04:00–06:00 oralig'ida qabul qilinadi" };
    if (t.when === "evening" && hh >= 22) return { ok: false, message: "Kechki vazifalar 22:00 gacha qabul qilinadi" };
    var exist = habitRows_(date).filter(function (r) { return r.sid === String(x.id) && r.slot === t.slot; })[0];
    if (exist && exist.status === "approved") return { ok: false, message: "Bu vazifa allaqachon tasdiqlangan" };
    var file;
    try { blob.setName(x.name + " — " + t.title); file = folder_().createFile(blob); }
    catch (e) { log_("vazifa yuklash", String(e)); return { ok: false, message: "Yuklab bo'lmadi, birozdan keyin urining" }; }
    var fid = file.getId(), sh = habitSheet_(), id = exist ? exist.id : Utilities.getUuid().slice(0, 8);
    if (exist) sh.getRange(exist.row, 1, 1, HABIT_HDR.length).setValues([[exist.id, x.id, t.slot, date, t.kind, fid, "pending", 0, now, "", ""]]);
    else sh.appendRow([id, x.id, t.slot, date, t.kind, fid, "pending", 0, now, "", ""]);
    return { ok: true, id: id, d: d, x: x };
  } finally { lock.releaseLock(); }
}
function habitPending_(sess) {
  if (sess.role === "student") return { ok: false };
  var d = readAll_(), gids = sess.role === "teacher" ? myGroupIds_(d, sess.tid) : null;
  var list = [];
  habitRows_().filter(function (r) { return r.status === "pending"; }).forEach(function (r) {
    var x = findStudent_(d, r.sid), t = habitTask_(r.slot);
    if (!x || !t) return;
    if (gids && gids.indexOf(x.g) < 0) return;
    list.push({ id: r.id, sid: x.id, name: x.name, group: groupOf_(d, x.g).name || "", slot: r.slot, title: t.title, icon: t.icon, kind: r.kind, coin: t.coin, file: r.file, at: r.at });
  });
  return { ok: true, list: list };
}
function habitReview_(sess, b) {
  if (sess.role === "student") return { ok: false };
  var good = !!b.ok, id = String(b.id || "");
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var d = readAll_();
    var r = habitRows_().filter(function (z) { return z.id === id; })[0];
    if (!r || r.status !== "pending") return { ok: false, message: "Topilmadi yoki allaqachon ko'rib chiqilgan" };
    var x = findStudent_(d, r.sid), t = habitTask_(r.slot);
    if (!x || !t) return { ok: false };
    if (sess.role === "teacher" && myGroupIds_(d, sess.tid).indexOf(x.g) < 0) return { ok: false };
    var who = sess.role === "director" ? d.teacher.name + " (direktor)" : ((findTeacher_(d, sess.tid) || {}).name || "Ustoz");
    var delta = good ? t.coin : -t.coin;
    var note = String(b.note || "").slice(0, 160);
    habitSheet_().getRange(r.row, 7, 1, 5).setValues([[good ? "approved" : "rejected", delta, new Date(), who, note]]);
    var before = Number(x.coins) || 0;
    x.coins = before + delta;
    writeKeys_(d, ["students"]);
    refreshViews_(d);
    coinSheet_().appendRow([Utilities.formatDate(new Date(), CFG.TZ, "dd.MM.yyyy HH:mm"), who, sess.role === "director" ? "Direktor" : "Ustoz", x.name, groupOf_(d, x.g).name || "", before, x.coins, delta, (good ? "✅ " : "❌ ") + t.icon + " " + t.title, String(x.id), Date.now()]);
    if (x.tg) send_(x.tg, (good ? "✅ <b>Vazifa tasdiqlandi!</b>\n" : "❌ <b>Vazifa qabul qilinmadi</b>\n") + esc_(t.icon + " " + t.title) + "\n" + (delta > 0 ? "+" : "") + delta + " coin" + (note ? "\n" + esc_(note) : ""));
    try { hrmDone_(id, good, sess.role === "director" ? "direktor" : "ustoz"); } catch (e) { log_("hrm", String(e)); }
    return { ok: true };
  } finally { lock.releaseLock(); }
}
// Muddat o'tganda (06:00 / 22:00) — hali yuklanmagan vazifalar uchun avtomatik "bajarilmadi"
function habitDeadline_(when) {
  var d = readAll_();
  if (!d.habit || !d.habit.on) return;
  var date = todayKey_();
  var slots = HABIT_TASKS.filter(function (t) { return t.when === when; });
  var have = {}; habitRows_(date).forEach(function (r) { have[r.sid + ":" + r.slot] = 1; });
  var sh = habitSheet_(), appendRows = [], changed = false, wTxt = when === "morning" ? "ertalabki" : "kechki";
  d.students.filter(function (x) { return !x.left && habitActive_(d, x); }).forEach(function (x) {
    var missed = slots.filter(function (t) { return !have[x.id + ":" + t.slot]; });
    if (!missed.length) return;
    changed = true;
    missed.forEach(function (t) { appendRows.push([Utilities.getUuid().slice(0, 8), x.id, t.slot, date, t.kind, "", "missed", -t.coin, new Date(), "Tizim", ""]); });
    var delta = missed.reduce(function (a, t) { return a + t.coin; }, 0), before = Number(x.coins) || 0;
    x.coins = before - delta;
    var names = missed.map(function (t) { return t.icon + " " + t.title; }).join(", ");
    coinSheet_().appendRow([Utilities.formatDate(new Date(), CFG.TZ, "dd.MM.yyyy HH:mm"), "Tizim", "Tizim", x.name, groupOf_(d, x.g).name || "", before, x.coins, -delta, "🚨 bajarilmadi: " + names, String(x.id), Date.now()]);
    var warn = "🚨 <b>" + (wTxt.charAt(0).toUpperCase() + wTxt.slice(1)) + " vazifa bajarilmadi</b>\n" + esc_(x.name) + "\n" + names + "\n−" + delta + " coin";
    if (x.tg) send_(x.tg, warn);
    if (x.ptg && x.ptg !== x.tg) send_(x.ptg, warn);
    var pphone = smsPhone_(x.pphone) || smsPhone_(x.phone);
    if (pphone) smsQueue_([{ route: routeFor_(d, x.g), phone: pphone, text: shortName_(x.name) + ": bugungi " + wTxt + " vazifa bajarilmadi, " + delta + " coin ayirildi." + smsFooter_(), kind: "habit", ref: "habit:" + date + ":" + x.id + ":" + when }]);
    if (d.teacher.tgId) send_(d.teacher.tgId, "📛 " + esc_(x.name) + " (" + esc_(groupOf_(d, x.g).name || "") + ") — " + wTxt + " vazifa bajarilmadi");
  });
  if (appendRows.length) sh.getRange(sh.getLastRow() + 1, 1, appendRows.length, HABIT_HDR.length).setValues(appendRows);
  if (changed) { writeKeys_(d, ["students"]); refreshViews_(d); }
}
function habitMorningCheck() { habitDeadline_("morning"); }
function habitEveningCheck() { habitDeadline_("evening"); }

// ===================== BOTDA VAZIFA YUBORISH =====================
// O'quvchi botda "📋 Kundalik vazifalar" tugmasini bosadi → vazifani tanlaydi → tumaloq video / rasm / ovozli xabar yuboradi.
// Bot qabul qiladi (ilovadagi bilan bir xil jadval va oyna), ustoz/direktorga faylni tasdiqlash tugmalari bilan yetkazadi.
var HV_KIND = { video: "tumaloq video", photo: "rasm", voice: "ovozli xabar" };
function stByTg_(d, from) { return d.students.filter(function (x) { return String(x.tg) === String(from) && !x.left; })[0]; }
function stBtns_(d, x) {
  var url = prop_("APP_URL"), rows = [];
  if (url) rows.push([{ text: "🚀 Ilovani ochish", web_app: { url: url } }]);
  if (habitActive_(d, x)) rows.push([{ text: "📋 Kundalik vazifalar", callback_data: "hv:list" }]);
  return rows.length ? { reply_markup: { inline_keyboard: rows } } : {};
}
function habitRecipients_(d, x) {
  var ids = [];
  if (d.teacher && d.teacher.tgId) ids.push(String(d.teacher.tgId));
  (d.teachers || []).forEach(function (tc) {
    if (tc.tgId && ids.indexOf(String(tc.tgId)) < 0 && myGroupIds_(d, tc.id).indexOf(x.g) >= 0) ids.push(String(tc.tgId));
  });
  return ids;
}
// Yangi vazifa haqida direktor/ustozga xabar. src bo'lsa (botdan kelgan) — fayl o'zi ham tasdiqlash tugmalari bilan yuboriladi.
function habitNotify_(d, x, t, rowId, src) {
  try {
    var head = "🔔 <b>Yangi vazifa</b>\n" + esc_(t.icon + " " + t.title) + "\n👤 " + esc_(x.name) + " (" + esc_(groupOf_(d, x.g).name || "") + ") · +" + t.coin + " coin";
    habitRecipients_(d, x).forEach(function (rid) {
      if (src) {
        send_(rid, head);
        var cm = tg_("copyMessage", { chat_id: rid, from_chat_id: src.chat, message_id: src.mid, reply_markup: { inline_keyboard: [[{ text: "✅ Tasdiqlash", callback_data: "hr:" + rowId + ":1" }, { text: "❌ Rad etish", callback_data: "hr:" + rowId + ":0" }]] } });
        if (cm && cm.ok && cm.result && cm.result.message_id) hrmAdd_(rowId, rid, cm.result.message_id);
      } else send_(rid, head + "\n\nIlovada ko'rib chiqing 👇", appBtn_("🚀 Ko'rib chiqish"));
    });
  } catch (e) { log_("vazifa xabar", String(e)); }
}

// Bot xabaridagi tasdiqlash tugmalarini kuzatish: ilovadan tasdiqlansa, botdagi tugmalar ham yangilanadi
function hrmAdd_(rowId, chat, mid) {
  var k = "hrm_" + rowId, cur = prop_(k); var a = cur ? JSON.parse(cur) : [];
  a.push([String(chat), mid]); setProp_(k, JSON.stringify(a));
}
function hrmDone_(rowId, good, who) {
  var k = "hrm_" + rowId, cur = prop_(k);
  if (!cur) return;
  try {
    JSON.parse(cur).forEach(function (m) {
      tg_("editMessageReplyMarkup", { chat_id: m[0], message_id: m[1], reply_markup: { inline_keyboard: [[{ text: (good ? "✅ Tasdiqlandi" : "❌ Rad etildi") + (who ? " · " + who : ""), callback_data: "noop" }]] } });
    });
  } catch (e) { log_("hrm", String(e)); }
  PropertiesService.getScriptProperties().deleteProperty(k);
}
function hvMedia_(m) {
  if (m.video_note) return { kind: "video", fid: m.video_note.file_id, size: m.video_note.file_size, mime: "video/mp4" };
  if (m.video) return { kind: "video", fid: m.video.file_id, size: m.video.file_size, mime: "video/mp4" };
  if (m.photo && m.photo.length) { var p = m.photo[m.photo.length - 1]; return { kind: "photo", fid: p.file_id, size: p.file_size, mime: "image/jpeg" }; }
  if (m.voice) return { kind: "voice", fid: m.voice.file_id, size: m.voice.file_size, mime: "audio/ogg" };
  if (m.audio) return { kind: "voice", fid: m.audio.file_id, size: m.audio.file_size, mime: /^audio\//.test(m.audio.mime_type || "") ? m.audio.mime_type : "audio/mpeg" };
  return null;
}
function hvMenu_(chat, from, intro) {
  var d = readAll_(), x = stByTg_(d, from);
  if (!x) return askContact_(chat, "Vazifalarni yuborish uchun avval telefon raqamingizni tasdiqlang.");
  if (!habitActive_(d, x)) return send_(chat, "Kundalik vazifalar sizga hozircha yoqilmagan.");
  var list = habitList_(d, x), ST = { pending: "🕓", approved: "✅", rejected: "❌", missed: "🚨" };
  var lines = [intro ? intro + "\n" : "", "📋 <b>Bugungi vazifalar</b>"], kb = [];
  [["morning", "🌅 <b>Ertalab (04:00–06:00)</b>"], ["evening", "🌙 <b>Kechqurun (22:00 gacha)</b>"]].forEach(function (w) {
    lines.push("\n" + w[1]);
    list.filter(function (t) { return t.when === w[0]; }).forEach(function (t) {
      var st = t.status === "yoq" ? (t.closed ? "🚨" : "⏳") : (ST[t.status] || "");
      lines.push(st + " " + t.icon + " " + esc_(t.title) + " — " + HV_KIND[t.kind] + " (+" + t.coin + ")");
      if (t.open && t.status !== "approved" && t.status !== "missed") kb.push([{ text: (t.status === "yoq" ? "" : "🔁 ") + t.icon + " " + t.title, callback_data: "hv:" + t.slot }]);
    });
  });
  lines.push("\n⏳ yuborilmagan · 🕓 ko'rib chiqilmoqda · ✅ tasdiqlangan · ❌ rad etilgan (qayta yuboring) · 🚨 bajarilmagan");
  lines.push(kb.length ? "\nYuborish uchun vazifani tanlang 👇" : "\nHozir yuborish mumkin bo'lgan vazifa yo'q.");
  return send_(chat, lines.join("\n").replace(/^\n/, ""), kb.length ? { reply_markup: { inline_keyboard: kb } } : {});
}
function hvPick_(chat, from, slot) {
  var d = readAll_(), x = stByTg_(d, from), t = habitTask_(slot);
  if (!x || !t || !habitActive_(d, x)) return hvMenu_(chat, from);
  var it = habitList_(d, x).filter(function (z) { return z.slot === slot; })[0];
  if (!it || !it.open || it.status === "approved" || it.status === "missed") return hvMenu_(chat, from, "⚠️ Bu vazifa hozir qabul qilinmaydi.");
  CacheService.getScriptCache().put("hv_" + from, slot, 900);
  var how = t.kind === "video" ? "Endi <b>TUMALOQ video</b> yuboring.\n🎥 Yozish maydonidagi mikrofon belgisini bir marta bosib, kamera belgisiga o'tkazing, so'ng tugmani bosib turib yozing."
    : t.kind === "photo" ? "Endi <b>rasm</b> yuboring.\n📎 tugmasi → Kamera yoki Galereya."
    : "Endi <b>ovozli xabar</b> yuboring.\n🎤 tugmani bosib turib gapiring.";
  return send_(chat, t.icon + " <b>" + esc_(t.title) + "</b>\n" + esc_(t.desc) + "\n\n" + how);
}
function onMedia_(m, chat, from) {
  var d = readAll_(), x = stByTg_(d, from), me = hvMedia_(m);
  if (!me) return;
  if (!x) {
    if (staffIds_(d).indexOf(from) >= 0) return;
    if (d.students.some(function (k) { return !k.left && String(k.ptg) === from; })) return send_(chat, "Vazifalarni o'quvchining o'zi yuboradi.");
    return askContact_(chat, "Vazifa yuborish uchun avval telefon raqamingizni tasdiqlang.");
  }
  if (!habitActive_(d, x)) return send_(chat, "Kundalik vazifalar sizga hozircha yoqilmagan.");
  var cache = CacheService.getScriptCache(), list = habitList_(d, x), slot = cache.get("hv_" + from);
  var ok = function (z) { return z.open && z.status !== "approved" && z.status !== "missed"; };
  if (slot) {
    var chosen = list.filter(function (z) { return z.slot === slot; })[0];
    if (chosen && ok(chosen)) {
      if (chosen.kind === me.kind) return hvAccept_(chat, from, x, habitTask_(slot), me, m.message_id);
      return send_(chat, "⚠️ «" + esc_(chosen.title) + "» uchun <b>" + HV_KIND[chosen.kind] + "</b> kerak. Siz " + HV_KIND[me.kind] + " yubordingiz — to'g'risini yuboring.");
    }
  }
  var cand = list.filter(function (z) { return ok(z) && z.kind === me.kind; });
  var fresh = cand.filter(function (z) { return z.status === "yoq"; });
  if (fresh.length === 1) return hvAccept_(chat, from, x, habitTask_(fresh[0].slot), me, m.message_id);
  if (!cand.length) return hvMenu_(chat, from, "⚠️ Hozir " + HV_KIND[me.kind] + " talab qiladigan vazifa yo'q.");
  me.mid = m.message_id;
  cache.put("hm_" + from, JSON.stringify(me), 900);
  return send_(chat, "Bu qaysi vazifa uchun?", { reply_markup: { inline_keyboard: (fresh.length ? fresh : cand).map(function (z) { return [{ text: z.icon + " " + z.title, callback_data: "hm:" + z.slot }]; }) } });
}
function hvAccept_(chat, from, x, t, me, mid) {
  if (!t) return;
  if (me.size && me.size > 12 * 1024 * 1024) return send_(chat, "⚠️ Fayl katta (12 MB gacha bo'lsin). Qisqaroq yozib qayta yuboring.");
  var g = tg_("getFile", { file_id: me.fid }), blob;
  if (!g || !g.ok || !g.result || !g.result.file_path) return send_(chat, "⚠️ Faylni olib bo'lmadi, qayta yuboring.");
  try { blob = UrlFetchApp.fetch("https://api.telegram.org/file/bot" + prop_("BOT_TOKEN") + "/" + g.result.file_path, { muteHttpExceptions: true }).getBlob().setContentType(me.mime); }
  catch (e) { log_("vazifa fayl", String(e)); return send_(chat, "⚠️ Faylni yuklab bo'lmadi, qayta yuboring."); }
  var r = habitSaveCore_(x.id, t, blob);
  if (!r.ok) return send_(chat, "⚠️ " + esc_(r.message));
  var cache = CacheService.getScriptCache(); cache.remove("hv_" + from); cache.remove("hm_" + from);
  send_(chat, "✅ <b>Qabul qilindi!</b>\n" + esc_(t.icon + " " + t.title) + "\nUstoz ko'rib chiqadi, natijani shu yerda yuboraman.");
  habitNotify_(r.d, r.x, t, r.id, { chat: chat, mid: mid });
}
function onCallback_(cq) {
  var from = String(cq.from.id), chat = cq.message && cq.message.chat ? cq.message.chat.id : cq.from.id, p = String(cq.data || "").split(":");
  var ans = function (text) { tg_("answerCallbackQuery", { callback_query_id: cq.id, text: text || "" }); };
  if (p[0] === "hr") {   // ustoz/direktor tasdiqlashi
    var d = readAll_(), sess = null;
    if (d.teacher && String(d.teacher.tgId) === from) sess = { role: "director" };
    else { var tc = (d.teachers || []).filter(function (t) { return t.tgId && String(t.tgId) === from; })[0]; if (tc) sess = { role: "teacher", tid: tc.id }; }
    if (!sess) return ans("Ruxsat yo'q");
    var good = p[2] === "1", res = habitReview_(sess, { id: p[1], ok: good });
    ans(res.ok ? (good ? "✅ Tasdiqlandi" : "❌ Rad etildi") : (res.message || "Amalga oshmadi"));
    if (!res.ok && cq.message && /allaqachon/.test(res.message || "")) tg_("editMessageReplyMarkup", { chat_id: chat, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [[{ text: "Allaqachon ko'rib chiqilgan", callback_data: "noop" }]] } });
    if (res.ok && cq.message) tg_("editMessageReplyMarkup", { chat_id: chat, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [[{ text: good ? "✅ Tasdiqlandi" : "❌ Rad etildi", callback_data: "noop" }]] } });
    return;
  }
  ans();
  if (p[0] === "hv") return p[1] === "list" ? hvMenu_(chat, from) : hvPick_(chat, from, p[1]);
  if (p[0] === "hm") {
    var raw = CacheService.getScriptCache().get("hm_" + from);
    if (!raw) return send_(chat, "Vaqt o'tib ketdi — faylni qayta yuboring.");
    var dd = readAll_(), st = stByTg_(dd, from), t2 = habitTask_(p[1]), me = JSON.parse(raw);
    if (!st || !t2 || t2.kind !== me.kind) return hvMenu_(chat, from);
    return hvAccept_(chat, from, st, t2, me, me.mid);
  }
}

function login_(b) {
  var d = readAll_();
  var pin = String(b.pin || "");
  var user = tgUser_(b.initData);
  var scope = b.role === "student" ? "st" : "staff";
  if (limBlocked_(scope, user)) return limMsg_(user);
  var bad = { ok: false, error: "pin", message: "Parol noto'g'ri, qayta urinib ko'ring" };
  var r = loginCheck_(b, d, pin, user, bad);
  if (r === bad || (r && r.error === "pin")) limFail_(scope, user);
  return r;
}
function loginCheck_(b, d, pin, user, bad) {
  if (b.role === "director") {
    var L = prop_("DIR_LOGIN");
    if (L) {
      // Login va parol bilan
      var lg = String(b.login || "").trim().toLowerCase(), pw = String(b.password || "");
      if (!lg || !pw || lg !== L || passHash_(pw, prop_("DIR_SALT")) !== prop_("DIR_HASH")) return { ok: false, error: "pin", message: "Login yoki parol noto'g'ri" };
      // Login+parol bilan Telegram ichidan kirgan — haqiqiy direktor: xabarlar shu Telegram'ga keladi
      if (user && String(d.teacher.tgId || "") !== String(user.id)) { d.teacher.tgId = String(user.id); writeKeys_(d, ["teacher"]); }
      unlinkStaff_(d);
      cleanTokens_();
      return { ok: true, token: newToken_({ role: "director", dv: prop_("DIR_VER") }), role: "director", meId: null, data: viewFor_(d, { role: "director" }) };
    }
    // Login/parol hali o'rnatilmagan: eski PIN faqat bir marta — login va parol o'rnatish uchun
    if (pin !== String(d.pins.teacher || CFG.DEFAULT_TEACHER_PIN)) return bad;
    var st = Utilities.getUuid().replace(/-/g, "");
    CacheService.getScriptCache().put("dirsetup_" + st, "1", 900);
    return { ok: false, needSetup: true, setupToken: st, message: "Direktor uchun login va parol o'rnating" };
  }
  if (!/^\d{4,8}$/.test(pin)) return bad;
  if (b.role === "teacher") {
    var t = d.teachers.filter(function (x) { return String(x.pin) === pin; })[0];
    if (!t) return bad;
    if (user && !t.tgId) { t.tgId = String(user.id); writeKeys_(d, ["teachers"]); }
    if (t.face && t.face.descs && t.face.descs.length) {
      var ft = Utilities.getUuid().replace(/-/g, "");
      CacheService.getScriptCache().put("face_" + ft, JSON.stringify({ tid: t.id, tries: 0 }), 600);
      return { ok: false, needFace: true, faceToken: ft, name: t.name, message: "Face ID orqali tasdiqlang" };
    }
    var sess = { role: "teacher", tid: t.id };
    return { ok: true, token: newToken_(sess), role: "teacher", tid: t.id, meId: null, data: viewFor_(d, sess) };
  }
  if (b.role === "student") {
    var st = d.students.filter(function (x) { return !x.left && String(x.pw) === pin; })[0];
    if (!st) return bad;
    var changed = false;
    // Telegram akkauntini bog'lash — faqat bu ID direktor/ustozniki bo'lmasa va boshqa o'quvchiga bog'lanmagan bo'lsa
    if (user && !st.tg && staffIds_(d).indexOf(String(user.id)) < 0 && !d.students.some(function (x) { return String(x.tg) === String(user.id); })) { st.tg = String(user.id); changed = true; }
    if (st.botMsg === "pending") { st.botMsg = "sent"; changed = true; }   // ilovaga kirdi — demak parolni olgan
    if (changed) { writeKeys_(d, ["students"]); refreshViews_(d); }
    return { ok: true, token: newToken_({ role: "student", sid: st.id }), role: "student", meId: st.id, data: viewFor_(d, { role: "student", sid: st.id }) };
  }
  return { ok: false, error: "role" };
}

// Har kim faqat o'ziga tegishli ma'lumotni oladi
function viewFor_(d, sess) {
  if (sess.role === "director") return d;
  if (sess.role === "teacher") {
    var t = findTeacher_(d, sess.tid) || {};
    var gids = myGroupIds_(d, sess.tid);
    var inG = function (x) { return gids.indexOf(x.g) >= 0; };
    var lids = {}; d.lessons.forEach(function (l) { if (gids.indexOf(l.g) >= 0) lids[l.id] = 1; });
    var pick = function (map) { var o = {}; Object.keys(map).forEach(function (k) { if (lids[k]) o[k] = map[k]; }); return o; };
    var sids = {}; d.students.forEach(function (x) { if (inG(x)) sids[x.id] = 1; });
    return {
      groups: d.groups.filter(function (g) { return g.teacherId === sess.tid; }),
      students: d.students.filter(inG), lessons: d.lessons.filter(inG), hw: d.hw.filter(inG), tasks: d.tasks.filter(inG),
      att: pick(d.att), grades: pick(d.grades), actv: pick(d.actv), custom: d.custom, outbox: d.outbox.filter(inG),
      botCfg: d.botCfg, notif: d.notif, seq: {},
      teacher: { name: t.name || "Ustoz", spec: t.spec || "", phone: t.phone || "", tg: t.tg || "", email: t.email || "", dirs: t.dirs || "", exp: t.exp || "", branch: t.branch || "", birth: t.birth || "", bio: t.bio || "", photo: t.photo || null },
      pins: { teacher: t.pin }, teachers: [], shop: d.shop, orders: d.orders.filter(function (o) { return sids[o.sid]; })
    };
  }
  var me = findStudent_(d, sess.sid);
  if (!me) return {};
  var g = me.g;
  var only = function (map) { var o = {}; Object.keys(map).forEach(function (lid) { var v = map[lid] || {}; if (v[me.id] !== undefined) { o[lid] = {}; o[lid][me.id] = v[me.id]; } }); return o; };
  var grp = groupOf_(d, g);
  var tch = grp.teacherId ? (findTeacher_(d, grp.teacherId) || {}) : d.teacher;
  return {
    groups: d.groups.filter(function (x) { return x.id === g; }),
    students: d.students.filter(function (x) { return x.g === g && !x.left; }).map(function (x) {
      return x.id === me.id ? me : { id: x.id, name: x.name, g: x.g, coins: x.coins || 0, level: x.level, att: x.att, avg: x.avg, photo: x.photo || null };
    }),
    lessons: d.lessons.filter(function (l) { return l.g === g; }).map(function (l) { var c = {}; for (var k in l) if (k !== "qrKey") c[k] = l[k]; return c; }),
    hw: d.hw.filter(function (h) { return String(h.sid) === String(me.id); }),
    tasks: d.tasks.filter(function (t) { return t.g === g; }),
    att: only(d.att), grades: only(d.grades), actv: only(d.actv), custom: d.custom,
    outbox: d.outbox.filter(function (o) { return o.g === g; }),
    teacher: { name: tch.name, spec: tch.spec, phone: tch.phone, tg: tch.tg, photo: tch.photo },
    pins: {}, botCfg: d.botCfg, notif: d.notif, seq: {},
    shop: d.shop, orders: d.orders.filter(function (o) { return String(o.sid) === String(me.id); }), teachers: []
  };
}

// Ro'yxatni ustozning o'z qismi bilan almashtirish (boshqalarnikiga tegmaydi)
function mergeOwn_(all, mine, isOwn) {
  var ids = {}; mine.forEach(function (x) { ids[x.id] = 1; });
  return all.filter(function (x) { return !isOwn(x) && !ids[x.id]; }).concat(mine.filter(isOwn));
}
function unionById_(server, patch) {
  var ids = {}; patch.forEach(function (x) { ids[x.id] = 1; });
  return patch.concat(server.filter(function (x) { return !ids[x.id]; }));
}
function mergeMarks_(server, patch, allow) {
  var out = {}; Object.keys(server).forEach(function (k) { out[k] = server[k]; });
  Object.keys(patch).forEach(function (lid) {
    if (allow && !allow[lid]) return;
    var cur = out[lid] || {}, add = patch[lid] || {}, m = {};
    Object.keys(cur).forEach(function (k) { m[k] = cur[k]; });
    Object.keys(add).forEach(function (k) { m[k] = add[k]; });
    out[lid] = m;
  });
  return out;
}

function save_(sess, patch) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var d = readAll_();
    var changed = [];
    var prevStudents = d.students, prevOutbox = d.outbox, prevTasks = d.tasks, prevOrders = d.orders;
    if (sess.role === "student") {
      var me = findStudent_(d, sess.sid);
      if (!me) return { ok: false, error: "auth" };
      // O'quvchi faqat o'z uyga vazifalarini va do'kon so'rovlarini yubora oladi
      if (patch.hw) {
        var byId = {}; d.hw.forEach(function (h) { byId[h.id] = h; });
        patch.hw.filter(function (h) { return String(h.sid) === String(sess.sid); }).forEach(function (h) {
          var cur = byId[h.id];
          if (cur && cur.status === "accepted") return;
          var item = { id: h.id, sid: me.id, g: me.g, sent: h.sent, task: String(h.task || "").slice(0, 200), file: String(h.file || "").slice(0, 500), status: "new" };
          if (cur) { for (var k in item) cur[k] = item[k]; delete cur.grade; } else d.hw.push(item);
        });
        changed.push("hw");
      }
      if (patch.orders) {
        var have = {}; d.orders.forEach(function (o) { have[o.id] = 1; });
        patch.orders.filter(function (o) { return String(o.sid) === String(me.id) && !have[o.id]; }).forEach(function (o) {
          var item = d.shop.filter(function (i) { return i.id === o.itemId && !i.hidden; })[0];
          if (!item) return;
          var used = d.orders.filter(function (x) { return x.itemId === item.id && x.status !== "rejected"; }).length;
          var pending = d.orders.filter(function (x) { return String(x.sid) === String(me.id) && x.status === "new"; }).reduce(function (a, x) { return a + (Number(x.price) || 0); }, 0);
          if (used >= (Number(item.qty) || 0) || (me.coins || 0) - pending < item.price) return;
          d.orders.push({ id: String(o.id), sid: me.id, itemId: item.id, title: item.title, price: item.price, status: "new", at: o.at });
          var g = groupOf_(d, me.g);
          var tch = g.teacherId ? findTeacher_(d, g.teacherId) : null;
          var msg = "🎁 <b>Yangi do'kon so'rovi</b>\n" + esc_(me.name) + " (" + esc_(g.name) + ")\n" + esc_(item.title) + " · " + item.price + " coin\n\nIlovada Coin bo'limida tasdiqlang.";
          if (tch && tch.tgId) send_(tch.tgId, msg);
          if (d.teacher.tgId) send_(d.teacher.tgId, msg);
        });
        changed.push("orders");
      }
    } else if (sess.role === "teacher") {
      var t = findTeacher_(d, sess.tid);
      if (!t) return { ok: false, error: "auth" };
      var gids = myGroupIds_(d, sess.tid);
      if (patch.groups) {
        patch.groups.forEach(function (g) { if (!g.teacherId) g.teacherId = sess.tid; });
        var foreign = {}; d.groups.forEach(function (g) { if (g.teacherId !== sess.tid) foreign[g.id] = 1; });
        var mineG = patch.groups.filter(function (g) { return g.teacherId === sess.tid && !foreign[g.id]; });
        d.groups = mergeOwn_(d.groups, mineG, function (g) { return g.teacherId === sess.tid; });
        gids = myGroupIds_(d, sess.tid); changed.push("groups");
      }
      var own = function (x) { return gids.indexOf(x.g) >= 0; };
      ["students", "lessons", "tasks", "outbox"].forEach(function (k) { if (patch[k]) { d[k] = mergeOwn_(d[k], patch[k].filter(own), own); changed.push(k); } });
      if (patch.hw) { d.hw = mergeOwn_(d.hw, unionById_(d.hw.filter(own), patch.hw.filter(own)), own); changed.push("hw"); }
      var lids = {}; d.lessons.forEach(function (l) { if (own(l)) lids[l.id] = 1; });
      ["att", "grades", "actv"].forEach(function (k) { if (patch[k]) { d[k] = mergeMarks_(d[k], patch[k], lids); changed.push(k); } });
      if (patch.orders) {
        var sids = {}; d.students.forEach(function (x) { if (own(x)) sids[x.id] = 1; });
        var upd = {}; patch.orders.forEach(function (o) { if (sids[o.sid]) upd[o.id] = o; });
        d.orders = d.orders.map(function (o) { return upd[o.id] && o.status === "new" && (upd[o.id].status === "done" || upd[o.id].status === "rejected") ? merge_(o, { status: upd[o.id].status, decidedAt: upd[o.id].decidedAt }) : o; });
        changed.push("orders");
      }
      if (patch.teacher) { ["name", "spec", "phone", "tg", "email", "dirs", "exp", "branch", "birth", "bio", "photo"].forEach(function (k) { if (patch.teacher[k] !== undefined) t[k] = patch.teacher[k]; }); changed.push("teachers"); }
      if (patch.pins) { var np = String(patch.pins.teacher || ""); var taken = np === String(d.pins.teacher) || d.teachers.some(function (x) { return x.id !== t.id && String(x.pin) === np; }); if (/^\d{4}$/.test(np) && !taken) { t.pin = np; changed.push("teachers"); } }
      if (patch.custom) { d.custom = patch.custom; changed.push("custom"); }
    } else {
      // direktor — hammasi
      KEYS.forEach(function (k) {
        if (patch[k] === undefined || k === "seq") return;
        if (k === "hw" || k === "orders") d[k] = unionById_(d[k], patch[k]);
        else if (k === "att" || k === "grades" || k === "actv") d[k] = mergeMarks_(d[k], patch[k], null);
        else if (k === "pins") { var np2 = String((patch.pins || {}).teacher || ""); if (/^\d{4}$/.test(np2)) d.pins = { teacher: np2 }; }
        else d[k] = patch[k];
        changed.push(k);
      });
    }
    if (sess.role !== "student" && patch.students) { try { logCoins_(d, sess, prevStudents, patch.coinNotes); } catch (e) { log_("coin log", String(e)); } }
    if (sess.role !== "student") {
      if (patch.students) welcomeNew_(d, prevStudents);
      if (patch.outbox) sendOutbox_(d, prevOutbox);
      if (patch.tasks) notifyTasks_(d, prevTasks);
      if (patch.orders) notifyOrders_(d, prevOrders);
      if (patch.att) smsAfterAtt_(d, patch.att);
      if (patch.students) { try { paidSms_(d, prevStudents); } catch (e) { log_("sms to'lov qabul", String(e)); } }
      if (patch.students || patch.outbox) changed.push("students", "seq");
    }
    var uniq = changed.filter(function (k, i) { return changed.indexOf(k) === i; });
    if (uniq.length) writeKeys_(d, uniq);
    if (uniq.indexOf("students") >= 0 || uniq.indexOf("groups") >= 0) refreshViews_(d);
    var view = sess.role !== "student" && uniq.indexOf("students") >= 0 ? viewFor_(d, sess).students : undefined;
    return { ok: true, saved: uniq, students: view };
  } finally { lock.releaseLock(); }
}
function merge_(a, b) { var o = {}; for (var k in a) o[k] = a[k]; for (var j in b) o[j] = b[j]; return o; }

// Do'kon so'rovi tasdiqlandi / rad etildi — o'quvchiga xabar
function notifyOrders_(d, prev) {
  var old = {}; (prev || []).forEach(function (o) { old[o.id] = o; });
  d.orders.forEach(function (o) {
    var p = old[o.id];
    if (!p || p.status !== "new" || o.status === "new") return;
    var x = d.students.filter(function (s) { return String(s.id) === String(o.sid); })[0];
    if (!x || !x.tg) return;
    send_(x.tg, o.status === "done"
      ? "🎉 <b>Tabriklaymiz!</b>\nSo'rovingiz tasdiqlandi: <b>" + esc_(o.title) + "</b>\n" + o.price + " coin yechildi. Sovg'angizni ustozingizdan oling."
      : "So'rovingiz rad etildi: " + esc_(o.title) + "\nCoinlaringiz joyida qoldi.");
  });
}

// ---------- QR davomat ----------
function qrHash_(str) { var h = 7; for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0; return ("000000" + (h % 1000000)).slice(-6); }
function qrCheck_(sess, b) {
  if (sess.role !== "student") return { ok: false, message: "Faqat o'quvchi uchun" };
  var code = String(b.code || "").replace(/\D/g, "").slice(-6);
  if (code.length !== 6) return { ok: false, message: "Kod 6 xonali bo'lishi kerak" };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var d = readAll_();
    var me = findStudent_(d, sess.sid);
    if (!me) return { ok: false, error: "auth" };
    var now = new Date();
    var today = Utilities.formatDate(now, CFG.TZ, "yyyy-MM-dd");
    var win = Math.floor(Date.now() / 20000);
    var L = null;
    d.lessons.filter(function (l) { return l.g === me.g && l.qrKey; }).forEach(function (l) {
      for (var w = win - 4; w <= win + 1; w++) if (qrHash_(l.id + "|" + w + "|" + l.qrKey) === code) L = l;
    });
    if (!L) return { ok: false, message: "Kod noto'g'ri yoki eskirgan. Ekrandagi yangi kodni skanerlang" };
    d.att[L.id] = d.att[L.id] || {};
    var cur = d.att[L.id][me.id];
    if (cur === "keldi" || cur === "kech") return { ok: true, status: cur, message: "Siz allaqachon belgilangansiz ✓" };
    var hm = Utilities.formatDate(now, CFG.TZ, "HH:mm");
    var p = String(L.time || "00:00").split(":"), start = Number(p[0]) * 60 + Number(p[1]);
    var mins = Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
    var st = mins > start + 10 ? "kech" : "keldi";
    d.att[L.id][me.id] = st;
    writeKeys_(d, ["att"]);
    return { ok: true, status: st, message: st === "kech" ? "Belgilandi: kech qoldingiz ⏰" : "Belgilandi: darsga keldingiz ✅" };
  } finally { lock.releaseLock(); }
}
function attOf_(sess, b) {
  if (sess.role === "student") return { ok: false };
  var d = readAll_();
  var l = d.lessons.filter(function (x) { return x.id === b.lid; })[0];
  if (!l) return { ok: false };
  if (sess.role === "teacher" && myGroupIds_(d, sess.tid).indexOf(l.g) < 0) return { ok: false };
  return { ok: true, att: d.att[b.lid] || {} };
}

// ---------- Qarzdorga eslatma (direktor panelidan) ----------
function remind_(sess, b) {
  if (sess.role === "student") return { ok: false };
  var d = readAll_();
  var x = findStudent_(d, b.sid);
  if (!x) return { ok: false, message: "O'quvchi topilmadi" };
  var g = groupOf_(d, x.g), db = debt_(d, x), left = db.total;
  if (left <= 0) return { ok: false, message: "Qarzi yo'q" };
  var to = x.ptg || x.tg;
  if (!to) return { ok: false, message: "Ota-ona hali botga ulanmagan" };
  var mi = Number(Utilities.formatDate(new Date(), CFG.TZ, "M")) - 1;
  var r = send_(to, "💳 <b>To'lov eslatmasi</b>\n" + esc_(x.name) + " · " + esc_(g.name) + "\n" + (db.label || MON[mi]) + " oyi uchun: <b>" + money_(left) + " so'm</b>\nMuddat: " + CFG.PAY_DEADLINE_DAY + "-" + MON[mi] + ".\nTo'lovni markazda amalga oshirishingiz mumkin.");
  return { ok: !!(r && r.ok), message: r && r.ok ? "Eslatma " + (x.ptg ? "ota-onaga" : "o'quvchiga") + " yuborildi" : "Yuborilmadi (bot bloklangan bo'lishi mumkin)" };
}


// ===================== FACE ID =====================
function faceDist_(a, b) { var s = 0; for (var i = 0; i < 128; i++) { var d = (a[i] || 0) - (b[i] || 0); s += d * d; } return Math.sqrt(s); }
var FACE_LIMIT = 0.5;   // qancha kichik bo'lsa shuncha qattiq (0.45–0.55)
function faceLogin_(b) {
  var cache = CacheService.getScriptCache();
  var raw = cache.get("face_" + b.faceToken);
  if (!raw) return { ok: false, message: "Vaqt tugadi. Parolni qaytadan kiriting", expired: true };
  var st = JSON.parse(raw);
  var d = readAll_();
  var t = findTeacher_(d, st.tid);
  if (!t || !t.face || !t.face.descs) return { ok: false, message: "Ustoz topilmadi" };
  var probes = (b.descs || []).filter(function (x) { return x && x.length === 128; });
  if (probes.length < 2) return { ok: false, message: "Yuz aniqlanmadi" };
  var best = probes.map(function (p) { return Math.min.apply(null, t.face.descs.map(function (q) { return faceDist_(p, q); })); });
  var ok = best.every(function (v) { return v <= FACE_LIMIT; });
  log_("face", t.name + " · " + best.map(function (v) { return v.toFixed(3); }).join(", ") + (ok ? " ✓" : " ✗"));
  if (!ok) {
    st.tries++;
    if (st.tries >= 3) { cache.remove("face_" + b.faceToken); return { ok: false, message: "Yuz mos kelmadi. Parolni qaytadan kiriting", expired: true }; }
    cache.put("face_" + b.faceToken, JSON.stringify(st), 600);
    return { ok: false, message: "Yuz mos kelmadi (" + st.tries + "/3). Yorug' joyda qayta urinib ko'ring" };
  }
  cache.remove("face_" + b.faceToken);
  var sess = { role: "teacher", tid: t.id };
  touch_(sess);
  return { ok: true, token: newToken_(sess), role: "teacher", tid: t.id, meId: null, data: viewFor_(d, sess) };
}

// ===================== ONLAYN HOLAT =====================
function whoKey_(sess) { return sess.role === "student" ? "s" + sess.sid : sess.role === "teacher" ? "t" + sess.tid : "d"; }
function touch_(sess) { try { CacheService.getScriptCache().put("seen:" + whoKey_(sess), String(Date.now()), 21600); } catch (e) {} }
function seen_(keys) { try { return CacheService.getScriptCache().getAll(keys.map(function (k) { return "seen:" + k; })); } catch (e) { return {}; } }

// ===================== PROFIL RASMI =====================
function photo_(sess, b) {
  var ph = b.photo === null ? null : String(b.photo || "");
  if (ph && (ph.indexOf("data:image/") !== 0 || ph.length > 120000)) return { ok: false, message: "Rasm juda katta" };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var d = readAll_();
    if (sess.role === "student") { var x = findStudent_(d, sess.sid); if (!x) return { ok: false }; x.photo = ph; writeKeys_(d, ["students"]); }
    else if (sess.role === "teacher") { var t = findTeacher_(d, sess.tid); if (!t) return { ok: false }; t.photo = ph; writeKeys_(d, ["teachers"]); }
    else { d.teacher.photo = ph; writeKeys_(d, ["teacher"]); }
    return { ok: true, message: ph ? "Rasm saqlandi" : "Rasm o'chirildi" };
  } finally { lock.releaseLock(); }
}

// ===================== FAYL YUKLASH (Google Drive) =====================
function folder_() {
  var id = prop_("FOLDER_ID");
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var f = DriveApp.createFolder(CFG.CENTER + " — vazifalar");
  setProp_("FOLDER_ID", f.getId());
  return f;
}
var UPLOAD_MIME = /^image\/(jpeg|png|webp)$|^application\/pdf$|^audio\/(webm|ogg|mp4|mpeg|aac|x-m4a)$|^video\/(webm|mp4)$/;
function upload_(sess, b) {
  var m = String(b.data || "").match(/^data:([\w\/+.-]+)(?:;[^,]*)?;base64,(.+)$/);
  if (!m) return { ok: false, message: "Fayl o'qilmadi" };
  var mime = m[1];
  if (!UPLOAD_MIME.test(mime)) return { ok: false, message: "Bu turdagi faylni yuborib bo'lmaydi (" + mime + ")" };
  var bytes = Utilities.base64Decode(m[2]);
  if (bytes.length > 12 * 1024 * 1024) return { ok: false, message: "Fayl 12 MB dan katta bo'lmasin" };
  var d = readAll_();
  var who = sess.role === "student" ? (findStudent_(d, sess.sid) || {}).name : sess.role === "teacher" ? (findTeacher_(d, sess.tid) || {}).name : d.teacher.name;
  var name = (who || "fayl") + " — " + String(b.name || "fayl").slice(0, 80);
  var file;
  try { file = folder_().createFile(Utilities.newBlob(bytes, mime, name)); }
  catch (e) { log_("yuklash xato", String(e)); return { ok: false, message: "Google Drive'ga yozib bo'lmadi. Direktor Apps Script'da checkDrive ni bir marta ishga tushirsin" }; }
  // Ochiq havola — vazifalar uchun. Ruxsat bo'lmasa ham fayl saqlanadi (chat media'si skript orqali beriladi).
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { log_("ulashish", String(e)); }
  var id = file.getId();
  return { ok: true, id: id, url: "https://drive.google.com/file/d/" + id + "/view", thumb: mime.indexOf("image/") === 0 ? "https://drive.google.com/thumbnail?id=" + id + "&sz=w600" : "", mime: mime, name: String(b.name || "") };
}
// Chat media'sini skript orqali berish (Drive havolasi Telegram/APK ichida ochilmasligi mumkin)
function media_(sess, b) {
  var id = String(b.id || "").replace(/[^\w-]/g, "");
  if (!id) return { ok: false };
  try {
    var f = DriveApp.getFileById(id);
    if (f.getSize() > 12 * 1024 * 1024) return { ok: false, message: "Fayl juda katta" };
    var bl = f.getBlob();
    return { ok: true, mime: bl.getContentType(), data: Utilities.base64Encode(bl.getBytes()) };
  } catch (e) { return { ok: false, message: "Fayl topilmadi" }; }
}
// Apps Script'da bir marta ishga tushiring: Drive ruxsatini so'raydi va papkani tekshiradi
function checkDrive() {
  var f = folder_();
  var t = f.createFile(Utilities.newBlob("test", "text/plain", "tekshiruv.txt"));
  t.setTrashed(true);
  Logger.log("Drive ishlayapti: " + f.getName());
}

// ===================== CHAT =====================
// Xonalar: guruh id'si (masalan "g1") yoki shaxsiy suhbat "dm:<kalit1>:<kalit2>" (kalitlar: d, t<id>, s<id>)
var CHAT_HDR = ["id", "room", "who", "name", "text", "at", "del"];
function chatSheet_() { return sheet_("Chat", CHAT_HDR); }
function dmRoom_(a, b) { return "dm:" + [a, b].sort().join(":"); }
function dmKeys_(room) { var p = String(room).split(":"); return p.length === 3 && p[0] === "dm" ? [p[1], p[2]] : null; }
function keyExists_(d, k) {
  if (k === "d") return true;
  if (k.charAt(0) === "t") return !!findTeacher_(d, k.slice(1));
  if (k.charAt(0) === "s") return !!findStudent_(d, k.slice(1));
  return false;
}
function keyName_(d, k) {
  if (k === "d") return d.teacher.name + " (direktor)";
  if (k.charAt(0) === "t") return (findTeacher_(d, k.slice(1)) || {}).name || "Ustoz";
  var x = findStudent_(d, k.slice(1)); return x ? x.name : "O'quvchi";
}
function keyPhoto_(d, k) {
  if (k === "d") return d.teacher.photo || null;
  if (k.charAt(0) === "t") return (findTeacher_(d, k.slice(1)) || {}).photo || null;
  var x = findStudent_(d, k.slice(1)); return x ? x.photo || null : null;
}
function roomsFor_(d, sess) {
  if (sess.role === "student") { var me = findStudent_(d, sess.sid); return me ? [me.g] : []; }
  if (sess.role === "teacher") return myGroupIds_(d, sess.tid);
  return d.groups.filter(function (g) { return !g.archived; }).map(function (g) { return g.id; });
}
function canRoom_(d, sess, room) {
  var ks = dmKeys_(room);
  if (ks) { if (sess.role === "director") return true; var me = whoKey_(sess); return (ks[0] === me || ks[1] === me) && keyExists_(d, ks[0] === me ? ks[1] : ks[0]); }
  return roomsFor_(d, sess).indexOf(room) >= 0;
}
function memberKeys_(d, room) {
  var ks = dmKeys_(room);
  if (ks) return ks;
  var g = groupOf_(d, room), list = ["d"];
  if (g.teacherId && findTeacher_(d, g.teacherId)) list.push("t" + g.teacherId);
  d.students.filter(function (x) { return x.g === room && !x.left; }).forEach(function (x) { list.push("s" + x.id); });
  return list;
}
function members_(d, room, withPhoto) {
  var keys = memberKeys_(d, room);
  var seen = seen_(keys), now = Date.now();
  return keys.map(function (k) {
    var v = Number(seen["seen:" + k] || 0);
    var m = { key: k, name: keyName_(d, k), role: k === "d" ? "director" : k.charAt(0) === "t" ? "teacher" : "student", lastSeen: v || null, online: !!(v && now - v < 70000) };
    if (withPhoto) m.photo = keyPhoto_(d, k);
    return m;
  });
}
function chatDels_(room) { try { return JSON.parse(prop_("chatdel_" + room) || "[]"); } catch (e) { return []; } }
function chat_(sess, b) {
  var d = readAll_();
  var room = String(b.room || "");
  if (!canRoom_(d, sess, room)) return { ok: false, message: "Bu chatga ruxsat yo'q" };
  var sh = chatSheet_(), me = whoKey_(sess);
  if (b.del !== undefined && b.del !== null) {
    var r = deleteMsg_(sh, sess, room, Number(b.del));
    if (!r.ok) return r;
  }
  if (b.text) {
    var text = String(b.text).slice(0, 2000).trim();
    if (text) {
      var nm = keyName_(d, me).replace(" (direktor)", "");
      var lock = LockService.getScriptLock(); lock.waitLock(10000);
      try { sh.appendRow([sh.getLastRow(), room, me, nm || "", text, Date.now(), ""]); } finally { lock.releaseLock(); }
    }
  }
  var last = sh.getLastRow(), after = Number(b.after || 0);
  var from = Math.max(2, after ? after + 2 : last - 600);
  var msgs = [];
  if (last >= from) {
    sh.getRange(from, 1, last - from + 1, 7).getValues().forEach(function (r) {
      if (String(r[1]) !== room || r[6]) return;
      msgs.push({ id: Number(r[0]), who: r[2], name: r[3], text: String(r[4]), at: Number(r[5]) });
    });
  }
  if (!after) msgs = msgs.slice(-80);
  var full = !after || b.members;
  var out = { ok: true, msgs: msgs, last: Math.max(after, last - 1), me: me, dels: chatDels_(room) };
  if (full) out.members = members_(d, room, true);
  else { var mk = memberKeys_(d, room), sn = seen_(mk), now = Date.now(); out.online = mk.filter(function (k) { var v = Number(sn["seen:" + k] || 0); return v && now - v < 70000; }); }
  return out;
}
// O'chirish: o'z xabarini — hamma; boshqalarnikini — ustoz va direktor
function deleteMsg_(sh, sess, room, id) {
  var row = id + 1; if (row < 2 || row > sh.getLastRow()) return { ok: false, message: "Xabar topilmadi" };
  var r = sh.getRange(row, 1, 1, 7).getValues()[0];
  if (Number(r[0]) !== id || String(r[1]) !== room) return { ok: false, message: "Xabar topilmadi" };
  if (r[2] !== whoKey_(sess) && sess.role === "student") return { ok: false, message: "Faqat o'z xabaringizni o'chira olasiz" };
  sh.getRange(row, 7).setValue(whoKey_(sess));
  // Media faylini ham o'chiramiz
  var mm = /^\[(?:rasm2|ovoz|video)\] ([\w-]+)(?: ([\w-]+))?/.exec(String(r[4]));
  if (mm) [mm[1], mm[2]].forEach(function (fid) { if (fid && !/^\d+$/.test(fid)) { try { DriveApp.getFileById(fid).setTrashed(true); } catch (e) {} } });
  var dl = chatDels_(room); dl.push(id); setProp_("chatdel_" + room, JSON.stringify(dl.slice(-150)));
  return { ok: true };
}
// Suhbatlar ro'yxati: guruhlar + shaxsiy suhbatlar (direktor — markazdagi hamma shaxsiy suhbatlar)
function rooms_(sess) {
  var d = readAll_(), me = whoKey_(sess);
  var ids = roomsFor_(d, sess), sh = chatSheet_(), last = sh.getLastRow(), lastMsg = {}, dms = [];
  if (last >= 2) {
    var from = Math.max(2, last - 2000);
    sh.getRange(from, 1, last - from + 1, 7).getValues().forEach(function (r) {
      if (r[6]) return;
      var room = String(r[1]);
      lastMsg[room] = { name: r[3], text: String(r[4]), at: Number(r[5]) };
      var ks = dmKeys_(room);
      if (ks && dms.indexOf(room) < 0 && (sess.role === "director" || ks[0] === me || ks[1] === me)) dms.push(room);
    });
  }
  var sn = seen_(d.students.map(function (x) { return "s" + x.id; }).concat(d.teachers.map(function (t) { return "t" + t.id; }), ["d"])), now = Date.now();
  var on = function (k) { var v = Number(sn["seen:" + k] || 0); return !!(v && now - v < 70000); };
  var rooms = ids.map(function (id) {
    var g = groupOf_(d, id), mk = memberKeys_(d, id);
    return { id: id, kind: "group", name: g.name, icon: g.icon, c: g.c, last: lastMsg[id] || null, online: mk.filter(on).length, total: mk.length };
  });
  dms.forEach(function (room) {
    var ks = dmKeys_(room);
    if (!keyExists_(d, ks[0]) && !keyExists_(d, ks[1])) return;
    var mine = ks[0] === me || ks[1] === me, other = ks[0] === me ? ks[1] : ks[0];
    rooms.push({ id: room, kind: "dm", name: mine ? keyName_(d, other) : keyName_(d, ks[0]).replace(" (direktor)", "") + " ↔ " + keyName_(d, ks[1]).replace(" (direktor)", ""),
      other: mine ? other : null, watch: !mine, last: lastMsg[room] || null, online: mine && on(other) ? 1 : 0, total: 2 });
  });
  return { ok: true, me: me, rooms: rooms };
}
// Kimga yozish mumkin: markazdagi hamma (o'zidan boshqa)
function contacts_(sess) {
  var d = readAll_(), me = whoKey_(sess), out = [];
  var gName = function (id) { return groupOf_(d, id).name; };
  out.push({ key: "d", name: d.teacher.name, sub: "Direktor", role: "director" });
  d.teachers.forEach(function (t) { out.push({ key: "t" + t.id, name: t.name, sub: "Ustoz" + (t.spec ? " · " + t.spec : ""), role: "teacher" }); });
  d.students.filter(function (x) { return !x.left; }).forEach(function (x) { out.push({ key: "s" + x.id, name: x.name, sub: gName(x.g), role: "student", g: x.g }); });
  return { ok: true, me: me, list: out.filter(function (c) { return c.key !== me; }) };
}

// ===================== TELEGRAM =====================
function tg_(method, payload) {
  var token = prop_("BOT_TOKEN");
  if (!token) return { ok: false, description: "BOT_TOKEN yo'q" };
  try {
    var r = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/" + method, { method: "post", contentType: "application/json", payload: JSON.stringify(payload), muteHttpExceptions: true });
    var res = JSON.parse(r.getContentText());
    if (!res.ok) log_("telegram " + method, res.description + " · " + JSON.stringify(payload).slice(0, 300));
    return res;
  } catch (e) { log_("telegram " + method, String(e)); return { ok: false }; }
}
function send_(chatId, text, extra) {
  if (!chatId) return { ok: false };
  var p = { chat_id: chatId, text: text, parse_mode: "HTML", disable_web_page_preview: true };
  for (var k in (extra || {})) p[k] = extra[k];
  return tg_("sendMessage", p);
}
function appBtn_(text) {
  var url = prop_("APP_URL");
  return url ? { reply_markup: { inline_keyboard: [[{ text: text || "🚀 Ilovani ochish", web_app: { url: url } }]] } } : {};
}
function esc_(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function money_(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " "); }
function num_(v) { return parseInt(String(v || "").replace(/\D/g, ""), 10) || 0; }
function digits_(p) { var s = String(p || "").replace(/\D/g, ""); return s.slice(-9); }
function groupOf_(d, id) { return d.groups.filter(function (g) { return g.id === id; })[0] || { name: "—", days: [], time: "", end: "", room: "", fee: "" }; }

function welcomeText_(d, x) {
  var g = groupOf_(d, x.g);
  var fee = num_(x.fee || g.fee), b = x.benefit || {};
  var price = b.type === "kam" ? "Bepul (imtiyoz)" : b.type === "chegirma" ? money_(Math.round(fee * (100 - b.pct) / 100)) + " so'm / oy (" + b.pct + "% chegirma bilan)" : money_(fee) + " so'm / oy";
  return [
    "Assalomu alaykum, <b>" + esc_(x.name) + "</b>! 👋",
    esc_(CFG.CENTER) + " o'quv markazining mini ilovasiga xush kelibsiz.",
    "",
    "📱 Ilovada dars jadvali, davomat va baholar, uyga vazifalar, coinlar va to'lovlaringizni kuzatib borasiz.",
    "",
    "👤 O'quvchi: " + esc_(x.name),
    "📚 Kurs: " + esc_(g.name),
    "👥 Guruh: " + esc_((g.days || []).join("-")) + " · " + esc_(g.time) + "–" + esc_(g.end) + (g.room ? " · " + esc_(g.room) : ""),
    "👨‍🏫 Ustoz: " + esc_(x.teacher || d.teacher.name),
    "💰 Kurs narxi: " + price + (x.payMode === "davomat" ? " — kelgan darsiga qarab hisoblanadi" : ""),
    "🔐 Kirish paroli: <code>" + esc_(x.pw) + "</code>",
    "",
    "Ilovaga kirish uchun pastdagi «Ilovani ochish» tugmasini bosing va parolni kiriting. Parolni hech kimga bermang."
  ].join("\n");
}

function parentText_(d, x) {
  var g = groupOf_(d, x.g);
  return "Assalomu alaykum" + (x.pname ? ", <b>" + esc_(x.pname) + "</b>" : "") + "! 👋\n" +
    "Siz <b>" + esc_(x.name) + "</b>ning ota-onasi sifatida " + esc_(CFG.CENTER) + " botiga ulandingiz.\n\n" +
    "📚 Kurs: " + esc_(g.name) + "\n👨‍🏫 Ustoz: " + esc_(x.teacher || d.teacher.name) + "\n\n" +
    "Bu bot orqali farzandingizning davomati, to'lov cheklari, to'lov eslatmalari va dars o'zgarishlari haqida xabar olasiz.";
}

// Yangi qo'shilgan o'quvchining Telegram ID si bo'lsa — darhol yuborishga harakat qiladi.
// Bot hali ochilmagan bo'lsa Telegram ruxsat bermaydi; unda o'quvchi /start bosganda yuboriladi.
function welcomeNew_(d, prev) {
  var old = {}; (prev || []).forEach(function (x) { old[x.id] = x; });
  d.students.forEach(function (x) {
    if (x.botMsg === "pending" && x.tg && (!old[x.id] || old[x.id].tg !== x.tg || old[x.id].botMsg !== "pending")) {
      var r = send_(x.tg, welcomeText_(d, x), appBtn_());
      if (r && r.ok) x.botMsg = "sent";
    }
    // Ota-onaga xush kelibsiz: har saqlashda qayta-qayta urinmaymiz (noto'g'ri ID bo'lsa skript qulfi band bo'lib, hamma narsa sekinlashardi).
    // Bir marta urinadi; yetmasa ID o'zgarguncha yoki ota-ona /start bosguncha kutadi.
    if (x.ptg && !x.parentWelcomed && x.pwFail !== String(x.ptg)) {
      var r2 = send_(x.ptg, parentText_(d, x));
      if (r2 && r2.ok) { x.parentWelcomed = true; delete x.pwFail; }
      else x.pwFail = String(x.ptg);
    }
  });
}

// Dars bekor qilindi / ko'chirildi xabarlari
function sendOutbox_(d, prev) {
  if (!d.botCfg.cancel) { d.seq.outboxSent = d.outbox.length; return; }
  var from = Math.min(d.seq.outboxSent || 0, d.outbox.length);
  if ((prev || []).length > d.outbox.length) from = d.outbox.length; // ro'yxat qisqargan — eski xabarlarni qayta yubormaymiz
  d.outbox.slice(from).forEach(function (o) {
    var g = groupOf_(d, o.g);
    var text = o.newWhen
      ? "📅 <b>Dars ko'chirildi</b>\n" + esc_(g.name) + "\nAvval: " + esc_(o.when) + "\nYangi vaqt: <b>" + esc_(o.newWhen) + "</b>"
      : "❌ <b>Dars bekor qilindi</b>\n" + esc_(g.name) + " · " + esc_(o.when) + (o.reason ? "\nSabab: " + esc_(o.reason) : "");
    d.students.filter(function (x) { return x.g === o.g && !x.left; }).forEach(function (x) {
      if (x.tg) send_(x.tg, text);
      if (x.ptg) send_(x.ptg, text);
    });
  });
  d.seq.outboxSent = d.outbox.length;
}

// Yangi uyga vazifa — guruh o'quvchilariga
function notifyTasks_(d, prev) {
  var old = {}; (prev || []).forEach(function (t) { old[t.id] = 1; });
  d.tasks.filter(function (t) { return !old[t.id]; }).forEach(function (t) {
    var g = groupOf_(d, t.g);
    var due = t.due ? Number(t.due.slice(8, 10)) + "-" + MON[Number(t.due.slice(5, 7)) - 1] : "muddatsiz";
    var text = "📝 <b>Yangi uyga vazifa</b>\n" + esc_(g.name) + "\n\n" + esc_(t.title) + "\n⏳ Muddat: " + due + "\n\nIlovada topshiring 👇";
    d.students.filter(function (x) { return x.g === t.g && !x.left && x.tg; }).forEach(function (x) { send_(x.tg, text, appBtn_("📤 Vazifani topshirish")); });
  });
}

function sendReceipt_(sess, b) {
  if (sess.role === "student") return { ok: false, error: "ruxsat yo'q" };
  var d = readAll_();
  var x = findStudent_(d, b.sid) || d.students.filter(function (s) { return String(s.id) === String(b.sid); })[0];
  if (!x) return { ok: false, message: "O'quvchi topilmadi" };
  var r = b.receipt || {};
  var text = "🧾 <b>To'lov cheki №" + esc_(String(r.no || "").padStart(6, "0")) + "</b>\n" +
    "👤 " + esc_(r.student || x.name) + " · " + esc_(r.group || "") + "\n" +
    "📅 " + esc_(r.month || "") + "\n" +
    "💰 <b>" + esc_(r.amount || "") + "</b> (" + esc_(r.method || "") + ")\n" +
    "Qoldiq: " + esc_(r.left || "0 so'm") + "\n" +
    "Qabul qildi: " + esc_(r.admin || "") + "\n\nTo'lovingiz uchun rahmat!";
  var base = prop_("APP_URL").replace(/[^\/]*$/, "");
  var extra = base && b.query ? { reply_markup: { inline_keyboard: [[{ text: "🧾 Elektron chekni ochish", url: base + "chek.html" + b.query }]] } } : {};
  var sent = 0;
  [x.ptg, x.tg].forEach(function (id) { if (id) { var res = send_(id, text, extra); if (res && res.ok) sent++; } });
  return { ok: true, sent: sent, message: sent ? "Chek Telegramda yuborildi" : "Ota-ona yoki o'quvchi hali botga ulanmagan" };
}

// ---------- Bot xabarlari ----------
// Direktor va ustozlarning Telegram ID'lari
function staffIds_(d) {
  var a = [];
  if (d.teacher && d.teacher.tgId) a.push(String(d.teacher.tgId));
  (d.teachers || []).forEach(function (t) { if (t.tgId) a.push(String(t.tgId)); });
  return a;
}
// Xodim ID'si o'quvchiga xato bog'lanib qolgan bo'lsa — uzib tashlaymiz
function unlinkStaff_(d) {
  var ids = staffIds_(d), n = 0;
  d.students.forEach(function (x) { if (x.tg && ids.indexOf(String(x.tg)) >= 0) { delete x.tg; n++; } });
  if (n) { writeKeys_(d, ["students"]); refreshViews_(d); log_("tg tozalash", n + " ta o'quvchidan xodim ID uzildi"); }
  return n;
}
// Apps Script'da qo'lda ham ishga tushirsa bo'ladi
function idTozalash() { Logger.log(unlinkStaff_(readAll_()) + " ta o'quvchidan direktor/ustoz ID'si uzildi"); }

function handleUpdate_(u) {
  var cache = CacheService.getScriptCache();
  var dk = "upd_" + u.update_id;
  if (cache.get(dk)) return;            // Telegram qayta yuborgan bo'lsa — takrorlamaymiz
  cache.put(dk, "1", 21600);

  if (u.callback_query) return onCallback_(u.callback_query);
  var m = u.message;
  if (!m || !m.chat || m.chat.type !== "private") return;
  var chat = m.chat.id, from = String(m.from.id);
  var text = (m.text || "").trim();

  if (m.contact) return onContact_(m, chat, from);
  if (m.video_note || m.video || m.photo || m.voice || m.audio) return onMedia_(m, chat, from);
  if (/^\/vazifa/.test(text)) return hvMenu_(chat, from);

  if (/^\/start/.test(text)) return onStart_(chat, from, m.from);
  if (/^\/parol/.test(text)) {
    var d = readAll_();
    if (staffIds_(d).indexOf(from) >= 0) return send_(chat, "Siz direktor/ustoz sifatida ulangansiz. Ilovaga o'z login va parolingiz bilan kiring.", appBtn_());
    var st = d.students.filter(function (x) { return String(x.tg) === from && !x.left; })[0];
    if (st) return send_(chat, "🔐 Ilovaga kirish parolingiz: <code>" + esc_(st.pw) + "</code>", appBtn_());
    return askContact_(chat, "Parolni yuborish uchun avval telefon raqamingizni tasdiqlang.");
  }
  if (/^\/id/.test(text)) return send_(chat, "Sizning Telegram ID: <code>" + from + "</code>");
  if (/^\/ilova|^\/app/.test(text)) return send_(chat, "Ilovani ochish uchun tugmani bosing:", appBtn_());
  return send_(chat, "Buyruqlar:\n/start — boshlash\n/vazifa — kundalik vazifalar\n/parol — ilova parolini olish\n/ilova — ilovani ochish\n/id — Telegram ID", appBtn_());
}

function onStart_(chat, from, user) {
  var d = readAll_();
  if (staffIds_(d).indexOf(from) >= 0) {
    unlinkStaff_(d);
    var tch = (d.teachers || []).filter(function (t) { return String(t.tgId) === from; })[0];
    if (String(d.teacher.tgId) === from) return send_(chat, "Direktor, xush kelibsiz! Ilovani ochish:", appBtn_("🚀 Panelni ochish"));
    return send_(chat, "Ustoz" + (tch ? " " + esc_(tch.name) : "") + ", xush kelibsiz! Ilovani ochish:", appBtn_("🚀 Ustoz panelini ochish"));
  }
  var st = d.students.filter(function (x) { return String(x.tg) === from && !x.left; })[0];
  if (st) {
    if (st.botMsg === "pending") {
      var r = send_(chat, welcomeText_(d, st), stBtns_(d, st));
      if (r && r.ok) { st.botMsg = "sent"; writeKeys_(d, ["students"]); refreshViews_(d); }
      return;
    }
    return send_(chat, "Xush kelibsiz, <b>" + esc_(st.name) + "</b>! Ilovani ochish uchun tugmani bosing.\nParolni unutgan bo'lsangiz: /parol", stBtns_(d, st));
  }
  var kids = d.students.filter(function (x) { return String(x.ptg) === from && !x.left; });
  var fresh = kids.filter(function (k) { return !k.parentWelcomed; });
  if (fresh.length) {
    fresh.forEach(function (k) { k.parentWelcomed = true; delete k.pwFail; });
    writeKeys_(d, ["students"]); refreshViews_(d);
    return send_(chat, parentText_(d, fresh[0]));
  }
  if (kids.length) return send_(chat, "Assalomu alaykum! Siz " + kids.map(function (k) { return "<b>" + esc_(k.name) + "</b>"; }).join(", ") + " ning ota-onasi sifatida ulangansiz. Davomat, to'lov va dars xabarlari shu yerga keladi.");
  if (d.teacher.tgId && String(d.teacher.tgId) === from) return send_(chat, "Ustoz, xush kelibsiz! Ilovani ochish:", appBtn_("🚀 Ustoz panelini ochish"));
  return askContact_(chat, "Assalomu alaykum! 👋 " + esc_(CFG.CENTER) + " botiga xush kelibsiz.\n\nSizni tanishimiz uchun pastdagi tugma orqali <b>telefon raqamingizni</b> yuboring.");
}

function askContact_(chat, text) {
  return send_(chat, text, { reply_markup: { keyboard: [[{ text: "📱 Telefon raqamni yuborish", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
}

function onContact_(m, chat, from) {
  var c = m.contact;
  if (String(c.user_id) !== from) return send_(chat, "Iltimos, o'zingizning raqamingizni tugma orqali yuboring.");
  if (staffIds_(readAll_()).indexOf(from) >= 0) return send_(chat, "Siz direktor/ustoz sifatida ulangansiz.", appBtn_());
  var ph = digits_(c.phone_number);
  var d = readAll_();
  var rm = { reply_markup: { remove_keyboard: true } };
  var st = d.students.filter(function (x) { return !x.left && digits_(x.phone) === ph; })[0];
  if (st) {
    st.tg = from;
    send_(chat, "✅ Raqamingiz tasdiqlandi.", rm);
    var r = send_(chat, welcomeText_(d, st), stBtns_(d, st));
    if (r && r.ok) st.botMsg = "sent";
    writeKeys_(d, ["students"]); refreshViews_(d);
    return;
  }
  var kids = d.students.filter(function (x) { return !x.left && digits_(x.pphone) === ph; });
  if (kids.length) {
    kids.forEach(function (k) { k.ptg = from; k.parentWelcomed = true; });
    writeKeys_(d, ["students"]); refreshViews_(d);
    send_(chat, "✅ Raqamingiz tasdiqlandi.", rm);
    return send_(chat, parentText_(d, kids[0]));
  }
  return send_(chat, "Bu raqam ro'yxatda topilmadi. 🙁\nUstozingizga murojaat qiling va quyidagi Telegram ID ni ayting: <code>" + from + "</code>", rm);
}

// ===================== KUNLIK VAZIFA (har kuni 08:00) =====================
function dailyJob() {
  var d = readAll_();
  var now = new Date();
  var today = Utilities.formatDate(now, CFG.TZ, "yyyy-MM-dd");
  var day = Number(Utilities.formatDate(now, CFG.TZ, "d"));
  var mIdx = Number(Utilities.formatDate(now, CFG.TZ, "M")) - 1;
  var monthStart = today.slice(0, 8) + "01";
  var cfg = d.botCfg;

  // 1) Bugungi dars eslatmasi — o'quvchilarga
  if (cfg.daily) {
    d.groups.filter(function (g) { return !g.archived; }).forEach(function (g) {
      var l = d.lessons.filter(function (x) { return x.g === g.id && x.date === today && x.status !== "cancel" && x.status !== "moved"; })[0];
      var wd = ["Ya", "Du", "Se", "Ch", "Pa", "Ju", "Sh"][Number(Utilities.formatDate(now, CFG.TZ, "u")) % 7];
      if (!l && (g.days || []).indexOf(wd) < 0) return;
      var t = (l && l.time) || g.time, e = (l && l.end) || g.end, room = (l && l.room) || g.room;
      d.students.filter(function (x) { return x.g === g.id && !x.left && x.tg; }).forEach(function (x) {
        send_(x.tg, "⏰ Bugun dars bor!\n<b>" + esc_(g.name) + "</b> · " + esc_(t) + "–" + esc_(e) + (room ? " · " + esc_(room) : "") + "\nKechikmang 🙂");
      });
    });
  }

  // 2) To'lov eslatmalari — ota-onaga (o'quvchiga, agar ota-ona ulanmagan bo'lsa)
  var remind = cfg.payRemind && (day === CFG.PAY_DEADLINE_DAY - 7 || day === CFG.PAY_DEADLINE_DAY - 2);
  var overdue = cfg.overdue && day > CFG.PAY_DEADLINE_DAY && (day - CFG.PAY_DEADLINE_DAY) % 3 === 1;
  if (remind || overdue) {
    d.students.filter(function (x) { return !x.left; }).forEach(function (x) {
      var g = groupOf_(d, x.g), db = debt_(d, x), left = db.total;
      if (left <= 0) return;
      var forM = db.label || MON[mIdx];
      var to = x.ptg || x.tg;
      if (!to) return;
      var txt = overdue
        ? "⚠️ <b>To'lov muddati o'tdi</b>\n" + esc_(x.name) + " · " + esc_(g.name) + "\n" + forM + " oyi uchun qarzdorlik: <b>" + money_(left) + " so'm</b>.\nIltimos, markazga kelib to'lovni amalga oshiring."
        : "💳 <b>To'lov eslatmasi</b>\n" + esc_(x.name) + " · " + esc_(g.name) + "\n" + forM + " oyi uchun: <b>" + money_(left) + " so'm</b>\nMuddat: " + CFG.PAY_DEADLINE_DAY + "-" + MON[mIdx] + " (" + (CFG.PAY_DEADLINE_DAY - day) + " kun qoldi).";
      send_(to, txt);
    });
    try { paySms_(d, day, mIdx, monthStart, remind, overdue); } catch (e) { log_("sms to'lov", String(e)); }
  }

  // 3) Oylik natija — har oyning 1-kuni ota-onaga
  if (cfg.monthly && day === 1) {
    var pm = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    var pStart = Utilities.formatDate(pm, CFG.TZ, "yyyy-MM-dd");
    var pName = MON[pm.getMonth()];
    d.students.filter(function (x) { return !x.left && (x.ptg || x.tg); }).forEach(function (x) {
      var ls = d.lessons.filter(function (l) { return l.g === x.g && l.date >= pStart && l.date < monthStart && l.status === "done"; });
      var came = 0, gr = [];
      ls.forEach(function (l) { var a = (d.att[l.id] || {})[x.id]; if (a === "keldi" || a === "kech") came++; var g2 = (d.grades[l.id] || {})[x.id]; if (g2) gr.push(g2); });
      if (!ls.length) return;
      var avg = gr.length ? (gr.reduce(function (a, b) { return a + b; }, 0) / gr.length).toFixed(1) : "—";
      send_(x.ptg || x.tg, "📊 <b>" + pName[0].toUpperCase() + pName.slice(1) + " oyi natijalari</b>\n" + esc_(x.name) + "\nDavomat: " + came + "/" + ls.length + " dars (" + Math.round(came / ls.length * 100) + "%)\nO'rtacha baho: " + avg + "\nCoinlar: " + (x.coins || 0));
    });
  }
}

// ===================== BIR MARTALIK SOZLASH =====================
/** 1) Script properties ga BOT_TOKEN va APP_URL yozing. 2) Web app sifatida deploy qiling. 3) Shu funksiyani ishga tushiring. */
function setup() {
  var token = prop_("BOT_TOKEN");
  if (!token) throw new Error("Avval Project Settings → Script properties ga BOT_TOKEN qo'shing");
  var url = prop_("WEBAPP_URL") || ScriptApp.getService().getUrl();
  if (!url) throw new Error("Avval Deploy → New deployment → Web app qiling, keyin WEBAPP_URL ni Script properties ga yozing");
  var r1 = tg_("setWebhook", { url: url, drop_pending_updates: true, allowed_updates: ["message", "callback_query"] });
  var app = prop_("APP_URL");
  if (app) tg_("setChatMenuButton", { menu_button: { type: "web_app", text: "Ilova", web_app: { url: app } } });
  tg_("setMyCommands", { commands: [{ command: "start", description: "Boshlash" }, { command: "parol", description: "Ilova parolini olish" }, { command: "ilova", description: "Ilovani ochish" }, { command: "vazifa", description: "Kundalik vazifalar" }, { command: "id", description: "Telegram ID" }] });
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "dailyJob") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("dailyJob").timeBased().atHour(8).everyDays(1).inTimezone(CFG.TZ).create();
  ["habitMorningCheck", "habitEveningCheck"].forEach(function (fn) { ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === fn) ScriptApp.deleteTrigger(t); }); });
  ScriptApp.newTrigger("habitMorningCheck").timeBased().atHour(6).everyDays(1).inTimezone(CFG.TZ).create();
  ScriptApp.newTrigger("habitEveningCheck").timeBased().atHour(22).everyDays(1).inTimezone(CFG.TZ).create();
  var d = readAll_(); writeKeys_(d, KEYS); refreshViews_(d);
  Logger.log("Webhook: " + JSON.stringify(r1));
  Logger.log("Tayyor! Botga /start yozib sinab ko'ring.");
}

/** Ustoz parolini 0000 ga qaytarish (unutib qo'ysangiz) */
function resetTeacherPin() {
  var d = readAll_(); d.pins = { teacher: CFG.DEFAULT_TEACHER_PIN }; writeKeys_(d, ["pins"]);
  Logger.log("Ustoz paroli: " + CFG.DEFAULT_TEACHER_PIN);
}

/** Webhook holatini tekshirish (muammo bo'lsa ishga tushiring va Logs ni ko'ring) */
function checkBot() {
  Logger.log(JSON.stringify(tg_("getWebhookInfo", {})));
  Logger.log(JSON.stringify(tg_("getMe", {})));
}

// ===================== AVTO SMS (Ustozim SMS ilovasi orqali) =====================
// Ustoz telefoniga "Ustozim SMS" (Android) ilovasini o'rnatadi, ilovadagi 6 xonali kod bilan ulaydi.
// Server SMS'larni navbatga qo'yadi ("SMS" varag'i), telefon har daqiqada olib, o'z SIM kartasidan yuboradi.
var SMS_FROM_H = 4, SMS_TO_H = 22;   // SMS yuborish vaqti: 04:00–22:00
var SMS_HDR = ["id", "at", "route", "phone", "text", "kind", "ref", "status", "err", "sentAt", "notBefore"];
function smsSheet_() { return sheet_("SMS", SMS_HDR); }
function smsPhone_(p) { var s = String(p || "").replace(/\D/g, ""); if (s.length === 9) s = "998" + s; return s.length === 12 && s.indexOf("998") === 0 ? "+" + s : ""; }
function smsFooter_() { return " Tel: " + CFG.SMS_PHONE; }
function smsAscii_(s) { return String(s || "").replace(/[ʻʼ‘’`´]/g, "'").replace(/[“”«»]/g, '"').replace(/[–—·•]/g, "-").replace(/[^\x20-\x7E\n]/g, "").replace(/\.\./g, ".").replace(/ {2,}/g, " "); }
function shortName_(n) { var p = String(n || "").trim().split(/\s+/); return p.length > 1 ? p[0] + " " + p[1].charAt(0) + "." : p[0] || ""; }
function smsDevs_() { try { return JSON.parse(prop_("smsdevs") || "{}"); } catch (e) { return {}; } }
function setSmsDevs_(m) { setProp_("smsdevs", JSON.stringify(m)); }
function devFor_(key) { var m = smsDevs_(); return Object.keys(m).some(function (t) { return m[t].k === key; }); }
// Kimning telefonidan ketadi: guruh ustozining ulangan telefoni, bo'lmasa direktor telefoni
function routeFor_(d, gid) { var g = groupOf_(d, gid); return g.teacherId && devFor_("t" + g.teacherId) ? "t" + g.teacherId : "d"; }

// items: [{route, phone, text, kind, ref, delayMin}] — ref bo'yicha takrorlanmaydi
function smsQueue_(items) {
  items = (items || []).filter(function (it) { return it.phone && (it.text || it.kind === "att"); });
  if (!items.length) return 0;
  var sh = smsSheet_(), n = sh.getLastRow(), seen = {};
  if (n > 1) sh.getRange(2, 7, n - 1, 1).getValues().forEach(function (r) { if (r[0]) seen[r[0]] = 1; });
  var now = Date.now(), rows = [];
  items.forEach(function (it) {
    if (it.ref && seen[it.ref]) return;
    if (it.ref) seen[it.ref] = 1;
    var txt = it.text ? smsAscii_(it.text) : "";
    rows.push([Utilities.getUuid().slice(0, 8), new Date(now), it.route || "d", it.phone, txt, it.kind || "", it.ref || "", "new", "", "", it.delayMin ? new Date(now + it.delayMin * 60000) : ""]);
  });
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, SMS_HDR.length).setValues(rows);
  return rows.length;
}

// Dars hisoboti matni — yuborish paytida tuziladi (ustoz keyin tuzatsa ham to'g'ri ketadi)
function attText_(d, lid, sid) {
  var l = d.lessons.filter(function (x) { return x.id === lid; })[0];
  var x = d.students.filter(function (s) { return String(s.id) === String(sid); })[0];
  if (!l || !x) return "";
  var g = groupOf_(d, l.g);
  var tch = g.teacherId ? (findTeacher_(d, g.teacherId) || {}) : d.teacher;
  var a = (d.att[lid] || {})[x.id];
  var W = { keldi: "Keldi", kech: "Kech qoldi", sababli: "Kelmadi (sababli)", sababsiz: "Kelmadi (sababsiz)" };
  if (!W[a]) return "";
  var gr = (d.grades[lid] || {})[x.id];
  var task = d.tasks.filter(function (t) { return t.g === l.g && String(t.created || "").slice(0, 10) === l.date; })[0];
  var head = shortName_(x.name) + " (" + g.name + ", " + (l.date || "").slice(8, 10) + "." + (l.date || "").slice(5, 7) + "): " + W[a] + (gr ? ", baho " + gr : "") + ".";
  var tail = " Ustoz: " + shortName_(tch.name || "") + "." + smsFooter_();
  var hw = task ? " Vazifa: " + task.title : "";
  var room = 160 - smsAscii_(head + tail).length;
  if (hw && smsAscii_(hw).length > room) hw = room > 14 ? smsAscii_(hw).slice(0, room - 3) + ".." : "";
  return smsAscii_(head + hw + tail);
}

// Davomat saqlanganda: har bir o'quvchi uchun ota-onaga hisobot + ketma-ket 2 ta sababsiz qoldirganlarga so'rov
function smsAfterAtt_(d, patchAtt) {
  var cfg = d.botCfg || {};
  var items = [];
  // Faqat bugungi va kechagi darslar (eski davomatlar qayta saqlansa SMS ketmaydi)
  var minDay = Utilities.formatDate(new Date(Date.now() - 864e5), CFG.TZ, "yyyy-MM-dd");
  var byId = {}; d.lessons.forEach(function (l) { if (l.date >= minDay) byId[l.id] = l; });
  Object.keys(patchAtt || {}).forEach(function (lid) {
    var l = byId[lid];
    if (!l) return;
    var route = routeFor_(d, l.g), marks = d.att[lid] || {};
    var g = groupOf_(d, l.g);
    var tch = g.teacherId ? (findTeacher_(d, g.teacherId) || {}) : d.teacher;
    Object.keys(marks).forEach(function (sid) {
      var x = d.students.filter(function (s) { return String(s.id) === String(sid) && !s.left; })[0];
      if (!x) return;
      var to = smsPhone_(x.pphone) || smsPhone_(x.phone);
      if (cfg.smsAtt !== false && to) items.push({ route: route, phone: to, kind: "att", ref: "att:" + lid + ":" + sid, delayMin: 15 });
      if (cfg.smsAbs !== false && marks[sid] === "sababsiz") {
        var past = d.lessons.filter(function (z) { return z.g === l.g && z.date <= l.date && d.att[z.id] && d.att[z.id][sid]; })
          .sort(function (a, b) { return (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")); }).slice(0, 2);
        if (past.length === 2 && past.every(function (z) { return d.att[z.id][sid] === "sababsiz"; })) {
          var txt = "Assalomu alaykum! " + shortName_(x.name) + " ketma-ket 2 ta darsga (" + g.name + ") sababsiz kelmadi. Sababini bilsak bo'ladimi? Ustoz " + shortName_(tch.name || "") + "." + smsFooter_();
          var p1 = smsPhone_(x.pphone), p2 = smsPhone_(x.phone);
          if (p1) items.push({ route: route, phone: p1, text: txt, kind: "abs", ref: "abs:" + lid + ":" + sid + ":p" });
          if (p2 && p2 !== p1) items.push({ route: route, phone: p2, text: txt, kind: "abs", ref: "abs:" + lid + ":" + sid + ":s" });
        }
      }
    });
  });
  try { smsQueue_(items); } catch (e) { log_("sms navbat", String(e)); }
}

// ---- To'lov oylari: p.month ("2026-11") — to'lov qaysi oy uchun. Yo'q bo'lsa sanasidagi oy.
function mkNow_() { return Utilities.formatDate(new Date(), CFG.TZ, "yyyy-MM"); }
function mkAdd_(mk, n) { var y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7)) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + "-" + ("0" + (m + 1)).slice(-2); }
function payMon_(p) { return /^\d{4}-\d{2}$/.test(String(p.month || "")) ? p.month : String(p.date || "").slice(0, 7); }
// O'quvchining barcha oylar bo'yicha qarzi: { total, months: [{ mk, left }], label: "noyabr, dekabr" }
function debt_(d, x) {
  var g = groupOf_(d, x.g), b = x.benefit || {}, out = { total: 0, months: [], label: "" };
  if (b.type === "kam") return out;
  var fee = num_(x.fee || g.fee);
  var due = b.type === "chegirma" ? Math.round(fee * (100 - b.pct) / 100 / 1000) * 1000 : fee;
  if (due <= 0) return out;
  var cur = mkNow_(), pays = x.payments || [];
  var first = pays.map(payMon_).sort()[0];
  var since = /^\d{4}-\d{2}$/.test(String(x.since || "")) ? x.since : (first || cur);
  if (since > cur) since = cur;
  if (since < mkAdd_(cur, -12)) since = mkAdd_(cur, -12);
  var skip = x.skip || [];
  for (var m = since; m <= cur; m = mkAdd_(m, 1)) {
    if (skip.indexOf(m) >= 0) continue;
    var paid = pays.filter(function (p) { return payMon_(p) === m; }).reduce(function (a, p) { return a + (Number(p.amount) || 0); }, 0);
    var left = Math.max(0, due - paid);
    if (left > 0) { out.months.push({ mk: m, left: left }); out.total += left; }
  }
  out.label = out.months.map(function (z) { return MON[Number(z.mk.slice(5, 7)) - 1]; }).join(", ");
  return out;
}
function payLeft_(d, x) { return debt_(d, x).total; }

// Ustozning ommaviy SMS'i
function smsMass_(sess, b) {
  if (sess.role === "student") return { ok: false, message: "Ruxsat yo'q" };
  var text = String(b.text || "").trim();
  if (text.length < 3) return { ok: false, message: "Xabar matnini yozing" };
  var d = readAll_();
  var gids = sess.role === "teacher" ? myGroupIds_(d, sess.tid) : d.groups.map(function (g) { return g.id; });
  if (b.g && b.g !== "all") gids = gids.filter(function (id) { return id === b.g; });
  var to = b.to || "parent", stamp = Date.now(), items = [], used = {};
  var route = sess.role === "teacher" && devFor_("t" + sess.tid) ? "t" + sess.tid : "d";
  d.students.filter(function (x) { return !x.left && gids.indexOf(x.g) >= 0; }).forEach(function (x) {
    var list = [];
    if (to === "parent" || to === "both") list.push(smsPhone_(x.pphone));
    if (to === "student" || to === "both") list.push(smsPhone_(x.phone));
    if (to === "parent" && !list[0]) list.push(smsPhone_(x.phone));
    list.forEach(function (p) { if (p && !used[p]) { used[p] = 1; items.push({ route: route, phone: p, text: text + smsFooter_(), kind: "mass", ref: "mass:" + stamp + ":" + p }); } });
  });
  var n = smsQueue_(items);
  return { ok: true, count: n, message: n ? n + " ta SMS navbatga qo'yildi" : "Telefon raqamlari topilmadi" };
}

// Ustoz ilovasi: telefonni ulash kodi va holat
function smsCode_(sess) {
  if (sess.role === "student") return { ok: false };
  var code = String(Math.floor(100000 + Math.random() * 900000));
  CacheService.getScriptCache().put("smspair:" + code, sess.role === "teacher" ? "t" + sess.tid : "d", 900);
  return { ok: true, code: code, apk: CFG.SMS_APK };
}
function smsStatus_(sess) {
  if (sess.role === "student") return { ok: false };
  var key = sess.role === "teacher" ? "t" + sess.tid : "d";
  var m = smsDevs_(), devs = [];
  Object.keys(m).forEach(function (t) { if (m[t].k === key) devs.push({ id: t.slice(0, 6), model: m[t].model, seen: m[t].seen || 0, at: m[t].at || 0 }); });
  var sh = smsSheet_(), n = sh.getLastRow(), rows = n > 1 ? sh.getRange(Math.max(2, n - 499), 1, Math.min(500, n - 1), SMS_HDR.length).getValues() : [];
  var today = Utilities.formatDate(new Date(), CFG.TZ, "yyyy-MM-dd"), q = 0, ok = 0, bad = 0, recent = [];
  rows.forEach(function (r) {
    if (r[2] !== key) return;
    if (r[7] === "new" || r[7] === "sending") q++;
    var day = r[9] ? Utilities.formatDate(new Date(r[9]), CFG.TZ, "yyyy-MM-dd") : "";
    if (day === today && r[7] === "sent") ok++;
    if (day === today && r[7] === "fail") bad++;
  });
  rows.filter(function (r) { return r[2] === key; }).slice(-15).reverse().forEach(function (r) {
    recent.push({ phone: String(r[3]).replace(/^(\+\d{5})\d{4}/, "$1****"), kind: r[5], status: r[7], err: r[8], at: r[1] ? new Date(r[1]).getTime() : 0 });
  });
  return { ok: true, devices: devs, queued: q, sentToday: ok, failToday: bad, recent: recent, apk: CFG.SMS_APK, now: Date.now() };
}

// Telefon (Ustozim SMS) so'rovlari — sessiyasiz, faqat qurilma tokeni bilan
function devApi_(b) {
  var a = b.action, m = smsDevs_();
  if (a === "d_pair") {
    var code = String(b.code || "").replace(/\D/g, "");
    if (limBlocked_("pair", null)) return { ok: false, error: "code", msg: "Juda ko'p xato urinish. 1 soatdan keyin qayta urinib ko'ring." };
    var cache = CacheService.getScriptCache(), key = code.length === 6 ? cache.get("smspair:" + code) : null;
    if (!key) limFail_("pair", null);
    if (!key) return { ok: false, error: "code", msg: "Kod noto'g'ri yoki muddati o'tgan. Ilovadan yangi kod oling." };
    cache.remove("smspair:" + code);
    var tok = Utilities.getUuid().replace(/-/g, "");
    m[tok] = { k: key, model: String(b.model || "Telefon").slice(0, 40), at: Date.now(), seen: Date.now() };
    setSmsDevs_(m);
    return { ok: true, token: tok, name: devName_(key) };
  }
  var dev = m[b.token];
  if (!dev) return { ok: false, error: "unpaired" };
  if (a === "d_unpair") { delete m[b.token]; setSmsDevs_(m); return { ok: true }; }
  if (Date.now() - (dev.seen || 0) > 120000) { dev.seen = Date.now(); setSmsDevs_(m); }
  if (a === "d_pull") return smsPull_(dev.k, Math.min(Number(b.max) || 10, 20));
  if (a === "d_report") return smsReport_(b.results || []);
  return { ok: false, error: "unknown" };
}
function devName_(key) {
  if (key === "d") return CFG.CENTER + " (direktor)";
  var d = readAll_(), t = findTeacher_(d, key.slice(1));
  return t ? t.name : "Ustoz";
}
function smsPull_(key, max) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = smsSheet_(), n = sh.getLastRow(), out = [];
    if (n < 2) return { ok: true, sms: [], name: devName_(key) };
    var from = Math.max(2, n - 999), rng = sh.getRange(from, 1, n - from + 1, SMS_HDR.length), rows = rng.getValues();
    var now = Date.now(), d = null, dirty = false;
    // SMS faqat 04:00–22:00 oralig'ida ketadi. Kechki vazifa ogohlantirishi (22:00 da tuziladi) 23:00 gacha ketib ulguradi
    var hm = Utilities.formatDate(new Date(now), CFG.TZ, "HH:mm"), hh = Number(hm.slice(0, 2));
    var dayOk = hh >= SMS_FROM_H && hh < SMS_TO_H, habitOk = hh >= SMS_FROM_H && hh < SMS_TO_H + 1;
    if (!habitOk) return { ok: true, sms: [], name: devName_(key), wait: "SMS soat " + SMS_FROM_H + ":00 dan keyin ketadi" };
    for (var i = 0; i < rows.length && out.length < max; i++) {
      var r = rows[i];
      if (r[2] !== key) continue;
      if (!dayOk && r[5] !== "habit") continue;
      var stuck = r[7] === "sending" && r[9] && now - new Date(r[9]).getTime() > 10 * 60000;
      if (r[7] !== "new" && !stuck) continue;
      if (r[10] && new Date(r[10]).getTime() > now) continue;
      if (now - new Date(r[1]).getTime() > 3 * 864e5) { r[7] = "fail"; r[8] = "Eskirgan"; dirty = true; continue; }
      var text = r[4];
      if (r[5] === "att" && !text) {
        d = d || readAll_();
        var p = String(r[6]).split(":");
        text = attText_(d, p[1], p[2]);
        if (!text) { r[7] = "fail"; r[8] = "Davomat o'chirilgan"; dirty = true; continue; }
        r[4] = text;
      }
      r[7] = "sending"; r[9] = new Date(now); dirty = true;
      out.push({ id: String(r[0]), phone: String(r[3]), text: String(text) });
    }
    if (dirty) rng.setValues(rows);
    return { ok: true, sms: out, name: devName_(key) };
  } finally { lock.releaseLock(); }
}
function smsReport_(results) {
  if (!results.length) return { ok: true };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var by = {}; results.forEach(function (x) { by[String(x.id)] = x; });
    var sh = smsSheet_(), n = sh.getLastRow(), from = Math.max(2, n - 999), rng = sh.getRange(from, 1, n - from + 1, SMS_HDR.length), rows = rng.getValues();
    rows.forEach(function (r) { var x = by[String(r[0])]; if (!x) return; r[7] = x.ok ? "sent" : "fail"; r[8] = x.ok ? "" : String(x.err || "").slice(0, 80); r[9] = new Date(); });
    rng.setValues(rows);
    return { ok: true };
  } finally { lock.releaseLock(); }
}

// Oylik hisobot sahifasi uchun ma'lumot (havola orqali, parolsiz — faqat shu bola uchun)
function repSheet_() { return sheet_("Hisobotlar", ["key", "sid", "month", "json", "at"]); }
function monthReport_(d, x, mStart, mEnd, mName) {
  var g = groupOf_(d, x.g);
  var ls = d.lessons.filter(function (l) { return l.g === x.g && l.date >= mStart && l.date < mEnd && l.status !== "cancel" && l.status !== "moved" && d.att[l.id]; });
  var came = 0, abs = 0, gr = [], act = 0;
  ls.forEach(function (l) { var a = (d.att[l.id] || {})[x.id]; if (a === "keldi" || a === "kech") came++; else if (a) abs++; var v = (d.grades[l.id] || {})[x.id]; if (v) gr.push(Number(v)); if ((d.actv[l.id] || {})[x.id]) act++; });
  var tasks = d.tasks.filter(function (t) { return t.g === x.g && String(t.created || "") >= mStart && String(t.created || "") < mEnd; });
  var done = d.hw.filter(function (h) { return String(h.sid) === String(x.id) && h.status === "accepted" && tasks.some(function (t) { return t.id === h.task || t.title === h.task; }); }).length;
  var attPct = ls.length ? Math.round(came * 100 / ls.length) : 0;
  var avg = gr.length ? Math.round(gr.reduce(function (a, b) { return a + b; }, 0) / gr.length * 10) / 10 : 0;
  var peers = d.students.filter(function (s) { return s.g === x.g && !s.left; }).sort(function (a, b) { return (b.coins || 0) - (a.coins || 0); });
  var rank = peers.map(function (s) { return String(s.id); }).indexOf(String(x.id)) + 1;
  var score = attPct * 0.5 + (avg ? avg * 20 : 60) * 0.3 + (tasks.length ? done * 100 / tasks.length : 70) * 0.2;
  var stay = Math.max(5, Math.min(98, Math.round(score)));
  var tch = g.teacherId ? (findTeacher_(d, g.teacherId) || {}) : d.teacher;
  return { name: x.name, group: g.name, teacher: tch.name || "", month: mName, lessons: ls.length, came: came, abs: abs, attPct: attPct, avg: avg, grades: gr.length,
    active: act, tasks: tasks.length, done: done, coins: x.coins || 0, rank: rank, peers: peers.length, stay: stay,
    risk: stay < 50 ? "yuqori" : stay < 75 ? "o'rtacha" : "past", center: CFG.CENTER, phone: CFG.SMS_PHONE };
}
function pubReport_(b) {
  var k = String(b.k || "").replace(/[^a-zA-Z0-9]/g, "");
  if (k.length < 8) return { ok: false };
  var sh = repSheet_(), n = sh.getLastRow();
  if (n < 2) return { ok: false };
  var hit = sh.getRange(2, 1, n - 1, 4).getValues().filter(function (r) { return r[0] === k; })[0];
  return hit ? { ok: true, report: JSON.parse(hit[3]) } : { ok: false };
}

// Oy oxiri: har bir o'quvchi ota-onasiga oylik natija + prognoz havolasi, oy o'quvchisiga tabrik
function monthEndSms_(d, now) {
  var cfg = d.botCfg || {};
  if (cfg.smsMonthly === false) return;
  var mStart = Utilities.formatDate(now, CFG.TZ, "yyyy-MM") + "-01";
  var nx = new Date(now.getFullYear(), now.getMonth() + 1, 1), mEnd = Utilities.formatDate(nx, CFG.TZ, "yyyy-MM-dd");
  var mName = MON[now.getMonth()], base = (prop_("APP_URL") || CFG.APP_BASE).replace(/[^/]*\?.*$/, "").replace(/index\.html$/, "");
  if (base.slice(-1) !== "/") base += "/";
  var items = [], reps = [], tops = {};
  d.groups.filter(function (g) { return !g.archived; }).forEach(function (g) {
    var best = null;
    d.students.filter(function (x) { return x.g === g.id && !x.left; }).forEach(function (x) {
      var r = monthReport_(d, x, mStart, mEnd, mName);
      if (!r.lessons) return;
      var key = Utilities.getUuid().replace(/-/g, "").slice(0, 10);
      reps.push([key, x.id, mStart.slice(0, 7), JSON.stringify(r), new Date()]);
      var sc = r.attPct * 100 + (x.coins || 0);
      if (!best || sc > best.sc) best = { x: x, sc: sc, key: key, r: r };
      var to = smsPhone_(x.pphone) || smsPhone_(x.phone);
      if (to) items.push({ route: routeFor_(d, x.g), phone: to, kind: "month", ref: "month:" + mStart + ":" + x.id, keyRef: key,
        text: shortName_(x.name) + " " + mName + " natijasi: davomat " + r.attPct + "%, baho " + (r.avg || "-") + ", coin " + r.coins + ". Prognoz: " + base + "p.html?k=" + key + smsFooter_() });
    });
    if (best && best.r.attPct >= 70) tops[g.id] = best;
  });
  Object.keys(tops).forEach(function (gid) {
    var t = tops[gid], x = t.x, to = smsPhone_(x.pphone) || smsPhone_(x.phone);
    t.r.top = true;
    reps.forEach(function (row) { if (row[0] === t.key) row[3] = JSON.stringify(t.r); });
    if (to) items.push({ route: routeFor_(d, x.g), phone: to, kind: "top", ref: "top:" + mStart + ":" + x.id,
      text: "Tabriklaymiz! " + shortName_(x.name) + " " + groupOf_(d, gid).name + " guruhida " + mName + " oyining o'quvchisi bo'ldi! " + base + "p.html?k=" + t.key + smsFooter_() });
  });
  if (reps.length) { var sh = repSheet_(); sh.getRange(sh.getLastRow() + 1, 1, reps.length, 5).setValues(reps); }
  smsQueue_(items);
}


// To'lov qabul qilinganda ota-onaga SMS (yangi qo'shilgan to'lovlar uchun)
function paidSms_(d, prev) {
  var cfg = d.botCfg || {};
  if (cfg.smsPay === false) return;
  var old = {}; (prev || []).forEach(function (x) { old[x.id] = (x.payments || []).map(payKey_); });
  var items = [];
  d.students.forEach(function (x) {
    if (x.left) return;
    var had = (old[x.id] || []).slice();
    (x.payments || []).forEach(function (p) {
      var k = payKey_(p), i = had.indexOf(k);
      if (i >= 0) { had.splice(i, 1); return; }
      var amt = Number(p.amount) || 0; if (amt <= 0) return;
      var to = smsPhone_(x.pphone) || smsPhone_(x.phone); if (!to) return;
      var pm = payMon_(p), left = payLeft_(d, x), g = groupOf_(d, x.g);
      var txt = shortName_(x.name) + " (" + g.name + "): " + (MON[Number(pm.slice(5, 7)) - 1] || "") + " uchun " + money_(amt) + " so'm to'lov qabul qilindi. " + (left > 0 ? "Qolgan qarz: " + money_(left) + " so'm." : "Rahmat!") + smsFooter_();
      items.push({ route: routeFor_(d, x.g), phone: to, text: txt, kind: "paid", ref: "paid:" + x.id + ":" + k });
    });
  });
  smsQueue_(items);
}
function payKey_(p) { return String(p.date || "") + "|" + String(Number(p.amount) || 0) + "|" + String(p.method || "") + "|" + String(p.month || ""); }
// To'lov SMS'lari (dailyJob ichidan)
function paySms_(d, day, mIdx, monthStart, remind, overdue) {
  var cfg = d.botCfg || {};
  if (cfg.smsPay === false) return;
  var items = [];
  d.students.filter(function (x) { return !x.left; }).forEach(function (x) {
    var db = debt_(d, x), left = db.total;
    if (left <= 0) return;
    var forM = db.label || MON[mIdx];
    var to = smsPhone_(x.pphone) || smsPhone_(x.phone);
    if (!to) return;
    var g = groupOf_(d, x.g);
    var txt = overdue
      ? shortName_(x.name) + " (" + g.name + "): " + forM + " to'lovi muddati o'tdi. Qarz: " + money_(left) + " so'm. Iltimos, markazga kelib to'lang." + smsFooter_()
      : shortName_(x.name) + " (" + g.name + "): " + forM + " to'lovi " + money_(left) + " so'm. Muddat: " + CFG.PAY_DEADLINE_DAY + "-" + MON[mIdx] + "." + smsFooter_();
    items.push({ route: routeFor_(d, x.g), phone: to, text: txt, kind: overdue ? "debt" : "pay", ref: (overdue ? "debt:" : "pay:") + monthStart + ":" + day + ":" + x.id });
  });
  smsQueue_(items);
}

// Har kuni 20:00 — oy oxirgi kuni bo'lsa oylik SMS
function eveningJob() {
  var now = new Date(), tomorrow = new Date(now.getTime() + 864e5);
  if (Utilities.formatDate(tomorrow, CFG.TZ, "d") !== "1") return;
  monthEndSms_(readAll_(), now);
}

/** Avto SMS'ni yoqish: bir marta ishga tushiring (20:00 dagi oylik trigger) */
function setupSms() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === "eveningJob") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("eveningJob").timeBased().atHour(20).everyDays(1).inTimezone(CFG.TZ).create();
  smsSheet_(); repSheet_();
  Logger.log("Avto SMS tayyor. Ilovada Kabinet → Avto SMS bo'limidan telefonni ulang.");
}
