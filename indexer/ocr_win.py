# Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
"""Texterkennung über die in Windows eingebaute OCR (Windows.Media.Ocr).

Kostenlos, offline, nutzt die installierten OCR-Sprachen (hier de-DE).
Funktioniert nur unter Windows; auf anderen Systemen liefert available() False.
"""
import asyncio
import io

try:
    from winrt.windows.media.ocr import OcrEngine
    from winrt.windows.globalization import Language
    from winrt.windows.graphics.imaging import BitmapDecoder
    from winrt.windows.storage.streams import InMemoryRandomAccessStream, DataWriter
    _OK = True
except Exception:  # pragma: no cover
    _OK = False

_engine = None


def available():
    return _OK and _get_engine() is not None


def _get_engine():
    global _engine
    if _engine is None and _OK:
        for tag in ("de-DE", "de-AT", "en-US"):
            try:
                lang = Language(tag)
                if OcrEngine.is_language_supported(lang):
                    _engine = OcrEngine.try_create_from_language(lang)
                    break
            except Exception:
                pass
        if _engine is None:
            _engine = OcrEngine.try_create_from_user_profile_languages()
    return _engine


async def _ocr_png(png_bytes):
    stream = InMemoryRandomAccessStream()
    writer = DataWriter(stream)
    writer.write_bytes(png_bytes)
    await writer.store_async()
    await writer.flush_async()
    writer.detach_stream()
    stream.seek(0)
    decoder = await BitmapDecoder.create_async(stream)
    bmp = await decoder.get_software_bitmap_async()
    result = await _get_engine().recognize_async(bmp)
    lines = []
    for line in result.lines:
        rs = [w.bounding_rect for w in line.words]
        if not rs:
            continue
        x0 = min(r.x for r in rs)
        y0 = min(r.y for r in rs)
        x1 = max(r.x + r.width for r in rs)
        y1 = max(r.y + r.height for r in rs)
        lines.append((line.text, x0, y0, x1 - x0, y1 - y0))
    return lines


def ocr_lines(img):
    """OCR mit Position: Liste von (text, x, y, breite, höhe) im Koordinatensystem des Bildes."""
    eng = _get_engine()
    if eng is None:
        return []
    maxdim = min(OcrEngine.max_image_dimension, 4000)
    img = img.convert("RGB")
    w, h = img.size
    scale = min(1.0, maxdim / max(w, h))
    if scale < 1.0:
        img = img.resize((int(w * scale), int(h * scale)))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    try:
        lines = asyncio.run(_ocr_png(buf.getvalue()))
    except Exception:
        return []
    return [(t, x / scale, y / scale, bw / scale, bh / scale) for t, x, y, bw, bh in lines]


def ocr_pil(img):
    """OCR eines PIL-Bildes, gibt Text zurück ('' bei Fehler)."""
    return "\n".join(l[0] for l in ocr_lines(img))
