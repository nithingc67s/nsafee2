/**
 * NSAFEE Independent Browser Integrity Event Monitor
 *
 * Binds real DOM/window listeners for:
 *  - Fullscreen exit (`fullscreenchange`)
 *  - Tab / document visibility change (`visibilitychange`)
 *  - Window focus loss (`blur`)
 *  - Clipboard actions (`copy`, `paste`, `cut`)
 *  - Context menu (`contextmenu`)
 *  - Supported keyboard restrictions (print Ctrl/Cmd+P, DevTools F12 / Ctrl+Shift+I/J/C / Cmd+Opt+I, View Source Ctrl+U)
 *  - Browser print lifecycle (`beforeprint`)
 *
 * IMPORTANT SECURITY DISCLOSURE:
 * Standard browser JavaScript listeners cannot prevent OS-level task switching (Alt+Tab,
 * virtual desktops, external monitors, or system hotkeys). True OS-level lockdown requires
 * Safe Exam Browser (SEB) or a managed institutional kiosk environment.
 */

export function detectSecureBrowserEnvironment(nav = typeof navigator !== 'undefined' ? navigator : null) {
  const ua = String(nav?.userAgent || '');
  const isSEB = /\bSEB\b|SafeExamBrowser/i.test(ua);
  const isKiosk = Boolean(
    typeof window !== 'undefined' &&
      (window.SafeExamBrowser || (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches && isSEB))
  );

  return {
    safeExamBrowserDetected: isSEB || isKiosk,
    lockdownLevel: isSEB || isKiosk ? 'SEB_KIOSK' : 'BROWSER_MONITORED',
    capabilityDisclosure: isSEB || isKiosk
      ? 'Safe Exam Browser / managed kiosk environment detected.'
      : 'Standard browser monitoring active. Browser events detect focus/tab/clipboard actions but cannot prevent OS-level app switching; enable Safe Exam Browser (SEB) for kiosk lockdown.'
  };
}

export function attachBrowserIntegrityListeners({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  proctoringConfig = {},
  onEvent,
  onFullscreenChangeState
} = {}) {
  if (!doc || !win || typeof onEvent !== 'function') {
    return () => {};
  }

  const enabled = proctoringConfig?.enabled !== false;
  if (!enabled) {
    return () => {};
  }

  const fullscreenRequired = Boolean(proctoringConfig?.requireFullscreen);
  const allowCopyPaste = Boolean(proctoringConfig?.allowCopyPaste);
  const allowRightClick = Boolean(proctoringConfig?.allowRightClick);
  const allowPrint = Boolean(proctoringConfig?.allowPrint);

  const onVisChange = () => {
    if (doc.hidden || doc.visibilityState === 'hidden') {
      onEvent('TAB_SWITCH', {
        confidence: 0.99,
        detectionSource: 'visibility-api',
        metadata: { visibilityState: doc.visibilityState || 'hidden' }
      });
    }
  };

  const onBlur = () => {
    onEvent('WINDOW_BLUR', {
      confidence: 0.85,
      detectionSource: 'window-focus',
      metadata: { hasFocus: typeof doc.hasFocus === 'function' ? doc.hasFocus() : false }
    });
  };

  const onFullscreenChange = () => {
    const isFs = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
    if (typeof onFullscreenChangeState === 'function') {
      onFullscreenChangeState(isFs);
    }
    if (!isFs && fullscreenRequired) {
      onEvent('FULLSCREEN_EXIT', {
        confidence: 0.99,
        detectionSource: 'fullscreen-api'
      });
    }
  };

  const onCopy = (e) => {
    if (!allowCopyPaste) {
      e.preventDefault?.();
      onEvent('COPY_ATTEMPT', {
        confidence: 0.99,
        detectionSource: 'clipboard-policy'
      });
    }
  };

  const onPaste = (e) => {
    if (!allowCopyPaste) {
      e.preventDefault?.();
      onEvent('PASTE_ATTEMPT', {
        confidence: 0.99,
        detectionSource: 'clipboard-policy'
      });
    }
  };

  const onCut = (e) => {
    if (!allowCopyPaste) {
      e.preventDefault?.();
      onEvent('CUT_ATTEMPT', {
        confidence: 0.99,
        detectionSource: 'clipboard-policy'
      });
    }
  };

  const onContextMenu = (e) => {
    if (!allowRightClick) {
      e.preventDefault?.();
      onEvent('RIGHT_CLICK', {
        confidence: 0.88,
        detectionSource: 'contextmenu-policy'
      });
    }
  };

  const onBeforePrint = () => {
    if (!allowPrint) {
      onEvent('PRINT_ATTEMPT', {
        confidence: 0.98,
        detectionSource: 'print-lifecycle'
      });
    }
  };

  const onKeyDown = (e) => {
    const key = String(e.key || '').toLowerCase();
    const ctrlOrMeta = Boolean(e.ctrlKey || e.metaKey);

    if (!allowPrint && ctrlOrMeta && key === 'p') {
      e.preventDefault?.();
      onEvent('PRINT_ATTEMPT', {
        confidence: 0.98,
        detectionSource: 'keyboard-policy',
        metadata: { shortcut: 'Ctrl/Cmd+P' }
      });
      return;
    }

    // Supported DevTools / inspection shortcuts
    const isDevToolsShortcut =
      key === 'f12' ||
      (ctrlOrMeta && e.shiftKey && ['i', 'j', 'c'].includes(key)) ||
      (e.metaKey && e.altKey && ['i', 'j', 'c'].includes(key)) ||
      (ctrlOrMeta && key === 'u');

    if (isDevToolsShortcut) {
      e.preventDefault?.();
      onEvent('DEVTOOLS_OPEN', {
        confidence: 0.96,
        detectionSource: 'keyboard-policy',
        metadata: { shortcut: e.key }
      });
    }
  };

  doc.addEventListener('visibilitychange', onVisChange);
  win.addEventListener('blur', onBlur);
  doc.addEventListener('fullscreenchange', onFullscreenChange);
  doc.addEventListener('copy', onCopy);
  doc.addEventListener('paste', onPaste);
  doc.addEventListener('cut', onCut);
  doc.addEventListener('contextmenu', onContextMenu);
  win.addEventListener('beforeprint', onBeforePrint);
  win.addEventListener('keydown', onKeyDown);

  return () => {
    doc.removeEventListener('visibilitychange', onVisChange);
    win.removeEventListener('blur', onBlur);
    doc.removeEventListener('fullscreenchange', onFullscreenChange);
    doc.removeEventListener('copy', onCopy);
    doc.removeEventListener('paste', onPaste);
    doc.removeEventListener('cut', onCut);
    doc.removeEventListener('contextmenu', onContextMenu);
    win.removeEventListener('beforeprint', onBeforePrint);
    win.removeEventListener('keydown', onKeyDown);
  };
}
