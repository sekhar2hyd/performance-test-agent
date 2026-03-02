# Load test workflow

Reusable workflow: provide **URL**, **iterations**, **SLA**, and **concurrent users** via CLI or config. Same load model applies everywhere.

## 1. Single run (CLI: url, iterations, SLA, users)

Run one URL with full control from the command line:

```bash
node run-workflow.js --url "https://www.starbucks.com/" --iterations 10 --sla 1000 --users 3
```

| Option | Default | Description |
|--------|---------|-------------|
| `--url` | (required for single-URL) | URL to load |
| `--iterations` | 10 | Iterations **per user** |
| `--sla` | 1000 | SLA: average load time must be ≤ this (ms) |
| `--users` | 1 | Number of **concurrent users** (parallel sessions) |

Total requests = **users × iterations**. SLA is applied to the average response time across all requests.

Examples:

```bash
# 5 concurrent users, 10 iterations each = 50 requests, 1s SLA
node run-workflow.js --url "https://example.com" --users 5 --iterations 10 --sla 1000

# Single user, 20 iterations, stricter SLA
node run-workflow.js --url "https://example.com" --iterations 20 --sla 500
```

## 2. Scenarios from file (same params + per-scenario overrides)

With **no** `--url`, the workflow reads **scenarios.json** and runs each scenario with the same load model. CLI args are defaults; each scenario can override **iterations**, **slaMs**, and **users**.

**scenarios.json** can be:

**A) Array (CLI defaults only):**

```json
[
  { "name": "Home", "url": "https://www.starbucks.com/" },
  { "name": "Menu", "url": "https://www.starbucks.com/menu", "users": 3, "slaMs": 1500 }
]
```

**B) Object with defaults and scenarios (recommended):**

```json
{
  "defaults": {
    "iterations": 10,
    "slaMs": 1000,
    "users": 1
  },
  "scenarios": [
    { "name": "Starbucks Home", "url": "https://www.starbucks.com/" },
    { "name": "Starbucks Menu", "url": "https://www.starbucks.com/menu" },
    { "name": "Heavy test", "url": "https://example.com", "users": 5, "iterations": 20, "slaMs": 2000 }
  ]
}
```

Per-scenario fields:

- **`name`** – Label in reports  
- **`url`** – Page to load  
- **`iterations`** – Optional. Iterations per user for this scenario  
- **`slaMs`** – Optional. SLA (avg load time, ms) for this scenario  
- **`users`** – Optional. Concurrent users for this scenario  

Run all scenarios (defaults from CLI, overrides from file):

```bash
node run-workflow.js
node run-workflow.js --iterations 5 --users 2 --sla 1500
node run-workflow.js --scenarios=prod.json --quiet
```

## 3. Single-URL script (starbucks-perf.js)

Same engine; convenient for one-off URLs with optional concurrency:

```bash
node starbucks-perf.js --url "https://www.starbucks.com/" --iterations 10 --sla 1000 --users 3
node starbucks-perf.js --no-ai --users 5
```

## 4. Load model and SLA (shared)

- **Load model:** Each “user” runs a sequence of page loads (`page.goto(..., waitUntil: "load")`). With **N users**, N sequences run **in parallel**. Each user runs **M iterations** (M = `iterations`). Total requests = **N × M**.
- **SLA:** **Average** load time over all requests must be ≤ SLA (e.g. 1000 ms). If the average exceeds the SLA, the run is **FAILED** (exit code 1).

To add a new test: add a scenario to **scenarios.json** or pass **--url** with **--iterations**, **--sla**, and **--users** on the CLI.

## 5. Interactive mode (prompt for URL, SLA, iterations, users)

When you want to supply the four business parameters at runtime, run in **interactive** mode. You will be prompted for:

1. **URL to test**
2. **SLA** – average load time limit (milliseconds)
3. **Number of iterations per user**
4. **Number of concurrent users**

Defaults are shown in parentheses; press Enter to accept them.

```bash
node run-workflow.js --interactive
# or
node run-workflow.js -i
# or
npm run test:interactive
```

You can still pass defaults via CLI; they will be used as the suggested values in the prompts:

```bash
node run-workflow.js -i --sla 1500 --users 2
```
