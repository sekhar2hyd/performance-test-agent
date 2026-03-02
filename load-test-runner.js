"use strict";

const { chromium } = require("playwright");
const Anthropic = require("@anthropic-ai/sdk");
const { performance } = require("node:perf_hooks");

const DEFAULT_SLA_AVG_MS = 1000;
const DEFAULT_ITERATIONS = 10;
const DEFAULT_USERS = 1;

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

function summarize(label, values) {
  const v = values.filter((x) => Number.isFinite(x)).slice().sort((a, b) => a - b);
  const sum = v.reduce((acc, x) => acc + x, 0);
  const avg = v.length ? sum / v.length : null;
  return {
    label,
    count: v.length,
    minMs: v.length ? v[0] : null,
    avgMs: v.length ? Math.round(avg) : null,
    p50Ms: v.length ? percentile(v, 0.5) : null,
    p95Ms: v.length ? percentile(v, 0.95) : null,
    maxMs: v.length ? v[v.length - 1] : null,
  };
}

/**
 * Run the standard load test: N iterations, measure page load + optional Anthropic call, apply SLA.
 * @param {Object} options
 * @param {string} options.url - URL to load
 * @param {string} [options.name] - Scenario name (for logging)
 * @param {number} [options.iterations=10]
 * @param {number} [options.slaMs=1000] - SLA: fail if avg load time > this
 * @param {boolean} [options.useAi=false] - Whether to call Anthropic after each load
 * @param {boolean} [options.headed=false]
 * @param {boolean} [options.quiet=false] - If true, don't log per-iteration JSON
 * @returns {Promise<{ results: Array, navs: number[], ais: number[], avgNavMs: number, slaPassed: boolean, slaMs: number }>}
 */
async function runLoadTest(options) {
  const {
    url,
    name = url,
    iterations = DEFAULT_ITERATIONS,
    slaMs = DEFAULT_SLA_AVG_MS,
    useAi = false,
    headed = false,
    quiet = false,
  } = options;

  const client = useAi ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }) : null;
  const browser = await chromium.launch({ headless: !headed });
  const results = [];

  try {
    for (let i = 1; i <= iterations; i++) {
      const context = await browser.newContext();
      await context.setExtraHTTPHeaders({ "cache-control": "no-cache" });
      const page = await context.newPage();

      let status = null;
      let finalUrl = null;

      const navStart = performance.now();
      const resp = await page.goto(url, { waitUntil: "load", timeout: 60000 });
      const navMs = Math.round(performance.now() - navStart);
      status = resp ? resp.status() : null;
      finalUrl = resp ? resp.url() : null;

      let aiMs = null;
      if (useAi && client) {
        const title = await page.title();
        const bodyText = (await page.textContent("body")) || "";
        const aiStart = performance.now();
        await client.messages.create({
          model: "claude-3-5-sonnet-latest",
          max_tokens: 30,
          messages: [
            {
              role: "user",
              content: `Reply with exactly "OK". Page title: ${JSON.stringify(title)}. Body sample: ${JSON.stringify(
                bodyText.slice(0, 400)
              )}`,
            },
          ],
        });
        aiMs = Math.round(performance.now() - aiStart);
      }

      await context.close();

      const row = {
        iter: i,
        navMs,
        status,
        finalUrl,
        aiMs,
        sla: navMs <= slaMs ? "pass" : "fail",
      };
      results.push(row);
      if (!quiet) console.log(JSON.stringify(row));
    }
  } finally {
    await browser.close();
  }

  const navs = results.map((r) => r.navMs);
  const ais = results.map((r) => r.aiMs).filter((x) => x != null);
  const avgNavMs = navs.length ? navs.reduce((a, b) => a + b, 0) / navs.length : 0;
  const slaPassed = avgNavMs <= slaMs;

  return {
    name,
    url,
    results,
    navs,
    ais,
    avgNavMs,
    slaMs,
    slaPassed,
    summarize,
  };
}

/**
 * Run load test with N concurrent users. Each user runs M iterations in parallel.
 * SLA is applied to the average load time across all N*M requests.
 * @param {Object} options
 * @param {string} options.url - URL to load
 * @param {string} [options.name] - Scenario name
 * @param {number} [options.iterations=10] - Iterations per user
 * @param {number} [options.users=1] - Number of concurrent users
 * @param {number} [options.slaMs=1000] - SLA: fail if avg load time > this
 * @param {boolean} [options.useAi=false]
 * @param {boolean} [options.headed=false]
 * @param {boolean} [options.quiet=false]
 */
async function runLoadTestConcurrent(options) {
  const {
    url,
    name = url,
    iterations = DEFAULT_ITERATIONS,
    users = DEFAULT_USERS,
    slaMs = DEFAULT_SLA_AVG_MS,
    useAi = false,
    headed = false,
    quiet = false,
  } = options;

  const client = useAi ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }) : null;
  const browser = await chromium.launch({ headless: !headed });

  async function runOneUser(userIndex) {
    const results = [];
    const navs = [];
    const ais = [];
    const context = await browser.newContext();
    await context.setExtraHTTPHeaders({ "cache-control": "no-cache" });

    try {
      for (let i = 1; i <= iterations; i++) {
        const page = await context.newPage();
        let status = null;
        let finalUrl = null;

        const navStart = performance.now();
        const resp = await page.goto(url, { waitUntil: "load", timeout: 60000 });
        const navMs = Math.round(performance.now() - navStart);
        status = resp ? resp.status() : null;
        finalUrl = resp ? resp.url() : null;

        let aiMs = null;
        if (useAi && client) {
          const title = await page.title();
          const bodyText = (await page.textContent("body")) || "";
          const aiStart = performance.now();
          await client.messages.create({
            model: "claude-3-5-sonnet-latest",
            max_tokens: 30,
            messages: [
              {
                role: "user",
                content: `Reply with exactly "OK". Page title: ${JSON.stringify(title)}. Body sample: ${JSON.stringify(
                  bodyText.slice(0, 400)
                )}`,
              },
            ],
          });
          aiMs = Math.round(performance.now() - aiStart);
          ais.push(aiMs);
        }

        await page.close();

        const row = {
          user: userIndex + 1,
          iter: i,
          navMs,
          status,
          finalUrl,
          aiMs,
          sla: navMs <= slaMs ? "pass" : "fail",
        };
        results.push(row);
        navs.push(navMs);
        if (!quiet) console.log(JSON.stringify(row));
      }
    } finally {
      await context.close();
    }
    return { results, navs, ais };
  }

  try {
    const userPromises = [];
    for (let u = 0; u < users; u++) {
      userPromises.push(runOneUser(u));
    }
    const perUser = await Promise.all(userPromises);
    const results = perUser.flatMap((u) => u.results);
    const navs = perUser.flatMap((u) => u.navs);
    const ais = perUser.flatMap((u) => u.ais);
    const avgNavMs = navs.length ? navs.reduce((a, b) => a + b, 0) / navs.length : 0;
    const slaPassed = avgNavMs <= slaMs;

    return {
      name,
      url,
      results,
      navs,
      ais,
      avgNavMs,
      slaMs,
      slaPassed,
      summarize,
      numUsers: users,
      iterationsPerUser: iterations,
    };
  } finally {
    await browser.close();
  }
}

/**
 * Run load test (single or concurrent users). If users > 1, runs concurrent; otherwise single stream.
 */
async function runLoadTestWithUsers(options) {
  const users = options.users ?? DEFAULT_USERS;
  if (users <= 1) {
    return runLoadTest({ ...options, users: undefined });
  }
  return runLoadTestConcurrent(options);
}

module.exports = {
  DEFAULT_SLA_AVG_MS,
  DEFAULT_ITERATIONS,
  DEFAULT_USERS,
  percentile,
  summarize,
  runLoadTest,
  runLoadTestConcurrent,
  runLoadTestWithUsers,
};
