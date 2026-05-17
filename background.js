// background.js — Service worker for PDF Bookmarker

// ── Page navigation via Chrome DevTools Protocol ───────────────────────────
// Edge's Adobe-powered PDF viewer renders its toolbar inside a native <embed>
// element.  The toolbar is completely invisible to querySelectorAll, shadow-DOM
// walks, and the CDP Accessibility tree — the AX tree only reflects our own
// sidebar's HTML nodes.  Two strategies therefore cover all cases:
//
//   S1 — PDF.js API  (old Chromium-native viewer, no longer default in Edge)
//   S2 — Click the toolbar at estimated coordinates via CDP mouse events
//         (confirmed working: toolbar sits at window-center-x, ~y=30 px)

async function jumpToPage(tabId, pageNumber) {
  const target = { tabId };
  const delay  = ms => new Promise(r => setTimeout(r, ms));

  // ── Attach debugger (explicit callback form — more reliable in MV3) ───────
  await new Promise((res, rej) =>
    chrome.debugger.attach(target, "1.3", () => {
      if (chrome.runtime.lastError) {
        const msg = chrome.runtime.lastError.message ?? "";
        if (/already/i.test(msg)) res();          // reuse existing session
        else rej(new Error("attach: " + msg));
      } else res();
    })
  );

  const cmd = (method, params) =>
    new Promise((res, rej) =>
      chrome.debugger.sendCommand(target, method, params ?? {}, result => {
        if (chrome.runtime.lastError)
          rej(new Error(chrome.runtime.lastError.message));
        else res(result);
      })
    );

  try {
    // ── Strategy 1: PDF.js API ─────────────────────────────────────────────
    // Works for Edge's old Chromium-native PDF viewer (PDF.js based).
    const probe = await cmd("Runtime.evaluate", {
      expression:    "typeof PDFViewerApplication !== 'undefined'",
      returnByValue: true
    });
    if (probe.result?.value === true) {
      await cmd("Runtime.evaluate", {
        expression:    `PDFViewerApplication.page = ${pageNumber}`,
        returnByValue: true
      });
      console.log("PDF Bookmarker [S1] PDF.js → page", pageNumber);
      return;
    }

    // ── Strategy 2: Click toolbar at estimated coordinates ─────────────────
    // Edge's Adobe PDF toolbar floats at the top of the content area,
    // horizontally centred.  The page-number field sits at ~(width/2, 30).
    // CDP Input events reach the renderer process where the embed is hosted,
    // so mouse clicks land correctly on the native toolbar.
    const vpRes = await cmd("Runtime.evaluate", {
      returnByValue: true,
      expression: "JSON.stringify({ w: window.innerWidth, h: window.innerHeight })"
    });
    let vp = { w: 1280, h: 800 };
    try { vp = JSON.parse(vpRes.result?.value ?? "{}"); } catch {}

    // Bring the tab to the foreground so the toolbar renders at its normal position
    await cmd("Page.bringToFront");
    await delay(200);

    const toolX = vp.w / 2;
    const toolY = 30;
    console.log("PDF Bookmarker [S2] toolbar click at", toolX, toolY, "→ page", pageNumber);
    await clickAndType(cmd, delay, toolX, toolY, pageNumber);

  } finally {
    // Always detach to remove the "Edge is being debugged" banner
    await new Promise(res => chrome.debugger.detach(target, res));
  }
}

// ── Shared: click a coordinate, select-all, type page number, confirm ───────
async function clickAndType(cmd, delay, x, y, pageNumber) {
  // Single click to focus the field
  await cmd("Input.dispatchMouseEvent", { type: "mousePressed",  x, y, button: "left", clickCount: 1, buttons: 1 });
  await delay(60);
  await cmd("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1, buttons: 0 });
  await delay(200);

  // Triple-click to select any existing value so insertText replaces it
  await cmd("Input.dispatchMouseEvent", { type: "mousePressed",  x, y, button: "left", clickCount: 3, buttons: 1 });
  await delay(50);
  await cmd("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 3, buttons: 0 });
  await delay(100);

  // Type the page number
  await cmd("Input.insertText", { text: String(pageNumber) });
  await delay(300);

  // Confirm with Enter (keyDown + char + keyUp — the only variant that works for native inputs)
  await cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r" });
  await delay(50);
  await cmd("Input.dispatchKeyEvent", { type: "char",    text: "\r" });
  await delay(50);
  await cmd("Input.dispatchKeyEvent", { type: "keyUp",   key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}

// ── DIAGNOSE helper — call from service worker console ─────────────────────
// Usage: chrome.runtime.sendMessage({ type: "DIAGNOSE_PDF" }, console.log)
async function diagnosePdf(tabId) {
  const target = { tabId };
  await new Promise((res, rej) =>
    chrome.debugger.attach(target, "1.3", () => {
      if (chrome.runtime.lastError) {
        const msg = chrome.runtime.lastError.message ?? "";
        if (/already/i.test(msg)) res(); else rej(new Error(msg));
      } else res();
    })
  );
  const cmd = (method, params) =>
    new Promise((res, rej) =>
      chrome.debugger.sendCommand(target, method, params ?? {}, result => {
        if (chrome.runtime.lastError) rej(new Error(chrome.runtime.lastError.message));
        else res(result);
      })
    );
  try {
    const domDump = await cmd("Runtime.evaluate", {
      returnByValue: true,
      expression: `JSON.stringify({
        hasPDFjs:    typeof PDFViewerApplication !== 'undefined',
        inputs:      [...document.querySelectorAll('input')].map(i => ({type:i.type, val:i.value, label:i.getAttribute('aria-label'), rect:i.getBoundingClientRect()})),
        shadowHosts: [...document.querySelectorAll('*')].filter(e=>e.shadowRoot).map(e=>e.tagName+'.'+e.className).slice(0,10),
        bodySnippet: document.body.innerHTML.substring(0, 600)
      })`
    });
    await cmd("Accessibility.enable");
    const axTree = await cmd("Accessibility.getFullAXTree", {});
    const pageNodes = (axTree.nodes ?? []).filter(n => {
      const role = (n.role?.value ?? "").toLowerCase();
      const name = (n.name?.value ?? "").toLowerCase();
      return (role === "spinbutton" || role === "textbox" || role === "combobox") && (name.includes("page") || name.includes("current"));
    });
    return {
      dom:       JSON.parse(domDump.result?.value ?? "{}"),
      axPageNodes: pageNodes.map(n => ({ role: n.role?.value, name: n.name?.value, backendDOMNodeId: n.backendDOMNodeId }))
    };
  } finally {
    await new Promise(res => chrome.debugger.detach(target, res));
  }
}

// ── Message handler ────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

  if (message.type === "JUMP_TO_PAGE") {
    const tabId = sender.tab?.id;
    if (!tabId) { sendResponse({ success: false, error: "No sender tab" }); return; }
    jumpToPage(tabId, message.page)
      .then(() => sendResponse({ success: true }))
      .catch(err => {
        console.error("PDF Bookmarker: jump failed:", err.message);
        sendResponse({ success: false, error: err.message });
      });
    return true; // async
  }

  if (message.type === "DIAGNOSE_PDF") {
    const tabId = sender.tab?.id ?? message.tabId;
    if (!tabId) { sendResponse({ error: "No tabId" }); return; }
    diagnosePdf(tabId)
      .then(result => sendResponse(result))
      .catch(err  => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === "GET_BOOKMARKS") {
    const key = `bookmarks_${message.pdfUrl}`;
    chrome.storage.local.get([key], result => {
      sendResponse({ bookmarks: result[key] || [] });
    });
    return true;
  }

  if (message.type === "SAVE_BOOKMARK") {
    const key = `bookmarks_${message.pdfUrl}`;
    chrome.storage.local.get([key], result => {
      const bookmarks = result[key] || [];
      bookmarks.push({ id: Date.now(), title: message.title, page: message.page, createdAt: new Date().toISOString() });
      chrome.storage.local.set({ [key]: bookmarks }, () => {
        sendResponse({ success: true, bookmarks });
      });
    });
    return true;
  }

  if (message.type === "DELETE_BOOKMARK") {
    const key = `bookmarks_${message.pdfUrl}`;
    chrome.storage.local.get([key], result => {
      const bookmarks = (result[key] || []).filter(b => b.id !== message.id);
      chrome.storage.local.set({ [key]: bookmarks }, () => {
        sendResponse({ success: true, bookmarks });
      });
    });
    return true;
  }

  if (message.type === "GET_ALL_PDFS") {
    chrome.storage.local.get(null, result => {
      const pdfs = Object.keys(result)
        .filter(k => k.startsWith("bookmarks_"))
        .map(k => ({ url: k.replace("bookmarks_", ""), count: result[k].length }));
      sendResponse({ pdfs });
    });
    return true;
  }
});
