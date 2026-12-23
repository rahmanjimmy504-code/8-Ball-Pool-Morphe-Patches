/*
 * Vector Bot Menu — injected by the "Bot menu (legit autoplay)" Morphe patch.
 *
 * What this is:
 *   Vector 3.2.0 already ships a planner bot inside level.js (the same bot the
 *   developers use to verify that levels are completable). It is normally only
 *   reachable from the hidden editor toolbar ("Bot" button / ?bot).
 *   This menu exposes that bot in normal play and lets you tune it.
 *
 * Legit-play rules enforced here:
 *   - The bot only sends the game's own inputs (Up/Down/Left/Right/Trick) through
 *     the same press() the touch buttons and keyboard use. It never teleports,
 *     never grants itself cubes/coins/tricks, never slows time and never kills
 *     the hunter. Every collectible is picked up by physically running through it.
 *   - "Rewind budget" defaults to 0. With 0 the bot must play the level the way
 *     it is actually played: if it dies, the game respawns it at the checkpoint
 *     like a human — the run state is never rolled back. (The planner still
 *     simulates hypothetical futures internally to choose each input, exactly
 *     like the shipped bot does; only the chosen inputs are committed.)
 *   - Raising the rewind budget turns on the developers' practice/solution
 *     behaviour (state rollback after death). That is explicitly labelled
 *     "not first-try" in the UI and is off by default.
 *
 * Settings persist in localStorage ("vector.botmenu.v1").
 */
(function () {
  'use strict';

  var STORE_KEY = 'vector.botmenu.v1';
  var BOT_OPTIONS_GLOBAL = '__vectorBotOptions';
  var BOT_HUD_GLOBAL = '__vectorBotHud';

  /* ------------------------------------------------------------------ *
   *  Bot tuning options (whitelist — these are the only keys the menu
   *  may inject into the game's makeBot() call):
   *    tries     rollouts evaluated per planning round
   *    depth     planning horizon, in grains
   *    commit    grains executed before replanning
   *    grain     frames per grain
   *    budget    live-state rewinds allowed after death/caught (0 = first-try)
   *    aim       plan airborne sequences that jump onto bonus cubes/trick zones
   *    ride      plan routes that ride moving platforms/lifts to reach goals
   *    detour    look for side routes (upper/lower paths, mouths) to reach goals
   *    chaseCap  how long to keep chasing one detour target before giving up
   *    retries   how many times to retry a failed target before dropping it
   *    patience  frames without progress before the bot gets "desperate"
   *    mark      frames between checkpoint bookmarks
   *    keep      bookmark ring size
   * ------------------------------------------------------------------ */
  var PRESETS = {
    pro: {
      icon: '⚡',
      label: 'Legit Pro (lighter CPU)',
      hint: 'Balanced first-try play: aims at cubes/tricks, rides platforms, takes detours.',
      options: { tries: 20, depth: 26, commit: 5, grain: 6, budget: 0, aim: true, ride: true, detour: true, chaseCap: 5400, retries: 8, patience: 900, mark: 90, keep: 10 }
    },
    max: {
      icon: '🏆',
      label: 'Maximum — all cubes & tricks (recommended)',
      // Rebalanced for weaker devices: 36/30/4 (first Maximum) stuttered badly
      // on low-end tablets. 28 tries/depth 30/commit 5 keeps completion at
      // ~60% of that planning cost. Depth matters per level: 38 systematically
      // missed trick gates; 28 missed a detour cube on Classic 1-1 that 30
      // gets reliably. Validated headlessly (Story 01 perfect, Bonus 02 all
      // tricks, Story 02 perfect).
      hint: 'Deep planning with long cube/trick chases at about half the CPU of Ultra. Best balance for weaker devices.',
      options: { tries: 28, depth: 30, commit: 5, grain: 6, budget: 0, aim: true, ride: true, detour: true, chaseCap: 20000, retries: 12, patience: 900, mark: 90, keep: 10 }
    },
    ultra: {
      icon: '🔥',
      label: 'Ultra — max quality (heavy CPU)',
      hint: 'Widest search per think (36 tries, depth 32): most reliable cube/trick completion incl. sticky levels, but can stutter on weaker devices.',
      options: { tries: 36, depth: 32, commit: 5, grain: 6, budget: 0, aim: true, ride: true, detour: true, chaseCap: 20000, retries: 12, patience: 900, mark: 90, keep: 10 }
    },
    speed: {
      icon: '🚀',
      label: 'Speedrun',
      hint: 'Fast lines and speed boosts first; gives up on far detours quickly.',
      options: { tries: 16, depth: 24, commit: 4, grain: 6, budget: 0, aim: true, ride: true, detour: false, chaseCap: 1800, retries: 6, patience: 450, mark: 90, keep: 10 }
    },
    shipped: {
      icon: '🛠',
      label: 'Developer default',
      hint: 'The bot exactly as shipped (no aim/ride/detour; may rewind after death).',
      options: { tries: 14, depth: 22, commit: 5, grain: 6, budget: 400, aim: false, ride: false, detour: false, chaseCap: 5400, retries: 8, patience: 600, mark: 90, keep: 10 }
    }
  };

  var NUM_RANGES = {
    tries: [1, 64], depth: [4, 64], commit: [1, 12], budget: [0, 1000],
    chaseCap: [0, 60000], retries: [0, 32], patience: [60, 3000], mark: [0, 600], keep: [1, 50]
  };
  var BOOL_KEYS = ['aim', 'ride', 'detour'];
  var GRAINS = [3, 6, 10];

  function clampNum(v, lo, hi, fallback) {
    var n = Math.round(Number(v));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(hi, Math.max(lo, n));
  }

  function sanitizeOptions(input) {
    var src = input && typeof input === 'object' ? input : {};
    var out = {};
    Object.keys(NUM_RANGES).forEach(function (k) {
      var r = NUM_RANGES[k];
      out[k] = clampNum(src[k], r[0], r[1], PRESETS.pro.options[k]);
    });
    var g = Number(src.grain);
    out.grain = GRAINS.indexOf(g) >= 0 ? g : PRESETS.pro.options.grain;
    BOOL_KEYS.forEach(function (k) { out[k] = src[k] === undefined ? PRESETS.pro.options[k] : !!src[k]; });
    return out;
  }

  /* ---------------------------- settings ---------------------------- */
  function defaultSettings() {
    return { enabled: false, preset: 'max', options: sanitizeOptions(PRESETS.max.options), ui: {} };
  }
  function loadSettings() {
    try {
      var raw = globalThis.localStorage && globalThis.localStorage.getItem(STORE_KEY);
      if (!raw) return defaultSettings();
      var parsed = JSON.parse(raw);
      var base = defaultSettings();
      base.enabled = !!parsed.enabled;
      if (parsed.preset && PRESETS[parsed.preset]) base.preset = parsed.preset;
      // Migrations for saved presets (only untouched old preset values are
      // rewritten; custom tuning is kept):
      //  - max 36/38/4 or 36/30/4: stuttered on weak devices -> lighter Maximum.
      //  - max 28/28/5: missed a detour cube on Classic 1-1 -> depth 30.
      //  - ultra 36/30/4: superseded by wider 36/32/5.
      if (parsed.options && parsed.preset === 'max' && parsed.options.commit === 4 && parsed.options.tries === 36 &&
          (parsed.options.depth === 38 || parsed.options.depth === 30)) {
        parsed.options.tries = 28; parsed.options.depth = 30; parsed.options.commit = 5;
      } else if (parsed.options && parsed.preset === 'max' && parsed.options.tries === 28 &&
          parsed.options.depth === 28 && parsed.options.commit === 5) {
        parsed.options.depth = 30;
      } else if (parsed.options && parsed.preset === 'ultra' && parsed.options.tries === 36 &&
          parsed.options.depth === 30 && parsed.options.commit === 4) {
        parsed.options.depth = 32; parsed.options.commit = 5;
      }
      base.options = sanitizeOptions(parsed.options || (PRESETS[base.preset] || {}).options);
      if (parsed.ui && typeof parsed.ui === 'object') base.ui = parsed.ui;
      return base;
    } catch (e) { return defaultSettings(); }
  }
  function saveSettings() {
    try { globalThis.localStorage && globalThis.localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) { /* private mode */ }
  }
  var settings = loadSettings();

  /* The patched level.js spreads __vectorBotOptions() into the live bot's
   * options at run creation. Only whitelisted tuning keys are ever returned,
   * so the menu cannot touch the game's snapshot/restore/onPress wiring. */
  globalThis[BOT_OPTIONS_GLOBAL] = function () {
    try { return sanitizeOptions(settings.options); } catch (e) { return {}; }
  };

  /* ------------------------- live HUD refs -------------------------- */
  var hud = null; // {ju, ce, jt, ie, at}
  globalThis[BOT_HUD_GLOBAL] = function (ju, ce, jt, ie) {
    // Called from inside the game's level loader: never let a menu error
    // break level loading.
    try {
      hud = { ju: ju || null, ce: ce || null, jt: jt || null, ie: ie || null, at: Date.now() };
      refreshStats();
      maybeAutoEnable();
    } catch (e) { /* ignore */ }
  };

  function autoBtn() { return document.getElementById('auto'); }
  function againBtn() { return document.getElementById('again'); }
  function botIsOn() { var b = autoBtn(); return !!(b && b.classList.contains('on')); }

  var lastToggleAt = 0;
  function setBot(on, opts) {
    var silent = opts && opts.silent;
    var b = autoBtn();
    if (!b) { if (!silent) toast('Open a level first — the game bot button is not ready yet.'); return false; }
    if (on !== botIsOn()) { lastToggleAt = Date.now(); b.click(); }
    settings.enabled = !!on;
    saveSettings();
    syncToggleUI();
    return true;
  }

  function maybeAutoEnable() {
    if (!settings.enabled || !hud || !hud.ce) return;
    if (botIsOn()) return;
    if (!autoBtn()) return;
    // Small delay so the freshly created run settles before the restart click.
    setTimeout(function () {
      if (settings.enabled && hud && hud.ce && !botIsOn()) setBot(true, { silent: true });
    }, 60);
  }

  function restartRun() {
    var again = againBtn();
    if (again) { again.click(); return true; }
    var b = autoBtn();
    if (!b) return false;
    if (botIsOn()) {
      b.click();
      setTimeout(function () { var b2 = autoBtn(); if (b2 && !botIsOn()) b2.click(); }, 400);
    } else {
      b.click();
    }
    return true;
  }

  /* ------------------------------ UI -------------------------------- */
  var root = null, fab = null, panel = null, pill = null, toastEl = null, toastTimer = 0;
  var els = {};

  var CSS = [
    '#vbm-root{position:fixed;inset:0;z-index:2147483000;pointer-events:none;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#eef6f8}',
    '#vbm-root *{box-sizing:border-box}',
    /* Floating button: draggable anywhere on screen (tap opens the panel). */
    '#vbm-fab{pointer-events:auto;position:absolute;top:calc(env(safe-area-inset-top,0px) + 10px);right:10px;border:1px solid #ffffff55;background:linear-gradient(135deg,#0e7490e6,#155e75e6);color:#eef6f8;border-radius:999px;padding:8px 13px;font-size:13px;font-weight:800;letter-spacing:.2px;cursor:grab;box-shadow:0 6px 20px #000a;touch-action:none;user-select:none;-webkit-user-select:none;transition:transform .15s,box-shadow .15s}',
    '#vbm-fab:active{cursor:grabbing;transform:scale(.96)}',
    '#vbm-fab.on{background:linear-gradient(135deg,#16a34ae6,#166534e6);border-color:#4ade80;color:#dcfce7;box-shadow:0 6px 22px #16653499}',
    '#vbm-fab.dragging{transition:none;opacity:.92;transform:none}',
    /* Panel: header is the drag handle; body scrolls. */
    '#vbm-panel{pointer-events:auto;position:absolute;top:calc(env(safe-area-inset-top,0px) + 52px);right:8px;width:min(302px,calc(100vw - 16px));display:flex;flex-direction:column;background:linear-gradient(180deg,#0d2436f7,#071624f7);border:1px solid #ffffff38;border-radius:18px;box-shadow:0 14px 44px #000d;overflow:hidden}',
    '#vbm-panel[hidden]{display:none!important}',
    '#vbm-panel:not([hidden]){animation:vbm-in .16s ease-out}',
    '#vbm-panel.vbm-noanim{animation:none}',
    '@keyframes vbm-in{from{opacity:0;transform:translateY(-6px) scale(.98)}to{opacity:1;transform:none}}',
    '.vbm-head{display:flex;align-items:center;gap:7px;flex:none;padding:8px 10px;background:linear-gradient(135deg,#0e7490d9,#312e81c9);cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}',
    '.vbm-head:active{cursor:grabbing}',
    '.vbm-title{font-size:13.5px;font-weight:900;letter-spacing:.2px;white-space:nowrap}',
    '.vbm-draghint{color:#ffffff80;font-size:15px;line-height:1;cursor:grab}',
    '.vbm-dot{width:9px;height:9px;border-radius:50%;background:#64748b;flex:none;margin-left:auto}',
    '.vbm-dot.on{background:#4ade80;box-shadow:0 0 9px #4ade80;animation:vbm-pulse 1.6s ease-in-out infinite}',
    '@keyframes vbm-pulse{0%,100%{opacity:1}50%{opacity:.4}}',
    '.vbm-status{font-size:11px;font-weight:900;letter-spacing:.9px;color:#bae6fd;flex:none}',
    '.vbm-status.on{color:#86efac}',
    '.vbm-close{width:24px;height:24px;flex:none;border-radius:50%;border:1px solid #ffffff40;background:#ffffff1a;color:#e2f4fb;font-size:13px;font-weight:900;cursor:pointer;line-height:1;padding:0}',
    '.vbm-body{overflow-y:auto;padding:9px 12px 11px;max-height:calc(100dvh - 116px);touch-action:pan-y}',
    '#vbm-panel .sub{margin:0 0 7px;font-size:11px;color:#9fc6d4;line-height:1.4}',
    '.vbm-sect{font-size:10.5px;font-weight:900;letter-spacing:1.1px;text-transform:uppercase;color:#7dd3fc;margin:8px 0 4px}',
    '#vbm-panel .rowbtns{display:flex;gap:7px;margin:7px 0}',
    '#vbm-panel button.big{flex:1;border:0;border-radius:11px;padding:10px 7px;font-size:14px;font-weight:900;cursor:pointer;background:linear-gradient(135deg,#16a34a,#166534);color:#fff;min-height:40px;box-shadow:0 4px 14px #16653466}',
    '#vbm-panel button.big.off{background:linear-gradient(135deg,#b91c1c,#7f1d1d);box-shadow:0 4px 14px #7f1d1d66}',
    '#vbm-panel button.ghost{flex:1;border:1px solid #ffffff44;border-radius:11px;padding:9px 7px;font-size:12.5px;font-weight:800;cursor:pointer;background:#ffffff14;color:#eef6f8;min-height:40px}',
    '#vbm-panel button.wide{width:100%;margin:0 0 8px}',
    '#vbm-panel button:active{transform:scale(.97)}',
    '#vbm-chips{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0}',
    '#vbm-chips button{border:1px solid #ffffff38;background:#ffffff10;color:#cfe9f2;border-radius:999px;padding:6px 10px;font-size:12px;font-weight:800;cursor:pointer;min-height:32px}',
    '#vbm-chips button.on{background:linear-gradient(135deg,#0891b2,#0e7490);color:#fff;border-color:#67e8f9;box-shadow:0 3px 10px #0e749066}',
    '#vbm-hint{font-size:11px;color:#9fc6d4;line-height:1.4;margin:3px 0 1px;min-height:15px}',
    '#vbm-panel details{margin-top:7px;border-top:1px solid #ffffff22;padding-top:6px}',
    '#vbm-panel summary{cursor:pointer;font-size:12.5px;font-weight:800;color:#bae6fd;padding:3px 0}',
    '.vbm-opt{display:flex;align-items:center;gap:7px;margin:5px 0;font-size:12px}',
    '.vbm-opt label{flex:0 0 112px;color:#d7eef5}',
    '.vbm-opt input[type=range]{flex:1;min-width:52px;accent-color:#22d3ee;height:24px}',
    '.vbm-opt .val{flex:0 0 40px;text-align:right;font-variant-numeric:tabular-nums;color:#7dd3fc;font-weight:800}',
    '.vbm-opt input[type=checkbox]{width:20px;height:20px;accent-color:#22d3ee;flex:0 0 auto}',
    '.vbm-opt select{background:#0b2233;color:#eef6f8;border:1px solid #ffffff44;border-radius:8px;padding:7px 8px;font-size:13px;font-weight:700}',
    '.vbm-warn{display:none;margin:6px 0;padding:8px 10px;border-radius:10px;background:#451a03;color:#fed7aa;font-size:11.5px;line-height:1.45;border:1px solid #f59e0b66}',
    '.vbm-warn.show{display:block}',
    /* Live collectible progress bars (cubes / tricks / coins). */
    '#vbm-bars{margin:6px 0 2px;display:grid;gap:4px}',
    '.vbm-bar{display:flex;align-items:center;gap:7px;font-size:11.5px}',
    '.vbm-bar .bl{flex:0 0 48px;color:#9fc6d4;font-weight:800}',
    '.vbm-bar .bt{flex:1;height:7px;border-radius:99px;background:#ffffff1f;overflow:hidden}',
    '.vbm-bar .bf{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#22d3ee,#34d399);transition:width .35s ease}',
    '.vbm-bar.trick .bf{background:linear-gradient(90deg,#f59e0b,#facc15)}',
    '.vbm-bar .bv{flex:0 0 42px;text-align:right;font-weight:900;font-variant-numeric:tabular-nums}',
    '#vbm-stats{display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;margin:6px 0 2px;font-size:12px}',
    '#vbm-stats .k{color:#9fc6d4}',
    '#vbm-stats .v{text-align:right;font-weight:800;font-variant-numeric:tabular-nums}',
    '#vbm-stats .full{grid-column:1/-1;text-align:center;color:#d7eef5;font-weight:700}',
    '#vbm-panel pre{font-size:10.5px;white-space:pre-wrap;word-break:break-word;color:#a5f3fc;background:#00000055;border-radius:8px;padding:8px;max-height:100px;overflow:auto}',
    '#vbm-pill{pointer-events:none;position:absolute;left:10px;bottom:calc(env(safe-area-inset-bottom,0px) + 10px);background:#0b2233d9;border:1px solid #ffffff38;color:#e0f2fe;border-radius:999px;padding:6px 11px;font-size:11.5px;font-weight:800;display:none;max-width:calc(100vw - 20px);box-shadow:0 4px 14px #0009}',
    '#vbm-pill.show{display:block}',
    '#vbm-toast{pointer-events:none;position:absolute;left:50%;transform:translateX(-50%);bottom:calc(env(safe-area-inset-bottom,0px) + 56px);background:#052e16f0;border:1px solid #4ade80;color:#dcfce7;border-radius:12px;padding:10px 16px;font-size:13px;font-weight:700;display:none;max-width:calc(100vw - 32px);text-align:center;box-shadow:0 8px 24px #000a}',
    '#vbm-toast.show{display:block}'
  ].join('');

  function el(tag, cls, parent, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    if (parent) parent.appendChild(n);
    return n;
  }
  function stop(e) { if (e) e.stopPropagation(); }

  /* --------------------- draggable menu --------------------- *
   * The FAB and the panel header can be dragged anywhere on screen.
   * Positions persist in settings.ui ({fab:{x,y}, panel:{x,y}} as
   * viewport left/top). A movement threshold distinguishes taps
   * (toggle panel) from drags (suppress the following click). */
  var suppressClickUntil = 0;

  function viewportSize() {
    var de = document.documentElement;
    return {
      w: (window.innerWidth || (de && de.clientWidth) || 360),
      h: (window.innerHeight || (de && de.clientHeight) || 640)
    };
  }
  function clampPos(x, y, w, h) {
    var vp = viewportSize();
    return {
      x: Math.min(Math.max(0, x), Math.max(0, vp.w - (w || 0))),
      y: Math.min(Math.max(0, y), Math.max(0, vp.h - (h || 0)))
    };
  }
  function setPos(elm, x, y) {
    var r = elm.getBoundingClientRect();
    var p = clampPos(x, y, r.width, r.height);
    elm.style.left = p.x + 'px';
    elm.style.top = p.y + 'px';
    elm.style.right = 'auto';
    elm.style.bottom = 'auto';
  }
  function savedPos(key) {
    var p = settings.ui && settings.ui[key];
    return p && isFinite(p.x) && isFinite(p.y) ? { x: p.x, y: p.y } : null;
  }
  function storePos(key, elm) {
    var r = elm.getBoundingClientRect();
    settings.ui = settings.ui || {};
    settings.ui[key] = { x: Math.round(r.left), y: Math.round(r.top) };
    saveSettings();
  }
  function applySavedPos(elm, key) {
    var p = savedPos(key);
    if (p) setPos(elm, p.x, p.y);
  }
  function makeDraggable(handle, target, key, ignoreFn) {
    var dragging = false, moved = false, startX = 0, startY = 0, baseL = 0, baseT = 0;
    handle.addEventListener('pointerdown', function (e) {
      stop(e);
      if (ignoreFn && ignoreFn(e)) return;
      var r = target.getBoundingClientRect();
      baseL = r.left; baseT = r.top;
      startX = e.clientX; startY = e.clientY;
      dragging = true; moved = false;
      try { if (handle.setPointerCapture && e.pointerId !== undefined) handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    });
    handle.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var dx = e.clientX - startX, dy = e.clientY - startY;
      if (!moved && Math.abs(dx) + Math.abs(dy) >= 7) {
        moved = true;
        target.classList.add('dragging');
        target.classList.add('vbm-noanim'); // stop entrance animation fighting the drag (and replaying after)
        if (e.preventDefault) e.preventDefault();
      }
      if (moved) {
        var p = clampPos(baseL + dx, baseT + dy, target.offsetWidth, target.offsetHeight);
        target.style.left = p.x + 'px';
        target.style.top = p.y + 'px';
        target.style.right = 'auto';
        target.style.bottom = 'auto';
      }
    });
    function endDrag() {
      if (!dragging) return;
      dragging = false;
      target.classList.remove('dragging');
      if (moved) { storePos(key, target); suppressClickUntil = Date.now() + 400; }
    }
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
  }

  function buildUI() {
    if (root) return;
    root = el('div', '', document.body);
    root.id = 'vbm-root';
    var style = el('style', '', root);
    style.textContent = CSS;

    fab = el('button', '', root, '🤖 Bot');
    fab.id = 'vbm-fab';
    fab.type = 'button';
    fab.title = 'Tap to open the bot menu — drag to move';
    // Draggable: tap toggles the panel, drag repositions the button anywhere.
    makeDraggable(fab, fab, 'fab', null);
    fab.addEventListener('click', function (e) {
      stop(e);
      if (Date.now() < suppressClickUntil) return; // was a drag, not a tap
      togglePanel();
    });

    panel = el('div', '', root);
    panel.id = 'vbm-panel';
    panel.hidden = true;
    ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove'].forEach(function (t) {
      panel.addEventListener(t, stop);
    });

    // Draggable header: title, live status dot/text, close button.
    var head = el('div', 'vbm-head', panel);
    head.id = 'vbm-head';
    head.title = 'Drag to move the menu';
    el('span', 'vbm-title', head, '🤖 Bot Menu');
    el('span', 'vbm-draghint', head, '⠿');
    els.statusDot = el('span', 'vbm-dot', head);
    els.statusDot.id = 'vbm-status-dot';
    els.statusText = el('span', 'vbm-status', head, 'BOT OFF');
    els.statusText.id = 'vbm-status-text';
    var closeBtn = el('button', 'vbm-close', head, '✕');
    closeBtn.type = 'button';
    closeBtn.title = 'Close menu';
    closeBtn.addEventListener('click', function (e) { stop(e); panel.hidden = true; });
    makeDraggable(head, panel, 'panel', function (e) {
      return e.target && e.target.closest && e.target.closest('button');
    });

    var panelBody = el('div', 'vbm-body', panel);
    var sub = el('p', 'sub', panelBody,
      'The game\u2019s own planner bot, normal inputs only: runs, jumps, vaults, slides, speed boosts and ' +
      'platform rides — collecting cubes, tricks and coins by really passing through them. ' +
      'Drag 🤖 or the header to move this menu.');

    el('div', 'vbm-sect', panelBody, 'Preset');
    var chips = el('div', '', panelBody); chips.id = 'vbm-chips';
    var hint = el('div', '', panelBody); hint.id = 'vbm-hint';
    Object.keys(PRESETS).forEach(function (key) {
      var b = el('button', '', chips, (PRESETS[key].icon ? PRESETS[key].icon + ' ' : '') + PRESETS[key].label);
      b.type = 'button';
      b.dataset.preset = key;
      b.addEventListener('click', function (ev) {
        stop(ev);
        settings.preset = key;
        settings.options = sanitizeOptions(PRESETS[key].options);
        saveSettings();
        syncControls();
        toast('Preset: ' + PRESETS[key].label + ' — press “Apply &amp; restart”.');
      });
    });

    var row = el('div', 'rowbtns', panelBody);
    var toggleBtn = el('button', 'big', row, '▶ Bot ON');
    toggleBtn.id = 'vbm-toggle'; toggleBtn.type = 'button';
    var applyBtn = el('button', 'ghost', row, 'Apply &amp; restart');
    applyBtn.id = 'vbm-apply'; applyBtn.type = 'button';
    toggleBtn.addEventListener('click', function (e) {
      stop(e);
      var on = !botIsOn();
      if (setBot(on)) toast(on ? 'Bot is playing this run.' : 'Bot off — you have the controls.');
    });
    applyBtn.addEventListener('click', function (e) {
      stop(e);
      saveSettings();
      if (restartRun()) toast('Restarting run with the new bot settings…');
      else toast('Could not restart the run from here.');
    });
    els.toggleBtn = toggleBtn;

    // Secret developer mode (unlocked by the "Unlock developer mode"
    // Morphe patch): opens the game's own cheat panel — 40+ dev toggles
    // (Editor Developer Mode, Bot plays, All heroes/levels, record runs,
    // payments/push/progress tools, ...). On desktop the panel also opens
    // with the `~` (Backquote) key and from Settings → CHEATS.
    var devBtn = el('button', 'ghost wide', panelBody, '🛠 Developer mode: secret cheat panel');
    devBtn.id = 'vbm-devmode'; devBtn.type = 'button';
    devBtn.addEventListener('click', function (e) {
      stop(e);
      var cheats = globalThis.VECTOR_CHEATS;
      if (cheats && typeof cheats.toggle === 'function') { cheats.toggle(); }
      else toast('Developer mode is locked: enable the “Unlock developer mode” patch in Morphe and re-apply.');
    });

    var warn = el('div', 'vbm-warn', panelBody,
      '⚠ Rewind budget is above 0: after a death the bot may roll the run state back and retry. ' +
      'That is practice mode — not a first-try run. Set it to 0 for legit first-try play.');
    warn.id = 'vbm-warn';
    els.warn = warn;

    var adv = el('details', '', panelBody);
    el('summary', '', adv, 'Bot tuning (advanced)');
    var body = el('div', '', adv);

    function slider(key, label, min, max, step) {
      var wrap = el('div', 'vbm-opt', body);
      var lab = el('label', '', wrap, label);
      var inp = document.createElement('input');
      inp.type = 'range'; inp.min = String(min); inp.max = String(max); inp.step = String(step || 1);
      inp.dataset.opt = key;
      var val = el('span', 'val', wrap, '');
      inp.addEventListener('input', function () {
        settings.options[key] = Number(inp.value);
        settings.options = sanitizeOptions(settings.options);
        val.textContent = String(settings.options[key]);
        settings.preset = 'custom';
        saveSettings();
        syncPresetChips();
        syncWarn();
      });
      els['opt_' + key] = inp; els['val_' + key] = val;
      return inp;
    }
    function check(key, label) {
      var wrap = el('div', 'vbm-opt', body);
      el('label', '', wrap, label);
      var inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.dataset.opt = key;
      inp.addEventListener('change', function (e) {
        stop(e);
        settings.options[key] = !!inp.checked;
        settings.options = sanitizeOptions(settings.options);
        settings.preset = 'custom';
        saveSettings();
        syncPresetChips();
      });
      var note = el('span', '', wrap, '');
      els['opt_' + key] = inp;
      return inp;
    }

    slider('tries', 'Planning tries', 1, 64);
    slider('depth', 'Lookahead (depth)', 4, 64);
    slider('commit', 'Commit window', 1, 12);
    slider('budget', 'Rewind budget', 0, 400, 1);
    slider('chaseCap', 'Detour chase cap', 0, 60000, 600);
    slider('retries', 'Target retries', 0, 32);
    slider('patience', 'Patience (frames)', 60, 3000, 60);
    check('aim', 'Aim jumps at cubes/tricks');
    check('ride', 'Ride moving platforms');
    check('detour', 'Side-route detours');

    var grainWrap = el('div', 'vbm-opt', body);
    el('label', '', grainWrap, 'Step grain (frames)');
    var grainSel = document.createElement('select');
    grainSel.dataset.opt = 'grain';
    GRAINS.forEach(function (g) {
      var o = document.createElement('option');
      o.value = String(g); o.textContent = String(g);
      grainSel.appendChild(o);
    });
    grainSel.addEventListener('change', function (e) {
      stop(e);
      settings.options.grain = Number(grainSel.value);
      settings.options = sanitizeOptions(settings.options);
      settings.preset = 'custom';
      saveSettings();
      syncPresetChips();
    });
    grainWrap.appendChild(grainSel);
    els.opt_grain = grainSel;

    var statsWrap = el('div', '', panelBody);
    statsWrap.style.marginTop = '8px';
    el('div', '', statsWrap, '<b>Live run</b>').style.fontSize = '13px';
    var bars = el('div', '', statsWrap); bars.id = 'vbm-bars';
    els.bars = bars;
    var grid = el('div', '', statsWrap); grid.id = 'vbm-stats';
    els.stats = grid;
    var raw = el('details', '', statsWrap);
    el('summary', '', raw, 'Raw bot stats');
    els.rawStats = el('pre', '', raw, '—');

    var note = el('p', 'sub', panelBody,
      'Settings apply at the next run start (“Apply &amp; restart”). Classic and hard-mode levels use the same ' +
      'planner — it reads the live level geometry, authored control hints, moving platforms and the hunter, ' +
      'competition-style, every run. The planner is stochastic: stronger presets raise the chance of a clean ' +
      'first-try completion, but no bot can promise a perfect run on every level. Deaths are handled by the ' +
      'game&#8217;s normal checkpoint respawn.');
    note.style.marginTop = '7px';

    pill = el('div', '', root);
    pill.id = 'vbm-pill';
    toastEl = el('div', '', root);
    toastEl.id = 'vbm-toast';

    // Restore dragged positions; keep everything on-screen after resizes.
    applySavedPos(fab, 'fab');
    window.addEventListener('resize', function () {
      [fab, panel].forEach(function (elm) {
        if (elm && elm.style.left) {
          var r = elm.getBoundingClientRect();
          setPos(elm, r.left, r.top);
        }
      });
    });

    syncControls();
    syncToggleUI();
    refreshStats();
  }

  function togglePanel() {
    if (!panel) return;
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
      panel.classList.remove('vbm-noanim'); // replay entrance animation on open
      // Apply the saved drag position now that the panel has real dimensions.
      if (!panel.style.left) applySavedPos(panel, 'panel');
      refreshStats();
    }
  }

  function syncPresetChips() {
    if (!root) return;
    var chips = root.querySelectorAll('#vbm-chips button');
    chips.forEach(function (b) { b.classList.toggle('on', b.dataset.preset === settings.preset); });
    var hint = document.getElementById('vbm-hint');
    if (hint) {
      hint.textContent = settings.preset && PRESETS[settings.preset]
        ? PRESETS[settings.preset].hint
        : 'Custom tuning — every slider below applies at the next run start.';
    }
  }

  function syncWarn() {
    if (els.warn) els.warn.classList.toggle('show', Number(settings.options.budget) > 0);
  }

  function syncControls() {
    settings.options = sanitizeOptions(settings.options);
    Object.keys(NUM_RANGES).forEach(function (k) {
      var inp = els['opt_' + k];
      if (inp) inp.value = String(settings.options[k]);
      var val = els['val_' + k];
      if (val) val.textContent = String(settings.options[k]);
    });
    BOOL_KEYS.forEach(function (k) {
      var inp = els['opt_' + k];
      if (inp) inp.checked = !!settings.options[k];
    });
    if (els.opt_grain) els.opt_grain.value = String(settings.options.grain);
    syncPresetChips();
    syncWarn();
  }

  function syncToggleUI() {
    var on = botIsOn();
    if (fab) {
      fab.classList.toggle('on', on);
      fab.textContent = on ? '🤖 Bot ON' : '🤖 Bot';
    }
    if (els.toggleBtn) {
      els.toggleBtn.textContent = on ? '⏸ Bot OFF' : '▶ Bot ON';
      els.toggleBtn.classList.toggle('off', on);
    }
    if (els.statusDot) els.statusDot.classList.toggle('on', on);
    if (els.statusText) {
      els.statusText.textContent = on ? 'BOT ON' : 'BOT OFF';
      els.statusText.classList.toggle('on', on);
    }
    if (pill) pill.classList.toggle('show', on && !!hud);
  }

  function toast(msg) {
    if (!toastEl) return;
    toastEl.innerHTML = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2600);
  }

  /* --------------------------- stats -------------------------------- */
  function safe(fn) { try { return fn(); } catch (e) { return undefined; } }

  function collectStats() {
    var out = { ready: !!hud, rows: [] };
    if (!hud) return out;
    var ce = hud.ce, ie = hud.ie;
    var bot = safe(function () { return hud.ju && hud.ju.stats; });
    var st = ce && ce.st;
    var totals = (ie && ie.info && ie.info.stat) || {};
    function row(k, v) { if (v !== undefined && v !== null && v !== '') out.rows.push([k, String(v)]); }

    row('Bot state', botIsOn() ? 'playing' : 'off');
    row('Level', (ie && ie.name) || '—');
    if (st) {
      out.counts = {
        bonus: [st.bonus.size, totals.bonus],
        trick: [st.tricks.size, totals.trick],
        coin: [st.coins.size, totals.coin]
      };
      row('Animation', st.name || '—');
      row('Cubes', st.bonus.size + ' / ' + (totals.bonus !== undefined ? totals.bonus : '?'));
      row('Tricks', st.tricks.size + ' / ' + (totals.trick !== undefined ? totals.trick : '?'));
      row('Coins', st.coins.size + ' / ' + (totals.coin !== undefined ? totals.coin : '?'));
      row('Deaths', st.deaths);
      row('Status', st.win ? '🏁 finished' : st.dead ? 'respawning…' : 'running');
    }
    if (bot) {
      // Bot stats keys are Russian in the shipped bot; translate for display.
      row('Rewinds (must stay 0)', bot.rewinds);
      row('Gates launched', bot['\u043F\u0443\u0441\u043A\u0430\u0442\u0435\u043B\u0435\u0439']);
      row('Platforms ridden', bot['\u043E\u0431\u044A\u0435\u0437\u0436\u0435\u043D\u043E']);
      row('Bookmarks', bot['\u0437\u0430\u043A\u043B\u0430\u0434\u043E\u043A']);
      row('Thinks / rollouts', (bot.thinks || 0) + ' / ' + (bot.rolled || 0));
      out.raw = bot;
    }
    out.levelName = (ie && ie.name) || '';
    if (st) {
      out.pillText = '🤖 ' + (totals.bonus !== undefined ? ('Cubes ' + st.bonus.size + '/' + totals.bonus + ' · ') : '') +
        'Tricks ' + st.tricks.size + (totals.trick !== undefined ? '/' + totals.trick : '') +
        ' · Deaths ' + (st.deaths || 0) + (bot && bot.rewinds ? ' · Rewinds ' + bot.rewinds : '');
    }
    return out;
  }

  function renderBars(counts) {
    if (!els.bars) return;
    if (!counts) { els.bars.innerHTML = ''; return; }
    function bar(label, cls, pair) {
      var have = pair[0], total = pair[1];
      var pct = total ? Math.min(100, Math.round(100 * have / total)) : 0;
      return '<div class="vbm-bar ' + cls + '"><span class="bl">' + label + '</span>' +
        '<span class="bt"><span class="bf" style="width:' + pct + '%"></span></span>' +
        '<span class="bv">' + have + '/' + (total === undefined ? '?' : total) + '</span></div>';
    }
    els.bars.innerHTML =
      bar('Cubes', '', counts.bonus) +
      bar('Tricks', 'trick', counts.trick) +
      bar('Coins', '', counts.coin);
  }

  function refreshStats() {
    if (!els.stats) return;
    var s = collectStats();
    if (!s.ready) {
      els.stats.innerHTML = '<div class="full">Start any level to see live bot stats.</div>';
      if (els.rawStats) els.rawStats.textContent = '—';
      renderBars(null);
      return;
    }
    renderBars(s.counts);
    els.stats.innerHTML = s.rows.map(function (r) {
      return '<div class="k">' + escapeHtml(r[0]) + '</div><div class="v">' + escapeHtml(r[1]) + '</div>';
    }).join('');
    if (els.rawStats) els.rawStats.textContent = s.raw ? JSON.stringify(s.raw, null, 1) : '—';
    if (pill && s.pillText) pill.textContent = s.pillText;
    syncToggleUI();
  }

  function escapeHtml(t) {
    return String(t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* Poll: keep fab/pill in sync with the game's own Bot button, refresh
   * stats while a run is live, and adopt external toggles (editor button)
   * as the saved preference. Only stats refresh — enabling happens on
   * run start (see maybeAutoEnable) so we never fight a manual toggle. */
  setInterval(function () {
    if (!root) return;
    var on = botIsOn();
    if (Date.now() - lastToggleAt > 1200 && on !== settings.enabled && autoBtn()) {
      // The game's button was toggled outside this menu: adopt it, but do
      // not re-enable from here — the next run start will honour the setting.
      settings.enabled = on;
      saveSettings();
    }
    syncToggleUI();
    if (hud && (!panel.hidden || on)) refreshStats();
  }, 500);

  /* ------------------------------ init ------------------------------ */
  function init() {
    buildUI();
    refreshStats();
    maybeAutoEnable();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
  // Safety net: if DOMContentLoaded already fired before this classic
  // script ran in some WebView timings, mount on window load instead.
  setTimeout(function () { if (!root) init(); }, 2500);

  globalThis.__vectorBotMenu = {
    version: 1,
    getSettings: function () { return JSON.parse(JSON.stringify(settings)); },
    setOptions: function (o) { settings.options = sanitizeOptions(o); saveSettings(); syncControls(); },
    setEnabled: function (on) { return setBot(!!on); },
    hud: function () { return hud; }
  };
})();
