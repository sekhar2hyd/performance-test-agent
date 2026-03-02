"use strict";

const { chromium } = require("playwright");

/**
 * Investigate why load time (and thus SLA) is high: break down navigation timing
 * and list slow resources. Run: node investigate-sla.js <url>
 */
async function main() {
  const url = process.argv[2] || "https://www.starbucks.com";
  const fullUrl = url.startsWith("http") ? url : `https://${url}`;

  console.log("Investigating load time for:", fullUrl);
  console.log("(SLA fails when average load time exceeds your SLA threshold.)\n");

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.setExtraHTTPHeaders({ "cache-control": "no-cache" });
  const page = await context.newPage();

  const navStart = Date.now();
  await page.goto(fullUrl, { waitUntil: "load", timeout: 60000 });
  const navMs = Date.now() - navStart;

  const timing = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    if (!nav || !(nav instanceof PerformanceNavigationTiming)) return null;
    const t = nav;
    return {
      dns: t.domainLookupEnd > 0 ? t.domainLookupEnd - t.domainLookupStart : 0,
      tcpTls: t.connectEnd > 0 ? t.connectEnd - t.connectStart : 0,
      ttfb: t.responseStart > 0 ? t.responseStart - t.requestStart : 0,
      download: t.responseEnd > 0 ? t.responseEnd - t.responseStart : 0,
      domContentLoaded: t.domContentLoadedEventEnd > 0 ? t.domContentLoadedEventEnd - t.fetchStart : 0,
      loadEvent: t.loadEventEnd > 0 ? t.loadEventEnd - t.fetchStart : 0,
    };
  });

  const resources = await page.evaluate(() => {
    const entries = performance.getEntriesByType("resource");
    return entries
      .map((e) => ({ name: e.name, duration: Math.round(e.duration), type: e.initiatorType || "other" }))
      .filter((e) => e.duration > 0)
      .sort((a, b) => b.duration - a.duration)
      .slice(0, 15);
  });

  await browser.close();

  console.log("=== Measured load time (what we compare to SLA) ===");
  console.log("  load event (waitUntil: 'load'):", navMs, "ms");
  console.log("  This is the value used for SLA pass/fail.\n");

  if (timing) {
    console.log("=== Navigation timing breakdown (ms) ===");
    console.log("  DNS lookup:              ", timing.dns, "ms");
    console.log("  TCP + TLS (connect):     ", timing.tcpTls, "ms");
    console.log("  TTFB (time to first byte):", timing.ttfb, "ms");
    console.log("  HTML download:           ", timing.download, "ms");
    console.log("  DOM content loaded:      ", timing.domContentLoaded, "ms");
    console.log("  Load event (all assets):  ", timing.loadEvent, "ms");
    console.log("");
    const totalBeforeLoad = timing.dns + timing.tcpTls + timing.ttfb + timing.download;
    const afterHtml = timing.loadEvent - totalBeforeLoad;
    console.log("  → Time after HTML until load event: ~", Math.round(afterHtml), "ms");
    console.log("    (scripts, styles, images, etc. must finish before 'load' fires.)\n");
  }

  if (resources && resources.length > 0) {
    console.log("=== Top 15 slowest resources (block load event until done) ===");
    resources.forEach((r, i) => {
      const short = r.name.length > 70 ? r.name.slice(0, 67) + "..." : r.name;
      console.log(`  ${i + 1}. ${r.duration} ms  [${r.type}]  ${short}`);
    });
  }

  console.log("\n=== Why SLA fails ===");
  console.log("  SLA fails when average load time across all iterations is greater than your SLA (e.g. 100 ms).");
  console.log("  For this page, a single load took", navMs, "ms. Typical causes:");
  console.log("  • waitUntil: 'load' waits for ALL subresources (scripts, images, etc.), not just HTML.");
  console.log("  • Network latency (DNS, TCP, TTFB) and server response time.");
  console.log("  • Many or heavy assets (see slow resources above).");
  console.log("  To pass a strict SLA you can: use a lighter page, relax the SLA (e.g. 1000 ms), or use waitUntil: 'domcontentloaded' (faster, less strict).");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
