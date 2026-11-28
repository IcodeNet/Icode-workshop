// Style audit: component stylesheets take font sizes, margins, padding and
// gaps from the design tokens (src/tokens.css), never from raw px lengths.
// The allow-list below is short and every entry says why it is needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL(".", import.meta.url));
const src = join(web, "src");
const TOKEN_FILE = "tokens.css";

/** Declarations that must use tokens. */
const AUDITED = /^(font-size|font|margin(-[a-z]+)*|padding(-[a-z]+)*|gap|row-gap|column-gap)$/;
const RAW_PX = /(^|[^\w-])-?\d*\.?\d+px\b/;

/**
 * Raw px values allowed outside the token file: [file, selector, property, value, reason].
 * The selector is matched as a substring of the rule's selector text.
 */
export const ALLOW = [
  ["styles.css", ".visually-hidden", "margin", "-1px", "The standard visually-hidden pattern: a 1 px box pulled out of the flow."],
];

function cssFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? cssFiles(join(dir, entry.name)) : entry.name.endsWith(".css") ? [join(dir, entry.name)] : [],
  );
}

/** [selector, property, value, line] for every declaration in a stylesheet. */
export function declarations(css) {
  const out = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  const stack = [];
  let buffer = "";
  let line = 1;
  let start = 1;
  for (const ch of text) {
    if (ch === "{") {
      stack.push(buffer.trim());
      buffer = "";
      start = line;
    } else if (ch === ";" || ch === "}") {
      const decl = buffer.trim();
      const colon = decl.indexOf(":");
      if (colon > 0 && stack.length) {
        out.push([stack[stack.length - 1], decl.slice(0, colon).trim(), decl.slice(colon + 1).trim(), start]);
      }
      buffer = "";
      start = line;
      if (ch === "}") stack.pop();
    } else {
      if (!buffer.trim()) start = line;
      buffer += ch;
    }
    if (ch === "\n") line++;
  }
  return out;
}

export function violations(file, css) {
  return declarations(css)
    .filter(([, prop, value]) => AUDITED.test(prop) && RAW_PX.test(value))
    .filter(([selector, prop, value]) => !ALLOW.some(([f, s, p, v]) => f === file && selector.includes(s) && p === prop && value === v))
    .map(([selector, prop, value, line]) => `${file}:${line} ${selector} { ${prop}: ${value} }`);
}

test("style audit: no raw px font-size, margin, padding or gap outside the token file", () => {
  const files = cssFiles(src).filter((f) => !f.endsWith(TOKEN_FILE));
  assert.ok(files.length >= 2, "component stylesheets found");
  const found = files.flatMap((f) => violations(relative(src, f).replaceAll("\\", "/"), readFileSync(f, "utf8")));
  assert.deepEqual(found, [], "use a token from src/tokens.css, or add a documented entry to ALLOW");
});

test("style audit: the checker finds raw values and honours the allow-list", () => {
  const css = ".a { padding: 0 var(--space-2); }\n.b { font: 600 13px/1.2 sans-serif; }\n.c { margin-top: -3px; }\n.d { --x: 10px; gap: var(--space-1); }\n.visually-hidden { margin: -1px; }";
  assert.deepEqual(violations("styles.css", css), ["styles.css:2 .b { font: 600 13px/1.2 sans-serif }", "styles.css:3 .c { margin-top: -3px }"]);
});

test("style audit: every token the stylesheets use is defined in the token file", () => {
  const tokens = readFileSync(join(src, TOKEN_FILE), "utf8");
  const defined = new Set([...tokens.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const scale = /^--(text|leading|weight|space|radius|elevation|duration|control-h|control-pad|page-header-gap|pane-pad)\b/;
  const missing = new Set();
  for (const f of cssFiles(src)) {
    for (const m of readFileSync(f, "utf8").matchAll(/var\((--[a-z0-9-]+)/g)) {
      if (scale.test(m[1]) && !defined.has(m[1])) missing.add(m[1]);
    }
  }
  assert.deepEqual([...missing], []);
});
