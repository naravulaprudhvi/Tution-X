import {getSupabase} from "./supabaseClient.js";

/**
 * Uploads a file to a private Supabase Storage bucket with MIME & byte-size validation.
 * Returns { storagePath, signedUrl }.
 */
export async function uploadPrivateFile({bucket, path, file, maxBytes, allowedMimes}) {
  if (!file) throw new Error("Choose a file first.");
  if (maxBytes && file.size > maxBytes) {
    throw new Error(`File exceeds maximum size of ${Math.round(maxBytes / (1024 * 1024))} MB.`);
  }
  if (allowedMimes && allowedMimes.size > 0 && file.type && !allowedMimes.has(file.type)) {
    throw new Error("Unsupported file type.");
  }

  const supabase = await getSupabase();
  const {error} = await supabase.storage.from(bucket).upload(path, file, {
    contentType: file.type || "application/octet-stream",
    upsert: true
  });
  if (error) throw new Error(error.message || "File upload failed.");

  const signedUrl = await getSignedFileUrl(bucket, path);
  return {storagePath: path, signedUrl};
}

export async function getSignedFileUrl(bucket, path, expiresInSec = 3600) {
  if (!bucket || !path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  const supabase = await getSupabase();
  const {data, error} = await supabase.storage.from(bucket).createSignedUrl(path, expiresInSec);
  if (error) return "";
  return data?.signedUrl || "";
}

export async function deletePrivateFile(bucket, path) {
  if (!bucket || !path) return;
  const supabase = await getSupabase();
  await supabase.storage.from(bucket).remove([path]).catch(() => {});
}
