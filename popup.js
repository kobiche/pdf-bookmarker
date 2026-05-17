// popup.js — Logic for the toolbar popup

async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function isPdfUrl(url) {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.endsWith(".pdf") ||
    lower.includes(".pdf?") ||
    lower.includes(".pdf#")
  );
}

function getFilename(url) {
  try {
    const parts = new URL(url).pathname.split("/");
    const name = parts[parts.length - 1] || url;
    return decodeURIComponent(name).replace(/\.pdf$/i, "");
  } catch {
    return url;
  }
}

async function init() {
  const tab = await getCurrentTab();
  const statusBadge = document.getElementById("status-badge");
  const statusText  = document.getElementById("status-text");
  const statusHint  = document.getElementById("status-hint");
  const pdfListEl   = document.getElementById("pdf-list");

  // Current tab status
  if (tab && isPdfUrl(tab.url)) {
    statusBadge.className = "status-badge pdf";
    statusText.textContent = "PDF detected ✓";
    statusHint.textContent = "The bookmark panel is active. Use the tab on the right edge of the window.";
  } else {
    statusBadge.className = "status-badge no-pdf";
    statusText.textContent = "Not a PDF page";
    statusHint.textContent = "Open a .pdf file in Edge to start bookmarking pages.";
  }

  // Load all saved PDFs
  chrome.runtime.sendMessage({ type: "GET_ALL_PDFS" }, (res) => {
    const pdfs = res?.pdfs || [];
    if (pdfs.length === 0) {
      pdfListEl.innerHTML = '<div class="empty-list">No PDFs bookmarked yet.</div>';
      return;
    }

    pdfListEl.innerHTML = pdfs.map(pdf => `
      <div class="pdf-item">
        <span class="pdf-name" title="${pdf.url}">${getFilename(pdf.url)}</span>
        <span class="pdf-count">${pdf.count} bm</span>
      </div>
    `).join("");
  });
}

init();
