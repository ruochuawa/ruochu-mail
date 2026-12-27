import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker, { ensureSchema } from '../src/index.js';
import { parseRawEmail } from '../src/mime.js';
import { createSqliteD1Adapter, resolveStartupConfig } from '../local-server.mjs';

const addr = (user, domain = 'example.test') => [user, domain].join('@');

async function createHarness(extraEnv = {}) {
  const db = createSqliteD1Adapter(':memory:');
  await ensureSchema(db);
  const env = {
    DB: db,
    MAIL_DOMAIN: 'example.test',
    TOKEN_SECRET: 'unit-test-token-secret',
    ...extraEnv,
  };

  async function call(path, { method = 'GET', headers = {}, body, ip = '198.51.100.30' } = {}) {
    const h = new Headers(headers);
    if (!h.has('cf-connecting-ip')) h.set('cf-connecting-ip', ip);
    const req = new Request(`https://mail.example.test${path}`, { method, headers: h, body });
    return worker.fetch(req, env);
  }

  return { db, env, call };
}

test('收信：优先转发再入库、转发失败仍入库、双双失败则拒信退回', async () => {
  const inbox = addr('alice');
  const forwardTo = addr('backup', 'external.test');
  const sender = addr('sender', 'remote.test');
  const { db, env } = await createHarness({
    FORWARD_MAP: JSON.stringify({ [inbox]: forwardTo }),
  });

  // 1. 转发与入库都成功，且转发先于数据库写入
  const forwarded = [];
  const rejected = [];
  const bodyB64 = Buffer.from('你好，这是一封测试邮件正文。', 'utf-8').toString('base64');
  const rawMail = [
    `From: ${sender}`,
    `To: ${inbox}`,
    'Subject: =?UTF-8?B?5rWL6K+V5pS25L+h?=',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    bodyB64,
  ].join('\r\n');

  await worker.email(
    {
      from: sender,
      to: inbox,
      raw: new TextEncoder().encode(rawMail),
      async forward(target) {
        forwarded.push(target);
      },
      setReject(reason) {
        rejected.push(reason);
      },
    },
    env
  );
  assert.deepEqual(forwarded, [forwardTo]);
  assert.equal(rejected.length, 0);

  const saved = await db
    .prepare('SELECT subject, text_body FROM emails WHERE mailbox_address = ?')
    .bind(inbox)
    .first();
  assert.equal(saved.subject, '测试收信');
  assert.match(saved.text_body, /测试邮件正文/);

  // 2. 转发抛出异常但入库成功：不应拒信
  const rejected2 = [];
  await worker.email(
    {
      from: sender,
      to: inbox,
      raw: new TextEncoder().encode(rawMail),
      async forward() {
        throw new Error('forward failed');
      },
      setReject(reason) {
        rejected2.push(reason);
      },
    },
    env
  );
  assert.equal(rejected2.length, 0);

  // 3. 转发失败且数据库不可用：必须调用 setReject 退信
  const rejected3 = [];
  const brokenEnv = {
    ...env,
    DB: {
      prepare() {
        throw new Error('db offline');
      },
    },
  };
  await worker.email(
    {
      from: sender,
      to: inbox,
      raw: new TextEncoder().encode(rawMail),
      async forward() {
        throw new Error('forward failed');
      },
      setReject(reason) {
        rejected3.push(reason);
      },
    },
    brokenEnv
  );
  assert.equal(rejected3.length, 1);
});

test('注册：首位用户为 admin，邀请码错误按 IPv6 /64 限流', async () => {
  const { call } = await createHarness({ INVITE_CODE: 'letmein' });

  // 同一 IPv6 /64 网段换后缀连续输错 5 次邀请码，第 6 次返回 429
  for (let i = 1; i <= 5; i++) {
    const res = await call('/api/auth/register', {
      method: 'POST',
      ip: `2001:db8:abcd:0001::${i}`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: `guest${i}`,
        password: 'password123',
        prefix: `guest${i}`,
        inviteCode: 'wrong-code',
      }),
    });
    assert.equal(res.status, 403);
  }

  const locked = await call('/api/auth/register', {
    method: 'POST',
    ip: '2001:db8:abcd:0001::ffff',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'guest6',
      password: 'password123',
      prefix: 'guest6',
      inviteCode: 'letmein',
    }),
  });
  assert.equal(locked.status, 429);

  // 换新网段使用正确邀请码注册，首位用户自动成为 admin
  const reg1 = await call('/api/auth/register', {
    method: 'POST',
    ip: '2001:db8:abcd:0002::1',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'owner',
      password: 'password123',
      prefix: 'owner',
      inviteCode: 'letmein',
    }),
  });
  assert.equal(reg1.status, 200);
  const d1 = await reg1.json();
  assert.equal(d1.user.role, 'admin');

  // 第二位注册用户为普通 user
  const reg2 = await call('/api/auth/register', {
    method: 'POST',
    ip: '2001:db8:abcd:0002::2',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'member',
      password: 'password123',
      prefix: 'member',
      inviteCode: 'letmein',
    }),
  });
  assert.equal(reg2.status, 200);
  const d2 = await reg2.json();
  assert.equal(d2.user.role, 'user');
});

test('登录防爆破锁定与多前缀邮箱新建、列表与删除', async () => {
  const { call } = await createHarness();

  const reg = await call('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'alice', password: 'correct-password', prefix: 'alice' }),
  });
  assert.equal(reg.status, 200);
  const { token } = await reg.json();

  // 同一 IP 连续 5 次错误密码后触发 429 锁定
  for (let i = 0; i < 5; i++) {
    const res = await call('/api/auth/login', {
      method: 'POST',
      ip: '198.51.100.88',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: 'alice', password: 'bad-password' }),
    });
    assert.equal(res.status, 401);
  }
  const blocked = await call('/api/auth/login', {
    method: 'POST',
    ip: '198.51.100.88',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account: 'alice', password: 'correct-password' }),
  });
  assert.equal(blocked.status, 429);

  // 新建第二个邮箱前缀
  const authHeader = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const addMb = await call('/api/mailboxes', {
    method: 'POST',
    headers: authHeader,
    body: JSON.stringify({ prefix: 'dev', displayName: '开发专用' }),
  });
  assert.equal(addMb.status, 200);

  const list1 = await call('/api/mailboxes', { headers: { Authorization: `Bearer ${token}` } });
  const mbs1 = (await list1.json()).mailboxes;
  assert.equal(mbs1.length, 2);

  // 删除第二个邮箱前缀
  const delMb = await call(`/api/mailboxes/${encodeURIComponent(addr('dev'))}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(delMb.status, 200);

  const list2 = await call('/api/mailboxes', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await list2.json()).mailboxes.length, 1);
});

test('MIME 解析器支持 RFC 2047 Base64、Quoted-Printable 与 GBK 正文解码', () => {
  const sender = addr('bot', 'demo.test');
  // "中文测试" 的 GBK 字节为 D6 D0 CE C4 B2 E2 CA D4，QP 编码为 =D6=D0=CE=C4=B2=E2=CA=D4
  const raw = [
    `From: =?UTF-8?B?5rWL6K+V5Y+R5L+h5Lq6?= <${sender}>`,
    'Subject: =?UTF-8?Q?Hello_=E4=B8=96=E7=95=8C?=',
    'Content-Type: text/plain; charset=GBK',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    '=D6=D0=CE=C4=B2=E2=CA=D4',
  ].join('\r\n');

  const parsed = parseRawEmail(raw);
  assert.match(parsed.from, /测试发信人/);
  assert.equal(parsed.subject, 'Hello 世界');
  assert.equal(parsed.text.trim(), '中文测试');
});

test('非回环地址监听必须显式提供 TOKEN_SECRET', () => {
  assert.throws(() => resolveStartupConfig({ HOST: '0.0.0.0' }), /TOKEN_SECRET/);
  const ok = resolveStartupConfig({ HOST: '0.0.0.0', TOKEN_SECRET: 'strong-secret-value' });
  assert.equal(ok.tokenSecret, 'strong-secret-value');
});
