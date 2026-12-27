<div align="center">

# فاتورتي QR 🧾

**نظام فواتير ونقطة بيع (POS) عربي مع دعم QR / Barcode**

![Python](https://img.shields.io/badge/Python-3.10+-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=black)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/ahmedsalahghareeb101/fawateer)

![لوحة التحكم](docs/dashboard.png)

</div>

---

يعمل **فاتورتي QR** على جهازك بدون إنترنت.

## ✨ المميزات

- نقطة بيع مع خصم وضريبة (14% افتراضيًا) وطرق دفع متعددة
- رموز QR للمنتجات والفواتير (JSON أو TLV Base64)
- دعم قارئ USB / Bluetooth مع تصحيح لوحة المفاتيح العربية
- طباعة A4 وإيصال حراري 80mm وملصقات منتجات
- مخزون وعملاء وتقارير وتصدير CSV
- نسخ احتياطي واستعادة لقاعدة البيانات

## 🚀 التشغيل على جهازك

المتطلبات: Python 3.10 أو أحدث.

```bash
pip install -r requirements.txt
./run.sh        # Linux / macOS
run.bat         # Windows
```

ثم افتح `http://localhost:8090`. يبدأ البرنامج ببيانات تجريبية.

## ☁️ الاستضافة

1. اضغط زر **Deploy to Render** بالأعلى وسجّل بحساب GitHub.
2. اكتب قيمة قوية في `APP_PASSWORD`.
3. بعد انتهاء النشر افتح اللينك وادخل باسم المستخدم `admin` والباسورد.

> [!WARNING]
> الخطة المجانية لا تحفظ الملفات: قاعدة البيانات تُمسح عند إعادة التشغيل. استخدمها للعرض فقط. للاستخدام الحقيقي استخدم قرصًا دائمًا واضبط `FAWATEERY_DB_PATH` عليه.

## 📁 هيكل المشروع

```
app.py          API
database.py     SQLite والبيانات التجريبية
qr_utils.py     توليد وقراءة QR
static/         الواجهة (HTML, CSS, JS)
```
