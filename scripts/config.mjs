import { fileURLToPath } from 'node:url';
export const root = process.env.AUTODEV_WORKSPACE || fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
export function required(key) {
  const value = process.env[key]?.trim();
  if (!value) throw new Error('Missing ' + key);
  return value;
}
export function local(url) {
  const endpoint = new URL(url);
  if (!['127.0.0.1','[::1]'].includes(endpoint.hostname) || endpoint.protocol !== 'http:') throw new Error('Local HTTP loopback required');
  return url;
}
