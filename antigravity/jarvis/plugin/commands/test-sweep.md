---
description: Test generation campaign — one worker packet per module, with validation gates.
---

# Test Sweep Mode

In jarvis, who writes and who reviews follows the supervisor tiers and `agy-do.ps1`. The steps below do not override them.

Test generation campaign with validation gates, one worker packet at a time.

**Supports**: Jest, Vitest (JS/TS) and pytest (Python)

## STEP 0: Confidence Check & Doc Lookup

Before writing tests, if unsure about testing patterns for the specific framework (e.g., testing FastAPI endpoints, mocking SQLAlchemy sessions, React Testing Library queries), use **Context7 MCP** (`mcp__context7__resolve-library-id` then `mcp__context7__query-docs`) to look up the latest testing docs. Only send packets when confident about the testing approach.

## SCOPE BOUNDARY

**IN SCOPE — Only create/modify:**
- Test files (`*.test.ts`, `*.test.tsx`, `*.spec.ts`, `__tests__/`, `test_*.py`, `*_test.py`, `tests/`)
- Test utilities, fixtures, and mocks (in test directories)
- Test framework configuration (Jest, Vitest, pytest — if needed for new patterns)

**OUT OF SCOPE — Do NOT modify:**
- Source code (tests must pass against CURRENT source)
- Application configuration
- Build or deployment files
- Existing passing tests (don't modify expectations)

---

## STEP 1: Coverage Assessment

Determine what needs testing. **Detect the project language first**:

```bash
# --- JS/TS Projects ---
# Inspect package.json first; then run its test script with the detected package manager.
node -p "require('./package.json').scripts?.test || 'NO_TEST_SCRIPT'"
# Find untested files
find src -name "*.ts" -o -name "*.tsx" | grep -v test | grep -v __tests__ | sort > /tmp/all-source.txt
find src -name "*.test.*" -o -name "*.spec.*" | sed 's/.test././;s/.spec././;s/__tests__\///' | sort > /tmp/tested.txt
comm -23 /tmp/all-source.txt /tmp/tested.txt | head -30

# --- Python Projects ---
pytest --cov --cov-report=term-missing 2>&1 | tail -40
# Find untested files
find . -name "*.py" -not -path "*/test*" -not -path "*/__pycache__/*" -not -name "test_*" | sort > /tmp/all-source.txt
find . -name "test_*.py" -o -name "*_test.py" | sort > /tmp/tested.txt
```

Tell the user:
> "Current state: [X files tested / Y total]. Untested files with highest impact: [list top 10]."

Ask:
> "Which files/modules should I target? Or should I sweep all untested files?"

---

## STEP 2: Packet Plan

Group files by module, one packet each:

```markdown
| Packet | Target files | Est. tests | Priority |
|--------|-------------|------------|----------|
```

**Confirm with the user** before the first packet.

---

## STEP 3: Send One Packet at a Time

For each module, write a packet as the supervisor rules say and run it with `agy-do.ps1`. Put in it:

- the source files to read completely, and 2-3 existing tests whose style to match
- SUCCESS CRITERIA: happy path, edge cases, error paths, boundary values
- CONSTRAINTS: create or change test files only, never source
- VALIDATE: the project's test command for those files

The worker cannot run tests: run VALIDATE yourself, then send the next packet.

---

## STEP 4: Validation Gate

After each packet, run ALL that apply:

```bash
# --- JS/TS Projects ---
node -p "require('./package.json').scripts?.test || 'NO_TEST_SCRIPT'"
# Run package.json's test script with the detected project package manager and no
# runner-specific flags. Run typecheck, coverage, and build scripts only when defined.

# --- Python Projects ---
pytest 2>&1 | tail -50                               # Full test suite
pytest --cov --cov-report=term-missing 2>&1 | tail -40  # Coverage
mypy . 2>/dev/null | tail -20                        # Type check
```

### Gate Criteria
- **All existing tests still pass** (zero regressions)
- **All new tests pass**
- **TypeScript compiles**

If any new test fails:
1. Diagnose which tests fail and why
2. Fix the failing tests (NOT the source)
3. Re-run until clean

**Do NOT report success until ALL gates pass.**

---

## STEP 5: Report

```markdown
## Test Sweep Complete

### Coverage
| Metric | Before | After | Delta |
|--------|--------|-------|-------|
| Files tested | X | Y | +Z |
| Total tests | X | Y | +Z |
| Line coverage | X% | Y% | +Z% |
| Branch coverage | X% | Y% | +Z% |

### Packet Results
| Packet | Files | New Tests | Status |
|-------|-------|-----------|--------|
| 1 | [files] | XX | PASS |
| 2 | [files] | XX | PASS |

### Validation
- Full suite: PASS (X tests, 0 failures)
- TypeScript: PASS
- Regressions: NONE

### Untested Areas Remaining
- [files still without tests, if any]
```
