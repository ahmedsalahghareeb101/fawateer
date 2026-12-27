# فاتورتي QR 🧾

🔗 [جرّب النسخة أونلاين](https://claude.ai/artifact/WrvT7pcSZqL85EEQqJNuKu)

نظام فواتير ونقطة بيع (POS) عربي مبني بـ **FastAPI + SQLite**، مع دعم أجهزة قراءة QR/Barcode. يعمل على جهازك بدون إنترنت.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/ahmedsalahghareeb101/fawateer)

![لوحة التحكم](docs/dashboard.png)

## لقطات من البرنامج

### نقطة البيع
![نقطة البيع](docs/screen2.png)

### الفواتير
![الفواتير](docs/screen3.png)

### المنتجات
![المنتجات](docs/screen4.png)

### ملصقات QR
![ملصقات QR](docs/screen5.png)

### العملاء
![العملاء](docs/screen6.png)

## المميزات

- نقطة بيع مع خصم وضريبة (14% افتراضيًا) وطرق دفع متعددة
- رموز QR للمنتجات والفواتير (JSON أو TLV Base64)
- دعم قارئ USB / Bluetooth مع تصحيح لوحة المفاتيح العربية
- طباعة A4 وإيصال حراري 80mm وملصقات منتجات
- مخزون وعملاء وتقارير وتصدير CSV
- نسخ احتياطي واستعادة لقاعدة البيانات

## التشغيل على جهازك

المتطلبات: Python 3.10 أو أحدث.

```bash
pip install -r requirements.txt
./run.sh        # Linux / macOS
run.bat         # Windows
```

ثم افتح `http://localhost:8090`. يبدأ البرنامج ببيانات تجريبية.

## الاستضافة

1. اضغط زر **Deploy to Render** بالأعلى وسجّل بحساب GitHub.
2. اكتب قيمة قوية في `APP_PASSWORD`.
3. بعد انتهاء النشر افتح اللينك وادخل باسم المستخدم `admin` والباسورد.

> ⚠️ الخطة المجانية لا تحفظ الملفات: قاعدة البيانات تُمسح عند إعادة التشغيل. استخدمها للعرض فقط. للاستخدام الحقيقي استخدم قرصًا دائمًا واضبط `FAWATEERY_DB_PATH` عليه.

## هيكل المشروع

```
app.py          API
database.py     SQLite والبيانات التجريبية
qr_utils.py     توليد وقراءة QR
static/         الواجهة (HTML, CSS, JS)
```
