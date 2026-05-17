// content.js — Injected into PDF pages to render the bookmark sidebar

(function () {
  // Only activate on PDF pages
  const isPDF = () => {
    const url = window.location.href.toLowerCase();
    return (
      url.endsWith(".pdf") ||
      url.includes(".pdf?") ||
      url.includes(".pdf#") ||
      document.contentType === "application/pdf" ||
      // Edge internal PDF viewer URL pattern
      url.startsWith("chrome-extension://") && url.includes("pdf")
    );
  };

  if (!isPDF()) return;

  // Avoid double-injection
  if (document.getElementById("pdf-bookmarker-root")) return;

  const pdfUrl = window.location.href.split("#")[0];

  // ── State ──────────────────────────────────────────────────────────────────
  let bookmarks = [];
  let sidebarOpen = true;

  // ── DOM Construction ───────────────────────────────────────────────────────
  const root = document.createElement("div");
  root.id = "pdf-bookmarker-root";
  root.setAttribute("aria-label", "PDF Bookmarker panel");

  root.innerHTML = `
    <div id="pbm-toggle" title="Toggle PDF Bookmarker">
      <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M5 5C5 3.89543 5.89543 3 7 3H17C18.1046 3 19 3.89543 19 5V21L12 17.5L5 21V5Z"
          stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </div>

    <div id="pbm-panel">
      <div id="pbm-header">
        <span id="pbm-logo">
          <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="18" height="18">
            <path d="M5 5C5 3.89543 5.89543 3 7 3H17C18.1046 3 19 3.89543 19 5V21L12 17.5L5 21V5Z"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          Bookmarks
        </span>
        <button id="pbm-close" title="Close panel">✕</button>
      </div>

      <div id="pbm-add-section">
        <input id="pbm-title-input" type="text" placeholder="Bookmark title…" maxlength="80" />
        <div id="pbm-page-row">
          <label for="pbm-page-input">Page</label>
          <input id="pbm-page-input" type="number" min="1" value="1" />
          <button id="pbm-add-btn">Add</button>
        </div>
      </div>

      <div id="pbm-list-container">
        <div id="pbm-empty-state">
          <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="32" height="32">
            <path d="M5 5C5 3.89543 5.89543 3 7 3H17C18.1046 3 19 3.89543 19 5V21L12 17.5L5 21V5Z"
              stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.3"/>
          </svg>
          <p>No bookmarks yet.<br/>Add one above!</p>
        </div>
        <ul id="pbm-list"></ul>
      </div>

      <div id="pbm-footer">
        <span id="pbm-count"></span>
      </div>
    </div>
  `;

  document.body.appendChild(root);

  // ── Element refs ──────────────────────────────────────────────────────────
  const toggle     = root.querySelector("#pbm-toggle");
  const panel      = root.querySelector("#pbm-panel");
  const closeBtn   = root.querySelector("#pbm-close");
  const titleInput = root.querySelector("#pbm-title-input");
  const pageInput  = root.querySelector("#pbm-page-input");
  const addBtn     = root.querySelector("#pbm-add-btn");
  const list       = root.querySelector("#pbm-list");
  const emptyState = root.querySelector("#pbm-empty-state");
  const countEl    = root.querySelector("#pbm-count");

  // ── Render ─────────────────────────────────────────────────────────────────
  function render() {
    list.innerHTML = "";
    const hasBookmarks = bookmarks.length > 0;
    emptyState.style.display = hasBookmarks ? "none" : "flex";
    list.style.display = hasBookmarks ? "block" : "none";
    countEl.textContent = hasBookmarks
      ? `${bookmarks.length} bookmark${bookmarks.length !== 1 ? "s" : ""}`
      : "";

    bookmarks
      .slice()
      .sort((a, b) => a.page - b.page)
      .forEach((bm) => {
        const li = document.createElement("li");
        li.className = "pbm-item";
        li.innerHTML = `
          <button class="pbm-jump" data-page="${bm.page}" title="Jump to page ${bm.page}">
            <span class="pbm-item-title">${escapeHtml(bm.title)}</span>
            <span class="pbm-item-page">p. ${bm.page}</span>
          </button>
          <button class="pbm-delete" data-id="${bm.id}" title="Delete bookmark">
            <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" width="13" height="13">
              <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            </svg>
          </button>
        `;
        list.appendChild(li);
      });
  }

  // ── Navigation ─────────────────────────────────────────────────────────────

  function highlightBookmark(page) {
    list.querySelectorAll(".pbm-jump").forEach(btn => {
      if (parseInt(btn.dataset.page) === page) {
        btn.classList.add("pbm-jumped");
        setTimeout(() => btn.classList.remove("pbm-jumped"), 1500);
      }
    });
  }

  function jumpToPageViaCDP(page) {
    chrome.runtime.sendMessage({ type: "JUMP_TO_PAGE", page }, (res) => {
      if (chrome.runtime.lastError) {
        console.warn("PDF Bookmarker: service worker error:", chrome.runtime.lastError.message);
        panel.style.opacity = "1";
        showJumpFallback(page);
        return;
      }
      panel.style.opacity = "1";
      if (res?.success) {
        highlightBookmark(page);
      } else {
        showJumpFallback(page);
      }
    });
  }

  function jumpToPage(page) {
    // Guard against stale content script after extension reload
    if (!chrome.runtime?.id) {
      console.warn("PDF Bookmarker: extension context invalidated — please refresh this tab.");
      showJumpFallback(page);
      return;
    }

    // Edge's Adobe PDF viewer toolbar lives inside a native <embed> element and
    // is completely invisible to querySelectorAll and the AX tree.  All navigation
    // goes through the background service worker via CDP.
    panel.style.opacity = "0.6";
    jumpToPageViaCDP(page);
  }

  function showJumpFallback(page) {
    // Last resort: copy page number and show a hint
    navigator.clipboard.writeText(String(page)).catch(() => {});
    const hint = document.createElement("div");
    hint.id = "pbm-fallback-hint";
    hint.textContent = `Press Ctrl+Alt+G, type ${page}, Enter`;
    hint.style.cssText = `
      position:fixed; bottom:20px; right:20px; z-index:2147483647;
      background:#2563eb; color:#fff; padding:10px 16px; border-radius:8px;
      font-family:'DM Sans',sans-serif; font-size:13px; font-weight:500;
      box-shadow:0 4px 16px rgba(0,0,0,0.4); pointer-events:none;
    `;
    document.body.appendChild(hint);
    setTimeout(() => hint.remove(), 3500);
  }

  // ── Storage ────────────────────────────────────────────────────────────────
  function loadBookmarks() {
    chrome.runtime.sendMessage({ type: "GET_BOOKMARKS", pdfUrl }, (res) => {
      bookmarks = res?.bookmarks || [];
      render();
    });
  }

  function addBookmark() {
    const title = titleInput.value.trim();
    const page  = parseInt(pageInput.value, 10);

    if (!title) { shake(titleInput); return; }
    if (!page || page < 1) { shake(pageInput); return; }

    chrome.runtime.sendMessage(
      { type: "SAVE_BOOKMARK", pdfUrl, title, page },
      (res) => {
        bookmarks = res?.bookmarks || [];
        titleInput.value = "";
        pageInput.value  = "1";
        render();
        flashPanel();
      }
    );
  }

  function deleteBookmark(id) {
    chrome.runtime.sendMessage(
      { type: "DELETE_BOOKMARK", pdfUrl, id },
      (res) => {
        bookmarks = res?.bookmarks || [];
        render();
      }
    );
  }

  // ── UI helpers ─────────────────────────────────────────────────────────────
  function setPanelOpen(open) {
    sidebarOpen = open;
    panel.classList.toggle("pbm-panel--open", open);
    toggle.classList.toggle("pbm-toggle--active", open);
  }

  function shake(el) {
    el.classList.add("pbm-shake");
    el.addEventListener("animationend", () => el.classList.remove("pbm-shake"), { once: true });
  }

  function flashPanel() {
    panel.classList.add("pbm-flash");
    panel.addEventListener("animationend", () => panel.classList.remove("pbm-flash"), { once: true });
  }

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );
  }

  // ── Event listeners ────────────────────────────────────────────────────────
  closeBtn.addEventListener("click", () => setPanelOpen(false));

  addBtn.addEventListener("click", addBookmark);

  titleInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") pageInput.focus();
  });
  pageInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") addBookmark();
  });

  list.addEventListener("click", (e) => {
    const jumpBtn = e.target.closest(".pbm-jump");
    if (jumpBtn) {
      jumpToPage(parseInt(jumpBtn.dataset.page, 10));
      return;
    }
    const delBtn = e.target.closest(".pbm-delete");
    if (delBtn) {
      deleteBookmark(parseInt(delBtn.dataset.id, 10));
    }
  });

  // ── Drag to reposition (vertical only) ────────────────────────────────────
  let isDragging  = false;
  let dragStartY  = 0;
  let dragStartTop = 0;
  let dragMoved   = false;

  toggle.addEventListener("mousedown", (e) => {
    isDragging   = true;
    dragMoved    = false;
    dragStartY   = e.clientY;
    dragStartTop = parseInt(root.style.top || "120", 10);
    e.preventDefault();
  });

  document.addEventListener("mousemove", (e) => {
    if (!isDragging) return;
    const delta = e.clientY - dragStartY;
    if (Math.abs(delta) > 3) dragMoved = true;
    const newTop = Math.max(10, Math.min(window.innerHeight - 60, dragStartTop + delta));
    root.style.top = newTop + "px";
  });

  document.addEventListener("mouseup", () => {
    if (!isDragging) return;
    isDragging = false;
    if (!dragMoved) {
      setPanelOpen(!sidebarOpen);
    }
    try {
      localStorage.setItem("pbm-toggle-top", root.style.top);
    } catch (_) {}
  });

  // ── Touch drag (touchscreen laptops) ──────────────────────────────────────
  toggle.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) return;
    isDragging   = true;
    dragMoved    = false;
    dragStartY   = e.touches[0].clientY;
    dragStartTop = parseInt(root.style.top || "120", 10);
    e.preventDefault(); // suppress the mouse-event fallback and page scroll
  }, { passive: false });

  document.addEventListener("touchmove", (e) => {
    if (!isDragging) return;
    const delta = e.touches[0].clientY - dragStartY;
    if (Math.abs(delta) > 3) dragMoved = true;
    const newTop = Math.max(10, Math.min(window.innerHeight - 60, dragStartTop + delta));
    root.style.top = newTop + "px";
    e.preventDefault(); // prevent the page from scrolling while dragging
  }, { passive: false });

  document.addEventListener("touchend", () => {
    if (!isDragging) return;
    isDragging = false;
    if (!dragMoved) {
      setPanelOpen(!sidebarOpen);
    }
    try {
      localStorage.setItem("pbm-toggle-top", root.style.top);
    } catch (_) {}
  });

  // Restore saved position
  try {
    const saved = localStorage.getItem("pbm-toggle-top");
    if (saved) root.style.top = saved;
  } catch (_) {}

  // ── Init ───────────────────────────────────────────────────────────────────
  loadBookmarks();
  setPanelOpen(false); // Start closed — toggle tab visible at right edge
})();
