// USTOZIM APP — Windows uchun ilova (7, 10, 11).
// Ichida saytni ochadi, shuning uchun ilova har doim eng yangi versiyada bo'ladi.
const { app, BrowserWindow, shell, Menu, session, dialog } = require("electron");
const path = require("path");
const fs = require("fs");

const HOST = "xusniddin-del.github.io";
const HOME = `https://${HOST}/yuksak-app/index.html?source=desktop`;
const STATE = () => path.join(app.getPath("userData"), "oyna.json");

// Faqat bitta nusxa ishlasin — ikkinchi marta ochilsa, eski oyna oldinga chiqadi
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId("uz.ustozim.desktop");

let win;
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE(), "utf8")); } catch (e) { return {}; } };
const saveState = () => {
  if (!win || win.isDestroyed()) return;
  try { fs.writeFileSync(STATE(), JSON.stringify({ ...win.getNormalBounds(), max: win.isMaximized() })); } catch (e) {}
};
const ours = url => { try { const u = new URL(url); return u.hostname === HOST && u.pathname.startsWith("/yuksak-app"); } catch (e) { return false; } };

function create() {
  const st = readState();
  win = new BrowserWindow({
    width: st.width || 1180, height: st.height || 780, x: st.x, y: st.y,
    minWidth: 380, minHeight: 560,
    backgroundColor: "#131a23", title: "USTOZIM APP",
    icon: path.join(__dirname, "build", "icon.png"),
    autoHideMenuBar: true, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  if (st.max) win.maximize();
  win.once("ready-to-show", () => win.show());
  ["resize", "move", "close"].forEach(e => win.on(e, saveState));

  // Brauzer ichida ilova ekanini bilsin (APK yuklab olish taklifi chiqmasin)
  win.webContents.setUserAgent(win.webContents.getUserAgent() + " UstozimDesktop/1.0");

  // Tashqi havolalar (Telegram, Drive, YouTube...) — oddiy brauzerda ochiladi
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (ours(url)) return { action: "allow" };
    if (/^(https?|tg|mailto|tel):/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (ours(url) || url.startsWith("file:")) return;
    e.preventDefault();
    if (/^(https?|tg|mailto|tel):/.test(url)) shell.openExternal(url);
  });

  // Internet bo'lmasa — qayta urinish sahifasi
  win.webContents.on("did-fail-load", (e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return;
    win.loadFile(path.join(__dirname, "offline.html"), { query: { u: HOME } });
  });

  // O'ng tugma: nusxa olish / qo'yish
  win.webContents.on("context-menu", (e, p) => {
    const t = [];
    if (p.isEditable) t.push({ role: "cut", label: "Kesish" }, { role: "copy", label: "Nusxa olish" }, { role: "paste", label: "Qo'yish" }, { type: "separator" }, { role: "selectAll", label: "Hammasini belgilash" });
    else if (p.selectionText) t.push({ role: "copy", label: "Nusxa olish" });
    if (p.mediaType === "image" && p.srcURL) t.push({ label: "Rasmni saqlash", click: () => win.webContents.downloadURL(p.srcURL) });
    if (t.length) Menu.buildFromTemplate(t).popup({ window: win });
  });

  // Klaviatura: F5 / Ctrl+R — yangilash, Ctrl+ +/- — kattalashtirish
  win.webContents.on("before-input-event", (e, i) => {
    if (i.type !== "keyDown") return;
    const k = i.key.toLowerCase();
    if (k === "f5" || (i.control && k === "r")) { e.preventDefault(); win.webContents.reloadIgnoringCache(); }
    if (i.control && (k === "=" || k === "+")) { e.preventDefault(); win.webContents.setZoomLevel(win.webContents.getZoomLevel() + 0.5); }
    if (i.control && k === "-") { e.preventDefault(); win.webContents.setZoomLevel(win.webContents.getZoomLevel() - 0.5); }
    if (i.control && k === "0") { e.preventDefault(); win.webContents.setZoomLevel(0); }
  });

  win.loadURL(HOME);
}

app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // Kamera, mikrofon, bildirishnoma — faqat o'z saytimizga ruxsat
  const okPerm = ["media", "notifications", "clipboard-sanitized-write", "fullscreen"];
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, d) => cb(okPerm.includes(perm) && ours(d.requestingUrl || wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => okPerm.includes(perm) && (origin || "").includes(HOST));
  // Yuklab olinadigan fayllar (hisobot, chek) — "Saqlash" oynasi
  session.defaultSession.on("will-download", (e, item) => {
    item.setSavePath(path.join(app.getPath("downloads"), item.getFilename()));
    item.once("done", (ev, state) => { if (state === "completed") shell.showItemInFolder(item.getSavePath()); });
  });
  create();
});

app.on("window-all-closed", () => app.quit());
process.on("uncaughtException", err => { try { dialog.showErrorBox("USTOZIM APP", String(err && err.message || err)); } catch (e) {} });
