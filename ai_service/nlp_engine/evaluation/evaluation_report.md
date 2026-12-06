# CareerAI NLP Engine — Verification Summary & Evaluation Report

## 1. Verification Summary (Google Colab Real-MiniLM & Windows Host)

### Test Suite Results

| Environment | Python | Embedding Backend | Tokenizer Backend | Result | Runtime / Notes |
| --- | --- | --- | --- | --- | --- |
| Author's Windows host (latest run) | `3.14.7` | `sentence-transformers/all-MiniLM-L6-v2` (real model loaded) | `spacy:blank_en` | `114 passed, 0 skipped, 0 failed` | `8.66 s` (`python -m pytest ai_service/nlp_engine/tests`); earlier DLL block not observed (cause not diagnosed) |
| Author's Windows host (earlier runs) | `3.14.7` | `fallback:tfidf_word_char_cosine` | `fallback:regex_tokenizer` / `spacy:blank_en` | `98 passed, 14 skipped, 0 failed` (`99 passed, 14 skipped, 0 failed` pre-CSV-test) | Real-model tests skipped because Windows Application Control blocked a native DLL (`torch`/`_rust`) and TF-IDF fallback was used |
| Agent sandbox run (offline network, **not** author's machine) | `3.14.7` | `fallback:tfidf_word_char_cosine` | `spacy:blank_en` | `100 passed, 14 skipped, 0 failed` | `84.59 s`; HuggingFace Hub unreachable offline, triggering TF-IDF fallback |
| Google Colab (Linux) | `3.13.18` | `sentence-transformers/all-MiniLM-L6-v2` | `spacy:en_core_web_sm` | `113 passed, 0 skipped, 0 failed` | `36.52 s` |

> **Windows Environment Note:** In earlier runs on the author's Windows host, the real-model tests were skipped because Windows Application Control blocked a native DLL (`torch`/`_rust`) and the TF-IDF fallback was used. That block was not observed in the latest Windows host run (`114 passed, 0 skipped, 0 failed in 8.66 s`); the cause of the difference was not diagnosed.

### Real-Dataset Evaluation Summary (`jobs_clean.jsonl`, Google Colab Real `all-MiniLM-L6-v2`, Current Re-Run)

- **Dataset Evaluated (external CLI path, unmodified):** `jobs_clean.jsonl` (`906` records total)
- **Deterministic 50/50 Hash Split (`sha256(job_id) % 2`):** `dev=456`, `held-out=450`
- **Total Evaluation Runtime (Colab re-run, real MiniLM + `spacy:en_core_web_sm`):** `523.67 s` (identical metric results to the earlier `533.25 s` Colab run, confirming the `spacy_pipeline.py` double-space fix did not change results on this dataset under `en_core_web_sm`)
- **Semantic Review CSV Exported:** `21` rows (written to `evaluation/semantic_review_latest.csv` by default so labelled `evaluation/semantic_review.csv` is preserved)

#### Held-Out Split Side-by-Side Comparison (Google Colab, Real `all-MiniLM-L6-v2`, `n=450`)

| Metric | Semantic ON (`allow_semantic=True`) | Semantic OFF (`allow_semantic=False`) |
| --- | --- | --- |
| Coverage (`>= 1` extracted skill) | `383 / 450` (`85.11%`) | `382 / 450` (`84.89%`) |
| Jaccard agreement | `0.975` | `0.9833` |
| Skill instances **only in `nlp_engine`** | `27` | `14` |
| `exact` matches | `872` | — |
| `alias` matches | `159` (`fuzzy 2`) | — |
| `semantic` matches | `13` | `0` |

#### Semantic-Path Precision on Human-Reviewed Sample (`21` rows, Colab Real `all-MiniLM-L6-v2`)

- **Result:** `correct=17`, `incorrect=4`, `precision=80.95%` (`17/21`).
- **Labelling:** AI-assisted. The labels were suggested by an AI assistant (Claude) from the short evidence snippets and adopted by the project author; two rows (`2` and `6`) were borderline (`2 -> correct`, `6 -> incorrect`). This is not an independent human annotation. No gold set exists. The sample is small (`21` rows), so this is not a statistically strong estimate. The incorrect/borderline rows are mostly `project_management` matches (rows `5`, `7`, `17`, plus borderline `2`).
- **`score_review.py` output (from the 21-row labelled Colab CSV):**

```text
Total rows   : 21
Reviewed     : 21 (correct=17, incorrect=4)
Unlabelled   : 0
Precision    : 80.95% (17/21)
Per skill_id :
  - data_visualization: 100.0% (6/6, unlabelled=0)
  - javascript: 100.0% (1/1, unlabelled=0)
  - project_management: 57.14% (4/7, unlabelled=0)
  - sql: 50.0% (1/2, unlabelled=0)
  - statistics: 100.0% (5/5, unlabelled=0)
```

### Limitations

- **Agreement Is Not Accuracy:** Agreement metrics measure overlap between two dictionary-based methods (`nlp_engine` and the dataset's `required_skills`), **not** human accuracy, and do not prove correctness.
- **Tuning Leakage:** Guards and thresholds were designed after reviewing false positives from all `906` records, so the `dev=456` / `held-out=450` split reduces but does not remove tuning leakage.
- **Python 3.11 Not Tested:** Verified on Python `3.14.7` (Windows) and Python `3.13.18` (Colab Linux); Python `3.11` has not been tested.
- **Dataset Scope:** Dataset is weak-labelled, exclusively LinkedIn postings, and heavily weighted toward India-based jobs.
- **Taxonomy Size:** `ai_service/shared/skills_taxonomy.json` has only `16` skills.
- **Heuristic Unmapped Terms:** `unmapped_terms` detector is heuristic (`KNOWN_UNMAPPED_SKILL_TERMS` + `_is_data_driven_technical_term` punctuation/CamelCase/acronym rules).

---

## 2. Earlier Local Windows Fallback Run Breakdown (`fallback:tfidf_word_char_cosine`)

> **Environment Note:** Sections 2–6 preserve the detailed per-record, dev-split, top-30 `unmapped_terms`, and 10-record evidence breakdown generated on the author's Windows host during an **earlier run** when Windows Application Control blocked native `torch`/`_rust` and spaCy binaries and the TF-IDF/regex fallback was used. (That DLL block was not observed in the latest Windows host test run.)

- **OS:** Windows 11
- **Python:** 3.14.7
- **Embedding Backend:** `fallback:tfidf_word_char_cosine`
- **Tokenizer Backend:** `fallback:regex_tokenizer`
- **Pipeline Version:** `nlp_engine-1.0.0`
- **Dataset Evaluated (external CLI path, unmodified):** `<external-path>/jobs_clean.jsonl` (`906` records total)
- **Deterministic 50/50 Hash Split (`sha256(job_id) % 2`):** `dev=456`, `held_out=450` (total `906`)
- **Total Runtime (both `allow_semantic=True` and `allow_semantic=False` across all 906 records):** `70.43 s`
- **Semantic Review Export (local Windows TF-IDF run at time of run):** exported `2` unlabelled TF-IDF rows; the checked-in shipping file [`evaluation/semantic_review.csv`](semantic_review.csv) now contains the `21` labelled rows from the Colab real-MiniLM run summarized in Section 1 above.

### 2.1 Windows Held-Out Split Side-by-Side Comparison (`held_out`, n=450)

| Metric | `allow_semantic=True` | `allow_semantic=False` |
| --- | --- | --- |
| Coverage (`>= 1` extracted skill) | `383 / 450` (`85.11%`) | `383 / 450` (`85.11%`) |
| Mean per-record Jaccard agreement (all) | `0.9799` | `0.9803` |
| Median per-record Jaccard agreement (all) | `1.0` | `1.0` |
| Mean Jaccard (non-empty union) | `0.9763` (`383` recs) | `0.9769` (`383` recs) |
| Skill instances in **both** (`nlp_engine` ∩ dataset) | `1014` | `1014` |
| Skill instances **only in `nlp_engine`** | `19` | `18` |
| Skill instances **only in dataset** | `8` | `8` |
| `exact` matches | 872 (mean conf `1.0`) | 872 (mean conf `1.0`) |
| `alias` schema matches (`exact_alias` + `fuzzy_derived`) | 160 (mean conf `0.9496`) | 160 (mean conf `0.9496`) |
| — `exact_alias` (internal) | `158` | `158` |
| — `fuzzy_derived` (internal) | `2` | `2` |
| `semantic` matches | 1 (mean conf `0.6608`) | 0 (`N/A`) |

## 3. Dev Split Side-by-Side Summary (`dev`, n=456)

| Metric | `allow_semantic=True` | `allow_semantic=False` |
| --- | --- | --- |
| Coverage (`>= 1` extracted skill) | `393 / 456` (`86.18%`) | `393 / 456` (`86.18%`) |
| Mean per-record Jaccard agreement (all) | `0.9882` | `0.9893` |
| Skill instances **only in `nlp_engine`** | `18` | `17` |
| `exact` / `alias` / `semantic` counts | `907` / `196` / `1` | `907` / `196` / `0` |

## 4. Top 30 Most Frequent `unmapped_terms` (`held_out`, `allow_semantic=True`)

| Rank | Example Surface Term | Normalized Term | Document Count | Share (%) | Discovery Source |
| --- | --- | --- | --- | --- | --- |
| 1 | `AI` | `ai` | `129` | `28.67%` | `data_driven_detector` |
| 2 | `agile` | `agile` | `116` | `25.78%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 3 | `Git` | `git` | `107` | `23.78%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 4 | `Java` | `java` | `107` | `23.78%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 5 | `AWS` | `aws` | `98` | `21.78%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 6 | `CI/CD` | `ci/cd` | `94` | `20.89%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 7 | `API` | `api` | `92` | `20.44%` | `data_driven_detector` |
| 8 | `UI` | `ui` | `90` | `20.0%` | `data_driven_detector` |
| 9 | `Azure` | `azure` | `76` | `16.89%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 10 | `REST` | `rest` | `74` | `16.44%` | `data_driven_detector` |
| 11 | `CSS` | `css` | `71` | `15.78%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 12 | `UX` | `ux` | `63` | `14.0%` | `data_driven_detector` |
| 13 | `Docker` | `docker` | `61` | `13.56%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 14 | `angular` | `angular` | `61` | `13.56%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 15 | `IT` | `it` | `60` | `13.33%` | `data_driven_detector` |
| 16 | `HTML` | `html` | `59` | `13.11%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 17 | `DevOps` | `devops` | `54` | `12.0%` | `data_driven_detector` |
| 18 | `Kubernetes` | `kubernetes` | `49` | `10.89%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 19 | `NoSQL` | `nosql` | `48` | `10.67%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 20 | `QA` | `qa` | `44` | `9.78%` | `data_driven_detector` |
| 21 | `MongoDB` | `mongodb` | `43` | `9.56%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 22 | `MySQL` | `mysql` | `42` | `9.33%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 23 | `GCP` | `gcp` | `42` | `9.33%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 24 | `HTML5` | `html5` | `41` | `9.11%` | `data_driven_detector` |
| 25 | `GitHub` | `github` | `40` | `8.89%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 26 | `SCRUM` | `scrum` | `35` | `7.78%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 27 | `Spring Boot` | `spring boot` | `34` | `7.56%` | `KNOWN_UNMAPPED_SKILL_TERMS` |
| 28 | `.net` | `.net` | `32` | `7.11%` | `data_driven_detector` |
| 29 | `CSS3` | `css3` | `32` | `7.11%` | `data_driven_detector` |
| 30 | `Go` | `go` | `30` | `6.67%` | `KNOWN_UNMAPPED_SKILL_TERMS` |

## 5. Held-Out Random Sample of 10 Records (`allow_semantic=True`, seed=42)

### 1. `linkedin_4379845522` — FP&A Manager
- **Category:** `finance_associate` | **Location:** `Hyderabad, Telangana, India` | **Jaccard agreement:** `1.0`
- **Dataset `required_skills` (weak labels):** _none_
- **`nlp_engine` extracted skills:** _none_
- **Sample `unmapped_terms` (first 15):** `CMA`, `FP`, `BU`, `CA`

### 2. `linkedin_4397235427` — Software Development Engineer II
- **Category:** `software_engineer` | **Location:** `Mumbai, Maharashtra, India` | **Jaccard agreement:** `1.0`
- **Dataset `required_skills` (weak labels):** `communication`, `node_js`, `python`
- **`nlp_engine` extracted skills:** `python`, `node_js`, `communication`
- **Sample `unmapped_terms` (first 15):** `Golang`, `GitHub`, `agile`, `Linux`, `JIRA`, `Java`, `ARR`, `GGV`, `VEF`, `SDE`, `RCA`, `OOP`, `AWS`, `II`, `IT`
- **Evidence snippets:**
  - `python` (`exact`, conf `1.0`, matched `Python`): "Whether it’s Java, Python, Golang, or Node."
  - `node_js` (`exact`, conf `1.0`, matched `Node.js`): "...have a "get things done" mindset. Whether it’s Java, Python, Golang, or Node.js, you are comfortable navigating different stacks and h..."
  - `communication` (`exact`, conf `1.0`, matched `Communication`): "Communication: You can explain complex technical ideas clearly, whether in person or over email."

### 3. `linkedin_4403549692` — Software Engineer I
- **Category:** `software_engineer` | **Location:** `Bengaluru, Karnataka, India` | **Jaccard agreement:** `1.0`
- **Dataset `required_skills` (weak labels):** `communication`, `python`
- **`nlp_engine` extracted skills:** `communication`, `python`
- **Sample `unmapped_terms` (first 15):** `FinTech`, `Java`, `KYC`, `C++`, `IT`, `CA`, `go`
- **Evidence snippets:**
  - `communication` (`exact`, conf `1.0`, matched `communication`): "Please be aware that all official communication will only be sent from @Rippling."
  - `python` (`exact`, conf `1.0`, matched `Python`): "Proficiency in one or more programming languages such as Java, Python, C++, or Go."

### 4. `linkedin_4370506836` — Back End Engineer-AI Labs
- **Category:** `software_engineer` | **Location:** `Ahmedabad, Gujarat, India` | **Jaccard agreement:** `1.0`
- **Dataset `required_skills` (weak labels):** `machine_learning`, `python`, `sql`
- **`nlp_engine` extracted skills:** `python`, `machine_learning`, `sql`
- **Sample `unmapped_terms` (first 15):** `Apache Spark`, `Databricks`, `Kubernetes`, `PySpark`, `DevOps`, `Docker`, `Azure`, `Kafka`, `HIPAA`, `GDPR`, `RBAC`, `GCP`, `ETL`, `ELT`, `DVC`
- **Evidence snippets:**
  - `python` (`exact`, conf `1.0`, matched `Python`): "...efficient data integration, processing, and transformation solutions using Python, PySpark, and cloud-based data engineering tools (Az..."
  - `machine_learning` (`exact`, conf `1.0`, matched `machine learning`): "Ensure efficient data processing by designing, implementing, and optimizing ETL ELT data pipelines for AI and machine learning workloads."
  - `sql` (`exact`, conf `1.0`, matched `SQL`): "Hands-on experience with Python, PySpark, SQL, and cloud-native data services."

### 5. `linkedin_4382400116` — Software Engineer, Mobile (Android)
- **Category:** `software_engineer` | **Location:** `Vietnam` | **Jaccard agreement:** `1.0`
- **Dataset `required_skills` (weak labels):** _none_
- **`nlp_engine` extracted skills:** _none_
- **Sample `unmapped_terms` (first 15):** `GrabFlex`, `FlexWork`, `Java`, `LASA`, `OOP`, `TDD`, `SDK`, `Git`, `AI`, `QA`, `UI`

### 6. `linkedin_4248974290` — Applications Developer .Net, SQL & Angular
- **Category:** `software_engineer` | **Location:** `Chennai, Tamil Nadu, India` | **Jaccard agreement:** `1.0`
- **Dataset `required_skills` (weak labels):** `communication`, `javascript`, `sql`, `statistics`, `typescript`
- **`nlp_engine` extracted skills:** `sql`, `communication`, `javascript`, `typescript`, `statistics`
- **Sample `unmapped_terms` (first 15):** `Kubernetes`, `Angular`, `CI/CD`, `Agile`, `Scrum`, `Azure`, `.Net`, `UPS`, `CDI`, `UI`, `MQ`
- **Evidence snippets:**
  - `sql` (`exact`, conf `1.0`, matched `SQL`): "Net, SQL & Angular."
  - `communication` (`exact`, conf `1.0`, matched `communication`): "This position collaborates with teams to ensure effective communication and support the achievement of objectives."
  - `javascript` (`exact`, conf `1.0`, matched `JavaScript`): "Basic level with Frontend UI development skills (Angular, JavaScript, TypeScript)"
  - `typescript` (`exact`, conf `1.0`, matched `TypeScript`): "Basic level with Frontend UI development skills (Angular, JavaScript, TypeScript)"
  - `statistics` (`exact`, conf `1.0`, matched `Statistics`): "Bachelor's Degree or International equivalent in Computer Science, Information Systems, Mathematics, Statistics or related field"

### 7. `linkedin_4395484658` — Director / Principal – GenAI & Agentic AI Platform Architecture (Hands‑on | DevOps | AI‑Powered D...
- **Category:** `ai_ml_engineer` | **Location:** `Pune District, Maharashtra, India` | **Jaccard agreement:** `1.0`
- **Dataset `required_skills` (weak labels):** `machine_learning`, `python`, `typescript`
- **`nlp_engine` extracted skills:** `machine_learning`, `python`, `typescript`
- **Sample `unmapped_terms` (first 15):** `LangChain`, `AutoGen`, `DevOps`, `GitHub`, `GitLab`, `ArgoCD`, `GenAI`, `CI/CD`, `SRE`, `AI`
- **Evidence snippets:**
  - `machine_learning` (`alias`, conf `0.95`, matched `ML`): "15+ years in DevOps, Jenkins, AI/ML platforms, GenAI, Agentic AI infrastructure."
  - `python` (`exact`, conf `1.0`, matched `Python`): "Python, TypeScript, or other AI-friendly languages"
  - `typescript` (`exact`, conf `1.0`, matched `TypeScript`): "Python, TypeScript, or other AI-friendly languages"

### 8. `linkedin_3953538867` — Junior full stack developer
- **Category:** `software_engineer` | **Location:** `Chennai, Tamil Nadu, India` | **Jaccard agreement:** `1.0`
- **Dataset `required_skills` (weak labels):** `communication`, `sql`, `statistics`
- **`nlp_engine` extracted skills:** `sql`, `communication`, `statistics`
- **Sample `unmapped_terms` (first 15):** `Angular`, `Docker`, `Agile`, `AWS`
- **Evidence snippets:**
  - `sql` (`exact`, conf `1.0`, matched `SQL`): "Hands-on experience in databases ( my SQL and Mongo)"
  - `communication` (`exact`, conf `1.0`, matched `communication`): "Good communication - both verbal and written"
  - `statistics` (`exact`, conf `1.0`, matched `Statistics`): "Bachelors in Computer Science, Engineering or relevant field or master degree in computer applications, Statistics, Operations research"

### 9. `linkedin_4358149059` — Back End Engineer-AI Labs
- **Category:** `software_engineer` | **Location:** `Ahmedabad, Gujarat, India` | **Jaccard agreement:** `1.0`
- **Dataset `required_skills` (weak labels):** `communication`, `machine_learning`, `postgresql`, `python`, `sql`
- **`nlp_engine` extracted skills:** `communication`, `sql`, `machine_learning`, `python`, `postgresql`
- **Sample `unmapped_terms` (first 15):** `Kubernetes`, `DevSecOps`, `GraphQL`, `FastAPI`, `MongoDB`, `NestJS`, `DevOps`, `NoSQL`, `agile`, `Azure`, `MySQL`, `RBAC`, `Java`, `API`, `JWT`
- **Evidence snippets:**
  - `communication` (`exact`, conf `1.0`, matched `communication`): "Build and optimize RESTful & GraphQL APIs, enabling efficient communication between AI models and user interfaces."
  - `sql` (`exact`, conf `1.0`, matched `SQL`): "Manage and optimize SQL, NoSQL, and Vector databases, ensuring efficient data storage and retrieval."
  - `machine_learning` (`alias`, conf `0.95`, matched `ML`): "Work with AI engineers to store, process, and retrieve large datasets, supporting AI ML workloads."
  - `python` (`exact`, conf `1.0`, matched `Python`): "Proficiency in backend programming languages such as Python, Java, or Go."
  - `postgresql` (`exact`, conf `1.0`, matched `PostgreSQL`): "Strong expertise in database management using PostgreSQL, MySQL, MongoDB, or Cassandra."

### 10. `linkedin_4339855979` — Frontend Developer - React.js
- **Category:** `software_engineer` | **Location:** `Bengaluru, Karnataka, India` | **Jaccard agreement:** `1.0`
- **Dataset `required_skills` (weak labels):** `django`, `javascript`, `python`, `react`
- **`nlp_engine` extracted skills:** `react`, `javascript`, `django`, `python`
- **Sample `unmapped_terms` (first 15):** `GitHub`, `HTML5`, `HTML`, `CSS3`, `CSS`, `CMS`, `ES6`, `Git`, `UI`, `UX`
- **Evidence snippets:**
  - `react` (`exact`, conf `1.0`, matched `React`): "Hands-on development experience on ReactJS, React Native."
  - `javascript` (`exact`, conf `1.0`, matched `JavaScript`): "Excellent front-end development skills - JavaScript ES6 HTML5 CSS3 Bootstrap/Flex."
  - `django` (`exact`, conf `1.0`, matched `Django`): "Knowledge of the Django web framework or Python will be an added advantage."
  - `python` (`exact`, conf `1.0`, matched `Python`): "Knowledge of the Django web framework or Python will be an added advantage."
