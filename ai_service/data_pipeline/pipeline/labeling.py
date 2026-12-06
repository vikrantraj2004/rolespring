"""Title-based career-category labelling with explicit ambiguity handling.

The source file has no category label (its 'role_family_hint' is a search bucket,
not ground truth), so categories are derived from job titles with auditable
keyword rules from config/pipeline_config.json. A category keyword is suppressed when the
title clearly names a different function (e.g. 'Sales Consultant'). A title is labelled only
when exactly one category survives suppression and the precedence overrides; otherwise it is flagged
and excluded instead of being forced into a class.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

LABELLED, NO_MATCH, CONFLICT = "labelled", "no_match", "conflict"


@dataclass(frozen=True)
class LabelResult:
    status: str                              # labelled | no_match | conflict
    category: str | None = None
    candidates: tuple[str, ...] = ()         # categories matched before overrides
    rule_hits: dict = field(default_factory=dict)  # category -> [matched patterns] (after suppression)
    suppressed: tuple[str, ...] = ()         # categories dropped because a suppression pattern matched


class CategoryLabeler:
    def __init__(self, rules: dict[str, list[str]], overrides: list[dict] | None = None,
                 suppressions: dict[str, list[str]] | None = None):
        self._suppress = {c: [re.compile(p, re.IGNORECASE) for p in pats] for c, pats in (suppressions or {}).items()}
        self._rules = {c: [(p, re.compile(p, re.IGNORECASE)) for p in pats] for c, pats in rules.items()}
        self._overrides = overrides or []

    @staticmethod
    def _norm(title: str) -> str:
        return re.sub(r"[\u2013\u2014]", "-", title).strip()

    def label(self, title: str) -> LabelResult:
        t = self._norm(title)
        hits = {c: [p for p, rx in rxs if rx.search(t)] for c, rxs in self._rules.items()}
        hits = {c: h for c, h in hits.items() if h}
        suppressed = tuple(sorted(c for c in hits if any(rx.search(t) for rx in self._suppress.get(c, []))))
        hits = {c: h for c, h in hits.items() if c not in suppressed}
        candidates = set(hits)
        for ov in self._overrides:
            if ov["winner"] in candidates:
                candidates -= set(ov["over"])
        ordered = tuple(sorted(hits))
        if not candidates:
            return LabelResult(NO_MATCH, None, ordered, hits, suppressed)
        if len(candidates) > 1:
            return LabelResult(CONFLICT, None, ordered, hits, suppressed)
        return LabelResult(LABELLED, next(iter(candidates)), ordered, hits, suppressed)
