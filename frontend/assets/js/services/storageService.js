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

export async function getSignedFileUrlsBatch(bucket, paths, expiresInSec = 3600) {
  const list = Array.isArray(paths) ? paths : [];
  if (!bucket || list.length === 0) return [];
  const results = new Array(list.length).fill("");
  const toSign = [];
  list.forEach((p, idx) => {
    if (!p) return;
    if (/^https?:\/\//i.test(p)) results[idx] = p;
    else toSign.push({idx, path: p});
  });
  if (toSign.length === 0) return results;

  const supabase = await getSupabase();
  try {
    const {data, error} = await supabase.storage
      .from(bucket)
      .createSignedUrls(toSign.map((item) => item.path), expiresInSec);
    if (!error && Array.isArray(data)) {
      data.forEach((entry, i) => {
        const target = toSign[i];
        if (target && entry?.signedUrl) results[target.idx] = entry.signedUrl;
      });
      return results;
    }
  } catch {
    // Fallback below if storage adapter lacks batch endpoint
  }

  const singleUrls = await Promise.all(toSign.map((item) => getSignedFileUrl(bucket, item.path, expiresInSec)));
  toSign.forEach((item, i) => {
    results[item.idx] = singleUrls[i] || "";
  });
  return results;
}

export async function deletePrivateFile(bucket, path) {
  if (!bucket || !path) return;
  const supabase = await getSupabase();
  await supabase.storage.from(bucket).remove([path]).catch(() => {});
}
