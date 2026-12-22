if (["http://localhost:3000", "http://127.0.0.1:3000"].includes(location.origin)) {
  document.addEventListener("click", event => {
    const button = event.target.closest?.("button[data-fieldwork-apply]");
    if (!button || !event.isTrusted || button.disabled) return;
    event.preventDefault();
    const { board, jobId, country, title, company } = button.dataset;
    function notify(message, failed) {
      document.dispatchEvent(new CustomEvent("fieldwork:apply-status", {
        detail: { board, jobId, message, failed },
      }));
    }
    chrome.runtime.sendMessage({
      type: "launch-application", board, jobId, country, title, company,
      token: sessionStorage.getItem("fieldwork"),
    }).then(result => {
      notify(result?.error || "Application opened. Follow the agent in the Fieldwork panel.", !!result?.error);
    }).catch(() => notify("Reload the workspace and the Fieldwork extension, then try again.", true));
  }, true);
}
