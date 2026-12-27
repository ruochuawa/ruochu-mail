import { parseRawEmail } from './mime.js';
import { renderHtml } from './ui.js';
import { LIMITS, clientNetwork, countAttempt, clearAttempts, waitText } from './limit.js';

const enc = new TextEncoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function toHex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return arr;
}

function randomId(prefix = '') {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return prefix + toHex(bytes);
}

async function hashPassword(password, saltHex = null) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  return `${toHex(salt)}:${toHex(bits)}`;
}

async function verifyPassword(password, stored) {
  const [saltHex, hashHex] = (stored || '').split(':');
  if (!saltHex || !hashHex) return false;
  const computed = await hashPassword(password, saltHex);
  return computed === stored;
}

function b64urlEncode(str) {
  return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return decodeURIComponent(escape(atob(padded)));
}

async function signToken(payload, secret) {
  const data = b64urlEncode(JSON.stringify({ ...payload, exp: Date.now() + 14 * 24 * 3600 * 1000 }));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return `${data}.${toHex(sig)}`;
}

async function verifyToken(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = toHex(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
  if (sig !== expected) return null;
  try {
    const payload = JSON.parse(b64urlDecode(data));
    if (payload.exp && payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function normalizePrefix(raw) {
  return String(raw || '').trim().toLowerCase().replace(/@.*$/, '');
}

function isValidPrefix(prefix) {
  return /^[a-z0-9][a-z0-9._-]{0,38}[a-z0-9]?$/.test(prefix) && !prefix.includes('..');
}

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function isValidEmail(s) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || '').trim());
}

function maskEmail(email) {
  const [name, dom] = String(email || '').split('@');
  if (!name || !dom) return '***';
  const visible = name.length <= 2 ? name[0] : name.slice(0, 2);
  return `${visible}***@${dom}`;
}

function generate6DigitCode() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1000000).padStart(6, '0');
}

async function sendResetCodeEmail(resendKey, domain, toEmail, code, username) {
  if (!resendKey) throw new Error('服务器未配置 RESEND_API_KEY，无法发送验证码');
  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#0f172a;color:#e2e8f0;border-radius:14px;">
      <h2 style="margin:0 0 12px;color:#38bdf8;font-size:18px;">Ruochu Mail · 重置密码验证</h2>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">你好 <strong>${escapeHtml(username)}</strong>，你正在通过辅助验证邮箱重置 <strong>mail.${escapeHtml(domain)}</strong> 的账号密码，本次验证码为：</p>
      <div style="font-size:30px;font-weight:700;letter-spacing:8px;text-align:center;padding:16px;background:#1e293b;border:1px solid #334155;border-radius:10px;color:#34d399;margin:16px 0;">${code}</div>
      <p style="margin:0;font-size:12px;color:#94a3b8;">验证码 5 分钟内有效，请勿泄露给他人。如果不是本人操作，请忽略此邮件。</p>
    </div>`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: `Ruochu Mail <noreply@${domain}>`,
      to: [toEmail],
      subject: `[Ruochu Mail] 密码重置验证码：${code}`,
      text: `你好 ${username}，你的 Ruochu Mail 密码重置验证码为：${code}，5 分钟内有效。如非本人操作请忽略。`,
      html,
    }),
  });
  const resData = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(resData.message || resData.error || `Resend 发信失败 (HTTP ${res.status})`);
  }
}

async function findUserByAccount(env, account) {
  const acc = String(account || '').trim();
  if (!acc) return null;
  let row = await env.DB.prepare(
    'SELECT id, username, role, password_hash, recovery_email FROM users WHERE lower(username) = lower(?) OR (recovery_email != \'\' AND lower(recovery_email) = lower(?)) LIMIT 1'
  )
    .bind(acc, acc)
    .first();
  if (!row && acc.includes('@')) {
    row = await env.DB.prepare(
      `SELECT u.id, u.username, u.role, u.password_hash, u.recovery_email
       FROM users u
       INNER JOIN mailboxes m ON m.user_id = u.id
       WHERE lower(m.address) = lower(?)
       LIMIT 1`
    )
      .bind(acc)
      .first();
  }
  return row;
}

async function getAuthUser(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return null;
  return verifyToken(token, (env.TOKEN_SECRET || 'ruochu-mail-default-secret').trim());
}

// 转发名单：保密设置 FORWARD_MAP，写成 {"本站邮箱":"转到哪个邮箱"}。
// 只转名单里的地址，别人注册的邮箱不受影响；没设置就不转发。收件邮箱要先在 Cloudflare 里确认过。
function forwardTarget(env, toAddress) {
  try {
    const target = JSON.parse(env.FORWARD_MAP || '{}')[toAddress];
    return typeof target === 'string' ? target.trim() : '';
  } catch {
    console.error('FORWARD_MAP is not valid JSON');
    return '';
  }
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'user',
    password_hash TEXT NOT NULL,
    recovery_email TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS reset_codes (
    user_id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    email TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    last_sent_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS mailboxes (
    address TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  'CREATE INDEX IF NOT EXISTS idx_mailboxes_user ON mailboxes(user_id)',
  `CREATE TABLE IF NOT EXISTS emails (
    id TEXT PRIMARY KEY,
    mailbox_address TEXT NOT NULL,
    folder TEXT NOT NULL DEFAULT 'inbox',
    from_addr TEXT NOT NULL,
    to_addr TEXT NOT NULL,
    subject TEXT NOT NULL DEFAULT '(无主题)',
    text_body TEXT NOT NULL DEFAULT '',
    html_body TEXT NOT NULL DEFAULT '',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_emails_mailbox_folder ON emails(mailbox_address, folder, created_at DESC)',
  `CREATE TABLE IF NOT EXISTS login_attempts (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
];

export async function ensureSchema(db) {
  for (const sql of SCHEMA_STATEMENTS) {
    await db.prepare(sql).run();
  }
}

export default {
  // 1) Cloudflare Email Routing Catch-All Receiver
  async email(message, env) {
    const toAddress = String(message.to || '').trim().toLowerCase();
    const fromAddress = String(message.from || '').trim();
    let delivered = false; // 存下来或转出去，成了一样就算送到

    let rawBuf = null;
    try {
      rawBuf = await new Response(message.raw).arrayBuffer();
    } catch (err) {
      console.error('Email read error:', err);
    }

    // 先转发再解析：信再怪、解析再慢，也不耽误原信（连同附件）送到常用邮箱
    const target = forwardTarget(env, toAddress);
    if (target) {
      try {
        await message.forward(target);
        delivered = true;
      } catch (err) {
        console.error('Email forward error:', err);
      }
    }

    try {
      if (!rawBuf) throw new Error('no raw message');
      const rawText = new TextDecoder('latin1').decode(rawBuf);
      const parsed = parseRawEmail(rawText);

      const id = randomId('m_');
      await env.DB.prepare(
        `INSERT INTO emails (id, mailbox_address, folder, from_addr, to_addr, subject, text_body, html_body, is_read, created_at)
         VALUES (?, ?, 'inbox', ?, ?, ?, ?, ?, 0, ?)`
      )
        .bind(
          id,
          toAddress,
          parsed.from || fromAddress,
          toAddress,
          (parsed.subject || '(无主题)').slice(0, 300),
          (parsed.text || '').slice(0, 200000),
          (parsed.html || '').slice(0, 500000),
          Date.now()
        )
        .run();
      delivered = true;
    } catch (err) {
      console.error('Email ingest error:', err);
    }

    // 两边都没成就退信，让对方知道没送到，而不是悄悄丢掉
    if (!delivered) message.setReject('Mailbox temporarily unavailable, please try again later');
  },

  // 2) Webmail UI & REST API
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const domain = (env.MAIL_DOMAIN || 'example.test').trim().toLowerCase();
    const secret = (env.TOKEN_SECRET || 'ruochu-mail-default-secret').trim();
    const expectedInvite = (env.INVITE_CODE || '').trim();
    const resendKey = (env.RESEND_API_KEY || '').trim();

    try {
      if (pathname === '/' && request.method === 'GET') {
        return new Response(renderHtml(domain), {
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
        });
      }

      // Auth: Register
      if (pathname === '/api/auth/register' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const username = String(body.username || '').trim();
        const password = String(body.password || '');
        const prefix = normalizePrefix(body.prefix);
        const inviteCode = String(body.inviteCode || '').trim();
        const recoveryEmail = String(body.recoveryEmail || '').trim().toLowerCase();

        if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]{2,20}$/.test(username)) {
          return json({ error: '用户名需为 2~20 位中英文、数字或下划线' }, 400);
        }
        if (password.length < 6) return json({ error: '密码至少需要 6 位' }, 400);
        if (!isValidPrefix(prefix)) return json({ error: '邮箱前缀仅支持小写字母、数字、点、短横线或下划线' }, 400);
        if (recoveryEmail && !isValidEmail(recoveryEmail)) {
          return json({ error: '辅助验证邮箱格式不正确' }, 400);
        }
        if (expectedInvite) {
          const inviteKey = `invite:${clientNetwork(request)}`;
          const wait = await countAttempt(env, inviteKey, LIMITS.inviteIp);
          if (wait) return json({ error: waitText(wait) }, 429);
          if (inviteCode !== expectedInvite) return json({ error: '注册邀请码不正确' }, 403);
          await clearAttempts(env, inviteKey);
        }

        const existingUser = await env.DB.prepare('SELECT id FROM users WHERE lower(username) = lower(?)').bind(username).first();
        if (existingUser) return json({ error: '该用户名已被注册' }, 409);

        const address = `${prefix}@${domain}`;
        const existingMb = await env.DB.prepare('SELECT address FROM mailboxes WHERE address = ?').bind(address).first();
        if (existingMb) return json({ error: `邮箱 ${address} 已被占用，请换一个前缀` }, 409);

        const countRow = await env.DB.prepare('SELECT COUNT(*) as cnt FROM users').first();
        const role = (countRow?.cnt || 0) === 0 ? 'admin' : 'user';
        const userId = randomId('u_');
        const pwHash = await hashPassword(password);
        const now = Date.now();

        await env.DB.batch([
          env.DB.prepare('INSERT INTO users (id, username, role, password_hash, recovery_email, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(
            userId, username, role, pwHash, recoveryEmail, now
          ),
          env.DB.prepare('INSERT INTO mailboxes (address, user_id, display_name, created_at) VALUES (?, ?, ?, ?)').bind(
            address, userId, username, now
          ),
        ]);

        const tokenUser = { id: userId, username, role };
        const token = await signToken(tokenUser, secret);
        return json({ token, user: { ...tokenUser, recoveryEmail } });
      }

      // Auth: Login (supports username, owned @domain mailbox, or recovery email)
      if (pathname === '/api/auth/login' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const account = String(body.account || body.username || '').trim();
        const password = String(body.password || '');

        const ipKey = `login-ip:${clientNetwork(request)}`;
        const ipWait = await countAttempt(env, ipKey, LIMITS.loginIp);
        if (ipWait) return json({ error: waitText(ipWait) }, 429);

        const row = await findUserByAccount(env, account);
        if (!row) return json({ error: '账号或密码错误' }, 401);

        const accountKey = `login-user:${row.id}`;
        const accountWait = await countAttempt(env, accountKey, LIMITS.loginAccount);
        if (accountWait) return json({ error: waitText(accountWait) }, 429);
        if (!(await verifyPassword(password, row.password_hash))) {
          return json({ error: '账号或密码错误' }, 401);
        }
        await clearAttempts(env, ipKey, accountKey);

        const tokenUser = { id: row.id, username: row.username, role: row.role };
        const token = await signToken(tokenUser, secret);
        return json({ token, user: { ...tokenUser, recoveryEmail: row.recovery_email || '' } });
      }

      // Auth: Forgot Password - Send Verification Code to Recovery Email
      if (pathname === '/api/auth/forgot/send-code' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const account = String(body.account || '').trim();
        if (!account) return json({ error: '请输入用户名、域名邮箱或辅助邮箱' }, 400);

        const row = await findUserByAccount(env, account);
        if (!row) return json({ error: '未找到对应的邮局账号' }, 404);
        if (!row.recovery_email || !isValidEmail(row.recovery_email)) {
          return json({ error: '该账号尚未绑定辅助验证邮箱，无法自助找回' }, 400);
        }

        const now = Date.now();
        const existingCode = await env.DB.prepare('SELECT last_sent_at FROM reset_codes WHERE user_id = ?').bind(row.id).first();
        if (existingCode && now - existingCode.last_sent_at < 60 * 1000) {
          const wait = Math.ceil((60 * 1000 - (now - existingCode.last_sent_at)) / 1000);
          return json({ error: `发送太频繁，请 ${wait} 秒后再试` }, 429);
        }

        const code = generate6DigitCode();
        await sendResetCodeEmail(resendKey, domain, row.recovery_email, code, row.username);

        await env.DB.prepare(
          `INSERT INTO reset_codes (user_id, code, email, expires_at, last_sent_at, attempts)
           VALUES (?, ?, ?, ?, ?, 0)
           ON CONFLICT(user_id) DO UPDATE SET
             code = excluded.code,
             email = excluded.email,
             expires_at = excluded.expires_at,
             last_sent_at = excluded.last_sent_at,
             attempts = 0`
        )
          .bind(row.id, code, row.recovery_email, now + 5 * 60 * 1000, now)
          .run();

        return json({ ok: true, maskedEmail: maskEmail(row.recovery_email), expireMinutes: 5 });
      }

      // Auth: Forgot Password - Verify Code & Reset Password
      if (pathname === '/api/auth/forgot/reset' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const account = String(body.account || '').trim();
        const code = String(body.code || '').trim();
        const newPassword = String(body.newPassword || '');

        if (!account || !code || !newPassword) return json({ error: '请填写账号、验证码和新密码' }, 400);
        if (!/^\d{6}$/.test(code)) return json({ error: '请输入 6 位数字验证码' }, 400);
        if (newPassword.length < 6) return json({ error: '新密码至少需要 6 位' }, 400);

        const row = await findUserByAccount(env, account);
        if (!row) return json({ error: '未找到对应的邮局账号' }, 404);

        const rec = await env.DB.prepare('SELECT * FROM reset_codes WHERE user_id = ?').bind(row.id).first();
        if (!rec) return json({ error: '请先获取邮箱验证码' }, 400);
        if (Date.now() > rec.expires_at) {
          await env.DB.prepare('DELETE FROM reset_codes WHERE user_id = ?').bind(row.id).run();
          return json({ error: '验证码已过期，请重新发送' }, 400);
        }
        if (rec.attempts >= 5) {
          await env.DB.prepare('DELETE FROM reset_codes WHERE user_id = ?').bind(row.id).run();
          return json({ error: '验证码错误次数过多，请重新发送' }, 429);
        }
        if (rec.code !== code) {
          await env.DB.prepare('UPDATE reset_codes SET attempts = attempts + 1 WHERE user_id = ?').bind(row.id).run();
          return json({ error: '验证码不正确' }, 400);
        }

        const newHash = await hashPassword(newPassword);
        await env.DB.batch([
          env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(newHash, row.id),
          env.DB.prepare('DELETE FROM reset_codes WHERE user_id = ?').bind(row.id),
        ]);
        // 能收到验证码说明是本人，之前输错的次数清掉，马上能登录
        await clearAttempts(env, `login-ip:${clientNetwork(request)}`, `login-user:${row.id}`);

        return json({ ok: true, message: '密码已重置，请使用新密码登录' });
      }

      // Protected routes
      if (pathname.startsWith('/api/')) {
        const user = await getAuthUser(request, env);
        if (!user) return json({ error: '请先登录' }, 401);

        if (pathname === '/api/auth/me' && request.method === 'GET') {
          const row = await env.DB.prepare('SELECT id, username, role, recovery_email FROM users WHERE id = ?').bind(user.id).first();
          if (!row) return json({ error: '账号不存在' }, 401);
          return json({ user: { id: row.id, username: row.username, role: row.role, recoveryEmail: row.recovery_email || '' } });
        }

        // Bind or update recovery email (requires current password)
        if (pathname === '/api/auth/recovery-email' && request.method === 'POST') {
          const body = await request.json().catch(() => ({}));
          const password = String(body.password || '');
          const recoveryEmail = String(body.recoveryEmail || '').trim().toLowerCase();
          if (!isValidEmail(recoveryEmail)) return json({ error: '请输入正确的外部辅助邮箱地址' }, 400);

          const row = await env.DB.prepare('SELECT id, password_hash FROM users WHERE id = ?').bind(user.id).first();
          if (!row) return json({ error: '账号不存在' }, 404);
          if (!(await verifyPassword(password, row.password_hash))) {
            return json({ error: '当前密码不正确，无法修改辅助验证邮箱' }, 401);
          }

          await env.DB.prepare('UPDATE users SET recovery_email = ? WHERE id = ?').bind(recoveryEmail, user.id).run();
          return json({ ok: true, recoveryEmail, message: '辅助验证邮箱已保存' });
        }

        // Change password
        if (pathname === '/api/auth/change-password' && request.method === 'POST') {
          const body = await request.json().catch(() => ({}));
          const oldPassword = String(body.oldPassword || '');
          const newPassword = String(body.newPassword || '');
          if (newPassword.length < 6) return json({ error: '新密码至少需要 6 位' }, 400);

          const row = await env.DB.prepare('SELECT id, password_hash FROM users WHERE id = ?').bind(user.id).first();
          if (!row) return json({ error: '账号不存在' }, 404);
          if (!(await verifyPassword(oldPassword, row.password_hash))) {
            return json({ error: '当前密码不正确' }, 401);
          }

          const newHash = await hashPassword(newPassword);
          await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(newHash, user.id).run();
          return json({ ok: true, message: '密码修改成功' });
        }

        // List user's mailboxes with unread counts
        if (pathname === '/api/mailboxes' && request.method === 'GET') {
          const rows = await env.DB.prepare(
            `SELECT m.address, m.display_name, m.created_at,
                    (SELECT COUNT(*) FROM emails e WHERE e.mailbox_address = m.address AND e.folder = 'inbox' AND e.is_read = 0) AS unreadCount
             FROM mailboxes m
             WHERE m.user_id = ?
             ORDER BY m.created_at ASC`
          )
            .bind(user.id)
            .all();
          return json({ mailboxes: rows.results || [] });
        }

        // Create a new independent mailbox address
        if (pathname === '/api/mailboxes' && request.method === 'POST') {
          const body = await request.json().catch(() => ({}));
          const prefix = normalizePrefix(body.prefix);
          const displayName = String(body.displayName || '').trim().slice(0, 40);
          if (!isValidPrefix(prefix)) return json({ error: '邮箱前缀格式不正确（仅支持小写字母、数字、. - _）' }, 400);

          const address = `${prefix}@${domain}`;
          const exists = await env.DB.prepare('SELECT address FROM mailboxes WHERE address = ?').bind(address).first();
          if (exists) return json({ error: `邮箱 ${address} 已被占用` }, 409);

          await env.DB.prepare('INSERT INTO mailboxes (address, user_id, display_name, created_at) VALUES (?, ?, ?, ?)')
            .bind(address, user.id, displayName || prefix, Date.now())
            .run();

          return json({ mailbox: { address, display_name: displayName || prefix, unreadCount: 0 } });
        }

        // Delete a mailbox and its emails
        const mbDelMatch = pathname.match(/^\/api\/mailboxes\/(.+)$/);
        if (mbDelMatch && request.method === 'DELETE') {
          const addr = decodeURIComponent(mbDelMatch[1]).toLowerCase();
          const owned = await env.DB.prepare('SELECT address FROM mailboxes WHERE address = ? AND user_id = ?').bind(addr, user.id).first();
          if (!owned) return json({ error: '无权操作该邮箱' }, 403);

          await env.DB.batch([
            env.DB.prepare('DELETE FROM emails WHERE mailbox_address = ?').bind(addr),
            env.DB.prepare('DELETE FROM mailboxes WHERE address = ? AND user_id = ?').bind(addr, user.id),
          ]);
          return json({ deleted: addr });
        }

        // List emails for a specific mailbox + folder
        if (pathname === '/api/emails' && request.method === 'GET') {
          const mailbox = (url.searchParams.get('mailbox') || '').toLowerCase();
          const folder = url.searchParams.get('folder') === 'sent' ? 'sent' : 'inbox';
          const owned = await env.DB.prepare('SELECT address FROM mailboxes WHERE address = ? AND user_id = ?').bind(mailbox, user.id).first();
          if (!owned) return json({ error: '无权查看该邮箱' }, 403);

          const rows = await env.DB.prepare(
            `SELECT id, mailbox_address, folder, from_addr, to_addr, subject, is_read, created_at
             FROM emails
             WHERE mailbox_address = ? AND folder = ?
             ORDER BY created_at DESC
             LIMIT 100`
          )
            .bind(mailbox, folder)
            .all();
          return json({ emails: rows.results || [] });
        }

        // Read or delete a single email
        const emailMatch = pathname.match(/^\/api\/emails\/([a-zA-Z0-9_-]+)$/);
        if (emailMatch) {
          const emailId = emailMatch[1];
          const row = await env.DB.prepare(
            `SELECT e.* FROM emails e
             INNER JOIN mailboxes m ON m.address = e.mailbox_address
             WHERE e.id = ? AND m.user_id = ?`
          )
            .bind(emailId, user.id)
            .first();
          if (!row) return json({ error: '邮件不存在或无权访问' }, 404);

          if (request.method === 'GET') {
            if (!row.is_read) {
              await env.DB.prepare('UPDATE emails SET is_read = 1 WHERE id = ?').bind(emailId).run();
              row.is_read = 1;
            }
            return json({ email: row });
          }
          if (request.method === 'DELETE') {
            await env.DB.prepare('DELETE FROM emails WHERE id = ?').bind(emailId).run();
            return json({ deleted: emailId });
          }
        }

        // Send email from one of user's owned mailboxes via Resend API
        if (pathname === '/api/send' && request.method === 'POST') {
          if (!resendKey) return json({ error: '服务器未配置 RESEND_API_KEY' }, 500);
          const body = await request.json().catch(() => ({}));
          const fromAddr = String(body.from || '').trim().toLowerCase();
          const toAddr = String(body.to || '').trim();
          const subject = String(body.subject || '').trim() || '(无主题)';
          const text = String(body.text || '');

          if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(toAddr)) return json({ error: '收件人邮箱格式不正确' }, 400);
          const owned = await env.DB.prepare('SELECT address, display_name FROM mailboxes WHERE address = ? AND user_id = ?')
            .bind(fromAddr, user.id)
            .first();
          if (!owned) return json({ error: '你没有权限使用该发件邮箱' }, 403);

          const fromHeader = owned.display_name ? `${owned.display_name} <${owned.address}>` : owned.address;
          const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif;font-size:14px;line-height:1.7;color:#111827;white-space:pre-wrap;">${escapeHtml(text)}</div>`;

          const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resendKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: fromHeader,
              to: [toAddr],
              subject,
              text,
              html,
            }),
          });
          const resData = await res.json().catch(() => ({}));
          if (!res.ok) {
            return json({ error: resData.message || resData.error || `Resend 发信失败 (HTTP ${res.status})` }, 502);
          }

          const id = randomId('s_');
          await env.DB.prepare(
            `INSERT INTO emails (id, mailbox_address, folder, from_addr, to_addr, subject, text_body, html_body, is_read, created_at)
             VALUES (?, ?, 'sent', ?, ?, ?, ?, ?, 1, ?)`
          )
            .bind(id, owned.address, fromHeader, toAddr, subject, text, html, Date.now())
            .run();

          return json({ ok: true, id, resendId: resData.id });
        }
      }

      return new Response('Not Found', { status: 404 });
    } catch (err) {
      console.error('Worker error:', err);
      return json({ error: err.message || 'Internal Error' }, 500);
    }
  },
};
