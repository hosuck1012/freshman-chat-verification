import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { CONFIG } from "./config.js";

export const supabase = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
export { CONFIG };

export const $ = (sel, root = document) => root.querySelector(sel);

// 사용자 입력은 항상 textContent 로 넣어서 XSS 를 막습니다.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child == null) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function onlyDigits(value) {
  return String(value ?? "").replace(/\D/g, "");
}

export function formatPhone(value) {
  const d = onlyDigits(value);
  if (d.length === 11) return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  return d;
}

export function isValidPhone(value) {
  return /^01[0-9]{8,9}$/.test(onlyDigits(value));
}

export function formatDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString("ko-KR", {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

// 서버에서 온 에러 코드를 한국어 안내로 바꿉니다.
const ERROR_MESSAGES = {
  CLOSED: "지금은 신청 기간이 아닙니다.",
  NO_CONSENT: "개인정보 수집·이용에 동의해 주세요.",
  BAD_NAME: "이름을 2~20자로 입력해 주세요.",
  BAD_PHONE: "휴대폰 번호를 정확히 입력해 주세요.",
  BAD_GENDER: "성별을 선택해 주세요.",
  BAD_FILE: "합격증 파일이 제대로 올라가지 않았습니다. 다시 시도해 주세요.",
  DUPLICATE: "이미 신청된 번호입니다. '결과 조회'에서 확인해 주세요.",
};

export function friendlyError(error) {
  const msg = error?.message ?? String(error);
  for (const [code, text] of Object.entries(ERROR_MESSAGES)) {
    if (msg.includes(code)) return text;
  }
  if (/network|fetch/i.test(msg)) return "인터넷 연결을 확인하고 다시 시도해 주세요.";
  return "문제가 생겼습니다. 잠시 후 다시 시도해 주세요.";
}

export function fillCommonText() {
  document.querySelectorAll("[data-council]").forEach((n) => (n.textContent = CONFIG.COUNCIL_NAME));
  document.querySelectorAll("[data-dept]").forEach((n) => (n.textContent = CONFIG.DEPT_NAME));
  document.querySelectorAll("[data-retention]").forEach((n) => (n.textContent = CONFIG.RETENTION_UNTIL));
  document.querySelectorAll("[data-contact]").forEach((n) => (n.textContent = CONFIG.CONTACT));
}

// 신청 결과 카드 (신청 직후 화면과 결과 조회 화면에서 같이 씀)
export function renderResult(container, data) {
  container.replaceChildren();

  if (!data?.found) {
    container.append(el("div", { class: "card notice" },
      el("p", { text: "일치하는 신청을 찾지 못했어요. 번호와 코드를 다시 확인해 주세요." })));
    return;
  }

  if (data.status === "pending") {
    container.append(el("div", { class: "card notice" },
      el("h2", { text: "학생회가 직접 확인하고 있어요 ⏳" }),
      el("p", { text: `${data.name}님의 합격증을 임원이 확인한 뒤 알려 드릴게요. 나중에 결과 조회에서 다시 확인해 주세요.` })));
    return;
  }

  if (data.status === "rejected") {
    container.append(el("div", { class: "card danger" },
      el("h2", { text: "다시 확인이 필요해요" }),
      el("p", { text: `사유: ${data.reject_reason || "합격증을 확인할 수 없음"}` }),
      el("p", { text: "학교·학과·이름이 잘 보이게 다시 찍어서, 같은 번호로 다시 신청해 주세요." }),
      el("a", { class: "btn primary full", href: "index.html", text: "다시 신청하기" })));
    return;
  }

  const card = el("div", { class: "card success" },
    el("h2", { text: `${data.name}님, 인증 완료! 🎉` }),
    el("p", { text: `${CONFIG.DEPT_NAME} 단톡방에 들어와 주세요.` }));

  if (data.chat_link && /^https:\/\//.test(data.chat_link)) {
    card.append(el("a", {
      class: "btn primary full", href: data.chat_link, target: "_blank", rel: "noopener noreferrer",
      text: "단톡방 입장하기",
    }));
  }
  if (data.chat_code) {
    card.append(
      el("p", { class: "muted", text: "참여코드" }),
      el("div", { class: "code-display", text: data.chat_code }),
    );
  }
  if (!data.chat_link && !data.chat_code) {
    card.append(el("p", { text: "단톡방 정보가 곧 등록될 예정이에요. 잠시 후 결과 조회에서 다시 확인해 주세요." }));
  }
  card.append(el("p", { class: "muted small", text: "참여코드는 다른 사람에게 공유하지 말아 주세요." }));
  container.append(card);
}

// 환영회 신청 결과 카드
export function renderWelcomeResult(container, data) {
  container.replaceChildren();

  if (!data?.found) {
    container.append(el("div", { class: "card notice" },
      el("p", { text: "일치하는 신청을 찾지 못했어요. 번호와 코드를 다시 확인해 주세요." })));
    return;
  }

  if (data.status === "pending") {
    container.append(el("div", { class: "card notice" },
      el("h2", { text: "학생회가 직접 확인하고 있어요 ⏳" }),
      el("p", { text: `${data.name}님의 입금 내역을 임원이 확인한 뒤 확정해 드릴게요. 나중에 결과 조회에서 다시 확인해 주세요.` })));
    return;
  }

  if (data.status === "rejected") {
    container.append(el("div", { class: "card danger" },
      el("h2", { text: "다시 확인이 필요해요" }),
      el("p", { text: `사유: ${data.reject_reason || "입금 내역을 확인할 수 없음"}` }),
      el("p", { text: "금액·받는 분·입금자명·이체 날짜가 모두 보이게 다시 캡처해서, 같은 번호로 다시 신청해 주세요. 이미 이체했다면 다시 이체하지 마세요!" }),
      el("a", { class: "btn primary full", href: "welcome.html", text: "다시 신청하기" })));
    return;
  }

  container.append(el("div", { class: "card success" },
    el("h2", { text: `${data.name}님, 참가 확정! 🎉` }),
    el("p", { text: `${data.event_name || "환영회"}에서 만나요.` }),
    data.event_info ? el("p", { class: "pre", text: data.event_info }) : null));
}

// 관리자 목록의 공통 버튼: 조회 코드 보기, 대기로 되돌리기, 삭제
// opts: { table, bucket, notify(메시지), reload() }
export function manageButtons(app, { table, bucket, notify, reload }) {
  const who = `${app.name} (${formatPhone(app.phone)})`;
  const inSheet = !!app.sheet_synced_at;

  // 화면을 불러온 뒤 상태가 바뀌었거나 다시 신청한 건은 건드리지 않음
  const same = (query) => query.eq("id", app.id).eq("status", app.status).eq("lookup_code", app.lookup_code).select("id");

  const finish = async (button, { data, error }, done) => {
    if (error) {
      button.disabled = false;
      return notify("처리하지 못했어요. 다시 시도해 주세요.");
    }
    await reload();
    notify(data?.length ? done : `${app.name}님 신청이 그 사이에 바뀌었어요. 다시 확인해 주세요.`);
  };

  const codeBtn = el("button", {
    class: "btn ghost", type: "button", text: "조회 코드",
    onclick: () => window.alert(`${who}\n조회 코드: ${app.lookup_code}\n\n본인이 맞는지 확인한 뒤 알려 주세요.`),
  });

  const revertBtn = app.status === "pending" ? null : el("button", {
    class: "btn ghost", type: "button", text: "대기로 되돌리기",
    onclick: async (e) => {
      const button = e.currentTarget;
      const sheetNote = inSheet ? "\n\n구글 시트에 있는 이 사람의 줄은 직접 지워 주세요. 다시 확정하면 새 줄이 추가돼요." : "";
      if (!window.confirm(`${who} 신청을 대기 상태로 되돌릴까요?\n이미 삭제된 첨부 파일은 돌아오지 않아요.${sheetNote}`)) return;
      button.disabled = true;
      const update = { status: "pending", reject_reason: null, reviewed_at: null, reviewed_by: null };
      if (inSheet) update.sheet_synced_at = null;
      await finish(button, await same(supabase.from(table).update(update)), `${app.name}님 신청을 대기로 되돌렸어요.`);
    },
  });

  const deleteBtn = el("button", {
    class: "btn ghost", type: "button", text: "삭제",
    onclick: async (e) => {
      const button = e.currentTarget;
      const sheetNote = inSheet ? "\n구글 시트에 있는 이 사람의 줄은 직접 지워 주세요." : "";
      if (!window.confirm(`${who} 신청을 완전히 삭제할까요?\n되돌릴 수 없고, 같은 번호로 다시 신청할 수 있게 돼요.${sheetNote}`)) return;
      button.disabled = true;
      if (app.file_path) {
        const { error } = await supabase.storage.from(bucket).remove([app.file_path]);
        if (error) {
          button.disabled = false;
          return notify("첨부 파일을 지우지 못해서 삭제를 멈췄어요. 다시 시도해 주세요.");
        }
      }
      await finish(button, await same(supabase.from(table).delete()), `${app.name}님 신청을 삭제했어요.`);
    },
  });

  return [codeBtn, revertBtn, deleteBtn].filter(Boolean);
}

export const STATUS_LABEL = {
  pending: "검토 중",
  approved: "승인",
  rejected: "반려",
};
