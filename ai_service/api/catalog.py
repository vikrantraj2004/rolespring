"""Read-only curated job catalogue loader and query engine."""

from __future__ import annotations

import json
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .contracts import ContractValidationError, SharedContracts


@dataclass
class JobCatalog:
    """In-memory index over ai_service/data_pipeline/outputs/jobs_clean.jsonl."""

    jobs: tuple[dict[str, Any], ...]
    by_id: dict[str, dict[str, Any]]
    category_counts: dict[str, int]
    source_path: Path

    @classmethod
    def load(cls, jobs_path: Path, contracts: SharedContracts) -> "JobCatalog":
        if not jobs_path.is_file():
            raise FileNotFoundError(f"Curated job catalogue not found at {jobs_path}")

        loaded: list[dict[str, Any]] = []
        by_id: dict[str, dict[str, Any]] = {}
        with jobs_path.open("r", encoding="utf-8") as handle:
            for line_num, line in enumerate(handle, start=1):
                stripped = line.strip()
                if not stripped:
                    continue
                record = json.loads(stripped)
                try:
                    contracts.validate(record, "job_record.schema.json", is_server_error=True)
                except ContractValidationError as exc:
                    raise ValueError(
                        f"Job catalogue record at {jobs_path}:{line_num} failed validation: {exc}"
                    ) from exc

                unknown_skills = [
                    sid for sid in record.get("required_skills", []) if sid not in contracts.skill_ids
                ]
                if unknown_skills:
                    raise ValueError(
                        f"Job catalogue record {record.get('job_id')} contains unknown skill_id(s): {unknown_skills}"
                    )
                loaded.append(record)
                by_id[record["job_id"]] = record

        if not loaded:
            raise ValueError(f"Curated job catalogue at {jobs_path} is empty")

        counts = Counter(job["career_category_id"] for job in loaded)
        ordered_counts = {cat: counts.get(cat, 0) for cat in contracts.category_ids}
        return cls(
            jobs=tuple(loaded),
            by_id=by_id,
            category_counts=ordered_counts,
            source_path=jobs_path,
        )

    def filter_jobs(
        self,
        *,
        category: str | None = None,
        experience_level: str | None = None,
        skill_id: str | None = None,
        location: str | None = None,
        q: str | None = None,
        contracts: SharedContracts | None = None,
    ) -> list[dict[str, Any]]:
        results = list(self.jobs)

        if category:
            results = [j for j in results if j["career_category_id"] == category]

        if experience_level:
            results = [j for j in results if j["experience_level"] == experience_level]

        if skill_id:
            results = [j for j in results if skill_id in j["required_skills"]]

        if location:
            loc_q = location.strip().lower()
            results = [
                j for j in results
                if j.get("location") and loc_q in j["location"].lower()
            ]

        if q:
            query = q.strip().lower()
            if query:
                filtered: list[dict[str, Any]] = []
                for job in results:
                    skill_names = []
                    if contracts is not None:
                        skill_names = [
                            contracts.skill_canonical_names.get(sid, sid)
                            for sid in job["required_skills"]
                        ]
                    haystack = " ".join(
                        part for part in (
                            job.get("title", ""),
                            job.get("company") or "",
                            job.get("location") or "",
                            job.get("description", ""),
                            " ".join(job.get("required_skills", [])),
                            " ".join(skill_names),
                        )
                        if part
                    ).lower()
                    if query in haystack:
                        filtered.append(job)
                results = filtered

        return results
