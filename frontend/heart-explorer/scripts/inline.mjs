// Turns Vite's build into one self-contained page: the script and styles inlined, and no
// <html>, <head> or <body> wrapper, which the host adds. The claude.ai artifact host and the
// MedVerse XR backend (/present/) both serve pages this way.
import { readFileSync, rmSync, writeFileSync } from "node:fs";

const dist = new URL("../dist/", import.meta.url);
const html = readFileSync(new URL("index.html", dist), "utf8");
const head = html.match(/<head>([\s\S]*?)<\/head>/)[1];
const body = html.match(/<body>([\s\S]*?)<\/body>/)[1];
const asset = (path) => readFileSync(new URL(path, dist), "utf8");

const scripts = [...head.matchAll(/<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g)].map(([, path]) => path);
const styles = [...head.matchAll(/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/g)].map(([, path]) => path);
const kept = head
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => /^<(title|meta name="claude:|link rel="(preconnect|stylesheet)" href="https)/.test(line));

const page = [
  ...kept,
  ...styles.map((path) => `<style>${asset(path).replaceAll("</style", "<\\/style")}</style>`),
  body.replace(/<script[\s\S]*?<\/script>/g, "").trim(),
  ...scripts.map((path) => `<script type="module">${asset(path).replaceAll("</script", "<\\/script")}</script>`),
].join("\n");

writeFileSync(new URL("index.html", dist), page + "\n");
rmSync(new URL("assets", dist), { recursive: true, force: true });
console.log(`dist/index.html: ${(page.length / 1e6).toFixed(2)} MB, self-contained`);
