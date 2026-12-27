<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0f766e,100:2dd4bf&height=200&section=header&text=Fawateer%20QR&fontColor=ffffff&fontSize=50&animation=fadeIn" width="100%" alt="Fawateer QR">

# فاتورتي QR 🧾

<img src="https://readme-typing-svg.demolab.com?font=Cairo&weight=700&size=24&pause=1000&color=14B8A6&center=true&vCenter=true&width=600&lines=%D9%86%D8%B8%D8%A7%D9%85%20%D9%81%D9%88%D8%A7%D8%AA%D9%8A%D8%B1%20%D9%88%D9%86%D9%82%D8%B7%D8%A9%20%D8%A8%D9%8A%D8%B9%20%D8%B9%D8%B1%D8%A8%D9%8A;%D8%AF%D8%B9%D9%85%20%D9%82%D8%A7%D8%B1%D8%A6%20QR%20%D9%88%D8%A7%D9%84%D8%A8%D8%A7%D8%B1%D9%83%D9%88%D8%AF;%D9%8A%D8%B9%D9%85%D9%84%20%D8%A8%D8%AF%D9%88%D9%86%20%D8%A5%D9%86%D8%AA%D8%B1%D9%86%D8%AA" alt="نظام فواتير ونقطة بيع عربي">

![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white) ![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white) ![SQLite](https://img.shields.io/badge/SQLite-003B57?style=for-the-badge&logo=sqlite&logoColor=white)

[![جرّب أونلاين](https://img.shields.io/badge/🔗_جرّب_أونلاين-0f766e?style=for-the-badge)](https://claude.ai/artifact/WrvT7pcSZqL85EEQqJNuKu)
[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/ahmedsalahghareeb101/fawateer)

![لوحة التحكم](docs/dashboard.png)

</div>

## 📸 لقطات من البرنامج

<details open>
<summary><b>نقطة البيع</b></summary>
<br>

![نقطة البيع](docs/screen2.png)

</details>

<details>
<summary><b>الفواتير</b></summary>
<br>

![الفواتير](docs/screen3.png)

</details>

<details>
<summary><b>المنتجات</b></summary>
<br>

![المنتجات](docs/screen4.png)

</details>

<details>
<summary><b>ملصقات QR</b></summary>
<br>

![ملصقات QR](docs/screen5.png)

</details>

<details>
<summary><b>العملاء</b></summary>
<br>

![العملاء](docs/screen6.png)

</details>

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

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0f766e,100:2dd4bf&height=200&section=footer" width="100%" alt="">
