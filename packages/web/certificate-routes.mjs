// Certificate of completion routes (docs/course-operations.md#certificate-of-completion).
// Called by server.mjs after its Host/Origin/Fetch Metadata and session-token checks.
import { stateDirName } from "../core/tracks.mjs";
import { certificatePage, certificateStatus, issueCertificate, readCertificate, verifyCertificate } from "./certificate.mjs";

const recordPath = (root) => stateDirName(root) + "/certificate.json";

export async function handleCertificate({ req, res, url, root, json, readBody }) {
  const path = url.pathname;
  if (path === "/api/certificate" && req.method === "GET") {
    const status = await certificateStatus(root);
    const record = await readCertificate(root);
    const check = record ? verifyCertificate(record) : null;
    return json(res, 200, {
      complete: status.complete,
      handsOn: status.handsOn.length,
      passed: status.handsOn.length - status.missing.length,
      missing: status.missing,
      issued: record ? { learner: record.learner ?? null, issuedAt: record.issuedAt, steps: record.steps?.length ?? 0, valid: check.valid, ...(check.valid ? { code: check.code } : { reason: check.reason }), path: recordPath(root) } : null,
    }), true;
  }
  if (path === "/api/certificate" && req.method === "POST") {
    const { name } = await readBody(req);
    const { record } = await issueCertificate(root, { name });
    const check = verifyCertificate(record);
    return json(res, 200, { learner: record.learner, issuedAt: record.issuedAt, steps: record.steps.length, valid: check.valid, code: check.code, path: recordPath(root) }), true;
  }
  if (path === "/api/certificate/print" && req.method === "GET") {
    const record = await readCertificate(root);
    const check = record ? verifyCertificate(record) : null;
    // A document of its own: inline styles only, no scripts, never framed.
    res.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    res.setHeader("cache-control", "no-store");
    const status = !record ? 404 : check.valid ? 200 : 409;
    res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
    res.end(
      status === 200
        ? certificatePage(record)
        : `<!doctype html><html lang="en"><meta charset="utf-8"><title>Certificate of completion</title><p>${!record ? "No certificate has been issued for this course yet. Pass every hands-on step, then issue it from the Finish page." : "The saved certificate record does not verify: " + check.reason.replace(/[<>&]/g, "") + "."}</p></html>`,
    );
    return true;
  }
  return false;
}
