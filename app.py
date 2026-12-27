"""Fawateery QR — Full Offline Invoicing & POS Backend (FastAPI + SQLite)."""

from __future__ import annotations

import base64
import csv
import io
import os
import secrets
import sqlite3
import tempfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from database import (
    BASE_DIR,
    DB_PATH,
    db_session,
    get_settings_map,
    init_db,
    next_invoice_number,
    now_iso,
    reset_database_with_demo,
)
from qr_utils import (
    build_invoice_qr_strings,
    decode_tlv_base64,
    generate_qr_png_bytes,
    generate_qr_svg,
    parse_scanned_code,
)

STATIC_DIR = BASE_DIR / "static"

app = FastAPI(
    title="فاتورتي QR - نظام الفواتير المحلي",
    description="نظام فواتير ونقطة بيع كامل يعمل Offline باستخدام SQLite ودعم أجهزة قراءة QR",
    version="1.0.0",
)


# Optional password protection: set APP_PASSWORD when the app is reachable by others.
APP_USER = os.environ.get("APP_USER", "admin")
APP_PASSWORD = os.environ.get("APP_PASSWORD", "")


@app.middleware("http")
async def _require_password(request: Request, call_next):
    if APP_PASSWORD:
        expected = "Basic " + base64.b64encode(f"{APP_USER}:{APP_PASSWORD}".encode()).decode()
        given = request.headers.get("authorization", "")
        if not secrets.compare_digest(given.encode(), expected.encode()):
            return Response(status_code=401, headers={"WWW-Authenticate": 'Basic realm="Fawateery"'})
    return await call_next(request)


@app.on_event("startup")
def _startup() -> None:
    init_db(seed_demo=True)


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


# ---------------------------------------------------------------------------
# Pydantic Models
# ---------------------------------------------------------------------------

class CategoryIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    color: str = "#0F766E"


class ProductIn(BaseModel):
    sku: str = Field(..., min_length=1, max_length=80)
    qr_code: str = Field(..., min_length=1, max_length=160)
    name: str = Field(..., min_length=1, max_length=180)
    description: str = ""
    category_id: int | None = None
    unit: str = "قطعة"
    cost_price: float = Field(0, ge=0)
    sale_price: float = Field(0, ge=0)
    stock_qty: float = 0
    min_stock: float = Field(5, ge=0)
    tax_exempt: bool = False
    is_active: bool = True


class StockAdjustIn(BaseModel):
    change_qty: float
    reason: Literal["restock", "adjustment", "damage"] = "restock"
    notes: str = ""


class CustomerIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    phone: str = ""
    email: str = ""
    address: str = ""
    tax_number: str = ""
    notes: str = ""


class InvoiceItemIn(BaseModel):
    product_id: int
    quantity: float = Field(..., gt=0)
    unit_price: float | None = Field(default=None, ge=0)
    discount_amount: float = Field(0, ge=0)


class InvoiceIn(BaseModel):
    customer_id: int | None = None
    customer_name: str = "عميل نقدي"
    items: list[InvoiceItemIn] = Field(..., min_length=1)
    discount_type: Literal["fixed", "percent"] = "fixed"
    discount_value: float = Field(0, ge=0)
    payment_method: Literal["cash", "card", "transfer", "credit"] = "cash"
    paid_amount: float | None = Field(default=None, ge=0)
    apply_tax: bool | None = None
    notes: str = ""


class PaymentUpdateIn(BaseModel):
    amount: float = Field(..., gt=0)
    payment_method: Literal["cash", "card", "transfer"] | None = None


class ScanIn(BaseModel):
    code: str


class SettingsIn(BaseModel):
    values: dict[str, str]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _row_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


def _invoice_with_items(conn: sqlite3.Connection, invoice_id: int) -> dict[str, Any] | None:
    inv = conn.execute(
        """
        SELECT i.*, c.phone AS customer_phone, c.address AS customer_address,
               c.tax_number AS customer_tax_number, c.email AS customer_email
        FROM invoices i
        LEFT JOIN customers c ON c.id = i.customer_id
        WHERE i.id = ?
        """,
        (invoice_id,),
    ).fetchone()
    if not inv:
        return None
    data = dict(inv)
    items = conn.execute(
        "SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id ASC",
        (invoice_id,),
    ).fetchall()
    data["items"] = [dict(r) for r in items]
    data["decoded_tlv"] = decode_tlv_base64(data["qr_tlv"])
    return data


# ---------------------------------------------------------------------------
# Root & Health
# ---------------------------------------------------------------------------

@app.get("/", response_class=HTMLResponse)
def index_page() -> FileResponse:
    return FileResponse(str(STATIC_DIR / "index.html"))


@app.get("/api/health")
def health_check() -> dict[str, Any]:
    size_bytes = DB_PATH.stat().st_size if DB_PATH.exists() else 0
    with db_session() as conn:
        counts = {
            "products": conn.execute("SELECT COUNT(*) FROM products").fetchone()[0],
            "customers": conn.execute("SELECT COUNT(*) FROM customers").fetchone()[0],
            "invoices": conn.execute("SELECT COUNT(*) FROM invoices").fetchone()[0],
            "categories": conn.execute("SELECT COUNT(*) FROM categories").fetchone()[0],
        }
        journal = conn.execute("PRAGMA journal_mode;").fetchone()[0]
    return {
        "status": "online-local",
        "offline_ready": True,
        "engine": "SQLite",
        "sqlite_version": sqlite3.sqlite_version,
        "journal_mode": journal,
        "db_path": str(DB_PATH),
        "db_size_kb": round(size_bytes / 1024, 1),
        "counts": counts,
    }


# ---------------------------------------------------------------------------
# Dashboard
# ---------------------------------------------------------------------------

@app.get("/api/dashboard")
def get_dashboard() -> dict[str, Any]:
    today = datetime.now().strftime("%Y-%m-%d")
    month_prefix = datetime.now().strftime("%Y-%m")
    with db_session() as conn:
        settings = get_settings_map(conn)

        today_row = conn.execute(
            """
            SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS revenue,
                   COALESCE(SUM(tax_amount), 0) AS tax
            FROM invoices
            WHERE substr(created_at, 1, 10) = ? AND status != 'refunded'
            """,
            (today,),
        ).fetchone()

        month_row = conn.execute(
            """
            SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS revenue,
                   COALESCE(SUM(tax_amount), 0) AS tax,
                   COALESCE(SUM(total - paid_amount), 0) AS receivables
            FROM invoices
            WHERE substr(created_at, 1, 7) = ? AND status != 'refunded'
            """,
            (month_prefix,),
        ).fetchone()

        profit_row = conn.execute(
            """
            SELECT COALESCE(SUM((ii.unit_price - ii.cost_price) * ii.quantity - ii.discount_amount), 0) AS gross_profit
            FROM invoice_items ii
            JOIN invoices i ON i.id = ii.invoice_id
            WHERE i.status != 'refunded'
            """
        ).fetchone()

        total_invoices = conn.execute(
            "SELECT COUNT(*) FROM invoices WHERE status != 'refunded'"
        ).fetchone()[0]
        total_revenue = conn.execute(
            "SELECT COALESCE(SUM(total), 0) FROM invoices WHERE status != 'refunded'"
        ).fetchone()[0]
        total_customers = conn.execute("SELECT COUNT(*) FROM customers").fetchone()[0]
        total_products = conn.execute("SELECT COUNT(*) FROM products WHERE is_active = 1").fetchone()[0]

        low_stock_rows = conn.execute(
            """
            SELECT p.*, c.name AS category_name
            FROM products p
            LEFT JOIN categories c ON c.id = p.category_id
            WHERE p.is_active = 1 AND p.stock_qty <= p.min_stock
            ORDER BY (p.stock_qty - p.min_stock) ASC
            LIMIT 6
            """
        ).fetchall()
        low_stock_count = conn.execute(
            "SELECT COUNT(*) FROM products WHERE is_active = 1 AND stock_qty <= min_stock"
        ).fetchone()[0]

        # Last 7 days daily sales
        daily_series: list[dict[str, Any]] = []
        now = datetime.now()
        ar_days = ["الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"]
        for d in range(6, -1, -1):
            dt = now - timedelta(days=d)
            key = dt.strftime("%Y-%m-%d")
            row = conn.execute(
                """
                SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS revenue
                FROM invoices
                WHERE substr(created_at, 1, 10) = ? AND status != 'refunded'
                """,
                (key,),
            ).fetchone()
            daily_series.append(
                {
                    "date": key,
                    "label": ar_days[dt.weekday()],
                    "short_date": dt.strftime("%m/%d"),
                    "count": row["cnt"],
                    "revenue": round(row["revenue"], 2),
                }
            )

        payment_rows = conn.execute(
            """
            SELECT payment_method, COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS amount
            FROM invoices
            WHERE status != 'refunded'
            GROUP BY payment_method
            ORDER BY amount DESC
            """
        ).fetchall()

        top_products = conn.execute(
            """
            SELECT ii.product_id, ii.product_name, ii.product_sku, ii.qr_code,
                   SUM(ii.quantity) AS sold_qty,
                   SUM(ii.line_total) AS sales_amount
            FROM invoice_items ii
            JOIN invoices i ON i.id = ii.invoice_id
            WHERE i.status != 'refunded'
            GROUP BY ii.product_id, ii.product_name, ii.product_sku, ii.qr_code
            ORDER BY sales_amount DESC
            LIMIT 5
            """
        ).fetchall()

        recent_invoices = conn.execute(
            """
            SELECT id, invoice_number, customer_name, total, paid_amount,
                   payment_method, status, created_at
            FROM invoices
            ORDER BY id DESC
            LIMIT 6
            """
        ).fetchall()

    return {
        "currency_symbol": settings.get("currency_symbol", "ج.م"),
        "kpis": {
            "today_revenue": round(today_row["revenue"], 2),
            "today_invoices": today_row["cnt"],
            "today_tax": round(today_row["tax"], 2),
            "month_revenue": round(month_row["revenue"], 2),
            "month_invoices": month_row["cnt"],
            "receivables": round(max(0.0, month_row["receivables"]), 2),
            "total_revenue": round(total_revenue, 2),
            "total_profit": round(profit_row["gross_profit"], 2),
            "total_invoices": total_invoices,
            "total_products": total_products,
            "total_customers": total_customers,
            "low_stock_count": low_stock_count,
        },
        "daily_series": daily_series,
        "payments": [dict(r) for r in payment_rows],
        "top_products": [dict(r) for r in top_products],
        "recent_invoices": [dict(r) for r in recent_invoices],
        "low_stock_products": [dict(r) for r in low_stock_rows],
    }


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

@app.get("/api/settings")
def api_get_settings() -> dict[str, str]:
    with db_session() as conn:
        return get_settings_map(conn)


@app.put("/api/settings")
def api_update_settings(payload: SettingsIn) -> dict[str, Any]:
    with db_session() as conn:
        for k, v in payload.values.items():
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (str(k), str(v)),
            )
        return {"ok": True, "settings": get_settings_map(conn)}


# ---------------------------------------------------------------------------
# Categories
# ---------------------------------------------------------------------------

@app.get("/api/categories")
def list_categories() -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT c.*, COUNT(p.id) AS product_count
            FROM categories c
            LEFT JOIN products p ON p.category_id = c.id AND p.is_active = 1
            GROUP BY c.id
            ORDER BY c.name ASC
            """
        ).fetchall()
        return [dict(r) for r in rows]


@app.post("/api/categories", status_code=201)
def create_category(body: CategoryIn) -> dict[str, Any]:
    with db_session() as conn:
        try:
            cur = conn.execute(
                "INSERT INTO categories (name, color, created_at) VALUES (?, ?, ?)",
                (body.name.strip(), body.color, now_iso()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="هذا التصنيف موجود بالفعل")
        row = conn.execute("SELECT * FROM categories WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)


@app.delete("/api/categories/{cat_id}")
def delete_category(cat_id: int) -> dict[str, Any]:
    with db_session() as conn:
        conn.execute("DELETE FROM categories WHERE id = ?", (cat_id,))
        return {"ok": True}


# ---------------------------------------------------------------------------
# Products & Inventory
# ---------------------------------------------------------------------------

@app.get("/api/products")
def list_products(
    search: str = "",
    category_id: int | None = None,
    low_stock: bool = False,
    include_inactive: bool = False,
) -> list[dict[str, Any]]:
    query = """
        SELECT p.*, c.name AS category_name, c.color AS category_color
        FROM products p
        LEFT JOIN categories c ON c.id = p.category_id
        WHERE 1=1
    """
    params: list[Any] = []
    if not include_inactive:
        query += " AND p.is_active = 1"
    if search.strip():
        like = f"%{search.strip()}%"
        query += " AND (p.name LIKE ? OR p.sku LIKE ? OR p.qr_code LIKE ? OR p.description LIKE ?)"
        params.extend([like, like, like, like])
    if category_id is not None:
        query += " AND p.category_id = ?"
        params.append(category_id)
    if low_stock:
        query += " AND p.stock_qty <= p.min_stock"
    query += " ORDER BY p.id DESC"
    with db_session() as conn:
        rows = conn.execute(query, params).fetchall()
        return [dict(r) for r in rows]


@app.post("/api/products", status_code=201)
def create_product(body: ProductIn) -> dict[str, Any]:
    ts = now_iso()
    with db_session() as conn:
        try:
            cur = conn.execute(
                """
                INSERT INTO products
                (sku, qr_code, name, description, category_id, unit, cost_price, sale_price,
                 stock_qty, min_stock, tax_exempt, is_active, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    body.sku.strip(),
                    body.qr_code.strip(),
                    body.name.strip(),
                    body.description.strip(),
                    body.category_id,
                    body.unit.strip() or "قطعة",
                    round(body.cost_price, 2),
                    round(body.sale_price, 2),
                    body.stock_qty,
                    body.min_stock,
                    1 if body.tax_exempt else 0,
                    1 if body.is_active else 0,
                    ts,
                    ts,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=409,
                detail="كود الصنف (SKU) أو رمز الـ QR مستخدم لمنتج آخر بالفعل",
            )
        pid = int(cur.lastrowid)
        if body.stock_qty != 0:
            conn.execute(
                """
                INSERT INTO stock_movements (product_id, change_qty, reason, reference, notes, created_at)
                VALUES (?, ?, 'initial', 'NEW-ITEM', 'رصيد افتتاحي عند إضافة الصنف', ?)
                """,
                (pid, body.stock_qty, ts),
            )
        row = conn.execute(
            """
            SELECT p.*, c.name AS category_name, c.color AS category_color
            FROM products p LEFT JOIN categories c ON c.id = p.category_id
            WHERE p.id = ?
            """,
            (pid,),
        ).fetchone()
        return dict(row)


@app.put("/api/products/{product_id}")
def update_product(product_id: int, body: ProductIn) -> dict[str, Any]:
    ts = now_iso()
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="المنتج غير موجود")
        try:
            conn.execute(
                """
                UPDATE products
                SET sku=?, qr_code=?, name=?, description=?, category_id=?, unit=?,
                    cost_price=?, sale_price=?, stock_qty=?, min_stock=?, tax_exempt=?,
                    is_active=?, updated_at=?
                WHERE id=?
                """,
                (
                    body.sku.strip(),
                    body.qr_code.strip(),
                    body.name.strip(),
                    body.description.strip(),
                    body.category_id,
                    body.unit.strip() or "قطعة",
                    round(body.cost_price, 2),
                    round(body.sale_price, 2),
                    body.stock_qty,
                    body.min_stock,
                    1 if body.tax_exempt else 0,
                    1 if body.is_active else 0,
                    ts,
                    product_id,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=409,
                detail="كود الصنف (SKU) أو رمز الـ QR مستخدم لمنتج آخر بالفعل",
            )
        diff = body.stock_qty - existing["stock_qty"]
        if abs(diff) > 1e-9:
            conn.execute(
                """
                INSERT INTO stock_movements (product_id, change_qty, reason, reference, notes, created_at)
                VALUES (?, ?, 'adjustment', 'EDIT', 'تعديل يدوي للرصيد', ?)
                """,
                (product_id, diff, ts),
            )
        row = conn.execute(
            """
            SELECT p.*, c.name AS category_name, c.color AS category_color
            FROM products p LEFT JOIN categories c ON c.id = p.category_id
            WHERE p.id = ?
            """,
            (product_id,),
        ).fetchone()
        return dict(row)


@app.post("/api/products/{product_id}/adjust-stock")
def adjust_product_stock(product_id: int, body: StockAdjustIn) -> dict[str, Any]:
    with db_session() as conn:
        existing = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="المنتج غير موجود")
        new_qty = existing["stock_qty"] + body.change_qty
        if new_qty < 0:
            raise HTTPException(status_code=400, detail="لا يمكن أن يصبح المخزون أقل من صفر")
        ts = now_iso()
        conn.execute(
            "UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?",
            (new_qty, ts, product_id),
        )
        conn.execute(
            """
            INSERT INTO stock_movements (product_id, change_qty, reason, reference, notes, created_at)
            VALUES (?, ?, ?, 'MANUAL', ?, ?)
            """,
            (product_id, body.change_qty, body.reason, body.notes.strip(), ts),
        )
        row = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        return dict(row)


@app.get("/api/products/{product_id}/movements")
def get_product_movements(product_id: int) -> list[dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            "SELECT * FROM stock_movements WHERE product_id = ? ORDER BY id DESC LIMIT 40",
            (product_id,),
        ).fetchall()
        return [dict(r) for r in rows]


@app.delete("/api/products/{product_id}")
def delete_product(product_id: int) -> dict[str, Any]:
    with db_session() as conn:
        used = conn.execute(
            "SELECT COUNT(*) FROM invoice_items WHERE product_id = ?", (product_id,)
        ).fetchone()[0]
        if used > 0:
            # Soft-archive so historical invoices keep referential integrity
            conn.execute(
                "UPDATE products SET is_active = 0, updated_at = ? WHERE id = ?",
                (now_iso(), product_id),
            )
            return {"ok": True, "archived": True}
        conn.execute("DELETE FROM products WHERE id = ?", (product_id,))
        return {"ok": True, "archived": False}


# ---------------------------------------------------------------------------
# Customers
# ---------------------------------------------------------------------------

@app.get("/api/customers")
def list_customers(search: str = "") -> list[dict[str, Any]]:
    query = """
        SELECT c.*,
               COUNT(CASE WHEN i.status != 'refunded' THEN i.id END) AS invoice_count,
               COALESCE(SUM(CASE WHEN i.status != 'refunded' THEN i.total ELSE 0 END), 0) AS total_spent,
               COALESCE(SUM(CASE WHEN i.status != 'refunded' THEN (i.total - i.paid_amount) ELSE 0 END), 0) AS balance_due
        FROM customers c
        LEFT JOIN invoices i ON i.customer_id = c.id
    """
    params: list[Any] = []
    if search.strip():
        like = f"%{search.strip()}%"
        query += " WHERE c.name LIKE ? OR c.phone LIKE ? OR c.tax_number LIKE ? OR c.address LIKE ?"
        params.extend([like, like, like, like])
    query += " GROUP BY c.id ORDER BY c.id DESC"
    with db_session() as conn:
        rows = conn.execute(query, params).fetchall()
        return [dict(r) for r in rows]


@app.get("/api/customers/{customer_id}")
def get_customer_detail(customer_id: int) -> dict[str, Any]:
    with db_session() as conn:
        cust = conn.execute("SELECT * FROM customers WHERE id = ?", (customer_id,)).fetchone()
        if not cust:
            raise HTTPException(status_code=404, detail="العميل غير موجود")
        invoices = conn.execute(
            """
            SELECT id, invoice_number, total, paid_amount, payment_method, status, created_at
            FROM invoices WHERE customer_id = ? ORDER BY id DESC
            """,
            (customer_id,),
        ).fetchall()
        data = dict(cust)
        data["invoices"] = [dict(r) for r in invoices]
        return data


@app.post("/api/customers", status_code=201)
def create_customer(body: CustomerIn) -> dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO customers (name, phone, email, address, tax_number, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                body.name.strip(),
                body.phone.strip(),
                body.email.strip(),
                body.address.strip(),
                body.tax_number.strip(),
                body.notes.strip(),
                now_iso(),
            ),
        )
        row = conn.execute("SELECT * FROM customers WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row)


@app.put("/api/customers/{customer_id}")
def update_customer(customer_id: int, body: CustomerIn) -> dict[str, Any]:
    with db_session() as conn:
        existing = conn.execute("SELECT id FROM customers WHERE id = ?", (customer_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="العميل غير موجود")
        conn.execute(
            """
            UPDATE customers SET name=?, phone=?, email=?, address=?, tax_number=?, notes=?
            WHERE id=?
            """,
            (
                body.name.strip(),
                body.phone.strip(),
                body.email.strip(),
                body.address.strip(),
                body.tax_number.strip(),
                body.notes.strip(),
                customer_id,
            ),
        )
        row = conn.execute("SELECT * FROM customers WHERE id = ?", (customer_id,)).fetchone()
        return dict(row)


@app.delete("/api/customers/{customer_id}")
def delete_customer(customer_id: int) -> dict[str, Any]:
    with db_session() as conn:
        conn.execute("DELETE FROM customers WHERE id = ?", (customer_id,))
        return {"ok": True}


# ---------------------------------------------------------------------------
# Smart Unified QR Scanner Lookup
# ---------------------------------------------------------------------------

@app.post("/api/scan")
def scan_qr_code(body: ScanIn) -> dict[str, Any]:
    parsed = parse_scanned_code(body.code)
    kind = parsed["kind"]
    value = parsed.get("value", "")

    if kind == "empty":
        return {"found": False, "type": "empty", "message": "لم يتم قراءة أي رمز"}

    with db_session() as conn:
        # 1) Explicit TLV e-invoice QR
        if kind == "tlv":
            inv = conn.execute(
                "SELECT id FROM invoices WHERE qr_tlv = ? LIMIT 1", (value,)
            ).fetchone()
            if inv:
                return {
                    "found": True,
                    "type": "invoice",
                    "invoice": _invoice_with_items(conn, inv["id"]),
                    "tlv_meta": parsed.get("meta"),
                }
            return {
                "found": True,
                "type": "external_tlv",
                "tlv_meta": parsed.get("meta"),
                "message": "تم فك تشفير فاتورة إلكترونية (TLV) غير مسجلة في هذه القاعدة",
            }

        # 2) Explicit JSON invoice or INV-YYYY-NNNN pattern
        if kind in ("invoice", "maybe_invoice"):
            inv = conn.execute(
                "SELECT id FROM invoices WHERE UPPER(invoice_number) = UPPER(?) LIMIT 1",
                (value,),
            ).fetchone()
            if inv:
                return {
                    "found": True,
                    "type": "invoice",
                    "invoice": _invoice_with_items(conn, inv["id"]),
                    "meta": parsed.get("meta"),
                }

        # 3) Product exact match on qr_code or sku (case-insensitive)
        prod = conn.execute(
            """
            SELECT p.*, c.name AS category_name, c.color AS category_color
            FROM products p
            LEFT JOIN categories c ON c.id = p.category_id
            WHERE p.is_active = 1 AND (LOWER(p.qr_code) = LOWER(?) OR LOWER(p.sku) = LOWER(?))
            LIMIT 1
            """,
            (value, value),
        ).fetchone()
        if prod:
            return {"found": True, "type": "product", "product": dict(prod)}

        # 4) Fallback invoice match on raw code
        inv = conn.execute(
            "SELECT id FROM invoices WHERE LOWER(invoice_number) = LOWER(?) OR qr_payload = ? LIMIT 1",
            (value, body.code.strip()),
        ).fetchone()
        if inv:
            return {
                "found": True,
                "type": "invoice",
                "invoice": _invoice_with_items(conn, inv["id"]),
            }

    return {
        "found": False,
        "type": "unknown",
        "code": value,
        "message": f"لا يوجد منتج أو فاتورة مطابقة للرمز: {value}",
    }


# ---------------------------------------------------------------------------
# Invoices CRUD + Refunds + Payments
# ---------------------------------------------------------------------------

@app.get("/api/invoices")
def list_invoices(
    search: str = "",
    status: str = "",
    payment_method: str = "",
    date_from: str = "",
    date_to: str = "",
) -> list[dict[str, Any]]:
    query = """
        SELECT i.*,
               (SELECT COUNT(*) FROM invoice_items ii WHERE ii.invoice_id = i.id) AS items_count
        FROM invoices i
        WHERE 1=1
    """
    params: list[Any] = []
    if search.strip():
        like = f"%{search.strip()}%"
        query += " AND (i.invoice_number LIKE ? OR i.customer_name LIKE ? OR i.notes LIKE ?)"
        params.extend([like, like, like])
    if status.strip():
        query += " AND i.status = ?"
        params.append(status.strip())
    if payment_method.strip():
        query += " AND i.payment_method = ?"
        params.append(payment_method.strip())
    if date_from.strip():
        query += " AND substr(i.created_at, 1, 10) >= ?"
        params.append(date_from.strip())
    if date_to.strip():
        query += " AND substr(i.created_at, 1, 10) <= ?"
        params.append(date_to.strip())
    query += " ORDER BY i.id DESC"
    with db_session() as conn:
        rows = conn.execute(query, params).fetchall()
        return [dict(r) for r in rows]


@app.get("/api/invoices/{invoice_id}")
def get_invoice(invoice_id: int) -> dict[str, Any]:
    with db_session() as conn:
        inv = _invoice_with_items(conn, invoice_id)
        if not inv:
            raise HTTPException(status_code=404, detail="الفاتورة غير موجودة")
        return inv


@app.post("/api/invoices", status_code=201)
def create_invoice(body: InvoiceIn) -> dict[str, Any]:
    ts = now_iso()
    with db_session() as conn:
        settings = get_settings_map(conn)
        prefix = settings.get("invoice_prefix", "INV").strip() or "INV"
        inv_number = next_invoice_number(conn, prefix)

        customer_name = body.customer_name.strip() or "عميل نقدي"
        customer_id = body.customer_id
        if customer_id is not None:
            cust = conn.execute("SELECT name FROM customers WHERE id = ?", (customer_id,)).fetchone()
            if not cust:
                raise HTTPException(status_code=404, detail="العميل المختار غير موجود")
            customer_name = cust["name"]

        resolved_items: list[dict[str, Any]] = []
        subtotal = 0.0
        taxable_subtotal = 0.0

        for item in body.items:
            prod = conn.execute(
                "SELECT * FROM products WHERE id = ? AND is_active = 1", (item.product_id,)
            ).fetchone()
            if not prod:
                raise HTTPException(status_code=404, detail=f"المنتج رقم {item.product_id} غير موجود")
            if prod["stock_qty"] + 1e-9 < item.quantity:
                raise HTTPException(
                    status_code=400,
                    detail=f"المخزون غير كافٍ للمنتج «{prod['name']}» (المتاح: {prod['stock_qty']})",
                )
            unit_price = round(
                float(item.unit_price if item.unit_price is not None else prod["sale_price"]), 2
            )
            gross = unit_price * item.quantity
            line_disc = min(round(item.discount_amount, 2), gross)
            line_total = round(gross - line_disc, 2)
            subtotal += line_total
            if not prod["tax_exempt"]:
                taxable_subtotal += line_total
            resolved_items.append(
                {
                    "product_id": prod["id"],
                    "product_name": prod["name"],
                    "product_sku": prod["sku"],
                    "qr_code": prod["qr_code"],
                    "unit": prod["unit"],
                    "quantity": item.quantity,
                    "unit_price": unit_price,
                    "cost_price": prod["cost_price"],
                    "discount_amount": line_disc,
                    "tax_exempt": prod["tax_exempt"],
                    "line_total": line_total,
                }
            )

        subtotal = round(subtotal, 2)
        if body.discount_type == "percent":
            pct = min(100.0, body.discount_value)
            discount_amount = round(subtotal * (pct / 100.0), 2)
        else:
            discount_amount = round(min(body.discount_value, subtotal), 2)

        tax_enabled = (
            body.apply_tax
            if body.apply_tax is not None
            else (settings.get("tax_enabled", "1") == "1")
        )
        tax_rate = float(settings.get("tax_rate", "14")) if tax_enabled else 0.0
        discount_ratio = (subtotal - discount_amount) / subtotal if subtotal > 0 else 1.0
        tax_amount = round(taxable_subtotal * discount_ratio * (tax_rate / 100.0), 2)
        total = round(max(0.0, subtotal - discount_amount + tax_amount), 2)

        if body.paid_amount is None:
            paid_amount = 0.0 if body.payment_method == "credit" else total
        else:
            paid_amount = round(body.paid_amount, 2)

        change_amount = round(max(0.0, paid_amount - total), 2)
        effective_paid = min(paid_amount, total)
        if effective_paid + 0.009 >= total:
            status = "paid"
        elif effective_paid > 0:
            status = "partial"
        else:
            status = "unpaid"

        qr_payload, qr_tlv = build_invoice_qr_strings(
            invoice_number=inv_number,
            seller_name=settings["store_name"],
            tax_number=settings["tax_number"],
            timestamp_iso=ts,
            total_amount=total,
            vat_amount=tax_amount,
            qr_mode=settings.get("qr_mode", "json"),
        )

        cur = conn.execute(
            """
            INSERT INTO invoices
            (invoice_number, qr_payload, qr_tlv, customer_id, customer_name, subtotal,
             discount_type, discount_value, discount_amount, tax_rate, tax_amount,
             total, paid_amount, change_amount, payment_method, status, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                inv_number,
                qr_payload,
                qr_tlv,
                customer_id,
                customer_name,
                subtotal,
                body.discount_type,
                round(body.discount_value, 2),
                discount_amount,
                tax_rate,
                tax_amount,
                total,
                effective_paid,
                change_amount,
                body.payment_method,
                status,
                body.notes.strip(),
                ts,
            ),
        )
        inv_id = int(cur.lastrowid)

        for r in resolved_items:
            conn.execute(
                """
                INSERT INTO invoice_items
                (invoice_id, product_id, product_name, product_sku, qr_code, unit,
                 quantity, unit_price, cost_price, discount_amount, tax_exempt, line_total)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    inv_id,
                    r["product_id"],
                    r["product_name"],
                    r["product_sku"],
                    r["qr_code"],
                    r["unit"],
                    r["quantity"],
                    r["unit_price"],
                    r["cost_price"],
                    r["discount_amount"],
                    r["tax_exempt"],
                    r["line_total"],
                ),
            )
            conn.execute(
                "UPDATE products SET stock_qty = stock_qty - ?, updated_at = ? WHERE id = ?",
                (r["quantity"], ts, r["product_id"]),
            )
            conn.execute(
                """
                INSERT INTO stock_movements (product_id, change_qty, reason, reference, notes, created_at)
                VALUES (?, ?, 'sale', ?, 'خصم تلقائي عند إصدار فاتورة', ?)
                """,
                (r["product_id"], -r["quantity"], inv_number, ts),
            )

        return _invoice_with_items(conn, inv_id)


@app.post("/api/invoices/{invoice_id}/refund")
def refund_invoice(invoice_id: int) -> dict[str, Any]:
    ts = now_iso()
    with db_session() as conn:
        inv = conn.execute("SELECT * FROM invoices WHERE id = ?", (invoice_id,)).fetchone()
        if not inv:
            raise HTTPException(status_code=404, detail="الفاتورة غير موجودة")
        if inv["status"] == "refunded":
            raise HTTPException(status_code=400, detail="هذه الفاتورة مرتجعة بالفعل")
        items = conn.execute(
            "SELECT * FROM invoice_items WHERE invoice_id = ?", (invoice_id,)
        ).fetchall()
        for item in items:
            if item["product_id"]:
                conn.execute(
                    "UPDATE products SET stock_qty = stock_qty + ?, updated_at = ? WHERE id = ?",
                    (item["quantity"], ts, item["product_id"]),
                )
                conn.execute(
                    """
                    INSERT INTO stock_movements (product_id, change_qty, reason, reference, notes, created_at)
                    VALUES (?, ?, 'refund', ?, 'استرجاع كمية لمرتجع فاتورة', ?)
                    """,
                    (item["product_id"], item["quantity"], inv["invoice_number"], ts),
                )
        conn.execute(
            "UPDATE invoices SET status = 'refunded', notes = ? WHERE id = ?",
            ((inv["notes"] + " | تم عمل مرتجع وإعادة المخزون").strip(" |"), invoice_id),
        )
        return _invoice_with_items(conn, invoice_id)


@app.post("/api/invoices/{invoice_id}/pay")
def add_invoice_payment(invoice_id: int, body: PaymentUpdateIn) -> dict[str, Any]:
    with db_session() as conn:
        inv = conn.execute("SELECT * FROM invoices WHERE id = ?", (invoice_id,)).fetchone()
        if not inv:
            raise HTTPException(status_code=404, detail="الفاتورة غير موجودة")
        if inv["status"] == "refunded":
            raise HTTPException(status_code=400, detail="لا يمكن تحصيل فاتورة مرتجعة")
        new_paid = min(inv["total"], round(inv["paid_amount"] + body.amount, 2))
        status = "paid" if new_paid + 0.009 >= inv["total"] else "partial"
        pay_method = body.payment_method or inv["payment_method"]
        conn.execute(
            "UPDATE invoices SET paid_amount = ?, status = ?, payment_method = ? WHERE id = ?",
            (new_paid, status, pay_method, invoice_id),
        )
        return _invoice_with_items(conn, invoice_id)


# ---------------------------------------------------------------------------
# QR Rendering Endpoints (100% Offline Vector SVG / PNG)
# ---------------------------------------------------------------------------

@app.get("/api/qr/svg")
def qr_svg_endpoint(data: str = Query(..., min_length=1, max_length=1500)) -> Response:
    svg = generate_qr_svg(data, border=2, fill_color="#0f172a")
    return Response(content=svg, media_type="image/svg+xml")


@app.get("/api/qr/png")
def qr_png_endpoint(data: str = Query(..., min_length=1, max_length=1500)) -> Response:
    png = generate_qr_png_bytes(data, box_size=8, border=2)
    return Response(content=png, media_type="image/png")


@app.get("/api/products/{product_id}/qr.svg")
def product_qr_svg(product_id: int) -> Response:
    with db_session() as conn:
        prod = conn.execute("SELECT qr_code FROM products WHERE id = ?", (product_id,)).fetchone()
        if not prod:
            raise HTTPException(status_code=404, detail="المنتج غير موجود")
        svg = generate_qr_svg(prod["qr_code"], border=1, fill_color="#0f172a")
        return Response(content=svg, media_type="image/svg+xml")


@app.get("/api/invoices/{invoice_id}/qr.svg")
def invoice_qr_svg(invoice_id: int, mode: str = "default") -> Response:
    with db_session() as conn:
        inv = conn.execute(
            "SELECT invoice_number, qr_payload, qr_tlv FROM invoices WHERE id = ?", (invoice_id,)
        ).fetchone()
        if not inv:
            raise HTTPException(status_code=404, detail="الفاتورة غير موجودة")
        if mode == "tlv":
            data = inv["qr_tlv"]
        elif mode == "compact":
            data = inv["invoice_number"]
        else:
            data = inv["qr_payload"]
        svg = generate_qr_svg(data, border=2, fill_color="#0f172a")
        return Response(content=svg, media_type="image/svg+xml")


# ---------------------------------------------------------------------------
# Reports & CSV Export
# ---------------------------------------------------------------------------

@app.get("/api/reports/summary")
def reports_summary(date_from: str = "", date_to: str = "") -> dict[str, Any]:
    cond = "WHERE i.status != 'refunded'"
    params: list[Any] = []
    if date_from.strip():
        cond += " AND substr(i.created_at, 1, 10) >= ?"
        params.append(date_from.strip())
    if date_to.strip():
        cond += " AND substr(i.created_at, 1, 10) <= ?"
        params.append(date_to.strip())

    with db_session() as conn:
        totals = conn.execute(
            f"""
            SELECT COUNT(*) AS invoice_count,
                   COALESCE(SUM(i.subtotal), 0) AS subtotal,
                   COALESCE(SUM(i.discount_amount), 0) AS discounts,
                   COALESCE(SUM(i.tax_amount), 0) AS tax_collected,
                   COALESCE(SUM(i.total), 0) AS net_sales,
                   COALESCE(SUM(i.paid_amount), 0) AS total_paid,
                   COALESCE(SUM(i.total - i.paid_amount), 0) AS total_due
            FROM invoices i {cond}
            """,
            params,
        ).fetchone()

        profit = conn.execute(
            f"""
            SELECT COALESCE(SUM(ii.cost_price * ii.quantity), 0) AS cogs,
                   COALESCE(SUM((ii.unit_price - ii.cost_price) * ii.quantity - ii.discount_amount), 0) AS gross_profit,
                   COALESCE(SUM(ii.quantity), 0) AS units_sold
            FROM invoice_items ii
            JOIN invoices i ON i.id = ii.invoice_id
            {cond}
            """,
            params,
        ).fetchone()

        refunded_row = conn.execute(
            "SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS amount FROM invoices WHERE status = 'refunded'"
        ).fetchone()

        by_payment = conn.execute(
            f"""
            SELECT i.payment_method, COUNT(*) AS cnt, COALESCE(SUM(i.total), 0) AS amount
            FROM invoices i {cond}
            GROUP BY i.payment_method
            ORDER BY amount DESC
            """,
            params,
        ).fetchall()

        top_products = conn.execute(
            f"""
            SELECT ii.product_name, ii.product_sku, ii.qr_code,
                   SUM(ii.quantity) AS qty_sold,
                   SUM(ii.line_total) AS revenue,
                   SUM((ii.unit_price - ii.cost_price) * ii.quantity - ii.discount_amount) AS profit
            FROM invoice_items ii
            JOIN invoices i ON i.id = ii.invoice_id
            {cond}
            GROUP BY ii.product_name, ii.product_sku, ii.qr_code
            ORDER BY revenue DESC
            LIMIT 10
            """,
            params,
        ).fetchall()

        daily = conn.execute(
            f"""
            SELECT substr(i.created_at, 1, 10) AS day,
                   COUNT(*) AS cnt,
                   COALESCE(SUM(i.total), 0) AS revenue
            FROM invoices i {cond}
            GROUP BY day
            ORDER BY day ASC
            """,
            params,
        ).fetchall()

    return {
        "totals": {
            "invoice_count": totals["invoice_count"],
            "subtotal": round(totals["subtotal"], 2),
            "discounts": round(totals["discounts"], 2),
            "tax_collected": round(totals["tax_collected"], 2),
            "net_sales": round(totals["net_sales"], 2),
            "total_paid": round(totals["total_paid"], 2),
            "total_due": round(max(0.0, totals["total_due"]), 2),
            "cogs": round(profit["cogs"], 2),
            "gross_profit": round(profit["gross_profit"], 2),
            "units_sold": round(profit["units_sold"], 2),
            "refunded_count": refunded_row["cnt"],
            "refunded_amount": round(refunded_row["amount"], 2),
        },
        "by_payment": [dict(r) for r in by_payment],
        "top_products": [dict(r) for r in top_products],
        "daily": [dict(r) for r in daily],
    }


@app.get("/api/reports/export.csv")
def export_invoices_csv(date_from: str = "", date_to: str = "") -> StreamingResponse:
    cond = "WHERE 1=1"
    params: list[Any] = []
    if date_from.strip():
        cond += " AND substr(created_at, 1, 10) >= ?"
        params.append(date_from.strip())
    if date_to.strip():
        cond += " AND substr(created_at, 1, 10) <= ?"
        params.append(date_to.strip())

    with db_session() as conn:
        rows = conn.execute(
            f"SELECT * FROM invoices {cond} ORDER BY id DESC", params
        ).fetchall()

    buf = io.StringIO()
    # UTF-8 BOM so Excel displays Arabic properly
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(
        [
            "رقم الفاتورة",
            "التاريخ",
            "العميل",
            "المجموع الفرعي",
            "الخصم",
            "الضريبة",
            "الإجمالي",
            "المدفوع",
            "طريقة الدفع",
            "الحالة",
            "ملاحظات",
        ]
    )
    for r in rows:
        writer.writerow(
            [
                r["invoice_number"],
                r["created_at"],
                r["customer_name"],
                r["subtotal"],
                r["discount_amount"],
                r["tax_amount"],
                r["total"],
                r["paid_amount"],
                r["payment_method"],
                r["status"],
                r["notes"],
            ]
        )
    buf.seek(0)
    filename = f"fawateery-invoices-{datetime.now().strftime('%Y%m%d')}.csv"
    return StreamingResponse(
        iter([buf.getvalue().encode("utf-8")]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# Offline SQLite Backup & Restore
# ---------------------------------------------------------------------------

@app.get("/api/backup/download")
def download_sqlite_backup() -> Response:
    """Create a consistent snapshot using SQLite online backup API."""
    if not DB_PATH.exists():
        raise HTTPException(status_code=404, detail="ملف قاعدة البيانات غير موجود")
    tmp_fd, tmp_path = tempfile.mkstemp(suffix=".db")
    os.close(tmp_fd)
    try:
        src = sqlite3.connect(str(DB_PATH))
        dst = sqlite3.connect(tmp_path)
        src.backup(dst)
        dst.close()
        src.close()
        data = Path(tmp_path).read_bytes()
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
    filename = f"fawateery-backup-{datetime.now().strftime('%Y%m%d-%H%M')}.db"
    return Response(
        content=data,
        media_type="application/x-sqlite3",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/backup/restore")
async def restore_sqlite_backup(file: UploadFile = File(...)) -> dict[str, Any]:
    raw = await file.read()
    if len(raw) < 100 or not raw.startswith(b"SQLite format 3\x00"):
        raise HTTPException(status_code=400, detail="الملف المرفوع ليس قاعدة بيانات SQLite صالحة")
    tmp_fd, tmp_path = tempfile.mkstemp(suffix=".db")
    os.close(tmp_fd)
    try:
        Path(tmp_path).write_bytes(raw)
        test_conn = sqlite3.connect(tmp_path)
        tables = {
            r[0]
            for r in test_conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        required = {"settings", "products", "invoices", "invoice_items", "customers"}
        if not required.issubset(tables):
            test_conn.close()
            raise HTTPException(status_code=400, detail="ملف القاعدة لا يحتوي على جداول فاتورتي المطلوبة")
        # Restore cleanly into active DB using backup API
        dst = sqlite3.connect(str(DB_PATH))
        test_conn.backup(dst)
        dst.close()
        test_conn.close()
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
    return {"ok": True, "message": "تم استعادة النسخة الاحتياطية بنجاح"}


@app.post("/api/backup/reset-demo")
def api_reset_demo() -> dict[str, Any]:
    reset_database_with_demo()
    return {"ok": True, "message": "تمت إعادة تهيئة قاعدة البيانات بالبيانات التجريبية بنجاح"}
