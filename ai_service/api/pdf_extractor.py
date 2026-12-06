"""In-memory PDF validation and text extraction for RoleSpring resume uploads."""

from __future__ import annotations

import io
import re
from pathlib import Path
from typing import Any

from pypdf import PdfReader
from pypdf.errors import FileNotDecryptedError, PdfReadError, PdfStreamError

from .config import DEFAULT_MAX_PDF_BYTES, DEFAULT_MAX_PDF_PAGES

DEFAULT_MAX_EXTRACTED_CHARS = 100_000
PDF_MAGIC_PREFIX = b"%PDF-"


class PdfPayloadTooLargeError(ValueError):
    """Raised when an uploaded PDF exceeds the configured byte size limit."""

    def __init__(self, message: str, *, max_bytes: int) -> None:
        super().__init__(message)
        self.max_bytes = max_bytes


class PdfValidationError(ValueError):
    """Raised when an uploaded PDF fails structural, security, or text validation."""

    def __init__(self, message: str, *, error_code: str = "pdf_invalid") -> None:
        super().__init__(message)
        self.error_code = error_code


def sanitize_pdf_filename(filename: str | None) -> str:
    """Return a clean display filename without directory components or control chars."""
    if not filename:
        return "resume.pdf"
    base = Path(filename.strip()).name
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", "", base).strip()
    return cleaned or "resume.pdf"


def normalize_extracted_pdf_text(text: str) -> str:
    """Normalize extracted PDF text while preserving line breaks and bullet structure."""
    if not text:
        return ""
    cleaned = text.replace("\x00", "")
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")
    # Remove trailing horizontal whitespace per line while preserving indentation/newlines.
    lines = [re.sub(r"[ \t]+$", "", line) for line in cleaned.split("\n")]
    joined = "\n".join(lines)
    # Collapse excessive vertical gaps (3+ blank lines) to a single blank line.
    joined = re.sub(r"\n{3,}", "\n\n", joined)
    return joined.strip()


def format_mb_label(byte_limit: int) -> str:
    mb = byte_limit / (1024 * 1024)
    if mb >= 1 and float(mb).is_integer():
        return f"{int(mb)} MB"
    if mb >= 1:
        return f"{mb:.1f} MB"
    kb = max(1, round(byte_limit / 1024))
    return f"{kb} KB"


def extract_text_from_pdf_bytes(
    raw_bytes: bytes,
    *,
    filename: str | None = None,
    max_bytes: int = DEFAULT_MAX_PDF_BYTES,
    max_pages: int = DEFAULT_MAX_PDF_PAGES,
    max_chars: int = DEFAULT_MAX_EXTRACTED_CHARS,
) -> dict[str, Any]:
    """Validate raw PDF bytes in memory and extract clean selectable text."""
    safe_name = sanitize_pdf_filename(filename)

    if not isinstance(raw_bytes, (bytes, bytearray)) or len(raw_bytes) == 0:
        raise PdfValidationError(
            "Uploaded PDF file is empty.",
            error_code="pdf_empty_file",
        )

    raw_bytes = bytes(raw_bytes)
    file_size = len(raw_bytes)

    if file_size > max_bytes:
        raise PdfPayloadTooLargeError(
            f"PDF file exceeds the maximum allowed size of {format_mb_label(max_bytes)}.",
            max_bytes=max_bytes,
        )

    # Validate actual PDF binary signature instead of trusting filename or MIME type.
    if PDF_MAGIC_PREFIX not in raw_bytes[:1024]:
        raise PdfValidationError(
            "Invalid file content. Please upload a genuine PDF document.",
            error_code="pdf_invalid_signature",
        )

    try:
        reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
    except FileNotDecryptedError as exc:
        raise PdfValidationError(
            "This PDF is encrypted or password-protected. Please upload an unlocked PDF or paste your resume text manually.",
            error_code="pdf_encrypted",
        ) from exc
    except (PdfReadError, PdfStreamError, ValueError, OSError, EOFError) as exc:
        raise PdfValidationError(
            "Could not parse this PDF file. It may be corrupted or malformed.",
            error_code="pdf_malformed",
        ) from exc
    except Exception as exc:
        raise PdfValidationError(
            "Unsupported or unreadable PDF file.",
            error_code="pdf_unreadable",
        ) from exc

    if getattr(reader, "is_encrypted", False):
        raise PdfValidationError(
            "This PDF is encrypted or password-protected. Please upload an unlocked PDF or paste your resume text manually.",
            error_code="pdf_encrypted",
        )

    try:
        pages = reader.pages
        page_count = len(pages)
    except FileNotDecryptedError as exc:
        raise PdfValidationError(
            "This PDF is encrypted or password-protected. Please upload an unlocked PDF or paste your resume text manually.",
            error_code="pdf_encrypted",
        ) from exc
    except Exception as exc:
        raise PdfValidationError(
            "Could not read pages from this PDF file. It may be corrupted or malformed.",
            error_code="pdf_malformed",
        ) from exc

    if page_count == 0:
        raise PdfValidationError(
            "The uploaded PDF contains zero pages.",
            error_code="pdf_empty_pages",
        )

    if page_count > max_pages:
        raise PdfValidationError(
            f"PDF has {page_count} pages, exceeding the maximum limit of {max_pages} pages for resumes.",
            error_code="pdf_too_many_pages",
        )

    page_texts: list[str] = []
    for page in pages:
        try:
            raw_page_text = page.extract_text() or ""
        except FileNotDecryptedError as exc:
            raise PdfValidationError(
                "This PDF is encrypted or password-protected. Please upload an unlocked PDF or paste your resume text manually.",
                error_code="pdf_encrypted",
            ) from exc
        except Exception as exc:
            raise PdfValidationError(
                "Failed to extract text from one or more PDF pages. The file may use unsupported encoding or be corrupted.",
                error_code="pdf_extraction_failed",
            ) from exc

        normalized_page = normalize_extracted_pdf_text(raw_page_text)
        if normalized_page:
            page_texts.append(normalized_page)

    combined_text = normalize_extracted_pdf_text("\n\n".join(page_texts))
    if not combined_text:
        raise PdfValidationError(
            "No selectable text could be extracted from this PDF. Scanned or image-only PDFs are not supported yet — please paste your resume text manually.",
            error_code="pdf_no_text",
        )

    truncated = False
    if len(combined_text) > max_chars:
        combined_text = combined_text[:max_chars].rstrip()
        truncated = True

    return {
        "filename": safe_name,
        "file_size_bytes": file_size,
        "page_count": page_count,
        "character_count": len(combined_text),
        "extracted_text": combined_text,
        "truncated": truncated,
    }
