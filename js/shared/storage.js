// Browser preferences are optional in restricted and file:// contexts.
const store = {
  get(key) {
    try {
      return localStorage.getItem(key) ?? sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  persistent(key) {
    try {
      return localStorage.getItem(key) !== null;
    } catch {
      return false;
    }
  },
  set(key, value, keep = true) {
    try {
      const storage = keep ? localStorage : sessionStorage;
      storage.setItem(key, value);
      (keep ? sessionStorage : localStorage).removeItem(key);
    } catch {
      /* A full or disabled store leaves the current session usable. */
    }
  },
  del(key) {
    try {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    } catch {
      /* Storage is optional. */
    }
  }
};

export { store };
