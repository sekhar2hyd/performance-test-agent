"use strict";

const { runLoadTestWithUsers, DEFAULT_SLA_AVG_MS, DEFAULT_ITERATIONS, DEFAULT_USERS, summarize } = require("./load-test-runner");

function parseArgs(argv) {
  const args = {
    url: "https://www.starbucks.com/",
    iterations: DEFAULT_ITERATIONS,
    headed: false,
    noAi: false,
    slaMs: DEFAULT_SLA_AVG_MS,
    users: DEFAULT_USERS,
  };

  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--url") args.url = argv[++i] ?? args.url;
    else if (a.startsWith("--url=")) args.url = a.slice("--url=".length);
    else if (a === "--iterations") args.iterations = Number(argv[++i] ?? args.iterations);
    else if (a.startsWith("--iterations=")) args.iterations = Number(a.slice("--iterations=".length));
    else if (a === "--headed") args.headed = true;
    else if (a === "--no-ai") args.noAi = true;
    else if (a === "--sla") args.slaMs = Number(argv[++i] ?? args.slaMs);
    else if (a.startsWith("--sla=")) args.slaMs = Number(a.slice("--sla=".length));
    else if (a === "--users") args.users = Number(argv[++i] ?? args.users);
    else if (a.startsWith("--users=")) args.users = Number(a.slice("--users=".length));
  }

  if (!Number.isFinite(args.iterations) || args.iterations <= 0) args.iterations = DEFAULT_ITERATIONS;
  if (!Number.isFinite(args.slaMs) || args.slaMs <= 0) args.slaMs = DEFAULT_SLA_AVG_MS;
  if (!Number.isFinite(args.users) || args.users < 1) args.users = DEFAULT_USERS;
  return args;
}

async function main() {
  const { url, iterations, headed, noAi, slaMs, users } = parseArgs(process.argv);

  const useAi = !noAi && !!process.env.ANTHROPIC_API_KEY;
  if (!useAi && !noAi) {
    console.warn("ANTHROPIC_API_KEY not set; running without Anthropic requests (use --no-ai to silence).");
  }

  const out = await runLoadTestWithUsers({
    url,
    iterations,
    users,
    headed,
    useAi,
    slaMs,
    quiet: false,
  });

  const { results, navs, ais, avgNavMs, slaPassed } = out;

  console.log("\n=== Summary (ms) ===");
  console.table([summarize("page.goto(load)", navs), summarize("anthropic.messages.create", ais)]);
  console.log(`\n=== SLA (avg load time ≤ ${slaMs} ms) ===`);
  if (users > 1) console.log(`Concurrent users: ${users} | Iterations per user: ${iterations} | Total requests: ${out.results.length}`);
  console.log(`Average load time: ${Math.round(avgNavMs)} ms`);
  console.log(`Result: ${slaPassed ? "PASSED" : "FAILED"}`);
  console.log("\n=== Per-iteration ===");
  console.table(results);

  if (!slaPassed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
