"""SQLite database layer for Fawateery QR (100% offline local storage)."""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Iterator

from qr_utils import build_invoice_qr_strings

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = Path(os.environ.get("FAWATEERY_DB_PATH", str(DATA_DIR / "fawateery.db")))

DEFAULT_SETTINGS: dict[str, str] = {
    "store_name": "شركة النور للتجارة والتقنية",
    "store_subtitle": "مبيعات أجهزة الكمبيوتر ومستلزمات المكاتب",
    "store_phone": "0100-458-9210",
    "store_email": "sales@alnoor-tech.local",
    "store_address": "14 شارع التحرير، الدقي، الجيزة، مصر",
    "tax_number": "412-859-307",
    "commercial_reg": "108452",
    "currency_symbol": "ج.م",
    "currency_code": "EGP",
    "tax_enabled": "1",
    "tax_rate": "14",
    "invoice_prefix": "INV",
    "invoice_footer": "شكراً لتعاملكم معنا • البضاعة المباعة ترد وتستبدل خلال 14 يوماً بأصل الفاتورة ورمز الـ QR.",
    "qr_mode": "json",
    "sound_enabled": "1",
    "paper_size": "a4",
}


def now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def get_connection() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA busy_timeout=5000;")
    return conn


@contextmanager
def db_session() -> Iterator[sqlite3.Connection]:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(seed_demo: bool = True) -> None:
    """Create schema and optionally populate realistic Arabic demo data on first run."""
    with db_session() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                color TEXT NOT NULL DEFAULT '#0F766E',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sku TEXT NOT NULL UNIQUE,
                qr_code TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
                unit TEXT NOT NULL DEFAULT 'قطعة',
                cost_price REAL NOT NULL DEFAULT 0,
                sale_price REAL NOT NULL DEFAULT 0,
                stock_qty REAL NOT NULL DEFAULT 0,
                min_stock REAL NOT NULL DEFAULT 5,
                tax_exempt INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_products_qr ON products(qr_code);
            CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
            CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);

            CREATE TABLE IF NOT EXISTS customers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                phone TEXT NOT NULL DEFAULT '',
                email TEXT NOT NULL DEFAULT '',
                address TEXT NOT NULL DEFAULT '',
                tax_number TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS invoices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                invoice_number TEXT NOT NULL UNIQUE,
                qr_payload TEXT NOT NULL,
                qr_tlv TEXT NOT NULL,
                customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
                customer_name TEXT NOT NULL DEFAULT 'عميل نقدي',
                subtotal REAL NOT NULL DEFAULT 0,
                discount_type TEXT NOT NULL DEFAULT 'fixed',
                discount_value REAL NOT NULL DEFAULT 0,
                discount_amount REAL NOT NULL DEFAULT 0,
                tax_rate REAL NOT NULL DEFAULT 0,
                tax_amount REAL NOT NULL DEFAULT 0,
                total REAL NOT NULL DEFAULT 0,
                paid_amount REAL NOT NULL DEFAULT 0,
                change_amount REAL NOT NULL DEFAULT 0,
                payment_method TEXT NOT NULL DEFAULT 'cash',
                status TEXT NOT NULL DEFAULT 'paid',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_invoices_number ON invoices(invoice_number);
            CREATE INDEX IF NOT EXISTS idx_invoices_created ON invoices(created_at);
            CREATE INDEX IF NOT EXISTS idx_invoices_tlv ON invoices(qr_tlv);

            CREATE TABLE IF NOT EXISTS invoice_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
                product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
                product_name TEXT NOT NULL,
                product_sku TEXT NOT NULL,
                qr_code TEXT NOT NULL,
                unit TEXT NOT NULL DEFAULT 'قطعة',
                quantity REAL NOT NULL,
                unit_price REAL NOT NULL,
                cost_price REAL NOT NULL DEFAULT 0,
                discount_amount REAL NOT NULL DEFAULT 0,
                tax_exempt INTEGER NOT NULL DEFAULT 0,
                line_total REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS stock_movements (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                change_qty REAL NOT NULL,
                reason TEXT NOT NULL,
                reference TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );
            """
        )

        # Ensure default settings exist
        for k, v in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                (k, v),
            )

        product_count = conn.execute("SELECT COUNT(*) FROM products").fetchone()[0]
        if seed_demo and product_count == 0:
            _seed_demo_data(conn)


def _seed_demo_data(conn: sqlite3.Connection) -> None:
    ts = now_iso()
    categories = [
        ("إلكترونيات وأجهزة", "#0F766E"),
        ("ملحقات الكمبيوتر", "#0284C7"),
        ("طابعات ومستلزمات", "#D97706"),
        ("أدوات مكتبية", "#475569"),
        ("شبكات وكابلات", "#059669"),
    ]
    cat_ids: dict[str, int] = {}
    for name, color in categories:
        cur = conn.execute(
            "INSERT INTO categories (name, color, created_at) VALUES (?, ?, ?)",
            (name, color, ts),
        )
        cat_ids[name] = int(cur.lastrowid)

    products = [
        (
            "QR-1001",
            "QR-1001",
            "قارئ باركود و QR لاسلكي 2D",
            "يعمل عبر USB وBluetooth بدون تعريفات — مناسب لنقاط البيع",
            "إلكترونيات وأجهزة",
            "قطعة",
            850,
            1350,
            24,
            5,
            0,
        ),
        (
            "QR-1002",
            "QR-1002",
            "طابعة فواتير حرارية 80mm",
            "سرعة طباعة عالية مع قاطع تلقائي ودعم اللغة العربية",
            "طابعات ومستلزمات",
            "قطعة",
            1450,
            2150,
            12,
            4,
            0,
        ),
        (
            "QR-1003",
            "QR-1003",
            "بكرة ورق حراري 80×80 (كرتونة 10 رول)",
            "ورق أبيض ناعم عالي الجودة لطباعة الإيصالات الحرارية",
            "طابعات ومستلزمات",
            "عبوة",
            195,
            310,
            45,
            10,
            0,
        ),
        (
            "QR-1004",
            "QR-1004",
            "ماوس لاسلكي صامت USB-C",
            "بطارية قابلة للشحن وتصميم مريح للعمل المكتبي الطويل",
            "ملحقات الكمبيوتر",
            "قطعة",
            180,
            325,
            38,
            8,
            0,
        ),
        (
            "QR-1005",
            "QR-1005",
            "لوحة مفاتيح ميكانيكية عربي/إنجليزي",
            "إضاءة خلفية هادئة ومفاتيح متينة مقاومة للتآكل",
            "ملحقات الكمبيوتر",
            "قطعة",
            620,
            980,
            16,
            5,
            0,
        ),
        (
            "QR-1006",
            "QR-1006",
            "شاشة عرض 24 بوصة IPS Full HD",
            "معدل تحديث 100Hz وحواف نحيفة للعمل المحاسبي والتصميم",
            "إلكترونيات وأجهزة",
            "قطعة",
            3600,
            4950,
            7,
            3,
            0,
        ),
        (
            "QR-1007",
            "QR-1007",
            "درج نقود معدني 5 خانات RJ11",
            "يفتح تلقائياً عند إصدار الفاتورة من الطابعة الحرارية",
            "إلكترونيات وأجهزة",
            "قطعة",
            950,
            1480,
            3,
            4,
            0,
        ),
        (
            "QR-1008",
            "QR-1008",
            "حبر طابعة ليزر أصلي أسود 85A",
            "يطبع حتى 1600 صفحة بوضوح عالٍ للمكاتب والشركات",
            "طابعات ومستلزمات",
            "علبة",
            260,
            440,
            4,
            6,
            0,
        ),
        (
            "QR-1009",
            "QR-1009",
            "كابل شبكة Cat6 طول 10 متر",
            "نحاس صافي لسرعة نقل بيانات حتى 1Gbps",
            "شبكات وكابلات",
            "قطعة",
            75,
            145,
            52,
            10,
            0,
        ),
        (
            "QR-1010",
            "QR-1010",
            "راوتر واي فاي ثنائي النطاق AC1200",
            "تغطية مستقرة للمحلات والمكاتب حتى 30 جهاز",
            "شبكات وكابلات",
            "قطعة",
            690,
            1120,
            9,
            3,
            0,
        ),
        (
            "QR-1011",
            "QR-1011",
            "رزمة ورق تصوير A4 وزن 80 جم (500 ورقة)",
            "أبيض ناصع مناسب للطابعات الليزر والحبر النفاث",
            "أدوات مكتبية",
            "رزمة",
            145,
            210,
            60,
            15,
            0,
        ),
        (
            "QR-1012",
            "QR-1012",
            "ستيكر حراري لملصقات الـ QR (رول 1000 ملصق)",
            "مقاس 50×30 مم لاصق قوي لتسعير وتكويد المنتجات",
            "طابعات ومستلزمات",
            "رول",
            110,
            195,
            2,
            5,
            0,
        ),
    ]

    prod_map: dict[str, dict[str, Any]] = {}
    for sku, qr, name, desc, cat, unit, cost, price, qty, min_s, exempt in products:
        cur = conn.execute(
            """
            INSERT INTO products
            (sku, qr_code, name, description, category_id, unit, cost_price, sale_price,
             stock_qty, min_stock, tax_exempt, is_active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
            """,
            (sku, qr, name, desc, cat_ids[cat], unit, cost, price, qty, min_s, exempt, ts, ts),
        )
        pid = int(cur.lastrowid)
        prod_map[sku] = {
            "id": pid,
            "sku": sku,
            "qr_code": qr,
            "name": name,
            "unit": unit,
            "cost_price": cost,
            "sale_price": price,
            "tax_exempt": exempt,
        }
        conn.execute(
            """
            INSERT INTO stock_movements (product_id, change_qty, reason, reference, notes, created_at)
            VALUES (?, ?, 'initial', 'SEED', 'رصيد افتتاحي', ?)
            """,
            (pid, qty, ts),
        )

    customers = [
        ("مؤسسة الأمل للتوريدات", "0102-334-8912", "orders@alamal.eg", "مدينة نصر، القاهرة", "305-712-904", "عميل جملة مميز"),
        ("صيدلية الشفاء الحديثة", "0115-672-4410", "shifa@pharmacy.eg", "المعادي، القاهرة", "618-240-119", "يفضل الفواتير الضريبية A4"),
        ("أحمد محمود حسن", "0122-891-3305", "", "الهرم، الجيزة", "", "عميل دائم"),
        ("شركة الدلتا للخدمات الهندسية", "0109-441-7720", "finance@delta-eng.eg", "سموحة، الإسكندرية", "521-908-663", "سداد بالتحويل البنكي"),
    ]
    cust_ids: list[int] = []
    for c in customers:
        cur = conn.execute(
            """
            INSERT INTO customers (name, phone, email, address, tax_number, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (*c, ts),
        )
        cust_ids.append(int(cur.lastrowid))

    # Realistic historical invoices across the last 7 days so dashboard & reports shine
    settings = get_settings_map(conn)
    now = datetime.now()
    sample_invoices = [
        (
            6,
            "10:25:00",
            cust_ids[0],
            "مؤسسة الأمل للتوريدات",
            "transfer",
            "paid",
            0,
            [("QR-1001", 2), ("QR-1002", 1), ("QR-1003", 4)],
            "تجهيز فرع جديد — تم التسليم بالكامل",
        ),
        (
            5,
            "13:10:00",
            cust_ids[1],
            "صيدلية الشفاء الحديثة",
            "card",
            "paid",
            100,
            [("QR-1001", 1), ("QR-1012", 2), ("QR-1008", 2)],
            "تحديث جهاز الكاشير",
        ),
        (
            4,
            "15:40:00",
            None,
            "عميل نقدي",
            "cash",
            "paid",
            0,
            [("QR-1004", 3), ("QR-1011", 5)],
            "",
        ),
        (
            3,
            "11:15:00",
            cust_ids[3],
            "شركة الدلتا للخدمات الهندسية",
            "transfer",
            "paid",
            250,
            [("QR-1006", 2), ("QR-1005", 2), ("QR-1009", 4)],
            "شحنة الإسكندرية",
        ),
        (
            2,
            "16:05:00",
            cust_ids[2],
            "أحمد محمود حسن",
            "cash",
            "paid",
            0,
            [("QR-1010", 1), ("QR-1009", 2)],
            "",
        ),
        (
            1,
            "14:20:00",
            cust_ids[0],
            "مؤسسة الأمل للتوريدات",
            "credit",
            "partial",
            0,
            [("QR-1002", 1), ("QR-1007", 1), ("QR-1003", 5)],
            "تم تحصيل دفعة أولى 2500 ج.م",
        ),
        (
            0,
            "11:45:00",
            cust_ids[1],
            "صيدلية الشفاء الحديثة",
            "cash",
            "paid",
            0,
            [("QR-1001", 1), ("QR-1003", 3), ("QR-1011", 2)],
            "فاتورة اليوم — تم التحقق عبر QR",
        ),
    ]

    for idx, (days_ago, hhmmss, cid, cname, pay_method, status, disc_val, lines, notes) in enumerate(sample_invoices, start=1):
        dt = (now - timedelta(days=days_ago)).strftime(f"%Y-%m-%d {hhmmss}")
        inv_num = f"INV-{now.year}-{idx:04d}"
        subtotal = 0.0
        taxable_sub = 0.0
        line_rows = []
        for sku, qty in lines:
            p = prod_map[sku]
            lt = round(p["sale_price"] * qty, 2)
            subtotal += lt
            if not p["tax_exempt"]:
                taxable_sub += lt
            line_rows.append((p, qty, lt))

        disc_amt = min(float(disc_val), subtotal)
        ratio = (subtotal - disc_amt) / subtotal if subtotal > 0 else 1.0
        tax_rate = float(settings.get("tax_rate", "14")) if settings.get("tax_enabled") == "1" else 0.0
        tax_amt = round(taxable_sub * ratio * (tax_rate / 100.0), 2)
        total = round(subtotal - disc_amt + tax_amt, 2)
        paid = total if status == "paid" else (2500.0 if status == "partial" else 0.0)
        change = round(max(0.0, paid - total), 2)

        qr_payload, qr_tlv = build_invoice_qr_strings(
            invoice_number=inv_num,
            seller_name=settings["store_name"],
            tax_number=settings["tax_number"],
            timestamp_iso=dt,
            total_amount=total,
            vat_amount=tax_amt,
            qr_mode=settings.get("qr_mode", "json"),
        )

        cur = conn.execute(
            """
            INSERT INTO invoices
            (invoice_number, qr_payload, qr_tlv, customer_id, customer_name, subtotal,
             discount_type, discount_value, discount_amount, tax_rate, tax_amount,
             total, paid_amount, change_amount, payment_method, status, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'fixed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                inv_num,
                qr_payload,
                qr_tlv,
                cid,
                cname,
                round(subtotal, 2),
                round(disc_val, 2),
                round(disc_amt, 2),
                tax_rate,
                tax_amt,
                total,
                paid,
                change,
                pay_method,
                status,
                notes,
                dt,
            ),
        )
        inv_id = int(cur.lastrowid)
        for p, qty, lt in line_rows:
            conn.execute(
                """
                INSERT INTO invoice_items
                (invoice_id, product_id, product_name, product_sku, qr_code, unit,
                 quantity, unit_price, cost_price, discount_amount, tax_exempt, line_total)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
                """,
                (
                    inv_id,
                    p["id"],
                    p["name"],
                    p["sku"],
                    p["qr_code"],
                    p["unit"],
                    qty,
                    p["sale_price"],
                    p["cost_price"],
                    p["tax_exempt"],
                    lt,
                ),
            )


def get_settings_map(conn: sqlite3.Connection) -> dict[str, str]:
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    result = dict(DEFAULT_SETTINGS)
    for r in rows:
        result[r["key"]] = r["value"]
    return result


def next_invoice_number(conn: sqlite3.Connection, prefix: str = "INV") -> str:
    year = datetime.now().year
    pattern = f"{prefix}-{year}-%"
    row = conn.execute(
        "SELECT invoice_number FROM invoices WHERE invoice_number LIKE ? ORDER BY id DESC LIMIT 1",
        (pattern,),
    ).fetchone()
    if not row:
        return f"{prefix}-{year}-0001"
    last = row["invoice_number"]
    try:
        seq = int(last.rsplit("-", 1)[-1]) + 1
    except ValueError:
        seq = conn.execute("SELECT COUNT(*) + 1 FROM invoices").fetchone()[0]
    return f"{prefix}-{year}-{seq:04d}"


def reset_database_with_demo() -> None:
    """Drop all tables and re-seed fresh sample data (useful for testing/reset)."""
    with db_session() as conn:
        conn.executescript(
            """
            DROP TABLE IF EXISTS stock_movements;
            DROP TABLE IF EXISTS invoice_items;
            DROP TABLE IF EXISTS invoices;
            DROP TABLE IF EXISTS products;
            DROP TABLE IF EXISTS customers;
            DROP TABLE IF EXISTS categories;
            DROP TABLE IF EXISTS settings;
            """
        )
    init_db(seed_demo=True)
