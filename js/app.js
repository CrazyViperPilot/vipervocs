document.addEventListener("DOMContentLoaded", () => {
  // --- Dark Mode Logic ---
  const themeToggle = document.getElementById("theme-toggle");
  
  function setTheme(themeName) {
    document.documentElement.dataset.theme = themeName;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = themeName === "dark" ? "#0b0d14" : "#ffffff";
    localStorage.setItem("theme", themeName);
  }

  function loadTheme() {
    const saved = localStorage.getItem("theme");
    if (saved) {
      setTheme(saved);
    } else {
      const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      setTheme(prefersDark ? "dark" : "light");
    }
  }

  themeToggle.addEventListener("click", () => {
    const current = document.documentElement.dataset.theme;
    setTheme(current === "dark" ? "light" : "dark");
  });

  loadTheme(); // Init theme

  // --- Sound (Polish pronunciation) ---
  const ttsToggle = document.getElementById("tts-toggle");
  function ttsOn() {
    try { return localStorage.getItem("tts") !== "off"; } catch (e) { return true; }
  }
  function renderTts() {
    ttsToggle.textContent = ttsOn() ? "🔊" : "🔇";
    ttsToggle.setAttribute("aria-pressed", String(ttsOn()));
  }
  ttsToggle.addEventListener("click", () => {
    try { localStorage.setItem("tts", ttsOn() ? "off" : "on"); } catch (e) { /* not persisted */ }
    renderTts();
  });
  renderTts();

  // --- Game Controls ---
  const lessonSelect = document.getElementById("lesson-select");
  const languageSelect = document.getElementById("language-select");
  languageSelect.hidden = languageSelect.options.length < 2; // only Polish for now

  // First entry: Learning Path (default home view), then Quick Round, then all lessons.
  if (typeof PATH_VALUE !== "undefined") {
    const pathOpt = document.createElement("option");
    pathOpt.value = PATH_VALUE;
    pathOpt.textContent = "🗺️ Lernpfad";
    lessonSelect.appendChild(pathOpt);
  }

  const quick = document.createElement("option");
  quick.value = QUICK_ROUND;
  quick.textContent = "⚡ Schnellrunde (fällige Wörter)";
  lessonSelect.appendChild(quick);

  function addGroup(label, entries) {
    const group = document.createElement("optgroup");
    group.label = label;
    for (const [value, text] of entries) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      group.appendChild(option);
    }
    lessonSelect.appendChild(group);
  }
  // Grammar course: understand, practise and apply (js/course.js).
  if (typeof course !== "undefined") {
    addGroup("📘 Grammatik-Kurs", Object.keys(course).map(key => [COURSE_PREFIX + key, courseLabel(key)]));
  }
  if (typeof lessons !== "undefined") {
    addGroup("🃏 Vokabeln & Regeln", Object.entries(lessons).map(([key, data]) => [key, data.labelDe]));
  }

  const startHint = document.getElementById("start-hint");
  const btnBackPath = document.getElementById("btn-back-path");
  const logoHome = document.getElementById("logo-home");

  function openHomePath() {
    if (window.learningPathApp) {
      window.learningPathApp.openPath({ scrollToCurrent: false, autoSection: false });
    }
  }

  if (btnBackPath) {
    btnBackPath.addEventListener("click", () => {
      if (window.learningPathApp) window.learningPathApp.openPath({ scrollToCurrent: true });
    });
  }
  if (logoHome) {
    logoHome.addEventListener("click", openHomePath);
  }

  function startCurrentLesson() {
    if (!lessonSelect.value) return;
    if (typeof PATH_VALUE !== "undefined" && lessonSelect.value === PATH_VALUE) {
      return openHomePath();
    }
    if (startHint) startHint.hidden = true;
    if (window.learningPathApp) window.learningPathApp.setActiveNodeId(null);
    if (lessonSelect.value.startsWith(COURSE_PREFIX)) {
      window.startCourse(lessonSelect.value.slice(COURSE_PREFIX.length));
    } else {
      window.initGame(lessonSelect.value, languageSelect.value);
    }
  }

  lessonSelect.addEventListener("change", () => {
    try { localStorage.setItem("lesson", lessonSelect.value); } catch (e) { /* not remembered */ }
    startCurrentLesson();
  });
  languageSelect.addEventListener("change", startCurrentLesson);

  // Start directly on the learning path.
  if (window.learningPathApp) {
    window.learningPathApp.openPath({ autoSection: true });
  }

  // --- Collapsible grammar rules ---
  const rulesToggle = document.getElementById("rules-toggle");
  const rulesBody = document.getElementById("rules-body");
  if (rulesToggle && rulesBody) {
    rulesToggle.addEventListener("click", () => {
      const expanded = rulesToggle.getAttribute("aria-expanded") === "true";
      rulesToggle.setAttribute("aria-expanded", String(!expanded));
      rulesBody.classList.toggle("collapsed", expanded);
    });
  }

  const btnNextPath = document.getElementById("btn-next-path");
  const btnReplay = document.getElementById("btn-replay");
  const btnPath = document.getElementById("btn-path");
  const modal = document.getElementById("completion-modal");

  if (btnNextPath) {
    btnNextPath.addEventListener("click", () => {
      modal.close();
      const nextId = btnNextPath.dataset.nodeId;
      if (nextId && window.learningPathApp) {
        window.learningPathApp.startNode(nextId);
      }
    });
  }

  btnReplay.addEventListener("click", () => {
    modal.close();
    if (typeof window.replayCurrentGame === "function") {
      window.replayCurrentGame();
    } else {
      startCurrentLesson();
    }
  });

  if (btnPath) {
    btnPath.addEventListener("click", () => {
      modal.close();
      if (window.learningPathApp) {
        window.learningPathApp.openPath({ scrollToCurrent: true, autoSection: true });
      }
    });
  }

  // --- Lernstand ---
  const statsModal = document.getElementById("stats-modal");
  const statsImport = document.getElementById("stats-import");

  function refreshProgressUi() {
    if (typeof window.refreshCourseLabels === "function") window.refreshCourseLabels();
    const pv = document.getElementById("path-view");
    if (pv && !pv.hidden && window.learningPathApp) window.learningPathApp.render();
  }

  function renderStats() {
    const pathEl = document.getElementById("stats-path");
    if (pathEl && window.learningPathApp) {
      const ps = window.learningPathApp.summary();
      pathEl.textContent = `${ps.done} / ${ps.total}`;
    }
    const s = vocabStats.summary(window.allVocabPairs().length);
    document.getElementById("stats-words").textContent = `${s.words} / ${s.total}`;
    document.getElementById("stats-due").textContent = s.dueToday;
    document.getElementById("stats-asked").textContent = s.asked;
    document.getElementById("stats-rate").textContent = s.asked ? `${Math.round((s.correct / s.asked) * 100)} %` : "–";
    const list = document.getElementById("stats-weakest");
    list.innerHTML = "";
    if (!s.weakest.length) {
      const li = document.createElement("li");
      li.textContent = "Noch keine Fehler – weiter so!";
      list.appendChild(li);
    }
    for (const w of s.weakest) {
      const li = document.createElement("li");
      li.textContent = `${w.pl} – ${w.de} (${w.correct}/${w.asked}, Fach ${w.box})`;
      list.appendChild(li);
    }
  }

  // --- Server sync ---
  const syncText = {
    ok: () => `☁️ Synchronisiert ${vocabStats.lastSync.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}`,
    key: () => "🔑 Schlüssel fehlt oder ist falsch",
    offline: () => "📴 Server nicht erreichbar – wird später nachgeholt",
    repo: () => "Kein Server – Stand aus /vocs nur gelesen",
  };
  const keyForm = document.getElementById("sync-key-form");
  const keyInput = document.getElementById("sync-key");

  function renderSync() {
    document.getElementById("sync-status").textContent = syncText[vocabStats.syncState]();
    keyForm.hidden = vocabStats.syncState !== "key";
  }

  keyForm.addEventListener("submit", async e => {
    e.preventDefault();
    vocabStats.setServerKey(keyInput.value);
    keyInput.value = "";
    await vocabStats.sync();
    renderStats();
    renderSync();
    refreshProgressUi();
  });

  document.getElementById("stats-open").addEventListener("click", async () => {
    renderStats();
    renderSync();
    statsModal.showModal();
    await vocabStats.sync();
    renderStats();
    renderSync();
    refreshProgressUi();
  });
  document.getElementById("stats-close").addEventListener("click", () => statsModal.close());
  document.getElementById("stats-export").addEventListener("click", () => vocabStats.exportFile());
  statsImport.addEventListener("change", async () => {
    const file = statsImport.files[0];
    if (!file) return;
    try {
      await vocabStats.importFile(file);
      renderStats();
      refreshProgressUi();
      vocabStats.scheduleSync();
    } catch (e) {
      document.getElementById("stats-weakest").textContent = `Import fehlgeschlagen: ${e.message}`;
    }
    statsImport.value = "";
  });

  // Sync stats in the background and refresh the learning path & course checkmarks.
  vocabStats.sync().then(refreshProgressUi);

  // Send what is still pending when the app goes to the background.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") vocabStats.sync({ keepalive: true });
  });

  // --- Service Worker Registration ---
  // Relative path, so the app also works under a sub path (e.g. GitHub Pages).
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(err => {
      console.log("SW registration failed: ", err);
    });
  }
});
