/**
 * 3D viewer benchmark on a real Android phone over USB (adb), so a change is compared by numbers.
 *
 *   bun run bench:3d                       run once and print the table
 *   bun run bench:3d --save [file]         also keep the result (default .checks/bench-3d.json)
 *   bun run bench:3d --compare [file]      print the change against a kept result
 *
 * Needs: the dev server (bun run dev, port 3000) and the API; the phone connected with USB debugging
 * on, unlocked, Chrome installed. The phone reaches the dev server through `adb reverse`, Chrome is
 * driven over its DevTools socket. The page runs ?bench3d (src/f76scene/bench.ts): the model in full
 * window, overview and close up, turning on its own and, in one case, under a real finger (touches
 * sent through Chrome's DevTools), with parts switched off one at a time (SSAO, shadows, MSAA, DPR).
 *
 * The 'авто' cases leave the quality to the viewer's governor (src/f76scene/adaptive.ts) and show the
 * step it settled on. --stress N draws the scene N times a frame: this phone then stands in for one
 * with a GPU about N times slower, to see that the governor still gets the frames smooth.
 *
 * Options: --adb <adb.exe> (default: $ADB, else adb on PATH), --page <path> (default: a C.A.M.P. item
 * with a model), --port <dev server port> (default 3000), --stress <N> (default 1), --cases <text> (only
 * the cases whose name contains it: a long run heats the phone and it slows down).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type AddressInfo, createConnection, createServer } from "node:net";
import { dirname, join } from "node:path";
import { chromium } from "playwright-core";
import type { BenchResult } from "../src/f76scene/bench";

const args = process.argv.slice(2);
const option = (name: string) => {
	const i = args.indexOf(name);
	return i === -1 ? undefined : args[i + 1]?.startsWith("--") ? "" : (args[i + 1] ?? "");
};
const DEFAULT_FILE = join(import.meta.dir, "..", ".checks", "bench-3d.json");
const adb = option("--adb") || process.env.ADB || "adb";
const port = Number(option("--port") || 3000);
const pagePath = option("--page") || "/f76-camp/0085b576-raider-sentry";
const saveTo = option("--save");
const compareTo = option("--compare");
const stress = Math.max(1, Math.round(Number(option("--stress")) || 1));
const only = option("--cases");
const DEVTOOLS_PORT = 9222;

async function run(...a: string[]) {
	const p = Bun.spawn([adb, ...a], { stdout: "pipe", stderr: "pipe" });
	const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
	if (code !== 0) throw new Error(`adb ${a.join(" ")}: ${err.trim() || out.trim()}`);
	return out;
}

const devices = (await run("devices")).split("\n").slice(1).filter((l) => /\tdevice$/.test(l.trim()));
if (devices.length !== 1) throw new Error(`need exactly one phone in "adb devices", found ${devices.length}`);
const model = (await run("shell", "getprop", "ro.product.model")).trim();

// adb reverse reaches the PC on 127.0.0.1, while Vite may listen on [::1] only: relay then
async function answers(host: string) {
	try {
		await fetch(`http://${host}:${port}/`, { signal: AbortSignal.timeout(3000) });
		return true;
	} catch {
		return false;
	}
}
let reversePort = port;
if (!(await answers("127.0.0.1"))) {
	if (!(await answers("[::1]"))) throw new Error(`the dev server does not answer on port ${port}`);
	const relay = createServer((client) => {
		const up = createConnection({ host: "::1", port });
		client.on("error", () => up.destroy());
		up.on("error", () => client.destroy());
		client.pipe(up).pipe(client);
	});
	await new Promise<void>((resolve) => relay.listen(0, "127.0.0.1", resolve));
	// the relay must not keep the script running once the phone is done
	relay.unref();
	reversePort = (relay.address() as AddressInfo).port;
}
await run("reverse", `tcp:${port}`, `tcp:${reversePort}`);
await run("forward", `tcp:${DEVTOOLS_PORT}`, "localabstract:chrome_devtools_remote");
const url = `http://localhost:${port}${pagePath}${pagePath.includes("?") ? "&" : "?"}bench3d=adb${stress > 1 ? `&stress=${stress}` : ""}${only ? `&cases=${encodeURIComponent(only)}` : ""}&t=${Date.now()}`;
// adb shell hands the line to the phone's sh: unquoted, the & in the URL ended the command
await run("shell", "am", "start", "-a", "android.intent.action.VIEW", "-n", "com.android.chrome/com.google.android.apps.chrome.Main", "-d", `'${url}'`);

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${DEVTOOLS_PORT}`);
let result: BenchResult | undefined;
try {
	const deadline = Date.now() + 30_000;
	let page;
	while (!(page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url() === url))) {
		if (Date.now() > deadline) throw new Error(`Chrome on the phone did not open ${url}`);
		await Bun.sleep(500);
	}
	console.log(`${model}: ${pagePath}, running (keep the screen on)…`);
	// the finger case: real touches through Chrome's input pipeline while the page asks for them
	const cdp = await page.context().newCDPSession(page);
	const deadlineRun = Date.now() + 180_000;
	for (;;) {
		const state = await page.evaluate(() => ({ done: !!window.__f76bench?.done, dragging: !!window.__f76bench?.dragging }));
		if (state.done) break;
		if (Date.now() > deadlineRun) throw new Error("the benchmark did not finish in 3 minutes");
		if (!state.dragging) {
			await Bun.sleep(200);
			continue;
		}
		const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
		const y = h / 2;
		const t0 = Date.now();
		const xAt = () => w * (0.5 + 0.3 * Math.sin(((Date.now() - t0) / 1200) * Math.PI * 2));
		await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: xAt(), y }] });
		let moves = 0;
		while (true) {
			await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: xAt(), y }] });
			await Bun.sleep(8);
			// checking every move would slow the moves down
			if (++moves % 25 === 0 && !(await page.evaluate(() => !!window.__f76bench?.dragging))) break;
		}
		await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	}
	result = await page.evaluate(() => window.__f76bench!);
} finally {
	await browser.close();
	await run("forward", "--remove", `tcp:${DEVTOOLS_PORT}`).catch(() => {});
}

if (!result) throw new Error("no result from the phone");
const kept = compareTo !== undefined ? (JSON.parse(readFileSync(compareTo || DEFAULT_FILE, "utf8")) as BenchResult) : null;
console.log(`refresh ${result.refreshMs.toFixed(1)} ms${stress > 1 ? `, stress ×${stress}` : ""}${kept ? "   (in brackets: change against the kept result)" : ""}`);
if (kept && (kept.stress ?? 1) !== stress) console.log(`note: the kept result ran with stress ×${kept.stress ?? 1}`);
const pad = (s: string | number, n: number) => String(s).padStart(n);
console.log(`${"".padEnd(20)}${pad("fps", 14)}${pad("p95 ms", 14)}${pad("GPU ms", 14)}${pad("long", 10)}  buffer      step`);
const delta = (now: number | null, was: number | null | undefined) =>
	now === null ? "—" : was === null || was === undefined || !kept ? `${now}` : `${now} (${now - was >= 0 ? "+" : ""}${Math.round((now - was) * 10) / 10})`;
for (const c of result.cases) {
	const k = kept?.cases.find((x) => x.name === c.name);
	console.log(
		`${c.name.padEnd(20)}${pad(delta(c.fps, k?.fps), 14)}${pad(delta(c.p95Ms, k?.p95Ms), 14)}${pad(delta(c.gpuMs, k?.gpuMs), 14)}` +
			`${pad(`${c.longFrames}/${c.frames}`, 10)}  ${c.buffer.padEnd(12)}${c.level === undefined ? "" : `${c.level} (${c.switches} switches)`}`,
	);
}
if (saveTo !== undefined) {
	const file = saveTo || DEFAULT_FILE;
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, JSON.stringify({ ...result, model, page: pagePath }, null, 1));
	console.log(`saved to ${file}`);
}
// connections through the relay outlive the run
process.exit(0);
