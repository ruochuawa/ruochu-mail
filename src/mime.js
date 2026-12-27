// Lightweight zero-dependency MIME email parser for Cloudflare Workers
// Handles RFC 2047 headers, Base64, Quoted-Printable, UTF-8/GBK, and multipart/*

function decodeBytes(bytes, charset = 'utf-8') {
  const norm = (charset || 'utf-8').toLowerCase().trim().replace(/^["']|["']$/g, '');
  const label = norm === 'gb2312' || norm === 'gbk' || norm === 'gb18030' ? 'gb18030' : norm;
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

function base64ToBytes(b64) {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function qpToBytes(str, isHeader = false) {
  const s = (isHeader ? str.replace(/_/g, ' ') : str).replace(/=\r?\n/g, '');
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
      out.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(s.charCodeAt(i) & 0xff);
    }
  }
  return new Uint8Array(out);
}

export function decodeMimeWord(str) {
  if (!str) return '';
  // Join adjacent encoded-words separated only by whitespace
  const joined = str.replace(/\?=\s+=\?/g, '?==?');
  return joined.replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (_, charset, enc, text) => {
    try {
      const bytes = enc.toUpperCase() === 'B' ? base64ToBytes(text) : qpToBytes(text, true);
      return decodeBytes(bytes, charset);
    } catch {
      return text;
    }
  });
}

function parseHeaders(headerBlock) {
  const headers = {};
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (!headers[key]) headers[key] = val;
  }
  return headers;
}

function getParam(headerVal, paramName) {
  if (!headerVal) return '';
  const re = new RegExp(`${paramName}\\s*=\\s*(?:"([^"]+)"|([^;\\s]+))`, 'i');
  const m = headerVal.match(re);
  return m ? (m[1] || m[2] || '').trim() : '';
}

function decodeBody(rawBody, transferEncoding, charset) {
  const enc = (transferEncoding || '').toLowerCase().trim();
  if (enc === 'base64') {
    try {
      return decodeBytes(base64ToBytes(rawBody), charset);
    } catch {
      return rawBody;
    }
  }
  if (enc === 'quoted-printable') {
    return decodeBytes(qpToBytes(rawBody, false), charset);
  }
  const bytes = new Uint8Array(rawBody.length);
  for (let i = 0; i < rawBody.length; i++) bytes[i] = rawBody.charCodeAt(i) & 0xff;
  return decodeBytes(bytes, charset);
}

function extractParts(raw, result) {
  const sepIdx = raw.search(/\r?\n\r?\n/);
  if (sepIdx === -1) return;
  const headerBlock = raw.slice(0, sepIdx);
  const body = raw.slice(sepIdx).replace(/^\r?\n\r?\n/, '');
  const headers = parseHeaders(headerBlock);
  const ct = (headers['content-type'] || 'text/plain; charset=utf-8').toLowerCase();
  const cte = headers['content-transfer-encoding'] || '';
  const charset = getParam(headers['content-type'], 'charset') || 'utf-8';

  if (ct.startsWith('multipart/')) {
    const boundary = getParam(headers['content-type'], 'boundary');
    if (!boundary) return;
    const escaped = boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const segments = body.split(new RegExp(`--${escaped}(?:--)?\\r?\\n?`));
    for (let i = 1; i < segments.length; i++) {
      const seg = segments[i].trim();
      if (!seg || seg === '--') continue;
      extractParts(seg, result);
    }
    return;
  }

  const disp = (headers['content-disposition'] || '').toLowerCase();
  if (disp.startsWith('attachment')) return;

  if (ct.startsWith('text/html') && !result.html) {
    result.html = decodeBody(body, cte, charset);
  } else if (ct.startsWith('text/plain') && !result.text) {
    result.text = decodeBody(body, cte, charset);
  }
}

export function parseRawEmail(rawText) {
  const sepIdx = rawText.search(/\r?\n\r?\n/);
  const headerBlock = sepIdx === -1 ? rawText : rawText.slice(0, sepIdx);
  const headers = parseHeaders(headerBlock);

  const result = {
    subject: decodeMimeWord(headers['subject'] || '') || '(无主题)',
    from: decodeMimeWord(headers['from'] || ''),
    to: decodeMimeWord(headers['to'] || ''),
    text: '',
    html: '',
  };

  extractParts(rawText, result);

  if (!result.text && !result.html && sepIdx !== -1) {
    result.text = rawText.slice(sepIdx).replace(/^\r?\n\r?\n/, '').trim();
  }
  return result;
}
