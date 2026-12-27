// 试错限次：登录密码和注册邀请码共用。
// 先记一次再验证，验证通过就清掉。这样同时发来一大批请求也绕不过去。

const LOCK_MS = 15 * 60 * 1000;

export const LIMITS = {
  loginIp: 5, // 同一个网络连错 5 次
  loginAccount: 20, // 同一个账号，所有网络加起来连错 20 次
  inviteIp: 5,
};

let tableReady = false;

async function ensureTable(env) {
  if (tableReady) return;
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL)'
  ).run();
  tableReady = true;
}

// 家用宽带的 IPv6（新一代网络地址）后半段可以随意换，只看前半段
export function clientNetwork(request) {
  const ip = (request.headers.get('CF-Connecting-IP') || 'unknown').trim().toLowerCase();
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':');
}

// 记一次尝试。没超过次数返回 0，超过了返回还要等多少毫秒。
// 锁住以后再来试，不会把等待时间往后推。
export async function countAttempt(env, key, max) {
  await ensureTable(env);
  const now = Date.now();
  const [, hit] = await env.DB.batch([
    env.DB.prepare('DELETE FROM login_attempts WHERE expires_at <= ?').bind(now),
    env.DB.prepare(
      `INSERT INTO login_attempts (key, count, expires_at) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         expires_at = CASE WHEN count < ?3 THEN excluded.expires_at ELSE expires_at END,
         count = count + 1
       RETURNING count, expires_at`
    ).bind(key, now + LOCK_MS, max),
  ]);
  const row = hit.results[0];
  return row.count > max ? row.expires_at - now : 0;
}

export async function clearAttempts(env, ...keys) {
  await ensureTable(env);
  await env.DB.batch(keys.map((key) => env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(key)));
}

export function waitText(ms) {
  return `试错次数太多，请 ${Math.ceil(ms / 60000)} 分钟后再试`;
}
