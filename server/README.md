# Server (Google Apps Script) — zaxira nusxa

`Code.gs` — ilovaning serveri va Telegram boti. Asl nusxa Google Jadvalga ulangan
Apps Script loyihasida turadi; bu yerda faqat zaxira.

Kodni o'zgartirsangiz, bu faylni ham yangilab qo'ying.

Maxfiy narsalar (BOT_TOKEN, APP_URL, FOLDER_ID) kodda emas — Apps Script'dagi
**Project Settings → Script properties** da saqlanadi. Ularni bu yerga yozmang.

## Avto SMS (Ustozim SMS) — yoqish

1. `Code.gs` ni Apps Script'ga to'liq almashtiring va **Deploy → Manage deployments → Edit → New version** qiling (URL o'zgarmaydi).
2. Apps Script'da bir marta `setupSms` funksiyasini ishga tushiring (oy oxiridagi 20:00 trigger va `SMS`, `Hisobotlar` varaqlari yaratiladi).
3. Ilovada: **Profil (Kabinet) → Avto SMS** → «Ustozim SMS (APK) yuklab olish» → telefonga o'rnating → «Kod olish» → kodni Ustozim SMS ilovasiga yozing.
4. SMS'lar shu telefonning SIM kartasidan ketadi (faqat Android). Har bir SMS oxirida `CFG.SMS_PHONE` raqami turadi.

Navbat `SMS` varag'ida ko'rinadi: `new` → `sending` → `sent` / `fail`.
APK: https://github.com/xusniddin-del/yuksak-app/releases/latest/download/UstozimSMS.apk
(GitHub Actions `android/**` o'zgarganda o'zi yig'adi. Doimiy imzo uchun repo Secrets'ga
`USTOZIM_KEYSTORE_B64`, `USTOZIM_KEYSTORE_PASSWORD`, `USTOZIM_KEY_ALIAS`, `USTOZIM_KEY_PASSWORD` qo'shing.)
