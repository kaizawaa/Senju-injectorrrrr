// ================================================================
// ICY PANEL — Cloudflare Workers Edition
// Database: Cloudflare D1 (SQLite)
// No PHP, no hosting needed — runs on workers.dev
// ================================================================

const SESSION_TTL = 86400; // 24h in seconds
const COOKIE_NAME = "icy_sess";

// ── Minimal bcrypt-compatible password check via Web Crypto ──────
// We use SHA-256 hashing for new passwords (Workers can't run bcrypt)
// Legacy bcrypt hashes from PHP are verified via /api/login separately
async function hashPassword(plain) {
  const enc = new TextEncoder().encode(plain + "icy_salt_2024");
  const buf = await crypto.subtle.digest("SHA-256", enc);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function verifyPassword(plain, stored) {
  // Support both our SHA-256 hashes and simple plain (for migration)
  const h = await hashPassword(plain);
  if (h === stored) return true;
  // Fallback: plain text match (for initial setup)
  if (plain === stored) return true;
  return false;
}

// ── Session helpers (stored in D1 KV-style via sessions table) ───
function parseCookies(req) {
  const hdr = req.headers.get("Cookie") || "";
  return Object.fromEntries(hdr.split(";").map(c => c.trim().split("=").map(decodeURIComponent)));
}

function makeSessionId() {
  const arr = new Uint8Array(32);
  crypto.getRandomValues(arr);
  return Array.from(arr).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function getSession(env, req) {
  const cookies = parseCookies(req);
  const sid = cookies[COOKIE_NAME];
  if (!sid) return null;
  try {
    const row = await env.DB.prepare(
      "SELECT * FROM sessions WHERE id=? AND expires_at > datetime('now')"
    ).bind(sid).first();
    if (!row) return null;
    return JSON.parse(row.data);
  } catch { return null; }
}

async function createSession(env, data) {
  const sid = makeSessionId();
  const expires = new Date(Date.now() + SESSION_TTL * 1000).toISOString().replace("T", " ").split(".")[0];
  await env.DB.prepare(
    "INSERT OR REPLACE INTO sessions (id, data, expires_at) VALUES (?,?,?)"
  ).bind(sid, JSON.stringify(data), expires).run();
  return sid;
}

async function destroySession(env, req) {
  const cookies = parseCookies(req);
  const sid = cookies[COOKIE_NAME];
  if (sid) await env.DB.prepare("DELETE FROM sessions WHERE id=?").bind(sid).run();
}

// ── Routing helper ───────────────────────────────────────────────
function route(method, path, handler) { return { method, path, handler }; }

function matchRoute(routes, method, path) {
  for (const r of routes) {
    if (r.method !== method && r.method !== "*") continue;
    if (r.path instanceof RegExp) {
      const m = path.match(r.path);
      if (m) return { handler: r.handler, params: m };
    } else if (r.path === path) {
      return { handler: r.handler, params: {} };
    }
  }
  return null;
}

// ── Response helpers ─────────────────────────────────────────────
function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extra },
  });
}

function html(body, status = 200, extra = {}) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html;charset=UTF-8", ...extra },
  });
}

function redirect(loc, sid = null) {
  const headers = { Location: loc };
  if (sid) {
    headers["Set-Cookie"] = `${COOKIE_NAME}=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL}`;
  }
  return new Response(null, { status: 302, headers });
}

function clearCookie() {
  return { "Set-Cookie": `${COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0` };
}

// ── Random key generator ─────────────────────────────────────────
function genKey(prefix = "", length = 16) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  const key = Array.from(arr).map(b => chars[b % chars.length]).join("");
  return prefix ? `${prefix}-${key}` : key;
}

// ── Ensure sessions table exists ─────────────────────────────────
async function ensureSessions(env) {
  await env.DB.prepare(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )
  `).run();
}

// ================================================================
// HTML TEMPLATES
// ================================================================

const CSS = `
<style>
*{margin:0;padding:0;box-sizing:border-box}
:root{
  --bg:#0a0a0f;--card:#12121e;--card2:#1a1a2e;--border:#2a2a44;
  --accent:#6c63ff;--accent2:#00e5ff;--green:#00ff9d;--red:#ff2d55;
  --gold:#ffd700;--text:#eeeeff;--muted:#8888aa;--white:#fff;
}
body{background:var(--bg);color:var(--text);font-family:'Segoe UI',sans-serif;min-height:100vh}
a{color:var(--accent2);text-decoration:none}
a:hover{text-decoration:underline}
input,select,textarea{
  background:var(--card2);border:1px solid var(--border);color:var(--text);
  padding:8px 12px;border-radius:8px;font-size:13px;outline:none;width:100%;
  transition:border .2s;
}
input:focus,select:focus{border-color:var(--accent)}
button,.btn{
  background:var(--accent);color:#fff;border:none;padding:8px 18px;
  border-radius:8px;cursor:pointer;font-size:13px;font-weight:600;
  transition:opacity .2s,transform .1s;display:inline-flex;align-items:center;gap:6px;
}
button:hover,.btn:hover{opacity:.85}
button:active{transform:scale(.97)}
.btn-green{background:var(--green);color:#000}
.btn-red{background:var(--red)}
.btn-gold{background:var(--gold);color:#000}
.btn-outline{background:transparent;border:1px solid var(--accent);color:var(--accent)}
.btn-sm{padding:5px 12px;font-size:12px;border-radius:6px}
table{width:100%;border-collapse:collapse;font-size:13px}
th{background:var(--card2);color:var(--muted);font-weight:600;padding:10px 14px;text-align:left;border-bottom:1px solid var(--border)}
td{padding:9px 14px;border-bottom:1px solid var(--border);vertical-align:middle}
tr:hover td{background:rgba(108,99,255,.06)}
.card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:20px;margin-bottom:16px}
.card-title{font-size:15px;font-weight:700;margin-bottom:14px;color:var(--white);display:flex;align-items:center;gap:8px}
.badge{padding:3px 10px;border-radius:20px;font-size:11px;font-weight:700;display:inline-block}
.badge-green{background:rgba(0,255,157,.15);color:var(--green)}
.badge-red{background:rgba(255,45,85,.15);color:var(--red)}
.badge-blue{background:rgba(0,229,255,.15);color:var(--accent2)}
.badge-gold{background:rgba(255,215,0,.15);color:var(--gold)}
.badge-gray{background:rgba(136,136,170,.15);color:var(--muted)}
.stat-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:16px}
.stat-box{background:var(--card2);border:1px solid var(--border);border-radius:12px;padding:16px 20px}
.stat-val{font-size:28px;font-weight:800;color:var(--accent)}
.stat-lbl{font-size:11px;color:var(--muted);margin-top:2px}
.sidebar{width:220px;background:var(--card);border-right:1px solid var(--border);min-height:100vh;padding:0;flex-shrink:0}
.sidebar-brand{padding:22px 20px 16px;border-bottom:1px solid var(--border)}
.sidebar-brand h2{font-size:17px;font-weight:800;color:var(--white)}
.sidebar-brand p{font-size:11px;color:var(--muted);margin-top:2px}
.nav-section{padding:10px 12px 4px;font-size:10px;color:var(--muted);text-transform:uppercase;font-weight:700;letter-spacing:.08em}
.nav-item{display:flex;align-items:center;gap:10px;padding:9px 16px;color:var(--muted);font-size:13px;font-weight:500;cursor:pointer;border-radius:8px;margin:2px 8px;transition:all .15s}
.nav-item:hover,.nav-item.active{background:rgba(108,99,255,.15);color:var(--accent);text-decoration:none}
.nav-item.active{color:var(--accent);font-weight:700}
.layout{display:flex;min-height:100vh}
.main{flex:1;padding:24px 28px;overflow-x:auto}
.topbar{display:flex;align-items:center;justify-content:space-between;margin-bottom:24px}
.topbar h1{font-size:20px;font-weight:800;color:var(--white)}
.topbar-right{display:flex;align-items:center;gap:12px}
.user-chip{background:var(--card2);border:1px solid var(--border);border-radius:20px;padding:6px 14px;font-size:12px;color:var(--text);display:flex;align-items:center;gap:7px}
.form-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.form-group{margin-bottom:12px}
.form-group label{display:block;font-size:12px;color:var(--muted);margin-bottom:5px;font-weight:600}
.modal-overlay{display:none;position:fixed;inset:0;background:rgba(0,0,0,.7);z-index:999;align-items:center;justify-content:center}
.modal-overlay.open{display:flex}
.modal{background:var(--card);border:1px solid var(--border);border-radius:16px;padding:28px;width:480px;max-width:95vw;max-height:90vh;overflow-y:auto}
.modal-title{font-size:16px;font-weight:800;color:var(--white);margin-bottom:18px}
.alert{padding:10px 14px;border-radius:8px;font-size:13px;margin-bottom:12px}
.alert-red{background:rgba(255,45,85,.12);border:1px solid rgba(255,45,85,.3);color:var(--red)}
.alert-green{background:rgba(0,255,157,.1);border:1px solid rgba(0,255,157,.25);color:var(--green)}
.alert-blue{background:rgba(0,229,255,.1);border:1px solid rgba(0,229,255,.25);color:var(--accent2)}
.toggle-switch{position:relative;display:inline-block;width:46px;height:24px}
.toggle-switch input{opacity:0;width:0;height:0}
.toggle-slider{position:absolute;cursor:pointer;inset:0;background:var(--border);border-radius:24px;transition:.3s}
.toggle-slider:before{content:"";position:absolute;height:18px;width:18px;left:3px;bottom:3px;background:#fff;border-radius:50%;transition:.3s}
.toggle-switch input:checked+.toggle-slider{background:var(--green)}
.toggle-switch input:checked+.toggle-slider:before{transform:translateX(22px)}
.search-bar{position:relative}
.search-bar input{padding-left:34px}
.search-bar::before{content:"🔍";position:absolute;left:10px;top:50%;transform:translateY(-50%);font-size:13px;pointer-events:none}
.pagination{display:flex;gap:6px;align-items:center;margin-top:14px}
.page-btn{background:var(--card2);border:1px solid var(--border);color:var(--text);padding:5px 12px;border-radius:6px;cursor:pointer;font-size:12px;transition:all .15s}
.page-btn:hover,.page-btn.active{background:var(--accent);color:#fff;border-color:var(--accent)}
.login-wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;background:var(--bg)}
.login-box{background:var(--card);border:1px solid var(--border);border-radius:18px;padding:36px;width:380px;max-width:95vw}
.login-logo{text-align:center;margin-bottom:24px}
.login-logo h1{font-size:24px;font-weight:900;color:var(--white)}
.login-logo p{color:var(--muted);font-size:12px;margin-top:4px}
.copy-btn{background:var(--card2);border:1px solid var(--border);color:var(--muted);padding:3px 8px;border-radius:5px;cursor:pointer;font-size:11px}
.copy-btn:hover{color:var(--accent2)}
.key-cell{font-family:monospace;font-size:12px;color:var(--accent2)}
.feature-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.feature-item{background:var(--card2);border:1px solid var(--border);border-radius:10px;padding:14px;display:flex;align-items:center;justify-content:space-between}
.feature-name{font-size:13px;font-weight:600;color:var(--text)}
@media(max-width:700px){
  .sidebar{display:none}
  .form-row{grid-template-columns:1fr}
  .main{padding:14px}
  .stat-grid{grid-template-columns:1fr 1fr}
}
</style>`;

const JS = `
<script>
function $(s){return document.querySelector(s)}
function $$(s){return [...document.querySelectorAll(s)]}

function showModal(id){document.getElementById(id).classList.add('open')}
function hideModal(id){document.getElementById(id).classList.remove('open')}

document.addEventListener('click',e=>{
  if(e.target.classList.contains('modal-overlay'))e.target.classList.remove('open')
})

function copyText(text,btn){
  navigator.clipboard.writeText(text).then(()=>{
    const orig=btn.textContent; btn.textContent='✓ Copied!';
    setTimeout(()=>btn.textContent=orig,1500)
  })
}

function tableSearch(inputId, tableId){
  const q=document.getElementById(inputId).value.toLowerCase()
  document.querySelectorAll('#'+tableId+' tbody tr').forEach(r=>{
    r.style.display=r.textContent.toLowerCase().includes(q)?'':'none'
  })
}

async function apiPost(url, data){
  const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  return r.json()
}
async function apiGet(url){
  const r=await fetch(url)
  return r.json()
}

function toast(msg, type='success'){
  const t=document.createElement('div')
  t.style.cssText='position:fixed;bottom:24px;right:24px;z-index:9999;padding:12px 20px;border-radius:10px;font-size:13px;font-weight:600;color:#fff;'
  t.style.background=type==='error'?'#ff2d55':type==='info'?'#6c63ff':'#00cc7a'
  t.textContent=msg
  document.body.appendChild(t)
  setTimeout(()=>t.remove(),3000)
}

function confirmDo(msg, fn){
  if(confirm(msg)) fn()
}
</script>`;

function page(title, body, session, activePage = "") {
  const levelBadge = session?.level === 1
    ? `<span class="badge badge-gold">Owner</span>`
    : session?.level === 2
    ? `<span class="badge badge-blue">Reseller</span>`
    : `<span class="badge badge-green">User</span>`;

  const isOwner = session?.level === 1;
  const isReseller = session?.level <= 2;

  const navItems = [
    { href: "/dashboard", icon: "📊", label: "Dashboard", key: "dashboard", show: true },
    { href: "/keys", icon: "🔑", label: "Key Manager", key: "keys", show: true },
    { href: "/keygen", icon: "⚡", label: "Key Generator", key: "keygen", show: isReseller },
    { href: "/users", icon: "👥", label: "Users", key: "users", show: isOwner },
    { href: "/features", icon: "🎮", label: "Features", key: "features", show: isOwner },
    { href: "/maintenance", icon: "🔧", label: "Maintenance", key: "maintenance", show: isOwner },
    { href: "/history", icon: "📋", label: "History", key: "history", show: isReseller },
    { href: "/referrals", icon: "🎯", label: "Referrals", key: "referrals", show: isReseller },
    { href: "/visitors", icon: "👁", label: "Visitors", key: "visitors", show: isOwner },
    { href: "/settings", icon: "⚙️", label: "Settings", key: "settings", show: true },
  ];

  const nav = navItems.filter(n => n.show).map(n => `
    <a href="${n.href}" class="nav-item ${activePage === n.key ? "active" : ""}">
      <span>${n.icon}</span>${n.label}
    </a>`).join("");

  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — Icy Panel</title>
${CSS}
</head><body>
<div class="layout">
  <aside class="sidebar">
    <div class="sidebar-brand">
      <h2>❄️ Icy Panel</h2>
      <p>Game Key Management</p>
    </div>
    <div style="padding:10px 8px 0">
      <div class="nav-section">Navigation</div>
      ${nav}
      <div class="nav-section" style="margin-top:12px">Account</div>
      <a href="/logout" class="nav-item" style="color:var(--red)">
        <span>🚪</span>Logout
      </a>
    </div>
  </aside>
  <main class="main">
    <div class="topbar">
      <h1>${title}</h1>
      <div class="topbar-right">
        <div class="user-chip">👤 ${session?.username || "—"} ${levelBadge}</div>
      </div>
    </div>
    ${body}
  </main>
</div>
${JS}
</body></html>`;
}

// ── Login Page ───────────────────────────────────────────────────
function loginPage(error = "") {
  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Login — Icy Panel</title>
${CSS}
</head><body>
<div class="login-wrap">
  <div class="login-box">
    <div class="login-logo">
      <h1>❄️ Icy Panel</h1>
      <p>Game Key Management System</p>
    </div>
    ${error ? `<div class="alert alert-red">${error}</div>` : ""}
    <form method="POST" action="/login">
      <div class="form-group">
        <label>Username</label>
        <input name="username" placeholder="Enter username" required autocomplete="username">
      </div>
      <div class="form-group">
        <label>Password</label>
        <input name="password" type="password" placeholder="Enter password" required autocomplete="current-password">
      </div>
      <button type="submit" style="width:100%;padding:12px;font-size:14px;margin-top:6px">
        🔐 Login
      </button>
    </form>
  </div>
</div>
${JS}
</body></html>`;
}

// ── Dashboard ────────────────────────────────────────────────────
async function dashboardPage(env, session) {
  const [keyRows, userRows, histRows, onoffRow, modRow, featRow] = await Promise.all([
    env.DB.prepare("SELECT COUNT(*) as c FROM keys_code").first(),
    env.DB.prepare("SELECT COUNT(*) as c FROM users").first(),
    env.DB.prepare("SELECT COUNT(*) as c FROM history").first(),
    env.DB.prepare("SELECT * FROM onoff WHERE id=1").first(),
    env.DB.prepare("SELECT * FROM modname WHERE id=1").first(),
    env.DB.prepare("SELECT * FROM Feature WHERE id=1").first(),
  ]);

  const totalKeys = keyRows?.c || 0;
  const totalUsers = userRows?.c || 0;
  const totalHistory = histRows?.c || 0;
  const sysOn = onoffRow?.status === "on";
  const modname = modRow?.modname || "Icy Panel";

  // Recent keys
  const recent = await env.DB.prepare(
    "SELECT * FROM keys_code ORDER BY created_at DESC LIMIT 5"
  ).all();

  const activeKeys = await env.DB.prepare(
    "SELECT COUNT(*) as c FROM keys_code WHERE status=1"
  ).first();

  const recentRows = (recent.results || []).map(k => `
    <tr>
      <td class="key-cell">${k.user_key}</td>
      <td><span class="badge badge-blue">${k.game}</span></td>
      <td>${k.duration ? k.duration + "d" : "∞"}</td>
      <td>${k.expired_date ? k.expired_date.split(" ")[0] : "Never"}</td>
      <td><span class="badge ${k.status ? "badge-green" : "badge-red"}">${k.status ? "Active" : "Disabled"}</span></td>
    </tr>`).join("");

  const featureList = featRow ? Object.entries({
    ESP: featRow.ESP, Item: featRow.Item, SilentAim: featRow.SilentAim,
    AIM: featRow.AIM, BulletTrack: featRow.BulletTrack,
    Memory: featRow.Memory, Floating: featRow.Floating, Setting: featRow.Setting
  }).map(([k, v]) => `
    <div class="feature-item">
      <span class="feature-name">${k}</span>
      <span class="badge ${v === "true" ? "badge-green" : "badge-red"}">${v === "true" ? "ON" : "OFF"}</span>
    </div>`).join("") : "";

  const body = `
    <div class="stat-grid">
      <div class="stat-box">
        <div class="stat-val">${totalKeys}</div>
        <div class="stat-lbl">Total Keys</div>
      </div>
      <div class="stat-box">
        <div class="stat-val" style="color:var(--green)">${activeKeys?.c || 0}</div>
        <div class="stat-lbl">Active Keys</div>
      </div>
      <div class="stat-box">
        <div class="stat-val" style="color:var(--accent2)">${totalUsers}</div>
        <div class="stat-lbl">Users</div>
      </div>
      <div class="stat-box">
        <div class="stat-val" style="color:var(--gold)">${totalHistory}</div>
        <div class="stat-lbl">History Logs</div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:1fr auto;gap:12px;align-items:center;margin-bottom:16px">
      <div>
        <div style="font-size:13px;color:var(--muted)">Mod Name: <strong style="color:var(--white)">${modname}</strong></div>
      </div>
      <div>
        System: <span class="badge ${sysOn ? "badge-green" : "badge-red"}">${sysOn ? "🟢 Online" : "🔴 Offline"}</span>
      </div>
    </div>

    <div class="card">
      <div class="card-title">🎮 Features Status</div>
      <div class="feature-grid">${featureList}</div>
    </div>

    <div class="card">
      <div class="card-title">🔑 Recent Keys</div>
      <table>
        <thead><tr><th>Key</th><th>Game</th><th>Duration</th><th>Expires</th><th>Status</th></tr></thead>
        <tbody>${recentRows || "<tr><td colspan='5' style='text-align:center;color:var(--muted)'>No keys yet</td></tr>"}</tbody>
      </table>
    </div>`;

  return page("Dashboard", body, session, "dashboard");
}

// ── Key Manager ──────────────────────────────────────────────────
async function keysPage(env, session, req) {
  const url = new URL(req.url);
  const page_n = parseInt(url.searchParams.get("p") || "1");
  const search = url.searchParams.get("q") || "";
  const filterGame = url.searchParams.get("game") || "";
  const perPage = 20;
  const offset = (page_n - 1) * perPage;

  let where = "WHERE 1=1";
  const binds = [];
  if (search) { where += " AND user_key LIKE ?"; binds.push(`%${search}%`); }
  if (filterGame) { where += " AND game=?"; binds.push(filterGame); }

  // Only resellers/owners see all keys; users see only their own
  if (session.level > 2) {
    where += " AND registrator=?"; binds.push(session.username);
  }

  const countRow = await env.DB.prepare(`SELECT COUNT(*) as c FROM keys_code ${where}`)
    .bind(...binds).first();
  const total = countRow?.c || 0;
  const totalPages = Math.ceil(total / perPage);

  const keys = await env.DB.prepare(
    `SELECT * FROM keys_code ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).bind(...binds, perPage, offset).all();

  const games = await env.DB.prepare("SELECT DISTINCT game FROM keys_code ORDER BY game").all();
  const gameOpts = (games.results || []).map(g => `<option value="${g.game}" ${filterGame === g.game ? "selected" : ""}>${g.game}</option>`).join("");

  const rows = (keys.results || []).map(k => {
    const isExpired = k.expired_date && new Date(k.expired_date) < new Date();
    const devCount = k.devices ? (k.devices.split(",").length) : 0;
    return `
    <tr>
      <td class="key-cell">
        ${k.user_key}
        <button class="copy-btn" onclick="copyText('${k.user_key}',this)" style="margin-left:6px">Copy</button>
      </td>
      <td><span class="badge badge-blue">${k.game}</span></td>
      <td>${k.duration ? k.duration + "d" : "∞"}</td>
      <td>${k.expired_date ? `<span style="color:${isExpired ? "var(--red)" : "var(--green)"}">${k.expired_date.split(" ")[0]}</span>` : "Never"}</td>
      <td>${devCount}/${k.max_devices || 1}</td>
      <td>${k.registrator || "—"}</td>
      <td><span class="badge ${k.status ? "badge-green" : "badge-red"}">${k.status ? "Active" : "Off"}</span></td>
      <td>
        <div style="display:flex;gap:5px">
          <button class="btn btn-sm btn-outline" onclick="editKey(${k.id_keys},'${k.user_key}','${k.game}',${k.duration || ""},${k.max_devices || 1},'${k.expired_date || ""}',${k.status})">Edit</button>
          ${session.level <= 2 ? `
          <button class="btn btn-sm" style="background:var(--red)" onclick="confirmDo('Delete key ${k.user_key}?',()=>deleteKey(${k.id_keys}))">Del</button>
          <button class="btn btn-sm btn-outline" onclick="resetDevices(${k.id_keys},'${k.user_key}')">Reset Dev</button>
          ` : ""}
        </div>
      </td>
    </tr>`;
  }).join("");

  const pagination = Array.from({ length: Math.min(totalPages, 10) }, (_, i) => i + 1).map(p =>
    `<button class="page-btn ${p === page_n ? "active" : ""}" onclick="location.href='?p=${p}&q=${search}&game=${filterGame}'">${p}</button>`
  ).join("");

  const body = `
    <div class="card">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        <div class="search-bar" style="flex:1;min-width:200px">
          <input id="srch" placeholder="Search key..." value="${search}" oninput="debounceSearch(this.value)">
        </div>
        <select onchange="applyFilter(this.value)" style="width:140px">
          <option value="">All Games</option>
          ${gameOpts}
        </select>
        ${session.level <= 2 ? `<button class="btn btn-green" onclick="showModal('addKeyModal')">+ Add Key</button>` : ""}
        ${session.level === 1 ? `<button class="btn" onclick="showModal('bulkModal')">⚡ Bulk Generate</button>` : ""}
        ${session.level === 1 ? `<button class="btn btn-gold" onclick="showModal('extendModal')">📅 Extend All</button>` : ""}
      </div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px">Showing ${(keys.results||[]).length} of ${total} keys</div>
      <div style="overflow-x:auto">
        <table>
          <thead><tr><th>Key</th><th>Game</th><th>Duration</th><th>Expires</th><th>Devices</th><th>By</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${rows || "<tr><td colspan='8' style='text-align:center;color:var(--muted);padding:24px'>No keys found</td></tr>"}</tbody>
        </table>
      </div>
      <div class="pagination">${pagination}</div>
    </div>

    <!-- Add Key Modal -->
    <div class="modal-overlay" id="addKeyModal">
      <div class="modal">
        <div class="modal-title">➕ Add New Key</div>
        <div class="form-group"><label>Game</label><input id="nGame" placeholder="e.g. MLBB, CODM, FARLIGHT"></div>
        <div class="form-group"><label>Key (blank = auto-generate)</label><input id="nKey" placeholder="Leave blank to auto-generate"></div>
        <div class="form-row">
          <div class="form-group"><label>Duration (days, 0=unlimited)</label><input id="nDur" type="number" value="30" min="0"></div>
          <div class="form-group"><label>Max Devices</label><input id="nDev" type="number" value="1" min="1"></div>
        </div>
        <div style="display:flex;gap:10px;margin-top:8px">
          <button class="btn btn-green" onclick="addKey()">✅ Create Key</button>
          <button class="btn btn-outline" onclick="hideModal('addKeyModal')">Cancel</button>
        </div>
      </div>
    </div>

    <!-- Edit Key Modal -->
    <div class="modal-overlay" id="editKeyModal">
      <div class="modal">
        <div class="modal-title">✏️ Edit Key</div>
        <input type="hidden" id="eId">
        <div class="form-group"><label>Key</label><input id="eKey" readonly style="opacity:.6"></div>
        <div class="form-group"><label>Game</label><input id="eGame"></div>
        <div class="form-row">
          <div class="form-group"><label>Duration (days)</label><input id="eDur" type="number"></div>
          <div class="form-group"><label>Max Devices</label><input id="eDev" type="number"></div>
        </div>
        <div class="form-group"><label>Expiry Date</label><input id="eExpiry" type="date"></div>
        <div class="form-group">
          <label>Status</label>
          <select id="eStatus"><option value="1">Active</option><option value="0">Disabled</option></select>
        </div>
        <div style="display:flex;gap:10px;margin-top:8px">
          <button class="btn" onclick="saveKey()">💾 Save</button>
          <button class="btn btn-outline" onclick="hideModal('editKeyModal')">Cancel</button>
        </div>
      </div>
    </div>

    <!-- Bulk Generate Modal -->
    <div class="modal-overlay" id="bulkModal">
      <div class="modal">
        <div class="modal-title">⚡ Bulk Generate Keys</div>
        <div class="form-group"><label>Game</label><input id="bGame" placeholder="e.g. MLBB"></div>
        <div class="form-row">
          <div class="form-group"><label>Count</label><input id="bCount" type="number" value="10" min="1" max="100"></div>
          <div class="form-group"><label>Duration (days)</label><input id="bDur" type="number" value="30"></div>
        </div>
        <div class="form-group"><label>Max Devices per Key</label><input id="bDev" type="number" value="1" min="1"></div>
        <div style="display:flex;gap:10px;margin-top:8px">
          <button class="btn btn-green" onclick="bulkGen()">⚡ Generate</button>
          <button class="btn btn-outline" onclick="hideModal('bulkModal')">Cancel</button>
        </div>
        <div id="bulkResult" style="margin-top:14px;display:none">
          <div class="alert alert-green" id="bulkMsg"></div>
          <textarea id="bulkKeys" rows="8" style="font-family:monospace;font-size:11px;margin-top:8px" readonly></textarea>
          <button class="btn btn-outline" onclick="copyText(document.getElementById('bulkKeys').value,this)" style="margin-top:8px">Copy All</button>
        </div>
      </div>
    </div>

    <!-- Extend All Modal -->
    <div class="modal-overlay" id="extendModal">
      <div class="modal">
        <div class="modal-title">📅 Extend Key Durations</div>
        <div class="form-group"><label>Add Days</label><input id="extDays" type="number" value="30" min="1"></div>
        <div class="form-group"><label>Game (blank = all)</label><input id="extGame" placeholder="All games"></div>
        <div class="form-group">
          <label>Which keys</label>
          <select id="extType">
            <option value="all">All Keys</option>
            <option value="keygen">Keygen only</option>
            <option value="not_keygen">Non-Keygen only</option>
          </select>
        </div>
        <div style="display:flex;gap:10px;margin-top:8px">
          <button class="btn btn-gold" onclick="extendKeys()">📅 Extend</button>
          <button class="btn btn-outline" onclick="hideModal('extendModal')">Cancel</button>
        </div>
      </div>
    </div>

    <script>
    let debounceTimer;
    function debounceSearch(v){
      clearTimeout(debounceTimer);
      debounceTimer=setTimeout(()=>location.href='?p=1&q='+encodeURIComponent(v)+'&game=${filterGame}',400)
    }
    function applyFilter(g){location.href='?p=1&q=${search}&game='+encodeURIComponent(g)}

    async function addKey(){
      const r=await apiPost('/api/keys/create',{
        game:$('#nGame').value.trim(),
        user_key:$('#nKey').value.trim()||null,
        duration:parseInt($('#nDur').value)||null,
        max_devices:parseInt($('#nDev').value)||1,
      })
      if(r.ok){toast('Key created ✅');setTimeout(()=>location.reload(),700)}
      else toast(r.error||'Failed','error')
    }

    function editKey(id,key,game,dur,dev,expiry,status){
      $('#eId').value=id; $('#eKey').value=key; $('#eGame').value=game;
      $('#eDur').value=dur||''; $('#eDev').value=dev||1;
      $('#eExpiry').value=expiry?expiry.split(' ')[0]:'';
      $('#eStatus').value=status;
      showModal('editKeyModal')
    }

    async function saveKey(){
      const r=await apiPost('/api/keys/update',{
        id:parseInt($('#eId').value),
        game:$('#eGame').value.trim(),
        duration:parseInt($('#eDur').value)||null,
        max_devices:parseInt($('#eDev').value)||1,
        expired_date:$('#eExpiry').value||null,
        status:parseInt($('#eStatus').value),
      })
      if(r.ok){toast('Key updated ✅');setTimeout(()=>location.reload(),700)}
      else toast(r.error||'Failed','error')
    }

    async function deleteKey(id){
      const r=await apiPost('/api/keys/delete',{id})
      if(r.ok){toast('Key deleted');setTimeout(()=>location.reload(),700)}
      else toast(r.error||'Failed','error')
    }

    async function resetDevices(id,key){
      if(!confirm('Reset device lock for key: '+key+'?'))return
      const r=await apiPost('/api/keys/reset-devices',{id})
      if(r.ok){toast('Devices reset ✅');setTimeout(()=>location.reload(),700)}
      else toast(r.error||'Failed','error')
    }

    async function bulkGen(){
      const r=await apiPost('/api/keys/bulk',{
        game:$('#bGame').value.trim(),
        count:parseInt($('#bCount').value)||10,
        duration:parseInt($('#bDur').value)||30,
        max_devices:parseInt($('#bDev').value)||1,
      })
      if(r.ok&&r.keys){
        $('#bulkMsg').textContent='Generated '+r.keys.length+' keys!'
        $('#bulkKeys').value=r.keys.join('\\n')
        $('#bulkResult').style.display='block'
        toast('Bulk generated ✅')
      } else toast(r.error||'Failed','error')
    }

    async function extendKeys(){
      const r=await apiPost('/api/keys/extend',{
        days:parseInt($('#extDays').value)||30,
        game:$('#extGame').value.trim()||null,
        type:$('#extType').value,
      })
      if(r.ok){toast(r.updated+' keys extended ✅');hideModal('extendModal');setTimeout(()=>location.reload(),800)}
      else toast(r.error||'Failed','error')
    }
    </script>`;

  return page("Key Manager 🔑", body, session, "keys");
}

// ── Key Generator (Keygen) ───────────────────────────────────────
async function keygenPage(env, session) {
  const games = await env.DB.prepare("SELECT DISTINCT game FROM keys_code ORDER BY game").all();
  const gameOpts = (games.results || []).map(g => `<option value="${g.game}">${g.game}</option>`).join("");

  const body = `
    <div class="card">
      <div class="card-title">⚡ Key Generator</div>
      <div class="form-row">
        <div class="form-group">
          <label>Game</label>
          <select id="kgGame">
            <option value="">-- Select Game --</option>
            ${gameOpts}
            <option value="__custom">Custom...</option>
          </select>
        </div>
        <div class="form-group">
          <label>Custom Game Name</label>
          <input id="kgCustomGame" placeholder="Enter game name" style="display:none">
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>Duration (days, 0 = unlimited)</label>
          <input id="kgDur" type="number" value="30" min="0">
        </div>
        <div class="form-group">
          <label>Max Devices</label>
          <input id="kgDev" type="number" value="1" min="1">
        </div>
      </div>
      <div class="form-group">
        <label>Custom Key (optional)</label>
        <input id="kgKey" placeholder="Leave blank to auto-generate">
      </div>
      <button class="btn btn-green" onclick="generateKey()">⚡ Generate Key</button>
    </div>

    <div id="genResult" style="display:none" class="card">
      <div class="card-title" style="color:var(--green)">✅ Key Generated!</div>
      <div style="display:flex;align-items:center;gap:10px">
        <code id="genKeyVal" style="background:var(--card2);padding:10px 16px;border-radius:8px;font-size:14px;color:var(--accent2);flex:1"></code>
        <button class="btn btn-outline" onclick="copyText(document.getElementById('genKeyVal').textContent,this)">Copy</button>
      </div>
      <div id="genInfo" style="font-size:12px;color:var(--muted);margin-top:8px"></div>
    </div>

    <script>
    $('#kgGame').addEventListener('change',function(){
      const cust=document.getElementById('kgCustomGame')
      cust.style.display=this.value==='__custom'?'block':'none'
    })

    async function generateKey(){
      let game=$('#kgGame').value
      if(game==='__custom') game=$('#kgCustomGame').value.trim()
      if(!game){toast('Select a game','error');return}
      const r=await apiPost('/api/keys/create',{
        game,
        user_key:$('#kgKey').value.trim()||null,
        duration:parseInt($('#kgDur').value)||null,
        max_devices:parseInt($('#kgDev').value)||1,
        via:'keygen',
      })
      if(r.ok&&r.key){
        document.getElementById('genKeyVal').textContent=r.key.user_key
        document.getElementById('genInfo').textContent='Game: '+r.key.game+' | Duration: '+(r.key.duration?r.key.duration+'d':'Unlimited')+' | Expires: '+(r.key.expired_date||'Never')
        document.getElementById('genResult').style.display='block'
        toast('Key generated ✅')
      } else toast(r.error||'Failed','error')
    }
    </script>`;

  return page("Key Generator ⚡", body, session, "keygen");
}

// ── Users Page ───────────────────────────────────────────────────
async function usersPage(env, session) {
  const users = await env.DB.prepare("SELECT * FROM users ORDER BY id_users DESC").all();
  const LEVEL_NAMES = { 1: "Owner", 2: "Reseller", 3: "User" };
  const LEVEL_BADGES = { 1: "badge-gold", 2: "badge-blue", 3: "badge-green" };

  const rows = (users.results || []).map(u => `
    <tr>
      <td>${u.id_users}</td>
      <td><strong>${u.fullname || u.username}</strong></td>
      <td>${u.username}</td>
      <td><span class="badge ${LEVEL_BADGES[u.level] || "badge-gray"}">${LEVEL_NAMES[u.level] || "User"}</span></td>
      <td>${(u.saldo || 0).toLocaleString()}</td>
      <td><span class="badge ${u.status ? "badge-green" : "badge-red"}">${u.status ? "Active" : "Disabled"}</span></td>
      <td>${u.expiration_date ? u.expiration_date.split(" ")[0] : "—"}</td>
      <td>
        <div style="display:flex;gap:5px">
          <button class="btn btn-sm btn-outline" onclick="editUser(${u.id_users},'${u.username}','${u.fullname || ""}',${u.level},${u.saldo||0},${u.status})">Edit</button>
          ${u.id_users !== session.id ? `<button class="btn btn-sm" style="background:var(--red)" onclick="confirmDo('Delete user ${u.username}?',()=>deleteUser(${u.id_users}))">Del</button>` : ""}
        </div>
      </td>
    </tr>`).join("");

  const body = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <span style="color:var(--muted);font-size:13px">${users.results?.length || 0} users total</span>
        <button class="btn btn-green" onclick="showModal('addUserModal')">+ Add User</button>
      </div>
      <div style="overflow-x:auto">
        <table>
          <thead><tr><th>#</th><th>Name</th><th>Username</th><th>Level</th><th>Saldo</th><th>Status</th><th>Expires</th><th>Actions</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>

    <!-- Add User Modal -->
    <div class="modal-overlay" id="addUserModal">
      <div class="modal">
        <div class="modal-title">➕ Add User</div>
        <div class="form-row">
          <div class="form-group"><label>Full Name</label><input id="nuFull" placeholder="Full name"></div>
          <div class="form-group"><label>Username</label><input id="nuUser" placeholder="username"></div>
        </div>
        <div class="form-group"><label>Password</label><input id="nuPass" type="password" placeholder="Password"></div>
        <div class="form-row">
          <div class="form-group">
            <label>Level</label>
            <select id="nuLevel">
              <option value="3">User (3)</option>
              <option value="2">Reseller (2)</option>
              <option value="1">Owner (1)</option>
            </select>
          </div>
          <div class="form-group"><label>Saldo</label><input id="nuSaldo" type="number" value="0"></div>
        </div>
        <div style="display:flex;gap:10px;margin-top:8px">
          <button class="btn btn-green" onclick="addUser()">✅ Create</button>
          <button class="btn btn-outline" onclick="hideModal('addUserModal')">Cancel</button>
        </div>
      </div>
    </div>

    <!-- Edit User Modal -->
    <div class="modal-overlay" id="editUserModal">
      <div class="modal">
        <div class="modal-title">✏️ Edit User</div>
        <input type="hidden" id="euId">
        <div class="form-row">
          <div class="form-group"><label>Full Name</label><input id="euFull"></div>
          <div class="form-group"><label>Username</label><input id="euUser" readonly style="opacity:.6"></div>
        </div>
        <div class="form-group"><label>New Password (blank = no change)</label><input id="euPass" type="password" placeholder="Leave blank to keep"></div>
        <div class="form-row">
          <div class="form-group">
            <label>Level</label>
            <select id="euLevel">
              <option value="3">User (3)</option>
              <option value="2">Reseller (2)</option>
              <option value="1">Owner (1)</option>
            </select>
          </div>
          <div class="form-group"><label>Saldo</label><input id="euSaldo" type="number"></div>
        </div>
        <div class="form-group">
          <label>Status</label>
          <select id="euStatus"><option value="1">Active</option><option value="0">Disabled</option></select>
        </div>
        <div style="display:flex;gap:10px;margin-top:8px">
          <button class="btn" onclick="saveUser()">💾 Save</button>
          <button class="btn btn-outline" onclick="hideModal('editUserModal')">Cancel</button>
        </div>
      </div>
    </div>

    <script>
    async function addUser(){
      const r=await apiPost('/api/users/create',{
        fullname:$('#nuFull').value.trim(),
        username:$('#nuUser').value.trim(),
        password:$('#nuPass').value,
        level:parseInt($('#nuLevel').value),
        saldo:parseInt($('#nuSaldo').value)||0,
      })
      if(r.ok){toast('User created ✅');setTimeout(()=>location.reload(),700)}
      else toast(r.error||'Failed','error')
    }
    function editUser(id,uname,full,level,saldo,status){
      $('#euId').value=id; $('#euUser').value=uname; $('#euFull').value=full;
      $('#euLevel').value=level; $('#euSaldo').value=saldo; $('#euStatus').value=status;
      showModal('editUserModal')
    }
    async function saveUser(){
      const data={id:parseInt($('#euId').value),fullname:$('#euFull').value.trim(),level:parseInt($('#euLevel').value),saldo:parseInt($('#euSaldo').value)||0,status:parseInt($('#euStatus').value)}
      if($('#euPass').value) data.password=$('#euPass').value
      const r=await apiPost('/api/users/update',data)
      if(r.ok){toast('User updated ✅');setTimeout(()=>location.reload(),700)}
      else toast(r.error||'Failed','error')
    }
    async function deleteUser(id){
      const r=await apiPost('/api/users/delete',{id})
      if(r.ok){toast('User deleted');setTimeout(()=>location.reload(),700)}
      else toast(r.error||'Failed','error')
    }
    </script>`;

  return page("Users 👥", body, session, "users");
}

// ── Features Page ────────────────────────────────────────────────
async function featuresPage(env, session) {
  const feat = await env.DB.prepare("SELECT * FROM Feature WHERE id=1").first();
  const fields = ["ESP", "Item", "SilentAim", "AIM", "BulletTrack", "Memory", "Floating", "Setting"];

  const items = fields.map(f => {
    const on = feat?.[f] === "true";
    return `
    <div class="feature-item" style="padding:16px">
      <div>
        <div class="feature-name" style="font-size:14px">${f}</div>
        <div style="font-size:11px;color:var(--muted);margin-top:2px">${on ? "Enabled" : "Disabled"}</div>
      </div>
      <label class="toggle-switch">
        <input type="checkbox" id="feat_${f}" ${on ? "checked" : ""} onchange="toggleFeature('${f}',this.checked)">
        <span class="toggle-slider"></span>
      </label>
    </div>`;
  }).join("");

  const body = `
    <div class="card">
      <div class="card-title">🎮 Game Features Control</div>
      <p style="font-size:12px;color:var(--muted);margin-bottom:16px">Toggle features that are available in the game mod. Changes apply immediately.</p>
      <div class="feature-grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">${items}</div>
      <div style="margin-top:16px;display:flex;gap:10px">
        <button class="btn btn-green" onclick="setAll(true)">✅ Enable All</button>
        <button class="btn btn-red" onclick="setAll(false)">❌ Disable All</button>
      </div>
    </div>

    <script>
    async function toggleFeature(name,val){
      const r=await apiPost('/api/features/update',{name,value:val?'true':'false'})
      if(!r.ok) toast(r.error||'Failed','error')
      else toast(name+': '+(val?'ON ✅':'OFF ❌'))
    }
    function setAll(v){
      document.querySelectorAll('[id^="feat_"]').forEach(cb=>{
        if(cb.checked!==v){cb.checked=v;toggleFeature(cb.id.replace('feat_',''),v)}
      })
    }
    </script>`;

  return page("Features 🎮", body, session, "features");
}

// ── Maintenance Page ─────────────────────────────────────────────
async function maintenancePage(env, session) {
  const onoff = await env.DB.prepare("SELECT * FROM onoff WHERE id=1").first();
  const modname = await env.DB.prepare("SELECT * FROM modname WHERE id=1").first();
  const isOn = onoff?.status === "on";

  const body = `
    <div class="card">
      <div class="card-title">🔧 System Status</div>
      <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 0">
        <div>
          <div style="font-size:15px;font-weight:700;color:var(--white)">System Online</div>
          <div style="font-size:12px;color:var(--muted);margin-top:3px">When OFF, all key verification will be blocked</div>
        </div>
        <label class="toggle-switch" style="transform:scale(1.4)">
          <input type="checkbox" id="sysToggle" ${isOn ? "checked" : ""} onchange="toggleSystem(this.checked)">
          <span class="toggle-slider"></span>
        </label>
      </div>
      <div id="sysStatus" class="alert ${isOn ? "alert-green" : "alert-red"}" style="margin-top:12px">
        System is currently: <strong>${isOn ? "🟢 ONLINE" : "🔴 OFFLINE"}</strong>
      </div>
    </div>

    <div class="card">
      <div class="card-title">📝 Maintenance Message</div>
      <div class="form-group">
        <label>Message shown when system is offline</label>
        <textarea id="sysMsg" rows="3" placeholder="Under maintenance...">${onoff?.myinput || ""}</textarea>
      </div>
      <button class="btn" onclick="saveMessage()">💾 Save Message</button>
    </div>

    <div class="card">
      <div class="card-title">🏷️ Mod Name</div>
      <div class="form-group">
        <label>Panel/Mod Name (shown in API responses)</label>
        <input id="modNameInput" value="${modname?.modname || "Icy Panel"}">
      </div>
      <button class="btn btn-gold" onclick="saveModName()">💾 Save Name</button>
    </div>

    <div class="card">
      <div class="card-title">🗑️ Maintenance Actions</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn btn-red" onclick="confirmDo('Delete ALL expired keys?',purgeExpired)">🗑️ Purge Expired Keys</button>
        <button class="btn btn-outline" onclick="confirmDo('Clear visitor logs?',clearLogs)">🧹 Clear Visitor Logs</button>
        <button class="btn btn-outline" onclick="confirmDo('Clear history?',clearHistory)">📋 Clear History</button>
      </div>
    </div>

    <script>
    async function toggleSystem(v){
      const r=await apiPost('/api/maintenance/status',{status:v?'on':'off'})
      const el=document.getElementById('sysStatus')
      if(r.ok){
        el.className='alert '+(v?'alert-green':'alert-red')
        el.innerHTML='System is currently: <strong>'+(v?'🟢 ONLINE':'🔴 OFFLINE')+'</strong>'
        toast('System '+(v?'Online':'Offline'))
      } else toast(r.error,'error')
    }
    async function saveMessage(){
      const r=await apiPost('/api/maintenance/message',{msg:$('#sysMsg').value})
      if(r.ok) toast('Message saved ✅') else toast(r.error,'error')
    }
    async function saveModName(){
      const r=await apiPost('/api/maintenance/modname',{name:$('#modNameInput').value.trim()})
      if(r.ok) toast('Name saved ✅') else toast(r.error,'error')
    }
    async function purgeExpired(){
      const r=await apiPost('/api/maintenance/purge',{})
      if(r.ok) toast(r.deleted+' expired keys deleted') else toast(r.error,'error')
    }
    async function clearLogs(){
      const r=await apiPost('/api/maintenance/clear-logs',{})
      if(r.ok) toast('Logs cleared') else toast(r.error,'error')
    }
    async function clearHistory(){
      const r=await apiPost('/api/maintenance/clear-history',{})
      if(r.ok) toast('History cleared') else toast(r.error,'error')
    }
    </script>`;

  return page("Maintenance 🔧", body, session, "maintenance");
}

// ── History Page ─────────────────────────────────────────────────
async function historyPage(env, session) {
  const where = session.level <= 2 ? "WHERE 1=1" : "WHERE user_do=?";
  const binds = session.level > 2 ? [session.username] : [];
  const rows = await env.DB.prepare(
    `SELECT * FROM history ${where} ORDER BY created_at DESC LIMIT 100`
  ).bind(...binds).all();

  const trs = (rows.results || []).map(h => `
    <tr>
      <td>${h.id_history}</td>
      <td>${h.user_do || "—"}</td>
      <td><code style="font-size:11px;color:var(--accent2)">${h.info}</code></td>
      <td style="font-size:11px;color:var(--muted)">${h.created_at}</td>
    </tr>`).join("");

  const body = `
    <div class="card">
      <div class="card-title">📋 Key History</div>
      <div style="overflow-x:auto">
        <table>
          <thead><tr><th>#</th><th>User</th><th>Info</th><th>Date</th></tr></thead>
          <tbody>${trs || "<tr><td colspan='4' style='text-align:center;color:var(--muted);padding:24px'>No history</td></tr>"}</tbody>
        </table>
      </div>
    </div>`;

  return page("History 📋", body, session, "history");
}

// ── Referrals Page ───────────────────────────────────────────────
async function referralsPage(env, session) {
  const where = session.level === 1 ? "" : "WHERE created_by=?";
  const binds = session.level === 1 ? [] : [session.username];
  const refs = await env.DB.prepare(`SELECT * FROM referral_code ${where} ORDER BY created_at DESC`).bind(...binds).all();

  const rows = (refs.results || []).map(r => `
    <tr>
      <td class="key-cell">${r.Referral}</td>
      <td><code style="font-size:10px;color:var(--muted)">${r.code.substring(0,16)}…</code>
        <button class="copy-btn" onclick="copyText('${r.code}',this)" style="margin-left:4px">Copy</button>
      </td>
      <td><span class="badge badge-blue">Level ${r.level}</span></td>
      <td>${(r.set_saldo||0).toLocaleString()}</td>
      <td>${r.used_by || "—"}</td>
      <td>${r.acc_expiration ? r.acc_expiration.split(" ")[0] : "—"}</td>
      <td>
        <button class="btn btn-sm btn-red" onclick="confirmDo('Delete referral?',()=>deleteRef(${r.id_reff}))">Del</button>
      </td>
    </tr>`).join("");

  const body = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <div class="card-title" style="margin:0">🎯 Referral Codes</div>
        <button class="btn btn-green" onclick="showModal('addRefModal')">+ Create Referral</button>
      </div>
      <div style="overflow-x:auto">
        <table>
          <thead><tr><th>Code Name</th><th>Hash</th><th>Level</th><th>Saldo</th><th>Used By</th><th>Expires</th><th>Action</th></tr></thead>
          <tbody>${rows || "<tr><td colspan='7' style='text-align:center;color:var(--muted);padding:24px'>No referrals</td></tr>"}</tbody>
        </table>
      </div>
    </div>

    <div class="modal-overlay" id="addRefModal">
      <div class="modal">
        <div class="modal-title">🎯 Create Referral Code</div>
        <div class="form-group"><label>Code Name (short ID)</label><input id="rName" placeholder="e.g. PROMO2024" maxlength="25"></div>
        <div class="form-row">
          <div class="form-group">
            <label>Level Given</label>
            <select id="rLevel"><option value="3">User (3)</option><option value="2">Reseller (2)</option></select>
          </div>
          <div class="form-group"><label>Saldo Given</label><input id="rSaldo" type="number" value="0"></div>
        </div>
        <div class="form-group"><label>Account Expiration Date</label><input id="rExp" type="date"></div>
        <div style="display:flex;gap:10px;margin-top:8px">
          <button class="btn btn-green" onclick="createRef()">✅ Create</button>
          <button class="btn btn-outline" onclick="hideModal('addRefModal')">Cancel</button>
        </div>
      </div>
    </div>

    <script>
    async function createRef(){
      const r=await apiPost('/api/referrals/create',{
        name:$('#rName').value.trim(),
        level:parseInt($('#rLevel').value),
        saldo:parseInt($('#rSaldo').value)||0,
        expiration:$('#rExp').value||null,
      })
      if(r.ok){toast('Referral created ✅');setTimeout(()=>location.reload(),700)}
      else toast(r.error||'Failed','error')
    }
    async function deleteRef(id){
      const r=await apiPost('/api/referrals/delete',{id})
      if(r.ok){toast('Referral deleted');setTimeout(()=>location.reload(),700)}
      else toast(r.error||'Failed','error')
    }
    </script>`;

  return page("Referrals 🎯", body, session, "referrals");
}

// ── Visitors Page ────────────────────────────────────────────────
async function visitorsPage(env, session) {
  const logs = await env.DB.prepare(
    "SELECT * FROM visitor_logs ORDER BY timestamp DESC LIMIT 200"
  ).all();

  const rows = (logs.results || []).map(v => `
    <tr>
      <td style="font-family:monospace;font-size:12px">${v.ip_address}</td>
      <td style="font-size:12px;color:var(--muted)">${v.visited_page || "/"}</td>
      <td><span class="badge ${v.access_status === "Success" ? "badge-green" : v.access_status === "Failed" ? "badge-red" : "badge-gray"}">${v.access_status}</span></td>
      <td style="font-size:11px;color:var(--muted)">${v.timestamp}</td>
    </tr>`).join("");

  const body = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <div class="card-title" style="margin:0">👁️ Visitor Logs <span class="badge badge-blue">${logs.results?.length || 0}</span></div>
        <button class="btn btn-red btn-sm" onclick="confirmDo('Clear all visitor logs?',clearLogs)">🗑️ Clear All</button>
      </div>
      <div style="overflow-x:auto">
        <table>
          <thead><tr><th>IP Address</th><th>Page</th><th>Status</th><th>Time</th></tr></thead>
          <tbody>${rows || "<tr><td colspan='4' style='text-align:center;color:var(--muted);padding:24px'>No logs</td></tr>"}</tbody>
        </table>
      </div>
    </div>
    <script>
    async function clearLogs(){
      const r=await apiPost('/api/maintenance/clear-logs',{})
      if(r.ok){toast('Logs cleared');setTimeout(()=>location.reload(),700)}
      else toast(r.error,'error')
    }
    </script>`;

  return page("Visitors 👁️", body, session, "visitors");
}

// ── Settings Page ────────────────────────────────────────────────
async function settingsPage(env, session) {
  const body = `
    <div class="card">
      <div class="card-title">⚙️ Account Settings</div>
      <div class="form-group"><label>Full Name</label><input id="sFullname" value="${session.fullname || ""}"></div>
      <div class="form-group"><label>New Password (blank = no change)</label><input id="sPass" type="password" placeholder="Enter new password"></div>
      <div class="form-group"><label>Confirm Password</label><input id="sPass2" type="password" placeholder="Confirm new password"></div>
      <button class="btn" onclick="saveSettings()">💾 Save Changes</button>
    </div>

    <div class="card">
      <div class="card-title">🔌 API Endpoints</div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:12px">Use these in your mod/game to verify keys</div>
      ${[
        ["/api/verify?key=YOUR_KEY&game=GAME&hwid=HWID", "Verify a key (GET)"],
        ["/api/status", "Check system status (GET)"],
        ["/api/features?game=GAME", "Get enabled features (GET)"],
        ["/api/modname", "Get mod name (GET)"],
      ].map(([ep, desc]) => `
        <div style="margin-bottom:10px">
          <div style="font-size:11px;color:var(--muted);margin-bottom:4px">${desc}</div>
          <div style="display:flex;align-items:center;gap:8px">
            <code style="background:var(--card2);padding:7px 12px;border-radius:7px;font-size:12px;color:var(--accent2);flex:1">${ep}</code>
            <button class="copy-btn" onclick="copyText('${ep}',this)">Copy</button>
          </div>
        </div>`).join("")}
    </div>

    <script>
    async function saveSettings(){
      const pass=$('#sPass').value, pass2=$('#sPass2').value
      if(pass && pass!==pass2){toast('Passwords do not match','error');return}
      const data={fullname:$('#sFullname').value.trim()}
      if(pass) data.password=pass
      const r=await apiPost('/api/users/update-self',data)
      if(r.ok) toast('Settings saved ✅') else toast(r.error||'Failed','error')
    }
    </script>`;

  return page("Settings ⚙️", body, session, "settings");
}

// ================================================================
// API HANDLERS
// ================================================================

async function handleAPI(env, req, session, path) {
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};

  // ── Key Verify (public, no auth needed) ─────────────────────
  if (path === "/api/verify") {
    const url = new URL(req.url);
    const key = url.searchParams.get("key");
    const game = url.searchParams.get("game");
    const hwid = url.searchParams.get("hwid") || url.searchParams.get("deviceid") || "";

    // Log visitor
    const ip = req.headers.get("CF-Connecting-IP") || "unknown";
    await env.DB.prepare(
      "INSERT INTO visitor_logs (ip_address, timestamp, visited_page, access_status) VALUES (?,datetime('now'),?,?)"
    ).bind(ip, "/api/verify", "Unknown").run();

    // Check system
    const onoff = await env.DB.prepare("SELECT status FROM onoff WHERE id=1").first();
    if (onoff?.status !== "on") {
      return json({ status: "error", message: "System is offline for maintenance" });
    }

    if (!key) return json({ status: "error", message: "Key required" });

    const kRow = await env.DB.prepare(
      "SELECT * FROM keys_code WHERE user_key=? AND status=1"
    ).bind(key).first();

    if (!kRow) return json({ status: "error", message: "Invalid key" });
    if (game && kRow.game !== game) return json({ status: "error", message: "Key not valid for this game" });

    // Check expiry
    if (kRow.expired_date && new Date(kRow.expired_date) < new Date()) {
      return json({ status: "error", message: "Key expired" });
    }

    // HWID check
    if (hwid) {
      const devices = kRow.devices ? kRow.devices.split(",").filter(Boolean) : [];
      if (!devices.includes(hwid)) {
        if (devices.length >= (kRow.max_devices || 1)) {
          return json({ status: "error", message: "Device limit reached" });
        }
        // Register device
        devices.push(hwid);
        await env.DB.prepare(
          "UPDATE keys_code SET devices=?, updated_at=datetime('now') WHERE id_keys=?"
        ).bind(devices.join(","), kRow.id_keys).run();
      }
    }

    // Update visitor log status
    await env.DB.prepare(
      "UPDATE visitor_logs SET access_status='Success' WHERE ip_address=? ORDER BY id DESC LIMIT 1"
    ).bind(ip).run();

    const mod = await env.DB.prepare("SELECT modname FROM modname WHERE id=1").first();
    return json({
      status: "success",
      message: "Key valid",
      game: kRow.game,
      expires: kRow.expired_date || "never",
      modname: mod?.modname || "Icy Panel",
    });
  }

  if (path === "/api/status") {
    const onoff = await env.DB.prepare("SELECT * FROM onoff WHERE id=1").first();
    return json({ status: onoff?.status || "on", message: onoff?.myinput || "" });
  }

  if (path === "/api/modname") {
    const mod = await env.DB.prepare("SELECT * FROM modname WHERE id=1").first();
    return json({ modname: mod?.modname || "Icy Panel" });
  }

  if (path === "/api/features") {
    const feat = await env.DB.prepare("SELECT * FROM Feature WHERE id=1").first();
    if (!feat) return json({});
    return json({
      ESP: feat.ESP, Item: feat.Item, SilentAim: feat.SilentAim,
      AIM: feat.AIM, BulletTrack: feat.BulletTrack, Memory: feat.Memory,
      Floating: feat.Floating, Setting: feat.Setting,
    });
  }

  // ── Authenticated API endpoints ───────────────────────────────
  if (!session) return json({ ok: false, error: "Unauthorized" }, 401);
  const isOwner = session.level === 1;
  const isReseller = session.level <= 2;

  // Keys
  if (path === "/api/keys/create" && req.method === "POST" && isReseller) {
    const { game, user_key, duration, max_devices, via } = body;
    if (!game) return json({ ok: false, error: "Game required" });
    const key = user_key || genKey(game.substring(0, 6).toUpperCase());
    const expiry = duration ? (() => {
      const d = new Date(); d.setDate(d.getDate() + parseInt(duration));
      return d.toISOString().replace("T", " ").split(".")[0];
    })() : null;
    try {
      await env.DB.prepare(
        "INSERT INTO keys_code (game,user_key,duration,expired_date,max_devices,status,registrator,created_at,updated_at) VALUES (?,?,?,?,?,1,?,datetime('now'),datetime('now'))"
      ).bind(game, key, duration || null, expiry, max_devices || 1, session.username).run();
      const newKey = await env.DB.prepare("SELECT * FROM keys_code WHERE user_key=?").bind(key).first();
      // Log history
      await env.DB.prepare(
        "INSERT INTO history (keys_id,user_do,info,created_at,updated_at) VALUES (?,?,?,datetime('now'),datetime('now'))"
      ).bind(newKey?.id_keys, session.username, `${game}|${key}|${duration || 0}|${max_devices || 1}`).run();
      return json({ ok: true, key: newKey });
    } catch (e) {
      return json({ ok: false, error: e.message?.includes("UNIQUE") ? "Key already exists" : e.message });
    }
  }

  if (path === "/api/keys/update" && req.method === "POST" && isReseller) {
    const { id, game, duration, max_devices, expired_date, status } = body;
    const expiry = expired_date || null;
    await env.DB.prepare(
      "UPDATE keys_code SET game=?,duration=?,max_devices=?,expired_date=?,status=?,updated_at=datetime('now') WHERE id_keys=?"
    ).bind(game, duration || null, max_devices || 1, expiry, status ?? 1, id).run();
    return json({ ok: true });
  }

  if (path === "/api/keys/delete" && req.method === "POST" && isReseller) {
    await env.DB.prepare("DELETE FROM keys_code WHERE id_keys=?").bind(body.id).run();
    return json({ ok: true });
  }

  if (path === "/api/keys/reset-devices" && req.method === "POST" && isReseller) {
    await env.DB.prepare("UPDATE keys_code SET devices=NULL, updated_at=datetime('now') WHERE id_keys=?").bind(body.id).run();
    return json({ ok: true });
  }

  if (path === "/api/keys/bulk" && req.method === "POST" && isOwner) {
    const { game, count, duration, max_devices } = body;
    if (!game) return json({ ok: false, error: "Game required" });
    const n = Math.min(parseInt(count) || 10, 100);
    const keys = [];
    for (let i = 0; i < n; i++) {
      const key = genKey(game.substring(0, 6).toUpperCase());
      const expiry = duration ? (() => {
        const d = new Date(); d.setDate(d.getDate() + parseInt(duration));
        return d.toISOString().replace("T", " ").split(".")[0];
      })() : null;
      await env.DB.prepare(
        "INSERT OR IGNORE INTO keys_code (game,user_key,duration,expired_date,max_devices,status,registrator,created_at,updated_at) VALUES (?,?,?,?,?,1,'Keygen',datetime('now'),datetime('now'))"
      ).bind(game, key, duration || null, expiry, max_devices || 1).run();
      keys.push(key);
    }
    return json({ ok: true, keys });
  }

  if (path === "/api/keys/extend" && req.method === "POST" && isOwner) {
    const { days, game, type } = body;
    let where = "WHERE expired_date IS NOT NULL";
    const binds = [];
    if (game) { where += " AND game=?"; binds.push(game); }
    if (type === "keygen") { where += " AND registrator='Keygen'"; }
    else if (type === "not_keygen") { where += " AND registrator!='Keygen'"; }
    const result = await env.DB.prepare(
      `UPDATE keys_code SET expired_date=datetime(expired_date,'+'||? ||' days'),updated_at=datetime('now') ${where}`
    ).bind(parseInt(days) || 30, ...binds).run();
    return json({ ok: true, updated: result.meta?.changes || 0 });
  }

  // Users
  if (path === "/api/users/create" && req.method === "POST" && isOwner) {
    const { fullname, username, password, level, saldo } = body;
    if (!username || !password) return json({ ok: false, error: "Username and password required" });
    const hash = await hashPassword(password);
    try {
      await env.DB.prepare(
        "INSERT INTO users (fullname,username,level,saldo,status,password,created_at,updated_at) VALUES (?,?,?,?,1,?,datetime('now'),datetime('now'))"
      ).bind(fullname || username, username, level || 3, saldo || 0, hash).run();
      return json({ ok: true });
    } catch (e) {
      return json({ ok: false, error: e.message?.includes("UNIQUE") ? "Username taken" : e.message });
    }
  }

  if (path === "/api/users/update" && req.method === "POST" && isOwner) {
    const { id, fullname, level, saldo, status, password } = body;
    if (password) {
      const hash = await hashPassword(password);
      await env.DB.prepare(
        "UPDATE users SET fullname=?,level=?,saldo=?,status=?,password=?,updated_at=datetime('now') WHERE id_users=?"
      ).bind(fullname, level, saldo, status, hash, id).run();
    } else {
      await env.DB.prepare(
        "UPDATE users SET fullname=?,level=?,saldo=?,status=?,updated_at=datetime('now') WHERE id_users=?"
      ).bind(fullname, level, saldo, status, id).run();
    }
    return json({ ok: true });
  }

  if (path === "/api/users/update-self" && req.method === "POST") {
    const { fullname, password } = body;
    if (password) {
      const hash = await hashPassword(password);
      await env.DB.prepare(
        "UPDATE users SET fullname=?,password=?,updated_at=datetime('now') WHERE id_users=?"
      ).bind(fullname, hash, session.id).run();
    } else {
      await env.DB.prepare(
        "UPDATE users SET fullname=?,updated_at=datetime('now') WHERE id_users=?"
      ).bind(fullname, session.id).run();
    }
    return json({ ok: true });
  }

  if (path === "/api/users/delete" && req.method === "POST" && isOwner) {
    if (body.id === session.id) return json({ ok: false, error: "Cannot delete yourself" });
    await env.DB.prepare("DELETE FROM users WHERE id_users=?").bind(body.id).run();
    return json({ ok: true });
  }

  // Features
  if (path === "/api/features/update" && req.method === "POST" && isOwner) {
    const { name, value } = body;
    const allowed = ["ESP", "Item", "SilentAim", "AIM", "BulletTrack", "Memory", "Floating", "Setting"];
    if (!allowed.includes(name)) return json({ ok: false, error: "Invalid feature" });
    await env.DB.prepare(`UPDATE Feature SET ${name}=? WHERE id=1`).bind(value).run();
    return json({ ok: true });
  }

  // Maintenance
  if (path === "/api/maintenance/status" && req.method === "POST" && isOwner) {
    await env.DB.prepare("UPDATE onoff SET status=? WHERE id=1").bind(body.status).run();
    return json({ ok: true });
  }
  if (path === "/api/maintenance/message" && req.method === "POST" && isOwner) {
    await env.DB.prepare("UPDATE onoff SET myinput=? WHERE id=1").bind(body.msg || "").run();
    return json({ ok: true });
  }
  if (path === "/api/maintenance/modname" && req.method === "POST" && isOwner) {
    await env.DB.prepare("UPDATE modname SET modname=? WHERE id=1").bind(body.name || "Icy Panel").run();
    return json({ ok: true });
  }
  if (path === "/api/maintenance/purge" && req.method === "POST" && isOwner) {
    const r = await env.DB.prepare(
      "DELETE FROM keys_code WHERE expired_date IS NOT NULL AND expired_date < datetime('now')"
    ).run();
    return json({ ok: true, deleted: r.meta?.changes || 0 });
  }
  if (path === "/api/maintenance/clear-logs" && req.method === "POST" && isOwner) {
    await env.DB.prepare("DELETE FROM visitor_logs").run();
    return json({ ok: true });
  }
  if (path === "/api/maintenance/clear-history" && req.method === "POST" && isOwner) {
    await env.DB.prepare("DELETE FROM history").run();
    return json({ ok: true });
  }

  // Referrals
  if (path === "/api/referrals/create" && req.method === "POST" && isReseller) {
    const { name, level, saldo, expiration } = body;
    if (!name) return json({ ok: false, error: "Name required" });
    const code = genKey("", 32).toLowerCase();
    await env.DB.prepare(
      "INSERT INTO referral_code (code,Referral,level,set_saldo,used_by,created_by,created_at,updated_at,acc_expiration) VALUES (?,?,?,?,'',?,datetime('now'),datetime('now'),?)"
    ).bind(code, name, level || 3, saldo || 0, session.username, expiration || null).run();
    return json({ ok: true });
  }
  if (path === "/api/referrals/delete" && req.method === "POST" && isReseller) {
    await env.DB.prepare("DELETE FROM referral_code WHERE id_reff=?").bind(body.id).run();
    return json({ ok: true });
  }

  return json({ ok: false, error: "Not found" }, 404);
}

// ================================================================
// MAIN FETCH HANDLER
// ================================================================
export default {
  async fetch(req, env, ctx) {
    await ensureSessions(env);

    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    // ── Public API (no auth) ─────────────────────────────────────
    const publicAPIs = ["/api/verify", "/api/status", "/api/modname", "/api/features"];
    if (publicAPIs.includes(path)) {
      return handleAPI(env, req, null, path);
    }

    // ── Login ────────────────────────────────────────────────────
    if (path === "/login") {
      if (method === "GET") return html(loginPage());
      if (method === "POST") {
        const form = await req.formData();
        const username = form.get("username")?.trim();
        const password = form.get("password");

        const user = await env.DB.prepare(
          "SELECT * FROM users WHERE username=? AND status=1"
        ).bind(username).first();

        if (!user) return html(loginPage("Invalid username or password"), 401);

        // Verify password (SHA-256 or plain)
        const ok = await verifyPassword(password, user.password);
        if (!ok) return html(loginPage("Invalid username or password"), 401);

        const sid = await createSession(env, {
          id: user.id_users,
          username: user.username,
          fullname: user.fullname,
          level: user.level,
          saldo: user.saldo,
        });

        return redirect("/dashboard", sid);
      }
    }

    // ── Logout ───────────────────────────────────────────────────
    if (path === "/logout") {
      await destroySession(env, req);
      const res = redirect("/login");
      const headers = new Headers(res.headers);
      headers.set("Set-Cookie", `${COOKIE_NAME}=; Path=/; Max-Age=0`);
      return new Response(null, { status: 302, headers });
    }

    // ── Root redirect ────────────────────────────────────────────
    if (path === "/" || path === "") return redirect("/dashboard");

    // ── Check session ────────────────────────────────────────────
    const session = await getSession(env, req);
    if (!session && !path.startsWith("/api/")) {
      return redirect("/login");
    }

    // ── Authenticated API ────────────────────────────────────────
    if (path.startsWith("/api/")) {
      return handleAPI(env, req, session, path);
    }

    // ── Page routes ──────────────────────────────────────────────
    try {
      if (path === "/dashboard") return html(await dashboardPage(env, session));
      if (path === "/keys")      return html(await keysPage(env, session, req));
      if (path === "/keygen")    return html(await keygenPage(env, session));
      if (path === "/users"  && session.level === 1) return html(await usersPage(env, session));
      if (path === "/features" && session.level === 1) return html(await featuresPage(env, session));
      if (path === "/maintenance" && session.level === 1) return html(await maintenancePage(env, session));
      if (path === "/history")   return html(await historyPage(env, session));
      if (path === "/referrals") return html(await referralsPage(env, session));
      if (path === "/visitors" && session.level === 1) return html(await visitorsPage(env, session));
      if (path === "/settings")  return html(await settingsPage(env, session));

      // 404
      return html(page("404 Not Found", `
        <div style="text-align:center;padding:60px 20px">
          <div style="font-size:48px;margin-bottom:16px">❄️</div>
          <h2 style="color:var(--white);margin-bottom:8px">Page Not Found</h2>
          <p style="color:var(--muted);margin-bottom:20px">The page you're looking for doesn't exist.</p>
          <a href="/dashboard" class="btn">← Back to Dashboard</a>
        </div>`, session), 404);
    } catch (e) {
      console.error(e);
      return html(`<pre style="color:red;padding:20px">Error: ${e.message}\n${e.stack}</pre>`, 500);
    }
  }
};
