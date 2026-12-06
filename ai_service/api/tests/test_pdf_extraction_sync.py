"""Synchronous unit and service integration tests for PDF resume extraction.

Avoids FastAPI TestClient/AnyIO (which hangs on Windows sandbox socketpair).
"""

from __future__ import annotations

import io
import os
import sys
from pathlib import Path

from pypdf import PdfWriter
from pypdf.generic import (
    DecodedStreamObject,
    DictionaryObject,
    NameObject,
)

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ai_service.api.config import Settings
from ai_service.api.pdf_extractor import (
    PdfPayloadTooLargeError,
    PdfValidationError,
    extract_text_from_pdf_bytes,
)
from ai_service.api.services import AIServiceState


def _escape_pdf_text(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _build_text_pdf_bytes(pages_lines: list[list[str]], *, encrypt_password: str | None = None) -> bytes:
    """Create a valid in-memory PDF with selectable Helvetica text streams."""
    writer = PdfWriter()
    font_dict = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        }
    )

    for lines in pages_lines:
        page = writer.add_blank_page(width=612, height=792)
        resources = DictionaryObject(
            {
                NameObject("/Font"): DictionaryObject({NameObject("/F1"): font_dict}),
            }
        )
        page[NameObject("/Resources")] = resources

        stream_cmds = ["BT", "/F1 12 Tf", "72 720 Td", "16 TL"]
        for idx, line in enumerate(lines):
            escaped = _escape_pdf_text(line)
            if idx == 0:
                stream_cmds.append(f"({escaped}) Tj")
            else:
                stream_cmds.append(f"T* ({escaped}) Tj")
        stream_cmds.append("ET")

        stream = DecodedStreamObject()
        stream.set_data("\n".join(stream_cmds).encode("latin-1"))
        page[NameObject("/Contents")] = writer._add_object(stream)

    if encrypt_password:
        writer.encrypt(encrypt_password)

    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def test_extract_text_from_valid_multipage_pdf() -> None:
    pdf_bytes = _build_text_pdf_bytes(
        [
            ["Senior Software Engineer", "Skills: Python, SQL, React, TypeScript"],
            ["Built REST APIs with FastAPI and Docker."],
        ]
    )

    result = extract_text_from_pdf_bytes(pdf_bytes, filename="C:\\fakepath\\candidate_resume.pdf")
    assert result["filename"] == "candidate_resume.pdf"
    assert result["file_size_bytes"] == len(pdf_bytes)
    assert result["page_count"] == 2
    assert result["truncated"] is False
    assert "Senior Software Engineer" in result["extracted_text"]
    assert "Python, SQL, React, TypeScript" in result["extracted_text"]
    assert "Built REST APIs with FastAPI and Docker." in result["extracted_text"]
    assert result["character_count"] == len(result["extracted_text"])


def test_pdf_validation_rejects_empty_non_pdf_malformed_encrypted_and_scanned_files() -> None:
    # 1. Empty payload
    try:
        extract_text_from_pdf_bytes(b"", filename="empty.pdf")
        raise AssertionError("Expected PdfValidationError for empty file")
    except PdfValidationError as exc:
        assert exc.error_code == "pdf_empty_file"

    # 2. Non-PDF content disguised with .pdf filename
    try:
        extract_text_from_pdf_bytes(b"Plain text masquerading as PDF", filename="fake.pdf")
        raise AssertionError("Expected PdfValidationError for non-PDF signature")
    except PdfValidationError as exc:
        assert exc.error_code == "pdf_invalid_signature"

    # 3. Corrupted / malformed PDF bytes with %PDF- prefix
    try:
        extract_text_from_pdf_bytes(b"%PDF-1.4\ncorrupted-object-stream-%%%EOF", filename="broken.pdf")
        raise AssertionError("Expected PdfValidationError for malformed PDF")
    except PdfValidationError as exc:
        assert exc.error_code in {"pdf_malformed", "pdf_unreadable", "pdf_empty_pages"}

    # 4. Encrypted / password-protected PDF
    encrypted_bytes = _build_text_pdf_bytes([["Python SQL"]], encrypt_password="secret-password")
    try:
        extract_text_from_pdf_bytes(encrypted_bytes, filename="locked.pdf")
        raise AssertionError("Expected PdfValidationError for encrypted PDF")
    except PdfValidationError as exc:
        assert exc.error_code == "pdf_encrypted"

    # 5. Scanned / image-only PDF (valid page with zero selectable text)
    blank_pdf_bytes = _build_text_pdf_bytes([[]])
    try:
        extract_text_from_pdf_bytes(blank_pdf_bytes, filename="scanned.pdf")
        raise AssertionError("Expected PdfValidationError for textless PDF")
    except PdfValidationError as exc:
        assert exc.error_code == "pdf_no_text"


def test_pdf_size_and_page_limits_are_enforced() -> None:
    pdf_bytes = _build_text_pdf_bytes([["Page 1 Python"], ["Page 2 SQL"], ["Page 3 React"]])

    # Byte size limit
    try:
        extract_text_from_pdf_bytes(pdf_bytes, filename="large.pdf", max_bytes=len(pdf_bytes) - 1)
        raise AssertionError("Expected PdfPayloadTooLargeError")
    except PdfPayloadTooLargeError as exc:
        assert exc.max_bytes == len(pdf_bytes) - 1

    # Page limit
    try:
        extract_text_from_pdf_bytes(pdf_bytes, filename="long.pdf", max_pages=2)
        raise AssertionError("Expected PdfValidationError for exceeding page limit")
    except PdfValidationError as exc:
        assert exc.error_code == "pdf_too_many_pages"


def test_settings_env_overrides_and_end_to_end_ai_service_pipeline() -> None:
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    prev_bytes = os.environ.get("ROLESPRING_MAX_PDF_BYTES")
    prev_pages = os.environ.get("ROLESPRING_MAX_PDF_PAGES")

    try:
        os.environ["ROLESPRING_MAX_PDF_BYTES"] = "2097152"
        os.environ["ROLESPRING_MAX_PDF_PAGES"] = "10"
        cfg = Settings.from_env()
        assert cfg.max_pdf_bytes == 2097152
        assert cfg.max_pdf_pages == 10
    finally:
        if prev_bytes is None:
            os.environ.pop("ROLESPRING_MAX_PDF_BYTES", None)
        else:
            os.environ["ROLESPRING_MAX_PDF_BYTES"] = prev_bytes
        if prev_pages is None:
            os.environ.pop("ROLESPRING_MAX_PDF_PAGES", None)
        else:
            os.environ["ROLESPRING_MAX_PDF_PAGES"] = prev_pages

    base = Settings.from_env()
    settings = Settings(
        shared_dir=base.shared_dir,
        jobs_path=base.jobs_path,
        artifacts_dir=base.artifacts_dir,
        default_career_model=base.default_career_model,
        warm_embeddings_on_startup=False,
    )
    state = AIServiceState.initialize(settings)

    pdf_bytes = _build_text_pdf_bytes(
        [
            [
                "Software Engineer Resume",
                "Built backend microservices using Python, SQL, React, and Docker.",
            ]
        ]
    )
    extracted = state.extract_pdf_text(pdf_bytes, filename="software_resume.pdf")
    resume_text = extracted["extracted_text"]

    nlp_out = state.extract_skills(
        {
            "document_id": "pdf_resume_sync_1",
            "document_type": "resume",
            "language": "en",
            "text": resume_text,
        }
    )
    skill_ids = {item["skill_id"] for item in nlp_out["extracted_skills"]}
    assert {"python", "sql", "react"}.issubset(skill_ids)

    career_out = state.predict_career({"text": resume_text, "language": "en", "top_k": 3})
    assert len(career_out["predictions"]) == 3
    assert career_out["score_type"] == "normalized_score"
