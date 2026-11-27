# RepoSage Explained (Feynman Technique)

Explain something complex as if teaching it to a child. No jargon, plain language, concrete examples.

---

## 1. The Problem (In Plain English)

Imagine you just joined a team. The codebase is huge — thousands of files. You have three urgent questions:

1. **What should I read first to understand how this works?**
2. **Which parts are risky or broken?**
3. **Are there any dependencies we need to worry about? Any that are outdated?**

Right now, you have to:
- Manually click through GitHub/GitLab to explore the code
- Ask team members (they're busy)
- Hope you don't miss something critical

**RepoSage solves this automatically.** It reads your repository and answers all three questions with proof (evidence) for every claim.

---

## 2. How It Works (The Librarian Metaphor)

Imagine RepoSage is a **super-smart librarian** analyzing your codebase.

### Step 1: Take a Snapshot
> "First, let me make a copy of your entire library, frozen in time. I'll remember the exact date I did this, so I can compare with the next copy later."

**What actually happens:** Clone the repo, capture the git commit hash (HEAD), store it immutably.

### Step 2: Ask the Manager: "What do we have?"
> "Let me check: do you have a catalog of suppliers (dependencies)? Do you have a test library? Do you have git history? Based on that, here's what I'll analyze for you."

**What actually happens:** Manager agent checks:
- Is there a `requirements.txt` or `pyproject.toml`? → Analyze dependencies
- Is there a `tests/` folder? → Run tests to check coverage
- Is there a `.git` history? → Analyze who worked on what
- Is it Python? → Analyze the import structure

### Step 3: Run Specialist Agents (All at Once)

The librarian brings in four specialists. They all work **in parallel** (at the same time), on different tasks:

#### **Specialist 1: Architecture Expert**
> "I'm going to map out which sections of the library depend on which. I'll figure out which sections are 'central' (lots of other sections depend on them) and which are isolated. Central sections are important — if they break, everything breaks."

**What actually happens:**
- Parse Python imports with AST (Abstract Syntax Tree — a way to understand code structure)
- Build a graph: "Module A imports Module B"
- Run PageRank algorithm (same math Google uses to rank websites) to find central modules
- **Output:** "gateway.py is central (12 modules import it), core.py is central (10 modules import it), utils.py is less central (3 modules import it)"

#### **Specialist 2: Dependency Security Expert**
> "I'm going to check if any of your suppliers have known problems. I'll look them up in a public database of known vulnerabilities."

**What actually happens:**
- Read `requirements.txt`: "You use requests==2.20.0, cryptography==2.8, ..."
- Call OSV.dev API: "Is requests 2.20.0 safe? Is cryptography 2.8 safe?"
- Get back: "requests has CVE-2023-32681 (high severity), cryptography is 4 years old (stale)"
- **Output:** "requests has a vulnerability, cryptography needs an upgrade"

#### **Specialist 3: Historian**
> "I'm going to look at your git history. Who worked on what? Did one person write everything, or is it spread out? If the author quits, what knowledge walks out the door?"

**What actually happens:**
- Read git commit log: "Charlie committed to gateway.py 47 times in the last year. Alice committed to gateway.py 1 time."
- Calculate: "Charlie = 97% of commits to gateway.py" ⚠️ Bus-factor risk (the code depends on one person)
- **Output:** "gateway.py is 97% by Charlie. If Charlie leaves, we're in trouble. payment_processor.py is 85% by Alice."

#### **Specialist 4: Test Coverage Expert**
> "I'm going to run your tests and see which parts are well-tested and which parts are barely tested. If a central part isn't tested, that's risky."

**What actually happens:**
- Spin up a Docker container (locked sandbox, no network access — untrusted repo code)
- Run `pytest --cov` inside the sandbox (measure test coverage)
- Get back: "gateway.py has 15% coverage (OH NO — it's central but barely tested!), core.py has 92% coverage (good)"
- **Output:** "gateway.py is high-centrality but low-coverage. High risk."

### Step 4: Connect the Dots
> "Okay, all specialists report back. Let me see what they found. Gateway.py is:
> - Central (12 modules depend on it)
> - By one person (97% by Charlie)
> - Barely tested (15% coverage)
> - Has a critical vulnerability in a dependency
>
> This is HIGH RISK. Someone should fix this."

**What actually happens:**
- Combine all the signals: centrality (12) + bus-factor (97%) + coverage (15%) + dependency severity (high)
- Run a deterministic formula to compute a risk score
- **Output:** "gateway.py risk score = 9.2/10 (critical). Top priority."

### Step 5: Double-Check Important Findings
> "Before I report this, let me verify: does the code actually confirm what I found? Let me check the actual files to make sure I'm not making this up."

**What actually happens:**
- Evidence validation: "Is the CVE actually in the requirements.txt? Let me check. Yes, it is. Is gateway.py actually central? Let me check the imports. Yes."
- Dispute findings that can't be backed up: "If I can't find evidence, I remove the finding."

### Step 6: Write the Report

The librarian writes two documents:

#### **Document 1: Onboarding Guide**
> "If you're new here, read in this order:
> 1. core.py (most central)
> 2. api.py (second-most central)
> 3. gateway.py (central but risky)
>
> These are the people who worked on each part [with dates]:
> - gateway.py: Charlie (97% historical contribution)
> - payment_processor.py: Alice (85%)
> 
> High-risk areas to watch out for: gateway.py (central, barely tested, one person), ..."

#### **Document 2: Tech-Debt Report**
Ranked list of problems:
> 1. gateway.py (central + low-coverage + single author) = Score 9.2
> 2. requests dependency vulnerable (CVE-2023-32681) = Score 7.1
> 3. cryptography dependency stale (4 years old) = Score 5.3
> ...

Every item includes: **why it matters, what the evidence is, who can fix it**.

---

## 3. Concrete Example: PaymentService Repo

Let's walk through a real (fictional) repo:

### The Repo Structure
```
payment-service/
├── requirements.txt          # requests==2.20.0, cryptography==2.8
├── src/
│   ├── __init__.py
│   ├── core.py               # Core payment logic
│   ├── gateway.py            # Payment gateway (Stripe, PayPal integration)
│   ├── payment_processor.py  # Transaction processing
│   ├── auth.py               # Authentication
│   └── utils.py              # Utilities
├── tests/
│   ├── test_core.py          # 92% coverage
│   ├── test_gateway.py       # 15% coverage ⚠️
│   └── test_processor.py     # 78% coverage
└── .git/                      # Git history
```

### Step-by-Step Analysis

#### **Phase 1: Ingestion**
```
Input: https://github.com/acme/payment-service
↓
Clone repo
Detect: Python (yes, has .py files)
Manifests: requirements.txt ✓
Git history: .git ✓
Tests: tests/ ✓
HEAD revision: abc123def456
Size: 42 MB
↓
Status: Ready to analyze
```

#### **Phase 2: Architecture Mapper**
```
Parse imports:
  core.py:
    (no imports from internal modules)
  gateway.py:
    import core
    import utils
  payment_processor.py:
    import core
    import gateway
    import utils
  auth.py:
    import utils

Build graph:
  core (in-degree: 3, out-degree: 0, PageRank: 0.35)
  gateway (in-degree: 2, out-degree: 2, PageRank: 0.28)
  payment_processor (in-degree: 1, out-degree: 2, PageRank: 0.22)
  utils (in-degree: 3, out-degree: 0, PageRank: 0.15)

Top modules: core, gateway, payment_processor

Findings:
  - Finding(title="High-centrality module: core", severity="info", confidence=0.95)
  - Finding(title="High-centrality module: gateway", severity="info", confidence=0.95)
```

#### **Phase 3: Dependency Risk**
```
Read requirements.txt:
  requests==2.20.0
  cryptography==2.8

Query OSV API:
  requests 2.20.0: CVE-2023-32681 (high severity, remote code execution)
  cryptography 2.8: (last release Oct 2019, now Jan 2025 → 5 years old, STALE)

Findings:
  - Finding(title="CVE-2023-32681 in requests", severity="high", evidence=[...])
  - Finding(title="cryptography dependency stale", severity="medium", evidence=[...])
```

#### **Phase 4: Git History**
```
Mine git history (last 365 days):

gateway.py:
  Charlie: 47 commits (97%)
  Alice: 1 commit (3%)
  → Bus-factor risk: 97% single author

payment_processor.py:
  Alice: 42 commits (85%)
  Charlie: 7 commits (15%)
  → Bus-factor risk: 85% single author

core.py:
  Alice: 12 commits (40%)
  Bob: 18 commits (60%)
  → More distributed, lower bus-factor risk

Findings:
  - Finding(title="Bus-factor risk: gateway.py", severity="high", affected_components=["gateway.py"], evidence=[git commits])
  - Finding(title="Bus-factor risk: payment_processor.py", severity="medium", evidence=[git commits])
```

#### **Phase 5: Coverage**
```
Run tests (sandboxed):
  pytest --cov

Coverage report:
  core.py: 92%
  gateway.py: 15% ⚠️
  payment_processor.py: 78%
  auth.py: 56%

Cross-reference with centrality:
  gateway.py: in-degree=2 (central), coverage=15% (LOW) → RISK
  core.py: in-degree=3 (central), coverage=92% (HIGH) → OK
  payment_processor.py: in-degree=1 (less central), coverage=78% → OK

Findings:
  - Finding(title="Coverage gap on central module", severity="high", affected_components=["gateway.py"], evidence=[coverage report + centrality])
```

#### **Phase 6: Reasoning (Combine Signals)**
```
For gateway.py:
  Signals: centrality(2) + bus_factor(97%) + coverage(15%) + dependency_severity(high)
  
  Score formula:
    score = (centrality_percentile * 0.2) 
          + (bus_factor_percentile * 0.3)
          + ((1 - coverage) * 0.3)
          + (dependency_severity * 0.2)
    
    = (0.9 * 0.2) + (0.95 * 0.3) + ((1 - 0.15) * 0.3) + (0.8 * 0.2)
    = 0.18 + 0.285 + 0.255 + 0.16
    = 0.88 (88/100 = CRITICAL)

For CVE-2023-32681 (requests):
  Signals: external_severity(high) + used_in_central(gateway.py)
  score = 0.75 (CRITICAL)

For cryptography staleness:
  Signals: age(5 years) + not_critical_in_dependencies
  score = 0.45 (MEDIUM)
```

#### **Phase 7: Synthesis (Write Reports)**

**Onboarding Guide:**
```json
{
  "reading_order": [
    {
      "module": "core.py",
      "reason": "highest centrality (3 incoming imports)",
      "note": "Start here: core payment logic"
    },
    {
      "module": "gateway.py",
      "reason": "high centrality but HIGH RISK (see tech-debt report)",
      "note": "Important but needs attention"
    },
    {
      "module": "payment_processor.py",
      "reason": "depends on both core and gateway"
    }
  ],
  "historical_contributors": [
    {
      "module": "gateway.py",
      "primary_contributor": "charlie@acme.com",
      "share": 0.97,
      "note": "BUS-FACTOR RISK: 97% by one person"
    },
    {
      "module": "payment_processor.py",
      "primary_contributor": "alice@acme.com",
      "share": 0.85,
      "note": "85% by one person"
    }
  ],
  "high_risk_areas": [
    {
      "title": "gateway.py is critical but under-tested",
      "components": ["gateway.py"],
      "severity": "high",
      "reason": "High centrality + 15% coverage + 97% single author"
    }
  ]
}
```

**Tech-Debt Report (Ranked):**
```json
{
  "items": [
    {
      "rank": 1,
      "title": "gateway.py: high centrality + low coverage + single author",
      "severity": "critical",
      "score": 8.8,
      "contributing_signals": {
        "centrality_percentile": 0.9,
        "bus_factor_percentile": 0.95,
        "coverage_gap": 0.85,
        "dependency_risk": 0.3
      },
      "explanation": "gateway.py is critical (many modules depend on it) but has only 15% test coverage. Additionally, 97% of commits are by one person (Charlie). If Charlie leaves or the module breaks, impact is severe.",
      "recommendation": "Increase test coverage to >70% and distribute ownership (pair Charlie with Alice on new features)",
      "evidence": [
        { "source": "graph", "location": "gateway.py", "detail": "2 incoming imports" },
        { "source": "coverage", "detail": "15% line coverage" },
        { "source": "git", "detail": "47/48 commits by charlie@acme.com" }
      ]
    },
    {
      "rank": 2,
      "title": "CVE-2023-32681 in requests dependency",
      "severity": "critical",
      "score": 7.5,
      "explanation": "requests==2.20.0 has a known remote-code-execution vulnerability (CVE-2023-32681). Upgrade to >=2.31.0",
      "recommendation": "pip install requests>=2.31.0 (or latest stable)",
      "evidence": [
        { "source": "external_api", "detail": "OSV.dev CVE database", "cve": "CVE-2023-32681" }
      ]
    },
    {
      "rank": 3,
      "title": "cryptography dependency stale (5 years old)",
      "severity": "medium",
      "score": 4.5,
      "explanation": "cryptography==2.8 was released in Oct 2019. Consider upgrading for security patches and performance improvements.",
      "recommendation": "pip install cryptography>=41.0.0 (latest as of 2024)",
      "evidence": [
        { "source": "external_api", "detail": "PyPI release history" }
      ]
    }
  ],
  "correlation_groups": [
    {
      "component": "gateway.py",
      "category": "HIGH-RISK-CLUSTER",
      "signals": ["centrality", "bus_factor", "coverage_gap"],
      "finding_ids": ["finding-1", "finding-2"],
      "explanation": "gateway.py has THREE risk factors that compound: it's critical, it's under-tested, and it's owned by one person"
    }
  ]
}
```

---

## 4. Each Agent Explained Simply

| Agent | In Plain English | Input | Output |
|---|---|---|---|
| **Architecture Mapper** | "Draw a map showing which parts depend on which parts" | Python code (`.py` files) | Graph: modules + "imports" relationships + centrality scores |
| **Dependency Risk** | "Check if any of your software suppliers have known problems" | `requirements.txt` | List of CVEs + stale packages |
| **Git Historian** | "Who worked on what? Is any part owned by just one person?" | Git commit log | Churn per file, primary author per file, bus-factor risk |
| **Coverage Expert** | "Run the tests and see what % of code is exercised by those tests" | Test suite + source code | Coverage % per file; flag: central modules with low coverage |
| **Reasoner** | "Combine all the signals and figure out what's most important" | All the above + findings | Deterministic risk scores (critical/high/medium/low); correlated findings |

---

## 5. Databases Explained Simply

| Database | Its Job | Analogy |
|---|---|---|
| **Postgres** | "Store facts about the analysis: when it happened, what we found, who found it" | A filing cabinet (organized records) |
| **Neo4j** | "Store relationships: which modules import which, who committed what, what tests cover what" | A network map (how things are connected) |
| **pgvector** | "Store 'flavors' of code for similarity search: find code chunks similar to what I'm looking for" | A spice catalog (find by smell/flavor) |
| **Redis** | "Job queue: hold the list of analysis tasks to run" | A todo list |
| **Docker** | "Sandbox: run untrusted tests in a locked box so they can't mess with our computer" | A prison cell with guards |

---

## 6. Why This Matters (The Payoff)

Before RepoSage:
```
Monday: New dev joins
  "What should I read?"
  → Nobody knows, ask around
  "Is anything broken?"
  → Somebody says "yeah, payment gateway is risky"
  "How risky?"
  → "Pretty risky. Charlie owns it and there's not much test coverage"
  → Manual investigation (3 hours wasted)

After 3 months: Code disaster happens in payment gateway
  → Business loses money
  → Blame game: "Why wasn't this caught?"
```

With RepoSage:
```
Monday: New dev joins
  POST /runs {repo_url: ...}
  
  5 minutes later: "Here's your roadmap"
  
  Onboarding guide:
    - Read core.py first
    - WARNING: gateway.py is critical but under-tested (15% coverage)
    - WARNING: gateway.py owned 97% by Charlie (bus-factor risk)
  
  Tech-debt report:
    - gateway.py (score 8.8/10) — CRITICAL
    - Upgrade requests dependency (CVE-2023-32681)
    - Upgrade cryptography (stale)
  
Result:
  Team immediately prioritizes gateway.py fixes
  New dev understands risks without asking around
  Business avoids disaster
```

---

## 7. The Big Picture

**RepoSage is automation for the question: "Is this codebase healthy?"**

It's like a doctor doing a checkup:
1. **Listen to the symptoms** (run the tests, check the logs)
2. **Examine the patient** (parse the code, run metrics)
3. **Review the history** (git log, who worked on what)
4. **Connect the clues** (centrality + coverage + bus-factor + vulnerabilities)
5. **Write a diagnosis** (this is risky, this is fine, do this first)
6. **Prescribe treatment** (upgrade dependencies, add tests, distribute ownership)

The whole thing is **deterministic** (reproducible, no guessing) and **evidence-backed** (every claim has proof).

---

## 8. Key Insight: Why Evidence Matters

> "I could tell you 'gateway.py is risky' and you'd have to trust me."
>
> "But instead, I show you:
> - Here's the import map (gateway.py is imported by 12 modules)
> - Here's the coverage report (15% of gateway.py is tested)
> - Here's the git history (Charlie wrote 97% of it)
> - Here's the CVE database entry (and gateway.py uses a vulnerable package)
>
> Now you see for yourself. I didn't just tell you—I showed you proof."

That's the difference. No hallucinations. No "trust me." Just facts + reasoning.
