#!/usr/bin/env node
/**
 * Headless Chrome screenshot & sanity capture for TIDEBREAKER v3.
 * Serves dist/ via vite preview, captures key gameplay views, checks for console errors.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const PORT = 5194;
const OUT_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/bf43185b-ce50-4896-88b9-75899cb04e26/scratch";
fs.mkdirSync(OUT_DIR, { recursive: true });

const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--host", "127.0.0.1", "--strictPort"], {
  cwd: "/home/antigravity/awaatlu",
  stdio: "ignore",
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  await sleep(1800);
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: "new",
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
      "--window-size=1280,720",
    ],
  });

  const errors = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
    page.on("pageerror", (e) => errors.push(`PAGEERROR: ${e.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(`CONSOLE_ERROR: ${msg.text()}`);
    });

    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForSelector("#hud-btn-play", { visible: true, timeout: 25000 });
    await sleep(1400);

    // 1. Title screen
    await page.screenshot({ path: path.join(OUT_DIR, "v3_01_title.png") });
    console.log("Captured v3_01_title.png");

    // Start Golden Shallows
    await page.click("#hud-btn-play");
    await sleep(1600);
    await page.screenshot({ path: path.join(OUT_DIR, "v3_02_skim.png") });
    console.log("Captured v3_02_skim.png");

    // 3. Breach Slow-Mo + Fire Spear!
    await page.keyboard.down("Space");
    await sleep(550);
    await page.keyboard.up("Space");
    await page.keyboard.press("KeyF");
    await sleep(450);
    await page.screenshot({ path: path.join(OUT_DIR, "v3_03_breach_spear.png") });
    console.log("Captured v3_03_breach_spear.png");

    // Wait for landing (verify slow-mo ends quickly!)
    await sleep(2200);

    // 4. Dive Underwater (tap E!)
    await page.keyboard.press("KeyE");
    await sleep(1200);
    await page.screenshot({ path: path.join(OUT_DIR, "v3_04_underwater.png") });
    console.log("Captured v3_04_underwater.png");

    // Surface with E toggle!
    await page.keyboard.press("KeyE");
    await sleep(900);

    // 5. Photo Mode via P key (verify P hotkey works!)
    await page.keyboard.press("KeyP");
    await sleep(900);
    await page.screenshot({ path: path.join(OUT_DIR, "v3_05_photo_p.png") });
    console.log("Captured v3_05_photo_p.png");

    // Exit photo mode via P
    await page.keyboard.press("KeyP");
    await sleep(500);

    // 6. Switch to Glowtide Night via Home -> stage card -> Play
    await page.click("#hud-btn-home");
    await sleep(600);
    await page.click('.stage-card[data-stage="ancestors"]');
    await sleep(600);
    await page.click("#hud-btn-play");
    await sleep(1400);
    await page.screenshot({ path: path.join(OUT_DIR, "v3_06_night.png") });
    console.log("Captured v3_06_night.png");

    console.log("TOTAL_ERRORS:", errors.length);
    for (const e of errors) console.error(e);
  } finally {
    await browser.close();
    server.kill("SIGTERM");
  }
}

run().catch((err) => {
  console.error(err);
  server.kill("SIGTERM");
  process.exit(1);
});
