// Learning stats per Polish word, grammar course lesson, and learning path node,
// stored in this browser (localStorage) and synced with api/stats.php.
// Same format as the stats of the /vocs skill (see js/srs.js).
// Without a server (GitHub Pages) the app only reads progress/stats.json.
const STATS_KEY = "vipervocs-stats";
const LEGACY_COURSE_KEY = "course";
const LEGACY_PATH_KEY = "vipervocs-path";
const SERVER_KEY = "vipervocs-key";
const API_URL = "api/stats.php";

const vocabStats = {
  migrated: false,

  migrateLegacy(data) {
    if (this.migrated) return data;
    this.migrated = true;
    let legacyCourse = null;
    let legacyPath = null;
    try {
      const rawCourse = localStorage.getItem(LEGACY_COURSE_KEY);
      if (rawCourse) {
        const parsed = JSON.parse(rawCourse);
        if (parsed && typeof parsed === "object") legacyCourse = parsed;
      }
    } catch (e) { /* ignore malformed legacy data */ }
    try {
      const rawPath = localStorage.getItem(LEGACY_PATH_KEY);
      if (rawPath) {
        const parsed = JSON.parse(rawPath);
        if (parsed && parsed.completed && typeof parsed.completed === "object") legacyPath = parsed.completed;
      }
    } catch (e) { /* ignore malformed legacy data */ }

    if (!legacyCourse && !legacyPath) return data;

    const merged = vocabSrs.merge(
      { version: 2, words: {}, course: legacyCourse || {}, path: legacyPath || {} },
      data
    );
    if (this.save(merged)) {
      try {
        if (legacyCourse) localStorage.removeItem(LEGACY_COURSE_KEY);
        if (legacyPath) localStorage.removeItem(LEGACY_PATH_KEY);
      } catch (e) { /* ignore */ }
    }
    return merged;
  },

  load() {
    let data = { version: 2, words: {}, course: {}, path: {} };
    try {
      const raw = JSON.parse(localStorage.getItem(STATS_KEY));
      if (raw && typeof raw === "object") {
        data = {
          version: 2,
          words: raw.words && typeof raw.words === "object" ? raw.words : {},
          course: raw.course && typeof raw.course === "object" ? raw.course : {},
          path: raw.path && typeof raw.path === "object" ? raw.path : {},
        };
      }
    } catch (e) { /* fall through to empty stats */ }
    return this.migrateLegacy(data);
  },

  save(data) {
    try {
      localStorage.setItem(STATS_KEY, JSON.stringify({
        version: 2,
        words: data.words || {},
        course: data.course || {},
        path: data.path || {},
      }));
      return true;
    } catch (e) {
      console.warn("Lernstand konnte nicht gespeichert werden", e);
      return false;
    }
  },

  record(pl, de, correct) {
    const data = this.load();
    vocabSrs.update(data.words, pl, de, correct);
    this.save(data);
    this.scheduleSync();
  },

  courseProgress() {
    return this.load().course;
  },

  setCourse(key, entry) {
    const data = this.load();
    data.course[key] = {
      done: entry.done !== false,
      last: entry.last || vocabSrs.today(),
      updated: typeof entry.updated === "number" ? entry.updated : Date.now(),
      ...(typeof entry.best === "number" ? { best: entry.best } : {}),
    };
    this.save(data);
    this.scheduleSync();
  },

  pathProgress() {
    return this.load().path;
  },

  setPath(nodeId, entry) {
    this.setPathBatch([[nodeId, entry]]);
  },

  setPathBatch(entries) {
    if (!entries || !entries.length) return;
    const data = this.load();
    const now = Date.now();
    const day = vocabSrs.today();
    for (const [nodeId, entry] of entries) {
      data.path[nodeId] = {
        done: entry.done !== false,
        last: entry.last || day,
        updated: typeof entry.updated === "number" ? entry.updated : now,
        ...(typeof entry.best === "number" ? { best: entry.best } : {}),
        ...(typeof entry.errors === "number" ? { errors: entry.errors } : {}),
      };
    }
    this.save(data);
    this.scheduleSync();
  },

  merge(other) {
    if (!other || typeof other.words !== "object") throw new Error("Keine ViperVocs-Statistikdatei");
    this.save(vocabSrs.merge(this.load(), other));
  },

  serverKey() {
    try { return localStorage.getItem(SERVER_KEY) || ""; } catch (e) { return ""; }
  },

  setServerKey(key) {
    try { localStorage.setItem(SERVER_KEY, key.trim()); } catch (e) { /* not persisted */ }
  },

  // "ok" | "key" (key missing or wrong) | "offline" | "repo" (no server, read progress/stats.json)
  syncState: "offline",
  lastSync: null,

  async sync({ keepalive = false } = {}) {
    try {
      const body = JSON.stringify(this.load());
      const res = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Vocs-Key": this.serverKey() },
        body,
        cache: "no-store",
        keepalive: keepalive && body.length < 60000, // browsers cap keepalive bodies at 64 KB
      });
      if (res.status === 401) return (this.syncState = "key");
      if (res.ok) {
        this.merge(await res.json());
        this.lastSync = new Date();
        return (this.syncState = "ok");
      }
      // 404/405: static hosting without PHP (GitHub Pages)
      if (res.status !== 404 && res.status !== 405) return (this.syncState = "offline");
    } catch (e) {
      return (this.syncState = "offline");
    }
    // No server (e.g. GitHub Pages): at least read the stats from the repo.
    try {
      const res = await fetch("progress/stats.json", { cache: "no-cache" });
      if (res.ok) this.merge(await res.json());
    } catch (e) { /* offline */ }
    return (this.syncState = "repo");
  },

  // Sync a few seconds after the last answer, so a round makes one request.
  scheduleSync() {
    clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => this.sync(), 3000);
  },

  summary(totalPairs, top = 10) {
    return vocabSrs.summary(this.load().words, totalPairs, top);
  },

  exportFile() {
    const blob = new Blob([JSON.stringify(this.load(), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `vipervocs-stats-${vocabSrs.today()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  },

  // Merges a stats file into the stats on this device (newer entry per word/lesson wins).
  async importFile(file) {
    this.merge(JSON.parse(await file.text()));
  }
};

window.vocabStats = vocabStats;
