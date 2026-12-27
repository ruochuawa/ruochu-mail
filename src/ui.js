// Modern dark three-pane Webmail UI served directly from Cloudflare Worker

export function renderHtml(domain = 'example.test') {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Ruochu Mail · ${domain} 域名邮局</title>
  <style>
    :root {
      --bg: #090c13;
      --panel: #111622;
      --panel-2: #171e2e;
      --border: rgba(255,255,255,0.08);
      --border-strong: rgba(255,255,255,0.16);
      --text: #e6edf7;
      --muted: #8b98b1;
      --accent: #38bdf8;
      --accent-2: #818cf8;
      --green: #34d399;
      --red: #f87171;
      --font: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      --mono: "Cascadia Code", "JetBrains Mono", Consolas, monospace;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: var(--bg); color: var(--text); font-family: var(--font); height: 100vh; overflow: hidden; }
    .hidden { display: none !important; }

    .layout { display: grid; grid-template-columns: 270px 330px 1fr; height: 100vh; }

    /* Left Pane: Mailboxes */
    .sidebar { background: var(--panel); border-right: 1px solid var(--border); display: flex; flex-direction: column; padding: 14px; gap: 12px; overflow: hidden; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand-dot { width: 11px; height: 11px; border-radius: 50%; background: linear-gradient(135deg, var(--green), var(--accent)); box-shadow: 0 0 12px rgba(56,189,248,0.6); }
    .brand h1 { font-size: 15px; font-weight: 700; }
    .brand p { font-size: 11px; color: var(--muted); }

    .user-box { display: flex; align-items: center; justify-content: space-between; background: rgba(255,255,255,0.03); border: 1px solid var(--border); border-radius: 10px; padding: 8px 10px; }
    .user-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .avatar { width: 28px; height: 28px; border-radius: 50%; background: linear-gradient(135deg, #0ea5e9, #6366f1); display: grid; place-items: center; font-size: 12px; font-weight: 700; flex-shrink: 0; }
    .u-name { font-size: 12.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .u-role { font-size: 10px; color: var(--green); }

    .btn { border: none; border-radius: 9px; padding: 8px 12px; font-size: 12.5px; font-weight: 600; cursor: pointer; transition: all 0.15s; }
    .btn-primary { background: linear-gradient(135deg, #0ea5e9, #6366f1); color: #fff; }
    .btn-primary:hover { filter: brightness(1.1); }
    .btn-ghost { background: rgba(255,255,255,0.06); color: var(--text); border: 1px solid var(--border); }
    .btn-ghost:hover { border-color: var(--border-strong); }
    .btn-danger { background: rgba(248,113,113,0.12); color: var(--red); border: 1px solid rgba(248,113,113,0.3); }
    .btn-danger:hover { background: rgba(248,113,113,0.22); }
    .icon-btn { background: transparent; border: none; color: var(--muted); cursor: pointer; padding: 4px 7px; border-radius: 6px; font-size: 12px; }
    .icon-btn:hover { color: var(--text); background: rgba(255,255,255,0.08); }

    .side-actions { display: flex; gap: 8px; }
    .side-actions .btn-primary { flex: 1; }

    .sec-title { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: var(--muted); font-weight: 600; padding: 0 2px; }
    .mb-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding-right: 2px; }
    .mb-item { background: var(--panel-2); border: 1px solid var(--border); border-radius: 10px; padding: 9px 10px; cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 6px; transition: all 0.15s; }
    .mb-item:hover { border-color: var(--border-strong); }
    .mb-item.active { border-color: var(--accent); background: rgba(56,189,248,0.1); }
    .mb-addr { font-family: var(--mono); font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mb-sub { font-size: 10.5px; color: var(--muted); margin-top: 2px; }
    .badge { background: var(--accent); color: #04131c; font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; flex-shrink: 0; }
    .mb-right { display: flex; align-items: center; gap: 4px; }

    /* Middle Pane: Email List */
    .list-pane { background: #0d111a; border-right: 1px solid var(--border); display: flex; flex-direction: column; overflow: hidden; }
    .list-head { padding: 12px 14px; border-bottom: 1px solid var(--border); display: flex; flex-direction: column; gap: 10px; }
    .active-mb-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .active-mb-title { font-family: var(--mono); font-size: 12.5px; color: var(--accent); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .folder-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; background: var(--bg); padding: 4px; border-radius: 9px; border: 1px solid var(--border); }
    .folder-tab { background: transparent; border: none; color: var(--muted); font-size: 12px; font-weight: 600; padding: 6px; border-radius: 7px; cursor: pointer; }
    .folder-tab.active { background: var(--panel-2); color: var(--text); }

    .email-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; }
    .email-row { padding: 12px 14px; border-bottom: 1px solid var(--border); cursor: pointer; transition: background 0.12s; display: flex; flex-direction: column; gap: 4px; }
    .email-row:hover { background: rgba(255,255,255,0.03); }
    .email-row.active { background: rgba(56,189,248,0.09); border-left: 3px solid var(--accent); padding-left: 11px; }
    .email-row.unread .e-subj { color: #fff; font-weight: 700; }
    .e-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .e-peer { font-size: 12px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .e-time { font-size: 10.5px; color: var(--muted); font-family: var(--mono); flex-shrink: 0; }
    .e-subj { font-size: 13px; color: #cbd5e1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .e-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--accent); margin-right: 6px; }

    /* Right Pane: Reader */
    .reader-pane { display: flex; flex-direction: column; background: var(--bg); overflow: hidden; }
    .reader-empty { margin: auto; text-align: center; color: var(--muted); padding: 30px; max-width: 420px; }
    .reader-empty h2 { font-size: 17px; color: var(--text); margin-bottom: 8px; }
    .reader-empty p { font-size: 13px; line-height: 1.6; }
    .reader-head { padding: 16px 22px; border-bottom: 1px solid var(--border); background: var(--panel); display: flex; flex-direction: column; gap: 10px; }
    .reader-title-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
    .reader-subject { font-size: 18px; font-weight: 700; line-height: 1.35; }
    .reader-actions { display: flex; gap: 8px; flex-shrink: 0; }
    .reader-meta { font-size: 12px; color: var(--muted); display: flex; flex-direction: column; gap: 4px; font-family: var(--mono); }
    .reader-meta strong { color: var(--text); }
    .reader-body { flex: 1; overflow: auto; padding: 18px 22px; display: flex; flex-direction: column; }
    .reader-iframe { width: 100%; flex: 1; min-height: 360px; border: 1px solid var(--border); border-radius: 10px; background: #fff; }
    .reader-text { white-space: pre-wrap; font-size: 14px; line-height: 1.7; color: var(--text); background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 18px; }

    /* Modals */
    .modal { position: fixed; inset: 0; background: rgba(0,0,0,0.72); backdrop-filter: blur(6px); display: grid; place-items: center; z-index: 100; padding: 16px; }
    .modal-card { background: var(--panel); border: 1px solid var(--border-strong); border-radius: 16px; padding: 22px; width: min(440px, 100%); display: flex; flex-direction: column; gap: 13px; }
    .modal-wide { width: min(620px, 100%); }
    .modal-head { display: flex; justify-content: space-between; align-items: center; }
    .auth-tabs { display: grid; grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); gap: 6px; background: var(--bg); padding: 4px; border-radius: 10px; }
    .auth-tab { background: transparent; border: none; color: var(--muted); font-size: 13px; font-weight: 600; padding: 8px; border-radius: 8px; cursor: pointer; }
    .auth-tab.active { background: var(--panel-2); color: var(--text); }
    .code-row { display: flex; gap: 8px; }
    .code-row input { flex: 1; min-width: 0; font-family: var(--mono); letter-spacing: 2px; }
    .hint-text { font-size: 11.5px; color: var(--muted); line-height: 1.5; }
    .link-btn { background: none; border: none; color: var(--accent); cursor: pointer; font-size: 12px; padding: 2px 0; text-align: right; align-self: flex-end; }
    .link-btn:hover { text-decoration: underline; }
    .field { display: flex; flex-direction: column; gap: 5px; }
    .field label { font-size: 12px; color: var(--muted); }
    .field input, .field select, .field textarea { background: var(--bg); border: 1px solid var(--border-strong); color: var(--text); padding: 9px 12px; border-radius: 9px; font-size: 13.5px; outline: none; font-family: inherit; }
    .field input:focus, .field select:focus, .field textarea:focus { border-color: var(--accent); }
    .pwd-wrap { position: relative; display: flex; align-items: center; }
    .pwd-wrap input { width: 100%; padding-right: 38px; }
    .pwd-eye { position: absolute; right: 6px; background: transparent; border: none; color: var(--muted); cursor: pointer; font-size: 14px; padding: 4px 6px; border-radius: 6px; }
    .pwd-eye:hover { color: var(--text); background: rgba(255,255,255,0.08); }
    .prefix-row { display: flex; align-items: center; gap: 6px; }
    .prefix-row input { flex: 1; min-width: 0; font-family: var(--mono); }
    .domain-suffix { font-family: var(--mono); font-size: 13px; color: var(--accent); white-space: nowrap; }
    .err-box { background: rgba(248,113,113,0.12); border: 1px solid rgba(248,113,113,0.35); color: #fca5a5; font-size: 12px; padding: 8px 10px; border-radius: 8px; }
    .ok-box { background: rgba(52,211,153,0.12); border: 1px solid rgba(52,211,153,0.35); color: #6ee7b7; font-size: 12px; padding: 8px 10px; border-radius: 8px; }
    .empty-msg { text-align: center; color: var(--muted); font-size: 12.5px; padding: 28px 14px; }

    @media (max-width: 960px) {
      .layout { grid-template-columns: 220px 1fr; }
      .reader-pane { position: fixed; inset: 0; z-index: 40; display: none; }
      .reader-pane.mobile-open { display: flex; }
    }
    @media (max-width: 640px) {
      .layout { grid-template-columns: 1fr; }
      .sidebar { height: auto; max-height: 36vh; border-right: none; border-bottom: 1px solid var(--border); }
    }
  </style>
</head>
<body>
  <div class="layout">
    <!-- Left Sidebar -->
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-dot"></div>
        <div>
          <h1>Ruochu Mail</h1>
          <p>${domain} · 无限独立域名邮局</p>
        </div>
      </div>

      <div id="user-box" class="user-box hidden">
        <div class="user-left">
          <div id="u-avatar" class="avatar">U</div>
          <div style="min-width:0">
            <div id="u-name" class="u-name">-</div>
            <div id="u-role" class="u-role">成员</div>
          </div>
        </div>
        <div style="display:flex;gap:4px">
          <button id="btn-change-pwd" class="icon-btn" title="账号安全：改密码 / 辅助邮箱">安全</button>
          <button id="btn-logout" class="icon-btn">退出</button>
        </div>
      </div>

      <div class="side-actions">
        <button id="btn-compose" class="btn btn-primary">✉️ 写邮件</button>
        <button id="btn-add-mb" class="btn btn-ghost" title="创建新的独立前缀邮箱">+ 邮箱</button>
      </div>

      <div class="sec-title">
        <span>我的独立邮箱 (<span id="mb-count">0</span>)</span>
        <button id="btn-refresh-all" class="icon-btn" title="刷新所有邮件">↻ 刷新</button>
      </div>

      <div id="mb-list" class="mb-list">
        <div class="empty-msg">请先登录</div>
      </div>
    </aside>

    <!-- Middle Pane -->
    <section class="list-pane">
      <div class="list-head">
        <div class="active-mb-bar">
          <span id="active-mb-title" class="active-mb-title">未选择邮箱</span>
          <button id="btn-copy-mb" class="icon-btn" title="复制当前邮箱地址">复制地址</button>
        </div>
        <div class="folder-tabs">
          <button class="folder-tab active" data-folder="inbox">📥 收件箱</button>
          <button class="folder-tab" data-folder="sent">📤 已发送</button>
        </div>
      </div>
      <div id="email-list" class="email-list">
        <div class="empty-msg">暂无邮件</div>
      </div>
    </section>

    <!-- Right Pane -->
    <main id="reader-pane" class="reader-pane">
      <div id="reader-empty" class="reader-empty">
        <h2>选择一封邮件查看详情</h2>
        <p>你在左侧创建的每一个 <strong>xxx@${domain}</strong> 邮箱都有完全独立的收件箱和发件身份，随时切换、随时收发。</p>
      </div>
      <div id="reader-view" class="hidden" style="display:flex;flex-direction:column;height:100%">
        <div class="reader-head">
          <div class="reader-title-row">
            <div id="r-subject" class="reader-subject"></div>
            <div class="reader-actions">
              <button id="btn-mobile-back" class="btn btn-ghost hidden">返回</button>
              <button id="btn-reply" class="btn btn-primary">回复</button>
              <button id="btn-del-email" class="btn btn-danger">删除</button>
            </div>
          </div>
          <div class="reader-meta">
            <div>发件人：<strong id="r-from"></strong></div>
            <div>收件人：<strong id="r-to"></strong></div>
            <div>时间：<span id="r-time"></span></div>
          </div>
        </div>
        <div id="reader-body" class="reader-body"></div>
      </div>
    </main>
  </div>

  <!-- Auth Modal -->
  <div id="auth-modal" class="modal hidden">
    <div class="modal-card">
      <div class="auth-tabs">
        <button id="tab-login" class="auth-tab active">登录邮局</button>
        <button id="tab-reg" class="auth-tab">注册账号</button>
        <button id="tab-forgot" class="auth-tab">忘记密码</button>
      </div>
      <div class="field">
        <label id="a-user-label">用户名</label>
        <input id="a-user" type="text" placeholder="2~20 位字母、数字或中文" />
      </div>
      <div id="reg-prefix-field" class="field hidden">
        <label>你的首个专属邮箱前缀</label>
        <div class="prefix-row">
          <input id="a-prefix" type="text" placeholder="例如: ruochu 或 work" />
          <span class="domain-suffix">@${domain}</span>
        </div>
      </div>
      <div id="reg-recovery-field" class="field hidden">
        <label>外部辅助验证邮箱（推荐填写，找回密码保底）</label>
        <input id="a-recovery" type="email" placeholder="输入常用的个人验证邮箱" />
      </div>
      <div id="reg-invite-field" class="field hidden">
        <label>注册邀请码</label>
        <input id="a-invite" type="text" placeholder="请输入站长邀请码" />
      </div>
      <div id="forgot-code-field" class="field hidden">
        <label>辅助邮箱 6 位验证码</label>
        <div class="code-row">
          <input id="a-reset-code" type="text" maxlength="6" placeholder="输入 6 位验证码" inputmode="numeric" />
          <button id="btn-send-reset-code" type="button" class="btn btn-ghost" style="white-space:nowrap">发送验证码</button>
        </div>
        <div class="hint-text">验证码将发送到你绑定的外部辅助验证邮箱（5 分钟内有效）。</div>
      </div>
      <div class="field">
        <label id="a-pass-label">密码</label>
        <div class="pwd-wrap">
          <input id="a-pass" type="password" placeholder="至少 6 位密码" autocomplete="current-password" />
          <button type="button" class="pwd-eye" data-target="a-pass" title="显示/隐藏密码">👁️</button>
        </div>
        <button id="btn-to-forgot" type="button" class="link-btn">忘记密码？通过辅助邮箱重置</button>
      </div>
      <div id="a-err" class="err-box hidden"></div>
      <div id="a-ok" class="ok-box hidden"></div>
      <button id="btn-auth-go" class="btn btn-primary" style="width:100%;padding:10px">登录</button>
    </div>
  </div>

  <!-- Account Security Modal -->
  <div id="pwd-modal" class="modal hidden">
    <div class="modal-card">
      <div class="modal-head">
        <h3>账号安全设置</h3>
        <button class="icon-btn" onclick="closeModal('pwd-modal')">✕</button>
      </div>
      <div class="auth-tabs">
        <button id="sec-tab-pwd" class="auth-tab active">修改密码</button>
        <button id="sec-tab-rec" class="auth-tab">辅助验证邮箱</button>
      </div>

      <div id="sec-pane-pwd" style="display:flex;flex-direction:column;gap:12px">
        <div class="field">
          <label>当前密码</label>
          <div class="pwd-wrap">
            <input id="p-old" type="password" placeholder="请输入当前密码" autocomplete="current-password" />
            <button type="button" class="pwd-eye" data-target="p-old" title="显示/隐藏密码">👁️</button>
          </div>
        </div>
        <div class="field">
          <label>新密码（至少 6 位）</label>
          <div class="pwd-wrap">
            <input id="p-new" type="password" placeholder="请输入新密码" autocomplete="new-password" />
            <button type="button" class="pwd-eye" data-target="p-new" title="显示/隐藏密码">👁️</button>
          </div>
        </div>
        <div class="field">
          <label>确认新密码</label>
          <div class="pwd-wrap">
            <input id="p-new2" type="password" placeholder="请再次输入新密码" autocomplete="new-password" />
            <button type="button" class="pwd-eye" data-target="p-new2" title="显示/隐藏密码">👁️</button>
          </div>
        </div>
        <div id="p-err" class="err-box hidden"></div>
        <div id="p-ok" class="ok-box hidden"></div>
        <button id="btn-pwd-go" class="btn btn-primary" style="width:100%;padding:10px">确认修改密码</button>
        <button id="btn-sec-forgot" type="button" class="link-btn" style="align-self:center">忘记当前密码？退出并通过辅助邮箱找回</button>
      </div>

      <div id="sec-pane-rec" class="hidden" style="display:flex;flex-direction:column;gap:12px">
        <div id="rec-status" class="hint-text"></div>
        <div class="field">
          <label>外部辅助验证邮箱（建议填 QQ / Gmail / 163 等外部邮箱）</label>
          <input id="r-email" type="email" placeholder="输入绑定的辅助验证邮箱" />
        </div>
        <div class="field">
          <label>验证当前密码</label>
          <div class="pwd-wrap">
            <input id="r-pwd" type="password" placeholder="请输入当前登录密码以确认本人操作" autocomplete="current-password" />
            <button type="button" class="pwd-eye" data-target="r-pwd" title="显示/隐藏密码">👁️</button>
          </div>
        </div>
        <div id="r-err" class="err-box hidden"></div>
        <div id="r-ok" class="ok-box hidden"></div>
        <button id="btn-rec-go" class="btn btn-primary" style="width:100%;padding:10px">保存辅助验证邮箱</button>
      </div>
    </div>
  </div>

  <!-- Add Mailbox Modal -->
  <div id="add-mb-modal" class="modal hidden">
    <div class="modal-card">
      <div class="modal-head">
        <h3>新增独立邮箱</h3>
        <button class="icon-btn" onclick="closeModal('add-mb-modal')">✕</button>
      </div>
      <div class="field">
        <label>新邮箱前缀（支持字母、数字、点、短横线、下划线）</label>
        <div class="prefix-row">
          <input id="new-mb-prefix" type="text" placeholder="例如: github / pay / vip" />
          <span class="domain-suffix">@${domain}</span>
        </div>
      </div>
      <div class="field">
        <label>发件人显示名称（可选）</label>
        <input id="new-mb-name" type="text" placeholder="例如: Ruochu Work" />
      </div>
      <div id="mb-err" class="err-box hidden"></div>
      <button id="btn-create-mb" class="btn btn-primary" style="width:100%;padding:10px">立即创建</button>
    </div>
  </div>

  <!-- Compose Modal -->
  <div id="compose-modal" class="modal hidden">
    <div class="modal-card modal-wide">
      <div class="modal-head">
        <h3>发送邮件</h3>
        <button class="icon-btn" onclick="closeModal('compose-modal')">✕</button>
      </div>
      <div class="field">
        <label>发件邮箱（从你的独立邮箱中选择）</label>
        <select id="c-from"></select>
      </div>
      <div class="field">
        <label>收件人邮箱</label>
        <input id="c-to" type="email" placeholder="输入收件人邮箱地址" />
      </div>
      <div class="field">
        <label>主题</label>
        <input id="c-subject" type="text" placeholder="邮件主题" />
      </div>
      <div class="field">
        <label>正文</label>
        <textarea id="c-body" rows="8" placeholder="输入邮件内容..."></textarea>
      </div>
      <div id="c-err" class="err-box hidden"></div>
      <div id="c-ok" class="ok-box hidden"></div>
      <button id="btn-send-mail" class="btn btn-primary" style="width:100%;padding:10px">发送邮件</button>
    </div>
  </div>

  <script>
    const DOMAIN = ${JSON.stringify(domain)};
    const state = {
      token: localStorage.getItem('ruochu_mail_token') || '',
      user: null,
      authMode: 'login',
      mailboxes: [],
      activeMailbox: '',
      folder: 'inbox',
      emails: [],
      activeEmail: null,
      pollTimer: null,
    };

    const $ = (id) => document.getElementById(id);
    function closeModal(id) { $(id).classList.add('hidden'); }
    function esc(s) { return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
    function fmtTime(ts) {
      const d = new Date(ts);
      const pad = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    async function api(path, opts = {}) {
      const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
      if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
      const res = await fetch(path, { ...opts, headers });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 && !path.startsWith('/api/auth/')) {
        logout();
        throw new Error('登录已过期');
      }
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      return data;
    }

    let resetCooldownTimer = null;
    function startResetCooldown(sec = 60) {
      const btn = $('btn-send-reset-code');
      if (resetCooldownTimer) clearInterval(resetCooldownTimer);
      let left = sec;
      btn.disabled = true;
      btn.textContent = left + 's 后重发';
      resetCooldownTimer = setInterval(() => {
        left -= 1;
        if (left <= 0) {
          clearInterval(resetCooldownTimer);
          resetCooldownTimer = null;
          btn.disabled = false;
          btn.textContent = '发送验证码';
        } else {
          btn.textContent = left + 's 后重发';
        }
      }, 1000);
    }

    function showAuth(mode = 'login') {
      state.authMode = mode;
      const reg = mode === 'register';
      const forgot = mode === 'forgot';
      $('auth-modal').classList.remove('hidden');
      $('tab-login').classList.toggle('active', mode === 'login');
      $('tab-reg').classList.toggle('active', reg);
      $('tab-forgot').classList.toggle('active', forgot);
      $('a-user-label').textContent = reg ? '用户名' : '账号（用户名 / 域名邮箱 / 辅助邮箱）';
      $('a-user').placeholder = reg ? '2~20 位字母、数字或中文' : '输入用户名、@' + DOMAIN + ' 或辅助邮箱';
      $('reg-prefix-field').classList.toggle('hidden', !reg);
      $('reg-recovery-field').classList.toggle('hidden', !reg);
      $('reg-invite-field').classList.toggle('hidden', !reg);
      $('forgot-code-field').classList.toggle('hidden', !forgot);
      $('btn-to-forgot').classList.toggle('hidden', mode !== 'login');
      $('a-pass-label').textContent = forgot ? '设置新密码（至少 6 位）' : '密码';
      $('a-pass').placeholder = forgot ? '请输入新的登录密码' : '至少 6 位密码';
      $('a-pass').setAttribute('autocomplete', mode === 'login' ? 'current-password' : 'new-password');
      $('a-pass').value = '';
      $('btn-auth-go').textContent = reg ? '注册并创建邮箱' : (forgot ? '验证并重置密码' : '登录');
      $('a-err').classList.add('hidden');
      $('a-ok').classList.add('hidden');
    }

    async function sendResetCode() {
      const account = $('a-user').value.trim();
      $('a-err').classList.add('hidden');
      $('a-ok').classList.add('hidden');
      if (!account) {
        $('a-err').textContent = '请先输入用户名、域名邮箱或辅助邮箱';
        return $('a-err').classList.remove('hidden');
      }
      const btn = $('btn-send-reset-code');
      btn.disabled = true;
      btn.textContent = '发送中...';
      try {
        const res = await api('/api/auth/forgot/send-code', {
          method: 'POST',
          body: JSON.stringify({ account }),
        });
        $('a-ok').textContent = '验证码已发送至 ' + res.maskedEmail + '，请查收（' + (res.expireMinutes || 5) + ' 分钟内有效）';
        $('a-ok').classList.remove('hidden');
        startResetCooldown(60);
      } catch (e) {
        btn.disabled = false;
        btn.textContent = '发送验证码';
        $('a-err').textContent = e.message;
        $('a-err').classList.remove('hidden');
      }
    }

    async function submitAuth() {
      const username = $('a-user').value.trim();
      const password = $('a-pass').value;
      const prefix = $('a-prefix').value.trim().toLowerCase();
      const recoveryEmail = $('a-recovery').value.trim();
      const inviteCode = $('a-invite').value.trim();
      const resetCode = $('a-reset-code').value.trim();
      $('a-err').classList.add('hidden');
      $('a-ok').classList.add('hidden');
      try {
        if (state.authMode === 'forgot') {
          const res = await api('/api/auth/forgot/reset', {
            method: 'POST',
            body: JSON.stringify({ account: username, code: resetCode, newPassword: password }),
          });
          $('a-reset-code').value = '';
          $('a-pass').value = '';
          showAuth('login');
          $('a-ok').textContent = res.message || '密码已重置，请使用新密码登录';
          $('a-ok').classList.remove('hidden');
          return;
        }
        const path = state.authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
        const body = state.authMode === 'login'
          ? { username, password }
          : { username, password, prefix, inviteCode, recoveryEmail };
        const data = await api(path, { method: 'POST', body: JSON.stringify(body) });
        state.token = data.token;
        state.user = data.user;
        localStorage.setItem('ruochu_mail_token', data.token);
        $('auth-modal').classList.add('hidden');
        $('a-pass').value = '';
        await bootstrap();
      } catch (e) {
        $('a-err').textContent = e.message;
        $('a-err').classList.remove('hidden');
      }
    }

    function logout() {
      localStorage.removeItem('ruochu_mail_token');
      state.token = '';
      state.user = null;
      state.mailboxes = [];
      state.activeMailbox = '';
      state.emails = [];
      state.activeEmail = null;
      if (state.pollTimer) clearInterval(state.pollTimer);
      $('user-box').classList.add('hidden');
      $('mb-list').innerHTML = '<div class="empty-msg">请先登录</div>';
      $('email-list').innerHTML = '<div class="empty-msg">暂无邮件</div>';
      showAuth('login');
    }

    function renderUser() {
      if (!state.user) return;
      $('user-box').classList.remove('hidden');
      $('u-name').textContent = state.user.username;
      $('u-avatar').textContent = state.user.username.slice(0,1).toUpperCase();
      $('u-role').textContent = state.user.role === 'admin' ? '邮局管理员' : '认证成员';
    }

    function renderMailboxes() {
      $('mb-count').textContent = state.mailboxes.length;
      const el = $('mb-list');
      if (!state.mailboxes.length) {
        el.innerHTML = '<div class="empty-msg">点击上方 + 邮箱 创建你的第一个独立邮箱</div>';
        return;
      }
      el.innerHTML = state.mailboxes.map(m => {
        const active = m.address === state.activeMailbox ? 'active' : '';
        const unread = m.unreadCount > 0 ? '<span class="badge">' + m.unreadCount + '</span>' : '';
        return '<div class="mb-item ' + active + '" data-addr="' + esc(m.address) + '">' +
          '<div style="min-width:0">' +
            '<div class="mb-addr">' + esc(m.address) + '</div>' +
            '<div class="mb-sub">' + esc(m.display_name || '独立收发邮箱') + '</div>' +
          '</div>' +
          '<div class="mb-right">' + unread +
            '<button class="icon-btn btn-del-mb" data-addr="' + esc(m.address) + '" title="删除邮箱">🗑️</button>' +
          '</div></div>';
      }).join('');

      el.querySelectorAll('.mb-item').forEach(node => {
        node.addEventListener('click', (e) => {
          if (e.target.closest('.btn-del-mb')) return;
          selectMailbox(node.dataset.addr);
        });
      });
      el.querySelectorAll('.btn-del-mb').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const addr = btn.dataset.addr;
          if (!confirm('确定删除邮箱 ' + addr + ' 及其所有邮件吗？')) return;
          await api('/api/mailboxes/' + encodeURIComponent(addr), { method: 'DELETE' });
          await loadMailboxes();
        });
      });
    }

    async function selectMailbox(addr) {
      state.activeMailbox = addr;
      state.activeEmail = null;
      $('active-mb-title').textContent = addr || '未选择邮箱';
      $('reader-view').classList.add('hidden');
      $('reader-empty').classList.remove('hidden');
      renderMailboxes();
      await loadEmails();
    }

    async function loadMailboxes(keepSelection = true) {
      const data = await api('/api/mailboxes');
      state.mailboxes = data.mailboxes || [];
      if (!keepSelection || !state.mailboxes.some(m => m.address === state.activeMailbox)) {
        state.activeMailbox = state.mailboxes[0]?.address || '';
      }
      $('active-mb-title').textContent = state.activeMailbox || '未选择邮箱';
      renderMailboxes();
      if (state.activeMailbox) await loadEmails();
      else $('email-list').innerHTML = '<div class="empty-msg">暂无邮件</div>';
    }

    async function loadEmails() {
      if (!state.activeMailbox) return;
      const data = await api('/api/emails?mailbox=' + encodeURIComponent(state.activeMailbox) + '&folder=' + state.folder);
      state.emails = data.emails || [];
      renderEmailList();
    }

    function renderEmailList() {
      const el = $('email-list');
      if (!state.emails.length) {
        el.innerHTML = '<div class="empty-msg">' + (state.folder === 'inbox' ? '收件箱为空' : '暂无已发送邮件') + '</div>';
        return;
      }
      el.innerHTML = state.emails.map(m => {
        const active = state.activeEmail?.id === m.id ? 'active' : '';
        const unread = !m.is_read && state.folder === 'inbox' ? 'unread' : '';
        const peer = state.folder === 'inbox' ? m.from_addr : ('收件: ' + m.to_addr);
        const dot = unread ? '<span class="e-dot"></span>' : '';
        return '<div class="email-row ' + active + ' ' + unread + '" data-id="' + esc(m.id) + '">' +
          '<div class="e-top"><span class="e-peer">' + dot + esc(peer) + '</span><span class="e-time">' + fmtTime(m.created_at) + '</span></div>' +
          '<div class="e-subj">' + esc(m.subject || '(无主题)') + '</div>' +
        '</div>';
      }).join('');

      el.querySelectorAll('.email-row').forEach(row => {
        row.addEventListener('click', () => openEmail(row.dataset.id));
      });
    }

    async function openEmail(id) {
      const data = await api('/api/emails/' + encodeURIComponent(id));
      const m = data.email;
      state.activeEmail = m;
      const local = state.emails.find(x => x.id === id);
      if (local && !local.is_read) {
        local.is_read = 1;
        const mb = state.mailboxes.find(x => x.address === state.activeMailbox);
        if (mb && mb.unreadCount > 0) mb.unreadCount -= 1;
        renderMailboxes();
      }
      renderEmailList();

      $('reader-empty').classList.add('hidden');
      $('reader-view').classList.remove('hidden');
      $('reader-pane').classList.add('mobile-open');
      $('btn-mobile-back').classList.toggle('hidden', window.innerWidth > 960);

      $('r-subject').textContent = m.subject || '(无主题)';
      $('r-from').textContent = m.from_addr;
      $('r-to').textContent = m.to_addr;
      $('r-time').textContent = fmtTime(m.created_at);

      const bodyEl = $('reader-body');
      if (m.html_body) {
        bodyEl.innerHTML = '<iframe class="reader-iframe" sandbox="allow-same-origin"></iframe>';
        bodyEl.querySelector('iframe').srcdoc = m.html_body;
      } else {
        bodyEl.innerHTML = '<div class="reader-text">' + esc(m.text_body || '(空邮件)') + '</div>';
      }
    }

    function openCompose(replyTo = null) {
      if (!state.mailboxes.length) return alert('请先点击左侧 + 邮箱 创建一个独立邮箱');
      const sel = $('c-from');
      sel.innerHTML = state.mailboxes.map(m => '<option value="' + esc(m.address) + '" ' + (m.address === state.activeMailbox ? 'selected' : '') + '>' + esc(m.address) + '</option>').join('');
      $('c-err').classList.add('hidden');
      $('c-ok').classList.add('hidden');
      if (replyTo) {
        const match = replyTo.from_addr.match(/<([^>]+)>/);
        $('c-to').value = match ? match[1] : replyTo.from_addr;
        $('c-subject').value = replyTo.subject.startsWith('Re:') ? replyTo.subject : ('Re: ' + replyTo.subject);
        $('c-body').value = '';
      } else {
        $('c-to').value = '';
        $('c-subject').value = '';
        $('c-body').value = '';
      }
      $('compose-modal').classList.remove('hidden');
    }

    async function sendMail() {
      const from = $('c-from').value;
      const to = $('c-to').value.trim();
      const subject = $('c-subject').value.trim();
      const text = $('c-body').value;
      $('c-err').classList.add('hidden');
      $('c-ok').classList.add('hidden');
      const btn = $('btn-send-mail');
      btn.disabled = true;
      btn.textContent = '发送中...';
      try {
        await api('/api/send', { method: 'POST', body: JSON.stringify({ from, to, subject, text }) });
        $('c-ok').textContent = '邮件已通过 ' + from + ' 成功发出！';
        $('c-ok').classList.remove('hidden');
        setTimeout(() => {
          closeModal('compose-modal');
          if (state.folder === 'sent') loadEmails();
        }, 900);
      } catch (e) {
        $('c-err').textContent = e.message;
        $('c-err').classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = '发送邮件';
      }
    }

    async function bootstrap() {
      renderUser();
      await loadMailboxes(false);
      if (state.pollTimer) clearInterval(state.pollTimer);
      state.pollTimer = setInterval(() => { if (state.token) loadMailboxes(true).catch(()=>{}); }, 15000);
    }

    // Bindings
    $('tab-login').onclick = () => showAuth('login');
    $('tab-reg').onclick = () => showAuth('register');
    $('tab-forgot').onclick = () => showAuth('forgot');
    $('btn-to-forgot').onclick = () => showAuth('forgot');
    $('btn-send-reset-code').onclick = sendResetCode;
    $('btn-auth-go').onclick = submitAuth;
    $('a-pass').onkeydown = (e) => { if (e.key === 'Enter') submitAuth(); };
    $('btn-logout').onclick = logout;
    document.querySelectorAll('.pwd-eye').forEach(btn => {
      btn.onclick = () => {
        const inp = $(btn.dataset.target);
        if (!inp) return;
        const isPwd = inp.type === 'password';
        inp.type = isPwd ? 'text' : 'password';
        btn.textContent = isPwd ? '🙈' : '👁️';
      };
    });

    function switchSecurityTab(tab) {
      const isPwd = tab === 'pwd';
      $('sec-tab-pwd').classList.toggle('active', isPwd);
      $('sec-tab-rec').classList.toggle('active', !isPwd);
      $('sec-pane-pwd').classList.toggle('hidden', !isPwd);
      $('sec-pane-rec').classList.toggle('hidden', isPwd);
      $('p-err').classList.add('hidden');
      $('p-ok').classList.add('hidden');
      $('r-err').classList.add('hidden');
      $('r-ok').classList.add('hidden');
      if (!isPwd) {
        const cur = state.user?.recoveryEmail || '';
        $('rec-status').innerHTML = cur
          ? '当前已绑定辅助验证邮箱：<strong style="color:var(--green)">' + esc(cur) + '</strong>'
          : '<span style="color:#fbbf24">⚠️ 尚未绑定辅助验证邮箱，强烈建议绑定一个外部邮箱作为找回密码保底。</span>';
        $('r-email').value = cur;
        $('r-pwd').value = '';
      }
    }

    $('sec-tab-pwd').onclick = () => switchSecurityTab('pwd');
    $('sec-tab-rec').onclick = () => switchSecurityTab('rec');
    $('btn-change-pwd').onclick = () => {
      $('p-old').value = '';
      $('p-new').value = '';
      $('p-new2').value = '';
      switchSecurityTab('pwd');
      $('pwd-modal').classList.remove('hidden');
    };
    $('btn-sec-forgot').onclick = () => {
      const uname = state.user?.username || '';
      closeModal('pwd-modal');
      logout();
      $('a-user').value = uname;
      showAuth('forgot');
    };
    $('btn-rec-go').onclick = async () => {
      const recoveryEmail = $('r-email').value.trim();
      const password = $('r-pwd').value;
      $('r-err').classList.add('hidden');
      $('r-ok').classList.add('hidden');
      if (!recoveryEmail || !password) {
        $('r-err').textContent = '请填写外部辅助邮箱和当前密码';
        return $('r-err').classList.remove('hidden');
      }
      try {
        const res = await api('/api/auth/recovery-email', {
          method: 'POST',
          body: JSON.stringify({ recoveryEmail, password }),
        });
        if (state.user) state.user.recoveryEmail = res.recoveryEmail;
        $('r-pwd').value = '';
        switchSecurityTab('rec');
        $('r-ok').textContent = '辅助验证邮箱已保存！忘记密码时可通过该邮箱接收验证码重置。';
        $('r-ok').classList.remove('hidden');
      } catch (e) {
        $('r-err').textContent = e.message;
        $('r-err').classList.remove('hidden');
      }
    };
    $('btn-pwd-go').onclick = async () => {
      const oldPassword = $('p-old').value;
      const newPassword = $('p-new').value;
      const newPassword2 = $('p-new2').value;
      $('p-err').classList.add('hidden');
      $('p-ok').classList.add('hidden');
      if (!oldPassword || !newPassword) {
        $('p-err').textContent = '请填写当前密码和新密码';
        return $('p-err').classList.remove('hidden');
      }
      if (newPassword.length < 6) {
        $('p-err').textContent = '新密码至少需要 6 位';
        return $('p-err').classList.remove('hidden');
      }
      if (newPassword !== newPassword2) {
        $('p-err').textContent = '两次输入的新密码不一致';
        return $('p-err').classList.remove('hidden');
      }
      try {
        await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ oldPassword, newPassword }) });
        $('p-ok').textContent = '密码修改成功！下次登录请使用新密码';
        $('p-ok').classList.remove('hidden');
        setTimeout(() => closeModal('pwd-modal'), 1200);
      } catch (e) {
        $('p-err').textContent = e.message;
        $('p-err').classList.remove('hidden');
      }
    };
    $('btn-compose').onclick = () => openCompose();
    $('btn-add-mb').onclick = () => { $('new-mb-prefix').value = ''; $('new-mb-name').value = ''; $('mb-err').classList.add('hidden'); $('add-mb-modal').classList.remove('hidden'); };
    $('btn-create-mb').onclick = async () => {
      $('mb-err').classList.add('hidden');
      try {
        const res = await api('/api/mailboxes', { method: 'POST', body: JSON.stringify({ prefix: $('new-mb-prefix').value.trim(), displayName: $('new-mb-name').value.trim() }) });
        closeModal('add-mb-modal');
        await loadMailboxes(true);
        if (res.mailbox?.address) selectMailbox(res.mailbox.address);
      } catch (e) {
        $('mb-err').textContent = e.message;
        $('mb-err').classList.remove('hidden');
      }
    };
    $('btn-send-mail').onclick = sendMail;
    $('btn-refresh-all').onclick = () => loadMailboxes(true);
    $('btn-copy-mb').onclick = () => {
      if (!state.activeMailbox) return;
      navigator.clipboard.writeText(state.activeMailbox);
      $('btn-copy-mb').textContent = '已复制 ✓';
      setTimeout(() => $('btn-copy-mb').textContent = '复制地址', 1200);
    };
    document.querySelectorAll('.folder-tab').forEach(btn => {
      btn.onclick = () => {
        document.querySelectorAll('.folder-tab').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.folder = btn.dataset.folder;
        loadEmails();
      };
    });
    $('btn-reply').onclick = () => state.activeEmail && openCompose(state.activeEmail);
    $('btn-del-email').onclick = async () => {
      if (!state.activeEmail || !confirm('确定删除这封邮件？')) return;
      await api('/api/emails/' + encodeURIComponent(state.activeEmail.id), { method: 'DELETE' });
      state.activeEmail = null;
      $('reader-view').classList.add('hidden');
      $('reader-empty').classList.remove('hidden');
      $('reader-pane').classList.remove('mobile-open');
      await loadMailboxes(true);
    };
    $('btn-mobile-back').onclick = () => $('reader-pane').classList.remove('mobile-open');

    (async function init() {
      if (!state.token) return showAuth('login');
      try {
        const me = await api('/api/auth/me');
        state.user = me.user;
        await bootstrap();
      } catch {
        showAuth('login');
      }
    })();
  </script>
</body>
</html>`;
}
