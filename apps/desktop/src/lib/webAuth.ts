const STORAGE_KEY = "nosql-studio.web-auth";

export const getWebAuthToken = (): string =>
  typeof window === "undefined" ? "" : window.sessionStorage.getItem(STORAGE_KEY)?.trim() ?? "";

export const setWebAuthToken = (token: string): void => {
  if (typeof window === "undefined") return;
  if (token.trim()) window.sessionStorage.setItem(STORAGE_KEY, token.trim());
  else window.sessionStorage.removeItem(STORAGE_KEY);
};

export const getWebAuthHeaders = (): Record<string, string> => {
  const token = getWebAuthToken();
  return token ? { "X-Studio-Auth": token } : {};
};
