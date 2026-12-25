async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

function cloneKeys(keys) {
  return Array.isArray(keys) ? Array.from(keys) : keys;
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function pickSingleKey(store, key) {
  return hasOwn(store, key) ? { [key]: store[key] } : {};
}

function pickArrayKeys(store, keys) {
  const result = {};
  for (const key of keys) {
    if (hasOwn(store, key)) result[key] = store[key];
  }
  return result;
}

function pickStorageKeys(store, keys) {
  if (typeof keys === "string") return pickSingleKey(store, keys);
  if (Array.isArray(keys)) return pickArrayKeys(store, keys);
  return Object.assign({}, store);
}

function deleteKeys(store, keys) {
  const list = Array.isArray(keys) ? keys : [keys];
  for (const key of list) {
    delete store[key];
  }
}

function resolveWithOptionalCallback(callback, value) {
  if (typeof callback === "function") {
    callback(value);
    return undefined;
  }
  return Promise.resolve(value);
}

function createStorageLocalStub(options) {
  const opts = options || {};
  const store = Object.assign({}, opts.initialStorage || {});
  const calls = { get: [], set: [], remove: [] };
  const changeListeners = [];

  const onChanged = {
    addListener(fn) {
      changeListeners.push(fn);
    }
  };

  function emitChange(changes, areaName) {
    const area = areaName || "local";
    for (const listener of changeListeners) listener(changes, area);
  }

  const local = {
    get(keys, callback) {
      calls.get.push(cloneKeys(keys));
      if (typeof opts.onGet === "function") {
        return opts.onGet(keys, callback, store);
      }
      return resolveWithOptionalCallback(callback, pickStorageKeys(store, keys));
    },
    set(items, callback) {
      calls.set.push(Object.assign({}, items));
      if (typeof opts.onSet === "function") {
        return opts.onSet(items, callback, store);
      }
      Object.assign(store, items);
      return resolveWithOptionalCallback(callback, undefined);
    },
    remove(keys, callback) {
      calls.remove.push(cloneKeys(keys));
      if (typeof opts.onRemove === "function") {
        return opts.onRemove(keys, callback, store);
      }
      deleteKeys(store, keys);
      return resolveWithOptionalCallback(callback, undefined);
    }
  };

  return { local, onChanged, emitChange, store, calls };
}

module.exports = {
  flushMicrotasks,
  createStorageLocalStub
};
