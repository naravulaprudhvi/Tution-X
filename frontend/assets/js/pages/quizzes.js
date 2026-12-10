import {callFn, esc, getSupabase} from "../fb.js";
import {normalizeRow} from "../services/databaseService.js";
import {
  confirmAction,
  el,
  emptyState,
  fetchRows,
  field,
  fmtDateTime,
  openModal,
  pageGuide,
  renderBar,
  renderTable,
  selectField,
  textareaField,
  toast,
  toLocalInputValue,
  toMs
} from "../ui.js";

const uiState = {
  typeFilter: "all",
  preStartQuiz: null,
  activeAttempt: null,
  analyticsQuiz: null,
  lastResult: null
};

let quizTimer = null;

function clearQuizTimer() {
  if (quizTimer) {
    clearInterval(quizTimer);
    quizTimer = null;
  }
}

function buildQuestionBlockHtml(idx, q = null) {
  const opts = q?.options || ["", "", "", ""];
  const isMulti = Boolean(q?.multiSelect);
  const correctSet = new Set(
    Array.isArray(q?.correct) ? q.correct : q?.correct !== undefined ? [q.correct] : [0]
  );

  return `
    <div class="panel mb-3 qb-item" data-idx="${idx}">
      <div class="d-flex justify-content-between align-items-center mb-2">
        <strong>Question ${idx + 1}</strong>
        <button type="button" class="btn btn-outline-danger btn-sm qb-remove">Remove</button>
      </div>
      <textarea class="form-control mb-2 qb-text" rows="2" placeholder="Question prompt" required>${esc(q?.text || "")}</textarea>
      <div class="row g-2 mb-2">
        ${[0, 1, 2, 3]
          .map(
            (o) =>
              `<div class="col-md-6">` +
              `<div class="input-group input-group-sm">` +
              `<span class="input-group-text">` +
              `<input class="form-check-input mt-0 qb-corr" type="checkbox" value="${o}" ${correctSet.has(o) ? "checked" : ""} aria-label="Mark option ${o + 1} correct">` +
              `</span>` +
              `<input type="text" class="form-control qb-opt" placeholder="Option ${o + 1}" value="${esc(opts[o] || "")}" required>` +
              `</div>` +
              `</div>`
          )
          .join("")}
      </div>
      <div class="d-flex flex-wrap gap-3 align-items-center">
        <label class="small d-flex align-items-center gap-1">
          Marks:
          <input type="number" class="form-control form-control-sm qb-marks" style="width:80px" min="1" max="100" value="${esc(q?.marks || 1)}" required>
        </label>
        <label class="form-check-label small d-flex align-items-center gap-1">
          <input type="checkbox" class="form-check-input qb-multi" ${isMulti ? "checked" : ""}>
          Allow multiple correct answers
        </label>
      </div>
    </div>
  `;
}

export const quizzesPage = {
  async render({role, user, profile}) {
    clearQuizTimer();
    const isTeacher = role === "teacher";

    if (!isTeacher && uiState.preStartQuiz) {
      const q = uiState.preStartQuiz;
      return `
        <div class="panel">
          <span class="small text-muted">${esc(q.subjectName || "Practice")} · ${q.type === "exam" ? "Online Exam" : "Practice Quiz"}</span>
          <h2 class="h4 mt-1 mb-2">${esc(q.title)}</h2>
          ${q.description ? `<p class="mb-3">${esc(q.description)}</p>` : ""}
          <div class="row g-2 mb-3 small">
            <div class="col-sm-4"><div class="p-2 border rounded" style="background:var(--bg)"><strong>Questions:</strong> ${esc(q.questionCount || 0)}</div></div>
            <div class="col-sm-4"><div class="p-2 border rounded" style="background:var(--bg)"><strong>Time limit:</strong> ${esc(q.durationMinutes || 15)} minutes</div></div>
            <div class="col-sm-4"><div class="p-2 border rounded" style="background:var(--bg)"><strong>Total marks:</strong> ${esc(q.totalMarks || q.questionCount || 0)}</div></div>
          </div>
          <p class="small text-muted mb-3">You can answer questions one by one and go back before submitting. Once you finish and send your answers, you cannot take this quiz a second time.</p>
          <div class="d-flex flex-wrap gap-2">
            <button type="button" class="btn btn-mark" id="confirm-begin-quiz" data-id="${esc(q.id)}">Begin quiz now</button>
            <button type="button" class="btn btn-outline-secondary" id="back-from-prestart">Go back</button>
          </div>
        </div>
      `;
    }

    if (!isTeacher && uiState.activeAttempt) {
      const {quiz, questions, currentIdx = 0, draftAnswers = []} = uiState.activeAttempt;
      const idx = Math.max(0, Math.min(questions.length - 1, currentIdx));
      const q = questions[idx];
      const savedAns = draftAnswers[idx];
      const selectedSet = new Set(
        Array.isArray(savedAns) ? savedAns.map(Number) : savedAns !== null && savedAns !== undefined ? [Number(savedAns)] : []
      );
      const inputType = q.multiSelect ? "checkbox" : "radio";
      const answeredCount = draftAnswers.filter((a) => (Array.isArray(a) ? a.length > 0 : a !== null && a !== undefined)).length;

      const pillsHtml = questions
        .map((_, qIdx) => {
          const ans = draftAnswers[qIdx];
          const isDone = Array.isArray(ans) ? ans.length > 0 : ans !== null && ans !== undefined;
          const cls = qIdx === idx ? "btn-mark" : isDone ? "btn-outline-success" : "btn-outline-secondary";
          return `<button type="button" class="btn ${cls} btn-sm q-jump" data-idx="${qIdx}">Q${qIdx + 1}</button>`;
        })
        .join("");

      return `
        <div class="tx-quiz-bar">
          <div>
            <strong>${esc(quiz.title)}</strong>
            <div class="small">Question ${idx + 1} of ${questions.length} · Answered ${answeredCount}/${questions.length}</div>
          </div>
          <div class="d-flex align-items-center gap-3">
            <span>Time left: <strong id="quiz-countdown">--:--</strong></span>
            <button type="button" class="btn btn-outline-light btn-sm" id="cancel-attempt">Exit</button>
          </div>
        </div>

        <div class="d-flex flex-wrap gap-1 mb-3">${pillsHtml}</div>

        <div class="panel mb-3" data-qidx="${idx}" data-multi="${q.multiSelect ? "1" : "0"}">
          <div class="d-flex justify-content-between align-items-start gap-2 mb-3">
            <h2 class="h5 m-0">Q${idx + 1}. ${esc(q.text)}</h2>
            <span class="small text-muted text-nowrap">${esc(q.marks || 1)} mark(s)${q.multiSelect ? " · Pick all correct" : ""}</span>
          </div>
          <div class="d-flex flex-column gap-2">
            ${(q.options || [])
              .map(
                (opt, oIdx) =>
                  `<label class="tx-quiz-opt">` +
                  `<input class="form-check-input m-0 q-ans" type="${inputType}" name="q_${idx}" value="${oIdx}" ${selectedSet.has(oIdx) ? "checked" : ""}>` +
                  `<span>${esc(opt)}</span>` +
                  `</label>`
              )
              .join("")}
          </div>
        </div>

        <div class="d-flex flex-wrap justify-content-between gap-2">
          <button type="button" class="btn btn-outline-dark" id="prev-q" ${idx === 0 ? "disabled" : ""}>← Previous question</button>
          <div class="d-flex flex-wrap gap-2">
            ${
              idx < questions.length - 1
                ? `<button type="button" class="btn btn-mark" id="next-q">Next question →</button>`
                : `<button type="button" class="btn btn-mark" id="submit-quiz-btn">Finish &amp; see score</button>`
            }
          </div>
        </div>
      `;
    }

    if (isTeacher && uiState.analyticsQuiz) {
      const qz = uiState.analyticsQuiz;
      const [attempts, keyRes, questions] = await Promise.all([
        fetchRows("quiz_attempts", (q) => q.eq("quiz_id", qz.id).order("submitted_at", {ascending: false})),
        callFn("getQuizKey", {quizId: qz.id}).catch(() => ({answers: []})),
        fetchRows("quiz_questions", (q) => q.eq("quiz_id", qz.id).order("question_index", {ascending: true}))
      ]);

      const submitted = attempts.filter((a) => a.status === "submitted" || a.score !== null);
      const keyAnswers = keyRes.answers || [];

      const qStatsRows = questions
        .map((q, idx) => {
          const expected = keyAnswers[idx];
          let correctCount = 0;
          for (const att of submitted) {
            const ans = att.answers ? att.answers[idx] : null;
            if (Array.isArray(expected)) {
              if (String(ans) === expected.join(",")) correctCount += 1;
            } else if (typeof expected === "string") {
              if (String(ans) === expected) correctCount += 1;
            } else if (ans === expected) {
              correctCount += 1;
            }
          }
          const pct = submitted.length ? Math.round((correctCount / submitted.length) * 100) : 0;
          return `<tr><td>Q${idx + 1}: ${esc(q.text.slice(0, 70))}</td><td>${correctCount} / ${submitted.length}</td><td style="min-width:130px">${pct}% ${renderBar(pct)}</td></tr>`;
        })
        .join("");

      const attRows = submitted
        .map(
          (a) =>
            `<tr>` +
            `<td><strong>${esc(a.studentName || a.studentUid)}</strong></td>` +
            `<td>${a.score !== null && a.score !== undefined ? `${esc(a.score)} / ${esc(a.total)}` : "Hidden (exam unpublished)"}</td>` +
            `<td>${esc(fmtDateTime(a.submittedAt))}</td>` +
            `</tr>`
        )
        .join("");

      return `
        <div class="mb-3 d-flex flex-wrap gap-2 justify-content-between align-items-center">
          <button type="button" class="btn btn-outline-dark btn-sm" id="back-quizzes">← Back to quizzes &amp; exams</button>
          ${qz.type === "exam" && !qz.resultsPublished ? `<button type="button" class="btn btn-mark btn-sm" id="pub-exam-results" data-id="${esc(qz.id)}">Publish exam results</button>` : ""}
        </div>
        <div class="panel mb-3">
          <h2 class="h5 mb-1">${esc(qz.title)} — Results &amp; question stats</h2>
          <div class="small text-muted">Class ${esc(qz.classId)} · ${submitted.length} submissions · Total marks: ${esc(qz.totalMarks || qz.questionCount)}</div>
        </div>
        <div class="row g-4">
          <div class="col-lg-6">
            <h3 class="h6">Student scores</h3>
            ${renderTable(["Student", "Score", "Submitted"], attRows, "No student submissions yet.")}
          </div>
          <div class="col-lg-6">
            <h3 class="h6">Per-question accuracy</h3>
            ${renderTable(["Question", "Correct", "Accuracy"], qStatsRows, "No questions found.")}
          </div>
        </div>
      `;
    }

    const stuClassId = Number(profile.classId);
    if (!isTeacher && (!Number.isInteger(stuClassId) || stuClassId < 1 || stuClassId > 10)) {
      return `${pageGuide("Practice Quizzes", "Answer questions one by one and check your score right away.")}${emptyState("Your class is not assigned yet. Ask your teacher to assign your class.")}`;
    }

    const quizzes = isTeacher
      ? await fetchRows("quizzes", (q) => q.order("created_at", {ascending: false}).limit(50))
      : await fetchRows("quizzes", (q) => q.eq("class_id", stuClassId).eq("published", true).limit(50));

    let attemptMap = new Map();
    if (!isTeacher) {
      const myAttempts = await fetchRows("quiz_attempts", (q) => q.eq("student_uid", user.id));
      attemptMap = new Map(myAttempts.map((a) => [a.quizId, a]));
    }

    const visible =
      uiState.typeFilter === "all"
        ? quizzes
        : quizzes.filter((q) => (q.type || "quiz") === uiState.typeFilter);

    const nowMs = Date.now();
    const rowsHtml = visible
      .map((q) => {
        const openMs = toMs(q.openAt);
        const closeMs = toMs(q.closeAt);
        const notOpen = openMs && nowMs < openMs;
        const closed = closeMs && nowMs > closeMs;

        if (isTeacher) {
          return (
            `<tr>` +
            `<td><strong>${esc(q.title)}</strong><div class="small text-muted">${esc(q.subjectName || "General")} · ${esc(q.questionCount || 0)} Qs · ${esc(q.totalMarks || 0)} marks</div></td>` +
            `<td><span class="pill ${q.type === "exam" ? "warn" : "ok"}">${esc(q.type || "quiz")}</span></td>` +
            `<td>Class ${esc(q.classId)}</td>` +
            `<td>${esc(q.durationMinutes || 15)} min</td>` +
            `<td><span class="pill ${q.published ? "ok" : "bad"}">${q.published ? "Published" : "Draft"}</span>${q.type === "exam" ? ` <span class="small text-muted">${q.resultsPublished ? "Results out" : "Results hidden"}</span>` : ""}</td>` +
            `<td class="text-nowrap">` +
            `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-quiz-stats" data-id="${esc(q.id)}">Results</button>` +
            `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-edit-quiz" data-id="${esc(q.id)}">Edit</button>` +
            `<button type="button" class="btn btn-outline-dark btn-sm me-1 btn-toggle-pub" data-id="${esc(q.id)}" data-pub="${q.published ? "1" : "0"}">${q.published ? "Unpublish" : "Publish"}</button>` +
            `<button type="button" class="btn btn-outline-danger btn-sm btn-del-quiz" data-id="${esc(q.id)}" data-title="${esc(q.title)}">Delete</button>` +
            `</td>` +
            `</tr>`
          );
        }

        const att = attemptMap.get(q.id);
        const submitted = att && (att.status === "submitted" || Boolean(att.submittedAt));
        const statusBadge = submitted
          ? att.resultsPublished === false
            ? `<span class="pill warn">Submitted (results pending)</span>`
            : `<span class="pill ok">Score: ${esc(att.score)} / ${esc(att.total)}</span>`
          : notOpen
            ? `<span class="pill warn">Opens ${esc(fmtDateTime(q.openAt))}</span>`
            : closed
              ? `<span class="pill bad">Closed</span>`
              : `<span class="pill ok">Open</span>`;

        const canTake = !submitted && !notOpen && !closed;

        return (
          `<tr>` +
          `<td><strong>${esc(q.title)}</strong><div class="small text-muted">${esc(q.subjectName || "General")} · ${esc(q.questionCount || 0)} Qs · ${esc(q.totalMarks || 0)} marks</div></td>` +
          `<td><span class="pill ${q.type === "exam" ? "warn" : "ok"}">${esc(q.type || "quiz")}</span></td>` +
          `<td>${esc(q.durationMinutes || 15)} min</td>` +
          `<td>${statusBadge}</td>` +
          `<td>${canTake ? `<button type="button" class="btn btn-mark btn-sm btn-start-quiz" data-id="${esc(q.id)}">${att?.status === "in_progress" ? "Resume" : "Start"}</button>` : submitted ? "Completed" : "Unavailable"}</td>` +
          `</tr>`
        );
      })
      .join("");

    const resultBanner = uiState.lastResult
      ? (() => {
          const res = uiState.lastResult;
          const pct = res.total ? Math.round((Number(res.score || 0) / Number(res.total)) * 100) : 0;
          let keyBreakdown = "";
          if (res.correctAnswers && Array.isArray(res.questions)) {
            keyBreakdown = `<div class="mt-3 border-top pt-2"><strong class="small d-block mb-2">Answer review</strong>${res.questions
              .map((q, i) => {
                const corr = res.correctAnswers[i];
                const stu = res.studentAnswers ? res.studentAnswers[i] : null;
                const formatPick = (val) => {
                  if (val === null || val === undefined) return "Not answered";
                  const arr = Array.isArray(val) ? val : [val];
                  return arr.map((idx) => q.options?.[idx] || `Option ${Number(idx) + 1}`).join(", ");
                };
                const isRight = Array.isArray(corr)
                  ? Array.isArray(stu) && [...corr].sort().join(",") === [...stu].sort().join(",")
                  : Number(stu) === Number(corr);
                return (
                  `<div class="small py-1 border-bottom">` +
                  `<strong>Q${i + 1}: ${esc(q.text)}</strong><br>` +
                  `<span class="${isRight ? "text-success" : "text-danger"}">Your answer: ${esc(formatPick(stu))}</span> · ` +
                  `<span class="text-muted">Correct answer: ${esc(formatPick(corr))}</span>` +
                  `</div>`
                );
              })
              .join("")}</div>`;
          }
          return `
            <div class="panel mb-3 border-success">
              <div class="d-flex justify-content-between align-items-start gap-2">
                <div>
                  <span class="pill ok mb-1">Quiz completed</span>
                  <h2 class="h5 mb-1">${esc(res.title)}</h2>
                  <div>${res.resultsPublished === false ? "Submitted! Your examination marks will appear once your teacher publishes results." : `Your score: <strong>${esc(res.score)} / ${esc(res.total)}</strong> (${pct}%)`}</div>
                </div>
                <button type="button" class="btn btn-outline-dark btn-sm" id="dismiss-res">Close</button>
              </div>
              ${keyBreakdown}
            </div>
          `;
        })()
      : "";

    const guideHtml = isTeacher
      ? ""
      : pageGuide("Practice Quizzes", "Answer questions one by one and check your score when finished.");

    const toolbar = `
      <div class="tx-toolbar">
        <select id="qz-type" class="form-select" style="max-width:190px" aria-label="Filter assessment type">
          <option value="all"${uiState.typeFilter === "all" ? " selected" : ""}>All quizzes &amp; exams</option>
          <option value="quiz"${uiState.typeFilter === "quiz" ? " selected" : ""}>Quizzes only</option>
          <option value="exam"${uiState.typeFilter === "exam" ? " selected" : ""}>Examinations only</option>
        </select>
        ${isTeacher ? `<button type="button" class="btn btn-mark" id="create-quiz">Create quiz / exam</button>` : ""}
      </div>
    `;

    const headers = isTeacher
      ? ["Title", "Type", "Class", "Duration", "Status", "Actions"]
      : ["Title", "Type", "Duration", "Status", "Action"];

    return `${guideHtml}${resultBanner}${toolbar}${renderTable(headers, rowsHtml, "No quizzes or examinations available yet.")}`;
  },

  wire({role}, navigate) {
    el("dismiss-res")?.addEventListener("click", async () => {
      uiState.lastResult = null;
      await navigate();
    });

    el("qz-type")?.addEventListener("change", async (e) => {
      uiState.typeFilter = e.target.value;
      await navigate();
    });

    if (role !== "teacher" && uiState.preStartQuiz) {
      el("back-from-prestart")?.addEventListener("click", async () => {
        uiState.preStartQuiz = null;
        await navigate();
      });

      el("confirm-begin-quiz")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        const quizId = btn.dataset.id;
        btn.disabled = true;
        btn.textContent = "Starting...";
        try {
          const supabase = await getSupabase();
          const [{data: quizRaw}, questions, startRes] = await Promise.all([
            supabase.from("quizzes").select("*").eq("id", quizId).maybeSingle(),
            fetchRows("quiz_questions", (q) => q.eq("quiz_id", quizId).order("question_index", {ascending: true})),
            callFn("startQuizAttempt", {quizId})
          ]);
          if (!quizRaw || !questions.length) {
            throw new Error("Quiz questions are not ready yet.");
          }
          uiState.preStartQuiz = null;
          uiState.lastResult = null;
          uiState.activeAttempt = {
            quiz: normalizeRow(quizRaw),
            questions,
            startedAtMs: startRes.startedAtMs,
            durationMinutes: startRes.durationMinutes,
            currentIdx: 0,
            draftAnswers: Array(questions.length).fill(null)
          };
          await navigate();
        } catch (err) {
          toast(err?.message || "Could not start quiz.", "bad");
          btn.disabled = false;
          btn.textContent = "Begin quiz now";
        }
      });
      return;
    }

    if (role !== "teacher" && uiState.activeAttempt) {
      const {quiz, questions, startedAtMs, durationMinutes, draftAnswers} = uiState.activeAttempt;
      const endMs = startedAtMs + durationMinutes * 60 * 1000;

      const captureCurrentAnswer = () => {
        const block = document.querySelector("[data-qidx]");
        if (!block) return;
        const qIdx = Number(block.dataset.qidx);
        const isMulti = block.dataset.multi === "1";
        const checked = Array.from(block.querySelectorAll(".q-ans:checked")).map((i) => Number(i.value));
        draftAnswers[qIdx] = isMulti ? (checked.length ? checked : null) : (checked.length ? checked[0] : null);
      };

      const submitAttempt = async (skipConfirm = false) => {
        captureCurrentAnswer();
        if (!skipConfirm) {
          const answeredCount = draftAnswers.filter((a) => (Array.isArray(a) ? a.length > 0 : a !== null && a !== undefined)).length;
          const ok = await confirmAction({
            title: "Finish quiz",
            message: `You answered ${answeredCount} of ${questions.length} questions. Send your answers now?`,
            confirmLabel: "Submit answers"
          });
          if (!ok) return;
        }

        clearQuizTimer();
        const btn = el("submit-quiz-btn");
        if (btn) {
          btn.disabled = true;
          btn.textContent = "Submitting...";
        }

        try {
          const res = await callFn("submitQuiz", {quizId: quiz.id, answers: draftAnswers});
          uiState.lastResult = {
            title: quiz.title,
            questions,
            studentAnswers: [...draftAnswers],
            ...res
          };
          uiState.activeAttempt = null;
          toast("Answers sent!", "ok");
          await navigate();
        } catch (err) {
          toast(err?.message || "Could not submit quiz. Your answers are still saved here — try again.", "bad");
          if (btn) {
            btn.disabled = false;
            btn.textContent = "Finish & see score";
          }
        }
      };

      const updateClock = () => {
        const remSec = Math.max(0, Math.floor((endMs - Date.now()) / 1000));
        const mm = String(Math.floor(remSec / 60)).padStart(2, "0");
        const ss = String(remSec % 60).padStart(2, "0");
        const clockEl = el("quiz-countdown");
        if (clockEl) clockEl.textContent = `${mm}:${ss}`;
        if (remSec <= 0) {
          submitAttempt(true);
        }
      };
      updateClock();
      quizTimer = setInterval(updateClock, 1000);

      document.querySelectorAll(".q-ans").forEach((inp) => {
        inp.addEventListener("change", captureCurrentAnswer);
      });

      el("prev-q")?.addEventListener("click", async () => {
        captureCurrentAnswer();
        uiState.activeAttempt.currentIdx = Math.max(0, uiState.activeAttempt.currentIdx - 1);
        await navigate();
      });

      el("next-q")?.addEventListener("click", async () => {
        captureCurrentAnswer();
        uiState.activeAttempt.currentIdx = Math.min(questions.length - 1, uiState.activeAttempt.currentIdx + 1);
        await navigate();
      });

      document.querySelectorAll(".q-jump").forEach((btn) => {
        btn.addEventListener("click", async () => {
          captureCurrentAnswer();
          uiState.activeAttempt.currentIdx = Number(btn.dataset.idx);
          await navigate();
        });
      });

      el("submit-quiz-btn")?.addEventListener("click", () => submitAttempt(false));

      el("cancel-attempt")?.addEventListener("click", async () => {
        clearQuizTimer();
        uiState.activeAttempt = null;
        await navigate();
      });

      return () => clearQuizTimer();
    }

    if (role === "teacher" && uiState.analyticsQuiz) {
      el("back-quizzes")?.addEventListener("click", async () => {
        uiState.analyticsQuiz = null;
        await navigate();
      });

      el("pub-exam-results")?.addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          await callFn("publishQuizResults", {
            quizId: btn.dataset.id,
            releaseAnswers: true
          });
          toast("Exam results published to students.", "ok");
          uiState.analyticsQuiz.resultsPublished = true;
          await navigate();
        } catch (err) {
          toast(err?.message || "Could not publish results.", "bad");
          btn.disabled = false;
        }
      });
      return;
    }

    if (role === "teacher") {
      const classOptions = Array.from({length: 10}, (_, i) => ({
        value: i + 1,
        label: `Class ${i + 1}`
      }));

      const openQuizModal = (existing = null, existingQs = null) => {
        const qBlocksHtml =
          existingQs && existingQs.length
            ? existingQs.map((q, idx) => buildQuestionBlockHtml(idx, q)).join("")
            : buildQuestionBlockHtml(0);

        openModal({
          title: existing ? `Edit ${existing.type === "exam" ? "examination" : "quiz"}` : "Create quiz / examination",
          submitLabel: existing ? "Update assessment" : "Save assessment",
          successMessage: existing ? "Assessment updated." : "Assessment saved.",
          html:
            `<div class="row g-2">` +
            `<div class="col-md-4">${selectField("type", "Type", [{value: "quiz", label: "Quiz"}, {value: "exam", label: "Examination"}], existing?.type || "quiz")}</div>` +
            `<div class="col-md-4">${selectField("classId", "Class", classOptions, existing?.classId || 5)}</div>` +
            `<div class="col-md-4">${field("durationMinutes", "Duration (min)", "number", 'min="1" max="240"', existing?.durationMinutes || "15")}</div>` +
            `</div>` +
            field("title", "Title", "text", 'maxlength="140" placeholder="Chapter 4 Science Quiz"', existing?.title || "") +
            field("subjectName", "Subject", "text", 'maxlength="60" placeholder="Science"', existing?.subjectName || "") +
            textareaField("description", "Instructions (optional)", existing?.description || "", 'maxlength="1000"', false) +
            `<div class="row g-2">` +
            `<div class="col-md-6">${field("openAt", "Open time (optional)", "datetime-local", "", toLocalInputValue(existing?.openAt), false)}</div>` +
            `<div class="col-md-6">${field("closeAt", "Close time (optional)", "datetime-local", "", toLocalInputValue(existing?.closeAt), false)}</div>` +
            `</div>` +
            `<div class="d-flex flex-wrap gap-3 mb-3">` +
            `<label class="form-check-label small"><input class="form-check-input me-1" type="checkbox" id="qz-pub" ${existing ? (existing.published ? "checked" : "") : "checked"}> Publish immediately</label>` +
            `<label class="form-check-label small"><input class="form-check-input me-1" type="checkbox" id="qz-rel" ${existing ? (existing.releaseAnswers ? "checked" : "") : "checked"}> Release correct answers after submit</label>` +
            `<label class="form-check-label small"><input class="form-check-input me-1" type="checkbox" id="qz-respub" ${existing?.resultsPublished ? "checked" : ""}> Auto-publish exam marks (for Exams)</label>` +
            `</div>` +
            `<div class="d-flex justify-content-between align-items-center mb-2">` +
            `<strong>Questions</strong>` +
            `<button type="button" class="btn btn-outline-dark btn-sm" id="qb-add">+ Add question</button>` +
            `</div>` +
            `<div id="qb-list">${qBlocksHtml}</div>`,
          onSubmit: async (data, formEl) => {
            const blocks = Array.from(formEl.querySelectorAll(".qb-item"));
            if (!blocks.length) throw new Error("Add at least 1 question.");

            const questions = blocks.map((b, idx) => {
              const text = b.querySelector(".qb-text").value.trim();
              const options = Array.from(b.querySelectorAll(".qb-opt")).map((i) => i.value.trim());
              const correctIndices = [];
              b.querySelectorAll(".qb-corr").forEach((chk, oIdx) => {
                if (chk.checked) correctIndices.push(oIdx);
              });
              if (!correctIndices.length) {
                throw new Error(`Check at least one correct option for Question ${idx + 1}.`);
              }
              return {
                text,
                options,
                marks: Number(b.querySelector(".qb-marks").value || 1),
                multiSelect: Boolean(b.querySelector(".qb-multi").checked),
                correctIndices
              };
            });

            await callFn("saveQuizWithKey", {
              ...(existing?.id ? {quizId: existing.id} : {}),
              type: data.type,
              classId: Number(data.classId),
              durationMinutes: Number(data.durationMinutes),
              title: data.title,
              subjectName: data.subjectName,
              description: data.description,
              openAt: data.openAt ? new Date(data.openAt).toISOString() : null,
              closeAt: data.closeAt ? new Date(data.closeAt).toISOString() : null,
              published: Boolean(formEl.querySelector("#qz-pub")?.checked),
              releaseAnswers: Boolean(formEl.querySelector("#qz-rel")?.checked),
              resultsPublished: Boolean(formEl.querySelector("#qz-respub")?.checked),
              questions
            });
          }
        });

        const reindex = () => {
          document.querySelectorAll(".qb-item").forEach((elItem, i) => {
            elItem.querySelector("strong").textContent = `Question ${i + 1}`;
          });
        };

        el("qb-list")?.addEventListener("click", (e) => {
          if (e.target.classList.contains("qb-remove")) {
            const items = document.querySelectorAll(".qb-item");
            if (items.length <= 1) {
              toast("At least one question is required.", "bad");
              return;
            }
            e.target.closest(".qb-item")?.remove();
            reindex();
          }
        });

        el("qb-add")?.addEventListener("click", () => {
          const count = document.querySelectorAll(".qb-item").length;
          el("qb-list").insertAdjacentHTML("beforeend", buildQuestionBlockHtml(count));
          reindex();
        });
      };

      el("create-quiz")?.addEventListener("click", () => openQuizModal());

      document.querySelectorAll(".btn-edit-quiz").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const id = btn.dataset.id;
          const supabase = await getSupabase();
          const [{data: qRaw}, qs, keyRes] = await Promise.all([
            supabase.from("quizzes").select("*").eq("id", id).maybeSingle(),
            fetchRows("quiz_questions", (q) => q.eq("quiz_id", id).order("question_index", {ascending: true})),
            callFn("getQuizKey", {quizId: id}).catch(() => ({answers: []}))
          ]);
          if (!qRaw) {
            toast("Quiz not found.", "bad");
            return;
          }
          const keyAnswers = keyRes.answers || [];
          const mergedQs = qs.map((q, idx) => {
            const ans = keyAnswers[idx];
            const correct = Array.isArray(ans)
              ? ans.map(Number)
              : typeof ans === "string"
                ? ans.split(",").map(Number).filter(Number.isFinite)
                : Number.isFinite(Number(ans))
                  ? [Number(ans)]
                  : [0];
            return {...q, correct};
          });
          openQuizModal(normalizeRow(qRaw), mergedQs);
        });
      });

      document.querySelectorAll(".btn-quiz-stats").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const supabase = await getSupabase();
          const {data} = await supabase.from("quizzes").select("*").eq("id", btn.dataset.id).maybeSingle();
          if (data) {
            uiState.analyticsQuiz = normalizeRow(data);
            await navigate();
          }
        });
      });

      document.querySelectorAll(".btn-toggle-pub").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const next = btn.dataset.pub !== "1";
          const supabase = await getSupabase();
          const {error} = await supabase.from("quizzes").update({published: next}).eq("id", btn.dataset.id);
          if (error) {
            toast(error.message || "Could not update quiz status.", "bad");
            return;
          }
          toast(next ? "Assessment published." : "Assessment unpublished.", "ok");
          await navigate();
        });
      });

      document.querySelectorAll(".btn-del-quiz").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const ok = await confirmAction({
            title: "Delete assessment",
            message: `Delete "${btn.dataset.title}" along with its questions and answer key?`,
            confirmLabel: "Delete assessment",
            danger: true
          });
          if (!ok) return;
          btn.disabled = true;
          try {
            await callFn("deleteQuiz", {quizId: btn.dataset.id});
            toast("Assessment deleted.", "ok");
            await navigate();
          } catch (err) {
            toast(err?.message || "Could not delete assessment.", "bad");
            btn.disabled = false;
          }
        });
      });

      return;
    }

    document.querySelectorAll(".btn-start-quiz").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const isResume = btn.textContent.trim().toLowerCase() === "resume";
        const quizId = btn.dataset.id;
        btn.disabled = true;
        btn.textContent = "Loading...";
        try {
          const supabase = await getSupabase();
          const {data: quizRaw} = await supabase.from("quizzes").select("*").eq("id", quizId).maybeSingle();
          if (!quizRaw) {
            throw new Error("Quiz could not be found.");
          }
          const quizData = normalizeRow(quizRaw);
          if (!isResume) {
            uiState.preStartQuiz = quizData;
            await navigate();
            return;
          }
          const [questions, startRes] = await Promise.all([
            fetchRows("quiz_questions", (q) => q.eq("quiz_id", quizId).order("question_index", {ascending: true})),
            callFn("startQuizAttempt", {quizId})
          ]);
          if (!questions.length) {
            throw new Error("Quiz questions are not ready yet.");
          }
          uiState.lastResult = null;
          uiState.activeAttempt = {
            quiz: quizData,
            questions,
            startedAtMs: startRes.startedAtMs,
            durationMinutes: startRes.durationMinutes,
            currentIdx: 0,
            draftAnswers: Array(questions.length).fill(null)
          };
          await navigate();
        } catch (err) {
          toast(err?.message || "Could not open quiz.", "bad");
          btn.disabled = false;
          btn.textContent = isResume ? "Resume" : "Start";
        }
      });
    });
  }
};
