// Duolingo-style Learning Path UI & progress tracking (content: js/path-data.js).
(function () {
  const PATH_VALUE = "__path";
  const STORE_KEY = "vipervocs-path";
  const COURSE_STORE_KEY = "course";
  // Sine-like horizontal offsets for the serpentine stepping-stone path (unitless multiplier of --path-amp).
  const WAVE = [0, -0.68, -1, -0.68, 0, 0.68, 1, 0.68];

  let selectedSection = null; // null => auto-select section of current node
  let openPopoverId = null;
  let activeNodeId = null;

  // Flatten all path nodes once for fast lookup and next-lesson navigation.
  const allNodes = [];
  const nodeById = new Map();
  const nodesByVocabKey = new Map();
  const nodeByCourseKey = new Map();

  for (const sec of learningPath) {
    for (const unit of sec.units) {
      unit.nodes.forEach((node, posInUnit) => {
        const enriched = {
          ...node,
          index: allNodes.length,
          posInUnit,
          isUnitLast: posInUnit === unit.nodes.length - 1,
          sectionId: sec.id,
          sectionLevel: sec.level,
          sectionColor: sec.color,
          unitId: unit.id,
          unitNumber: unit.number,
          unitTitle: unit.title,
        };
        allNodes.push(enriched);
        nodeById.set(enriched.id, enriched);
        if (enriched.kind === "vocab") {
          if (!nodesByVocabKey.has(enriched.key)) nodesByVocabKey.set(enriched.key, []);
          nodesByVocabKey.get(enriched.key).push(enriched);
        } else if (enriched.kind === "course") {
          nodeByCourseKey.set(enriched.key, enriched);
        }
      });
    }
  }

  function loadCourseStore() {
    if (typeof vocabStats !== "undefined") return vocabStats.courseProgress();
    try { return JSON.parse(localStorage.getItem(COURSE_STORE_KEY)) || {}; } catch (e) { return {}; }
  }

  function loadPathStore() {
    if (typeof vocabStats !== "undefined") return { completed: vocabStats.pathProgress() };
    try {
      const data = JSON.parse(localStorage.getItem(STORE_KEY));
      if (data && typeof data.completed === "object") return data;
    } catch (e) { /* fall through */ }
    return { completed: {} };
  }

  function savePathStoreFallback(data) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch (e) { /* storage blocked */ }
  }

  function today() {
    return new Date().toISOString().slice(0, 10);
  }

  function isEntryDone(entry) {
    return Boolean(entry && entry.done !== false);
  }

  function isNodeDone(node, pathStore = loadPathStore(), courseStore = loadCourseStore()) {
    if (!node) return false;
    const pEntry = pathStore.completed && pathStore.completed[node.id];
    if (pEntry) return isEntryDone(pEntry);
    if (node.kind === "course") return isEntryDone(courseStore[node.key]);
    return false;
  }

  function markNodeDone(nodeId, meta = {}) {
    const node = nodeById.get(nodeId);
    if (!node) return;
    const store = loadPathStore();
    const prev = isEntryDone(store.completed[nodeId]) ? store.completed[nodeId] : {};
    const now = Date.now();
    const day = today();
    const next = {
      done: true,
      last: day,
      updated: now,
    };
    const best = typeof meta.best === "number"
      ? Math.max(meta.best, typeof prev.best === "number" ? prev.best : 0)
      : prev.best;
    if (typeof best === "number") next.best = best;
    const errors = typeof meta.errors === "number" ? meta.errors : prev.errors;
    if (typeof errors === "number") next.errors = errors;

    if (typeof vocabStats !== "undefined") {
      vocabStats.setPath(nodeId, next);
      if (node.kind === "course") {
        const cs = vocabStats.courseProgress()[node.key];
        if (!isEntryDone(cs)) {
          vocabStats.setCourse(node.key, { done: true, last: day, updated: now, ...(typeof best === "number" ? { best } : {}) });
        }
      }
    } else {
      store.completed[nodeId] = next;
      savePathStoreFallback(store);
    }

    if (node.kind === "course" && typeof window.refreshCourseLabels === "function") {
      window.refreshCourseLabels();
    }
  }

  function unmarkNodeDone(nodeId) {
    const node = nodeById.get(nodeId);
    if (!node) return;
    const now = Date.now();
    const day = today();
    const tombstone = { done: false, last: day, updated: now };

    if (typeof vocabStats !== "undefined") {
      vocabStats.setPath(nodeId, tombstone);
      if (node.kind === "course") {
        vocabStats.setCourse(node.key, tombstone);
      }
    } else {
      const store = loadPathStore();
      delete store.completed[nodeId];
      savePathStoreFallback(store);
      if (node.kind === "course") {
        const cs = loadCourseStore();
        if (cs[node.key]) {
          delete cs[node.key];
          try { localStorage.setItem(COURSE_STORE_KEY, JSON.stringify(cs)); } catch (e) { /* ignore */ }
        }
      }
    }

    if (node.kind === "course") {
      if (typeof window.refreshCourseLabels === "function") {
        window.refreshCourseLabels();
      } else {
        const option = document.querySelector(`option[value="${COURSE_PREFIX}${node.key}"]`);
        if (option && typeof courseLabel === "function") option.textContent = courseLabel(node.key);
      }
    }
  }

  function markVocabLessonDone(lessonKey, meta = {}) {
    const nodes = nodesByVocabKey.get(lessonKey) || [];
    if (!nodes.length) return;
    if (typeof vocabStats !== "undefined") {
      const prevMap = vocabStats.pathProgress();
      const now = Date.now();
      const day = today();
      const batch = nodes.map(n => {
        const prev = isEntryDone(prevMap[n.id]) ? prevMap[n.id] : {};
        const next = { done: true, last: day, updated: now };
        const errors = typeof meta.errors === "number" ? meta.errors : prev.errors;
        if (typeof errors === "number") next.errors = errors;
        return [n.id, next];
      });
      vocabStats.setPathBatch(batch);
    } else {
      for (const n of nodes) markNodeDone(n.id, meta);
    }
  }

  function markCourseLessonDone(courseKey, meta = {}) {
    const node = nodeByCourseKey.get(courseKey);
    if (node) markNodeDone(node.id, meta);
  }

  function summary() {
    const pathStore = loadPathStore();
    const courseStore = loadCourseStore();
    const done = allNodes.filter(n => isNodeDone(n, pathStore, courseStore)).length;
    return { done, total: allNodes.length };
  }

  function getCurrentNode(pathStore = loadPathStore(), courseStore = loadCourseStore()) {
    return allNodes.find(n => !isNodeDone(n, pathStore, courseStore)) || null;
  }

  function getNode(id) {
    return nodeById.get(id) || null;
  }

  function getNextNode(id) {
    const node = nodeById.get(id);
    if (!node) return null;
    return allNodes[node.index + 1] || null;
  }

  function getNodePairs(node) {
    if (node.kind !== "vocab") return [];
    const lesson = typeof lessons !== "undefined" ? lessons[node.key] : null;
    if (!lesson || !Array.isArray(lesson.pairs)) return [];
    return node.slice ? lesson.pairs.slice(node.slice[0], node.slice[1]) : lesson.pairs;
  }

  function getNodeMeta(node, pathStore, courseStore) {
    if (node.kind === "course") {
      const c = typeof course !== "undefined" ? course[node.key] : null;
      const steps = c ? c.steps.length : 0;
      const cSaved = isEntryDone(courseStore[node.key]) ? courseStore[node.key] : null;
      const pSaved = isEntryDone(pathStore.completed[node.id]) ? pathStore.completed[node.id] : null;
      const saved = cSaved || pSaved;
      const best = saved && typeof saved.best === "number" ? saved.best : null;
      return {
        badge: "📘 Grammatik-Kurs",
        shortMeta: `${steps} Schritte`,
        detail: best !== null ? `${steps} Schritte · Bestleistung: ${best} %` : `${steps} interaktive Schritte`,
        hasRules: true,
      };
    }
    const lesson = typeof lessons !== "undefined" ? lessons[node.key] : null;
    const pairs = getNodePairs(node);
    const wordsMap = typeof vocabStats !== "undefined" ? vocabStats.load().words : {};
    let practiced = 0;
    for (const p of pairs) {
      if (wordsMap[p.pl]) practiced++;
    }
    const hasRules = Boolean(lesson && lesson.rules);
    const detailParts = [`${pairs.length} Paare`];
    if (practiced > 0) detailParts.push(`${practiced}/${pairs.length} geübt`);
    if (hasRules) detailParts.push("mit Grammatik-Regeln");
    return {
      badge: hasRules ? "📖 Vokabeln & Regeln" : "🃏 Vokabeln",
      shortMeta: `${pairs.length} Paare`,
      detail: detailParts.join(" · "),
      hasRules,
    };
  }

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function startNode(nodeId) {
    const node = nodeById.get(nodeId);
    if (!node) return;
    activeNodeId = node.id;
    openPopoverId = null;
    hidePath();

    const lessonSelect = document.getElementById("lesson-select");
    const langSelect = document.getElementById("language-select");
    const lang = langSelect ? langSelect.value : "pl";

    if (node.kind === "course") {
      if (lessonSelect) lessonSelect.value = COURSE_PREFIX + node.key;
      window.startCourse(node.key, { pathNodeId: node.id, title: node.title });
    } else {
      if (lessonSelect) lessonSelect.value = node.key;
      window.initGame(node.key, lang, {
        slice: node.slice,
        pathNodeId: node.id,
        title: node.title,
      });
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function hidePath() {
    const pathView = document.getElementById("path-view");
    if (pathView) pathView.hidden = true;
    const progress = document.querySelector(".progress-container");
    if (progress) progress.hidden = false;
    const startHint = document.getElementById("start-hint");
    if (startHint) startHint.hidden = true;
    const backBtn = document.getElementById("btn-back-path");
    if (backBtn) backBtn.hidden = false;
  }

  function openPath({ scrollToCurrent = false, autoSection = false } = {}) {
    activeNodeId = null;
    const pathView = document.getElementById("path-view");
    const gameBoard = document.getElementById("game-board");
    const courseView = document.getElementById("course");
    const lessonRules = document.getElementById("lesson-rules");
    const progress = document.querySelector(".progress-container");
    const startHint = document.getElementById("start-hint");
    const backBtn = document.getElementById("btn-back-path");
    const lessonSelect = document.getElementById("lesson-select");
    const lessonBanner = document.getElementById("active-lesson-banner");

    if (gameBoard) gameBoard.hidden = true;
    if (courseView) courseView.hidden = true;
    if (lessonRules) lessonRules.hidden = true;
    if (progress) progress.hidden = true;
    if (startHint) startHint.hidden = true;
    if (backBtn) backBtn.hidden = true;
    if (lessonBanner) lessonBanner.hidden = true;
    if (pathView) pathView.hidden = false;
    if (lessonSelect) lessonSelect.value = PATH_VALUE;

    if (autoSection || selectedSection === null) {
      const cur = getCurrentNode();
      selectedSection = cur ? cur.sectionId : learningPath[0].id;
    }

    render();

    if (scrollToCurrent) {
      requestAnimationFrame(() => {
        const curEl = pathView && pathView.querySelector(".path-node.is-current");
        if (curEl) curEl.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
  }

  function render() {
    const root = document.getElementById("path-view");
    if (!root) return;

    const pathStore = loadPathStore();
    const courseStore = loadCourseStore();
    const current = getCurrentNode(pathStore, courseStore);
    const doneCount = allNodes.filter(n => isNodeDone(n, pathStore, courseStore)).length;
    const totalCount = allNodes.length;
    const pct = totalCount ? Math.round((doneCount / totalCount) * 100) : 0;

    if (selectedSection === null) {
      selectedSection = current ? current.sectionId : learningPath[0].id;
    }

    root.innerHTML = "";

    // --- 1. Dashboard / Hero Summary ---
    const hero = h("section", "path-hero");
    const heroTop = h("div", "path-hero-top");
    const heroInfo = h("div", "path-hero-info");
    heroInfo.appendChild(h("h2", "path-hero-title", "Dein Polnisch-Lernpfad"));

    const dueCount = typeof vocabStats !== "undefined" && typeof allVocabPairs === "function"
      ? vocabStats.summary(allVocabPairs().length).dueToday
      : 0;
    const subText = dueCount > 0
      ? `${doneCount} von ${totalCount} Lektionen (${pct} %) · 📅 ${dueCount} Wörter heute fällig`
      : `${doneCount} von ${totalCount} Lektionen abgeschlossen (${pct} %)`;
    heroInfo.appendChild(h("p", "path-hero-sub", subText));
    heroTop.appendChild(heroInfo);

    const heroActions = h("div", "path-hero-actions");
    if (current) {
      const btnContinue = h("button", "btn-primary path-continue-btn");
      btnContinue.type = "button";
      const labelPrefix = doneCount === 0 ? "Starten: " : "Weiter: ";
      btnContinue.textContent = `▶ ${labelPrefix}${current.title}`;
      btnContinue.addEventListener("click", () => startNode(current.id));
      heroActions.appendChild(btnContinue);
    } else {
      const btnDone = h("div", "path-all-done", "🏆 Kompletter Lernpfad geschafft!");
      heroActions.appendChild(btnDone);
    }

    const btnQuick = h("button", "btn-secondary path-quick-btn", "⚡ Schnellrunde");
    btnQuick.type = "button";
    btnQuick.addEventListener("click", () => {
      const lessonSelect = document.getElementById("lesson-select");
      if (lessonSelect) {
        lessonSelect.value = QUICK_ROUND;
        lessonSelect.dispatchEvent(new Event("change"));
      }
    });
    heroActions.appendChild(btnQuick);
    heroTop.appendChild(heroActions);
    hero.appendChild(heroTop);

    const heroBar = h("div", "path-hero-bar");
    const heroBarFill = h("div", "path-hero-bar-fill");
    heroBarFill.style.width = `${pct}%`;
    heroBar.appendChild(heroBarFill);
    hero.appendChild(heroBar);

    root.appendChild(hero);

    // --- 2. Section Switcher Tabs ---
    const tabsNav = h("nav", "path-tabs");
    tabsNav.setAttribute("aria-label", "Kursabschnitte");

    const addTab = (id, label, countText, color, isComplete) => {
      const btn = h("button", `path-tab${selectedSection === id ? " is-active" : ""}${color ? ` theme-${color}` : ""}`);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(selectedSection === id));
      btn.appendChild(h("span", "path-tab-label", (isComplete ? "✓ " : "") + label));
      if (countText) btn.appendChild(h("span", "path-tab-count", countText));
      btn.addEventListener("click", () => {
        selectedSection = id;
        openPopoverId = null;
        render();
      });
      tabsNav.appendChild(btn);
    };

    for (const sec of learningPath) {
      const secNodes = allNodes.filter(n => n.sectionId === sec.id);
      const secDone = secNodes.filter(n => isNodeDone(n, pathStore, courseStore)).length;
      addTab(sec.id, sec.shortTitle, `${secDone}/${secNodes.length}`, sec.color, secDone === secNodes.length);
    }
    addTab("all", "Alle", `${doneCount}/${totalCount}`, null, doneCount === totalCount);
    root.appendChild(tabsNav);

    // --- 3. Visible Sections & Units ---
    const visibleSections = selectedSection === "all"
      ? learningPath
      : learningPath.filter(s => s.id === selectedSection);

    for (const sec of visibleSections) {
      const secNodes = allNodes.filter(n => n.sectionId === sec.id);
      const secDone = secNodes.filter(n => isNodeDone(n, pathStore, courseStore)).length;
      const secPct = secNodes.length ? Math.round((secDone / secNodes.length) * 100) : 0;

      const secEl = h("section", `path-section theme-${sec.color}`);

      const secHeader = h("div", "path-section-header");
      const secHeadRow = h("div", "path-section-head-row");
      secHeadRow.appendChild(h("span", "path-level-badge", sec.level));
      secHeadRow.appendChild(h("h3", "path-section-title", sec.title));
      secHeadRow.appendChild(h("span", "path-section-stat", `${secDone} / ${secNodes.length}`));
      secHeader.appendChild(secHeadRow);
      secHeader.appendChild(h("p", "path-section-desc", sec.description));
      const secBar = h("div", "path-section-bar");
      const secBarFill = h("div", "path-section-bar-fill");
      secBarFill.style.width = `${secPct}%`;
      secBar.appendChild(secBarFill);
      secHeader.appendChild(secBar);
      secEl.appendChild(secHeader);

      for (const unit of sec.units) {
        const unitNodes = unit.nodes.map(n => nodeById.get(n.id));
        const unitDone = unitNodes.filter(n => isNodeDone(n, pathStore, courseStore)).length;
        const unitComplete = unitDone === unitNodes.length;

        const unitEl = h("div", "path-unit");

        // Unit Banner
        const banner = h("header", `path-unit-banner${unitComplete ? " is-complete" : ""}`);
        const bannerLeft = h("div", "path-unit-banner-text");
        bannerLeft.appendChild(h("span", "path-unit-eyebrow", `Einheit ${unit.number}`));
        bannerLeft.appendChild(h("h4", "path-unit-title", `${unit.icon} ${unit.title}`));
        bannerLeft.appendChild(h("p", "path-unit-sub", unit.subtitle));
        banner.appendChild(bannerLeft);
        banner.appendChild(h("div", "path-unit-progress", unitComplete ? "✓ Fertig" : `${unitDone} / ${unitNodes.length}`));
        unitEl.appendChild(banner);

        // Winding Stepping-Stone Trail
        const trail = h("div", "path-trail");
        unitNodes.forEach((node, idx) => {
          const done = isNodeDone(node, pathStore, courseStore);
          const isCurrent = Boolean(current && current.id === node.id);
          const stateCls = done ? "is-done" : isCurrent ? "is-current" : "is-upcoming";
          const kindCls = node.kind === "course" ? "is-course" : "is-vocab";
          const offset = WAVE[idx % WAVE.length];
          const meta = getNodeMeta(node, pathStore, courseStore);

          const step = h("div", `path-step ${stateCls}`);
          step.style.setProperty("--offset", String(offset));

          const nodeWrap = h("div", "path-node-wrap");

          if (isCurrent) {
            const startPill = h("span", "path-start-pill", "START");
            startPill.setAttribute("aria-hidden", "true");
            nodeWrap.appendChild(startPill);
          }

          const btn = h("button", `path-node ${stateCls} ${kindCls}`);
          btn.type = "button";
          btn.setAttribute("aria-expanded", String(openPopoverId === node.id));
          if (isCurrent) btn.setAttribute("aria-current", "step");
          btn.setAttribute("aria-label", `${node.title} (${meta.badge}, ${done ? "erledigt" : isCurrent ? "aktuell" : "offen"})`);

          const iconEl = h("span", "path-node-icon", node.icon || (node.kind === "course" ? "📘" : "🃏"));
          btn.appendChild(iconEl);

          if (done) {
            btn.appendChild(h("span", "path-node-check", "✓"));
          } else if (node.kind === "course") {
            btn.appendChild(h("span", "path-node-kind-dot", "★"));
          }

          btn.addEventListener("click", () => {
            openPopoverId = openPopoverId === node.id ? null : node.id;
            render();
            if (openPopoverId === node.id) {
              requestAnimationFrame(() => {
                const pop = root.querySelector(".path-popover");
                if (pop) pop.scrollIntoView({ behavior: "smooth", block: "nearest" });
              });
            }
          });

          nodeWrap.appendChild(btn);

          const caption = h("div", "path-node-caption");
          caption.appendChild(h("span", "path-node-label", node.title));
          const subTag = node.kind === "course" ? `Kurs · ${meta.shortMeta}` : meta.shortMeta;
          caption.appendChild(h("span", "path-node-meta", subTag));
          nodeWrap.appendChild(caption);

          step.appendChild(nodeWrap);

          // Inline Popover when node is tapped
          if (openPopoverId === node.id) {
            const pop = h("div", "path-popover fade-slide-in");
            const popHead = h("div", "path-popover-head");
            popHead.appendChild(h("span", `path-popover-badge ${kindCls}`, meta.badge));
            if (done) popHead.appendChild(h("span", "path-popover-done", "✓ Geschafft"));
            pop.appendChild(popHead);

            pop.appendChild(h("h5", "path-popover-title", node.title));
            pop.appendChild(h("p", "path-popover-detail", meta.detail));

            const popActions = h("div", "path-popover-actions");
            const goBtn = h("button", "btn-primary", done ? "Nochmal üben" : "Lektion starten");
            goBtn.type = "button";
            goBtn.addEventListener("click", () => startNode(node.id));
            popActions.appendChild(goBtn);

            const toggleBtn = h("button", "btn-secondary path-popover-toggle", done ? "Haken entfernen" : "Als gekonnt abhaken");
            toggleBtn.type = "button";
            toggleBtn.addEventListener("click", () => {
              if (done) {
                unmarkNodeDone(node.id);
              } else {
                markNodeDone(node.id);
              }
              openPopoverId = null;
              render();
            });
            popActions.appendChild(toggleBtn);
            pop.appendChild(popActions);

            step.appendChild(pop);
          }

          trail.appendChild(step);
        });

        unitEl.appendChild(trail);
        secEl.appendChild(unitEl);
      }

      // If viewing a single section, add a convenient button to jump to the next section at the bottom.
      if (selectedSection !== "all") {
        const secIdx = learningPath.findIndex(s => s.id === sec.id);
        const nextSec = learningPath[secIdx + 1];
        if (nextSec) {
          const nextBar = h("div", "path-next-section");
          const nextBtn = h("button", "btn-secondary", `Weiter zu ${nextSec.title} →`);
          nextBtn.type = "button";
          nextBtn.addEventListener("click", () => {
            selectedSection = nextSec.id;
            openPopoverId = null;
            render();
            window.scrollTo({ top: 0, behavior: "smooth" });
          });
          nextBar.appendChild(nextBtn);
          secEl.appendChild(nextBar);
        }
      }

      root.appendChild(secEl);
    }
  }

  window.PATH_VALUE = PATH_VALUE;
  window.learningPathApp = {
    allNodes,
    getNode,
    getNextNode,
    getCurrentNode,
    isNodeDone,
    markNodeDone,
    markVocabLessonDone,
    markCourseLessonDone,
    summary,
    startNode,
    openPath,
    hidePath,
    render,
    getActiveNodeId: () => activeNodeId,
    setActiveNodeId: id => { activeNodeId = id; },
  };
})();
