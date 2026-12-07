// Certificate of completion (docs/course-operations.md#certificate-of-completion).
// A record of the hands-on steps a learner has passed, signed with Ed25519 by a
// key pair generated once per course folder. The signature shows the record
// is unchanged since it was issued with that key; it does not prove learning.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { readFile, writeFile, mkdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateId } from "../core/index.mjs";
import { activeTrackId, stateDir } from "../core/tracks.mjs";
import { courseConfig } from "./course.mjs";
import { contentConfig } from "./content-config.mjs";
import { labConfig } from "./runtime.mjs";
import { assertSafePath } from "./files.mjs";

export const CERTIFICATE_FORMAT = "icode-workshop-certificate";
const NAME_MAX = 100;

/**
 * Canonical JSON: object keys sorted by UTF-16 code unit (JavaScript's
 * default string order) at every level, no whitespace. Only plain JSON values (strings, finite numbers, booleans,
 * null, arrays, plain objects) are accepted.
 */
export function canonicalJson(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Canonical JSON has no value for " + value);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const keys = Object.keys(value).sort();
    return "{" + keys.map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  throw new Error("Canonical JSON accepts plain JSON values only");
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const keyDir = (root) => join(resolve(root), ".workshop", "certificate");
const passesPath = (root) => join(stateDir(root), "passes.json");
export const certificatePath = (root) => join(stateDir(root), "certificate.json");

async function readJson(path) {
  try {
    return JSON.parse(await readFile(await assertSafePath(path), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}
async function writeAtomically(path, text, mode) {
  await assertSafePath(path);
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, text, { flag: "wx", ...(mode ? { mode } : {}) });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
let queue = Promise.resolve();
function serialised(task) {
  const operation = queue.catch(() => {}).then(task);
  queue = operation;
  return operation;
}

/** Passing Your code runs: {<step>: ISO time of the most recent pass}. */
export async function readPasses(root) {
  const data = await readJson(passesPath(root));
  const out = {};
  if (!data || typeof data.passes !== "object" || Array.isArray(data.passes)) return out;
  for (const [id, at] of Object.entries(data.passes)) if (typeof at === "string" && !Number.isNaN(Date.parse(at))) out[id] = at;
  return out;
}
/** Record a passing Your code run of a step. */
export function recordPass(root, id, at = new Date().toISOString()) {
  return serialised(async () => {
    validateId(id);
    const passes = { ...(await readPasses(root)), [id]: at };
    await mkdir(stateDir(root), { recursive: true });
    await writeAtomically(passesPath(root), JSON.stringify({ passes }, null, 2));
  });
}

/**
 * Where the learner stands: the hands-on steps (steps with tests; recaps and
 * steps without tests are not counted), those passed and those still missing.
 */
export async function certificateStatus(root) {
  const course = await courseConfig(root);
  const passes = await readPasses(root);
  const handsOn = [];
  for (const id of course.ids) if ((await labConfig(root, id)).hasTests) handsOn.push(id);
  const missing = handsOn.filter((id) => !passes[id]);
  return { title: course.title, total: course.ids.length, handsOn, passes, missing, complete: handsOn.length > 0 && missing.length === 0 };
}

/** The install's key pair, generated on first use. The private key file is mode 0600. */
async function keyPair(root) {
  const dir = await assertSafePath(keyDir(root));
  const privatePath = join(dir, "private-key.pem");
  let privatePem;
  try {
    privatePem = await readFile(await assertSafePath(privatePath), "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    // Belt and braces beside the course's own ignore rules: nothing here is ever committed.
    await writeFile(join(dir, ".gitignore"), "*\n");
    const pair = generateKeyPairSync("ed25519");
    privatePem = pair.privateKey.export({ type: "pkcs8", format: "pem" });
    await writeAtomically(privatePath, privatePem, 0o600);
  }
  const privateKey = createPrivateKey(privatePem);
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("The certificate key is not an Ed25519 key");
  return { privateKey, publicKey: createPublicKey(privateKey) };
}
const publicKeyText = (key) => key.export({ type: "spki", format: "der" }).toString("base64");
const keyFingerprint = (base64) => sha256(Buffer.from(base64, "base64"));

function engineInfo() {
  const engine = {};
  try {
    const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
    if (typeof pkg.version === "string") engine.version = pkg.version;
  } catch {}
  try {
    // Only the engine's own checkout counts, not a repository it is installed inside.
    const engineRoot = realpathSync(fileURLToPath(new URL("../..", import.meta.url)));
    const [top, commit] = execFileSync("git", ["rev-parse", "--show-toplevel", "HEAD"], { cwd: engineRoot, encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n");
    if (realpathSync(top) === engineRoot && /^[0-9a-f]{40,64}$/.test(commit)) engine.commit = commit;
  } catch {}
  return engine;
}

/** SHA-256 of the course manifest (course.json, otherwise workshop.json). */
async function manifestHash(root) {
  for (const file of ["course.json", "workshop.json"])
    try {
      return { file, sha256: sha256(await readFile(await assertSafePath(join(resolve(root), file)))) };
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  return null;
}

/** A learner's display name: optional, one line, at most 100 characters. */
export function cleanName(name) {
  if (name === undefined || name === null) return null;
  if (typeof name !== "string") throw new Error("The name must be text");
  const trimmed = name.trim();
  if (!trimmed) return null;
  if (trimmed.length > NAME_MAX || /[\p{Cc}\p{Cf}]/u.test(trimmed)) throw new Error("The name must be one line of at most " + NAME_MAX + " characters");
  return trimmed;
}

/** Issue the certificate: refused until every hands-on step has a passing run. */
export function issueCertificate(root, { name, now = new Date() } = {}) {
  return serialised(async () => {
    const learner = cleanName(name);
    const status = await certificateStatus(root);
    if (!status.handsOn.length) throw new Error("This course has no hands-on steps to certify");
    if (!status.complete) throw new Error("Pass every hands-on step first. Still to pass: " + status.missing.join(", "));
    const { repository } = await contentConfig(root);
    const { privateKey, publicKey } = await keyPair(root);
    const key = publicKeyText(publicKey);
    const track = activeTrackId(root);
    const unsigned = {
      format: CERTIFICATE_FORMAT,
      version: 1,
      course: { title: status.title, repository: repository ? "https://github.com/" + repository.owner + "/" + repository.repo : null, manifest: await manifestHash(root), ...(track ? { track } : {}) },
      learner,
      issuedAt: now.toISOString(),
      engine: engineInfo(),
      steps: status.handsOn.map((id) => ({ id, passedAt: status.passes[id] })),
      totalSteps: status.total,
      publicKey: { algorithm: "Ed25519", spki: key, sha256: keyFingerprint(key) },
    };
    const record = { ...unsigned, signature: sign(null, Buffer.from(canonicalJson(unsigned)), privateKey).toString("base64") };
    const path = certificatePath(root);
    await mkdir(stateDir(root), { recursive: true });
    await writeAtomically(path, JSON.stringify(record, null, 2) + "\n");
    return { record, path };
  });
}

/** The issued record of this course (and track), if any. */
export const readCertificate = (root) => readJson(certificatePath(root));

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isTime = (value) => typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value));
const isText = (value, max) => typeof value === "string" && value.length <= max;
const STEP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const HEX = /^[0-9a-f]{64}$/;
/** Why a record does not have the certificate's shape, or null when it does. */
export function recordProblem(record) {
  if (!isObject(record)) return "Not a certificate record";
  if (record.format !== CERTIFICATE_FORMAT || record.version !== 1) return "Unknown certificate format";
  const { course, engine, steps, publicKey } = record;
  if (!isObject(course) || !isText(course.title, 500) || !course.title.trim()) return "The course title is missing or invalid";
  if (course.repository !== null && !isText(course.repository, 500)) return "The course repository is invalid";
  if (course.manifest !== null && (!isObject(course.manifest) || !isText(course.manifest.file, 100) || !HEX.test(String(course.manifest.sha256)))) return "The manifest hash is invalid";
  if (course.track !== undefined && !isText(course.track, 100)) return "The track is invalid";
  if (record.learner !== null && (!isText(record.learner, NAME_MAX) || /[\p{Cc}\p{Cf}]/u.test(record.learner))) return "The learner name is invalid";
  if (!isTime(record.issuedAt)) return "The issue time is invalid";
  if (!isObject(engine) || (engine.version !== undefined && !isText(engine.version, 100)) || (engine.commit !== undefined && !isText(engine.commit, 100))) return "The engine information is invalid";
  if (!Array.isArray(steps) || !steps.length || steps.length > 10000) return "The step list is invalid";
  for (const step of steps) if (!isObject(step) || typeof step.id !== "string" || !STEP_ID.test(step.id) || !isTime(step.passedAt)) return "The step list is invalid";
  if (!Number.isInteger(record.totalSteps) || record.totalSteps < steps.length) return "The step total is invalid";
  if (!isObject(publicKey) || publicKey.algorithm !== "Ed25519" || typeof publicKey.spki !== "string" || !HEX.test(String(publicKey.sha256))) return "The record has no valid public key";
  if (typeof record.signature !== "string") return "The record has no signature";
  return null;
}

// Plain-English reasons for the system codes a file read can fail with.
const READ_FAILURES = {
  EMFILE: "too many files open",
  ENFILE: "too many files open on this computer",
  EIO: "the disk reported an error",
  EBUSY: "the file is in use by another program",
  ELOOP: "the path loops back on itself through shortcuts",
  ENAMETOOLONG: "the path is too long",
};

/**
 * Read a certificate record from a file for `workshop certificate --verify <file>`.
 * Every way this can fail throws an Error whose message is a plain sentence saying
 * what went wrong and what to do, so the CLI can print it without a stack trace.
 */
export async function readCertificateFile(file) {
  const path = resolve(file);
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      throw new Error("No certificate file at " + path + ". Check the path, or create one with `workshop certificate`, which saves certificate.json.");
    }
    if (error?.code === "EISDIR") throw new Error(path + " is a folder, not a certificate file. Give the path of the certificate.json file.");
    if (error?.code === "EACCES" || error?.code === "EPERM") throw new Error("Cannot read " + path + ": permission denied. Check the file's permissions.");
    const code = error?.code;
    const reason = READ_FAILURES[code] ?? "an unexpected problem";
    throw new Error("Couldn't read the certificate file at " + path + " (" + reason + (code ? ", " + code : "") + "). Try again.");
  }
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw new Error(path + " is not valid JSON, so it is not a certificate record. Use the certificate.json file that `workshop certificate` created, and do not edit it.");
  }
  if (!isObject(record) || record.format !== CERTIFICATE_FORMAT) {
    throw new Error(path + " is not an Icode Workshop certificate record. Use the certificate.json file that `workshop certificate` created.");
  }
  return record;
}

/**
 * Check a record: its shape, the key fingerprint and the Ed25519 signature
 * over the canonical JSON of every field except `signature`.
 */
export function verifyCertificate(record) {
  const fail = (reason) => ({ valid: false, reason });
  const problem = recordProblem(record);
  if (problem) return fail(problem);
  const { signature, ...unsigned } = record;
  const key = record.publicKey;
  let publicKey;
  try {
    publicKey = createPublicKey({ key: Buffer.from(key.spki, "base64"), format: "der", type: "spki" });
  } catch {
    return fail("The public key cannot be read");
  }
  if (publicKey.asymmetricKeyType !== "ed25519") return fail("The public key is not an Ed25519 key");
  if (key.sha256 !== keyFingerprint(key.spki)) return fail("The key fingerprint does not match the public key");
  let ok = false;
  try {
    ok = verify(null, Buffer.from(canonicalJson(unsigned)), publicKey, Buffer.from(signature, "base64"));
  } catch {}
  return ok ? { valid: true, code: verificationCode(record) } : fail("The signature does not match the record");
}

/** Short code for the printed page: 16 hex digits of SHA-256(key fingerprint + signature). */
export function verificationCode(record) {
  return sha256(record.publicKey.sha256 + ":" + record.signature).slice(0, 16).match(/.{4}/g).join(" ");
}

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The printable page: plain HTML and inline print CSS, no scripts, no app chrome. */
export function certificatePage(record) {
  const problem = recordProblem(record);
  if (problem) throw new Error(problem);
  const date = new Date(record.issuedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const steps = record.steps.length;
  const title = record.course.title;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Certificate of completion: ${escapeHtml(title)}</title>
<style>
@page { size: landscape; margin: 12mm; }
* { box-sizing: border-box; }
html, body { margin: 0; background: #fff; color: #1a1a1a; font-family: Georgia, "Times New Roman", serif; }
main { max-width: 260mm; min-height: 180mm; margin: 10mm auto; padding: 16mm 20mm; border: 3px double #444; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 6mm; }
h1 { font-size: 30pt; font-weight: normal; margin: 0; }
.learner { font-size: 24pt; margin: 0; border-bottom: 1px solid #888; padding: 0 10mm 2mm; }
.course { font-size: 18pt; margin: 0; }
.facts { font: 11pt/1.5 system-ui, sans-serif; color: #333; margin: 0; }
.code { font: 10pt/1.4 ui-monospace, Menlo, Consolas, monospace; color: #444; margin: 4mm 0 0; }
.note { font: 9pt/1.4 system-ui, sans-serif; color: #666; margin: 0; max-width: 180mm; }
@media print { main { margin: 0 auto; min-height: 0; height: 100%; } }
</style>
</head>
<body>
<main>
<h1>Certificate of completion</h1>
${record.learner ? `<p class="learner">${escapeHtml(record.learner)}</p>\n<p class="facts">has completed</p>` : `<p class="facts">This certifies completion of</p>`}
<p class="course">${escapeHtml(title)}</p>
<p class="facts">${escapeHtml(steps)} hands-on ${steps === 1 ? "step" : "steps"} passed · ${escapeHtml(date)}</p>
<p class="code">Verification: ${escapeHtml(verificationCode(record))}</p>
<p class="note">A self-signed record kept on the learner's machine. Check the signed JSON record with <code>workshop certificate --verify &lt;file&gt;</code>.</p>
</main>
</body>
</html>
`;
}
