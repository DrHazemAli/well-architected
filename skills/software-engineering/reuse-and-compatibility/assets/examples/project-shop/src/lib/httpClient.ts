// The one HTTP client of this app: axios with a base URL and a timeout. Reuse it; do not add
// fetch wrappers or a second client library.
import axios, { type AxiosInstance } from "axios";

export function createHttpClient(baseURL: string, timeoutMs = 2000): AxiosInstance {
  return axios.create({ baseURL, timeout: timeoutMs });
}

export async function withRetry<T>(call: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await call();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}
