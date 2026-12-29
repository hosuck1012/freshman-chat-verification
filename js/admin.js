import {
  supabase, $, el, fillCommonText, formatPhone, formatDate, onlyDigits, STATUS_LABEL, manageButtons,
} from "./common.js";

fillCommonText();

const state = {
  session: null,
  apps: [],
  filter: "pending",
  search: "",
};

// ---------------------------------------------------------------------
// 로그인 / 로그아웃
// ---------------------------------------------------------------------

async function enter(session) {
  state.session = session;
  const { data: isAdmin, error } = await supabase.rpc("is_admin");
  if (error || !isAdmin) {
    await supabase.auth.signOut();
    showLogin("임원으로 등록되지 않은 계정이에요. 학생회장에게 문의하세요.");
    return;
  }
  $("#login-form").classList.add("hidden");
  $("#dashboard").classList.remove("hidden");
  $("#logout-btn").classList.remove("hidden");
  $("#change-password-btn").classList.remove("hidden");
  await Promise.all([loadApps(), loadSettings()]);
}

function showLogin(message) {
  state.session = null;
  $("#dashboard").classList.add("hidden");
  $("#logout-btn").classList.add("hidden");
  $("#change-password-btn").classList.add("hidden");
  $("#password-form").classList.add("hidden");
  $("#login-form").classList.remove("hidden");
  const box = $("#login-error");
  if (message) {
    box.textContent = message;
    box.classList.remove("hidden");
  } else {
    box.classList.add("hidden");
  }
}

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#login-btn");
  btn.disabled = true;
  const { data, error } = await supabase.auth.signInWithPassword({
    email: $("#email").value.trim(),
    password: $("#password").value,
  });
  btn.disabled = false;
  if (error) return showLogin("이메일 또는 비밀번호가 맞지 않아요.");
  $("#password").value = "";
  await enter(data.session);
});

$("#reset-btn").addEventListener("click", async () => {
  const email = $("#email").value.trim();
  const msg = $("#reset-msg");
  msg.classList.remove("hidden");
  if (!email) {
    msg.textContent = "위 이메일 칸에 임원 이메일을 먼저 적어 주세요.";
    return;
  }
  const btn = $("#reset-btn");
  btn.disabled = true;
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: location.origin + location.pathname,
  });
  btn.disabled = false;
  msg.textContent = error
    ? "메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요."
    : "비밀번호 설정 메일을 보냈어요. 메일의 링크를 열면 이 화면에서 새 비밀번호를 정할 수 있어요.";
});

$("#change-password-btn").addEventListener("click", () => showPasswordForm());

// 재설정 메일 링크로 들어온 경우(라이브러리가 주소를 먼저 처리해도) 비밀번호 칸을 띄움
supabase.auth.onAuthStateChange((event) => {
  if (event === "PASSWORD_RECOVERY") showPasswordForm();
});

function showPasswordForm() {
  $("#login-form").classList.add("hidden");
  $("#dashboard").classList.add("hidden");
  $("#password-form").classList.remove("hidden");
}

$("#password-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const box = $("#password-error");
  const password = $("#new-password").value;
  if (password.length < 8) {
    box.textContent = "비밀번호는 8자 이상으로 정해 주세요.";
    box.classList.remove("hidden");
    return;
  }
  const btn = $("#password-btn");
  btn.disabled = true;
  const { error } = await supabase.auth.updateUser({ password });
  btn.disabled = false;
  if (error) {
    box.textContent = "비밀번호를 저장하지 못했어요. 메일 링크를 다시 열어 주세요.";
    box.classList.remove("hidden");
    return;
  }
  $("#new-password").value = "";
  $("#password-form").classList.add("hidden");
  const { data: { session } } = await supabase.auth.getSession();
  if (session) await enter(session);
  else showLogin();
});

$("#logout-btn").addEventListener("click", async () => {
  await supabase.auth.signOut();
  showLogin();
});

// ---------------------------------------------------------------------
// 신청 목록
// ---------------------------------------------------------------------

async function loadApps() {
  const errBox = $("#list-error");
  errBox.classList.add("hidden");
  const { data, error } = await supabase
    .from("applications")
    .select("id, name, phone, file_path, lookup_code, status, reject_reason, created_at, reviewed_at, reviewed_by, ai_checked_at, ai_passed, ai_reasons, ai_extracted")
    .order("created_at", { ascending: true })
    .limit(5000);
  if (error) {
    errBox.textContent = "목록을 불러오지 못했어요. 새로고침해 주세요.";
    errBox.classList.remove("hidden");
    return;
  }
  state.apps = data;
  render();
}

function render() {
  const counts = { pending: 0, approved: 0, rejected: 0 };
  for (const a of state.apps) counts[a.status]++;
  $("#stat-pending").textContent = counts.pending;
  $("#stat-approved").textContent = counts.approved;
  $("#stat-rejected").textContent = counts.rejected;
  $("#stat-total").textContent = state.apps.length;

  const q = state.search.trim();
  const qDigits = onlyDigits(q);
  const visible = state.apps.filter((a) => {
    if (state.filter !== "all" && a.status !== state.filter) return false;
    if (!q) return true;
    return a.name.includes(q) || (qDigits.length >= 3 && a.phone.includes(qDigits));
  });

  // 최근 처리한 건은 위로
  if (state.filter !== "pending") visible.reverse();

  const list = $("#list");
  list.replaceChildren();
  if (visible.length === 0) {
    list.append(el("p", { class: "muted empty", text: "해당하는 신청이 없어요." }));
    return;
  }

  // 같은 이름이 여러 번 있으면 표시 (전화번호는 DB에서 중복 불가)
  const nameCount = new Map();
  for (const a of state.apps) nameCount.set(a.name, (nameCount.get(a.name) ?? 0) + 1);

  for (const app of visible) list.append(renderItem(app, nameCount.get(app.name) > 1));
}

function renderItem(app, sameName) {
  const item = el("article", { class: `item status-${app.status}` });

  const info = el("div", { class: "item-info" },
    el("div", { class: "item-title" },
      el("strong", { text: app.name }),
      el("span", { class: `badge ${app.status}`, text: STATUS_LABEL[app.status] }),
      sameName ? el("span", { class: "badge warn", text: "동명이인 확인" }) : null),
    el("div", { class: "muted small", text: `${formatPhone(app.phone)} · 신청 ${formatDate(app.created_at)}` }),
    app.status === "rejected" && app.reject_reason
      ? el("div", { class: "muted small", text: `반려 사유: ${app.reject_reason}` }) : null,
    app.reviewed_at
      ? el("div", { class: "muted small", text: `처리 ${formatDate(app.reviewed_at)} · ${app.reviewed_by ? "임원" : "자동 판독"}` })
      : null,
    renderAiBox(app));

  const actions = el("div", { class: "item-actions" });
  if (app.file_path) {
    actions.append(el("button", {
      class: "btn ghost", type: "button", text: "합격증 보기", onclick: () => openViewer(app),
    }));
  }
  if (app.status === "pending") {
    actions.append(
      el("button", { class: "btn approve", type: "button", text: "승인", onclick: (e) => decide(app, "approved", null, e.currentTarget) }),
      el("button", { class: "btn danger", type: "button", text: "반려", onclick: (e) => askReject(app, e.currentTarget) }),
    );
  }

  actions.append(...manageButtons(app, {
    table: "applications", bucket: "certificates", notify: alertList, reload: loadApps,
  }));

  item.append(info, actions);
  return item;
}

// 자동 판독 결과 표시
function renderAiBox(app) {
  if (!app.ai_checked_at) {
    return app.status === "pending"
      ? el("div", { class: "ai-box muted", text: "자동 판독 전이거나 판독 중이에요." })
      : null;
  }
  const ex = app.ai_extracted ?? {};
  const box = el("div", { class: "ai-box" },
    el("span", { class: `badge ${app.ai_passed ? "ai-pass" : "ai-fail"}`, text: app.ai_passed ? "판독 통과" : "임원 확인 필요" }),
    " ",
    el("span", { class: "muted", text: `${ex.engine === "gemini" ? "Gemini" : ex.engine === "ocr" ? "OCR" : "이전 자동 판독"} 결과: ${ex.university ?? "?"} · ${ex.department ?? "?"} · ${ex.applicant_name ?? "?"}` }));
  if (app.ai_reasons?.length) {
    box.append(el("ul", { class: "ai-reasons" }, app.ai_reasons.map((r) => el("li", { text: r }))));
  }
  if (ex.notes) box.append(el("div", { class: "muted small", text: `메모: ${ex.notes}` }));
  return box;
}

// ---------------------------------------------------------------------
// 합격증 보기 (60초짜리 임시 링크로만 열림)
// ---------------------------------------------------------------------

async function openViewer(app) {
  const viewer = $("#viewer");
  const body = $("#viewer-body");
  $("#viewer-title").textContent = `${app.name} · ${formatPhone(app.phone)}`;
  body.replaceChildren(el("p", { class: "muted", text: "불러오는 중…" }));
  viewer.showModal();

  const { data, error } = await supabase.storage.from("certificates").createSignedUrl(app.file_path, 60);
  if (error || !data?.signedUrl) {
    body.replaceChildren(el("p", { class: "error", text: "파일을 열 수 없어요. 이미 삭제되었을 수 있어요." }));
    return;
  }
  if (app.file_path.endsWith(".pdf")) {
    body.replaceChildren(el("a", {
      class: "btn primary", href: data.signedUrl, target: "_blank", rel: "noopener noreferrer", text: "PDF 열기 (60초 동안 유효)",
    }));
  } else {
    body.replaceChildren(el("img", { class: "cert", src: data.signedUrl, alt: `${app.name} 합격증` }));
  }
}

$("#viewer-close").addEventListener("click", () => {
  $("#viewer").close();
  $("#viewer-body").replaceChildren();
});

// ---------------------------------------------------------------------
// 승인 / 반려
// ---------------------------------------------------------------------

function askReject(app, button) {
  const dialog = $("#reject-dialog");
  $("#reject-form").reset();
  dialog.returnValue = "";
  dialog.showModal();
  dialog.addEventListener("close", function onClose() {
    dialog.removeEventListener("close", onClose);
    if (dialog.returnValue !== "confirm") return;
    const custom = $("#reject-custom").value.trim();
    const picked = $("#reject-form").querySelector("input[name=reason]:checked")?.value;
    decide(app, "rejected", custom || picked, button);
  });
}

async function decide(app, status, reason, button) {
  if (button) button.disabled = true;

  // 대기 중인 건만 처리 (다른 임원이 먼저 처리했으면 0건)
  const { data, error } = await supabase
    .from("applications")
    .update({
      status,
      reject_reason: status === "rejected" ? reason : null,
      reviewed_at: new Date().toISOString(),
      reviewed_by: state.session.user.id,
    })
    .eq("id", app.id)
    .eq("status", "pending")
    .select("id");

  if (error) {
    alertList("처리하지 못했어요. 다시 시도해 주세요.");
    if (button) button.disabled = false;
    return;
  }
  if (!data || data.length === 0) {
    alertList(`${app.name}님 신청은 다른 임원이 이미 처리했어요.`);
    await loadApps();
    return;
  }

  // 확인이 끝난 합격증은 바로 삭제
  if (app.file_path) {
    const { error: removeError } = await supabase.storage.from("certificates").remove([app.file_path]);
    if (!removeError) {
      await supabase.from("applications").update({ file_path: null }).eq("id", app.id);
    } else {
      console.warn("합격증 삭제 실패", removeError);
    }
  }

  await loadApps();
}

function alertList(message) {
  const box = $("#list-error");
  box.textContent = message;
  box.classList.remove("hidden");
  setTimeout(() => box.classList.add("hidden"), 5000);
}

// ---------------------------------------------------------------------
// 필터 / 검색 / 새로고침
// ---------------------------------------------------------------------

document.querySelectorAll("[data-filter]").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll("[data-filter]").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    state.filter = chip.dataset.filter;
    render();
  });
});

$("#search").addEventListener("input", (e) => {
  state.search = e.target.value;
  render();
});

$("#refresh-btn").addEventListener("click", loadApps);

// 검토 대기 화면을 보고 있을 때 30초마다 자동 새로고침
setInterval(() => {
  if (state.session && !document.hidden && !$("#viewer").open && !$("#reject-dialog").open) loadApps();
}, 30000);

// ---------------------------------------------------------------------
// 설정 (단톡방 링크·참여코드, 신청 받기)
// ---------------------------------------------------------------------

async function loadSettings() {
  const { data } = await supabase.from("settings").select("chat_link, chat_code, is_open, auto_approve").eq("id", 1).single();
  if (!data) return;
  $("#chat-link").value = data.chat_link ?? "";
  $("#chat-code").value = data.chat_code ?? "";
  $("#is-open").checked = data.is_open;
  $("#auto-approve").checked = data.auto_approve;
}

$("#settings-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("#settings-msg");
  const link = $("#chat-link").value.trim();
  if (link && !/^https:\/\//.test(link)) {
    msg.textContent = "링크는 https:// 로 시작해야 해요.";
    msg.classList.remove("hidden");
    return;
  }
  const { error } = await supabase.from("settings").update({
    chat_link: link || null,
    chat_code: $("#chat-code").value.trim() || null,
    is_open: $("#is-open").checked,
    auto_approve: $("#auto-approve").checked,
    updated_at: new Date().toISOString(),
  }).eq("id", 1);
  msg.textContent = error ? "저장하지 못했어요." : "저장했어요.";
  msg.classList.remove("hidden");
});

// ---------------------------------------------------------------------
// 시작
// ---------------------------------------------------------------------

const { data: { session } } = await supabase.auth.getSession();
const linkType = window.__authLinkType;
if (session && (linkType === "invite" || linkType === "recovery")) showPasswordForm();
else if (session) await enter(session);
else showLogin();
