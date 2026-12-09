// Tiny state store for the editor's `edits` object: immutable updates, undo/redo, debounced autosave.
export function createStore(initial, { save, saveDelay = 700 } = {}) {
  let state = initial;
  const listeners = new Set();
  const undoStack = [];
  const redoStack = [];
  let lastKey = null;
  let lastAt = 0;
  let saveTimer = null;
  let saveStatus = 'saved';
  const statusListeners = new Set();

  const setStatus = (s) => {
    saveStatus = s;
    statusListeners.forEach((l) => l(s));
  };

  function scheduleSave() {
    if (!save) return;
    setStatus('unsaved');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, saveDelay);
  }

  async function flush() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!save || saveStatus === 'saved') return;
    setStatus('saving');
    try {
      await save(state);
      setStatus('saved');
    } catch (err) {
      console.error('[store] save failed', err);
      setStatus('error');
    }
  }

  function emit(meta) {
    listeners.forEach((l) => l(state, meta));
  }

  return {
    get: () => state,

    /**
     * @param {(draft:object)=>void} mutator mutates a deep copy
     * @param {{history?:boolean, key?:string}} opts `key` coalesces rapid updates (slider drags) into one undo step
     */
    update(mutator, { history = true, key = null } = {}) {
      const prev = state;
      const next = structuredClone(state);
      mutator(next);
      if (history) {
        const now = performance.now();
        if (!(key && key === lastKey && now - lastAt < 1500)) {
          undoStack.push(prev);
          if (undoStack.length > 200) undoStack.shift();
          redoStack.length = 0;
        }
        lastKey = key;
        lastAt = now;
      }
      state = next;
      emit({ type: 'update' });
      scheduleSave();
    },

    undo() {
      if (!undoStack.length) return;
      redoStack.push(state);
      state = undoStack.pop();
      lastKey = null;
      emit({ type: 'undo' });
      scheduleSave();
    },

    redo() {
      if (!redoStack.length) return;
      undoStack.push(state);
      state = redoStack.pop();
      lastKey = null;
      emit({ type: 'redo' });
      scheduleSave();
    },

    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    onSaveStatus(l) {
      statusListeners.add(l);
      l(saveStatus);
    },
    flush,
  };
}
