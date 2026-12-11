import {esc, getSupabase} from "../fb.js";
import {requestPushPermission} from "../services/onesignalService.js";
import {confirmAction, el, field, pageGuide, showStudentOnboarding, toast} from "../ui.js";

export const profilePage = {
  async render({ role, profile }) {
    const subjectsList = Array.isArray(profile.subjects) && profile.subjects.length
      ? profile.subjects.join(", ")
      : "Assigned by teacher";

    if (role === "teacher") {
      return `
        ${pageGuide("Account & Alerts", "Your teacher account summary and optional browser notifications.")}
        <div class="panel" style="max-width:560px">
          <h2 class="h5 mb-3">Teacher account</h2>
          <dl class="row mb-3 small">
            <dt class="col-sm-4 text-muted">Full name</dt>
            <dd class="col-sm-8">${esc(profile.name)}</dd>
            <dt class="col-sm-4 text-muted">Email</dt>
            <dd class="col-sm-8">${esc(profile.email)}</dd>
            <dt class="col-sm-4 text-muted">Role</dt>
            <dd class="col-sm-8">Teacher</dd>
          </dl>
          <button type="button" class="btn btn-outline-dark btn-sm" id="enable-push">Enable browser alerts</button>
        </div>
      `;
    }

    return `
      ${pageGuide("Student & Guardian Profile", "View school details and update parent/guardian contact information.")}

      <div class="row g-4">
        <div class="col-lg-6">
          <div class="panel">
            <h2 class="h5 mb-3">Student details (Read-only)</h2>
            <button class="btn btn-outline-dark mb-3" id="student-tour">How to use Tution X</button>
            <dl class="row mb-0 small">
              <dt class="col-sm-4 text-muted">Full name</dt>
              <dd class="col-sm-8">${esc(profile.name)}</dd>
              <dt class="col-sm-4 text-muted">Student ID</dt>
              <dd class="col-sm-8"><code>${esc(profile.studentId || "-")}</code></dd>
              <dt class="col-sm-4 text-muted">Class</dt>
              <dd class="col-sm-8">Class ${esc(profile.classId || "-")}</dd>
              <dt class="col-sm-4 text-muted">Subjects</dt>
              <dd class="col-sm-8">${esc(subjectsList)}</dd>
              <dt class="col-sm-4 text-muted">Login username</dt>
              <dd class="col-sm-8">${esc(profile.username || profile.email)}</dd>
              <dt class="col-sm-4 text-muted">Email</dt>
              <dd class="col-sm-8">${esc(profile.email)}</dd>
              <dt class="col-sm-4 text-muted">Status</dt>
              <dd class="col-sm-8"><span class="pill ok">Active</span></dd>
            </dl>
            <p class="small text-muted mt-3 mb-0">Class assignment, subjects, and account status can only be changed by your teacher.</p>
          </div>
        </div>

        <div class="col-lg-6">
          <form class="panel mb-3" id="profile-form">
            <h2 class="h5 mb-1">Parent / guardian contact</h2>
            <p class="small text-muted mb-3">Keep parent or guardian phone and home address up to date.</p>
            ${field("guardianName", "Parent / guardian name", "text", 'maxlength="100"', profile.guardianName || "", false)}
            ${field("guardianPhone", "Parent / guardian phone", "tel", 'maxlength="20"', profile.guardianPhone || "", false)}
            ${field("address", "Home address", "text", 'maxlength="200"', profile.address || "", false)}
            <div class="d-flex flex-wrap gap-2">
              <button type="submit" class="btn btn-mark" id="save-profile">Save contact details</button>
              <a class="btn btn-outline-secondary" href="#family">Back to Family Information</a>
            </div>
          </form>

          <details class="tx-details">
            <summary>Browser push notifications (optional)</summary>
            <div class="pt-2">
              <p class="small text-muted mb-2">Receive browser alerts for live classes, fee reminders, and teacher notices when supported.</p>
              <button type="button" class="btn btn-outline-dark btn-sm" id="enable-push">Enable browser alerts</button>
            </div>
          </details>
        </div>
      </div>
    `;
  },

  wire({ user, profile, role }) {
    el("enable-push")?.addEventListener("click", async () => {
      const res = await requestPushPermission(user.id);
      toast(res.ok ? "OneSignal browser alerts enabled." : res.reason, res.ok ? "ok" : "info");
    });

    if (role !== "student") return;

    el("student-tour")?.addEventListener("click", () => showStudentOnboarding(user.id, {force: true}));

    el("profile-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.target));
      const guardianName = String(data.guardianName || "").trim();
      const guardianPhone = String(data.guardianPhone || "").trim();
      const address = String(data.address || "").trim();

      const ok = await confirmAction({
        title: "Save contact details",
        message: "Update parent/guardian contact name, phone number, and home address?",
        confirmLabel: "Save details"
      });
      if (!ok) return;

      const btn = el("save-profile");
      btn.disabled = true;
      btn.textContent = "Saving...";
      try {
        const supabase = await getSupabase();
        const {error} = await supabase
          .from("profiles")
          .update({
            guardian_name: guardianName,
            guardian_phone: guardianPhone,
            address,
            updated_at: new Date().toISOString()
          })
          .eq("id", user.id);
        if (error) throw error;
        profile.guardianName = guardianName;
        profile.guardianPhone = guardianPhone;
        profile.address = address;
        toast("Contact details updated.", "ok");
      } catch (err) {
        toast(err?.message || "Could not update contact details. Your inputs are still kept.", "bad");
      } finally {
        btn.disabled = false;
        btn.textContent = "Save contact details";
      }
    });
  }
};
