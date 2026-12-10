import {getSupabase} from "./supabaseClient.js";

const activeChannels = new Map();

/**
 * Subscribes to Supabase Realtime postgres_changes with channel deduplication and clean unsubscribe.
 */
export async function subscribeTableChanges(channelKey, config, onChange) {
  await unsubscribeChannel(channelKey);
  const supabase = await getSupabase();
  const ch = supabase
    .channel(channelKey)
    .on("postgres_changes", config, (payload) => {
      onChange(payload);
    })
    .subscribe();

  activeChannels.set(channelKey, ch);
  return () => unsubscribeChannel(channelKey);
}

export async function unsubscribeChannel(channelKey) {
  const ch = activeChannels.get(channelKey);
  if (!ch) return;
  activeChannels.delete(channelKey);
  try {
    const supabase = await getSupabase();
    await supabase.removeChannel(ch);
  } catch {
    // ignore cleanup error on sign-out
  }
}

export async function unsubscribeAllChannels() {
  const keys = Array.from(activeChannels.keys());
  for (const k of keys) {
    await unsubscribeChannel(k);
  }
}
