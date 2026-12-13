export function observable(state, changed) {
  const proxies = new WeakMap();
  function wrap(value, key) {
    if (!value || typeof value !== 'object') return value;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== Array.prototype) return value;
    if (proxies.has(value)) return proxies.get(value);
    const proxy = new Proxy(value, {
      get(target, property, receiver) {
        return wrap(Reflect.get(target, property, receiver), key ?? property);
      },
      set(target, property, value) {
        if (!Object.is(target[property], value)) {
          target[property] = value;
          changed(key ?? property);
        }
        return true;
      },
      deleteProperty(target, property) {
        const removed = Reflect.deleteProperty(target, property);
        if (removed) changed(key ?? property);
        return removed;
      },
    });
    proxies.set(value, proxy);
    proxies.set(proxy, proxy);
    return proxy;
  }
  return wrap(state);
}
