# RepoSage: Execution Flow & File Invocation Order

A complete ordered list of files invoked from `POST /runs` through the entire analysis pipeline to `GET /runs/{id}/results`, showing exactly what happens at each step.

---

## Phase 0: API Request (FastAPI Layer)

### Step 1: User submits a repository
**File:** `app/main.py`
**Route:** `POST /runs`
**Input:** `{"repo_url": "https://github.com/example/payment-service"}`
**What happens:** Route handler receives request, validates schema

### Step 2: Dependency injection resolves dependencies
**File:** `app/api/deps.py`
**What happens:** Database session, settings, etc. are injected

### Step 3: Call the submit_run service
**File:** `app/services/runs.py` → `submit_run()`
**What happens:** 
- Create Repository row (if new)
- Create Run row
- Create Job row (status=pending)

---

## Phase 1: Ingestion (Synchronous, Blocks Request)

### Step 4: Ingest repository
**File:** `app/services/ingestion.py` → `IngestionService.ingest()`
**What happens:**
- Clone/copy repo to `workdir_root/{run_id}`
- Detect language (Python?)
- Detect manifests (`requirements.txt`, `pyproject.toml`)
- Capture HEAD revision
- Check size limit
- **Result:** `IngestionResult(workdir, revision, size_mb, language, manifest_files)`

### Step 5: Store ingestion result in Run row
**File:** `app/db/models.py` (ORM)
**What happens:**
- Update `run.revision`, `run.size_mb`, `run.manifest_files`, `run.workdir`
- Flush to Postgres

### Step 6: Check idempotency
**File:** `app/services/runs.py` → `_existing_completed_run()`
**What happens:**
- Query: "Is there a completed run for this repo + revision?"
- If YES: return existing job (202, but job status = complete already)
- If NO: continue to enqueue

### Step 7: Enqueue analysis to job queue
**File:** `app/services/queue.py` → `JobQueue.enqueue_analysis()`
**What happens:**
- Push job to Redis/RQ: `{run_id: "run-abc123", ...}`
- Job status = pending
- Commit to DB
- **Return 202** with `{job_id, run_id, repo_id, status: "pending"}`

---

## Phase 2: Worker Picks Up Job (Background)

### Step 8: Worker main loop
**File:** `app/worker.py` → `main()`
**What happens:**
- Infinite loop: dequeue from Redis
- Call `run_analysis(job_id, run_id)`

### Step 9: Fetch run from DB
**File:** `app/services/executor.py` (or inline in worker)
**What happens:**
- Load Run row from Postgres
- Prepare initial state

---

## Phase 3: LangGraph Orchestration

### Step 10: Create initial RunState
**File:** `app/orchestration/state.py` → `make_initial_state()`
**What happens:**
```python
state = RunState(
    run_id="run-abc123",
    repo_id="repo-xyz",
    workdir="/path/to/repo",
    revision="abc123def456",
    language="python",
    manifest_files=["requirements.txt"],
    architecture=None,  # will be filled by nodes
    findings=[],        # will be appended by nodes
    agent_status={},    # will record per-node status
)
```

### Step 11: Build LangGraph workflow
**File:** `app/orchestration/graph.py` → `build_graph()`
**What happens:**
- Create StateGraph with RunState
- Add nodes: ingest, manager, architecture, dependency, git_history, coverage, normalize, reason, synthesis
- Add edges (START → ingest → manager → {arch ‖ dep ‖ git} → coverage → ...)
- Compile with checkpointer (for resume support)

### Step 12: Invoke the graph
**File:** `app/orchestration/graph.py` → `run_workflow()`
**What happens:**
- `graph.invoke(initial_state, config={...})`
- **Enters node execution loop**

---

## Phase 4: Node 1 — Ingest

### Step 13: Run ingest node
**File:** `app/orchestration/nodes.py` → `ingest_node()`
**What happens:**
- Check required state inputs (workdir, revision) are present
- Record status: "complete"
- **Return:** `{"node_status": {"ingest": "complete"}}`

---

## Phase 5: Node 2 — Manager / Investigation

### Step 14: Manager decides which analyses apply
**File:** `app/orchestration/manager.py` → `plan_investigation()`
**What happens:**
- Check: `manifest_files` exists? → enable "dependency"
- Check: `.git` exists? → enable "git_history"
- Check: `tests/` or `test_*.py` exists? → enable "coverage"
- Architecture always enabled for Python repos
- **Return:** `{"enabled": ["architecture", "dependency", "git_history", "coverage"], "skipped": {...}}`

### Step 15: Manager node updates state
**File:** `app/orchestration/nodes.py` → `manager_node()`
**What happens:**
- Call `plan_investigation(state)`
- **Return:** `{"plan": {...}, "node_status": {"manager": "complete"}}`

---

## Phase 6: Node 3-5 — Fan-Out (Parallel Execution)

Three specialists run in parallel. Each uses `run_node()` wrapper for timing/retries/metrics.

### Step 16A: Architecture Mapper (Parallel)
**File:** `app/orchestration/nodes.py` → `architecture_node()`
**Files called:**
- `app/analyzers/architecture_mapper.py` → `ArchitectureMapper.run()`
  - Parse imports with Python `ast` module
  - Build edge list
  - Compute centrality with `networkx.pagerank()`
  - Create module graph
- `app/analyzers/graph.py` → `ModuleGraph.from_architecture()`
  - Identify high-centrality modules
- Write to Neo4j (via driver)
  - Create Module nodes
  - Create IMPORTS edges
  - Store centrality scores

**What happens:**
- AST parse all `.py` files in repo
- Compute PageRank centrality
- Emit high-centrality findings
- Store graph in Neo4j
- **Return:** `{"architecture": graph_obj, "findings": [Finding(...), ...], "node_status": {"architecture": "complete"}}`

### Step 16B: Dependency Risk Agent (Parallel)
**File:** `app/orchestration/nodes.py` → `dependency_node()`
**Files called:**
- `app/analyzers/dependencies/agent.py` → `DependencyRiskAgent.analyze()`
  - Parse `requirements.txt` / `pyproject.toml`
  - Extract `(package, version)` tuples
- `app/analyzers/dependencies/osv_client.py` → `OSVClient.query_batch()`
  - Batch query OSV API: `POST https://api.osv.dev/v1/querybatch`
  - Get CVE severity for each package
- `app/analyzers/dependencies/pypi_client.py` (or inline)
  - Query PyPI JSON API for release dates
  - Flag old packages as "stale"
- Emit findings for CVE + staleness

**What happens:**
- Query OSV.dev for vulnerabilities
- Normalize severity (critical/high/medium/low)
- Emit findings for each CVE + stale dependency
- **Return:** `{"dependency_report": report_obj, "findings": [Finding(...), ...], "node_status": {"dependency": "complete"}}`

### Step 16C: Git History & Ownership Agent (Parallel)
**File:** `app/orchestration/nodes.py` → `git_history_node()`
**Files called:**
- `app/analyzers/githistory/agent.py` → `GitHistoryAgent.analyze()`
  - Use GitPython to read `.git/`
  - Mine commit log (capped to `history_window_days`)
  - Compute per-module:
    - Commit count
    - Primary author + share
    - Churn (frequency + lines changed)
- Emit findings for bus-factor risk (single author > threshold)

**What happens:**
- Traverse git commit log
- Extract authorship per module
- Flag high-concentration modules
- Write to Neo4j: Developer, Commit, File nodes + relationships
- **Return:** `{"ownership_report": report_obj, "findings": [Finding(...), ...], "node_status": {"git_history": "complete"}}`

---

## Phase 7: Node 6 — Coverage (After Specialists, Runs Once)

### Step 17: Coverage Gap Agent
**File:** `app/orchestration/nodes.py` → `coverage_node()`
**Files called:**
- `app/analyzers/coverage/agent.py` → `CoverageGapAgent.run()`
  - Get sandbox runner
  - Use `app/sandbox/runner.py` → `DockerSandboxRunner.run_coverage()`

**Docker execution inside sandbox:**
```bash
docker run \
  --network=none --read-only \
  --mem-limit 2048m --nano-cpus 2000000000 \
  --pids-limit 256 \
  -v /repo:/work/repo:ro \
  -v /scratch:/scratch:rw \
  reposage-sandbox:latest \
  pytest --cov=/work/repo --cov-report=json:/scratch/coverage.json
```

**What happens:**
- Clone tests into sandbox
- Run `pytest --cov` (no network, read-only fs)
- Collect `coverage.json`
- Parse coverage.py output: `{file: line_coverage_fraction}`
- Cross-reference against centrality: flag high-centrality + low-coverage
- Emit findings for coverage gaps

**Return:** `{"coverage": result_obj, "findings": [Finding(...), ...], "node_status": {"coverage": "complete"}}`

---

## Phase 8: Node 7 — Normalize

### Step 18: Finding Normalizer
**File:** `app/orchestration/nodes.py` → `normalize_node()`
**What happens:**
- Collect all findings from state.findings (merged via operator.add)
- Deduplicate by `(agent, category, title)`
- Keep highest-confidence duplicate
- Sort by severity (critical → high → medium → low → info)
- **Return:** `{"artifacts": {"normalized_findings": [canonical_findings]}}`

---

## Phase 9: Node 8 — Reasoning

### Step 19: Validation, Conflict Resolution, Risk Scoring, Correlation
**File:** `app/orchestration/nodes.py` → `reason_node()`
**Files called:**
- `app/reasoning/validation.py` → `EvidenceValidator.validate()`
  - Check high-severity findings against repo evidence
  - Dispute findings without evidence
- `app/reasoning/conflict.py` → `ConflictResolver.resolve()`
  - Detect contradictory findings (e.g., one agent says "high risk", another says "low")
  - Resolve by confidence/strength or preserve as unresolved
- `app/reasoning/risk.py` → `RiskScorer.score_all()`
  - Normalize signals: centrality, churn, coverage, dependency_severity, bus_factor
  - Compute combined risk score (deterministic formula)
  - Preserve contributing signals + explanation
- `app/reasoning/correlation.py` → `correlate_findings()`
  - Group related findings affecting same component
  - Avoid double-counting
- `app/reasoning/evidence_store.py` → `build_evidence_store()`
  - Index evidence by component for later queries

**What happens:**
- Validate important findings
- Resolve/preserve conflicts
- Score tech debt deterministically
- Correlate related findings
- **Return:** `{"conflicts": [...], "artifacts": {"reasoned_findings", "tech_debt_ranked", ...}}`

---

## Phase 10: Node 9 — Synthesis

### Step 20: Synthesis Agent
**File:** `app/orchestration/nodes.py` → `synthesis_node()`
**Files called:**
- `app/synthesis/agent.py` → `SynthesisAgent.build_onboarding()`
  - Extract reading order (ranked by centrality)
  - Extract historical contributors
  - Extract high-risk areas from findings
  - Return structured dict: `{"reading_order": [...], "contributors": [...], "high_risk": [...]}`

- `app/synthesis/agent.py` → `SynthesisAgent.build_tech_debt_report()`
  - Rank findings by combined score
  - Include correlation groups
  - Include conflicts (if any)
  - Return structured dict: `{"items": [ranked_findings], "correlation_groups": [...], ...}`

- `app/synthesis/chunking.py` → `chunk_repository()`
  - Split code files and docs into ~300-token chunks
  - Extract line ranges, symbols

- `app/synthesis/embeddings.py` → `get_embedding_provider()`
  - Get embeddings (deterministic hashing by default, or real model if wired)
  - Embed chunks

- Write embeddings to pgvector
  - `INSERT INTO code_chunks (file_path, symbol, embedding, ...)`

**What happens:**
- Assemble onboarding guide (structured dict)
- Assemble tech-debt report (structured dict)
- Embed code chunks into pgvector for semantic retrieval
- **Return:** `{"artifacts": {"onboarding": {...}, "tech_debt_report": {...}, ...}}`

---

## Phase 11: Persist to Databases

### Step 21: Write to Postgres
**File:** `app/orchestration/graph.py` (or implicit in LangGraph invocation)
**What happens:**
- Take final state
- Extract `run.artifacts` → save to Postgres
- Extract `findings` list → insert into findings table
- Extract `evidence` → insert into evidence table
- Extract `agent_metrics` → insert into agent_metrics table
- Commit transaction

### Step 22: Confirm Job Completion
**File:** `app/db/models.py` → Job row
**What happens:**
- Update Job.status = "complete"
- Update Job.agent_status = final per-node statuses
- Commit

---

## Phase 12: Client Retrieves Results

### Step 23: Poll job status
**Route:** `GET /runs/{job_id}/status`
**File:** `app/api/routes_runs.py` → `get_run_status()`
**What happens:**
- Query Job + Run rows
- Return `{status: "complete", agent_status: {...}, ...}`

### Step 24: Fetch results
**Route:** `GET /runs/{job_id}/results`
**File:** `app/api/routes_runs.py` → `get_run_results()`
**What happens:**
- Query Run.artifacts (Postgres JSON column)
- Query findings table (all findings for this run)
- Query evidence table (evidence for each finding)
- Build response:
  ```json
  {
    "run_id": "run-abc123",
    "status": "complete",
    "findings": [...],
    "artifacts": {
      "onboarding": {...},
      "tech_debt_report": {...}
    },
    "analysis": {
      "node_status": {...},
      "incomplete": [],
      "failed": []
    }
  }
  ```

### Step 25: (Optional) Fetch architecture graph
**Route:** `GET /runs/{job_id}/graph`
**File:** `app/api/routes_runs.py` → `get_run_graph()`
**What happens:**
- Query Run.artifacts['architecture_graph'] (or Neo4j for fresh data)
- Extract nodes + edges
- Return for frontend visualization

### Step 26: (Optional) Fetch single finding with evidence
**Route:** `GET /runs/{job_id}/findings/{finding_id}`
**File:** `app/api/routes_runs.py` → `get_finding()`
**What happens:**
- Query Finding by ID
- Query Evidence rows for that finding
- Build response with full provenance

### Step 27: (Optional) Ask copilot a question
**Route:** `POST /runs/{job_id}/query`
**File:** `app/api/routes_runs.py` → `query_run()`
**Files called:**
- `app/services/copilot_service.py` → `answer_question()`
  - `app/copilot/router.py` → `QueryRouter.route()`
    - Classify intent (dependency / blast-radius / ownership / risk / reading-order / flow / semantic)
    - Extract target module
  - `app/copilot/retrieval.py` → `Retriever` (graph / git / vector / source)
    - `GraphRetriever` → traverse Neo4j for dependencies/blast-radius
    - `GitRetriever` → lookup ownership_report for contributors
    - `VectorRetriever` → pgvector cosine similarity search
    - `SourceRetriever` → read actual file lines
  - `app/copilot/answer.py` → `AnswerGenerator.generate()`
    - Template the answer
    - Attach source references
    - Or return "insufficient evidence"

**What happens:**
- Route question to appropriate retriever(s)
- Format answer with citations
- Return `{text: "...", sources: [{source_type, source, location}], intent: "..."}`

---

## Complete File Dependency Graph (60 Files Touched)

```
API Layer (5 files)
├── app/main.py
├── app/api/routes_runs.py
├── app/api/deps.py
├── app/schemas/run.py
└── app/schemas/results.py

Service Layer (3 files)
├── app/services/runs.py
├── app/services/ingestion.py
└── app/services/queue.py

Orchestration (4 files)
├── app/orchestration/graph.py
├── app/orchestration/nodes.py
├── app/orchestration/manager.py
└── app/orchestration/state.py

Analysis / Deterministic (12 files)
├── app/analyzers/architecture_mapper.py
├── app/analyzers/ast_parser.py
├── app/analyzers/graph.py
├── app/analyzers/dependencies/agent.py
├── app/analyzers/dependencies/osv_client.py
├── app/analyzers/dependencies/pypi_client.py
├── app/analyzers/githistory/agent.py
├── app/analyzers/githistory/miner.py
├── app/analyzers/coverage/agent.py
├── app/sandbox/runner.py
├── app/sandbox/models.py
└── app/sandbox/coverage_parser.py

Reasoning (5 files)
├── app/reasoning/validation.py
├── app/reasoning/conflict.py
├── app/reasoning/risk.py
├── app/reasoning/correlation.py
└── app/reasoning/evidence_store.py

Synthesis (3 files)
├── app/synthesis/agent.py
├── app/synthesis/chunking.py
└── app/synthesis/embeddings.py

Copilot (4 files)
├── app/copilot/router.py
├── app/copilot/retrieval.py
├── app/copilot/answer.py
└── app/services/copilot_service.py

Database / Persistence (4 files)
├── app/db/models.py
├── app/db/session.py
├── app/graphstore/neo4j_store.py
└── app/graphstore/base.py

Configuration (2 files)
├── app/config.py
└── .env

Testing (12 files)
├── tests/test_orchestration.py
├── tests/test_architecture.py
├── tests/test_dependencies.py
├── tests/test_githistory.py
├── tests/test_coverage.py
├── tests/test_reasoning.py
├── tests/test_synthesis.py
├── tests/test_sandbox_isolation.py
├── tests/test_e2e.py
├── tests/conftest.py
└── ...

Worker (1 file)
└── app/worker.py
```

---

## Summary: 60+ Files Touched in One Complete Run

**Input:** `POST /runs {repo_url: "..."}`
**Output:** `GET /runs/{id}/results {onboarding: {...}, tech_debt_report: {...}, findings: [...]}`
**Time:** ~30-120 seconds (depending on repo size)
**Databases touched:** Postgres, Neo4j, pgvector (optional), Redis, Docker
**Code execution:** Python AST, networkx, GitPython, httpx, pytest (sandboxed)
