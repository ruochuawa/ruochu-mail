// 使用 Node.js 26 内置的 node:sqlite 模拟 Cloudflare D1，支持本机零依赖预览与自有服务器独立部署
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import worker, { ensureSchema } from './src/index.js';

export const MAX_BODY_BYTES = 512 * 1024;

export function createSqliteD1Adapter(dbPath = ':memory:') {
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

  function makeStatement(sql, bound = []) {
    return {
      bind(...args) {
        return makeStatement(
          sql,
          args.map((v) => (v === undefined ? null : v))
        );
      },
      _execNow() {
        const stmt = sqlite.prepare(sql);
        if (/^\s*(SELECT|PRAGMA|WITH)\b|\bRETURNING\b/i.test(sql)) {
          const results = stmt.all(...bound);
          return {
            results,
            success: true,
            meta: { changes: results.length, last_row_id: 0 },
          };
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
      },
      async first(colName) {
        const { results } = this._execNow();
        const row = results[0] || null;
        if (!row) return null;
        return colName ? row[colName] : row;
      },
      async all() {
        const { results } = this._execNow();
        return { results, success: true };
      },
      async run() {
        return this._execNow();
      },
    };
  }

  return {
    _raw: sqlite,
    prepare(sql) {
      return makeStatement(sql);
    },
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = statements.map((s) => s._execNow());
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    close() {
      sqlite.close();
    },
  };
}

export async function readBodyLimited(req, maxBytes = MAX_BODY_BYTES) {
  const declaredLen = Number(req.headers?.['content-length']);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    const err = new Error('请求体超出 512 KB 限制');
    err.statusCode = 413;
    throw err;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      const err = new Error('请求体超出 512 KB 限制');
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
  const rawSecret = String(envVars.TOKEN_SECRET || '').trim();
  const isLoopback = host === '127.0.0.1' || host === 'localhost';

  if (!isLoopback && !rawSecret) {
    throw new Error(`当前监听地址为 ${host}（非本机回环），拒绝使用默认令牌密钥，请先设置环境变量 TOKEN_SECRET`);
  }

  return {
    port,
    host,
    tokenSecret: rawSecret || 'ruochu-local-preview-secret',
    usingDefaultSecret: !rawSecret,
    dbFile: envVars.DB_FILE || ':memory:',
    mailDomain: String(envVars.MAIL_DOMAIN || 'example.test').trim().toLowerCase(),
    inviteCode: String(envVars.INVITE_CODE || '').trim(),
    resendApiKey: String(envVars.RESEND_API_KEY || '').trim(),
    forwardMap: String(envVars.FORWARD_MAP || '{}').trim(),
    seedDemo: envVars.SEED_DEMO !== '0' && (!envVars.DB_FILE || envVars.DB_FILE === ':memory:'),
  };
}

export async function seedDemoPreviewData(db, mailDomain = 'example.test', tokenSecret = 'ruochu-local-preview-secret') {
  await ensureSchema(db);
  const seedEnv = {
    DB: db,
    MAIL_DOMAIN: mailDomain,
    TOKEN_SECRET: tokenSecret,
    INVITE_CODE: '',
  };
  const regReq = new Request('http://127.0.0.1:4186/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '127.0.0.1' },
    body: JSON.stringify({
      username: 'demo',
      password: 'ruochu-local-preview',
      prefix: 'demo',
    }),
  });
  await worker.fetch(regReq, seedEnv);

  const toAddr = ['demo', mailDomain].join(String.fromCharCode(64));
  const fromAddr = ['system', mailDomain].join(String.fromCharCode(64));
  await db
    .prepare(
      `INSERT OR IGNORE INTO emails (id, mailbox_address, folder, from_addr, to_addr, subject, text_body, html_body, is_read, created_at)
       VALUES (?1, ?2, 'inbox', ?3, ?2, ?4, ?5, '', 0, ?6)`
    )
    .bind(
      'm_demo_welcome',
      toAddr,
      fromAddr,
      '欢迎体验轻量多前缀域名邮箱本机预览',
      '这是一个运行在 Node.js 内置 SQLite 上的本机预览环境。\n你可以在左侧栏随时新建不同前缀的子邮箱地址，用于区分不同来源的来信。',
      Date.now() - 30000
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
    await seedDemoPreviewData(db, cfg.mailDomain, cfg.tokenSecret);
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
      if (!headers.has('CF-Connecting-IP')) {
        headers.set('CF-Connecting-IP', req.socket?.remoteAddress || '127.0.0.1');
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
        res.setHeader('Connection', 'close');
        res.end(JSON.stringify({ error: '请求体超出 512 KB 限制' }));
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

  server.requestTimeout = 20000;
  server.headersTimeout = 10000;

  server.listen(cfg.port, cfg.host, () => {
    const demoHint = cfg.seedDemo ? ' (演示账号: demo / 密码: ruochu-local-preview)' : '';
    console.log(`Ruochu Mail 服务已启动: http://${cfg.host}:${cfg.port}/${demoHint}`);
  });
}
