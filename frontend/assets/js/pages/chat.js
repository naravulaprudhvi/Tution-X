import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { callFn, db, esc } from "../fb.js";
import { el, emptyState, fetchRows, fmtDateTime, pageGuide, toast } from "../ui.js";

const uiState = {
  selectedUid: ""
};

let unsubConvs = null;
let unsubMsgs = null;

function stopListeners() {
  if (unsubConvs) {
    unsubConvs();
    unsubConvs = null;
  }
  if (unsubMsgs) {
    unsubMsgs();
    unsubMsgs = null;
  }
}

function getQueryUid() {
  const hash = location.hash || "";
  const idx = hash.indexOf("?");
  if (idx === -1) return "";
  return new URLSearchParams(hash.slice(idx + 1)).get("uid") || "";
}

export const chatPage = {
  async render({ role, user }) {
    stopListeners();
    const qUid = getQueryUid();
    if (qUid) uiState.selectedUid = qUid;

    let contacts = [];
    if (role === "teacher") {
      const students = await fetchRows("users", where("role", "==", "student"), where("active", "==", true), orderBy("name"), limit(100));
      contacts = students.map((s) => ({
        uid: s.id,
        name: s.name,
        meta: `Class ${s.classId}`
      }));
    } else {
      const res = await callFn("listTeachersForChat", {});
      contacts = (res.teachers || []).map((t) => ({
        uid: t.uid,
        name: t.name,
        meta: "Teacher"
      }));
    }

    if (!uiState.selectedUid && contacts.length) {
      uiState.selectedUid = contacts[0].uid;
    }

    const activeContact = contacts.find((c) => c.uid === uiState.selectedUid) || null;

    return `
      ${role !== "teacher" ? pageGuide("Chat with Teacher", "Ask a question or message your teacher. Messages stay saved safely.") : ""}
      <div class="tx-chat-grid">
        <div class="tx-chat-list" id="chat-contacts">
          ${contacts.length ? `<div class="p-2 border-bottom"><input id="chat-search" type="search" class="form-control form-control-sm" placeholder="Search contacts..." aria-label="Search chat contacts"></div>` : ""}
          ${
            contacts.length
              ? contacts
                  .map(
                    (c) =>
                      `<button type="button" class="tx-chat-item ${c.uid === uiState.selectedUid ? "on" : ""}" data-uid="${esc(c.uid)}">` +
                      `<div class="d-flex justify-content-between align-items-center">` +
                      `<strong>${esc(c.name)}</strong>` +
                      `<span class="tx-badge d-none" id="unread_${esc(c.uid)}">0</span>` +
                      `</div>` +
                      `<div class="small text-muted">${esc(c.meta)}</div>` +
                      `</button>`
                  )
                  .join("")
              : emptyState("No contacts available.")
          }
        </div>

        <div class="tx-chat-thread">
          <div class="p-3 border-bottom d-flex justify-content-between align-items-center">
            <strong id="chat-peer-name">${activeContact ? `${role !== "teacher" ? "Teacher: " : ""}${esc(activeContact.name)}` : "Select a conversation"}</strong>
            <span class="small text-muted">${activeContact ? esc(activeContact.meta) : ""}</span>
          </div>
          <div class="tx-chat-msgs" id="chat-msgs">
            ${activeContact ? emptyState("Loading messages...") : emptyState("Choose a contact on the left to start messaging.")}
          </div>
          <form id="chat-form" class="p-2 border-top d-flex gap-2" ${activeContact ? "" : "hidden"}>
            <input id="chat-input" class="form-control" placeholder="Type your message here..." maxlength="2000" aria-label="Message text" required>
            <button type="submit" class="btn btn-mark text-nowrap" id="chat-send">Send</button>
          </form>
        </div>
      </div>
    `;
  },

  wire({ role, user }, navigate) {
    stopListeners();

    const attachMessages = (otherUid) => {
      if (unsubMsgs) {
        unsubMsgs();
        unsubMsgs = null;
      }
      if (!otherUid) return;

      const teacherUid = role === "teacher" ? user.uid : otherUid;
      const peerUid = role !== "teacher" ? user.uid : otherUid;
      const convId = `${teacherUid}_${peerUid}`;

      callFn("markConversationRead", { convId }).catch(() => {});

      const msgQuery = query(
        collection(db, "conversations", convId, "messages"),
        orderBy("createdAt", "asc"),
        limit(100)
      );

      unsubMsgs = onSnapshot(
        msgQuery,
        (snap) => {
          const box = el("chat-msgs");
          if (!box) return;
          if (snap.empty) {
            box.innerHTML = emptyState("No messages yet. Say hello below.");
            return;
          }
          box.innerHTML = snap.docs
            .map((d) => {
              const m = d.data();
              const isOut = m.senderUid === user.uid;
              const whoLabel = isOut ? "Sent by You" : (role === "teacher" ? "Student" : "Received from Teacher");
              return (
                `<div class="tx-msg ${isOut ? "out" : "in"}">` +
                `<div>${esc(m.text)}</div>` +
                `<div class="tx-msg-meta">${esc(whoLabel)} · ${esc(fmtDateTime(m.createdAt))}</div>` +
                `</div>`
              );
            })
            .join("");
          box.scrollTop = box.scrollHeight;
        },
        () => {
          const box = el("chat-msgs");
          if (box) box.innerHTML = emptyState("No messages yet. Send the first message below.");
        }
      );
    };

    // Real-time unread count indicators across conversations
    const convQuery = query(
      collection(db, "conversations"),
      where("participants", "array-contains", user.uid)
    );
    unsubConvs = onSnapshot(
      convQuery,
      (snap) => {
        snap.docs.forEach((d) => {
          const c = d.data();
          const otherUid = role === "teacher" ? c.studentUid : c.teacherUid;
          const unread = Number((c.unreadBy && c.unreadBy[user.uid]) || 0);
          const badge = el(`unread_${otherUid}`);
          if (badge) {
            badge.textContent = String(unread);
            badge.classList.toggle("d-none", unread === 0 || otherUid === uiState.selectedUid);
          }
        });
      },
      () => {}
    );

    if (uiState.selectedUid) {
      attachMessages(uiState.selectedUid);
    }

    el("chat-search")?.addEventListener("input", (e) => {
      const q = String(e.target.value || "").trim().toLowerCase();
      document.querySelectorAll(".tx-chat-item").forEach((btn) => {
        const text = btn.textContent.toLowerCase();
        btn.classList.toggle("d-none", Boolean(q) && !text.includes(q));
      });
    });

    document.querySelectorAll(".tx-chat-item").forEach((btn) => {
      btn.addEventListener("click", async () => {
        uiState.selectedUid = btn.dataset.uid;
        await navigate();
      });
    });

    el("chat-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!uiState.selectedUid) return;
      const input = el("chat-input");
      const text = input.value.trim();
      if (!text) return;

      const sendBtn = el("chat-send");
      sendBtn.disabled = true;
      try {
        await callFn("sendChatMessage", {
          recipientUid: uiState.selectedUid,
          text
        });
        input.value = "";
        input.focus();
      } catch (err) {
        toast(err?.message || "Could not send message.", "bad");
      } finally {
        sendBtn.disabled = false;
      }
    });

    return stopListeners;
  }
};
