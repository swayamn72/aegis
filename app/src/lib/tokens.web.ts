// The browser build exists only for local tests. Nothing survives the tab.
export const tokenStore = {
  get: async (key: string) => sessionStorage.getItem(key),
  set: async (key: string, value: string) => sessionStorage.setItem(key, value),
  clear: async (key: string) => sessionStorage.removeItem(key),
};
