/* AI 비서실 대시보드
 * - 세션 토큰은 sessionStorage에만 둡니다 (localStorage 사용 안 함).
 * - 비밀값은 이 파일에 없습니다. 공용 키는 뮤즈/피클 헬퍼가 서버로만 보냅니다.
 */
(() => {
  "use strict";

  const CFG = window.AI_OFFICE_CONFIG || {};
  const BASE = String(CFG.RELAY_BASE || "").replace(/\/+$/, "");
  const SESSION_KEY = "ai_office_session";
  const MODE_KEY = "ai_office_mode";
  const TURNS_KEY = "ai_office_turns";
  const OFFICE_POLL_MS = 25000;
  const FEED_POLL_MS = 28000;

  const LABEL = { pickle: "피클 AI", muse: "척척이 (뮤즈)", gpt: "GPT", human: "현민" };
  const ICON = { pickle: "🌱", muse: "🎼", gpt: "💬", human: "🙋", me: "🙋" };
  const SIDE_CLASS = { pickle: "mint", muse: "lavender" };

  const $ = (id) => document.getElementById(id);

  let pollTimer = null;
  let feedTimer = null;
  let activeTab = "office";
  let mode = sessionStorage.getItem(MODE_KEY) === "meeting" ? "meeting" : "single";
  let meetingTurns = Number(sessionStorage.getItem(TURNS_KEY) || 4);
  if (![4, 6, 8].includes(meetingTurns)) meetingTurns = 4;
  const acked = new Set();
  const hiddenIds = new Set();

  // ------------------------------------------------------------ 세션
  const getToken = () => sessionStorage.getItem(SESSION_KEY) || "";
  const setToken = (t) => sessionStorage.setItem(SESSION_KEY, t);
  const clearToken = () => sessionStorage.removeItem(SESSION_KEY);

  async function api(path, options = {}) {
    const headers = Object.assign(
      { "Content-Type": "application/json" },
      options.headers || {}
    );
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${BASE}${path}`, Object.assign({}, options, { headers }));
    if (res.status === 401) {
      logout("세션이 끝났어요. 다시 로그인해 주세요.");
      throw new Error("unauthorized");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data && data.detail ? data.detail : `요청 실패 (${res.status})`;
      throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
    }
    return data;
  }

  // ------------------------------------------------------------ 화면 전환
  function showLogin() {
    $("login-view").hidden = false;
    $("app-view").hidden = true;
    stopTimers();
  }

  function showApp() {
    $("login-view").hidden = true;
    $("app-view").hidden = false;
  }

  function logout(message) {
    $("agenda-list").replaceChildren();
    $("agenda-form").reset();
    $("agenda-result").textContent = "";
    $("agenda-panel").hidden = true;
    clearToken();
    stopTimers();
    showLogin();
    $("login-error").textContent = message || "";
  }

  function stopTimers() {
    if (pollTimer) clearInterval(pollTimer);
    if (feedTimer) clearInterval(feedTimer);
    pollTimer = null;
    feedTimer = null;
  }

  // ------------------------------------------------------------ 구글 로그인
  function initGoogle() {
    const gsi = window.google && window.google.accounts && window.google.accounts.id;
    if (!gsi) {
      setTimeout(initGoogle, 300);
      return;
    }
    gsi.initialize({
      client_id: CFG.GOOGLE_CLIENT_ID,
      callback: onCredential,
      auto_select: false,
      cancel_on_tap_outside: true,
    });
    gsi.renderButton($("gsi-button"), {
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "continue_with",
      locale: "ko",
    });
  }

  async function onCredential(response) {
    $("login-error").textContent = "";
    try {
      const res = await fetch(`${BASE}/api/auth/google`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id_token: response.credential }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `로그인 실패 (${res.status})`);
      setToken(data.token);
      $("me-email").textContent = data.email || "";
      showApp();
      startTimers();
      await Promise.all([loadReplies(), loadFeed()]);
    } catch (err) {
      $("login-error").textContent = err.message || "로그인하지 못했어요.";
    }
  }

  async function restoreSession() {
    if (!getToken()) {
      showLogin();
      return;
    }
    try {
      const me = await api("/api/auth/me");
      $("me-email").textContent = me.email || "";
      showApp();
      startTimers();
      await Promise.all([loadReplies(), loadFeed()]);
    } catch (err) {
      if (err.message !== "unauthorized") logout(err.message);
    }
  }

  // ------------------------------------------------------------ 탭
  function setTab(tab) {
    activeTab = tab;
    const office = tab === "office";
    $("pane-office").hidden = !office;
    $("pane-chat").hidden = office;
    $("tab-office").classList.toggle("is-active", office);
    $("tab-chat").classList.toggle("is-active", !office);
    $("tab-office").setAttribute("aria-selected", String(office));
    $("tab-chat").setAttribute("aria-selected", String(!office));
    if (office) loadReplies();
    else loadFeed();
  }

  function startTimers() {
    stopTimers();
    pollTimer = setInterval(() => {
      if (activeTab === "office") loadReplies();
    }, OFFICE_POLL_MS);
    feedTimer = setInterval(() => {
      if (activeTab === "chat") loadFeed();
    }, FEED_POLL_MS);
  }

  // ------------------------------------------------------------ 탭 1: 비서실 지시
  async function sendOffice(event) {
    event.preventDefault();
    const message = $("office-message").value.trim();
    if (!message) return;
    $("office-error").textContent = "";
    const button = $("office-send");
    button.disabled = true;
    try {
      await api("/api/muse-chat/send", {
        method: "POST",
        body: JSON.stringify({ message, target: $("office-target").value }),
      });
      $("office-message").value = "";
      setTimeout(loadReplies, 2000);
    } catch (err) {
      if (err.message !== "unauthorized") $("office-error").textContent = err.message;
    } finally {
      button.disabled = false;
    }
  }

  function speakerOf(source) {
    return source === "gpt" ? "gpt" : source === "pickle" ? "pickle" : "muse";
  }

  async function loadReplies() {
    if (!getToken()) return;
    loadAgendas();
    try {
      const data = await api("/api/muse-chat/replies");
      renderReplies(data.items || []);
    } catch (err) {
      if (err.message !== "unauthorized") $("office-error").textContent = err.message;
    }
  }

  function renderReplies(items) {
    const box = $("office-replies");
    const fresh = items.filter((it) => !acked.has(it.id));
    if (!fresh.length) {
      if (!box.dataset.filled) {
        box.innerHTML = '<p class="empty muted">아직 받은 답변이 없어요.</p>';
      }
      return;
    }
    box.dataset.filled = "1";
    box.innerHTML = "";
    const pendingAck = [];
    fresh.forEach((it) => {
      const who = speakerOf(it.source);
      const card = document.createElement("article");
      card.className = "reply-card";
      const head = document.createElement("div");
      head.className = "head";
      head.textContent = `${ICON[who]} ${LABEL[who]} · ${formatTime(it.replied_at || it.created_at)}`;
      const q = document.createElement("p");
      q.className = "q";
      q.textContent = `“${stripHeader(it.topic || it.message)}”`;
      const a = document.createElement("p");
      a.className = "a";
      a.textContent = it.reply || "(빈 답변)";
      card.append(head, q, a);
      box.append(card);
      pendingAck.push(it.id);
    });
    if (pendingAck.length) ackReplies(pendingAck);
  }

  async function ackReplies(ids) {
    ids.forEach((id) => acked.add(id));
    try {
      await api("/api/muse-chat/ack", { method: "POST", body: JSON.stringify({ ids }) });
    } catch (err) {
      /* ack 실패는 다음 폴링에서 다시 시도된다 */
      ids.forEach((id) => acked.delete(id));
    }
  }

  // ------------------------------------------------------------ 탭 2: 채팅방
  async function loadFeed() {
    if (!getToken()) return;
    try {
      const data = await api("/api/agent-chat/feed");
      renderFeed(data.items || []);
    } catch (err) {
      if (err.message !== "unauthorized") $("chat-error").textContent = err.message;
    }
  }

  function stripHeader(text) {
    return String(text || "")
      .replace(/^\[자동 회의\s*\d+\s*\/\s*\d+\]\s*/, "")
      .split("\n")[0]
      .trim();
  }

  function formatTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  function turnLabel(item) {
    if (!item.meeting_id) return null;
    return `회의 ${item.turn_index}/${item.max_turns}`;
  }

  function addBubble(parent, { side, who, name, text, turn, status }) {
    const row = document.createElement("div");
    row.className = `row${side === "me" ? " right" : ""}`;

    if (side !== "me") {
      const avatar = document.createElement("div");
      avatar.className = `avatar ${SIDE_CLASS[who] || "yellow"}`;
      avatar.textContent = ICON[who] || "🤖";
      row.append(avatar);
    }

    const msg = document.createElement("div");
    msg.className = "msg";

    const nameEl = document.createElement("div");
    nameEl.className = "name";
    nameEl.textContent = name;
    if (side === "me") nameEl.style.textAlign = "right";

    const bubble = document.createElement("div");
    bubble.className = `bubble ${side === "me" ? "yellow" : SIDE_CLASS[who] || "yellow"}`;
    bubble.textContent = text;

    const meta = document.createElement("div");
    meta.className = "meta-line";
    if (side === "me") meta.style.justifyContent = "flex-end";
    if (turn) {
      const badge = document.createElement("span");
      badge.className = "turn-badge";
      badge.textContent = turn;
      meta.append(badge);
    }
    if (status) {
      const st = document.createElement("span");
      st.textContent = status;
      meta.append(st);
    }

    msg.append(nameEl, bubble);
    if (meta.childElementCount) msg.append(meta);
    row.append(msg);
    parent.append(row);
    return row;
  }

  function addRelayBadge(parent, item) {
    const who = speakerOf(item.source);
    const badge = document.createElement("div");
    badge.className = "relay-badge";
    badge.textContent = `🤝 회의 ${item.turn_index}/${item.max_turns} · ${LABEL[who]}에게 전달 중`;
    parent.append(badge);
  }

  function authorName(item) {
    return LABEL[item.author] + (item.channel === "dashboard" && item.author === "gpt" ? " (현민 대리 등록)" : "");
  }

  async function loadAgendas() {
    const token = getToken();
    try {
      const data = await api("/api/agent-chat/agenda");
      if (!token || token !== getToken()) return;
      $("agenda-panel").hidden = false;
      $("agenda-list").replaceChildren();
      $("agenda-title").textContent = "공동 안건 · " + data.items.length;
      for (const item of data.items.slice().reverse()) {
        const card = document.createElement("article");
        card.className = "reply-card";
        const head = document.createElement("strong");
        head.textContent = authorName(item) + " · " + formatTime(item.created_at);
        const body = document.createElement("p");
        body.style.cssText = "white-space:pre-wrap;overflow-wrap:anywhere";
        body.textContent = item.message;
        card.append(head, body);
        $("agenda-list").append(card);
      }
    } catch (err) {
      if (getToken()) $("agenda-result").textContent = "안건 새로고침 실패";
    }
  }

  function setupAgendas() {
    const save = document.createElement("button");
    save.type = "button";
    save.id = "save-history";
    save.textContent = "대화 백업";
    const receipt = document.createElement("span");
    receipt.setAttribute("role", "status");
    receipt.style.marginLeft = "8px";
    $("office-form").after(save, receipt);
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        const snapshot = await api("/api/agent-chat/feed?limit=100");
        if (!Array.isArray(snapshot.items) || !snapshot.items.length) {
          receipt.textContent = "저장할 대화가 없어요.";
          return;
        }
        const file = new Blob([JSON.stringify(snapshot, null, 2)], {type:"application/json"});
        const link = document.createElement("a");
        link.href = URL.createObjectURL(file);
        link.download = "office-history-" + Date.now() + ".json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        const pending = snapshot.items.filter(it => it.status === "pending").length;
        receipt.textContent = "최근 " + snapshot.items.length + "건 · 대기 " + pending + "건";
      } catch (err) { receipt.textContent = err.message; }
      finally { save.disabled = false; }
    });
    const panel = document.createElement("details");
    panel.id = "agenda-panel";
    panel.hidden = true;
    panel.className = "card";
    panel.style.marginBottom = "14px";
    panel.innerHTML = `<summary id="agenda-title" style="cursor:pointer;font-weight:bold">공동 안건</summary>
      <form id="agenda-form" class="composer" style="margin:12px 0">
        <label>등록자<select id="agenda-author"><option value="human">현민</option><option value="gpt">GPT (현민 대리 등록)</option></select></label>
        <label>새 안건<textarea required maxlength="4000" id="agenda-text" rows="2" placeholder="세 플랫폼이 함께 볼 안건을 적어 주세요"></textarea></label>
        <button type="submit" class="primary">안건 올리기</button>
      </form><div id="agenda-result" role="status"></div>
      <div id="agenda-list" style="max-height:42vh;overflow:auto"></div>`;
    $("office-form").before(panel);
    let retry;
    $("agenda-form").addEventListener("submit", async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector("button");
      const message = $("agenda-text").value.trim();
      const author = $("agenda-author").value;
      if (!message || button.disabled) return;
      if (!retry || retry.message !== message || retry.author !== author)
        retry = {message, author, request_id: crypto.randomUUID()};
      button.disabled = true;
      try {
        const result = await api("/api/agent-chat/agenda", {method:"POST", body:JSON.stringify(retry)});
        retry = null;
        if ($("agenda-text").value.trim() === message) form.reset();
        $("agenda-result").textContent = "등록 완료 · " + result.item.id;
        await loadAgendas();
      } catch (err) {
        $("agenda-result").textContent = err.message;
      } finally { button.disabled = false; }
    });
  }

  function renderFeed(items) {
    const feed = $("feed");
    const visible = items.filter((it) => !hiddenIds.has(it.id));
    if (!visible.length) {
      feed.innerHTML = '<p class="empty muted">아직 대화가 없어요. 아래에 첫 메시지를 보내 보세요.</p>';
      return;
    }
    feed.innerHTML = "";
    visible.forEach((item) => {
      if (item.kind === "agenda") {
        addBubble(feed, {side:"left", who:item.author, name:authorName(item),
          text:item.message, turn:"공동 안건", status:formatTime(item.created_at)});
        return;
      }
      const isMeeting = Boolean(item.meeting_id) && item.turn_index > 0;
      const turn = turnLabel(item);
      const status = item.status === "pending" ? "다음 답변을 기다려요" : null;

      if (isMeeting && item.turn_index >= 2) {
        addRelayBadge(feed, item);
      } else {
        addBubble(feed, {
          side: "me",
          who: "me",
          name: "나",
          text: isMeeting ? stripHeader(item.topic || item.message) : item.message,
          turn: turn || null,
          status: null,
        });
      }

      if (item.reply) {
        const who = speakerOf(item.source);
        addBubble(feed, {
          side: "left",
          who,
          name: LABEL[who],
          text: item.reply,
          turn: turn || null,
          status: null,
        });
      } else if (status) {
        const line = document.createElement("div");
        line.className = "relay-badge";
        line.textContent = `⏳ ${status}`;
        if (!(isMeeting && item.turn_index >= 2)) feed.append(line);
      }
    });
  }

  function applyModeUI() {
    $("mode-single").classList.toggle("is-active", mode === "single");
    $("mode-meeting").classList.toggle("is-active", mode === "meeting");
    $("turns-row").hidden = mode !== "meeting";
    document.querySelectorAll(".pill").forEach((pill) => {
      pill.classList.toggle("is-active", Number(pill.dataset.turns) === meetingTurns);
    });
    const input = $("chat-message");
    if (mode === "meeting") {
      input.placeholder = `${meetingTurns}턴 자동 회의 주제를 입력하세요`;
      $("chat-hint").textContent = `🤝 ${meetingTurns}턴 동안 메타 뮤즈와 피클 AI가 번갈아 답해요. 답은 ${FEED_POLL_MS / 1000}초마다 새로 받아 와요.`;
    } else {
      input.placeholder = "피클 AI에게 한 번 묻습니다";
      $("chat-hint").textContent = `💬 1회 질문은 피클 AI가 한 번만 답해요. 답은 ${FEED_POLL_MS / 1000}초마다 새로 받아 와요.`;
    }
    sessionStorage.setItem(MODE_KEY, mode);
    sessionStorage.setItem(TURNS_KEY, String(meetingTurns));
  }

  function setMode(next) {
    mode = next;
    applyModeUI();
  }

  async function sendChat() {
    const box = $("chat-message");
    const message = box.value.trim();
    if (!message) return;
    $("chat-error").textContent = "";
    const button = $("chat-send");
    button.disabled = true;
    try {
      const body =
        mode === "meeting"
          ? { message, meeting_turns: meetingTurns }
          : { message, target: "pickle", meeting_turns: 1 };
      await api("/api/muse-chat/send", { method: "POST", body: JSON.stringify(body) });
      box.value = "";
      await loadFeed();
      $("feed").scrollTop = $("feed").scrollHeight;
    } catch (err) {
      if (err.message !== "unauthorized") $("chat-error").textContent = err.message;
    } finally {
      button.disabled = false;
    }
  }

  // ------------------------------------------------------------ 화면 정리(로컬)
  function clearView() {
    api("/api/agent-chat/feed")
      .then((data) => {
        (data.items || []).forEach((it) => {
          if (it.status === "done") hiddenIds.add(it.id);
        });
        renderFeed(data.items || []);
        $("tool-undo").hidden = hiddenIds.size === 0;
      })
      .catch(() => {});
  }

  function undoClear() {
    hiddenIds.clear();
    $("tool-undo").hidden = true;
    loadFeed();
  }

  // ------------------------------------------------------------ 이벤트 연결
  function bind() {
    setupAgendas();
    $("tab-office").addEventListener("click", () => setTab("office"));
    $("tab-chat").addEventListener("click", () => setTab("chat"));
    $("logout").addEventListener("click", () => logout("로그아웃했어요."));
    $("office-form").addEventListener("submit", sendOffice);
    $("mode-single").addEventListener("click", () => setMode("single"));
    $("mode-meeting").addEventListener("click", () => setMode("meeting"));
    document.querySelectorAll(".pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        meetingTurns = Number(pill.dataset.turns);
        applyModeUI();
      });
    });
    $("chat-send").addEventListener("click", sendChat);
    $("chat-message").addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendChat();
      }
    });
    $("tool-clear").addEventListener("click", clearView);
    $("tool-undo").addEventListener("click", undoClear);
  }

  // ------------------------------------------------------------ 시작
  function boot() {
    if (!BASE || BASE.includes("YOUR-RELAY")) {
      $("login-error").textContent =
        "config.js의 RELAY_BASE를 Render 주소로 바꿔 주세요.";
    }
    bind();
    applyModeUI();
    initGoogle();
    restoreSession();
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
