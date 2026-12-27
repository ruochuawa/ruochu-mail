// 轻量域名邮箱测试：收信转发容错策略、首用户管理员与邀请码/登录 IPv6 归并限流、多前缀子邮箱增删、多编码 MIME 解析。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import worker, { ensureSchema } from '../src/index.js';
import { LIMITS } from '../src/limit.js';
import { decodeMimeWord, parseRawEmail } from '../src/mime.js';
import { createSqliteD1Adapter, seedDemoPreviewData } from '../local-server.mjs';

const addr = (user, domain = 'example.test') => [user, domain].join('@');

async function setupEnv(overrides = {}) {
  const db = createSqliteD1Adapter(':memory:');
  await ensureSchema(db);
  return {
    DB: db,
    MAIL_DOMAIN: 'example.test',
    TOKEN_SECRET: 'mail-unit-test-secret',
    INVITE_CODE: '',
    FORWARD_MAP: '{}',
    ...overrides,
  };
}

async function apiCall(env, path, { method = 'GET', token = '', ip = '198.51.100.10', body } = {}) {
  const headers = new Headers({ 'CF-Connecting-IP': ip });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let payload;
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
    payload = JSON.stringify(body);
  }
  const req = new Request(`https://example.test${path}`, {
    method,
    headers,
    body: payload,
  });
  return worker.fetch(req, env);
}

function buildRawStream(rawString) {
  const bytes = Buffer.from(rawString, 'utf8');
  return new ReadableStream({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

test('worker.email 收信入库、命中 FORWARD_MAP 先转发再入库、单边故障不退信与双边失败退信', async () => {
  const targetExternal = addr('backup', 'mailhost.test');
  const inboxAddr = addr('hello');
  const senderAddr = addr('alice', 'sender.test');

  const env = await setupEnv({
    FORWARD_MAP: JSON.stringify({ [inboxAddr]: targetExternal }),
  });

  // 1. 命中转发映射：先原样转发，再解析入库，不退信
  const callOrder = [];
  let rejectedReason = null;
  const rawMime = [
    `From: Alice <${senderAddr}>`,
    `To: ${inboxAddr}`,
    'Subject: =?UTF-8?B?5rWL6K+V5p2l5L+h?=',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from('这是一封自动转发并入库的测试来信。', 'utf8').toString('base64'),
  ].join('\r\n');

  await worker.email(
    {
      from: senderAddr,
      to: inboxAddr,
      raw: buildRawStream(rawMime),
      async forward(dest) {
        callOrder.push(`forward:${dest}`);
      },
      setReject(reason) {
        rejectedReason = reason;
      },
    },
    env
  );

  assert.equal(rejectedReason, null);
  assert.deepEqual(callOrder, [`forward:${targetExternal}`]);

  const saved = await env.DB.prepare('SELECT subject, text_body, mailbox_address FROM emails WHERE mailbox_address = ?')
    .bind(inboxAddr)
    .first();
  assert.ok(saved);
  assert.equal(saved.subject, '测试来信');
  assert.ok(saved.text_body.includes('自动转发并入库'));

  // 2. 数据库写入异常，但转发成功 -> 不应调用 setReject 退信
  const brokenDbEnv = {
    ...env,
    DB: {
      prepare() {
        throw new Error('simulated d1 outage');
      },
    },
  };
  let brokenRejected = null;
  let forwardedOk = false;
  await worker.email(
    {
      from: senderAddr,
      to: inboxAddr,
      raw: buildRawStream(rawMime),
      async forward() {
        forwardedOk = true;
      },
      setReject(reason) {
        brokenRejected = reason;
      },
    },
    brokenDbEnv
  );
  assert.equal(forwardedOk, true);
  assert.equal(brokenRejected, null);

  // 3. 既无可用存储、转发也失败 -> 必须调用 setReject 告知发送方
  let bothFailedReject = null;
  await worker.email(
    {
      from: senderAddr,
      to: inboxAddr,
      raw: buildRawStream(rawMime),
      async forward() {
        throw new Error('upstream forward failed');
      },
      setReject(reason) {
        bothFailedReject = reason;
      },
    },
    brokenDbEnv
  );
  assert.ok(bothFailedReject && bothFailedReject.length > 0);
});

test('首个注册用户自动成为 admin、多前缀子邮箱新建与删除、本机演示预置数据', async () => {
  const env = await setupEnv({ INVITE_CODE: 'open-sesame' });

  const reg1 = await apiCall(env, '/api/auth/register', {
    method: 'POST',
    ip: '198.51.100.31',
    body: {
      username: 'first_owner',
      password: 'strong-password-1',
      prefix: 'owner',
      inviteCode: 'open-sesame',
    },
  });
  assert.equal(reg1.status, 200);
  const data1 = await reg1.json();
  assert.equal(data1.user.role, 'admin');

  const reg2 = await apiCall(env, '/api/auth/register', {
    method: 'POST',
    ip: '198.51.100.32',
    body: {
      username: 'second_member',
      password: 'strong-password-2',
      prefix: 'member',
      inviteCode: 'open-sesame',
    },
  });
  assert.equal(reg2.status, 200);
  const data2 = await reg2.json();
  assert.equal(data2.user.role, 'user');

  // 新建子邮箱前缀
  const addMb = await apiCall(env, '/api/mailboxes', {
    method: 'POST',
    token: data1.token,
    body: { prefix: 'alerts', displayName: '告警收件箱' },
  });
  assert.equal(addMb.status, 200);
  const addMbJson = await addMb.json();
  assert.equal(addMbJson.mailbox.address, addr('alerts'));

  const listMb = await apiCall(env, '/api/mailboxes', { token: data1.token });
  const listMbJson = await listMb.json();
  assert.equal(listMbJson.mailboxes.length, 2);

  // 删除新建的子邮箱前缀
  const delMb = await apiCall(env, `/api/mailboxes/${encodeURIComponent(addr('alerts'))}`, {
    method: 'DELETE',
    token: data1.token,
  });
  assert.equal(delMb.status, 200);

  const listAfter = await apiCall(env, '/api/mailboxes', { token: data1.token });
  const listAfterJson = await listAfter.json();
  assert.equal(listAfterJson.mailboxes.length, 1);
  assert.equal(listAfterJson.mailboxes[0].address, addr('owner'));

  // 验证本机预览种子函数
  const demoDb = createSqliteD1Adapter(':memory:');
  await seedDemoPreviewData(demoDb, 'example.test', 'preview-secret');
  const demoMail = await demoDb.prepare('SELECT subject FROM emails WHERE mailbox_address = ?').bind(addr('demo')).first();
  assert.ok(demoMail.subject.includes('欢迎'));
});

test('邀请码防爆破与 IPv6 /64 网段归并、登录密码连续输错锁定', async () => {
  const env = await setupEnv({ INVITE_CODE: 'secret-invite' });
  const maxInviteTries = LIMITS.inviteIp?.max || 5;

  // 同一 IPv6 /64 网段每次换不同后缀，依然归并为同一客户端网络计次
  for (let i = 0; i < maxInviteTries; i++) {
    const res = await apiCall(env, '/api/auth/register', {
      method: 'POST',
      ip: `2001:db8:abcd:0012::${(i + 1).toString(16)}`,
      body: {
        username: `guest_${i}`,
        password: 'password-123',
        prefix: `guest${i}`,
        inviteCode: 'wrong-invite',
      },
    });
    assert.equal(res.status, 403);
  }

  // 同一 /64 再换一个新接口后缀，即使填对邀请码也已被 429 锁定
  const lockedInvite = await apiCall(env, '/api/auth/register', {
    method: 'POST',
    ip: '2001:db8:abcd:12:9999:8888:7777:6666',
    body: {
      username: 'guest_valid',
      password: 'password-123',
      prefix: 'guestvalid',
      inviteCode: 'secret-invite',
    },
  });
  assert.equal(lockedInvite.status, 429);

  // 换用独立 IPv4 注册一个正常用户，测试登录防爆破（单网络 5 次锁 15 分钟）
  const okReg = await apiCall(env, '/api/auth/register', {
    method: 'POST',
    ip: '198.51.100.88',
    body: {
      username: 'alice_user',
      password: 'correct-horse-battery',
      prefix: 'alice',
      inviteCode: 'secret-invite',
    },
  });
  assert.equal(okReg.status, 200);

  const maxLoginTries = LIMITS.loginIp?.max || 5;
  for (let i = 0; i < maxLoginTries; i++) {
    const badLogin = await apiCall(env, '/api/auth/login', {
      method: 'POST',
      ip: '203.0.113.44',
      body: { account: 'alice_user', password: `wrong-${i}` },
    });
    assert.equal(badLogin.status, 401);
  }

  const lockedLogin = await apiCall(env, '/api/auth/login', {
    method: 'POST',
    ip: '203.0.113.44',
    body: { account: 'alice_user', password: 'correct-horse-battery' },
  });
  assert.equal(lockedLogin.status, 429);
});

test('RFC 2047 编码头与多部件 Base64 / Quoted-Printable / GBK 原始邮件解析', () => {
  // UTF-8 Quoted-Printable 邮件头解码
  const qpSubject = decodeMimeWord('=?UTF-8?Q?=E4=BD=A0=E5=A5=BD_Mail?=');
  assert.equal(qpSubject, '你好 Mail');

  // GBK Base64 主题与正文（“中文测试”的 GBK 字节：D6 D0 CE C4 B2 E2 CA D4 -> 1tDOxLLiytQ=）
  const gbkB64 = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4]).toString('base64');
  const boundary = 'part_boundary_42';
  const rawEmail = [
    `From: =?GBK?B?${gbkB64}?= <${addr('sender', 'lab.test')}>`,
    `To: ${addr('demo')}`,
    `Subject: =?GBK?B?${gbkB64}?=`,
    'Mime-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="gbk"',
    'Content-Transfer-Encoding: base64',
    '',
    gbkB64,
    `--${boundary}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    '<p>=E6=AD=A3=E6=96=87=E6=AE=B5=E8=90=BD</p>',
    `--${boundary}--`,
    '',
  ].join('\r\n');

  const parsed = parseRawEmail(rawEmail);
  assert.equal(parsed.subject, '中文测试');
  assert.equal(parsed.text.trim(), '中文测试');
  assert.ok(parsed.html.includes('<p>正文段落</p>'));
});
