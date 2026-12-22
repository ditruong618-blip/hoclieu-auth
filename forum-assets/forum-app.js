/* =====================================================================
   DIỄN ĐÀN HỌC TẬP SPA - KHO HỌC LIỆU SỐ MÔN TIN HỌC THCS
   Phương án A - Tách file sạch
   ===================================================================== */
(function () {
  "use strict";

  const FORUM_SCRIPT_URL = "https://script.google.com/macros/s/AKfycby17Wnu9FvJsPfhDlomrdjQD9_ikCSzPFuG_6kRREgMqcyaKPPBL_IREGgbshH8pp8q/exec";
  const LOGIN_URL = "https://sites.google.com/view/khohoclieusothcs/%C4%91%C4%83ng-nh%E1%BA%ADp";
  const USER_STORAGE_KEY = "hoclieu_user";
  const THEME_STORAGE_KEY = "hoclieu_theme";
  const ADMIN_SESSION_KEY = "hoclieu_admin_session";
  const PAGE_SIZE = 10;
  const MAX_IMAGE_BYTES = 1.15 * 1024 * 1024; // < 1.2 MB

  const CATEGORIES = [
    { id: "ALL", label: "Tất cả", shortLabel: "Tất cả", emoji: "🏠", grade: "ALL" },
    { id: "grade-6", label: "Hỏi đáp Tin học 6", shortLabel: "Lớp 6", emoji: "🟢", grade: "6" },
    { id: "grade-7", label: "Hỏi đáp Tin học 7", shortLabel: "Lớp 7", emoji: "🟡", grade: "7" },
    { id: "grade-8", label: "Hỏi đáp Tin học 8", shortLabel: "Lớp 8", emoji: "🔵", grade: "8" },
    { id: "grade-9", label: "Hỏi đáp Tin học 9", shortLabel: "Lớp 9", emoji: "🟣", grade: "9" },
    { id: "general", label: "Thảo luận chung", shortLabel: "Chung", emoji: "💬", grade: "Chung" },
    { id: "knowledge", label: "Trao đổi kiến thức", shortLabel: "Kiến thức", emoji: "💡", grade: "Chung" },
    { id: "feedback", label: "Góp ý kho học liệu", shortLabel: "Góp ý", emoji: "📮", grade: "Chung" }
  ];

  const CATEGORY_MAP = Object.create(null);
  CATEGORIES.forEach((c) => { CATEGORY_MAP[c.id] = c; });

  const REPORT_REASONS = [
    "Ngôn từ chưa phù hợp",
    "Nội dung spam hoặc quảng cáo",
    "Không liên quan đến môn Tin học",
    "Thông tin sai lệch / cần kiểm tra",
    "Lý do khác"
  ];

  const state = {
    user: null,
    sessionInvalid: false,
    autoGradeApplied: false,
    detectedGrade: null,

    view: "feed", // feed | saved | search | detail | notifications | profile | admin
    category: "ALL",
    sort: "newest",
    searchQuery: "",
    page: 1,
    hasMore: false,
    totalFiltered: 0,

    posts: [],
    loadingFeed: false,
    loadingMore: false,
    feedError: "",
    stats: {
      total_posts: 0,
      solved_count: 0,
      total_replies: 0,
      counts_by_grade: { "6": 0, "7": 0, "8": 0, "9": 0, "Chung": 0 }
    },
    unreadNotifications: 0,

    activePostId: null,
    activePost: null,
    replyingTo: null, // { id, parentId, authorName }
    editingReplyId: null,

    notifications: [],
    loadingNotifications: false,
    notifError: "",

    profileData: null,
    profileTab: "my_posts", // my_posts | my_replies | saved_posts
    loadingProfile: false,
    profileError: "",

    adminSession: null, // { username, token }
    adminData: null,
    adminTab: "overview", // overview | posts | replies | users | reports
    adminUserSearch: "",
    adminPostSearch: "",
    loadingAdmin: false,
    adminError: "",

    drawerOpen: false
  };

  /* ===================================================================
     TIỆN ÍCH AN TOÀN & ĐỊNH DẠNG
     =================================================================== */
  function escapeHTML(str) {
    return String(str == null ? "" : str).replace(/[&<>"']/g, (m) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]
    ));
  }

  function safeImageSrc(src) {
    const s = String(src || "").trim();
    if (!s) return "";
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(s)) return s;
    if (/^https?:\/\//i.test(s)) return s;
    return "";
  }

  function renderRichText(raw) {
    const text = String(raw == null ? "" : raw);
    const blocks = [];
    // Tách code block ```...```
    const withTokens = text.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, _lang, code) => {
      const idx = blocks.length;
      blocks.push(`<pre><code>${escapeHTML(code.replace(/\n$/, ""))}</code></pre>`);
      return `\u0000CODEBLOCK_${idx}\u0000`;
    });

    const lines = escapeHTML(withTokens).split(/\r?\n/);
    const rendered = lines.map((line) => {
      if (/\u0000CODEBLOCK_\d+\u0000/.test(line)) return line;
      if (!line.trim()) return "";
      let out = line;
      out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
      out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      return `<p>${out}</p>`;
    }).join("");

    return rendered.replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_, i) => blocks[Number(i)] || "");
  }

  function formatRelativeOrDate(raw) {
    if (!raw) return "";
    const str = String(raw).trim();
    const d = new Date(str);
    if (!Number.isNaN(d.getTime())) {
      const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
      if (diffSec >= 0 && diffSec < 60) return "Vừa xong";
      if (diffSec >= 60 && diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
      if (diffSec >= 3600 && diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`;
      if (diffSec >= 86400 && diffSec < 604800) return `${Math.floor(diffSec / 86400)} ngày trước`;
      const dd = String(d.getDate()).padStart(2, "0");
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const yyyy = d.getFullYear();
      const hh = String(d.getHours()).padStart(2, "0");
      const mi = String(d.getMinutes()).padStart(2, "0");
      return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
    }
    return str;
  }

  function generateRequestId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "req_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
  }

  function detectGradeFromClass(classname) {
    const m = String(classname || "").trim().match(/^([6789])/);
    return m ? m[1] : null;
  }

  function getCategoryIdForPost(post) {
    if (post && post.category && CATEGORY_MAP[post.category]) return post.category;
    const g = String(post && post.grade || "").trim();
    if (["6", "7", "8", "9"].includes(g)) return "grade-" + g;
    return "general";
  }

  function getGradeBadgeClass(grade) {
    const g = String(grade || "").trim();
    if (g === "6") return "badge-g6";
    if (g === "7") return "badge-g7";
    if (g === "8") return "badge-g8";
    if (g === "9") return "badge-g9";
    return "badge-cat";
  }

  function getPostId(p) {
    return String((p && (p.id || p.post_id)) || "");
  }

  function getReplyId(r) {
    return String((r && (r.id || r.reply_id)) || "");
  }

  function isPostPinned(p) {
    return Boolean(p && (p.is_pinned === true || p.is_pinned === "true" || p.is_pinned === 1 || p.pinned === true || p.pinned === "true"));
  }

  function isPostHidden(p) {
    return Boolean(p && (p.is_hidden === true || p.hidden === true || String(p.status || "").toLowerCase() === "hidden"));
  }

  function isReplyAccepted(r) {
    return Boolean(r && (r.is_accepted === true || r.is_accepted === "true" || r.is_accepted === 1 || r.accepted === true));
  }

  function isReplyHidden(r) {
    return Boolean(r && (r.is_hidden === true || r.hidden === true || String(r.status || "").toLowerCase() === "hidden"));
  }

  function getPostLikes(p) {
    if (!p) return 0;
    const v = p.likes_count ?? p.like_count ?? p.likes;
    if (Array.isArray(v)) return v.length;
    return Number(v) || 0;
  }

  function getPostRepliesList(p) {
    return Array.isArray(p && p.replies) ? p.replies : [];
  }

  function getPostReplyCount(p) {
    if (!p) return 0;
    if (p.replies_count != null) return Number(p.replies_count) || 0;
    if (p.reply_count != null) return Number(p.reply_count) || 0;
    return getPostRepliesList(p).length;
  }

  function isPostLiked(p) {
    return Boolean(p && (p.is_liked || p.liked));
  }

  function isPostBookmarked(p) {
    return Boolean(p && (p.is_bookmarked || p.bookmarked || p.is_saved || p.saved));
  }

  function isPostFollowed(p) {
    return Boolean(p && (p.is_followed || p.followed || p.is_following));
  }

  function getPostImage(p) {
    return safeImageSrc(p && (p.image_url || p.image_base64 || p.image));
  }

  function isPostAuthor(p) {
    if (!state.user || !state.user.username || !p) return false;
    return String(p.username || "").toLowerCase() === String(state.user.username).toLowerCase();
  }

  function isReplyAuthor(r) {
    if (!state.user || !state.user.username || !r) return false;
    return String(r.username || "").toLowerCase() === String(state.user.username).toLowerCase();
  }

  function hasValidToken() {
    return Boolean(state.user && state.user.token && !state.sessionInvalid);
  }

  function renderAvatar(id, size) {
    if (window.ForumAvatars && typeof window.ForumAvatars.renderHTML === "function") {
      return window.ForumAvatars.renderHTML(id || "bot-1", size || 38);
    }
    return `<span class="avatar-badge" style="width:${size || 38}px;height:${size || 38}px;">🤖</span>`;
  }

  /* ===================================================================
     TOAST & HỘP THOẠI XÁC NHẬN TÙY BIẾN (KHÔNG DÙNG ALERT/CONFIRM)
     =================================================================== */
  function showToast(message, type) {
    const root = document.getElementById("toastRoot");
    if (!root) return;
    const el = document.createElement("div");
    el.className = "toast" + (type ? ` is-${type}` : "");
    const icon = type === "success" ? "✅" : type === "error" ? "⚠️" : type === "warning" ? "ℹ️" : "💬";
    el.innerHTML = `<span aria-hidden="true">${icon}</span><span>${escapeHTML(message)}</span>`;
    root.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 3400);
  }

  function openConfirmModal(options) {
    const opts = options || {};
    return new Promise((resolve) => {
      const root = document.getElementById("modalRoot");
      const overlay = document.createElement("div");
      overlay.className = "modal-backdrop";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.innerHTML = `
        <div class="modal-dialog modal-sm">
          <div class="modal-header">
            <h2 class="modal-title">${escapeHTML(opts.title || "Xác nhận thao tác")}</h2>
            <button type="button" class="icon-btn" data-close aria-label="Đóng">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
            </button>
          </div>
          <div class="modal-body">
            <p style="margin:0;color:var(--text-secondary);">${escapeHTML(opts.message || "Bạn có chắc chắn muốn thực hiện?")}</p>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-close>${escapeHTML(opts.cancelText || "Hủy")}</button>
            <button type="button" class="btn ${opts.danger ? "btn-danger" : "btn-primary"}" data-confirm>${escapeHTML(opts.confirmText || "Đồng ý")}</button>
          </div>
        </div>
      `;

      let settled = false;
      function finish(val) {
        if (settled) return;
        settled = true;
        document.removeEventListener("keydown", onKey);
        overlay.remove();
        resolve(val);
      }
      function onKey(e) {
        if (e.key === "Escape") finish(false);
      }
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay || e.target.closest("[data-close]")) finish(false);
        else if (e.target.closest("[data-confirm]")) finish(true);
      });
      document.addEventListener("keydown", onKey);
      root.appendChild(overlay);
    });
  }

  function openLightbox(src, alt) {
    const clean = safeImageSrc(src);
    if (!clean) return;
    const root = document.getElementById("lightboxRoot");
    root.innerHTML = `
      <div class="lightbox-backdrop" id="lightboxOverlay" role="dialog" aria-modal="true" aria-label="Xem ảnh phóng to">
        <button type="button" class="lightbox-close" id="lightboxCloseBtn" aria-label="Đóng ảnh">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
        <img class="lightbox-img" src="${escapeHTML(clean)}" alt="${escapeHTML(alt || "Ảnh đính kèm bài viết")}">
      </div>
    `;
    const overlay = document.getElementById("lightboxOverlay");
    const close = () => {
      document.removeEventListener("keydown", onKey);
      root.innerHTML = "";
    };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay || e.target.closest("#lightboxCloseBtn")) close();
    });
    document.addEventListener("keydown", onKey);
  }

  /* ===================================================================
     GỌI API BACKEND APPS SCRIPT
     =================================================================== */
  async function apiCall(payload) {
    const res = await fetch(FORUM_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (err) {
      throw new Error("Phản hồi máy chủ không hợp lệ.");
    }
  }

  /* ===================================================================
     LIGHT / DARK THEME
     =================================================================== */
  function syncThemeIcons() {
    const theme = document.documentElement.getAttribute("data-theme") || "light";
    const sun = document.getElementById("themeIconSun");
    const moon = document.getElementById("themeIconMoon");
    if (sun && moon) {
      sun.classList.toggle("hidden", theme === "dark");
      moon.classList.toggle("hidden", theme !== "dark");
    }
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme") || "light";
    const next = cur === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch (e) {}
    syncThemeIcons();
  }

  /* ===================================================================
     PHIÊN HỌC SINH & ĐỒNG BỘ LOCALSTORAGE
     =================================================================== */
  function readSavedUser() {
    try {
      const parsed = JSON.parse(localStorage.getItem(USER_STORAGE_KEY));
      if (parsed && (parsed.username || parsed.fullname)) {
        return {
          ...parsed,
          username: parsed.username || "",
          fullname: parsed.fullname || parsed.username || "",
          classname: parsed.classname || "",
          avatar: parsed.avatar || "bot-1",
          token: parsed.token || ""
        };
      }
    } catch (e) {}
    return null;
  }

  function saveUserToStorage(userObj) {
    if (!userObj) return;
    const merged = {
      ...userObj,
      username: userObj.username || "",
      fullname: userObj.fullname || "",
      classname: userObj.classname || "",
      avatar: userObj.avatar || "bot-1",
      token: userObj.token || ""
    };
    state.user = merged;
    try {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(merged));
    } catch (e) {}
  }

  function readAdminSession() {
    try {
      const parsed = JSON.parse(sessionStorage.getItem(ADMIN_SESSION_KEY));
      if (parsed && parsed.token) return parsed;
    } catch (e) {}
    return null;
  }

  function saveAdminSession(session) {
    state.adminSession = session;
    try {
      if (session) sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(session));
      else sessionStorage.removeItem(ADMIN_SESSION_KEY);
    } catch (e) {}
  }

  function applyAutoGradeIfNeeded() {
    state.detectedGrade = detectGradeFromClass(state.user && state.user.classname);
    if (!state.autoGradeApplied && state.detectedGrade) {
      state.category = "grade-" + state.detectedGrade;
      state.autoGradeApplied = true;
    }
  }

  async function verifySessionOnBoot() {
    if (!state.user || !state.user.token) return;
    try {
      const data = await apiCall({ action: "verify_session", token: state.user.token });
      if (data && data.status === "success" && data.user) {
        state.sessionInvalid = false;
        saveUserToStorage({
          ...state.user,
          ...data.user,
          token: data.user.token || state.user.token
        });
        applyAutoGradeIfNeeded();
        renderAll();
      } else {
        state.sessionInvalid = true;
        renderTopbar();
        renderMain();
      }
    } catch (e) {
      // Giữ trạng thái cũ nếu lỗi mạng tạm thời
    }
  }

  async function handleLogout() {
    const ok = await openConfirmModal({
      title: "Đăng xuất tài khoản",
      message: "Em muốn đăng xuất khỏi tài khoản học sinh hiện tại?",
      confirmText: "Đăng xuất",
      cancelText: "Hủy"
    });
    if (!ok) return;
    const tok = state.user && state.user.token;
    if (tok) {
      apiCall({ action: "logout", token: tok }).catch(() => {});
    }
    try { localStorage.removeItem(USER_STORAGE_KEY); } catch (e) {}
    state.user = null;
    state.sessionInvalid = false;
    state.unreadNotifications = 0;
    state.profileData = null;
    if (["saved", "notifications", "profile"].includes(state.view)) {
      state.view = "feed";
    }
    showToast("Đã đăng xuất.", "success");
    renderAll();
    loadForum({ reset: true });
  }

  function requireAuth(actionLabel) {
    if (!state.user) {
      showToast(`Em hãy đăng nhập để ${actionLabel || "thực hiện thao tác này"} nhé!`, "warning");
      return false;
    }
    if (!hasValidToken()) {
      showToast("Phiên đăng nhập cũ cần đăng nhập lại 1 lần để mở khóa tương tác.", "warning");
      return false;
    }
    return true;
  }

  /* ===================================================================
     DRAWER MOBILE
     =================================================================== */
  function setDrawerOpen(open) {
    state.drawerOpen = Boolean(open);
    const sidebar = document.getElementById("leftSidebar");
    const backdrop = document.getElementById("drawerBackdrop");
    const toggle = document.getElementById("btnMenuToggle");
    if (sidebar) sidebar.classList.toggle("is-open", state.drawerOpen);
    if (backdrop) backdrop.classList.toggle("is-open", state.drawerOpen);
    if (toggle) toggle.setAttribute("aria-expanded", String(state.drawerOpen));
  }

  /* ===================================================================
     NÉN ẢNH TRÊN CLIENT (< 1.2MB)
     =================================================================== */
  function dataUrlBytes(dataUrl) {
    const base64 = String(dataUrl).split(",")[1] || "";
    return Math.ceil((base64.length * 3) / 4);
  }

  async function compressImageFile(file) {
    if (!file || !file.type || !file.type.startsWith("image/")) {
      throw new Error("Vui lòng chọn tệp hình ảnh (PNG, JPG, WebP...).");
    }
    const imgDataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Không đọc được tệp ảnh."));
      reader.readAsDataURL(file);
    });

    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Tệp ảnh bị lỗi hoặc không được hỗ trợ."));
      image.src = imgDataUrl;
    });

    let maxDim = 1440;
    let quality = 0.86;
    let result = "";
    for (let attempt = 0; attempt < 6; attempt++) {
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (w > maxDim || h > maxDim) {
        const scale = Math.min(maxDim / w, maxDim / h);
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
      }
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      result = canvas.toDataURL("image/jpeg", quality);
      if (dataUrlBytes(result) <= MAX_IMAGE_BYTES) break;
      quality = Math.max(0.45, quality - 0.12);
      maxDim = Math.round(maxDim * 0.82);
    }

    const bytes = dataUrlBytes(result);
    if (bytes > 1.2 * 1024 * 1024) {
      throw new Error("Ảnh quá lớn, không thể nén xuống dưới 1.2MB. Em thử chọn ảnh khác nhé!");
    }
    return { dataUrl: result, bytes };
  }

  /* ===================================================================
     TẢI DỮ LIỆU TỪ API
     =================================================================== */
  async function loadForum(options) {
    const opts = options || {};
    const reset = opts.reset !== false;
    if (reset) {
      state.page = 1;
      state.loadingFeed = true;
      state.feedError = "";
      renderMain();
    } else {
      state.loadingMore = true;
      renderMain();
    }

    const activeCat = CATEGORY_MAP[state.category] || CATEGORY_MAP.ALL;
    const onlyBookmarked = state.view === "saved";

    try {
      const data = await apiCall({
        action: "get_forum",
        token: hasValidToken() ? state.user.token : "",
        page: state.page,
        pageSize: PAGE_SIZE,
        grade: onlyBookmarked ? "ALL" : (activeCat.grade || "ALL"),
        category: onlyBookmarked ? "ALL" : activeCat.id,
        search: state.searchQuery.trim(),
        sort: state.sort,
        only_bookmarked: onlyBookmarked
      });

      if (data && data.status === "success") {
        const incoming = Array.isArray(data.posts) ? data.posts : [];
        if (reset) {
          state.posts = incoming;
        } else {
          const seen = new Set(state.posts.map((p) => getPostId(p)));
          incoming.forEach((p) => {
            const id = getPostId(p);
            if (!id || !seen.has(id)) {
              state.posts.push(p);
              if (id) seen.add(id);
            }
          });
        }
        state.totalFiltered = Number(data.total_filtered ?? state.posts.length) || 0;
        state.hasMore = Boolean(data.has_more);
        if (data.unread_notifications != null) {
          state.unreadNotifications = Number(data.unread_notifications) || 0;
        }
        if (data.stats) {
          state.stats = {
            total_posts: Number(data.stats.total_posts) || 0,
            solved_count: Number(data.stats.solved_count) || 0,
            total_replies: Number(data.stats.total_replies) || 0,
            counts_by_grade: data.stats.counts_by_grade || state.stats.counts_by_grade
          };
        }
        if (state.view === "detail" && state.activePostId) {
          const found = state.posts.find((p) => getPostId(p) === state.activePostId);
          if (found) state.activePost = found;
        }
      } else {
        state.feedError = (data && data.message) || "Không tải được dữ liệu diễn đàn.";
      }
    } catch (e) {
      state.feedError = "Không kết nối được máy chủ diễn đàn. Em thử bấm tải lại nhé!";
    } finally {
      state.loadingFeed = false;
      state.loadingMore = false;
      renderAll();
    }
  }

  async function loadNotifications() {
    if (!requireAuth("xem thông báo")) {
      state.notifications = [];
      state.loadingNotifications = false;
      renderMain();
      return;
    }
    state.loadingNotifications = true;
    state.notifError = "";
    renderMain();
    try {
      const data = await apiCall({ action: "get_notifications", token: state.user.token });
      if (data && data.status === "success") {
        state.notifications = Array.isArray(data.notifications) ? data.notifications : [];
        state.unreadNotifications = state.notifications.filter((n) => !n.is_read && !n.read).length;
      } else {
        state.notifError = (data && data.message) || "Không tải được thông báo.";
      }
    } catch (e) {
      state.notifError = "Lỗi kết nối khi tải thông báo.";
    } finally {
      state.loadingNotifications = false;
      renderAll();
    }
  }

  async function loadProfile() {
    if (!requireAuth("xem trang cá nhân")) {
      state.profileData = null;
      state.loadingProfile = false;
      renderMain();
      return;
    }
    state.loadingProfile = true;
    state.profileError = "";
    renderMain();
    try {
      const data = await apiCall({ action: "get_profile", token: state.user.token });
      if (data && data.status === "success") {
        state.profileData = data;
        if (data.profile) {
          saveUserToStorage({
            ...state.user,
            ...data.profile,
            token: state.user.token
          });
        }
      } else {
        state.profileError = (data && data.message) || "Không tải được hồ sơ cá nhân.";
      }
    } catch (e) {
      state.profileError = "Lỗi kết nối khi tải hồ sơ cá nhân.";
    } finally {
      state.loadingProfile = false;
      renderAll();
    }
  }

  async function loadAdminDashboard() {
    if (!state.adminSession || !state.adminSession.token) return;
    state.loadingAdmin = true;
    state.adminError = "";
    renderMain();
    try {
      const data = await apiCall({ action: "admin_dashboard", admin_token: state.adminSession.token });
      if (data && data.status === "success") {
        state.adminData = data;
      } else {
        state.adminError = (data && data.message) || "Phiên quản trị không hợp lệ hoặc đã hết hạn.";
        if (/token|hết hạn|unauthorized|đăng nhập/i.test(state.adminError)) {
          saveAdminSession(null);
          state.view = "feed";
          showToast("Phiên quản trị đã hết hạn, vui lòng đăng nhập lại.", "warning");
        }
      }
    } catch (e) {
      state.adminError = "Không kết nối được máy chủ quản trị.";
    } finally {
      state.loadingAdmin = false;
      renderAll();
    }
  }

  /* ===================================================================
     RENDER TOPBAR, SIDEBAR TRÁI & PHẢI
     =================================================================== */
  function renderTopbar() {
    const dot = document.getElementById("topNotifDot");
    const notifBtn = document.getElementById("btnTopNotif");
    if (dot) {
      if (state.unreadNotifications > 0) {
        dot.textContent = state.unreadNotifications > 99 ? "99+" : String(state.unreadNotifications);
        dot.classList.remove("hidden");
      } else {
        dot.classList.add("hidden");
      }
    }
    if (notifBtn) {
      notifBtn.classList.toggle("is-active", state.view === "notifications");
    }

    const userSlot = document.getElementById("topUserSlot");
    if (!userSlot) return;
    if (state.user) {
      userSlot.innerHTML = `
        <button type="button" class="user-chip" id="btnTopProfile" aria-label="Trang cá nhân của ${escapeHTML(state.user.fullname)}">
          ${renderAvatar(state.user.avatar, 32)}
          <span class="user-chip-name">${escapeHTML(state.user.fullname)}</span>
        </button>
      `;
    } else {
      userSlot.innerHTML = `
        <a class="btn btn-secondary btn-sm btn-login-top" href="${LOGIN_URL}" target="_blank" rel="noopener noreferrer" aria-label="Đăng nhập" title="Đăng nhập">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
            <polyline points="10 17 15 12 10 7"/>
            <line x1="15" y1="12" x2="3" y2="12"/>
          </svg>
          <span class="login-label-text">Đăng nhập</span>
        </a>
      `;
    }

    const dInput = document.getElementById("desktopSearchInput");
    const dClear = document.getElementById("desktopSearchClear");
    if (dInput && document.activeElement !== dInput) dInput.value = state.searchQuery;
    if (dClear) dClear.classList.toggle("hidden", !state.searchQuery);
  }

  function renderLeftSidebar() {
    const el = document.getElementById("leftSidebar");
    if (!el) return;

    const counts = state.stats.counts_by_grade || {};
    const mainNav = [
      { id: "feed", label: "Bảng tin", emoji: "📰", count: null },
      { id: "saved", label: "Bài đã lưu", emoji: "🔖", count: null },
      { id: "notifications", label: "Thông báo", emoji: "🔔", count: state.unreadNotifications, alert: true },
      { id: "profile", label: "Trang cá nhân", emoji: "👤", count: null }
    ];

    const navHTML = mainNav.map((item) => `
      <button type="button" class="nav-item ${state.view === item.id ? "is-active" : ""}" data-nav-view="${item.id}">
        <span class="nav-emoji" aria-hidden="true">${item.emoji}</span>
        <span class="nav-label">${escapeHTML(item.label)}</span>
        ${item.count ? `<span class="nav-count ${item.alert ? "is-alert" : ""}">${item.count > 99 ? "99+" : item.count}</span>` : ""}
      </button>
    `).join("");

    const catHTML = CATEGORIES.map((cat) => {
      let c = null;
      if (cat.id === "ALL") c = state.stats.total_posts || null;
      else if (cat.id.startsWith("grade-")) {
        const val = counts[cat.grade];
        c = val ? val : null;
      }
      const active = (state.view === "feed" || state.view === "search") && state.category === cat.id;
      return `
        <button type="button" class="nav-item ${active ? "is-active" : ""}" data-nav-cat="${cat.id}">
          <span class="nav-emoji" aria-hidden="true">${cat.emoji}</span>
          <span class="nav-label">${escapeHTML(cat.label)}</span>
          ${c != null ? `<span class="nav-count">${c}</span>` : ""}
        </button>
      `;
    }).join("");

    const authCard = state.user ? `
      <div class="nav-card" style="padding:12px;">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          ${renderAvatar(state.user.avatar, 42)}
          <div style="min-width:0;flex:1;">
            <div style="font-weight:800;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHTML(state.user.fullname)}</div>
            <div class="muted-text" style="font-size:12px;">Lớp ${escapeHTML(state.user.classname || "—")} • @${escapeHTML(state.user.username)}</div>
          </div>
        </div>
        <button type="button" class="btn btn-danger-soft btn-sm" id="btnSidebarLogout" style="margin-top:8px;width:100%;">Đăng xuất</button>
      </div>
    ` : `
      <div class="nav-card" style="padding:12px;">
        <div style="font-weight:800;font-size:13.5px;">Chế độ Khách</div>
        <div class="muted-text" style="font-size:12px;margin-bottom:6px;">Đăng nhập để đặt câu hỏi, bình luận, thích và lưu bài viết.</div>
        <a class="btn btn-primary btn-sm" href="${LOGIN_URL}" target="_blank" rel="noopener noreferrer" style="width:100%;">Đăng nhập ngay →</a>
      </div>
    `;

    el.innerHTML = `
      <div class="drawer-header-mobile">
        <strong style="font-size:15px;">Menu diễn đàn</strong>
        <button type="button" class="icon-btn" id="btnCloseDrawer" aria-label="Đóng menu">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="nav-card">
        <div class="nav-section-label">Điều hướng</div>
        ${navHTML}
      </div>
      <div class="nav-card">
        <div class="nav-section-label">8 chuyên mục</div>
        ${catHTML}
      </div>
      ${authCard}
    `;
  }

  function renderRightSidebar() {
    const el = document.getElementById("rightSidebar");
    if (!el) return;
    const s = state.stats;
    const counts = s.counts_by_grade || {};

    el.innerHTML = `
      <div class="card">
        <h3 class="widget-title">📊 Thống kê diễn đàn</h3>
        <div class="stats-grid">
          <div class="stat-box">
            <div class="stat-value">${s.total_posts || 0}</div>
            <div class="stat-label">Bài viết</div>
          </div>
          <div class="stat-box">
            <div class="stat-value">${s.total_replies || 0}</div>
            <div class="stat-label">Bình luận</div>
          </div>
          <div class="stat-box">
            <div class="stat-value">${s.solved_count || 0}</div>
            <div class="stat-label">Đã giải đáp</div>
          </div>
          <div class="stat-box">
            <div class="stat-value">${counts.Chung || 0}</div>
            <div class="stat-label">Thảo luận chung</div>
          </div>
        </div>
      </div>

      <div class="card">
        <h3 class="widget-title">🎯 Lọc nhanh khối lớp</h3>
        <div class="grade-chips-row">
          <button type="button" class="chip ${state.category === "ALL" ? "is-active" : ""}" data-nav-cat="ALL">Tất cả</button>
          <button type="button" class="chip ${state.category === "grade-6" ? "is-active" : ""}" data-nav-cat="grade-6">Lớp 6 (${counts["6"] || 0})</button>
          <button type="button" class="chip ${state.category === "grade-7" ? "is-active" : ""}" data-nav-cat="grade-7">Lớp 7 (${counts["7"] || 0})</button>
          <button type="button" class="chip ${state.category === "grade-8" ? "is-active" : ""}" data-nav-cat="grade-8">Lớp 8 (${counts["8"] || 0})</button>
          <button type="button" class="chip ${state.category === "grade-9" ? "is-active" : ""}" data-nav-cat="grade-9">Lớp 9 (${counts["9"] || 0})</button>
        </div>
      </div>

      <div class="card">
        <h3 class="widget-title">💡 Quy tắc thảo luận vui</h3>
        <ul class="tip-list">
          <li>Đặt tiêu đề rõ ràng, kèm tên bài học hoặc khối lớp.</li>
          <li>Dùng dấu <code>&#96;code&#96;</code> hoặc <code>&#96;&#96;&#96;</code> để chia sẻ đoạn mã Scratch/Python/HTML đẹp mắt.</li>
          <li>Khi nhận được lời giải hay, bấm <strong>Chấp nhận</strong> để cảm ơn bạn nhé!</li>
          <li>Giữ ngôn từ lịch sự, tôn trọng thầy cô và bạn bè.</li>
        </ul>
      </div>
    `;
  }

  /* ===================================================================
     RENDER CÁC VIEW CHÍNH
     =================================================================== */
  function renderAuthNoticeBanner() {
    if (!state.user) {
      return `
        <div class="alert-banner alert-info">
          <span>👤 Em đang xem công khai với tư cách <strong>Khách</strong>. Đăng nhập để đặt câu hỏi, bình luận và tương tác nhé!</span>
          <a class="btn btn-primary btn-sm" href="${LOGIN_URL}" target="_blank" rel="noopener noreferrer">Đăng nhập</a>
        </div>
      `;
    }
    if (!hasValidToken()) {
      return `
        <div class="alert-banner alert-warning">
          <span>🔐 Tài khoản của em được đăng nhập ở phiên bản cũ (chưa có mã phiên bảo mật). Hãy <strong>đăng nhập lại 1 lần</strong> để mở khóa đăng bài, bình luận &amp; đổi avatar — em vẫn xem bài công khai bình thường.</span>
          <a class="btn btn-primary btn-sm" href="${LOGIN_URL}" target="_blank" rel="noopener noreferrer">Đăng nhập lại</a>
        </div>
      `;
    }
    return "";
  }

  function renderSkeletonCards(count) {
    return Array.from({ length: count || 3 }).map(() => `
      <div class="post-card" aria-hidden="true">
        <div style="display:flex;align-items:center;gap:10px;">
          <div class="skeleton sk-circle"></div>
          <div style="flex:1;">
            <div class="skeleton sk-line w-40"></div>
            <div class="skeleton sk-line w-60" style="margin-bottom:0;"></div>
          </div>
        </div>
        <div class="skeleton sk-line h-lg w-80"></div>
        <div class="skeleton sk-line w-100"></div>
        <div class="skeleton sk-line w-60" style="margin-bottom:0;"></div>
      </div>
    `).join("");
  }

  function renderPostCard(post) {
    const id = getPostId(post);
    const catId = getCategoryIdForPost(post);
    const cat = CATEGORY_MAP[catId] || CATEGORY_MAP.general;
    const pinned = isPostPinned(post);
    const likes = getPostLikes(post);
    const repliesCount = getPostReplyCount(post);
    const liked = isPostLiked(post);
    const saved = isPostBookmarked(post);
    const imgSrc = getPostImage(post);
    const hasAccepted = Boolean(post.has_accepted || post.accepted_reply_id || getPostRepliesList(post).some(isReplyAccepted));
    const gradeLabel = String(post.grade || "").trim() === "Chung" || !["6", "7", "8", "9"].includes(String(post.grade || "").trim())
      ? cat.shortLabel
      : `Tin học ${post.grade}`;

    return `
      <article class="post-card ${pinned ? "is-pinned" : ""}" data-post-id="${escapeHTML(id)}">
        <div class="post-header">
          <div class="post-author-row">
            ${renderAvatar(post.avatar, 40)}
            <div class="post-author-meta">
              <div class="post-author-line">
                <span class="post-author-name">${escapeHTML(post.fullname || post.username || "Học sinh")}</span>
                ${post.classname ? `<span class="badge badge-class">Lớp ${escapeHTML(post.classname)}</span>` : ""}
              </div>
              <span class="post-time">${escapeHTML(formatRelativeOrDate(post.created_at))}</span>
            </div>
          </div>
          <div class="post-badges">
            ${pinned ? `<span class="badge badge-pin">📌 Ghim</span>` : ""}
            ${hasAccepted ? `<span class="badge badge-accepted">✅ Đã giải đáp</span>` : ""}
            <span class="badge ${post.post_type === "discussion" ? "badge-discussion" : "badge-question"}">${post.post_type === "discussion" ? "Thảo luận" : "Hỏi đáp"}</span>
            <span class="badge ${getGradeBadgeClass(post.grade)}">${escapeHTML(gradeLabel)}</span>
          </div>
        </div>

        <button type="button" class="post-title-link" data-open-post="${escapeHTML(id)}">
          <h3 class="post-title">${escapeHTML(post.title || "Bài viết không có tiêu đề")}</h3>
        </button>

        <p class="post-excerpt">${escapeHTML(post.content || "")}</p>

        ${imgSrc ? `
          <div class="post-thumb-wrap" data-lightbox-src="${escapeHTML(imgSrc)}" data-lightbox-alt="${escapeHTML(post.title)}">
            <img src="${escapeHTML(imgSrc)}" alt="${escapeHTML(post.title || "Ảnh đính kèm")}" loading="lazy">
          </div>
        ` : ""}

        <div class="post-footer">
          <div class="action-group">
            <button type="button" class="action-btn ${liked ? "is-liked" : ""}" data-toggle-like="${escapeHTML(id)}" aria-label="Thích bài viết">
              <span aria-hidden="true">${liked ? "❤️" : "🤍"}</span>
              <span>${likes}</span>
            </button>
            <button type="button" class="action-btn" data-open-post="${escapeHTML(id)}" aria-label="Xem bình luận">
              <span aria-hidden="true">💬</span>
              <span>${repliesCount}</span>
            </button>
            <button type="button" class="action-btn ${saved ? "is-saved" : ""}" data-toggle-bookmark="${escapeHTML(id)}" aria-label="${saved ? "Bỏ lưu bài viết" : "Lưu bài viết"}">
              <span aria-hidden="true">${saved ? "🔖" : "📑"}</span>
              <span>${saved ? "Đã lưu" : "Lưu"}</span>
            </button>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-open-post="${escapeHTML(id)}">Xem chi tiết →</button>
        </div>
      </article>
    `;
  }

  function renderFeedView() {
    const isSavedView = state.view === "saved";
    const isSearchView = state.view === "search";
    const activeCat = CATEGORY_MAP[state.category] || CATEGORY_MAP.ALL;
    const s = state.stats;

    let heroTitle = "💬 Diễn đàn học tập Tin học THCS";
    let heroDesc = "Hỏi đáp bài tập, chia sẻ kiến thức lập trình và hỗ trợ nhau học tốt mỗi ngày.";
    if (isSavedView) {
      heroTitle = "🔖 Bài viết đã lưu";
      heroDesc = "Danh sách câu hỏi và bài thảo luận em đã đánh dấu để xem lại.";
    } else if (isSearchView) {
      heroTitle = `🔎 Kết quả tìm kiếm: "${state.searchQuery}"`;
      heroDesc = state.totalFiltered > 0 ? `Tìm thấy ${state.totalFiltered} bài viết phù hợp.` : "Lọc theo từ khóa trên toàn bộ diễn đàn.";
    } else if (activeCat.id !== "ALL") {
      heroTitle = `${activeCat.emoji} ${activeCat.label}`;
      heroDesc = `Đang lọc theo chuyên mục ${activeCat.label}. Em có thể chuyển sang "Tất cả" bất cứ lúc nào.`;
    }

    const gradeQuickChips = !isSavedView ? `
      <div class="grade-chips-row">
        <button type="button" class="chip ${state.category === "ALL" ? "is-active" : ""}" data-nav-cat="ALL">Tất cả</button>
        <button type="button" class="chip ${state.category === "grade-6" ? "is-active" : ""}" data-nav-cat="grade-6">Lớp 6</button>
        <button type="button" class="chip ${state.category === "grade-7" ? "is-active" : ""}" data-nav-cat="grade-7">Lớp 7</button>
        <button type="button" class="chip ${state.category === "grade-8" ? "is-active" : ""}" data-nav-cat="grade-8">Lớp 8</button>
        <button type="button" class="chip ${state.category === "grade-9" ? "is-active" : ""}" data-nav-cat="grade-9">Lớp 9</button>
        ${state.detectedGrade && state.category === "grade-" + state.detectedGrade ? `<span class="badge badge-class">Tự nhận diện lớp ${escapeHTML(state.detectedGrade)}</span>` : ""}
      </div>
    ` : "";

    let listBody = "";
    if (state.loadingFeed) {
      listBody = renderSkeletonCards(3);
    } else if (state.feedError) {
      listBody = `
        <div class="state-box">
          <div class="state-icon">⚠️</div>
          <h3 class="state-title">Chưa tải được dữ liệu</h3>
          <p class="state-desc">${escapeHTML(state.feedError)}</p>
          <button type="button" class="btn btn-primary btn-sm" id="btnRetryFeed">Thử tải lại</button>
        </div>
      `;
    } else if (isSavedView && !hasValidToken()) {
      listBody = `
        <div class="state-box">
          <div class="state-icon">🔖</div>
          <h3 class="state-title">Đăng nhập để xem bài đã lưu</h3>
          <p class="state-desc">Các bài viết em lưu sẽ được đồng bộ theo tài khoản học sinh.</p>
          <a class="btn btn-primary btn-sm" href="${LOGIN_URL}" target="_blank" rel="noopener noreferrer">Đăng nhập ngay</a>
        </div>
      `;
    } else if (state.posts.length === 0) {
      listBody = `
        <div class="state-box">
          <div class="state-icon">${isSavedView ? "📑" : isSearchView ? "🔎" : "✨"}</div>
          <h3 class="state-title">${isSavedView ? "Chưa có bài viết đã lưu" : isSearchView ? "Không tìm thấy bài viết phù hợp" : "Chưa có bài viết nào trong chuyên mục này"}</h3>
          <p class="state-desc">${isSavedView ? "Bấm nút Lưu trên các bài viết hay để dễ dàng xem lại sau nhé!" : isSearchView ? "Thử đổi từ khóa ngắn hơn hoặc chuyển sang mục Tất cả." : "Hãy là người đầu tiên đặt câu hỏi hoặc chia sẻ kiến thức Tin học nhé!"}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:4px;">
            ${state.category !== "ALL" && !isSavedView ? `<button type="button" class="btn btn-secondary btn-sm" data-nav-cat="ALL">Xem tất cả bài viết</button>` : ""}
            <button type="button" class="btn btn-primary btn-sm" data-open-create>+ Đăng bài mới</button>
          </div>
        </div>
      `;
    } else {
      listBody = state.posts.map(renderPostCard).join("");
      if (state.hasMore) {
        listBody += `
          <div class="load-more-wrap">
            <button type="button" class="btn btn-secondary" id="btnLoadMore" ${state.loadingMore ? "disabled" : ""}>
              ${state.loadingMore ? "Đang tải thêm..." : "Tải thêm bài viết ↓"}
            </button>
          </div>
        `;
      }
    }

    return `
      <form class="mobile-search-wrap" id="mobileSearchForm" role="search">
        <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>
        </svg>
        <input type="search" id="mobileSearchInput" value="${escapeHTML(state.searchQuery)}" placeholder="Tìm bài viết, từ khóa..." aria-label="Tìm kiếm bài viết trên điện thoại">
        ${state.searchQuery ? `<button type="button" class="search-clear-btn" data-clear-search aria-label="Xóa từ khóa">✕</button>` : ""}
      </form>

      ${renderAuthNoticeBanner()}

      <section class="feed-hero">
        <div class="feed-hero-text">
          <h1>${escapeHTML(heroTitle)}</h1>
          <p>${escapeHTML(heroDesc)}</p>
        </div>
        <div class="feed-hero-actions">
          <button type="button" class="btn btn-hero-white btn-sm" data-open-create>+ Đặt câu hỏi / Thảo luận</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btnRefreshFeed" style="background:rgba(255,255,255,0.18);color:#fff;border-color:rgba(255,255,255,0.35);">↻ Làm mới</button>
        </div>
      </section>

      <div class="tablet-stats-strip">
        <div class="stat-box"><div class="stat-value">${s.total_posts || 0}</div><div class="stat-label">Bài viết</div></div>
        <div class="stat-box"><div class="stat-value">${s.total_replies || 0}</div><div class="stat-label">Bình luận</div></div>
        <div class="stat-box"><div class="stat-value">${s.solved_count || 0}</div><div class="stat-label">Đã giải đáp</div></div>
        <div class="stat-box"><div class="stat-value">${(s.counts_by_grade && s.counts_by_grade.Chung) || 0}</div><div class="stat-label">Thảo luận chung</div></div>
      </div>

      <div class="feed-toolbar">
        ${gradeQuickChips}
        <select class="sort-select" id="feedSortSelect" aria-label="Sắp xếp bài viết">
          <option value="newest" ${state.sort === "newest" ? "selected" : ""}>🕒 Mới nhất</option>
          <option value="likes" ${state.sort === "likes" ? "selected" : ""}>❤️ Nhiều lượt thích</option>
          <option value="replies" ${state.sort === "replies" ? "selected" : ""}>💬 Nhiều bình luận</option>
        </select>
      </div>

      <div class="post-list">${listBody}</div>
    `;
  }

  function renderReplyCard(reply, post, isChild) {
    const rid = getReplyId(reply);
    const pid = getPostId(post);
    const accepted = isReplyAccepted(reply);
    const mine = isReplyAuthor(reply);
    const postOwner = isPostAuthor(post);
    const parentIdForReply = isChild ? (reply.parent_reply_id || rid) : rid;

    return `
      <div class="reply-card ${accepted ? "is-accepted" : ""} ${isChild ? "is-child" : ""}" data-reply-id="${escapeHTML(rid)}">
        <div class="post-header" style="margin-bottom:0;">
          <div class="post-author-row">
            ${renderAvatar(reply.avatar, isChild ? 30 : 34)}
            <div class="post-author-meta">
              <div class="post-author-line">
                <span class="post-author-name" style="font-size:13px;">${escapeHTML(reply.fullname || reply.username || "Học sinh")}</span>
                ${reply.classname ? `<span class="badge badge-class">Lớp ${escapeHTML(reply.classname)}</span>` : ""}
                ${accepted ? `<span class="badge badge-accepted">✅ Câu trả lời được chấp nhận</span>` : ""}
              </div>
              <span class="post-time">${escapeHTML(formatRelativeOrDate(reply.created_at))}</span>
            </div>
          </div>
        </div>

        ${state.editingReplyId === rid ? `
          <div class="reply-composer">
            <textarea class="textarea" id="editReplyTextarea" style="min-height:80px;">${escapeHTML(reply.content || "")}</textarea>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
              <button type="button" class="btn btn-secondary btn-sm" id="btnCancelEditReply">Hủy</button>
              <button type="button" class="btn btn-primary btn-sm" data-save-edit-reply="${escapeHTML(rid)}">Lưu bình luận</button>
            </div>
          </div>
        ` : `<div class="reply-body">${renderRichText(reply.content || "")}</div>`}

        <div class="reply-actions">
          <button type="button" class="action-btn" data-reply-to="${escapeHTML(rid)}" data-parent-id="${escapeHTML(parentIdForReply)}" data-author="${escapeHTML(reply.fullname || reply.username)}">↩ Trả lời</button>
          ${postOwner && !isChild ? `
            <button type="button" class="action-btn ${accepted ? "is-following" : ""}" data-accept-reply="${escapeHTML(rid)}" data-post-id="${escapeHTML(pid)}">
              ${accepted ? "✅ Đã chấp nhận" : "✓ Chấp nhận câu trả lời"}
            </button>
          ` : ""}
          ${mine ? `
            <button type="button" class="action-btn" data-edit-reply="${escapeHTML(rid)}">✏️ Sửa</button>
            <button type="button" class="action-btn" data-delete-reply="${escapeHTML(rid)}">🗑️ Xóa</button>
          ` : ""}
          <button type="button" class="action-btn" data-report-type="reply" data-report-id="${escapeHTML(rid)}">🚩 Báo cáo</button>
        </div>
      </div>
    `;
  }

  function renderDetailView() {
    const post = state.activePost || state.posts.find((p) => getPostId(p) === state.activePostId);
    if (!post) {
      return `
        <div class="state-box">
          <div class="state-icon">📄</div>
          <h3 class="state-title">Không tìm thấy bài viết</h3>
          <p class="state-desc">Bài viết có thể đã bị xóa hoặc chưa được tải.</p>
          <button type="button" class="btn btn-primary btn-sm" data-back-feed>← Quay lại bảng tin</button>
        </div>
      `;
    }

    const id = getPostId(post);
    const catId = getCategoryIdForPost(post);
    const cat = CATEGORY_MAP[catId] || CATEGORY_MAP.general;
    const pinned = isPostPinned(post);
    const likes = getPostLikes(post);
    const liked = isPostLiked(post);
    const saved = isPostBookmarked(post);
    const followed = isPostFollowed(post);
    const imgSrc = getPostImage(post);
    const mine = isPostAuthor(post);
    const replies = getPostRepliesList(post);

    // Nhóm bình luận 1 tầng lồng
    const topLevel = [];
    const childMap = Object.create(null);
    const topIds = new Set();
    replies.forEach((r) => {
      if (!r.parent_reply_id) {
        topLevel.push(r);
        topIds.add(getReplyId(r));
      }
    });
    replies.forEach((r) => {
      if (r.parent_reply_id) {
        const key = topIds.has(String(r.parent_reply_id)) ? String(r.parent_reply_id) : null;
        if (key) {
          if (!childMap[key]) childMap[key] = [];
          childMap[key].push(r);
        } else {
          topLevel.push(r);
        }
      }
    });

    const repliesHTML = topLevel.length === 0
      ? `<div class="state-box" style="padding:20px;"><p class="state-desc">Chưa có bình luận nào. Hãy chia sẻ câu trả lời của em nhé!</p></div>`
      : topLevel.map((r) => {
        const children = childMap[getReplyId(r)] || [];
        return `
          <div>
            ${renderReplyCard(r, post, false)}
            ${children.length ? `<div class="reply-children" style="margin-top:8px;">${children.map((c) => renderReplyCard(c, post, true)).join("")}</div>` : ""}
          </div>
        `;
      }).join("");

    const replyingBanner = state.replyingTo ? `
      <div class="alert-banner alert-info" style="padding:8px 12px;">
        <span>↩ Đang trả lời <strong>${escapeHTML(state.replyingTo.authorName)}</strong></span>
        <button type="button" class="btn btn-ghost btn-sm" id="btnCancelReplyTo">Hủy</button>
      </div>
    ` : "";

    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-secondary btn-sm" data-back-feed>← Quay lại danh sách</button>
        <button type="button" class="btn btn-ghost btn-sm" id="btnRefreshDetail">↻ Làm mới</button>
      </div>

      ${renderAuthNoticeBanner()}

      <article class="post-card ${pinned ? "is-pinned" : ""}">
        <div class="post-header">
          <div class="post-author-row">
            ${renderAvatar(post.avatar, 44)}
            <div class="post-author-meta">
              <div class="post-author-line">
                <span class="post-author-name">${escapeHTML(post.fullname || post.username)}</span>
                ${post.classname ? `<span class="badge badge-class">Lớp ${escapeHTML(post.classname)}</span>` : ""}
              </div>
              <span class="post-time">${escapeHTML(formatRelativeOrDate(post.created_at))}</span>
            </div>
          </div>
          <div class="post-badges">
            ${pinned ? `<span class="badge badge-pin">📌 Ghim</span>` : ""}
            <span class="badge ${post.post_type === "discussion" ? "badge-discussion" : "badge-question"}">${post.post_type === "discussion" ? "Thảo luận" : "Hỏi đáp"}</span>
            <span class="badge ${getGradeBadgeClass(post.grade)}">${escapeHTML(cat.label)}</span>
          </div>
        </div>

        <h1 class="post-title" style="font-size:20px;">${escapeHTML(post.title)}</h1>

        <div class="post-full-content">${renderRichText(post.content)}</div>

        ${imgSrc ? `
          <div class="post-thumb-wrap" data-lightbox-src="${escapeHTML(imgSrc)}" data-lightbox-alt="${escapeHTML(post.title)}" style="max-height:460px;">
            <img src="${escapeHTML(imgSrc)}" alt="${escapeHTML(post.title || "Ảnh bài viết")}" style="max-height:460px;">
          </div>
        ` : ""}

        <div class="post-footer">
          <div class="action-group">
            <button type="button" class="action-btn ${liked ? "is-liked" : ""}" data-toggle-like="${escapeHTML(id)}">
              <span>${liked ? "❤️" : "🤍"}</span><span>Thích (${likes})</span>
            </button>
            <button type="button" class="action-btn ${saved ? "is-saved" : ""}" data-toggle-bookmark="${escapeHTML(id)}">
              <span>${saved ? "🔖" : "📑"}</span><span>${saved ? "Đã lưu" : "Lưu"}</span>
            </button>
            <button type="button" class="action-btn ${followed ? "is-following" : ""}" data-toggle-follow="${escapeHTML(id)}">
              <span>${followed ? "🔔" : "🔕"}</span><span>${followed ? "Đang theo dõi" : "Theo dõi"}</span>
            </button>
          </div>
          <div class="action-group">
            ${mine ? `
              <button type="button" class="action-btn" data-edit-post="${escapeHTML(id)}">✏️ Sửa bài</button>
              <button type="button" class="action-btn" data-delete-post="${escapeHTML(id)}">🗑️ Xóa bài</button>
            ` : ""}
            <button type="button" class="action-btn" data-report-type="post" data-report-id="${escapeHTML(id)}">🚩 Báo cáo</button>
          </div>
        </div>
      </article>

      <section class="card replies-section">
        <h2 style="margin:0;font-size:16px;font-weight:800;">💬 Bình luận (${replies.length})</h2>
        ${hasValidToken() ? `
          <form class="reply-composer" id="newReplyForm">
            ${replyingBanner}
            <textarea class="textarea" id="newReplyInput" placeholder="Viết bình luận hoặc lời giải của em (hỗ trợ \`code\` và **in đậm**)..." style="min-height:90px;"></textarea>
            <div style="display:flex;justify-content:flex-end;">
              <button type="submit" class="btn btn-primary btn-sm" id="btnSubmitReply">Gửi bình luận →</button>
            </div>
          </form>
        ` : `<div class="muted-text">Đăng nhập tài khoản để gửi bình luận và trả lời câu hỏi này.</div>`}
        ${repliesHTML}
      </section>
    `;
  }

  function renderNotificationsView() {
    if (!hasValidToken()) {
      return `
        <div class="state-box">
          <div class="state-icon">🔔</div>
          <h3 class="state-title">Đăng nhập để xem thông báo</h3>
          <p class="state-desc">Hệ thống sẽ báo cho em khi có bạn trả lời câu hỏi hoặc chấp nhận lời giải.</p>
          <a class="btn btn-primary btn-sm" href="${LOGIN_URL}" target="_blank" rel="noopener noreferrer">Đăng nhập ngay</a>
        </div>
      `;
    }

    let body = "";
    if (state.loadingNotifications) {
      body = renderSkeletonCards(3);
    } else if (state.notifError) {
      body = `<div class="state-box"><p class="state-desc">${escapeHTML(state.notifError)}</p><button type="button" class="btn btn-primary btn-sm" id="btnRetryNotif">Thử lại</button></div>`;
    } else if (state.notifications.length === 0) {
      body = `<div class="state-box"><div class="state-icon">🎉</div><h3 class="state-title">Chưa có thông báo mới</h3><p class="state-desc">Mọi cập nhật tương tác của em sẽ xuất hiện tại đây.</p></div>`;
    } else {
      body = `<div class="notif-list">` + state.notifications.map((n) => {
        const nid = String(n.id || n.notification_id || "");
        const unread = !n.is_read && !n.read;
        const pid = String(n.post_id || n.target_id || "");
        return `
          <button type="button" class="notif-item ${unread ? "is-unread" : ""}" data-open-notif="${escapeHTML(nid)}" data-notif-post="${escapeHTML(pid)}">
            <div style="min-width:0;flex:1;">
              <div style="font-size:13.5px;font-weight:${unread ? "800" : "600"};color:var(--text-primary);">${escapeHTML(n.message || n.content || n.title || "Thông báo mới")}</div>
              <div class="post-time" style="margin-top:3px;">${escapeHTML(formatRelativeOrDate(n.created_at))}</div>
            </div>
            ${unread ? `<span class="notif-unread-dot" aria-label="Chưa đọc"></span>` : ""}
          </button>
        `;
      }).join("") + `</div>`;
    }

    return `
      <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div>
          <h1 style="margin:0;font-size:19px;font-weight:900;">🔔 Thông báo</h1>
          <div class="muted-text">${state.unreadNotifications > 0 ? `Có ${state.unreadNotifications} thông báo chưa đọc.` : "Em đã đọc tất cả thông báo."}</div>
        </div>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-secondary btn-sm" id="btnRefreshNotif">↻ Làm mới</button>
          <button type="button" class="btn btn-primary btn-sm" id="btnMarkAllRead" ${state.unreadNotifications === 0 ? "disabled" : ""}>Đánh dấu tất cả đã đọc</button>
        </div>
      </div>
      ${body}
    `;
  }

  function renderProfileView() {
    if (!hasValidToken()) {
      return `
        <div class="state-box">
          <div class="state-icon">👤</div>
          <h3 class="state-title">Đăng nhập để xem trang cá nhân</h3>
          <p class="state-desc">Tại đây em có thể đổi ảnh đại diện (24 avatar), cập nhật họ tên/lớp và quản lý bài viết.</p>
          <a class="btn btn-primary btn-sm" href="${LOGIN_URL}" target="_blank" rel="noopener noreferrer">Đăng nhập ngay</a>
        </div>
      `;
    }
    if (state.loadingProfile) return renderSkeletonCards(2);
    if (state.profileError) {
      return `<div class="state-box"><p class="state-desc">${escapeHTML(state.profileError)}</p><button type="button" class="btn btn-primary btn-sm" id="btnRetryProfile">Thử lại</button></div>`;
    }

    const data = state.profileData || {};
    const profile = data.profile || state.user || {};
    const myPosts = Array.isArray(data.my_posts) ? data.my_posts : [];
    const myReplies = Array.isArray(data.my_replies) ? data.my_replies : [];
    const savedPosts = Array.isArray(data.saved_posts) ? data.saved_posts : [];

    let tabContent = "";
    if (state.profileTab === "my_posts") {
      tabContent = myPosts.length ? `<div class="post-list">${myPosts.map(renderPostCard).join("")}</div>` : `<div class="state-box"><p class="state-desc">Em chưa đăng bài viết nào.</p></div>`;
    } else if (state.profileTab === "saved_posts") {
      tabContent = savedPosts.length ? `<div class="post-list">${savedPosts.map(renderPostCard).join("")}</div>` : `<div class="state-box"><p class="state-desc">Em chưa lưu bài viết nào.</p></div>`;
    } else {
      tabContent = myReplies.length ? `<div class="replies-section">${myReplies.map((r) => `
        <div class="reply-card">
          <div class="post-time">${escapeHTML(formatRelativeOrDate(r.created_at))} ${r.post_title ? `• Bài: <strong>${escapeHTML(r.post_title)}</strong>` : ""}</div>
          <div class="reply-body">${renderRichText(r.content || "")}</div>
          ${r.post_id ? `<button type="button" class="btn btn-ghost btn-sm" style="align-self:flex-start;" data-open-post="${escapeHTML(r.post_id)}">Mở bài viết →</button>` : ""}
        </div>
      `).join("")}</div>` : `<div class="state-box"><p class="state-desc">Em chưa viết bình luận nào.</p></div>`;
    }

    return `
      <div class="card">
        <div class="profile-header">
          <div class="profile-avatar-wrap">
            ${renderAvatar(profile.avatar || state.user.avatar, 78)}
          </div>
          <div class="profile-info">
            <h1 class="profile-name">${escapeHTML(profile.fullname || state.user.fullname)}</h1>
            <div class="muted-text">Lớp ${escapeHTML(profile.classname || state.user.classname || "—")} • @${escapeHTML(profile.username || state.user.username)}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
              <button type="button" class="btn btn-primary btn-sm" id="btnPickAvatar">🎨 Đổi avatar</button>
              <button type="button" class="btn btn-secondary btn-sm" id="btnEditProfileInfo">✏️ Cập nhật thông tin</button>
              <button type="button" class="btn btn-danger-soft btn-sm" id="btnProfileLogout">Đăng xuất</button>
            </div>
          </div>
        </div>
        <div class="profile-stats-row">
          <div class="stat-box"><div class="stat-value">${myPosts.length}</div><div class="stat-label">Bài đã đăng</div></div>
          <div class="stat-box"><div class="stat-value">${myReplies.length}</div><div class="stat-label">Bình luận</div></div>
          <div class="stat-box"><div class="stat-value">${savedPosts.length}</div><div class="stat-label">Bài đã lưu</div></div>
        </div>
      </div>

      <div class="tabs-bar">
        <button type="button" class="tab-btn ${state.profileTab === "my_posts" ? "is-active" : ""}" data-profile-tab="my_posts">Bài đã đăng (${myPosts.length})</button>
        <button type="button" class="tab-btn ${state.profileTab === "my_replies" ? "is-active" : ""}" data-profile-tab="my_replies">Bình luận (${myReplies.length})</button>
        <button type="button" class="tab-btn ${state.profileTab === "saved_posts" ? "is-active" : ""}" data-profile-tab="saved_posts">Bài đã lưu (${savedPosts.length})</button>
      </div>

      ${tabContent}
    `;
  }

  function renderAdminView() {
    if (!state.adminSession || !state.adminSession.token) {
      state.view = "feed";
      return renderFeedView();
    }
    if (state.loadingAdmin) return renderSkeletonCards(3);
    if (state.adminError) {
      return `<div class="state-box"><p class="state-desc">${escapeHTML(state.adminError)}</p><button type="button" class="btn btn-primary btn-sm" id="btnRetryAdmin">Tải lại</button></div>`;
    }

    const d = state.adminData || {};
    const sum = d.summary || {};
    const users = Array.isArray(d.users) ? d.users : [];
    const posts = Array.isArray(d.posts) ? d.posts : [];
    const replies = Array.isArray(d.replies) ? d.replies : [];
    const reports = Array.isArray(d.reports) ? d.reports : [];
    const logs = Array.isArray(d.recent_logs) ? d.recent_logs : [];

    let tabBody = "";
    if (state.adminTab === "overview") {
      tabBody = `
        <div class="admin-kpi-grid">
          <div class="stat-box"><div class="stat-value">${sum.total_users ?? users.length}</div><div class="stat-label">Tài khoản</div></div>
          <div class="stat-box"><div class="stat-value">${sum.total_posts ?? posts.length}</div><div class="stat-label">Bài viết</div></div>
          <div class="stat-box"><div class="stat-value">${sum.total_replies ?? replies.length}</div><div class="stat-label">Bình luận</div></div>
          <div class="stat-box"><div class="stat-value">${sum.open_reports ?? reports.filter((r) => String(r.status || "").toLowerCase() !== "resolved").length}</div><div class="stat-label">Báo cáo chờ</div></div>
        </div>
        <div class="card">
          <h3 class="widget-title">🧾 Nhật ký hoạt động gần đây</h3>
          ${logs.length ? `<div class="table-scroll"><table class="admin-table"><thead><tr><th>Thời gian</th><th>Người thực hiện</th><th>Hành động</th><th>Chi tiết</th></tr></thead><tbody>${logs.map((l) => `
            <tr>
              <td>${escapeHTML(formatRelativeOrDate(l.created_at || l.timestamp))}</td>
              <td>${escapeHTML(l.actor || l.admin || l.username || "—")}</td>
              <td><strong>${escapeHTML(l.action || "—")}</strong></td>
              <td>${escapeHTML(l.detail || l.target_id || "—")}</td>
            </tr>`).join("")}</tbody></table></div>` : `<div class="muted-text">Chưa có nhật ký nào.</div>`}
        </div>
      `;
    } else if (state.adminTab === "posts") {
      const q = state.adminPostSearch.trim().toLowerCase();
      const filtered = q ? posts.filter((p) => `${p.title} ${p.fullname} ${p.username} ${p.classname}`.toLowerCase().includes(q)) : posts;
      tabBody = `
        <div class="card" style="display:flex;flex-direction:column;gap:10px;">
          <input class="input" id="adminPostSearchInput" value="${escapeHTML(state.adminPostSearch)}" placeholder="Tìm bài viết theo tiêu đề, tên, lớp...">
          <div class="table-scroll">
            <table class="admin-table">
              <thead><tr><th>Tiêu đề</th><th>Tác giả</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
              <tbody>
                ${filtered.map((p) => {
                  const pid = getPostId(p);
                  const pinned = isPostPinned(p);
                  const hidden = isPostHidden(p);
                  return `
                    <tr>
                      <td><strong>${escapeHTML(p.title)}</strong><div class="muted-text">${escapeHTML(formatRelativeOrDate(p.created_at))}</div></td>
                      <td>${escapeHTML(p.fullname || p.username)}<div class="muted-text">${escapeHTML(p.classname || "")}</div></td>
                      <td>
                        ${pinned ? `<span class="badge badge-pin">Ghim</span> ` : ""}
                        ${hidden ? `<span class="badge badge-hidden">Đã ẩn</span>` : `<span class="badge badge-accepted">Hiển thị</span>`}
                      </td>
                      <td>
                        <div class="admin-actions-cell">
                          <button type="button" class="btn btn-secondary btn-sm" data-admin-action="${pinned ? "unpin_post" : "pin_post"}" data-target-id="${escapeHTML(pid)}">${pinned ? "Bỏ ghim" : "Ghim"}</button>
                          <button type="button" class="btn btn-secondary btn-sm" data-admin-action="${hidden ? "restore_post" : "hide_post"}" data-target-id="${escapeHTML(pid)}">${hidden ? "Khôi phục" : "Ẩn"}</button>
                          <button type="button" class="btn btn-danger-soft btn-sm" data-admin-action="delete_post" data-target-id="${escapeHTML(pid)}">Xóa</button>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join("") || `<tr><td colspan="4" class="muted-text">Không có bài viết phù hợp.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (state.adminTab === "replies") {
      tabBody = `
        <div class="card">
          <div class="table-scroll">
            <table class="admin-table">
              <thead><tr><th>Nội dung bình luận</th><th>Tác giả</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
              <tbody>
                ${replies.map((r) => {
                  const rid = getReplyId(r);
                  const hidden = isReplyHidden(r);
                  return `
                    <tr>
                      <td>${escapeHTML(String(r.content || "").slice(0, 140))}<div class="muted-text">Bài ID: ${escapeHTML(r.post_id || "")}</div></td>
                      <td>${escapeHTML(r.fullname || r.username)}<div class="muted-text">${escapeHTML(r.classname || "")}</div></td>
                      <td>${hidden ? `<span class="badge badge-hidden">Đã ẩn</span>` : `<span class="badge badge-accepted">Hiển thị</span>`}</td>
                      <td>
                        <div class="admin-actions-cell">
                          <button type="button" class="btn btn-secondary btn-sm" data-admin-action="${hidden ? "restore_reply" : "hide_reply"}" data-target-id="${escapeHTML(rid)}">${hidden ? "Khôi phục" : "Ẩn"}</button>
                          <button type="button" class="btn btn-danger-soft btn-sm" data-admin-action="delete_reply" data-target-id="${escapeHTML(rid)}">Xóa</button>
                        </div>
                      </td>
                    </tr>
                  `;
                }).join("") || `<tr><td colspan="4" class="muted-text">Chưa có bình luận nào.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (state.adminTab === "users") {
      const q = state.adminUserSearch.trim().toLowerCase();
      const filtered = q ? users.filter((u) => `${u.username} ${u.fullname} ${u.classname}`.toLowerCase().includes(q)) : users;
      tabBody = `
        <div class="card" style="display:flex;flex-direction:column;gap:10px;">
          <input class="input" id="adminUserSearchInput" value="${escapeHTML(state.adminUserSearch)}" placeholder="Tìm học sinh theo tên, lớp, username...">
          <div class="table-scroll">
            <table class="admin-table">
              <thead><tr><th>Tài khoản</th><th>Họ tên</th><th>Lớp</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
              <tbody>
                ${filtered.map((u) => {
                  const locked = Boolean(u.is_locked || u.locked || String(u.status || "").toLowerCase() === "locked");
                  return `
                    <tr>
                      <td><strong>@${escapeHTML(u.username)}</strong></td>
                      <td>${escapeHTML(u.fullname || "")}</td>
                      <td>${escapeHTML(u.classname || "")}</td>
                      <td>${locked ? `<span class="badge badge-hidden">Đã khóa</span>` : `<span class="badge badge-accepted">Hoạt động</span>`}</td>
                      <td>
                        <button type="button" class="btn ${locked ? "btn-success-soft" : "btn-danger-soft"} btn-sm" data-admin-action="${locked ? "unlock_user" : "lock_user"}" data-target-id="${escapeHTML(u.username)}">${locked ? "Mở khóa" : "Khóa"}</button>
                      </td>
                    </tr>
                  `;
                }).join("") || `<tr><td colspan="5" class="muted-text">Không tìm thấy tài khoản nào.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      tabBody = `
        <div class="card">
          <div class="table-scroll">
            <table class="admin-table">
              <thead><tr><th>Loại / ID</th><th>Lý do</th><th>Người báo cáo</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
              <tbody>
                ${reports.map((r) => {
                  const repId = String(r.id || r.report_id || "");
                  const resolved = String(r.status || "").toLowerCase() === "resolved" || Boolean(r.resolved);
                  return `
                    <tr>
                      <td><strong>${escapeHTML(r.target_type || "—")}</strong><div class="muted-text">${escapeHTML(r.target_id || "")}</div></td>
                      <td>${escapeHTML(r.reason || "")}</td>
                      <td>${escapeHTML(r.reporter || r.username || "—")}</td>
                      <td>${resolved ? `<span class="badge badge-accepted">Đã xử lý</span>` : `<span class="badge badge-pin">Chờ xử lý</span>`}</td>
                      <td>
                        ${resolved ? `<span class="muted-text">Hoàn tất</span>` : `
                          <div class="admin-actions-cell">
                            <button type="button" class="btn btn-secondary btn-sm" data-admin-action="resolve_report" data-target-id="${escapeHTML(repId)}" data-hide-target="false">Xử lý</button>
                            <button type="button" class="btn btn-danger-soft btn-sm" data-admin-action="resolve_report" data-target-id="${escapeHTML(repId)}" data-hide-target="true">Xử lý &amp; Ẩn</button>
                          </div>
                        `}
                      </td>
                    </tr>
                  `;
                }).join("") || `<tr><td colspan="5" class="muted-text">Chưa có báo cáo vi phạm nào.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    return `
      <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div>
          <h1 style="margin:0;font-size:19px;font-weight:900;">🛡️ Bảng quản trị diễn đàn</h1>
          <div class="muted-text">Đăng nhập: <strong>${escapeHTML(state.adminSession.username || "Admin")}</strong></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="btnRefreshAdmin">↻ Làm mới</button>
          <button type="button" class="btn btn-secondary btn-sm" data-back-feed>← Về diễn đàn</button>
          <button type="button" class="btn btn-danger-soft btn-sm" id="btnAdminLogout">Thoát quản trị</button>
        </div>
      </div>

      <div class="tabs-bar">
        <button type="button" class="tab-btn ${state.adminTab === "overview" ? "is-active" : ""}" data-admin-tab="overview">Tổng quan</button>
        <button type="button" class="tab-btn ${state.adminTab === "posts" ? "is-active" : ""}" data-admin-tab="posts">Bài viết (${posts.length})</button>
        <button type="button" class="tab-btn ${state.adminTab === "replies" ? "is-active" : ""}" data-admin-tab="replies">Bình luận (${replies.length})</button>
        <button type="button" class="tab-btn ${state.adminTab === "users" ? "is-active" : ""}" data-admin-tab="users">Tài khoản (${users.length})</button>
        <button type="button" class="tab-btn ${state.adminTab === "reports" ? "is-active" : ""}" data-admin-tab="reports">Báo cáo (${reports.length})</button>
      </div>

      ${tabBody}
    `;
  }

  function renderMain() {
    const main = document.getElementById("mainContent");
    if (!main) return;
    if (state.view === "detail") main.innerHTML = renderDetailView();
    else if (state.view === "notifications") main.innerHTML = renderNotificationsView();
    else if (state.view === "profile") main.innerHTML = renderProfileView();
    else if (state.view === "admin") main.innerHTML = renderAdminView();
    else main.innerHTML = renderFeedView();
  }

  function renderAll() {
    renderTopbar();
    renderLeftSidebar();
    renderRightSidebar();
    renderMain();
  }

  /* ===================================================================
     MODAL TẠO / SỬA BÀI VIẾT
     =================================================================== */
  function openPostModal(editPost) {
    if (!requireAuth(editPost ? "sửa bài viết" : "đăng bài mới")) return;

    const isEdit = Boolean(editPost);
    const defaultCatId = isEdit
      ? getCategoryIdForPost(editPost)
      : (state.category !== "ALL" ? state.category : (state.detectedGrade ? "grade-" + state.detectedGrade : "general"));
    let postType = isEdit ? (editPost.post_type === "discussion" ? "discussion" : "question") : "question";
    let activeTab = "write";
    let imageBase64 = "";
    let imageMetaText = "";
    const clientRequestId = isEdit ? "" : generateRequestId();

    const root = document.getElementById("modalRoot");
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", isEdit ? "Sửa bài viết" : "Đăng bài viết mới");

    const catOptions = CATEGORIES.filter((c) => c.id !== "ALL").map((c) => `
      <option value="${c.id}" ${c.id === defaultCatId ? "selected" : ""}>${escapeHTML(c.emoji + " " + c.label)}</option>
    `).join("");

    overlay.innerHTML = `
      <div class="modal-dialog modal-lg">
        <div class="modal-header">
          <h2 class="modal-title">${isEdit ? "✏️ Chỉnh sửa bài viết" : "✍️ Đăng bài viết mới"}</h2>
          <button type="button" class="icon-btn" data-close aria-label="Đóng">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="modal-body">
          <div class="form-row-2">
            <div class="form-group">
              <span class="form-label">Loại bài viết</span>
              <div class="segmented">
                <button type="button" class="seg-btn ${postType === "question" ? "is-active" : ""}" data-post-type="question">❓ Hỏi đáp</button>
                <button type="button" class="seg-btn ${postType === "discussion" ? "is-active" : ""}" data-post-type="discussion">💬 Thảo luận</button>
              </div>
            </div>
            <div class="form-group">
              <label class="form-label" for="pmCategory">Chuyên mục</label>
              <select class="select" id="pmCategory">${catOptions}</select>
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="pmTitle">Tiêu đề</label>
            <input type="text" class="input" id="pmTitle" maxlength="180" value="${escapeHTML(isEdit ? editPost.title : "")}" placeholder="VD: Cách dùng vòng lặp for trong Python lớp 8...">
          </div>

          <div class="tabs-bar" style="padding-bottom:6px;">
            <button type="button" class="tab-btn is-active" data-pm-tab="write">Soạn thảo</button>
            <button type="button" class="tab-btn" data-pm-tab="preview">Xem trước</button>
          </div>

          <div id="pmWritePane" class="form-group">
            <textarea class="textarea" id="pmContent" style="min-height:150px;" placeholder="Mô tả chi tiết câu hỏi hoặc nội dung thảo luận (hỗ trợ **in đậm**, \`code ngắn\`, hoặc \`\`\`khối mã\`\`\`)...">${escapeHTML(isEdit ? editPost.content : "")}</textarea>
          </div>

          <div id="pmPreviewPane" class="preview-box hidden"></div>

          ${!isEdit ? `
            <div class="form-group">
              <span class="form-label">Ảnh đính kèm (tự nén &lt; 1.2MB)</span>
              <div class="upload-zone">
                <input type="file" id="pmImageInput" accept="image/*" style="max-width:100%;">
                <span class="muted-text" id="pmImageInfo">Chưa chọn ảnh</span>
              </div>
              <div id="pmImagePreview" class="upload-preview hidden"></div>
            </div>
          ` : ""}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close>Hủy</button>
          <button type="button" class="btn btn-primary" id="pmSubmitBtn">${isEdit ? "Lưu thay đổi" : "Đăng bài ngay →"}</button>
        </div>
      </div>
    `;

    function close() {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
    }
    function onKey(e) {
      if (e.key === "Escape") close();
    }

    function updatePreview() {
      const box = overlay.querySelector("#pmPreviewPane");
      const title = overlay.querySelector("#pmTitle").value.trim();
      const content = overlay.querySelector("#pmContent").value.trim();
      box.innerHTML = `
        <h3 style="margin:0 0 8px;font-size:17px;font-weight:800;">${escapeHTML(title || "(Chưa có tiêu đề)")}</h3>
        <div class="post-full-content">${content ? renderRichText(content) : `<p class="muted-text">(Chưa có nội dung)</p>`}</div>
        ${imageBase64 ? `<img src="${escapeHTML(imageBase64)}" alt="Ảnh xem trước" style="margin-top:10px;max-height:240px;border-radius:10px;">` : ""}
      `;
    }

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay || e.target.closest("[data-close]")) {
        close();
        return;
      }
      const typeBtn = e.target.closest("[data-post-type]");
      if (typeBtn) {
        postType = typeBtn.getAttribute("data-post-type");
        overlay.querySelectorAll("[data-post-type]").forEach((b) => b.classList.toggle("is-active", b === typeBtn));
        return;
      }
      const tabBtn = e.target.closest("[data-pm-tab]");
      if (tabBtn) {
        activeTab = tabBtn.getAttribute("data-pm-tab");
        overlay.querySelectorAll("[data-pm-tab]").forEach((b) => b.classList.toggle("is-active", b === tabBtn));
        overlay.querySelector("#pmWritePane").classList.toggle("hidden", activeTab !== "write");
        overlay.querySelector("#pmPreviewPane").classList.toggle("hidden", activeTab !== "preview");
        if (activeTab === "preview") updatePreview();
        return;
      }
      if (e.target.closest("#pmRemoveImg")) {
        imageBase64 = "";
        imageMetaText = "";
        const inp = overlay.querySelector("#pmImageInput");
        if (inp) inp.value = "";
        overlay.querySelector("#pmImageInfo").textContent = "Chưa chọn ảnh";
        const pv = overlay.querySelector("#pmImagePreview");
        pv.classList.add("hidden");
        pv.innerHTML = "";
      }
    });

    const imgInput = overlay.querySelector("#pmImageInput");
    if (imgInput) {
      imgInput.addEventListener("change", async () => {
        const file = imgInput.files && imgInput.files[0];
        if (!file) return;
        const info = overlay.querySelector("#pmImageInfo");
        const pv = overlay.querySelector("#pmImagePreview");
        info.textContent = "Đang nén ảnh...";
        try {
          const res = await compressImageFile(file);
          imageBase64 = res.dataUrl;
          imageMetaText = `Đã nén: ${Math.round(res.bytes / 1024)} KB`;
          info.textContent = imageMetaText;
          pv.classList.remove("hidden");
          pv.innerHTML = `
            <img src="${escapeHTML(imageBase64)}" alt="Ảnh đính kèm">
            <button type="button" class="btn btn-danger-soft btn-sm" id="pmRemoveImg" style="position:absolute;top:8px;right:8px;">Xóa ảnh</button>
          `;
        } catch (err) {
          imageBase64 = "";
          imgInput.value = "";
          info.textContent = err.message || "Lỗi chọn ảnh.";
          pv.classList.add("hidden");
          showToast(err.message || "Không nén được ảnh.", "error");
        }
      });
    }

    const submitBtn = overlay.querySelector("#pmSubmitBtn");
    submitBtn.addEventListener("click", async () => {
      const catId = overlay.querySelector("#pmCategory").value;
      const cat = CATEGORY_MAP[catId] || CATEGORY_MAP.general;
      const title = overlay.querySelector("#pmTitle").value.trim();
      const content = overlay.querySelector("#pmContent").value.trim();

      if (!title || !content) {
        showToast("Vui lòng nhập đầy đủ Tiêu đề và Nội dung.", "warning");
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = isEdit ? "Đang lưu..." : "Đang đăng...";

      try {
        const payload = isEdit
          ? {
            action: "edit_post",
            token: state.user.token,
            post_id: getPostId(editPost),
            title,
            content,
            grade: cat.grade,
            category: cat.id
          }
          : {
            action: "create_post",
            token: state.user.token,
            grade: cat.grade,
            category: cat.id,
            post_type: postType,
            title,
            content,
            image_base64: imageBase64,
            client_request_id: clientRequestId
          };

        const data = await apiCall(payload);
        if (data && data.status === "success") {
          showToast(isEdit ? "Đã cập nhật bài viết!" : "Đăng bài thành công!", "success");
          close();
          if (!isEdit && state.view !== "feed") state.view = "feed";
          await loadForum({ reset: true });
        } else {
          showToast((data && data.message) || "Không thể lưu bài viết.", "error");
          submitBtn.disabled = false;
          submitBtn.textContent = isEdit ? "Lưu thay đổi" : "Đăng bài ngay →";
        }
      } catch (err) {
        showToast("Lỗi kết nối máy chủ, em thử lại nhé!", "error");
        submitBtn.disabled = false;
        submitBtn.textContent = isEdit ? "Lưu thay đổi" : "Đăng bài ngay →";
      }
    });

    document.addEventListener("keydown", onKey);
    root.appendChild(overlay);
  }

  /* ===================================================================
     MODAL BÁO CÁO VI PHẠM
     =================================================================== */
  function openReportModal(targetType, targetId) {
    if (!requireAuth("báo cáo nội dung")) return;
    const root = document.getElementById("modalRoot");
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.innerHTML = `
      <div class="modal-dialog modal-sm">
        <div class="modal-header">
          <h2 class="modal-title">🚩 Báo cáo nội dung</h2>
          <button type="button" class="icon-btn" data-close aria-label="Đóng">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label class="form-label" for="rpReason">Lý do báo cáo</label>
            <select class="select" id="rpReason">
              ${REPORT_REASONS.map((r) => `<option value="${escapeHTML(r)}">${escapeHTML(r)}</option>`).join("")}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="rpNote">Ghi chú thêm (không bắt buộc)</label>
            <textarea class="textarea" id="rpNote" style="min-height:80px;" placeholder="Mô tả ngắn gọn vấn đề em gặp phải..."></textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close>Hủy</button>
          <button type="button" class="btn btn-danger" id="rpSubmitBtn">Gửi báo cáo</button>
        </div>
      </div>
    `;
    const close = () => { document.removeEventListener("keydown", onKey); overlay.remove(); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay || e.target.closest("[data-close]")) close();
    });
    const submitBtn = overlay.querySelector("#rpSubmitBtn");
    submitBtn.addEventListener("click", async () => {
      const reasonBase = overlay.querySelector("#rpReason").value;
      const note = overlay.querySelector("#rpNote").value.trim();
      const reason = note ? `${reasonBase}: ${note}` : reasonBase;
      submitBtn.disabled = true;
      submitBtn.textContent = "Đang gửi...";
      try {
        const data = await apiCall({
          action: "report_content",
          token: state.user.token,
          target_type: targetType,
          target_id: targetId,
          reason
        });
        if (data && data.status === "success") {
          showToast("Đã gửi báo cáo tới quản trị viên. Cảm ơn em!", "success");
          close();
        } else {
          showToast((data && data.message) || "Không gửi được báo cáo.", "error");
          submitBtn.disabled = false;
          submitBtn.textContent = "Gửi báo cáo";
        }
      } catch (e) {
        showToast("Lỗi kết nối khi gửi báo cáo.", "error");
        submitBtn.disabled = false;
        submitBtn.textContent = "Gửi báo cáo";
      }
    });
    document.addEventListener("keydown", onKey);
    root.appendChild(overlay);
  }

  /* ===================================================================
     MODAL CẬP NHẬT THÔNG TIN HỌC SINH
     =================================================================== */
  function openEditProfileModal() {
    if (!requireAuth("cập nhật thông tin")) return;
    const root = document.getElementById("modalRoot");
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.innerHTML = `
      <div class="modal-dialog modal-sm">
        <div class="modal-header">
          <h2 class="modal-title">✏️ Cập nhật thông tin</h2>
          <button type="button" class="icon-btn" data-close aria-label="Đóng">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label class="form-label" for="epFullname">Họ và tên</label>
            <input type="text" class="input" id="epFullname" value="${escapeHTML(state.user.fullname)}">
          </div>
          <div class="form-group">
            <label class="form-label" for="epClassname">Lớp</label>
            <input type="text" class="input" id="epClassname" value="${escapeHTML(state.user.classname)}" placeholder="VD: 8A1">
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close>Hủy</button>
          <button type="button" class="btn btn-primary" id="epSaveBtn">Lưu thay đổi</button>
        </div>
      </div>
    `;
    const close = () => { document.removeEventListener("keydown", onKey); overlay.remove(); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay || e.target.closest("[data-close]")) close();
    });
    const saveBtn = overlay.querySelector("#epSaveBtn");
    saveBtn.addEventListener("click", async () => {
      const fullname = overlay.querySelector("#epFullname").value.trim();
      const classname = overlay.querySelector("#epClassname").value.trim().toUpperCase();
      if (!fullname || !classname) {
        showToast("Vui lòng nhập đầy đủ Họ tên và Lớp.", "warning");
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = "Đang lưu...";
      try {
        const data = await apiCall({
          action: "update_profile",
          token: state.user.token,
          avatar: state.user.avatar || "bot-1",
          fullname,
          classname
        });
        if (data && data.status === "success") {
          saveUserToStorage({
            ...state.user,
            ...(data.user || {}),
            fullname,
            classname,
            token: state.user.token
          });
          showToast("Đã cập nhật hồ sơ!", "success");
          close();
          loadProfile();
        } else {
          showToast((data && data.message) || "Không cập nhật được thông tin.", "error");
          saveBtn.disabled = false;
          saveBtn.textContent = "Lưu thay đổi";
        }
      } catch (e) {
        showToast("Lỗi kết nối khi cập nhật.", "error");
        saveBtn.disabled = false;
        saveBtn.textContent = "Lưu thay đổi";
      }
    });
    document.addEventListener("keydown", onKey);
    root.appendChild(overlay);
  }

  /* ===================================================================
     MODAL ĐĂNG NHẬP QUẢN TRỊ (ẨN KÍN ĐÁO, KHÔNG ĐĂNG KÝ)
     =================================================================== */
  function openAdminLoginModal() {
    if (state.adminSession && state.adminSession.token) {
      state.view = "admin";
      loadAdminDashboard();
      return;
    }

    const root = document.getElementById("modalRoot");
    const overlay = document.createElement("div");
    overlay.className = "modal-backdrop";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.innerHTML = `
      <form class="modal-dialog modal-sm" id="adminLoginForm">
        <div class="modal-header">
          <h2 class="modal-title">🔐 Đăng nhập quản trị</h2>
          <button type="button" class="icon-btn" data-close aria-label="Đóng">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label class="form-label" for="admUser">Tên tài khoản quản trị</label>
            <input type="text" class="input" id="admUser" autocomplete="username" required>
          </div>
          <div class="form-group">
            <label class="form-label" for="admPass">Mật khẩu</label>
            <input type="password" class="input" id="admPass" autocomplete="current-password" required>
          </div>
          <div class="alert-banner alert-danger hidden" id="admErrorBox"></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" data-close>Đóng</button>
          <button type="submit" class="btn btn-primary" id="admSubmitBtn">Đăng nhập</button>
        </div>
      </form>
    `;
    const close = () => { document.removeEventListener("keydown", onKey); overlay.remove(); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay || e.target.closest("[data-close]")) close();
    });
    const form = overlay.querySelector("#adminLoginForm");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const username = overlay.querySelector("#admUser").value.trim();
      const password = overlay.querySelector("#admPass").value;
      const errBox = overlay.querySelector("#admErrorBox");
      const btn = overlay.querySelector("#admSubmitBtn");
      errBox.classList.add("hidden");
      btn.disabled = true;
      btn.textContent = "Đang xác thực...";
      try {
        const data = await apiCall({ action: "admin_login", username, password });
        if (data && data.status === "success" && data.admin && data.admin.token) {
          saveAdminSession({ username: data.admin.username || username, token: data.admin.token });
          close();
          state.view = "admin";
          state.adminTab = "overview";
          showToast("Đăng nhập quản trị thành công.", "success");
          loadAdminDashboard();
        } else {
          errBox.textContent = (data && data.message) || "Sai thông tin đăng nhập quản trị.";
          errBox.classList.remove("hidden");
          btn.disabled = false;
          btn.textContent = "Đăng nhập";
        }
      } catch (err) {
        errBox.textContent = "Không kết nối được máy chủ.";
        errBox.classList.remove("hidden");
        btn.disabled = false;
        btn.textContent = "Đăng nhập";
      }
    });
    document.addEventListener("keydown", onKey);
    root.appendChild(overlay);
  }

  /* ===================================================================
     HÀNH ĐỘNG TƯƠNG TÁC
     =================================================================== */
  async function togglePostAction(action, postId) {
    if (!requireAuth("tương tác bài viết")) return;
    try {
      const data = await apiCall({ action, token: state.user.token, post_id: postId });
      if (data && data.status === "success") {
        await loadForum({ reset: true });
      } else {
        showToast((data && data.message) || "Thao tác không thành công.", "error");
      }
    } catch (e) {
      showToast("Lỗi kết nối máy chủ.", "error");
    }
  }

  function findPostById(id) {
    const target = String(id || "");
    const inFeed = state.posts.find((p) => getPostId(p) === target);
    if (inFeed) return inFeed;
    if (state.activePost && getPostId(state.activePost) === target) return state.activePost;
    if (state.profileData) {
      const mp = (state.profileData.my_posts || []).find((p) => getPostId(p) === target);
      if (mp) return mp;
      const sp = (state.profileData.saved_posts || []).find((p) => getPostId(p) === target);
      if (sp) return sp;
    }
    return null;
  }

  function openPostDetail(postId) {
    const found = findPostById(postId);
    state.activePostId = String(postId);
    state.activePost = found;
    state.replyingTo = null;
    state.editingReplyId = null;
    state.view = "detail";
    setDrawerOpen(false);
    renderAll();
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  async function submitNewReply(content) {
    if (!requireAuth("gửi bình luận")) return;
    const text = String(content || "").trim();
    if (!text) {
      showToast("Vui lòng nhập nội dung bình luận.", "warning");
      return;
    }
    const btn = document.getElementById("btnSubmitReply");
    if (btn) { btn.disabled = true; btn.textContent = "Đang gửi..."; }
    try {
      const data = await apiCall({
        action: "create_reply",
        token: state.user.token,
        post_id: state.activePostId,
        content: text,
        parent_reply_id: state.replyingTo ? state.replyingTo.parentId : ""
      });
      if (data && data.status === "success") {
        state.replyingTo = null;
        showToast("Đã gửi bình luận!", "success");
        await loadForum({ reset: true });
      } else {
        showToast((data && data.message) || "Không gửi được bình luận.", "error");
        if (btn) { btn.disabled = false; btn.textContent = "Gửi bình luận →"; }
      }
    } catch (e) {
      showToast("Lỗi kết nối khi gửi bình luận.", "error");
      if (btn) { btn.disabled = false; btn.textContent = "Gửi bình luận →"; }
    }
  }

  async function performAdminAction(subAction, targetId, hideTarget) {
    if (!state.adminSession || !state.adminSession.token) return;
    if (subAction === "delete_post" || subAction === "delete_reply") {
      const ok = await openConfirmModal({
        title: "Xác nhận xóa vĩnh viễn",
        message: "Hành động này không thể hoàn tác. Bạn chắc chắn muốn xóa?",
        confirmText: "Xóa ngay",
        danger: true
      });
      if (!ok) return;
    }
    try {
      const payload = {
        action: "admin_action",
        admin_token: state.adminSession.token,
        sub_action: subAction,
        target_id: targetId
      };
      if (subAction === "resolve_report") payload.hide_target = Boolean(hideTarget);
      const data = await apiCall(payload);
      if (data && data.status === "success") {
        showToast("Đã thực hiện thao tác quản trị.", "success");
        await loadAdminDashboard();
      } else {
        showToast((data && data.message) || "Thao tác quản trị thất bại.", "error");
      }
    } catch (e) {
      showToast("Lỗi kết nối máy chủ quản trị.", "error");
    }
  }

  function applySearch(query) {
    state.searchQuery = String(query || "").trim();
    state.view = state.searchQuery ? "search" : "feed";
    setDrawerOpen(false);
    loadForum({ reset: true });
  }

  /* ===================================================================
     GẮN SỰ KIỆN ỦY QUYỀN (EVENT DELEGATION)
     =================================================================== */
  function bindEvents() {
    // Topbar
    document.getElementById("btnMenuToggle").addEventListener("click", () => setDrawerOpen(!state.drawerOpen));
    document.getElementById("drawerBackdrop").addEventListener("click", () => setDrawerOpen(false));
    document.getElementById("btnBrandHome").addEventListener("click", () => {
      state.view = "feed";
      state.category = "ALL";
      state.searchQuery = "";
      setDrawerOpen(false);
      loadForum({ reset: true });
    });
    document.getElementById("btnTopCreatePost").addEventListener("click", () => openPostModal(null));
    document.getElementById("btnTopNotif").addEventListener("click", () => {
      state.view = "notifications";
      setDrawerOpen(false);
      loadNotifications();
    });
    document.getElementById("btnThemeToggle").addEventListener("click", toggleTheme);
    document.getElementById("btnOpenAdmin").addEventListener("click", openAdminLoginModal);

    // Search desktop
    document.getElementById("desktopSearchForm").addEventListener("submit", (e) => {
      e.preventDefault();
      applySearch(document.getElementById("desktopSearchInput").value);
    });
    document.getElementById("desktopSearchClear").addEventListener("click", () => {
      document.getElementById("desktopSearchInput").value = "";
      applySearch("");
    });

    // Global delegated clicks
    document.addEventListener("click", async (e) => {
      const target = e.target;

      if (target.closest("#btnCloseDrawer")) {
        setDrawerOpen(false);
        return;
      }
      if (target.closest("#btnTopProfile")) {
        state.view = "profile";
        setDrawerOpen(false);
        loadProfile();
        return;
      }
      if (target.closest("#btnSidebarLogout") || target.closest("#btnProfileLogout")) {
        setDrawerOpen(false);
        handleLogout();
        return;
      }
      const navViewBtn = target.closest("[data-nav-view]");
      if (navViewBtn) {
        const nextView = navViewBtn.getAttribute("data-nav-view");
        state.view = nextView;
        setDrawerOpen(false);
        if (nextView === "notifications") loadNotifications();
        else if (nextView === "profile") loadProfile();
        else loadForum({ reset: true });
        return;
      }
      const navCatBtn = target.closest("[data-nav-cat]");
      if (navCatBtn) {
        state.category = navCatBtn.getAttribute("data-nav-cat");
        if (state.view !== "search") state.view = "feed";
        setDrawerOpen(false);
        loadForum({ reset: true });
        return;
      }
      if (target.closest("[data-open-create]")) {
        openPostModal(null);
        return;
      }
      if (target.closest("#btnRefreshFeed") || target.closest("#btnRetryFeed")) {
        loadForum({ reset: true });
        return;
      }
      if (target.closest("#btnLoadMore")) {
        state.page += 1;
        loadForum({ reset: false });
        return;
      }
      if (target.closest("[data-clear-search]")) {
        applySearch("");
        return;
      }
      if (target.closest("[data-back-feed]")) {
        state.view = "feed";
        loadForum({ reset: true });
        return;
      }
      if (target.closest("#btnRefreshDetail")) {
        loadForum({ reset: true });
        return;
      }
      const openPostBtn = target.closest("[data-open-post]");
      if (openPostBtn) {
        openPostDetail(openPostBtn.getAttribute("data-open-post"));
        return;
      }
      const lbWrap = target.closest("[data-lightbox-src]");
      if (lbWrap) {
        openLightbox(lbWrap.getAttribute("data-lightbox-src"), lbWrap.getAttribute("data-lightbox-alt"));
        return;
      }
      const likeBtn = target.closest("[data-toggle-like]");
      if (likeBtn) {
        togglePostAction("toggle_like", likeBtn.getAttribute("data-toggle-like"));
        return;
      }
      const bmBtn = target.closest("[data-toggle-bookmark]");
      if (bmBtn) {
        togglePostAction("toggle_bookmark", bmBtn.getAttribute("data-toggle-bookmark"));
        return;
      }
      const followBtn = target.closest("[data-toggle-follow]");
      if (followBtn) {
        togglePostAction("toggle_follow", followBtn.getAttribute("data-toggle-follow"));
        return;
      }
      const editPostBtn = target.closest("[data-edit-post]");
      if (editPostBtn) {
        const post = findPostById(editPostBtn.getAttribute("data-edit-post"));
        if (post) openPostModal(post);
        return;
      }
      const delPostBtn = target.closest("[data-delete-post]");
      if (delPostBtn) {
        if (!requireAuth("xóa bài viết")) return;
        const pid = delPostBtn.getAttribute("data-delete-post");
        const ok = await openConfirmModal({
          title: "Xóa bài viết",
          message: "Em có chắc chắn muốn xóa bài viết này? Hành động này không thể hoàn tác.",
          confirmText: "Xóa bài",
          danger: true
        });
        if (!ok) return;
        try {
          const data = await apiCall({ action: "delete_post", token: state.user.token, post_id: pid });
          if (data && data.status === "success") {
            showToast("Đã xóa bài viết.", "success");
            state.view = "feed";
            await loadForum({ reset: true });
          } else {
            showToast((data && data.message) || "Không xóa được bài viết.", "error");
          }
        } catch (err) {
          showToast("Lỗi kết nối khi xóa bài.", "error");
        }
        return;
      }
      const replyToBtn = target.closest("[data-reply-to]");
      if (replyToBtn) {
        if (!requireAuth("trả lời bình luận")) return;
        state.replyingTo = {
          id: replyToBtn.getAttribute("data-reply-to"),
          parentId: replyToBtn.getAttribute("data-parent-id"),
          authorName: replyToBtn.getAttribute("data-author") || "bạn"
        };
        renderMain();
        const inp = document.getElementById("newReplyInput");
        if (inp) inp.focus();
        return;
      }
      if (target.closest("#btnCancelReplyTo")) {
        state.replyingTo = null;
        renderMain();
        return;
      }
      const acceptBtn = target.closest("[data-accept-reply]");
      if (acceptBtn) {
        if (!requireAuth("chấp nhận câu trả lời")) return;
        try {
          const data = await apiCall({
            action: "accept_reply",
            token: state.user.token,
            post_id: acceptBtn.getAttribute("data-post-id"),
            reply_id: acceptBtn.getAttribute("data-accept-reply")
          });
          if (data && data.status === "success") {
            showToast("Đã đánh dấu câu trả lời được chấp nhận!", "success");
            await loadForum({ reset: true });
          } else {
            showToast((data && data.message) || "Không thực hiện được.", "error");
          }
        } catch (err) {
          showToast("Lỗi kết nối.", "error");
        }
        return;
      }
      const editReplyBtn = target.closest("[data-edit-reply]");
      if (editReplyBtn) {
        state.editingReplyId = editReplyBtn.getAttribute("data-edit-reply");
        renderMain();
        return;
      }
      if (target.closest("#btnCancelEditReply")) {
        state.editingReplyId = null;
        renderMain();
        return;
      }
      const saveEditReplyBtn = target.closest("[data-save-edit-reply]");
      if (saveEditReplyBtn) {
        const rid = saveEditReplyBtn.getAttribute("data-save-edit-reply");
        const content = (document.getElementById("editReplyTextarea") || {}).value?.trim() || "";
        if (!content) return showToast("Nội dung bình luận không được để trống.", "warning");
        try {
          const data = await apiCall({ action: "edit_reply", token: state.user.token, reply_id: rid, content });
          if (data && data.status === "success") {
            state.editingReplyId = null;
            showToast("Đã sửa bình luận!", "success");
            await loadForum({ reset: true });
          } else {
            showToast((data && data.message) || "Không sửa được bình luận.", "error");
          }
        } catch (err) {
          showToast("Lỗi kết nối.", "error");
        }
        return;
      }
      const delReplyBtn = target.closest("[data-delete-reply]");
      if (delReplyBtn) {
        if (!requireAuth("xóa bình luận")) return;
        const rid = delReplyBtn.getAttribute("data-delete-reply");
        const ok = await openConfirmModal({
          title: "Xóa bình luận",
          message: "Em muốn xóa bình luận này?",
          confirmText: "Xóa",
          danger: true
        });
        if (!ok) return;
        try {
          const data = await apiCall({ action: "delete_reply", token: state.user.token, reply_id: rid });
          if (data && data.status === "success") {
            showToast("Đã xóa bình luận.", "success");
            await loadForum({ reset: true });
          } else {
            showToast((data && data.message) || "Không xóa được bình luận.", "error");
          }
        } catch (err) {
          showToast("Lỗi kết nối.", "error");
        }
        return;
      }
      const reportBtn = target.closest("[data-report-type]");
      if (reportBtn) {
        openReportModal(reportBtn.getAttribute("data-report-type"), reportBtn.getAttribute("data-report-id"));
        return;
      }
      // Notifications
      if (target.closest("#btnRefreshNotif") || target.closest("#btnRetryNotif")) {
        loadNotifications();
        return;
      }
      if (target.closest("#btnMarkAllRead")) {
        try {
          await apiCall({ action: "mark_notifications_read", token: state.user.token });
          showToast("Đã đánh dấu tất cả thông báo là đã đọc.", "success");
          await loadNotifications();
        } catch (err) {
          showToast("Lỗi kết nối.", "error");
        }
        return;
      }
      const notifItem = target.closest("[data-open-notif]");
      if (notifItem) {
        const nid = notifItem.getAttribute("data-open-notif");
        const pid = notifItem.getAttribute("data-notif-post");
        if (nid && hasValidToken()) {
          apiCall({ action: "mark_notifications_read", token: state.user.token, notification_id: nid }).catch(() => {});
        }
        if (pid) {
          if (!findPostById(pid)) await loadForum({ reset: true });
          openPostDetail(pid);
        }
        return;
      }
      // Profile
      if (target.closest("#btnRetryProfile")) {
        loadProfile();
        return;
      }
      const profTab = target.closest("[data-profile-tab]");
      if (profTab) {
        state.profileTab = profTab.getAttribute("data-profile-tab");
        renderMain();
        return;
      }
      if (target.closest("#btnEditProfileInfo")) {
        openEditProfileModal();
        return;
      }
      if (target.closest("#btnPickAvatar")) {
        if (!requireAuth("đổi ảnh đại diện")) return;
        window.ForumAvatars.openPickerModal({
          currentId: state.user.avatar || "bot-1",
          onSelect: async (avatarId) => {
            const data = await apiCall({
              action: "update_profile",
              token: state.user.token,
              avatar: avatarId,
              fullname: state.user.fullname,
              classname: state.user.classname
            });
            if (data && data.status === "success") {
              saveUserToStorage({
                ...state.user,
                ...(data.user || {}),
                avatar: avatarId,
                token: state.user.token
              });
              showToast("Đã cập nhật ảnh đại diện mới!", "success");
              renderAll();
              loadProfile();
            } else {
              showToast((data && data.message) || "Không đổi được avatar.", "error");
              throw new Error("update failed");
            }
          }
        });
        return;
      }
      // Admin
      if (target.closest("#btnRefreshAdmin") || target.closest("#btnRetryAdmin")) {
        loadAdminDashboard();
        return;
      }
      if (target.closest("#btnAdminLogout")) {
        saveAdminSession(null);
        state.adminData = null;
        state.view = "feed";
        showToast("Đã thoát chế độ quản trị.", "success");
        loadForum({ reset: true });
        return;
      }
      const admTab = target.closest("[data-admin-tab]");
      if (admTab) {
        state.adminTab = admTab.getAttribute("data-admin-tab");
        renderMain();
        return;
      }
      const admAct = target.closest("[data-admin-action]");
      if (admAct) {
        performAdminAction(
          admAct.getAttribute("data-admin-action"),
          admAct.getAttribute("data-target-id"),
          admAct.getAttribute("data-hide-target") === "true"
        );
      }
    });

    // Delegated submit & change & input
    document.addEventListener("submit", (e) => {
      if (e.target.id === "mobileSearchForm") {
        e.preventDefault();
        applySearch(document.getElementById("mobileSearchInput").value);
      } else if (e.target.id === "newReplyForm") {
        e.preventDefault();
        submitNewReply((document.getElementById("newReplyInput") || {}).value);
      }
    });

    document.addEventListener("change", (e) => {
      if (e.target.id === "feedSortSelect") {
        state.sort = e.target.value;
        loadForum({ reset: true });
      }
    });

    document.addEventListener("input", (e) => {
      if (e.target.id === "adminUserSearchInput") {
        state.adminUserSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderMain();
        const next = document.getElementById("adminUserSearchInput");
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      } else if (e.target.id === "adminPostSearchInput") {
        state.adminPostSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderMain();
        const next = document.getElementById("adminPostSearchInput");
        if (next) { next.focus(); next.setSelectionRange(pos, pos); }
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.drawerOpen) setDrawerOpen(false);
    });

    window.addEventListener("storage", (e) => {
      if (e.key === USER_STORAGE_KEY) {
        state.user = readSavedUser();
        state.sessionInvalid = false;
        state.autoGradeApplied = false;
        applyAutoGradeIfNeeded();
        renderAll();
        verifySessionOnBoot();
      } else if (e.key === THEME_STORAGE_KEY) {
        const next = e.newValue === "dark" ? "dark" : "light";
        document.documentElement.setAttribute("data-theme", next);
        syncThemeIcons();
      }
    });
  }

  /* ===================================================================
     KHỞI ĐỘNG ỨNG DỤNG
     =================================================================== */
  function init() {
    syncThemeIcons();
    state.user = readSavedUser();
    state.adminSession = readAdminSession();
    applyAutoGradeIfNeeded();
    bindEvents();
    renderAll();
    loadForum({ reset: true });
    verifySessionOnBoot();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
