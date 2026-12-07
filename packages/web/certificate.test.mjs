// Certificate of completion: canonical JSON, signing and verification, and
// issuing only once every hands-on step has a passing Your code run.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { nativeCourse } from "./test-support/workspace-course.mjs";
import { canonicalJson, certificatePage, certificateStatus, cleanName, issueCertificate, readCertificateFile, recordPass, verificationCode, verifyCertificate } from "./certificate.mjs";

const PASSING = 'import test from "node:test";\ntest("ok", () => {});\n';
// Step 01 and 02 have tests; 03 has none; 04 is a recap.
const course = () =>
  nativeCourse({
    course: { repository: "https://github.com/example-org/example-course" },
    files: {
      "exercises/01/problem/index.test.mjs": PASSING,
      "exercises/02/problem/index.test.mjs": PASSING,
      "exercises/03/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Reading" },
      "exercises/03/problem/index.mjs": "export {};\n",
      "exercises/03/solution/index.mjs": "export {};\n",
      "exercises/04/lab.json": { schemaVersion: 1, runtime: "node", entry: "index.mjs", title: "Recap", isRecap: true },
      "exercises/04/problem/index.mjs": "export {};\n",
      "exercises/04/problem/index.test.mjs": PASSING,
      "exercises/04/solution/index.mjs": "export {};\n",
    },
  });

test("canonical JSON sorts keys at every level and has no whitespace", () => {
  assert.equal(canonicalJson({ b: 1, a: [{ d: true, c: null }, "x"] }), '{"a":[{"c":null,"d":true},"x"],"b":1}');
  assert.equal(canonicalJson({ a: 1, b: 2 }), canonicalJson({ b: 2, a: 1 }));
  assert.equal(canonicalJson("é\n"), JSON.stringify("é\n"));
  assert.throws(() => canonicalJson({ a: NaN }), /no value/);
  assert.throws(() => canonicalJson({ a: undefined }), /plain JSON/);
  assert.throws(() => canonicalJson(new Date()), /plain JSON/);
});

test("canonical JSON orders keys by UTF-16 code unit", () => {
  // U+1F600 is the surrogate pair D83D DE00, which sorts before U+FF61 by code unit (and after it by code point).
  assert.equal(canonicalJson({ "\uFF61": 1, "\u{1F600}": 2, a: 3 }), '{"a":3,"\u{1F600}":2,"\uFF61":1}');
});

test("the learner's name is optional, one line and bounded", () => {
  assert.equal(cleanName(undefined), null);
  assert.equal(cleanName("   "), null);
  assert.equal(cleanName("  Ada Lovelace "), "Ada Lovelace");
  assert.throws(() => cleanName("a\nb"), /one line/);
  assert.throws(() => cleanName("x".repeat(101)), /one line/);
  assert.throws(() => cleanName(42), /text/);
});

test("an incomplete course refuses to issue; recap and no-test steps do not count", async () => {
  const root = await course();
  const before = await certificateStatus(root);
  assert.deepEqual(before.handsOn, ["01", "02"]);
  assert.equal(before.complete, false);
  await assert.rejects(issueCertificate(root), /Still to pass: 01, 02/);
  await recordPass(root, "01");
  await assert.rejects(issueCertificate(root), /Still to pass: 02$/);
  await assert.rejects(stat(join(root, ".workshop", "certificate.json")), { code: "ENOENT" });
});

test("a course with no hands-on steps has nothing to certify", async () => {
  const root = await nativeCourse();
  await assert.rejects(issueCertificate(root), /no hands-on steps/);
});

test("issuing signs a record that verifies, with a private key kept at mode 0600", async () => {
  const root = await course();
  await recordPass(root, "01", "2026-12-01T10:00:00.000Z");
  await recordPass(root, "02", "2026-12-02T11:00:00.000Z");
  const { record, path } = await issueCertificate(root, { name: "Ada", now: new Date("2026-12-03T12:00:00Z") });
  assert.equal(path, join(root, ".workshop", "certificate.json"));
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), record);
  assert.equal(record.course.title, "Workspace course");
  assert.equal(record.course.repository, "https://github.com/example-org/example-course");
  assert.equal(record.course.manifest.file, "course.json");
  assert.match(record.course.manifest.sha256, /^[0-9a-f]{64}$/);
  assert.equal(record.learner, "Ada");
  assert.equal(record.issuedAt, "2026-12-03T12:00:00.000Z");
  assert.deepEqual(record.steps, [
    { id: "01", passedAt: "2026-12-01T10:00:00.000Z" },
    { id: "02", passedAt: "2026-12-02T11:00:00.000Z" },
  ]);
  assert.equal(record.totalSteps, 4);
  assert.equal(record.publicKey.algorithm, "Ed25519");
  const check = verifyCertificate(record);
  assert.equal(check.valid, true);
  assert.match(check.code, /^[0-9a-f]{4}( [0-9a-f]{4}){3}$/);
  assert.equal(check.code, verificationCode(record));
  const keyDir = join(root, ".workshop", "certificate");
  if (process.platform !== "win32") assert.equal((await stat(join(keyDir, "private-key.pem"))).mode & 0o777, 0o600);
  assert.equal(await readFile(join(keyDir, ".gitignore"), "utf8"), "*\n");
  assert.ok(!JSON.stringify(record).includes("PRIVATE KEY"));
  // The same install key signs the next record.
  const again = await issueCertificate(root);
  assert.equal(again.record.publicKey.spki, record.publicKey.spki);
  assert.equal(again.record.learner, null);
});

test("a tampered record fails verification", async () => {
  const root = await course();
  await recordPass(root, "01");
  await recordPass(root, "02");
  const { record } = await issueCertificate(root, { name: "Ada" });
  const edited = (change) => {
    const copy = structuredClone(record);
    change(copy);
    return verifyCertificate(copy);
  };
  assert.deepEqual(edited((r) => (r.learner = "Someone else")), { valid: false, reason: "The signature does not match the record" });
  assert.equal(edited((r) => r.steps.pop()).valid, false);
  assert.equal(edited((r) => (r.extra = true)).valid, false);
  assert.equal(edited((r) => (r.publicKey.sha256 = "0".repeat(64))).reason, "The key fingerprint does not match the public key");
  assert.equal(edited((r) => delete r.signature).valid, false);
  assert.equal(edited((r) => (r.format = "other")).reason, "Unknown certificate format");
  // A signature made with another install's key does not verify against this record.
  const other = await course();
  await recordPass(other, "01");
  await recordPass(other, "02");
  const foreign = (await issueCertificate(other, { name: "Ada" })).record;
  assert.notEqual(foreign.publicKey.sha256, record.publicKey.sha256);
  assert.equal(edited((r) => (r.signature = foreign.signature)).valid, false);
  assert.equal(verifyCertificate(null).valid, false);
});

test("the printable page escapes text and shows the title, name, date, step count and code", async () => {
  const root = await course();
  await recordPass(root, "01");
  await recordPass(root, "02");
  const { record } = await issueCertificate(root, { name: "<b>Ada</b>", now: new Date("2026-12-03T12:00:00Z") });
  const html = certificatePage(record);
  assert.match(html, /Certificate of completion/);
  assert.match(html, /&lt;b&gt;Ada&lt;\/b&gt;/);
  assert.ok(!html.includes("<b>Ada"));
  assert.match(html, /Workspace course/);
  assert.match(html, /3 December 2026/);
  assert.match(html, /2 hands-on steps passed/);
  assert.ok(html.includes(verificationCode(record)));
  assert.match(html, /@page \{ size: landscape/);
  assert.ok(!/<script/i.test(html));
});

test("a validly signed record of the wrong shape is refused and never reaches the page", async () => {
  const root = await course();
  await recordPass(root, "01");
  await recordPass(root, "02");
  const { record } = await issueCertificate(root, { name: "Ada" });
  // Re-signed with another key, so only the shape check can refuse it.
  const resign = (change) => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const { signature, ...unsigned } = structuredClone(record);
    change(unsigned);
    const spki = publicKey.export({ type: "spki", format: "der" });
    unsigned.publicKey = { algorithm: "Ed25519", spki: spki.toString("base64"), sha256: createHash("sha256").update(spki).digest("hex") };
    return { ...unsigned, signature: sign(null, Buffer.from(canonicalJson(unsigned)), privateKey).toString("base64") };
  };
  assert.equal(verifyCertificate(resign(() => {})).valid, true, "a well-formed record signed with another key verifies against its own key");
  const injected = resign((r) => (r.steps = { length: "<b>INJECT</b>" }));
  assert.deepEqual(verifyCertificate(injected), { valid: false, reason: "The step list is invalid" });
  assert.throws(() => certificatePage(injected), /step list/);
  for (const [change, reason] of [
    [(r) => (r.steps = [{ id: "01", passedAt: "<b>x</b>" }]), /step list/],
    [(r) => (r.steps = [{ id: "<b>", passedAt: "2026-12-01T10:00:00.000Z" }]), /step list/],
    [(r) => (r.steps = []), /step list/],
    [(r) => (r.course.title = { toString: "<b>" }), /course title/],
    [(r) => (r.learner = ["<b>"]), /learner/],
    [(r) => (r.issuedAt = "<b>INJECT</b>"), /issue time/],
    [(r) => (r.totalSteps = "<b>"), /step total/],
    [(r) => (r.engine = "<b>"), /engine/],
    [(r) => (r.course.manifest = { file: "course.json", sha256: "<b>" }), /manifest/],
  ]) {
    const crafted = resign(change);
    assert.match(verifyCertificate(crafted).reason, reason);
    assert.throws(() => certificatePage(crafted), reason);
  }
});

// `workshop certificate --verify <file>` prints one friendly line, never a stack trace.
const bin = fileURLToPath(new URL("../cli/bin.mjs", import.meta.url));
const verifyFile = (file) => spawnSync(process.execPath, [bin, "certificate", "--verify", file], { encoding: "utf8" });
const friendly = (result, pattern) => {
  assert.notEqual(result.status, 0, "exits non-zero");
  assert.equal(result.stdout, "");
  assert.match(result.stderr.trim(), pattern);
  assert.equal(result.stderr.trim().split("\n").length, 1, "one line only");
  assert.doesNotMatch(result.stderr, /\bat .*\(|node:internal|ENOENT|SyntaxError|EISDIR/);
};

test("verify: a missing file gets a friendly message", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cert-verify-"));
  friendly(verifyFile(join(dir, "nope.json")), /^No certificate file at .*nope\.json\. Check the path, or create one with `workshop certificate`, which saves certificate\.json\.$/);
  await assert.rejects(readCertificateFile(join(dir, "nope.json")), /No certificate file at/);
});

test("verify: a folder gets a friendly message", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cert-verify-"));
  await mkdir(join(dir, "folder"));
  friendly(verifyFile(join(dir, "folder")), /is a folder, not a certificate file/);
});

test("verify: a file the learner may not open gets a permission message", { skip: process.platform === "win32" ? "Windows does not enforce chmod 000" : process.getuid?.() === 0 ? "root can read any file, so chmod 000 cannot make it unreadable" : false }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "cert-verify-"));
  const file = join(dir, "locked.json");
  await writeFile(file, "{}");
  await chmod(file, 0o000);
  try {
    friendly(verifyFile(file), /^Cannot read .*locked\.json: permission denied\. Check the file's permissions\.$/);
  } finally {
    await chmod(file, 0o600);
  }
});

test("verify: an unexpected read failure is explained in plain English with the code at the end", { skip: process.platform === "win32" ? "Windows needs extra rights to create symlinks" : false }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "cert-verify-"));
  await symlink(join(dir, "loop.json"), join(dir, "loop.json"));
  const result = verifyFile(join(dir, "loop.json"));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr.trim(), /^Couldn't read the certificate file at .*loop\.json \(the path loops back on itself through shortcuts, ELOOP\)\. Try again\.$/);
});

test("verify: a file that is not JSON gets a friendly message", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cert-verify-"));
  await writeFile(join(dir, "bad.json"), "{ not json");
  friendly(verifyFile(join(dir, "bad.json")), /is not valid JSON, so it is not a certificate record/);
});

test("verify: JSON that is not a certificate gets a friendly message", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cert-verify-"));
  for (const [name, body] of [["array.json", "[]"], ["other.json", '{"hello":"world"}'], ["null.json", "null"]]) {
    await writeFile(join(dir, name), body);
    friendly(verifyFile(join(dir, name)), /is not an Icode Workshop certificate record/);
  }
});

test("verify: a missing file argument gets a friendly message", () => {
  const result = spawnSync(process.execPath, [bin, "certificate", "--verify"], { encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.equal(result.stderr.trim(), "--verify needs a value");
});

test("verify: a changed record is reported as not valid, and an unchanged one passes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cert-verify-"));
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const spki = publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const unsigned = {
    format: "icode-workshop-certificate", version: 1,
    course: { title: "Demo", repository: null, manifest: null },
    learner: "Ada", issuedAt: "2026-01-01T00:00:00.000Z", engine: {},
    steps: [{ id: "01", passedAt: "2026-01-01T00:00:00.000Z" }], totalSteps: 1,
    publicKey: { algorithm: "Ed25519", spki, sha256: createHash("sha256").update(Buffer.from(spki, "base64")).digest("hex") },
  };
  const record = { ...unsigned, signature: sign(null, Buffer.from(canonicalJson(unsigned)), privateKey).toString("base64") };
  await writeFile(join(dir, "good.json"), JSON.stringify(record));
  const good = verifyFile(join(dir, "good.json"));
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /^Valid certificate record/);
  await writeFile(join(dir, "tampered.json"), JSON.stringify({ ...record, learner: "Mallory" }));
  const bad = verifyFile(join(dir, "tampered.json"));
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr.trim(), /^Not valid: /);
  assert.equal(bad.stderr.trim().split("\n").length, 1);
});
