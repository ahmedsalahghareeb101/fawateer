"""QR code generation and TLV/JSON e-invoice payload utilities (100% offline)."""

from __future__ import annotations

import base64
import io
import json
import re
from typing import Any

import qrcode
import qrcode.image.svg


def _tlv_entry(tag: int, value: str) -> bytes:
    encoded = value.encode("utf-8")
    return bytes([tag, len(encoded)]) + encoded


def encode_tlv_base64(
    seller_name: str,
    tax_number: str,
    timestamp_iso: str,
    total_amount: float,
    vat_amount: float,
) -> str:
    """Encode standard 5-tag TLV Base64 payload used by Arabic e-invoice QR readers."""
    payload = b"".join(
        [
            _tlv_entry(1, (seller_name or "المتجر")[:80]),
            _tlv_entry(2, (tax_number or "000-000-000")[:40]),
            _tlv_entry(3, timestamp_iso),
            _tlv_entry(4, f"{float(total_amount):.2f}"),
            _tlv_entry(5, f"{float(vat_amount):.2f}"),
        ]
    )
    return base64.b64encode(payload).decode("ascii")


def decode_tlv_base64(b64_value: str) -> dict[str, str] | None:
    """Attempt to decode a standard TLV Base64 QR string."""
    try:
        cleaned = b64_value.strip()
        if len(cleaned) < 8 or not re.fullmatch(r"[A-Za-z0-9+/=]+", cleaned):
            return None
        raw = base64.b64decode(cleaned, validate=True)
        idx = 0
        fields: dict[int, str] = {}
        while idx + 2 <= len(raw):
            tag = raw[idx]
            length = raw[idx + 1]
            idx += 2
            if idx + length > len(raw):
                return None
            fields[tag] = raw[idx : idx + length].decode("utf-8")
            idx += length
        if idx != len(raw) or 1 not in fields or 4 not in fields:
            return None
        return {
            "seller_name": fields.get(1, ""),
            "tax_number": fields.get(2, ""),
            "timestamp": fields.get(3, ""),
            "total": fields.get(4, ""),
            "vat": fields.get(5, ""),
        }
    except Exception:
        return None


def build_invoice_qr_strings(
    invoice_number: str,
    seller_name: str,
    tax_number: str,
    timestamp_iso: str,
    total_amount: float,
    vat_amount: float,
    qr_mode: str = "json",
) -> tuple[str, str]:
    """Return (qr_payload, qr_tlv) for an invoice."""
    tlv = encode_tlv_base64(
        seller_name=seller_name,
        tax_number=tax_number,
        timestamp_iso=timestamp_iso,
        total_amount=total_amount,
        vat_amount=vat_amount,
    )
    if qr_mode == "tlv":
        return tlv, tlv
    if qr_mode == "compact":
        return invoice_number, tlv
    # Default "json": human-readable & scanner-friendly structured payload
    compact_json = json.dumps(
        {
            "t": "INV",
            "n": invoice_number,
            "s": seller_name,
            "tax": tax_number,
            "d": timestamp_iso,
            "tot": round(float(total_amount), 2),
            "vat": round(float(vat_amount), 2),
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return compact_json, tlv


def parse_scanned_code(raw_code: str) -> dict[str, Any]:
    """Normalize input coming from a USB/Bluetooth QR scanner or manual entry."""
    code = (raw_code or "").strip()
    if not code:
        return {"kind": "empty", "value": ""}

    # JSON invoice or product payload
    if code.startswith("{") and code.endswith("}"):
        try:
            obj = json.loads(code)
            if isinstance(obj, dict):
                if obj.get("t") == "INV" and obj.get("n"):
                    return {"kind": "invoice", "value": str(obj["n"]), "meta": obj}
                if obj.get("invoice_number"):
                    return {
                        "kind": "invoice",
                        "value": str(obj["invoice_number"]),
                        "meta": obj,
                    }
                if obj.get("sku") or obj.get("qr_code"):
                    return {
                        "kind": "product",
                        "value": str(obj.get("qr_code") or obj.get("sku")),
                        "meta": obj,
                    }
        except Exception:
            pass

    # Base64 TLV e-invoice QR
    tlv = decode_tlv_base64(code)
    if tlv:
        return {"kind": "tlv", "value": code, "meta": tlv}

    # Direct invoice code (e.g. INV-2026-0001)
    if re.match(r"^[A-Z]{2,6}-\d{4}-\d{3,6}$", code.upper()):
        return {"kind": "maybe_invoice", "value": code.upper(), "raw": code}

    return {"kind": "lookup", "value": code}


def generate_qr_svg(
    data: str,
    border: int = 2,
    fill_color: str = "#0f172a",
) -> str:
    """Generate a crisp, self-contained inline SVG QR code."""
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=10,
        border=border,
    )
    qr.add_data(data)
    qr.make(fit=True)
    img = qr.make_image(image_factory=qrcode.image.svg.SvgPathImage)
    raw_svg = img.to_string().decode("utf-8")

    # Strip XML declaration for clean inline embedding and ensure fill color
    raw_svg = re.sub(r"<\?xml[^?]*\?>\s*", "", raw_svg).strip()
    if fill_color and fill_color != "#000000":
        raw_svg = raw_svg.replace('fill="#000000"', f'fill="{fill_color}"')
        raw_svg = raw_svg.replace("fill:#000000", f"fill:{fill_color}")
    # Ensure white background rect so QR scanners read reliably on any surface
    if "<rect" not in raw_svg:
        match = re.search(r'viewBox="([^"]+)"', raw_svg)
        if match:
            parts = match.group(1).split()
            if len(parts) == 4:
                bg = (
                    f'<rect x="{parts[0]}" y="{parts[1]}" '
                    f'width="{parts[2]}" height="{parts[3]}" fill="#FFFFFF"/>'
                )
                raw_svg = re.sub(r"(<svg[^>]*>)", rf"\1{bg}", raw_svg, count=1)
    return raw_svg


def generate_qr_png_bytes(data: str, box_size: int = 10, border: int = 2) -> bytes:
    """Generate a PNG QR code image in memory."""
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=box_size,
        border=border,
    )
    qr.add_data(data)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0f172a", back_color="#ffffff")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
