// Hotkey recorder logic (ROADMAP P1-14): turns a keydown into an Electron accelerator and checks it.
// Pure (no DOM beyond the event fields), so the self-test can drive it. Exposed as App.hotkeys.
(function () {
  const PUNCT = {
    Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
    Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
  };
  const NAMED = {
    Space: 'Space', Enter: 'Enter', Tab: 'Tab', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
    Insert: 'Insert', Delete: 'Delete', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    PrintScreen: 'PrintScreen', Pause: 'MediaPlayPause',
  };
  const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;
  // Shortcuts everyone expects to keep working in every app (or that Windows owns).
  const RESERVED = new Set([
    'CommandOrControl+C', 'CommandOrControl+V', 'CommandOrControl+X', 'CommandOrControl+Z', 'CommandOrControl+Y',
    'CommandOrControl+A', 'CommandOrControl+S', 'CommandOrControl+F', 'CommandOrControl+P', 'CommandOrControl+W',
    'CommandOrControl+T', 'CommandOrControl+N', 'CommandOrControl+O', 'Alt+F4', 'Alt+Tab', 'CommandOrControl+Alt+Delete',
    'CommandOrControl+Shift+Escape',
  ]);

  function keyName(code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^Numpad[0-9]$/.test(code)) return `num${code.slice(6)}`;
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
    return PUNCT[code] || NAMED[code] || null;
  }

  /**
   * @param {{code:string, ctrlKey:boolean, altKey:boolean, shiftKey:boolean, metaKey:boolean}} e
   * @returns {{ pending:true } | { accel:string } | { error:string }}  pending = only modifiers so far
   */
  function fromKeyEvent(e) {
    if (MODIFIER_CODES.test(e.code)) return { pending: true };
    const key = keyName(e.code);
    if (!key) return { error: 'That key can’t be used in a shortcut.' };
    const mods = [];
    if (e.ctrlKey) mods.push('CommandOrControl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Super');
    const isF = /^F\d+$/.test(key);
    if (!isF && !mods.some((m) => m !== 'Shift')) return { error: 'Add Ctrl or Alt, so the shortcut doesn’t fire while you type.' };
    const accel = [...mods, key].join('+');
    if (RESERVED.has(accel)) return { error: `${display(accel)} is used by Windows or most apps. Pick another one.` };
    return { accel };
  }

  /** Conflicts between our own shortcuts: returns an error message or null. */
  function conflict(hotkeys, action, accel) {
    if (!accel) return null;
    const other = Object.entries(hotkeys).find(([a, v]) => a !== action && v === accel);
    return other ? `${display(accel)} is already used for ${other[0] === 'togglePause' ? 'Pause / resume' : 'Start / stop'}.` : null;
  }

  /** "CommandOrControl+Shift+R" -> "Ctrl + Shift + R" */
  function display(accel) {
    if (!accel) return 'Not set';
    return accel.replace('CommandOrControl', 'Ctrl').replace('Super', 'Win').split('+').join(' + ');
  }

  window.App = window.App || {};
  App.hotkeys = { fromKeyEvent, conflict, display };
})();
