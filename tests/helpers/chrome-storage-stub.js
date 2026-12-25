async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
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

  const local = {
    get(keys, callback) {
      calls.get.push(keys);
      if (typeof opts.onGet === "function") {
        return opts.onGet(keys, callback, store);
      }
      return resolveWithOptionalCallback(callback, pickStorageKeys(store, keys));
    },
    set(items, callback) {
      calls.set.push(Object.assign({}, items));
      Object.assign(store, items);
      return resolveWithOptionalCallback(callback, undefined);
    },
    remove(keys, callback) {
      calls.remove.push(keys);
      deleteKeys(store, keys);
      return resolveWithOptionalCallback(callback, undefined);
    }
  };

  return { local, store, calls };
}

module.exports = {
  flushMicrotasks,
  createStorageLocalStub
};
