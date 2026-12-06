"""Dictionary matching of text against the canonical skills in skills_taxonomy.json.

Only taxonomy skill_ids are ever emitted. Ambiguous short aliases (e.g. 'ts', 'dl',
'node') are skipped and a few skills use stricter custom patterns (see config)."""
from __future__ import annotations

import re

_B_L, _B_R = r"(?<![A-Za-z0-9_])", r"(?![A-Za-z0-9_])"


class SkillMatcher:
    def __init__(self, taxonomy: dict[str, dict], policy: dict | None = None):
        policy = policy or {}
        skip = {a.lower() for a in policy.get("skip_aliases", [])}
        custom = policy.get("custom_patterns", {})
        self._patterns: dict[str, re.Pattern] = {}
        for sid, entry in sorted(taxonomy.items()):
            if sid in custom:
                self._patterns[sid] = re.compile(custom[sid])
                continue
            terms = {entry["canonical_name"].lower(), *(a.lower() for a in entry.get("aliases", []))} - skip
            if not terms:
                continue
            alt = "|".join(re.escape(t) for t in sorted(terms, key=len, reverse=True))
            self._patterns[sid] = re.compile(f"{_B_L}(?:{alt}){_B_R}", re.IGNORECASE)

    def extract(self, text: str) -> dict[str, int]:
        """Return {skill_id: mention_count} for skills mentioned at least once (sorted by id)."""
        out = {}
        for sid, rx in self._patterns.items():
            n = len(rx.findall(text))
            if n:
                out[sid] = n
        return out
