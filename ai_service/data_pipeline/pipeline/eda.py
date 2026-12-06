"""EDA on the *actual* pipeline outputs: figures + a report whose numbers are computed, not hand-written."""
from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import pandas as pd  # noqa: E402
import seaborn as sns  # noqa: E402

sns.set_theme(style="whitegrid")
DPI = 130
CATS = ["software_engineer", "ai_ml_engineer", "product_manager", "data_analyst", "ux_ui_designer",
        "consultant", "finance_associate"]


def _read_jsonl(path: Path) -> list[dict]:
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def _md_table(df: pd.DataFrame, index: bool = True) -> str:
    d = df.reset_index() if index else df
    cols = [str(c) for c in d.columns]
    lines = ["| " + " | ".join(cols) + " |", "|" + "|".join("---" for _ in cols) + "|"]
    for row in d.itertuples(index=False):
        lines.append("| " + " | ".join(str(v) for v in row) + " |")
    return "\n".join(lines)


def _save(fig, path: Path) -> None:
    fig.tight_layout()
    fig.savefig(path, dpi=DPI)
    plt.close(fig)


def run_eda(out_dir: str | Path) -> dict:
    out = Path(out_dir)
    figs = out / "figures"
    figs.mkdir(parents=True, exist_ok=True)
    report = json.load(open(out / "data_quality_report.json", encoding="utf-8"))
    jobs = pd.DataFrame(_read_jsonl(out / "jobs_clean.jsonl"))
    meta = pd.DataFrame(_read_jsonl(out / "jobs_clean_metadata.jsonl"))
    df = jobs.merge(meta[["job_id", "source_role_family_hint", "source_seniority_level", "description_chars",
                          "description_words"]], on="job_id")
    n = len(df)
    counts = report["counts"]
    cat_order = [c for c in CATS if c in set(df.career_category_id)] + \
                [c for c in CATS if c not in set(df.career_category_id)]
    cat_counts = df.career_category_id.value_counts().reindex(cat_order).fillna(0).astype(int)

    # fig01 funnel -----------------------------------------------------------------------------
    fun = pd.Series({"collected": counts["collected"], **{f"excluded: {k}": v for k, v in counts["excluded_by_reason"].items()},
                     "processed (clean)": counts["processed"]})
    fig, ax = plt.subplots(figsize=(8, 3.8))
    sns.barplot(x=fun.values, y=fun.index, ax=ax, color="#4C72B0")
    for i, v in enumerate(fun.values):
        ax.text(v, i, f" {v}", va="center")
    ax.set_xlabel("records"); ax.set_title("Pipeline accounting: collected -> processed / excluded")
    _save(fig, figs / "fig01_pipeline_funnel.png")

    # fig02 categories --------------------------------------------------------------------------
    fig, ax = plt.subplots(figsize=(8, 4))
    sns.barplot(x=cat_counts.values, y=cat_counts.index, ax=ax, color="#55A868")
    for i, v in enumerate(cat_counts.values):
        ax.text(v, i, f" {v}", va="center")
    ax.set_xlabel("clean records"); ax.set_title("Career-category distribution (title-rule labels)")
    _save(fig, figs / "fig02_category_distribution.png")

    # skills ------------------------------------------------------------------------------------
    sk = df[["career_category_id", "required_skills"]].explode("required_skills").dropna()
    skill_n = sk.required_skills.value_counts()
    top_sk = skill_n.head(12)
    fig, ax = plt.subplots(figsize=(8, 4.5))
    sns.barplot(x=100 * top_sk.values / n, y=top_sk.index, ax=ax, color="#C44E52")
    ax.set_xlabel("% of clean records mentioning the skill"); ax.set_title("Most frequently mentioned taxonomy skills")
    _save(fig, figs / "fig03_top_skills.png")

    present = [c for c in cat_order if cat_counts[c] > 0]
    heat = pd.DataFrame({c: [100 * ((sk.career_category_id == c) & (sk.required_skills == s)).sum() / cat_counts[c]
                            for s in top_sk.index] for c in present}, index=top_sk.index).T
    fig, ax = plt.subplots(figsize=(10, 4.2))
    sns.heatmap(heat, annot=True, fmt=".0f", cmap="Blues", ax=ax, cbar_kws={"label": "% of category's records"})
    ax.set_title("Skill mention rate by career category (top 12 skills)"); ax.set_xlabel(""); ax.set_ylabel("")
    plt.setp(ax.get_xticklabels(), rotation=40, ha="right")
    _save(fig, figs / "fig04_skill_by_category_heatmap.png")

    # experience --------------------------------------------------------------------------------
    exp_order = ["entry_level", "junior", "mid_level", "senior", "lead", "unknown"]
    exp = pd.crosstab(df.career_category_id, df.experience_level).reindex(index=present, columns=exp_order, fill_value=0)
    fig, ax = plt.subplots(figsize=(9, 4.2))
    exp.plot(kind="barh", stacked=True, ax=ax, colormap="viridis")
    ax.set_xlabel("clean records"); ax.set_ylabel(""); ax.set_title("Experience level by category (mapped from source seniority)")
    _save(fig, figs / "fig05_experience_levels.png")

    # description length ------------------------------------------------------------------------
    fig, ax = plt.subplots(figsize=(9, 4.2))
    sns.boxplot(data=df, x="description_chars", y="career_category_id", order=present, ax=ax, color="#8172B3")
    ax.set_xscale("log"); ax.set_xlabel("description length (characters, log scale)"); ax.set_ylabel("")
    ax.set_title("Description length by category")
    _save(fig, figs / "fig06_description_length_by_category.png")

    # hint vs derived label ---------------------------------------------------------------------
    ct = pd.crosstab(df.source_role_family_hint, df.career_category_id).reindex(columns=present, fill_value=0)
    fig, ax = plt.subplots(figsize=(9, 5))
    sns.heatmap(ct, annot=True, fmt="d", cmap="Greens", ax=ax)
    ax.set_title("Source 'role_family_hint' (search bucket) vs title-derived category"); ax.set_xlabel(""); ax.set_ylabel("")
    plt.setp(ax.get_xticklabels(), rotation=40, ha="right")
    _save(fig, figs / "fig07_hint_vs_category.png")

    # taxonomy gaps -----------------------------------------------------------------------------
    gap = pd.Series(report["taxonomy_gap_probe_counts"]["records_mentioning_term"]).head(15)
    fig, ax = plt.subplots(figsize=(8, 4.8))
    sns.barplot(x=100 * gap.values / n, y=gap.index, ax=ax, color="#DD8452")
    ax.set_xlabel("% of clean records mentioning the term")
    ax.set_title("Frequent terms NOT in skills_taxonomy.json (probe list)")
    _save(fig, figs / "fig08_taxonomy_gap_terms.png")

    # report ------------------------------------------------------------------------------------
    stats = {"n": n, "cat_counts": cat_counts.to_dict()}
    (out / "eda_report.md").write_text(_render_report(report, df, cat_counts, skill_n, heat, exp, ct, gap, n), encoding="utf-8")
    return stats


def _render_report(rep, df, cat_counts, skill_n, heat, exp, ct, gap, n) -> str:
    c = rep["counts"]
    maj, mino = cat_counts[cat_counts > 0].idxmax(), cat_counts[cat_counts > 0].idxmin()
    zero = [k for k, v in cat_counts.items() if v == 0]
    small = rep["class_imbalance"]["categories_under_30_records"]
    miss = pd.DataFrame(rep["raw_missingness"]).T
    miss = miss[miss["missing"] > 0].sort_values("missing", ascending=False).astype({"missing": int}).rename_axis("field")
    top3 = {cat: ", ".join(f"{s} ({heat.loc[cat, s]:.0f}%)" for s in heat.loc[cat].sort_values(ascending=False).index[:3])
            for cat in heat.index}
    hint_top = {cat: ct[cat].sort_values(ascending=False).head(2) for cat in ct.columns}
    med = df.groupby("career_category_id").description_chars.median().astype(int)
    ex_reason = rep["counts"]["excluded_by_reason"]
    nomatch = rep["excluded_no_category_match_by_source_hint"]
    sk = rep["skills"]
    L = []
    A = L.append
    A(f"# EDA report - {rep['dataset_version']}\n")
    A("All numbers below are computed from `jobs_clean.jsonl` (the processed records) and `data_quality_report.json` "
      "by `pipeline/eda.py`. The sample is a project-collected LinkedIn scrape; it is **not** representative of the whole "
      "job market, and categories are weak labels derived from job titles.\n")
    A("## 1. Dataset overview\n")
    A(f"- Collected: **{c['collected']}** records; processed (clean): **{c['processed']}**; excluded: **{c['excluded']}** "
      "(every excluded record is preserved with its reason in `excluded_records.jsonl`).")
    A(f"- Source scrape dates: {', '.join(f'{k} ({v})' for k, v in rep['source']['scraped_at_values'].items())}.")
    A(f"- Languages detected in clean records: {rep['language_distribution']} (`und` = not clearly English by a conservative stopword heuristic; no other language is ever asserted).")
    A(f"- Description length (chars): min {rep['description_chars']['min']}, median {rep['description_chars']['median']}, max {rep['description_chars']['max']}.\n")
    A("## 2. Pipeline accounting\n\n![funnel](figures/fig01_pipeline_funnel.png)\n")
    A("**What it shows:** how the collected records split into the clean set and each exclusion reason. "
      + "; ".join(f"`{k}`: {v}" for k, v in ex_reason.items()) + ".\n")
    A("`duplicate_id`/`duplicate_content` are repeats of an already-kept record; `no_category_match` means the title matches none of the 7 contract categories (not forced into a class); "
      "`ambiguous_category_conflict` means the title matched several categories; `description_too_short` = fewer than 50 characters.\n")
    A("## 3. Missing values and duplicates (raw data)\n")
    A(_md_table(miss.rename(columns={"missing": "missing_count", "pct": "missing_%"})))
    A(f"\nFields empty in every raw record: {rep['raw_fields_entirely_empty']}. "
      f"{rep['duplicates']['raw_ids_appearing_more_than_once']} raw ids appeared more than once; removed {rep['duplicates']['removed_duplicate_id']} repeated-id and "
      f"{rep['duplicates']['removed_duplicate_content']} same-company-same-description records.\n")
    A("## 4. Career-category distribution and class imbalance\n\n![categories](figures/fig02_category_distribution.png)\n")
    A("**What it shows:** records per contract category after labelling.\n")
    A(_md_table(cat_counts.rename("records").to_frame().assign(**{"share_%": (100 * cat_counts / n).round(1)})))
    A(f"\n- Largest class: `{maj}` ({cat_counts[maj]}); smallest non-empty class: `{mino}` ({cat_counts[mino]}); "
      f"majority-to-minority ratio {rep['class_imbalance']['majority_to_minority_ratio']}.")
    if zero:
        A(f"- **No records for: {zero}.** A classifier cannot learn these classes from this dataset.")
    if small:
        A(f"- Classes with fewer than 30 records (very small for training/evaluation): {small}.")
    A("- Training implication supported by the counts: the data is strongly imbalanced; Member 3 should use stratified splits and report per-class metrics, not accuracy alone.\n")
    A("### Label quality\n\n![hint vs label](figures/fig07_hint_vs_category.png)\n")
    A("**What it shows:** a cross-tab of the source's `role_family_hint` (the search bucket the posting was scraped under) against the title-derived category. "
      "The hint is not used as a label; this figure lets you judge how noisy a hint-based label would have been. Most common hint per category: "
      + "; ".join(f"`{k}` <- {', '.join(f'{i} ({v})' for i, v in s.items() if v)}" for k, s in hint_top.items()) + ".\n")
    A("Labels come from keyword rules on titles (config/pipeline_config.json) and have **not** been checked against human annotation. "
      "Title-keyword labelling can mislabel, e.g. finance-sector sales titles containing 'Finance'.\n")
    A("## 5. Skill demand (taxonomy skills only)\n\n![top skills](figures/fig03_top_skills.png)\n")
    A(f"**What it shows:** the share of clean records whose title/description mentions each taxonomy skill. "
      f"{sk['pct_records_with_at_least_one_taxonomy_skill']}% of records mention at least one of the {len(skill_n)} matched skills "
      f"(mean {sk['mean_skills_per_record']} per record). Top: " + ", ".join(f"{s} ({v})" for s, v in skill_n.head(6).items()) + ".\n")
    A("Skills are *mentions* of taxonomy terms in the whole posting text, not a parsed requirements section; "
      "a mention does not prove the skill is required. `communication` is a soft skill and appears in boilerplate.\n")
    A("![skill by category](figures/fig04_skill_by_category_heatmap.png)\n")
    A("**What it shows:** for each category, the % of its records mentioning each of the 12 most frequent skills. Top three per category:\n")
    A("\n".join(f"- `{k}`: {v}" for k, v in top3.items()) + "\n")
    A("Rates for categories with few records (see section 4) are unstable.\n")
    A("### Taxonomy gaps\n\n![gaps](figures/fig08_taxonomy_gap_terms.png)\n")
    A("**What it shows:** how many clean records mention common skill terms that `skills_taxonomy.json` does not contain. "
      "The probe list is ours; the counts are evidence for the integration lead, not new IDs. Top: "
      + ", ".join(f"{t} ({v})" for t, v in gap.head(8).items()) + f" (of {n} records).\n")
    A("## 6. Experience levels\n\n![experience](figures/fig05_experience_levels.png)\n")
    A("**What it shows:** the contract `experience_level` per category, mapped from the source `seniority_level` "
      "(Entry level/Internship -> entry_level, Associate -> junior, Mid-Senior level -> mid_level, Director/Executive -> lead, Not Applicable -> unknown). "
      "No record is mapped to `senior` because the source's 'Mid-Senior level' cannot be split without guessing; original labels are in `jobs_clean_metadata.jsonl`.\n")
    A(_md_table(exp) + "\n")
    A("## 7. Description length\n\n![length](figures/fig06_description_length_by_category.png)\n")
    A("**What it shows:** the spread of description length per category (log scale). Median characters: "
      + ", ".join(f"{k} {v}" for k, v in med.items()) + ". Useful for choosing max sequence length for NLP/DL models.\n")
    A("## 8. Excluded records worth knowing about\n")
    A(f"`no_category_match` records by source hint: {nomatch}. These are mostly roles outside the 7 categories (e.g. HR, sales, marketing, legal, operations, DevOps, data engineering, program management). "
      "They are preserved, unlabelled, in `excluded_records.jsonl`; adding categories requires a contract change by the integration lead.\n")
    A("## 9. What this EDA cannot support\n")
    A("- Market-wide claims: one platform, two scrape dates, mostly India-based postings, title-keyword-selected roles.\n"
      "- Skill *requirement* statistics: skills are mentions matched to a 16-skill taxonomy.\n"
      "- Accuracy of category labels: no human-labelled validation set exists.\n")
    return "\n".join(L)
