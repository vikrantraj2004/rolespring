"""Unit tests for cleaning, labelling and skill matching. Strings here are TEST FIXTURES, not dataset content."""
import json

import pytest

from pipeline.cleaning import (clean_text, clean_title, detect_language, map_experience_level, parse_iso_date,
                               valid_http_url)
from pipeline.contracts import PIPELINE_ROOT, load_contracts
from pipeline.labeling import CONFLICT, LABELLED, NO_MATCH, CategoryLabeler
from pipeline.skills import SkillMatcher

CFG = json.load(open(PIPELINE_ROOT / "config" / "pipeline_config.json"))
LABELER = CategoryLabeler(CFG["category_rules"], CFG["category_precedence_overrides"], CFG["category_suppression_patterns"])
CONTRACTS = load_contracts()
MATCHER = SkillMatcher(CONTRACTS.taxonomy, CFG["skill_matching"])


# ---- cleaning -------------------------------------------------------------------------------
def test_clean_text_unescapes_and_normalises():
    assert clean_text("A &amp; B\r\n\r\n\r\n\r\nC\u00a0D  \n") == "A & B\n\nC D"
    assert clean_text("&amp;amp;") == "&"
    assert clean_text(None) == ""


def test_clean_title_collapses_whitespace():
    assert clean_title("  Finance &amp;   Accounts \n Exec ") == "Finance & Accounts Exec"


def test_language_is_conservative():
    english = "We are looking for a developer to join our team and work with the data that is in the system. " * 3
    assert detect_language(english) == "en"
    assert detect_language("Avant de postuler à un emploi, sélectionnez votre langue de préférence " * 4) == "und"
    assert detect_language("hi") == "und"


def test_experience_mapping_never_invents():
    m = CFG["experience_level_map"]
    assert map_experience_level("Mid-Senior level", m) == ("mid_level", True)
    assert map_experience_level("Not Applicable", m) == ("unknown", True)
    assert map_experience_level("Something New", m) == ("unknown", False)
    assert map_experience_level(None, m) == ("unknown", False)


def test_dates_and_urls():
    assert parse_iso_date("2026-05-01") == "2026-05-01"
    assert parse_iso_date("not a date") is None and parse_iso_date(None) is None
    assert valid_http_url("https://x.com/a") and valid_http_url("ftp://x") is None and valid_http_url("") is None


# ---- labelling ------------------------------------------------------------------------------
@pytest.mark.parametrize("title,cat", [
    ("Senior Software Engineer - Backend", "software_engineer"),
    ("ReactJS Developers", "software_engineer"),
    ("Front -End Developer", "software_engineer"),
    ("Developer L4", "software_engineer"),
    ("Machine Learning Engineer", "ai_ml_engineer"),
    ("ML Engineer / Software Engineer", "ai_ml_engineer"),          # precedence: ML over software
    ("Senior Data Analyst", "data_analyst"),
    ("Associate Product Manager", "product_manager"),
    ("Technical Product Manager, LLM/ML Domain", "product_manager"),  # head-noun precedence
    ("SAP Consultant", "consultant"),
    ("Management Consultant", "consultant"),
    ("Senior Financial Analyst", "finance_associate"),
    ("UX Designer", "ux_ui_designer"),
])
def test_labelled_titles(title, cat):
    r = LABELER.label(title)
    assert (r.status, r.category) == (LABELLED, cat)


@pytest.mark.parametrize("title", ["Key Account Manager", "Data Engineer", "DevOps Engineer", "HR Manager",
                                   "Production Manager", "Product Marketing Manager", "Mechanical Engineer",
                                   "Automotive Sales Consultant", "Senior Recruitment Consultant",
                                   "Manager - Used Car Finance", "Payroll Division Sales Manager"])
def test_out_of_scope_titles_are_not_forced(title):
    assert LABELER.label(title).status == NO_MATCH


def test_ambiguous_titles_are_flagged():
    r = LABELER.label("Analyst - Data Analytics - Financial Research")
    assert r.status == CONFLICT and r.category is None
    assert LABELER.label("Full Stack Developer - Associate Consultant").status == CONFLICT


# ---- skills ---------------------------------------------------------------------------------
def test_skills_use_only_taxonomy_ids():
    found = MATCHER.extract("Python, JS, React.js, Node.js, PostgreSQL, SQL, Machine Learning, Power BI, MS Excel")
    assert set(found) <= set(CONTRACTS.taxonomy)
    assert {"python", "javascript", "react", "node_js", "postgresql", "sql", "machine_learning", "power_bi",
            "excel"} <= set(found)


def test_skill_false_positive_guards():
    assert "sql" not in MATCHER.extract("We use MySQL")                  # substring of another word
    assert "excel" not in MATCHER.extract("You will excel in this role. Excel in teamwork.")
    assert "react" not in MATCHER.extract("React to changes quickly and react fast")
    assert "typescript" not in MATCHER.extract("TS and DL are abbreviations we skip")
    assert "deep_learning" not in MATCHER.extract("DL")
    assert "communication" not in MATCHER.extract("telecommunications and communications")


def test_skill_counts_and_order_are_deterministic():
    a = MATCHER.extract("Python python PYTHON and SQL")
    assert a == {"python": 3, "sql": 1} and list(a) == sorted(a)
