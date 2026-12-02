// Served in GitHub Codespaces only, on the sandbox's sign-in page. Framed by the workshop UI, it tells the UI that
// the private sandbox port answers this browser (it is signed in), so app frames can load. Messages go to the UI only.
(function () {
  var UI = "%ICODE_UI_ORIGIN%";
  if (window.parent === window) return;
  try {
    window.parent.postMessage({ type: "icode:sandbox-ready" }, UI);
  } catch (e) {}
})();
