// 使用 Node.js 26 内置的 node:sqlite 模拟 Cloudflare D1（含 batch 事务与 RETURNING），支持本机零依赖预览
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import worker, { ensureSchema } from './src/index.js';

export const MAX_BODY_BYTES = 1024 * 1024;

export function createSqliteD1Adapter(dbPath = ':memory:') {
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

  const execOne = (sql, bound) => {
    const stmt = sqlite.prepare(sql);
    if (/^\s*select\b|\breturning\b/i.test(sql)) {
      const results = stmt.all(...bound);
      return { results, success: true };
    }
    const info = stmt.run(...bound);
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes || 0),
        last_row_id: Number(info.lastInsertRowid || 0),
      },
    };
  };

  return {
    _raw: sqlite,
    prepare(sql) {
      let bound = [];
      const api = {
        _sql: sql,
        _getBound: () => bound,
        bind(...args) {
          bound = args.map((v) => (v === undefined ? null : v));
          return api;
        },
        async first(colName) {
          const stmt = sqlite.prepare(sql);
          const row = stmt.get(...bound) || null;
          if (!row) return null;
          return colName ? row[colName] : row;
        },
        async all() {
          const stmt = sqlite.prepare(sql);
          const results = stmt.all(...bound);
          return { results, success: true };
        },
        async run() {
          return execOne(sql, bound);
        },
      };
      return api;
    },
    async batch(stmts) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = stmts.map((s) => execOne(s._sql, s._getBound()));
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

export async function readBodyLimited(req, maxBytes = MAX_BODY_BYTES) {
  const declaredLen = Number(req.headers?.['content-length']);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    const err = new Error('请求体超出 1 MB 限制');
    err.statusCode = 413;
    throw err;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      const err = new Error('请求体超出 1 MB 限制');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(buf);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

export function resolveStartupConfig(envVars = process.env) {
  const port = Number(envVars.PORT || 4186);
  const host = String(envVars.HOST || '127.0.0.1').trim();
  const isLoopback = host === '127.0.0.1' || host === 'localhost';
  const rawSecret = String(envVars.TOKEN_SECRET || '').trim();

  if (!isLoopback && !rawSecret) {
    throw new Error(`当前监听地址为 ${host}（非本机回环），请先通过环境变量 TOKEN_SECRET 设置强签名密钥`);
  }

  return {
    port,
    host,
    dbFile: envVars.DB_FILE || ':memory:',
    mailDomain: (envVars.MAIL_DOMAIN || 'example.test').trim().toLowerCase(),
    tokenSecret: rawSecret || 'ruochu-mail-local-preview-secret',
    inviteCode: String(envVars.INVITE_CODE || '').trim(),
    resendApiKey: String(envVars.RESEND_API_KEY || '').trim(),
    forwardMap: String(envVars.FORWARD_MAP || '').trim(),
    seedDemo: envVars.SEED_DEMO !== '0' && (!envVars.DB_FILE || envVars.DB_FILE === ':memory:'),
  };
}

export async function seedDemoPreviewData(db, domain = 'example.test') {
  await ensureSchema(db);
  const demoEnv = { DB: db, MAIL_DOMAIN: domain, TOKEN_SECRET: 'seed-secret' };
  const regReq = new Request('http://127.0.0.1/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '127.0.0.1' },
    body: JSON.stringify({
      username: 'demo',
      password: 'demo-preview-password',
      prefix: 'demo',
    }),
  });
  await worker.fetch(regReq, demoEnv);

  const inboxAddr = ['demo', domain].join('@');
  const senderAddr = ['system', domain].join('@');
  await db
    .prepare(
      `INSERT OR IGNORE INTO emails (id, mailbox_address, folder, from_addr, to_addr, subject, text_body, html_body, is_read, created_at)
       VALUES (?, ?, 'inbox', ?, ?, ?, ?, '', 0, ?)`
    )
    .bind(
      'm_demo_welcome',
      inboxAddr,
      senderAddr,
      inboxAddr,
      '欢迎使用 Ruochu Mail 本机预览',
      '这是一封预置的示例收件。你可以在左侧新建更多同域邮箱前缀，或在 Cloudflare Workers 上接入 Email Routing 与 Resend 实现完整收发信。',
      Date.now()
    )
    .run();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let cfg;
  try {
    cfg = resolveStartupConfig(process.env);
  } catch (err) {
    console.error(`[Ruochu Mail 启动拒绝] ${err.message}`);
    process.exit(1);
  }

  const db = createSqliteD1Adapter(cfg.dbFile);
  if (cfg.seedDemo) {
    await seedDemoPreviewData(db, cfg.mailDomain);
  } else {
    await ensureSchema(db);
  }

  const env = {
    DB: db,
    MAIL_DOMAIN: cfg.mailDomain,
    TOKEN_SECRET: cfg.tokenSecret,
    INVITE_CODE: cfg.inviteCode,
    RESEND_API_KEY: cfg.resendApiKey,
    FORWARD_MAP: cfg.forwardMap,
  };

  const server = http.createServer(async (req, res) => {
    try {
      const bodyBuf =
        req.method === 'GET' || req.method === 'HEAD'
          ? undefined
          : await readBodyLimited(req, MAX_BODY_BYTES);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
        else if (v !== undefined) headers.set(k, v);
      }
      if (!headers.has('cf-connecting-ip')) {
        headers.set('cf-connecting-ip', req.socket?.remoteAddress || '127.0.0.1');
      }
      const url = `http://${req.headers.host || `${cfg.host}:${cfg.port}`}${req.url}`;
      const webReq = new Request(url, {
        method: req.method,
        headers,
        body: bodyBuf,
      });

      const webRes = await worker.fetch(webReq, env);
      res.statusCode = webRes.status;
      webRes.headers.forEach((val, key) => res.setHeader(key, val));
      const arr = Buffer.from(await webRes.arrayBuffer());
      res.end(arr);
    } catch (err) {
      if (err && err.statusCode === 413) {
        res.statusCode = 413;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: '请求体超出 1 MB 限制' }));
        return;
      }
      console.error('[Ruochu Mail 内部异常]', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      }
      res.end(JSON.stringify({ error: '服务器内部错误' }));
    }
  });

  server.requestTimeout = 15000;
  server.headersTimeout = 10000;

  server.listen(cfg.port, cfg.host, () => {
    const demoHint = cfg.seedDemo ? ' (本机示例账号: demo / demo-preview-password)' : '';
    console.log(`Ruochu Mail 服务已启动: http://${cfg.host}:${cfg.port}/${demoHint}`);
  });
}
