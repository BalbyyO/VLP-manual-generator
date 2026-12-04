/*
 * VLP Manual HTML Formatter — Workspace UI Shell
 *
 * Presentation-only layer: collapsible / resizable panes, accordion cards,
 * pop-out drawers, menus, tooltips and the Glass surface style.
 *
 * It never reads or writes manual data, never generates VLP HTML/XML, and
 * never calls into app.js internals. It only toggles classes / attributes on
 * the layout and forwards clicks to the existing buttons that app.js binds.
 */
(function () {
  'use strict';

  var SURFACE_KEY = 'vlp_ui_surface';
  var LAYOUT_KEY = 'vlp_ui_layout';
  var ACC_KEY = 'vlp_ui_accordions';
  var MOBILE_MAX = 1024;

  var root = document.documentElement;
  var $ = function (id) { return document.getElementById(id); };

  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_ignore) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_ignore) {}
  }

  function isMobile() {
    return window.innerWidth <= MOBILE_MAX;
  }

  function isModalOpen() {
    return Boolean(document.querySelector('.modal-backdrop.open, .auth-overlay.open'));
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  // =========================================================================
  // Glass surface style
  // =========================================================================
  function applySurface(surface) {
    var next = surface === 'glass' ? 'glass' : 'solid';
    if (next === 'glass') root.setAttribute('data-ui-surface', 'glass');
    else root.removeAttribute('data-ui-surface');
    var btn = $('btnGlassToggle');
    if (btn) btn.setAttribute('aria-pressed', next === 'glass' ? 'true' : 'false');
    try { localStorage.setItem(SURFACE_KEY, next); } catch (_ignore) {}
  }

  var initialSurface = 'solid';
  try { initialSurface = localStorage.getItem(SURFACE_KEY) === 'glass' ? 'glass' : 'solid'; } catch (_ignore) {}
  applySurface(initialSurface);

  // =========================================================================
  // Tooltips ([data-tip])
  // =========================================================================
  var tipEl = null;
  var tipTimer = null;
  var tipTarget = null;

  function hideTip() {
    clearTimeout(tipTimer);
    tipTimer = null;
    tipTarget = null;
    if (tipEl) tipEl.hidden = true;
  }

  function showTip(target) {
    if (!tipEl || !target || !document.body.contains(target)) return;
    var text = target.getAttribute('data-tip');
    if (!text) return;
    tipEl.textContent = text;
    tipEl.hidden = false;
    var r = target.getBoundingClientRect();
    var t = tipEl.getBoundingClientRect();
    var left = r.left + r.width / 2 - t.width / 2;
    left = clamp(left, 8, window.innerWidth - t.width - 8);
    var top = r.bottom + 8;
    if (top + t.height > window.innerHeight - 8) top = r.top - t.height - 8;
    tipEl.style.left = Math.round(left) + 'px';
    tipEl.style.top = Math.round(Math.max(8, top)) + 'px';
  }

  function scheduleTip(target, delay) {
    if (target === tipTarget) return;
    hideTip();
    tipTarget = target;
    tipTimer = setTimeout(function () { showTip(target); }, delay);
  }

  function bindTooltips() {
    tipEl = $('uiTooltip');
    document.addEventListener('pointerover', function (e) {
      if (e.pointerType === 'touch') return;
      var target = e.target.closest && e.target.closest('[data-tip]');
      if (!target) {
        if (tipTarget) hideTip();
        return;
      }
      scheduleTip(target, 420);
    });
    document.addEventListener('focusin', function (e) {
      var target = e.target.closest && e.target.closest('[data-tip]');
      if (target && target.matches(':focus-visible')) scheduleTip(target, 250);
      else hideTip();
    });
    document.addEventListener('pointerdown', hideTip, true);
    document.addEventListener('keydown', hideTip, true);
    window.addEventListener('scroll', hideTip, true);
    window.addEventListener('resize', hideTip);
  }

  // =========================================================================
  // Generic anchored popover helpers
  // =========================================================================
  function positionFixed(anchor, panel, alignRight) {
    var r = anchor.getBoundingClientRect();
    panel.style.visibility = 'hidden';
    panel.style.left = '0px';
    panel.style.top = '0px';
    var p = panel.getBoundingClientRect();
    var left = alignRight ? r.right - p.width : r.left;
    left = clamp(left, 8, window.innerWidth - p.width - 8);
    var top = r.bottom + 6;
    if (top + p.height > window.innerHeight - 8 && r.top - p.height - 6 >= 8) {
      top = r.top - p.height - 6;
    }
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(Math.max(8, top)) + 'px';
    panel.style.visibility = '';
  }

  function menuItems(container) {
    return Array.prototype.slice.call(
      container.querySelectorAll('[role="menuitem"]:not(:disabled), .theme-option-btn')
    ).filter(function (el) { return el.offsetParent !== null; });
  }

  function handleMenuArrowKeys(e, container) {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].indexOf(e.key) === -1) return;
    var items = menuItems(container);
    if (!items.length) return;
    e.preventDefault();
    var idx = items.indexOf(document.activeElement);
    if (e.key === 'Home') idx = 0;
    else if (e.key === 'End') idx = items.length - 1;
    else if (e.key === 'ArrowDown') idx = idx < 0 ? 0 : (idx + 1) % items.length;
    else idx = idx <= 0 ? items.length - 1 : idx - 1;
    items[idx].focus();
  }

  // =========================================================================
  // Floating context menu (used by tree rows & step cards in app.js)
  // =========================================================================
  var floatMenu = null;
  var floatAnchor = null;

  function closeMenu(restoreFocus) {
    if (!floatMenu) return;
    floatMenu.remove();
    floatMenu = null;
    if (floatAnchor) {
      floatAnchor.setAttribute('aria-expanded', 'false');
      if (restoreFocus && document.body.contains(floatAnchor)) floatAnchor.focus();
    }
    floatAnchor = null;
  }

  /**
   * Opens a small action menu anchored to `anchor`.
   * items: [{ label, hint, disabled, danger, separatorBefore, onSelect }]
   */
  function openMenu(anchor, items, opts) {
    var options = opts || {};
    if (floatMenu && floatAnchor === anchor) {
      closeMenu(false);
      return;
    }
    closeMenu(false);
    hideTip();

    var menu = document.createElement('div');
    menu.className = 'float-menu';
    menu.setAttribute('role', 'menu');
    menu.tabIndex = -1;
    if (options.label) menu.setAttribute('aria-label', options.label);

    (items || []).forEach(function (item) {
      if (!item) return;
      if (item.separatorBefore) {
        var sep = document.createElement('div');
        sep.className = 'menu-divider';
        menu.appendChild(sep);
      }
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'menu-item-btn' + (item.danger ? ' is-danger' : '');
      btn.setAttribute('role', 'menuitem');
      btn.disabled = Boolean(item.disabled);
      var lbl = document.createElement('span');
      lbl.textContent = item.label;
      btn.appendChild(lbl);
      if (item.hint) {
        var hint = document.createElement('span');
        hint.className = 'float-menu-hint';
        hint.textContent = item.hint;
        btn.appendChild(hint);
      }
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        closeMenu(false);
        if (typeof item.onSelect === 'function') item.onSelect();
      });
      menu.appendChild(btn);
    });

    menu.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
        return;
      }
      if (e.key === 'Tab') {
        closeMenu(false);
        return;
      }
      handleMenuArrowKeys(e, menu);
    });

    document.body.appendChild(menu);
    floatMenu = menu;
    floatAnchor = anchor;
    anchor.setAttribute('aria-expanded', 'true');
    positionFixed(anchor, menu, true);

    var first = menuItems(menu)[0];
    if (options.focusFirst && first) first.focus();
    else menu.focus({ preventScroll: true });
  }

  function bindFloatMenuDismiss() {
    document.addEventListener('pointerdown', function (e) {
      if (!floatMenu) return;
      if (floatMenu.contains(e.target) || (floatAnchor && floatAnchor.contains(e.target))) return;
      closeMenu(false);
    }, true);
    window.addEventListener('resize', function () { closeMenu(false); });
    document.addEventListener('scroll', function (e) {
      if (floatMenu && !floatMenu.contains(e.target)) closeMenu(false);
    }, true);
  }

  // =========================================================================
  // Top bar "More" panel & toolbar "Insert" menu
  // =========================================================================
  function setupDropdown(wrapId, btnId, panelId, alignRight, useFixed) {
    var wrap = $(wrapId);
    var btn = $(btnId);
    var panel = $(panelId);
    if (!wrap || !btn || !panel) return null;

    function isOpen() {
      return !panel.classList.contains('hidden');
    }

    function close(restoreFocus) {
      if (!isOpen()) return;
      panel.classList.add('hidden');
      btn.setAttribute('aria-expanded', 'false');
      if (restoreFocus) btn.focus();
    }

    function open(viaKeyboard) {
      hideTip();
      panel.classList.remove('hidden');
      btn.setAttribute('aria-expanded', 'true');
      if (useFixed) {
        positionFixed(btn, panel, alignRight);
      } else {
        // Anchored inside a clipped pane: flip to right-aligned if it would overflow.
        panel.classList.remove('align-right');
        var pane = wrap.closest('.pane');
        var limit = pane ? pane.getBoundingClientRect().right : window.innerWidth;
        if (panel.getBoundingClientRect().right > limit - 8) panel.classList.add('align-right');
      }
      var first = menuItems(panel)[0];
      if (viaKeyboard && first) first.focus();
    }

    btn.addEventListener('click', function (e) {
      if (isOpen()) close(false);
      else open(e.detail === 0);
    });

    btn.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' && !isOpen()) {
        e.preventDefault();
        open(true);
      }
    });

    panel.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close(true);
        return;
      }
      handleMenuArrowKeys(e, panel);
    });

    // Capture phase so app.js handlers that stopPropagation() still dismiss us.
    document.addEventListener('click', function (e) {
      if (!isOpen()) return;
      if (wrap.contains(e.target)) return;
      close(false);
    }, true);

    window.addEventListener('resize', function () { close(false); });

    return { open: open, close: close, isOpen: isOpen, panel: panel };
  }

  var moreMenu = null;
  var insertMenu = null;

  function bindMenus() {
    moreMenu = setupDropdown('moreMenuWrap', 'btnMoreMenu', 'moreMenuPanel', true, true);
    insertMenu = setupDropdown('insertMenuWrap', 'btnInsertMenu', 'insertMenu', false, false);

    if (moreMenu) {
      moreMenu.panel.addEventListener('click', function (e) {
        var target = e.target.closest('button');
        if (!target || target.id === 'btnColorTheme') return;
        // Close after any action (theme choice, guide, bug report, layout, account).
        setTimeout(function () { moreMenu.close(false); }, 0);
      });
    }

    if (insertMenu) {
      insertMenu.panel.addEventListener('click', function (e) {
        if (e.target.closest('.tb-menu-item')) {
          setTimeout(function () { insertMenu.close(false); }, 0);
        }
      });
    }
  }

  // =========================================================================
  // Accordions
  // =========================================================================
  var accState = readJson(ACC_KEY, {});

  function accById(id) {
    return document.querySelector('.acc[data-acc="' + id + '"]');
  }

  function setAccOpen(acc, open, opts) {
    if (!acc || acc.hasAttribute('data-acc-proxy')) return;
    var options = opts || {};
    acc.classList.toggle('is-open', open);
    var toggle = acc.querySelector(':scope > .acc-head > .acc-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');

    if (open && options.exclusive !== false) {
      var group = acc.closest('[data-acc-group]');
      if (group) {
        group.querySelectorAll(':scope > .acc.is-open').forEach(function (other) {
          if (other !== acc && !other.classList.contains('is-popped')) setAccOpen(other, false, { persist: true });
        });
      }
    }

    if (options.persist !== false) {
      accState[acc.getAttribute('data-acc')] = open;
      writeJson(ACC_KEY, accState);
    }
  }

  function openAccById(id, scroll) {
    var acc = accById(id);
    if (!acc) return;
    if (acc.classList.contains('is-popped')) return;
    if (!acc.classList.contains('is-open')) setAccOpen(acc, true);
    if (scroll) {
      requestAnimationFrame(function () {
        acc.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    }
  }

  function initAccordions() {
    document.querySelectorAll('.acc[data-acc]').forEach(function (acc) {
      var id = acc.getAttribute('data-acc');
      var saved = accState[id];
      var open = typeof saved === 'boolean' ? saved : acc.getAttribute('data-acc-default') === 'open';
      setAccOpen(acc, open, { persist: false, exclusive: false });
    });

    // Enforce single-open per group after restoring saved state.
    document.querySelectorAll('[data-acc-group]').forEach(function (group) {
      var opened = group.querySelectorAll(':scope > .acc.is-open');
      for (var i = 1; i < opened.length; i++) setAccOpen(opened[i], false, { persist: false });
    });

    document.addEventListener('click', function (e) {
      var toggle = e.target.closest('.acc-toggle');
      if (!toggle || toggle.hasAttribute('data-proxy-click')) return;
      var acc = toggle.closest('.acc');
      if (!acc || acc.classList.contains('is-popped')) return;
      setAccOpen(acc, !acc.classList.contains('is-open'));
    });

    // Expand the target section *before* app.js focuses a field inside it.
    document.addEventListener('click', function (e) {
      var trigger = e.target.closest && e.target.closest('[data-acc-open]');
      if (!trigger) return;
      if (trigger.matches('input[type="checkbox"]') && !trigger.checked) return;
      openAccById(trigger.getAttribute('data-acc-open'), true);
    }, true);

    // Proxy accordion (Raw Text Converter): mirror the app-owned toggle button.
    document.querySelectorAll('.acc[data-acc-proxy]').forEach(function (acc) {
      var source = $(acc.getAttribute('data-acc-proxy'));
      var toggle = acc.querySelector('.acc-toggle');
      if (!source || !toggle) return;
      var sync = function () {
        var expanded = source.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        acc.classList.toggle('is-open', expanded);
      };
      new MutationObserver(sync).observe(source, { attributes: true, attributeFilter: ['aria-expanded'] });
      sync();
    });
  }

  // Keep inserted markup visible: if the last focused text field sits in a
  // collapsed section, expand that section before the toolbar edits it.
  var lastTrackedField = null;

  function bindSelectionVisibility() {
    document.addEventListener('focusin', function (e) {
      if (e.target && e.target.dataset && e.target.dataset.trackSelection === 'true') {
        lastTrackedField = e.target;
      }
    });
    document.addEventListener('click', function (e) {
      var tb = e.target.closest && e.target.closest('#editorToolbar [data-inline-tag], #editorToolbar [data-list-type]');
      if (!tb || !lastTrackedField || !document.body.contains(lastTrackedField)) return;
      var acc = lastTrackedField.closest('.acc');
      if (acc && !acc.classList.contains('is-open') && !acc.hasAttribute('data-acc-proxy')) {
        setAccOpen(acc, true);
      }
    }, true);
  }

  // =========================================================================
  // Drawers: Syntax Help & pop-out section editor
  // =========================================================================
  var drawerReturnFocus = {};
  var popped = null; // { acc, inner, placeholder }

  function updateScrim() {
    var scrim = $('drawerScrim');
    if (!scrim) return;
    var anyOpen = Boolean(document.querySelector('.drawer:not([hidden])'));
    scrim.hidden = !(anyOpen && isMobile());
  }

  function openDrawer(id, opener) {
    var drawer = $(id);
    if (!drawer) return;
    hideTip();
    drawerReturnFocus[id] = opener || document.activeElement;
    drawer.hidden = false;
    document.querySelectorAll('[aria-controls="' + id + '"]').forEach(function (b) {
      b.setAttribute('aria-expanded', 'true');
    });
    var focusTarget = drawer.querySelector('[data-close-drawer]');
    if (focusTarget) focusTarget.focus({ preventScroll: true });
    updateScrim();
  }

  function closeDrawer(id, restoreFocus) {
    var drawer = $(id);
    if (!drawer || drawer.hidden) return;
    if (id === 'popoutDrawer') restorePopout();
    drawer.hidden = true;
    document.querySelectorAll('[aria-controls="' + id + '"]').forEach(function (b) {
      b.setAttribute('aria-expanded', 'false');
    });
    var back = drawerReturnFocus[id];
    if (restoreFocus !== false && back && document.body.contains(back) && back.offsetParent !== null) {
      back.focus({ preventScroll: true });
    }
    updateScrim();
  }

  function sizePopout() {
    var drawer = $('popoutDrawer');
    var workspace = $('workspace');
    if (!drawer || !workspace) return;
    var preview = workspace.querySelector('.pane-preview');
    var gutter = 8;
    if (!isMobile() && preview && workspace.getAttribute('data-preview') === 'split') {
      var left = preview.getBoundingClientRect().left;
      var width = Math.max(520, Math.round(left - gutter * 2));
      drawer.style.setProperty('--popout-w', width + 'px');
    } else {
      drawer.style.removeProperty('--popout-w');
    }
  }

  function popOut(acc) {
    if (!acc) return;
    if (popped && popped.acc === acc) return;
    restorePopout();
    var body = acc.querySelector(':scope > .acc-body');
    var inner = body && body.querySelector(':scope > .acc-body-inner');
    var drawerBody = $('popoutDrawerBody');
    if (!inner || !drawerBody) return;

    var placeholder = document.createElement('div');
    placeholder.className = 'popout-placeholder';
    var msg = document.createElement('span');
    msg.textContent = 'Editing in the pop-out panel.';
    var back = document.createElement('button');
    back.type = 'button';
    back.className = 'btn btn-secondary btn-sm';
    back.textContent = 'Dock back here';
    back.addEventListener('click', function () { closeDrawer('popoutDrawer'); });
    placeholder.appendChild(msg);
    placeholder.appendChild(back);

    body.appendChild(placeholder);
    drawerBody.appendChild(inner);
    acc.classList.add('is-popped');
    setAccOpen(acc, true, { persist: false, exclusive: false });

    var titleEl = acc.querySelector('.acc-title');
    var drawerTitle = $('popoutDrawerTitle');
    if (drawerTitle) drawerTitle.textContent = titleEl ? titleEl.textContent : 'Editing';

    popped = { acc: acc, inner: inner, placeholder: placeholder };
    sizePopout();
    openDrawer('popoutDrawer', acc.querySelector('[data-popout]'));
  }

  function restorePopout() {
    if (!popped) return;
    var body = popped.acc.querySelector(':scope > .acc-body');
    if (body) {
      body.insertBefore(popped.inner, popped.placeholder);
      popped.placeholder.remove();
    }
    popped.acc.classList.remove('is-popped');
    popped = null;
  }

  function bindDrawers() {
    document.addEventListener('click', function (e) {
      var opener = e.target.closest('[data-open-drawer]');
      if (opener) {
        var id = opener.getAttribute('data-open-drawer');
        var drawer = $(id);
        if (drawer && !drawer.hidden && opener.closest('#editorToolbar')) closeDrawer(id);
        else openDrawer(id, opener);
        return;
      }
      var closer = e.target.closest('[data-close-drawer]');
      if (closer) {
        var d = closer.closest('.drawer');
        if (d) closeDrawer(d.id);
        return;
      }
      var pop = e.target.closest('[data-popout]');
      if (pop) {
        popOut(pop.closest('.acc'));
      }
    });

    var scrim = $('drawerScrim');
    if (scrim) {
      scrim.addEventListener('click', function () {
        closeDrawer('syntaxDrawer');
        closeDrawer('popoutDrawer');
      });
    }

    // Dock the pop-out back when its page mode is hidden (node / mode switch).
    ['overviewEditor', 'stepsEditor', 'rawEditor'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      new MutationObserver(function () {
        if (!popped) return;
        var group = popped.acc.closest('[data-acc-group]');
        if (group && group.classList.contains('hidden')) closeDrawer('popoutDrawer', false);
      }).observe(el, { attributes: true, attributeFilter: ['class'] });
    });

    window.addEventListener('resize', function () {
      sizePopout();
      updateScrim();
    });
  }

  // =========================================================================
  // Pane layout: collapsible sidebar, collapsible / expandable preview,
  // drag-to-resize gutters
  // =========================================================================
  var layout = Object.assign({ sidebar: 'expanded', preview: 'split', sidebarW: null, previewW: null }, readJson(LAYOUT_KEY, {}));
  var workspace = null;

  function saveLayout() {
    writeJson(LAYOUT_KEY, layout);
  }

  function applyLayout() {
    if (!workspace) return;
    workspace.setAttribute('data-sidebar', layout.sidebar);
    workspace.setAttribute('data-preview', layout.preview);
    if (layout.sidebarW) workspace.style.setProperty('--sidebar-w', layout.sidebarW + 'px');
    else workspace.style.removeProperty('--sidebar-w');
    if (layout.previewW) workspace.style.setProperty('--preview-w', layout.previewW + 'px');
    else workspace.style.removeProperty('--preview-w');

    var sbBtn = $('btnToggleSidebar');
    if (sbBtn) sbBtn.setAttribute('aria-expanded', layout.sidebar === 'expanded' ? 'true' : 'false');
    document.querySelectorAll('[data-ui-action="preview-expand"]').forEach(function (b) {
      var expanded = layout.preview === 'expanded';
      b.setAttribute('aria-pressed', expanded ? 'true' : 'false');
      b.setAttribute('aria-label', expanded ? 'Restore split view' : 'Expand preview');
      b.setAttribute('data-tip', expanded ? 'Restore split view' : 'Expand preview to full width');
    });
    if (popped) sizePopout();
  }

  function setSidebar(mode) {
    layout.sidebar = mode;
    applyLayout();
    saveLayout();
  }

  function setPreview(mode) {
    layout.preview = mode;
    applyLayout();
    saveLayout();
  }

  function toggleSidebar() {
    setSidebar(layout.sidebar === 'expanded' ? 'hidden' : 'expanded');
  }

  function togglePreview() {
    setPreview(layout.preview === 'collapsed' ? 'split' : 'collapsed');
  }

  function workspaceMetrics() {
    var rect = workspace.getBoundingClientRect();
    var styles = getComputedStyle(workspace);
    var pad = parseFloat(styles.paddingLeft) || 8;
    var rz = parseFloat(styles.getPropertyValue('--rz-w')) || 8;
    var sidebar = workspace.querySelector('.pane-sidebar');
    var preview = workspace.querySelector('.pane-preview');
    return {
      rect: rect,
      pad: pad,
      rz: rz,
      sidebarW: sidebar && sidebar.offsetParent !== null ? sidebar.getBoundingClientRect().width : 0,
      previewW: preview && preview.offsetParent !== null ? preview.getBoundingClientRect().width : 0
    };
  }

  var EDITOR_MIN = 380;

  function clampSidebar(px, m) {
    var max = m.rect.width - 2 * m.pad - 2 * m.rz - EDITOR_MIN - (layout.preview === 'split' ? Math.max(320, m.previewW) : 48);
    return Math.round(clamp(px, 200, Math.max(200, Math.min(460, max))));
  }

  function clampPreview(px, m) {
    var side = layout.sidebar === 'expanded' ? m.sidebarW : (layout.sidebar === 'rail' ? 48 : 0);
    var max = m.rect.width - 2 * m.pad - 2 * m.rz - EDITOR_MIN - side;
    return Math.round(clamp(px, 320, Math.max(320, max)));
  }

  function bindResizers() {
    workspace.querySelectorAll('.pane-resizer').forEach(function (handle) {
      var kind = handle.getAttribute('data-resize');

      function applyWidth(px) {
        var m = workspaceMetrics();
        if (kind === 'sidebar') layout.sidebarW = clampSidebar(px, m);
        else layout.previewW = clampPreview(px, m);
        applyLayout();
      }

      handle.addEventListener('pointerdown', function (e) {
        if (e.button !== 0 || isMobile()) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        handle.classList.add('is-active');
        document.body.classList.add('is-resizing');
        hideTip();

        var onMove = function (ev) {
          var m = workspaceMetrics();
          if (kind === 'sidebar') applyWidth(ev.clientX - m.rect.left - m.pad);
          else applyWidth(m.rect.right - m.pad - ev.clientX);
        };
        var onUp = function () {
          handle.classList.remove('is-active');
          document.body.classList.remove('is-resizing');
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onUp);
          handle.removeEventListener('pointercancel', onUp);
          saveLayout();
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
      });

      handle.addEventListener('dblclick', function () {
        if (kind === 'sidebar') layout.sidebarW = null;
        else layout.previewW = null;
        applyLayout();
        saveLayout();
      });

      handle.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        var step = e.shiftKey ? 64 : 16;
        var m = workspaceMetrics();
        var dir = e.key === 'ArrowRight' ? 1 : -1;
        if (kind === 'sidebar') applyWidth(m.sidebarW + dir * step);
        else applyWidth(m.previewW - dir * step);
        saveLayout();
      });
    });

    window.addEventListener('resize', function () {
      if (isMobile()) return;
      var m = workspaceMetrics();
      var changed = false;
      if (layout.sidebarW) {
        var s = clampSidebar(layout.sidebarW, m);
        if (s !== layout.sidebarW) { layout.sidebarW = s; changed = true; }
      }
      if (layout.previewW) {
        var p = clampPreview(layout.previewW, m);
        if (p !== layout.previewW) { layout.previewW = p; changed = true; }
      }
      if (changed) applyLayout();
    });
  }

  function bindLayoutActions() {
    var sbBtn = $('btnToggleSidebar');
    if (sbBtn) sbBtn.addEventListener('click', toggleSidebar);

    document.addEventListener('click', function (e) {
      var actionEl = e.target.closest('[data-ui-action]');
      if (actionEl) {
        var action = actionEl.getAttribute('data-ui-action');
        if (action === 'sidebar-toggle') toggleSidebar();
        else if (action === 'sidebar-rail') setSidebar('rail');
        else if (action === 'sidebar-expand') setSidebar('expanded');
        else if (action === 'sidebar-settings') {
          setSidebar('expanded');
          openAccById('pkg', false);
          var nameInput = $('manualNameInput');
          if (nameInput) nameInput.focus();
        } else if (action === 'preview-toggle') togglePreview();
        else if (action === 'preview-collapse') setPreview('collapsed');
        else if (action === 'preview-restore') setPreview('split');
        else if (action === 'preview-expand') setPreview(layout.preview === 'expanded' ? 'split' : 'expanded');
        else if (action === 'layout-reset') {
          layout = { sidebar: 'expanded', preview: 'split', sidebarW: null, previewW: null };
          applyLayout();
          saveLayout();
        }
        return;
      }
      var proxy = e.target.closest('[data-proxy-click]');
      if (proxy) {
        var target = $(proxy.getAttribute('data-proxy-click'));
        if (target && target !== proxy) target.click();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (isModalOpen()) return;
      if (e.key === '\\') {
        e.preventDefault();
        toggleSidebar();
      } else if (e.key === '.') {
        e.preventDefault();
        togglePreview();
      }
    });
  }

  // =========================================================================
  // Live counters & mirrors
  // =========================================================================
  var countRaf = null;

  function refreshCounters() {
    countRaf = null;
    document.querySelectorAll('[data-count-of]').forEach(function (chip) {
      var n = document.querySelectorAll(chip.getAttribute('data-count-of')).length;
      var suffix = chip.getAttribute('data-count-suffix');
      var text = '';
      if (n > 0) {
        if (suffix) {
          var parts = suffix.split('|');
          text = n + (n === 1 ? parts[0] : (parts[1] || parts[0]));
        } else {
          text = String(n);
        }
      }
      if (chip.textContent !== text) chip.textContent = text;
    });
    document.querySelectorAll('[data-mirror]').forEach(function (el) {
      var src = $(el.getAttribute('data-mirror'));
      if (src && el.textContent !== src.textContent) el.textContent = src.textContent;
    });
  }

  function scheduleCounters() {
    if (countRaf === null) countRaf = requestAnimationFrame(refreshCounters);
  }

  function bindCounters() {
    var observer = new MutationObserver(scheduleCounters);
    ['editorBody', 'popoutDrawerBody', 'nodeCountLabel'].forEach(function (id) {
      var el = $(id);
      if (el) observer.observe(el, { childList: true, subtree: true, characterData: true });
    });
    scheduleCounters();
  }

  // =========================================================================
  // Editor width classes (adaptive toolbar labels / section tags)
  // =========================================================================
  function bindEditorWidth() {
    var editor = document.querySelector('.pane-editor');
    if (!editor || typeof ResizeObserver === 'undefined') return;
    var apply = function (width) {
      if (!width) return;
      editor.classList.toggle('ed-wide', width >= 780);
      editor.classList.toggle('ed-narrow', width <= 560);
      editor.classList.toggle('ed-xnarrow', width <= 480);
    };
    new ResizeObserver(function (entries) {
      apply(entries[0].contentRect.width);
    }).observe(editor);
    apply(editor.getBoundingClientRect().width);
  }

  // =========================================================================
  // Global Escape handling (menus first, then drawers)
  // =========================================================================
  function bindEscape() {
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (floatMenu) {
        closeMenu(true);
        return;
      }
      if (insertMenu && insertMenu.isOpen()) {
        insertMenu.close(true);
        return;
      }
      if (moreMenu && moreMenu.isOpen()) {
        moreMenu.close(true);
        return;
      }
      if (isModalOpen()) return;
      var drawers = ['popoutDrawer', 'syntaxDrawer'];
      for (var i = 0; i < drawers.length; i++) {
        var d = $(drawers[i]);
        if (d && !d.hidden) {
          closeDrawer(drawers[i]);
          return;
        }
      }
    });
  }

  // =========================================================================
  // Boot
  // =========================================================================
  function init() {
    workspace = $('workspace');
    var glassBtn = $('btnGlassToggle');
    if (glassBtn) {
      glassBtn.addEventListener('click', function () {
        applySurface(root.getAttribute('data-ui-surface') === 'glass' ? 'solid' : 'glass');
      });
    }
    applySurface(initialSurface);
    if (workspace) {
      applyLayout();
      bindResizers();
    }
    bindTooltips();
    bindFloatMenuDismiss();
    bindMenus();
    initAccordions();
    bindSelectionVisibility();
    bindDrawers();
    bindLayoutActions();
    bindCounters();
    bindEditorWidth();
    bindEscape();
  }

  window.VLPUi = {
    openMenu: openMenu,
    closeMenu: closeMenu,
    openSection: function (id) { openAccById(id, true); },
    hideTooltip: hideTip
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
