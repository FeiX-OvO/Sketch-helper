(() => {
  'use strict';

  const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif']);
  const STORAGE_KEY = 'sketch_helper_data_v1';
  const LONG_TIMER_KEY = 'sketch_helper_long_timer_v1';
  const IDB_NAME = 'sketch_helper_handles';
  const IDB_STORE = 'handles';

  // --- Persistent Data Model ---
  let appData = {
    version: 1,
    finished: [], // [{ name: "Subfolder/img.jpg", date: "YYYY-MM-DD" }]
    notes: {}     // { "YYYY-MM-DD": { practiceMinutes: 0, text: "", updatedAt: "..." } }
  };

  // --- View & Reference Slideshow State ---
  let activeView = 'references'; // 'references' | 'session'
  let allImages = [];       // [{ name, subfolder, getFile: () => Promise<File> }]
  let activeQueue = [];     // Filtered & optionally shuffled subset of allImages
  let currentIndex = -1;
  let currentObjectUrl = null;
  let rootFolderName = '';
  let isFlipped = false;
  let isGrayscale = false;
  let chimeEnabled = true;

  // --- Timer 1: Reference Interval Timer (Independent) ---
  const intervalTimer = {
    durationMs: 60 * 1000,
    remainingMs: 60 * 1000,
    running: false,
    lastTick: 0
  };

  // --- Timer 2: Long Session Timer (Independent, supports Hours + Minutes, auto-saved) ---
  const longTimer = {
    mode: 'countdown', // 'countdown' | 'stopwatch'
    targetMs: 30 * 60 * 1000,
    elapsedMs: 0,
    running: false,
    lastTick: 0,
    completedNotified: false,
    lastSavedAt: 0
  };

  function saveLongTimerState() {
    try {
      localStorage.setItem(LONG_TIMER_KEY, JSON.stringify({
        mode: longTimer.mode,
        targetMs: longTimer.targetMs,
        elapsedMs: longTimer.elapsedMs,
        completedNotified: longTimer.completedNotified
      }));
    } catch {
      // Ignore storage errors
    }
  }

  function loadLongTimerState() {
    try {
      const raw = localStorage.getItem(LONG_TIMER_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return;
      longTimer.mode = saved.mode === 'stopwatch' ? 'stopwatch' : 'countdown';
      longTimer.targetMs = Math.max(60 * 1000, Number(saved.targetMs) || 30 * 60 * 1000);
      longTimer.elapsedMs = Math.max(0, Number(saved.elapsedMs) || 0);
      longTimer.completedNotified = Boolean(saved.completedNotified);
      longTimer.running = false; // Always restore paused at breakpoint

      const totalMins = Math.round(longTimer.targetMs / 60000);
      el.longHoursInput.value = Math.floor(totalMins / 60);
      el.longMinutesInput.value = totalMins % 60;
      el.longPresetBtns.forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.mins) === totalMins);
      });
      el.longModeCountdown.classList.toggle('active', longTimer.mode === 'countdown');
      el.longModeStopwatch.classList.toggle('active', longTimer.mode === 'stopwatch');
      el.longDurationWrap.classList.toggle('hidden', longTimer.mode === 'stopwatch');

      const hasBreakpoint = longTimer.elapsedMs > 0 &&
        !(longTimer.mode === 'countdown' && longTimer.elapsedMs >= longTimer.targetMs);
      el.longStartPauseBtn.textContent = hasBreakpoint ? 'Resume' : 'Start';
    } catch {
      // Start with defaults on parse error
    }
  }

  // --- File Sync & Loop State ---
  let linkedFileHandle = null;
  let saveTimerId = null;
  let tickIntervalId = null;
  let audioCtx = null;
  let toastTimerId = null;

  function syncTickLoop() {
    const needsTick = intervalTimer.running || longTimer.running;
    if (needsTick && !tickIntervalId) {
      tickIntervalId = setInterval(tickTimers, 250);
    } else if (!needsTick && tickIntervalId) {
      clearInterval(tickIntervalId);
      tickIntervalId = null;
    }
  }

  // --- DOM Elements ---
  const $ = (id) => document.getElementById(id);
  const el = {
    mainTabBtns: Array.from(document.querySelectorAll('.main-tab-btn')),
    viewPanels: {
      references: $('view-references'),
      session: $('view-session')
    },
    miniSessionPill: $('miniSessionPill'),
    miniLongDisplay: $('miniLongDisplay'),
    miniLongState: $('miniLongState'),
    // Folder & Stage
    pickFolderBtn: $('pickFolderBtn'),
    emptyPickFolderBtn: $('emptyPickFolderBtn'),
    fallbackFolderInput: $('fallbackFolderInput'),
    subfolderSelect: $('subfolderSelect'),
    imageCounter: $('imageCounter'),
    currentFileName: $('currentFileName'),
    markFinishedBtn: $('markFinishedBtn'),
    flipBtn: $('flipBtn'),
    grayBtn: $('grayBtn'),
    chimeBtn: $('chimeBtn'),
    emptyState: $('emptyState'),
    refImage: $('refImage'),
    intervalProgressBar: $('intervalProgressBar'),
    // Interval bar
    presetBtns: Array.from(document.querySelectorAll('.preset-btn')),
    customIntervalMin: $('customIntervalMin'),
    customIntervalSec: $('customIntervalSec'),
    prevBtn: $('prevBtn'),
    nextBtn: $('nextBtn'),
    intervalTimerDisplay: $('intervalTimerDisplay'),
    intervalPlayPauseBtn: $('intervalPlayPauseBtn'),
    shuffleCheck: $('shuffleCheck'),
    hideFinishedCheck: $('hideFinishedCheck'),
    // Long timer (Hours + Minutes)
    longModeCountdown: $('longModeCountdown'),
    longModeStopwatch: $('longModeStopwatch'),
    longDurationWrap: $('longDurationWrap'),
    longPresetBtns: Array.from(document.querySelectorAll('.long-preset-btn')),
    longHoursInput: $('longHoursInput'),
    longMinutesInput: $('longMinutesInput'),
    longTimerDisplay: $('longTimerDisplay'),
    longStartPauseBtn: $('longStartPauseBtn'),
    longResetBtn: $('longResetBtn'),
    logTimeBtn: $('logTimeBtn'),
    // Topbar right
    linkJsonBtn: $('linkJsonBtn'),
    syncDot: $('syncDot'),
    syncLabel: $('syncLabel'),
    exportJsonBtn: $('exportJsonBtn'),
    importJsonBtn: $('importJsonBtn'),
    importJsonInput: $('importJsonInput'),
    // Notebook & Finished
    finishedCountBadge: $('finishedCountBadge'),
    noteDateInput: $('noteDateInput'),
    noteMinutesInput: $('noteMinutesInput'),
    noteTextInput: $('noteTextInput'),
    totalPracticeStat: $('totalPracticeStat'),
    noteHistoryList: $('noteHistoryList'),
    finishedSearchInput: $('finishedSearchInput'),
    manualFinishInput: $('manualFinishInput'),
    manualFinishAddBtn: $('manualFinishAddBtn'),
    finishedList: $('finishedList'),
    toast: $('toast')
  };

  // --- Utilities ---
  function todayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatMs(ms, alwaysShowHours = false) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const hh = String(hrs).padStart(2, '0');
    const mm = String(mins).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    return (alwaysShowHours || hrs > 0) ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function isImageFile(filename) {
    const dot = filename.lastIndexOf('.');
    if (dot === -1) return false;
    return IMAGE_EXTS.has(filename.slice(dot).toLowerCase());
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimerId);
    toastTimerId = setTimeout(() => el.toast.classList.remove('show'), 2400);
  }

  function switchMainView(view) {
    activeView = view;
    el.mainTabBtns.forEach((btn) => btn.classList.toggle('active', btn.dataset.view === view));
    Object.entries(el.viewPanels).forEach(([k, panel]) => {
      panel.classList.toggle('active', k === view);
    });
  }

  function playChime(type = 'interval') {
    if (!chimeEnabled) return;
    try {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
      const now = audioCtx.currentTime;
      const freqs = type === 'long' ? [523.25, 659.25, 783.99] : [587.33, 880];
      freqs.forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.12);
        gain.gain.setValueAtTime(0.001, now + idx * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.12 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.12 + 0.35);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + idx * 0.12);
        osc.stop(now + idx * 0.12 + 0.36);
      });
    } catch {
      // Ignore audio errors if autoplay policy blocks it
    }
  }

  // --- Data Normalization & Persistence ---
  function normalizeData(raw) {
    const out = { version: 1, finished: [], notes: {} };
    if (!raw || typeof raw !== 'object') return out;
    if (Array.isArray(raw.finished)) {
      const seen = new Set();
      for (const item of raw.finished) {
        const name = typeof item === 'string' ? item : item?.name;
        if (!name || seen.has(name)) continue;
        seen.add(name);
        out.finished.push({
          name,
          date: (typeof item === 'object' && item.date) ? item.date : todayKey()
        });
      }
    }
    if (raw.notes && typeof raw.notes === 'object') {
      for (const [dateKey, entry] of Object.entries(raw.notes)) {
        if (!entry || typeof entry !== 'object') continue;
        out.notes[dateKey] = {
          practiceMinutes: Number(entry.practiceMinutes) || 0,
          text: typeof entry.text === 'string' ? entry.text : '',
          updatedAt: entry.updatedAt || new Date().toISOString()
        };
      }
    }
    return out;
  }

  function loadLocalData() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        appData = normalizeData(JSON.parse(saved));
      }
    } catch {
      // Start fresh on parse error
    }
  }

  function persistData(immediateDiskWrite = false) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
    } catch {
      // Ignore quota errors
    }

    if (!linkedFileHandle) return;
    clearTimeout(saveTimerId);
    const delay = immediateDiskWrite ? 0 : 400;
    saveTimerId = setTimeout(async () => {
      try {
        const writable = await linkedFileHandle.createWritable();
        await writable.write(JSON.stringify(appData, null, 2));
        await writable.close();
        updateSyncUI('synced', linkedFileHandle.name);
      } catch (err) {
        console.warn('Disk save failed:', err);
        updateSyncUI('needs-reconnect', `Reconnect ${linkedFileHandle.name}`);
      }
    }, delay);
  }

  function updateSyncUI(state, label) {
    el.syncDot.classList.remove('synced', 'needs-reconnect');
    if (state === 'synced') el.syncDot.classList.add('synced');
    if (state === 'needs-reconnect') el.syncDot.classList.add('needs-reconnect');
    el.syncLabel.textContent = label;
  }

  // --- IndexedDB for Remembering Linked JSON File Handle ---
  function openHandleDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveHandleToIDB(key, handle) {
    try {
      const db = await openHandleDB();
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(handle, key);
    } catch {
      // Non-critical
    }
  }

  async function getHandleFromIDB(key) {
    try {
      const db = await openHandleDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async function tryRestoreLinkedJsonHandle() {
    if (!('showSaveFilePicker' in window)) return;
    const handle = await getHandleFromIDB('jsonFile');
    if (!handle) return;
    const perm = await handle.queryPermission({ mode: 'readwrite' });
    if (perm === 'granted') {
      linkedFileHandle = handle;
      await readLinkedFileAndMerge(handle);
      updateSyncUI('synced', handle.name);
    } else {
      linkedFileHandle = handle;
      updateSyncUI('needs-reconnect', `Reconnect ${handle.name}`);
    }
  }

  async function readLinkedFileAndMerge(handle) {
    try {
      const file = await handle.getFile();
      if (file.size > 0) {
        const text = await file.text();
        const parsed = normalizeData(JSON.parse(text));
        appData = parsed;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
        renderNotebook();
        renderFinishedList();
        updateMarkFinishedButton();
      }
    } catch {
      // Overwrite on next save
    }
  }

  async function handleLinkJsonClick() {
    if (!('showSaveFilePicker' in window)) {
      showToast('Direct file sync requires Chrome/Edge on localhost or HTTPS. Use Export/Import instead.');
      return;
    }

    if (linkedFileHandle && el.syncDot.classList.contains('needs-reconnect')) {
      try {
        const perm = await linkedFileHandle.requestPermission({ mode: 'readwrite' });
        if (perm === 'granted') {
          await readLinkedFileAndMerge(linkedFileHandle);
          updateSyncUI('synced', linkedFileHandle.name);
          showToast(`Reconnected ${linkedFileHandle.name}`);
          return;
        }
      } catch {
        // Fall through to picker
      }
    }

    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: 'sketch-data.json',
        types: [{
          description: 'JSON Data File',
          accept: { 'application/json': ['.json'] }
        }]
      });
      try {
        const existingFile = await handle.getFile();
        if (existingFile.size > 0) {
          const text = await existingFile.text();
          const parsed = normalizeData(JSON.parse(text));
          const hasLocal = appData.finished.length > 0 || Object.keys(appData.notes).length > 0;
          if (!hasLocal || confirm(`"${handle.name}" already has data. Load it into the app? (Cancel to overwrite with current data)`)) {
            appData = parsed;
            localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
            renderNotebook();
            renderFinishedList();
            updateMarkFinishedButton();
          }
        }
      } catch {
        // New file
      }

      linkedFileHandle = handle;
      await saveHandleToIDB('jsonFile', handle);
      persistData(true);
      updateSyncUI('synced', handle.name);
      showToast(`Auto-saving to ${handle.name}`);
    } catch (err) {
      if (err.name !== 'AbortError') {
        showToast('Could not link JSON file.');
      }
    }
  }

  // --- Recursive Folder Scanning ---
  async function scanDirectoryRecursive(dirHandle, prefix = '') {
    const found = [];
    for await (const [name, handle] of dirHandle.entries()) {
      if (handle.kind === 'file') {
        if (isImageFile(name)) {
          const relPath = prefix ? `${prefix}/${name}` : name;
          const subfolder = prefix ? prefix.split('/')[0] : '(Root)';
          found.push({
            name: relPath,
            subfolder,
            getFile: () => handle.getFile()
          });
        }
      } else if (handle.kind === 'directory') {
        const subPrefix = prefix ? `${prefix}/${name}` : name;
        const nested = await scanDirectoryRecursive(handle, subPrefix);
        found.push(...nested);
      }
    }
    return found;
  }

  async function pickFolder() {
    if ('showDirectoryPicker' in window) {
      try {
        const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
        rootFolderName = dirHandle.name;
        showToast(`Scanning "${rootFolderName}"...`);
        const scanned = await scanDirectoryRecursive(dirHandle);
        scanned.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        loadImagesIntoApp(scanned);
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }
    el.fallbackFolderInput.value = '';
    el.fallbackFolderInput.click();
  }

  function handleFallbackFolder(files) {
    const scanned = [];
    let detectedRoot = '';
    for (const file of files) {
      if (!isImageFile(file.name)) continue;
      const fullRel = file.webkitRelativePath || file.name;
      const parts = fullRel.split('/');
      if (!detectedRoot && parts.length > 1) detectedRoot = parts[0];
      const relPath = parts.length > 1 ? parts.slice(1).join('/') : file.name;
      const subfolder = parts.length > 2 ? parts[1] : '(Root)';
      scanned.push({
        name: relPath,
        subfolder,
        getFile: () => Promise.resolve(file)
      });
    }
    rootFolderName = detectedRoot || 'Folder';
    scanned.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    loadImagesIntoApp(scanned);
  }

  function loadImagesIntoApp(images) {
    allImages = images;
    populateSubfolderSelect();
    rebuildQueue(true);
    if (allImages.length === 0) {
      showToast('No image files found in that folder.');
    } else {
      showToast(`Loaded ${allImages.length} images from "${rootFolderName}"`);
    }
  }

  function populateSubfolderSelect() {
    const counts = new Map();
    for (const img of allImages) {
      counts.set(img.subfolder, (counts.get(img.subfolder) || 0) + 1);
    }
    const sortedFolders = Array.from(counts.keys()).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );

    el.subfolderSelect.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = '__ALL__';
    allOpt.textContent = `All Folders (${allImages.length})`;
    el.subfolderSelect.appendChild(allOpt);

    for (const folder of sortedFolders) {
      const opt = document.createElement('option');
      opt.value = folder;
      opt.textContent = `${folder} (${counts.get(folder)})`;
      el.subfolderSelect.appendChild(opt);
    }
    el.subfolderSelect.disabled = allImages.length === 0;
  }

  function isFinishedName(name) {
    return appData.finished.some((item) => item.name === name);
  }

  function rebuildQueue(resetIndex = true) {
    const selectedSub = el.subfolderSelect.value;
    const hideDone = el.hideFinishedCheck.checked;
    const currentItem = currentIndex >= 0 && activeQueue[currentIndex] ? activeQueue[currentIndex].name : null;

    let filtered = allImages.filter((img) => {
      if (selectedSub !== '__ALL__' && img.subfolder !== selectedSub) return false;
      if (hideDone && isFinishedName(img.name)) return false;
      return true;
    });

    if (el.shuffleCheck.checked) {
      filtered = [...filtered];
      for (let i = filtered.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [filtered[i], filtered[j]] = [filtered[j], filtered[i]];
      }
    }

    activeQueue = filtered;

    if (activeQueue.length === 0) {
      currentIndex = -1;
      pauseIntervalTimer();
      showEmptyOrNoMatch();
      return;
    }

    if (!resetIndex && currentItem) {
      const idx = activeQueue.findIndex((i) => i.name === currentItem);
      currentIndex = idx >= 0 ? idx : 0;
    } else {
      currentIndex = 0;
    }

    el.prevBtn.disabled = false;
    el.nextBtn.disabled = false;
    el.intervalPlayPauseBtn.disabled = false;
    el.markFinishedBtn.disabled = false;

    displayCurrentImage();
  }

  function showEmptyOrNoMatch() {
    if (currentObjectUrl) {
      URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = null;
    }
    el.refImage.classList.add('hidden');
    el.emptyState.classList.remove('hidden');
    el.imageCounter.textContent = '0 / 0';
    el.currentFileName.textContent = allImages.length > 0
      ? 'All images in this filter are marked finished'
      : 'No folder loaded';
    el.prevBtn.disabled = true;
    el.nextBtn.disabled = true;
    el.intervalPlayPauseBtn.disabled = true;
    el.markFinishedBtn.disabled = true;
  }

  async function displayCurrentImage() {
    if (currentIndex < 0 || currentIndex >= activeQueue.length) return;
    const item = activeQueue[currentIndex];
    try {
      const file = await item.getFile();
      const nextUrl = URL.createObjectURL(file);
      if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = nextUrl;

      el.refImage.src = nextUrl;
      el.refImage.classList.remove('hidden');
      el.emptyState.classList.add('hidden');
      el.imageCounter.textContent = `${currentIndex + 1} / ${activeQueue.length}`;
      el.currentFileName.textContent = item.name;
      el.currentFileName.title = item.name;
      updateMarkFinishedButton();
    } catch (err) {
      console.error('Failed to display image:', err);
      showToast(`Could not load ${item.name}`);
    }
  }

  function stepImage(delta, fromAutoAdvance = false) {
    if (activeQueue.length === 0) return;
    currentIndex = (currentIndex + delta + activeQueue.length) % activeQueue.length;
    intervalTimer.remainingMs = intervalTimer.durationMs;
    intervalTimer.lastTick = performance.now();
    displayCurrentImage();
    renderIntervalTimerUI();
    if (fromAutoAdvance) {
      playChime('interval');
    }
  }

  // --- Timer 1: Reference Interval Timer ---
  function setIntervalDurationSec(totalSec) {
    const safeSec = Math.max(5, Math.min(7200, Math.round(totalSec)));
    intervalTimer.durationMs = safeSec * 1000;
    intervalTimer.remainingMs = intervalTimer.durationMs;
    intervalTimer.lastTick = performance.now();

    el.customIntervalMin.value = Math.floor(safeSec / 60);
    el.customIntervalSec.value = safeSec % 60;

    el.presetBtns.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.sec) === safeSec);
    });
    renderIntervalTimerUI();
  }

  function toggleIntervalTimer() {
    if (activeQueue.length === 0) return;
    if (intervalTimer.running) {
      pauseIntervalTimer();
    } else {
      intervalTimer.running = true;
      intervalTimer.lastTick = performance.now();
      el.intervalPlayPauseBtn.textContent = 'Pause';
      syncTickLoop();
    }
  }

  function pauseIntervalTimer() {
    intervalTimer.running = false;
    el.intervalPlayPauseBtn.textContent = 'Start';
    syncTickLoop();
  }

  function renderIntervalTimerUI() {
    el.intervalTimerDisplay.textContent = formatMs(intervalTimer.remainingMs, false);
    el.intervalTimerDisplay.classList.toggle('warning', intervalTimer.running && intervalTimer.remainingMs <= 10000);
    const pct = intervalTimer.durationMs > 0
      ? ((intervalTimer.durationMs - intervalTimer.remainingMs) / intervalTimer.durationMs) * 100
      : 0;
    el.intervalProgressBar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  }

  // --- Timer 2: Long Session Timer (Hours + Minutes) ---
  function setLongDurationMins(totalMins) {
    const safeMins = Math.max(1, Math.min(24 * 60 + 59, Math.round(totalMins)));
    const hrs = Math.floor(safeMins / 60);
    const mins = safeMins % 60;

    el.longHoursInput.value = hrs;
    el.longMinutesInput.value = mins;
    longTimer.targetMs = safeMins * 60 * 1000;

    el.longPresetBtns.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.mins) === safeMins);
    });

    if (!longTimer.running && longTimer.elapsedMs === 0) {
      renderLongTimerUI();
    } else {
      // Allow adjusting target while paused/running without breaking elapsed time
      if (longTimer.elapsedMs < longTimer.targetMs) {
        longTimer.completedNotified = false;
      }
      renderLongTimerUI();
    }
    saveLongTimerState();
  }

  function setLongMode(mode) {
    longTimer.mode = mode;
    longTimer.running = false;
    longTimer.elapsedMs = 0;
    longTimer.completedNotified = false;
    el.longModeCountdown.classList.toggle('active', mode === 'countdown');
    el.longModeStopwatch.classList.toggle('active', mode === 'stopwatch');
    el.longDurationWrap.classList.toggle('hidden', mode === 'stopwatch');
    el.longStartPauseBtn.textContent = 'Start';
    renderLongTimerUI();
    saveLongTimerState();
    syncTickLoop();
  }

  function toggleLongTimer() {
    if (longTimer.running) {
      longTimer.running = false;
      el.longStartPauseBtn.textContent = 'Resume';
    } else {
      if (longTimer.mode === 'countdown' && longTimer.elapsedMs >= longTimer.targetMs) {
        longTimer.elapsedMs = 0;
        longTimer.completedNotified = false;
      }
      longTimer.running = true;
      longTimer.lastTick = performance.now();
      longTimer.lastSavedAt = longTimer.lastTick;
      el.longStartPauseBtn.textContent = 'Pause';
    }
    renderLongTimerUI();
    saveLongTimerState();
    syncTickLoop();
  }

  function resetLongTimer() {
    longTimer.running = false;
    longTimer.elapsedMs = 0;
    longTimer.completedNotified = false;
    el.longStartPauseBtn.textContent = 'Start';
    renderLongTimerUI();
    saveLongTimerState();
    syncTickLoop();
  }

  function renderLongTimerUI() {
    let text;
    let warn = false;
    if (longTimer.mode === 'countdown') {
      const rem = Math.max(0, longTimer.targetMs - longTimer.elapsedMs);
      text = formatMs(rem, true);
      warn = longTimer.running && rem <= 60000;
    } else {
      text = formatMs(longTimer.elapsedMs, true);
    }

    el.longTimerDisplay.textContent = text;
    el.longTimerDisplay.classList.toggle('warning', warn);

    // Sync topbar mini status pill
    el.miniLongDisplay.textContent = text;
    el.miniSessionPill.classList.toggle('running', longTimer.running);
    el.miniLongState.textContent = longTimer.running
      ? 'Running'
      : (longTimer.elapsedMs > 0 ? 'Paused' : 'Ready');
  }

  function logLongTimerToToday() {
    if (longTimer.elapsedMs < 5000) {
      showToast('Run the session timer first to log time.');
      return;
    }
    const mins = Math.max(1, Math.round(longTimer.elapsedMs / 60000));
    const today = todayKey();
    const existing = appData.notes[today] || { practiceMinutes: 0, text: '', updatedAt: '' };
    existing.practiceMinutes = (Number(existing.practiceMinutes) || 0) + mins;
    existing.updatedAt = new Date().toISOString();
    appData.notes[today] = existing;

    el.noteDateInput.value = today;
    renderNotebook();
    persistData(true);
    showToast(`Added +${mins} min to ${today}`);
  }

  // --- Unified Tick Loop (Both Timers Completely Independent) ---
  function tickTimers() {
    const now = performance.now();

    if (intervalTimer.running) {
      const dt = now - intervalTimer.lastTick;
      intervalTimer.lastTick = now;
      intervalTimer.remainingMs -= dt;
      if (intervalTimer.remainingMs <= 0) {
        stepImage(1, true);
      } else {
        renderIntervalTimerUI();
      }
    }

    if (longTimer.running) {
      const dt = now - longTimer.lastTick;
      longTimer.lastTick = now;
      longTimer.elapsedMs += dt;
      if (longTimer.mode === 'countdown' && longTimer.elapsedMs >= longTimer.targetMs) {
        longTimer.elapsedMs = longTimer.targetMs;
        longTimer.running = false;
        el.longStartPauseBtn.textContent = 'Start';
        if (!longTimer.completedNotified) {
          longTimer.completedNotified = true;
          playChime('long');
          showToast('Session timer complete! Click "+ Log to Today" to save.');
        }
        saveLongTimerState();
        syncTickLoop();
      } else if (now - longTimer.lastSavedAt >= 5 * 60 * 1000) {
        longTimer.lastSavedAt = now;
        saveLongTimerState();
      }
      renderLongTimerUI();
    }
  }

  // --- Finished List ---
  function updateMarkFinishedButton() {
    if (currentIndex < 0 || !activeQueue[currentIndex]) {
      el.markFinishedBtn.disabled = true;
      el.markFinishedBtn.classList.remove('is-finished');
      el.markFinishedBtn.textContent = 'Mark Finished';
      return;
    }
    const name = activeQueue[currentIndex].name;
    const done = isFinishedName(name);
    el.markFinishedBtn.disabled = false;
    el.markFinishedBtn.classList.toggle('is-finished', done);
    el.markFinishedBtn.textContent = done ? '✓ Finished' : 'Mark Finished';
  }

  function toggleCurrentFinished() {
    if (currentIndex < 0 || !activeQueue[currentIndex]) return;
    const name = activeQueue[currentIndex].name;
    const idx = appData.finished.findIndex((i) => i.name === name);
    if (idx >= 0) {
      appData.finished.splice(idx, 1);
      showToast(`Removed from Finished: ${name}`);
    } else {
      appData.finished.unshift({ name, date: todayKey() });
      showToast(`Marked finished: ${name}`);
    }
    persistData(true);
    renderFinishedList();
    updateMarkFinishedButton();
    if (el.hideFinishedCheck.checked && idx < 0) {
      rebuildQueue(false);
    }
  }

  function renderFinishedList() {
    const query = el.finishedSearchInput.value.trim().toLowerCase();
    el.finishedCountBadge.textContent = String(appData.finished.length);
    el.finishedList.innerHTML = '';

    const items = query
      ? appData.finished.filter((i) => i.name.toLowerCase().includes(query))
      : appData.finished;

    if (items.length === 0) {
      const li = document.createElement('li');
      li.className = 'item-row';
      li.innerHTML = `<span class="item-sub">${query ? 'No matching names' : 'No finished references yet'}</span>`;
      el.finishedList.appendChild(li);
      return;
    }

    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'item-row';

      const main = document.createElement('div');
      main.className = 'item-main';
      const title = document.createElement('div');
      title.className = 'item-title';
      title.textContent = item.name;
      title.title = item.name;
      const sub = document.createElement('div');
      sub.className = 'item-sub';
      sub.textContent = item.date || '';
      main.append(title, sub);

      const del = document.createElement('button');
      del.className = 'icon-delete';
      del.title = 'Remove';
      del.textContent = '×';
      del.addEventListener('click', () => {
        appData.finished = appData.finished.filter((f) => f.name !== item.name);
        persistData(true);
        renderFinishedList();
        updateMarkFinishedButton();
      });

      li.append(main, del);
      el.finishedList.appendChild(li);
    }
  }

  // --- Daily Notebook ---
  function renderNotebookHistoryOnly() {
    const dateKey = el.noteDateInput.value || todayKey();
    const keys = Object.keys(appData.notes).sort((a, b) => b.localeCompare(a));
    let totalMins = 0;
    el.noteHistoryList.innerHTML = '';

    for (const k of keys) {
      const n = appData.notes[k];
      totalMins += Number(n.practiceMinutes) || 0;

      const li = document.createElement('li');
      li.className = `item-row clickable ${k === dateKey ? 'active-date' : ''}`;
      li.addEventListener('click', () => {
        el.noteDateInput.value = k;
        renderNotebook();
      });

      const main = document.createElement('div');
      main.className = 'item-main';
      const title = document.createElement('div');
      title.className = 'item-title';
      title.textContent = `${k}  ·  ${n.practiceMinutes || 0} min`;
      const sub = document.createElement('div');
      sub.className = 'item-sub';
      sub.textContent = (n.text || '(No notes)').replace(/\s+/g, ' ');
      main.append(title, sub);

      const del = document.createElement('button');
      del.className = 'icon-delete';
      del.title = 'Delete day entry';
      del.textContent = '×';
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!confirm(`Delete notebook entry for ${k}?`)) return;
        delete appData.notes[k];
        persistData(true);
        renderNotebook();
      });

      li.append(main, del);
      el.noteHistoryList.appendChild(li);
    }

    if (keys.length === 0) {
      const li = document.createElement('li');
      li.className = 'item-row';
      li.innerHTML = '<span class="item-sub">Start typing above to create today\'s log</span>';
      el.noteHistoryList.appendChild(li);
    }

    const hrs = (totalMins / 60).toFixed(1);
    el.totalPracticeStat.textContent = totalMins >= 60 ? `${totalMins} min (${hrs}h)` : `${totalMins} min total`;
  }

  function renderNotebook() {
    const dateKey = el.noteDateInput.value || todayKey();
    const entry = appData.notes[dateKey] || { practiceMinutes: 0, text: '' };
    el.noteMinutesInput.value = entry.practiceMinutes || 0;
    el.noteTextInput.value = entry.text || '';
    renderNotebookHistoryOnly();
  }

  function saveCurrentNote() {
    const dateKey = el.noteDateInput.value || todayKey();
    const mins = Math.max(0, Number(el.noteMinutesInput.value) || 0);
    const text = el.noteTextInput.value;

    if (mins === 0 && text.trim() === '') {
      delete appData.notes[dateKey];
    } else {
      appData.notes[dateKey] = {
        practiceMinutes: mins,
        text,
        updatedAt: new Date().toISOString()
      };
    }
    persistData(false);
    renderNotebookHistoryOnly();
  }

  // --- Export / Import JSON ---
  function exportJson() {
    const blob = new Blob([JSON.stringify(appData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sketch-data-${todayKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported JSON file.');
  }

  function importJsonFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = normalizeData(JSON.parse(String(reader.result)));
        appData = parsed;
        persistData(true);
        renderNotebook();
        renderFinishedList();
        updateMarkFinishedButton();
        showToast(`Imported ${appData.finished.length} finished & ${Object.keys(appData.notes).length} days.`);
      } catch {
        showToast('Invalid JSON file.');
      }
    };
    reader.readAsText(file);
  }

  // --- Event Bindings ---
  function bindEvents() {
    // Main tabs & mini pill
    el.mainTabBtns.forEach((btn) => {
      btn.addEventListener('click', () => switchMainView(btn.dataset.view));
    });
    el.miniSessionPill.addEventListener('click', () => switchMainView('session'));

    // Folder
    el.pickFolderBtn.addEventListener('click', pickFolder);
    el.emptyPickFolderBtn.addEventListener('click', pickFolder);
    el.fallbackFolderInput.addEventListener('change', (e) => {
      if (e.target.files?.length) handleFallbackFolder(e.target.files);
    });

    el.subfolderSelect.addEventListener('change', () => rebuildQueue(true));
    el.shuffleCheck.addEventListener('change', () => rebuildQueue(true));
    el.hideFinishedCheck.addEventListener('change', () => rebuildQueue(false));

    // Interval timer controls
    el.presetBtns.forEach((btn) => {
      btn.addEventListener('click', () => setIntervalDurationSec(Number(btn.dataset.sec)));
    });
    const onCustomIntervalChange = () => {
      const m = Math.max(0, Number(el.customIntervalMin.value) || 0);
      const s = Math.max(0, Number(el.customIntervalSec.value) || 0);
      setIntervalDurationSec(m * 60 + s);
    };
    el.customIntervalMin.addEventListener('change', onCustomIntervalChange);
    el.customIntervalSec.addEventListener('change', onCustomIntervalChange);
    el.intervalPlayPauseBtn.addEventListener('click', toggleIntervalTimer);
    el.prevBtn.addEventListener('click', () => stepImage(-1, false));
    el.nextBtn.addEventListener('click', () => stepImage(1, false));

    // Stage tools
    el.markFinishedBtn.addEventListener('click', toggleCurrentFinished);
    el.flipBtn.addEventListener('click', () => {
      isFlipped = !isFlipped;
      el.refImage.classList.toggle('flipped', isFlipped);
      el.flipBtn.classList.toggle('active', isFlipped);
    });
    el.grayBtn.addEventListener('click', () => {
      isGrayscale = !isGrayscale;
      el.refImage.classList.toggle('grayscale', isGrayscale);
      el.grayBtn.classList.toggle('active', isGrayscale);
    });
    el.chimeBtn.addEventListener('click', () => {
      chimeEnabled = !chimeEnabled;
      el.chimeBtn.classList.toggle('active', chimeEnabled);
    });

    // Long timer controls (Hours + Minutes + Presets)
    el.longModeCountdown.addEventListener('click', () => setLongMode('countdown'));
    el.longModeStopwatch.addEventListener('click', () => setLongMode('stopwatch'));
    el.longPresetBtns.forEach((btn) => {
      btn.addEventListener('click', () => setLongDurationMins(Number(btn.dataset.mins)));
    });
    const onLongDurationChange = () => {
      const h = Math.max(0, Math.min(24, Number(el.longHoursInput.value) || 0));
      const m = Math.max(0, Math.min(59, Number(el.longMinutesInput.value) || 0));
      setLongDurationMins(h * 60 + m);
    };
    el.longHoursInput.addEventListener('change', onLongDurationChange);
    el.longMinutesInput.addEventListener('change', onLongDurationChange);
    el.longStartPauseBtn.addEventListener('click', toggleLongTimer);
    el.longResetBtn.addEventListener('click', resetLongTimer);
    el.logTimeBtn.addEventListener('click', logLongTimerToToday);

    // Sync
    el.linkJsonBtn.addEventListener('click', handleLinkJsonClick);
    el.exportJsonBtn.addEventListener('click', exportJson);
    el.importJsonBtn.addEventListener('click', () => {
      el.importJsonInput.value = '';
      el.importJsonInput.click();
    });
    el.importJsonInput.addEventListener('change', (e) => importJsonFile(e.target.files?.[0]));

    // Notebook inputs
    el.noteDateInput.addEventListener('change', renderNotebook);
    el.noteMinutesInput.addEventListener('input', saveCurrentNote);
    el.noteTextInput.addEventListener('input', saveCurrentNote);

    // Finished list inputs
    el.finishedSearchInput.addEventListener('input', renderFinishedList);
    const addManual = () => {
      const name = el.manualFinishInput.value.trim();
      if (!name) return;
      if (!isFinishedName(name)) {
        appData.finished.unshift({ name, date: todayKey() });
        persistData(true);
        renderFinishedList();
        updateMarkFinishedButton();
      }
      el.manualFinishInput.value = '';
    };
    el.manualFinishAddBtn.addEventListener('click', addManual);
    el.manualFinishInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addManual();
    });

    // Keyboard shortcuts (only active on References tab & when not typing)
    window.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (activeView !== 'references') return;
      if (e.code === 'Space') {
        e.preventDefault();
        toggleIntervalTimer();
      } else if (e.key === 'ArrowRight') {
        stepImage(1, false);
      } else if (e.key === 'ArrowLeft') {
        stepImage(-1, false);
      } else if (e.key.toLowerCase() === 'f') {
        toggleCurrentFinished();
      } else if (e.key.toLowerCase() === 'h') {
        el.flipBtn.click();
      } else if (e.key.toLowerCase() === 'g') {
        el.grayBtn.click();
      }
    });
  }

  // --- Init ---
  function init() {
    loadLocalData();
    loadLongTimerState();
    el.noteDateInput.value = todayKey();
    renderNotebook();
    renderFinishedList();
    renderIntervalTimerUI();
    renderLongTimerUI();
    bindEvents();
    tryRestoreLinkedJsonHandle();

    window.addEventListener('beforeunload', saveLongTimerState);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') saveLongTimerState();
    });

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  init();
})();
