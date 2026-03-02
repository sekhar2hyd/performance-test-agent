"use strict";

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const {
  runLoadTestWithUsers,
  DEFAULT_SLA_AVG_MS,
  DEFAULT_ITERATIONS,
  DEFAULT_USERS,
  summarize,
} = require("./load-test-runner");

const DEFAULT_SCENARIOS_PATH = path.join(__dirname, "scenarios.json");

function createPrompter() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return {
    ask(question, defaultValue) {
      const def = defaultValue != null && defaultValue !== "" ? ` (default: ${defaultValue})` : "";
      return new Promise((resolve) => {
        rl.question(`${question}${def}: `, (answer) => {
          const trimmed = (answer || "").trim();
          resolve(trimmed !== "" ? trimmed : (defaultValue != null ? String(defaultValue) : ""));
        });
      });
    },
    close() {
      rl.close();
    },
  };
}

async function promptForBusinessInputs(defaults) {
  console.log("\n--- Enter test parameters (business requirements) ---\n");

  const prompter = createPrompter();
  try {
    const url = await prompter.ask("1. URL to test", defaults.url || "https://www.starbucks.com/");
    if (!url) {
      console.error("URL is required.");
      process.exit(1);
    }

    const slaInput = await prompter.ask("2. SLA - average load time limit (milliseconds)", "");
    const slaMs = parseInt(slaInput, 10);
    if (!slaInput || !Number.isFinite(slaMs) || slaMs <= 0) {
      console.error("SLA is required (positive number, e.g. 1000). No default.");
      process.exit(1);
    }
    defaults.slaMs = slaMs;

    const iterInput = await prompter.ask("3. Number of iterations per user", String(defaults.iterations));
    const iterations = parseInt(iterInput, 10);
    if (!Number.isFinite(iterations) || iterations <= 0) {
      console.error("Invalid iterations; using default", DEFAULT_ITERATIONS);
      defaults.iterations = DEFAULT_ITERATIONS;
    } else {
      defaults.iterations = iterations;
    }

    const usersInput = await prompter.ask("4. Number of concurrent users", String(defaults.users));
    const users = parseInt(usersInput, 10);
    if (!Number.isFinite(users) || users < 1) {
      console.error("Invalid users; using default", DEFAULT_USERS);
      defaults.users = DEFAULT_USERS;
    } else {
      defaults.users = users;
    }

    return {
      url: url.startsWith("http") ? url : `https://${url}`,
      iterations: defaults.iterations,
      slaMs: defaults.slaMs,
      users: defaults.users,
    };
  } finally {
    prompter.close();
  }
}

function parseArgs(argv) {
  const args = {
    scenariosPath: DEFAULT_SCENARIOS_PATH,
    url: null,
    iterations: DEFAULT_ITERATIONS,
    slaMs: DEFAULT_SLA_AVG_MS,
    users: DEFAULT_USERS,
    headed: false,
    noAi: true,
    quiet: false,
    interactive: false,
  };

  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--scenarios" || a === "--config") args.scenariosPath = argv[++i] ?? args.scenariosPath;
    else if (a.startsWith("--scenarios=")) args.scenariosPath = a.slice("--scenarios=".length);
    else if (a === "--url") args.url = argv[++i] ?? args.url;
    else if (a.startsWith("--url=")) args.url = a.slice("--url=".length);
    else if (a === "--iterations") args.iterations = Number(argv[++i] ?? args.iterations);
    else if (a.startsWith("--iterations=")) args.iterations = Number(a.slice("--iterations=".length));
    else if (a === "--sla") args.slaMs = Number(argv[++i] ?? args.slaMs);
    else if (a.startsWith("--sla=")) args.slaMs = Number(a.slice("--sla=".length));
    else if (a === "--users") args.users = Number(argv[++i] ?? args.users);
    else if (a.startsWith("--users=")) args.users = Number(a.slice("--users=".length));
    else if (a === "--headed") args.headed = true;
    else if (a === "--ai") args.noAi = false;
    else if (a === "--quiet") args.quiet = true;
    else if (a === "--interactive" || a === "-i") args.interactive = true;
  }

  if (!Number.isFinite(args.iterations) || args.iterations <= 0) args.iterations = DEFAULT_ITERATIONS;
  if (!Number.isFinite(args.slaMs) || args.slaMs <= 0) args.slaMs = DEFAULT_SLA_AVG_MS;
  if (!Number.isFinite(args.users) || args.users < 1) args.users = DEFAULT_USERS;
  return args;
}

function loadScenarios(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const data = JSON.parse(raw);
  let scenarios;
  let defaults = {};
  if (Array.isArray(data)) {
    scenarios = data.map((s) => ({ name: s.name || s.url, url: s.url, iterations: s.iterations, slaMs: s.slaMs, users: s.users }));
  } else if (data && Array.isArray(data.scenarios)) {
    scenarios = data.scenarios.map((s) => ({
      name: s.name || s.url,
      url: s.url,
      iterations: s.iterations,
      slaMs: s.slaMs,
      users: s.users,
    }));
    if (data.defaults && typeof data.defaults === "object") defaults = data.defaults;
  } else {
    throw new Error("scenarios file must be a JSON array or { defaults?, scenarios }");
  }
  return { scenarios, defaults };
}

async function main() {
  let { scenariosPath, url: urlArg, iterations, slaMs, users, headed, noAi, quiet, interactive } =
    parseArgs(process.argv);

  if (interactive) {
    const inputs = await promptForBusinessInputs({ url: urlArg, iterations, slaMs, users });
    urlArg = inputs.url;
    iterations = inputs.iterations;
    slaMs = inputs.slaMs;
    users = inputs.users;
    console.log("\nRunning with: URL =", urlArg, "| iterations =", iterations, "| SLA =", slaMs, "ms | users =", users);
    console.log("");
  }

  const useAi = !noAi && !!process.env.ANTHROPIC_API_KEY;
  if (!useAi && !noAi) {
    console.warn("ANTHROPIC_API_KEY not set; running without Anthropic (use --no-ai or set key).");
  }

  let scenarios;
  if (urlArg) {
    scenarios = [{ name: urlArg, url: urlArg, iterations, slaMs, users }];
    console.log("Single-URL mode: url, iterations, sla, users from CLI.");
  } else {
    try {
      const { scenarios: loaded, defaults: fileDefaults } = loadScenarios(scenariosPath);
      scenarios = loaded.map((s) => ({
        ...s,
        iterations: s.iterations != null ? s.iterations : fileDefaults.iterations != null ? fileDefaults.iterations : iterations,
        slaMs: s.slaMs != null ? s.slaMs : fileDefaults.slaMs != null ? fileDefaults.slaMs : slaMs,
        users: s.users != null ? s.users : fileDefaults.users != null ? fileDefaults.users : users,
      }));
    } catch (err) {
      console.error("Failed to load scenarios:", err.message);
      process.exit(1);
    }
    if (!scenarios.length) {
      console.error("No scenarios in", scenariosPath);
      process.exit(1);
    }
    console.log("Workflow: same load model and SLA; per-scenario overrides from config.");
  }

  console.log("Defaults: iterations =", iterations, "| SLA (avg ms) =", slaMs, "| users =", users);
  console.log("");

  const runResults = [];

  for (const scenario of scenarios) {
    const effectiveIter = scenario.iterations != null ? scenario.iterations : iterations;
    const effectiveSla = scenario.slaMs != null ? scenario.slaMs : slaMs;
    const effectiveUsers = scenario.users != null ? scenario.users : users;
    console.log(
      `\n--- ${scenario.name} (${scenario.url}) | ${effectiveUsers} user(s), ${effectiveIter} iter each | SLA ≤ ${effectiveSla} ms ---`
    );
    const out = await runLoadTestWithUsers({
      url: scenario.url,
      name: scenario.name,
      iterations: effectiveIter,
      users: effectiveUsers,
      slaMs: effectiveSla,
      useAi,
      headed,
      quiet,
    });
    runResults.push({ ...out, slaMs: effectiveSla, users: effectiveUsers });

    const totalRequests = out.results.length;
    console.log(
      `Summary: ${totalRequests} requests, avg load ${Math.round(out.avgNavMs)} ms | ${out.slaPassed ? "PASSED" : "FAILED"}`
    );
    if (!quiet && out.results.length <= 30) {
      console.log(
        "Samples:",
        out.results
          .slice(0, 10)
          .map((r) => `u${r.user != null ? r.user : 1}#${r.iter}:${r.navMs}ms ${r.sla}`)
          .join(" "),
        out.results.length > 10 ? "..." : ""
      );
    }
  }

  console.log("\n========== WORKFLOW RESULT ==========");
  const table = runResults.map((r) => ({
    scenario: r.name,
    url: r.url,
    users: r.users,
    iterations: r.results.length / r.users,
    totalRequests: r.results.length,
    avgMs: Math.round(r.avgNavMs),
    slaMs: r.slaMs,
    result: r.slaPassed ? "PASSED" : "FAILED",
  }));
  console.table(table);

  const allPassed = runResults.every((r) => r.slaPassed);
  console.log(allPassed ? "Overall: PASSED" : "Overall: FAILED (one or more scenarios missed SLA)");
  if (!allPassed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
