import {getSupabase} from "./supabaseClient.js";
import {logoutOneSignal} from "./onesignalService.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
export const isLocalHost = LOCAL_HOSTS.has(location.hostname);

export async function getCurrentSession() {
  const supabase = await getSupabase();
  const {data, error} = await supabase.auth.getSession();
  if (error) throw error;
  return data.session || null;
}

export async function signInWithEmail(email, password) {
  const supabase = await getSupabase();
  const {data, error} = await supabase.auth.signInWithPassword({email, password});
  if (error) throw error;
  return data;
}

export async function sendPasswordReset(email) {
  const supabase = await getSupabase();
  const redirectTo = `${location.origin}/index.html`;
  const {error} = await supabase.auth.resetPasswordForEmail(email, {redirectTo});
  if (error) throw error;
}

export async function updatePassword(newPassword) {
  const supabase = await getSupabase();
  const {error} = await supabase.auth.updateUser({password: newPassword});
  if (error) throw error;
}

export async function signOutAccount() {
  await logoutOneSignal().catch(() => {});
  const supabase = await getSupabase();
  await supabase.auth.signOut().catch(() => {});
}

export async function fetchOwnProfile(uid) {
  const supabase = await getSupabase();
  const {data, error} = await supabase.from("profiles").select("*").eq("id", uid).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return normalizeProfile(data);
}

export function normalizeProfile(p) {
  if (!p) return null;
  return {
    ...p,
    id: p.id,
    classId: p.class_id,
    studentId: p.student_id,
    phoneNumber: p.phone_number,
    guardianName: p.guardian_name || "",
    guardianPhone: p.guardian_phone || "",
    createdAt: p.created_at,
    updatedAt: p.updated_at
  };
}

export async function subscribeAuthChanges(callback) {
  const supabase = await getSupabase();
  const {data} = supabase.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });
  return () => data.subscription.unsubscribe();
}
