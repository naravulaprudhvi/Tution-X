import {esc, apiCall, getSupabase} from "./services/supabaseClient.js";
import {requestPushPermission} from "./services/onesignalService.js";
import {signOutAccount, fetchOwnProfile, isLocalHost} from "./services/authService.js";
import {queryTable, queryCount, queryPaginated, normalizeRow} from "./services/databaseService.js";
import {uploadPrivateFile, getSignedFileUrl, getSignedFileUrlsBatch, deletePrivateFile} from "./services/storageService.js";
import {subscribeTableChanges, unsubscribeChannel, unsubscribeAllChannels} from "./services/realtimeService.js";

export {
  esc,
  apiCall,
  apiCall as callFn,
  getSupabase,
  signOutAccount,
  fetchOwnProfile,
  isLocalHost,
  queryTable,
  queryCount,
  queryPaginated,
  normalizeRow,
  uploadPrivateFile,
  getSignedFileUrl,
  getSignedFileUrlsBatch,
  deletePrivateFile,
  subscribeTableChanges,
  unsubscribeChannel,
  unsubscribeAllChannels
};

export async function enablePushNotifications(uid) {
  return requestPushPermission(uid);
}
