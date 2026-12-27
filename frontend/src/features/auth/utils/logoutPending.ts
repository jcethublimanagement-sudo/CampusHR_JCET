// Set when a sign-out did not reach the server, so its refresh cookie is still
// valid. The next visit finishes the sign-out instead of restoring the session.
const KEY = 'campushr-logout-pending';

export function isLogoutPending(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function setLogoutPending(pending: boolean) {
  try {
    if (pending) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Storage is blocked: the message shown at sign-out is the only reminder.
  }
}
