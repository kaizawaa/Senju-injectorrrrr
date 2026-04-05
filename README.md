# ❄️ Icy Panel — Cloudflare Workers Edition

Full game key management panel running **100% on Cloudflare Workers + D1**.  
No PHP, no hosting, no server. Just deploy and go.

---

## 🚀 Quick Setup (5 minutes)

### 1. Install Wrangler CLI
```bash
npm install -g wrangler
wrangler login
```

### 2. Create D1 Database
```bash
wrangler d1 create icy-panel-db
```
Copy the `database_id` from the output and paste it into `wrangler.toml`:
```toml
database_id = "paste-your-id-here"
```

### 3. Initialize Database
```bash
wrangler d1 execute icy-panel-db --file=schema.sql
```

### 4. Deploy
```bash
wrangler deploy
```

Your panel is live at: `https://icy-panel.YOUR_SUBDOMAIN.workers.dev`

---

## 🔐 Default Login

| Username | Password |
|----------|----------|
| `admin`  | `admin123` |

**⚠️ Change the password immediately after first login!**

---

## 📁 Files

| File | Purpose |
|------|---------|
| `worker.js` | Complete panel — all pages + API in one file |
| `wrangler.toml` | Cloudflare Workers config |
| `schema.sql` | D1 database schema + seed data |

---

## 🎮 Features

### Key Management
- ✅ Create, edit, delete keys
- ✅ Bulk generate keys (up to 100 at once)
- ✅ Extend key durations (by game, all, keygen only)
- ✅ Device/HWID locking with reset
- ✅ Per-game filtering and search
- ✅ Key expiry tracking

### User Management
- ✅ 3 levels: Owner (1), Reseller (2), User (3)
- ✅ Saldo (credit) system
- ✅ Account expiration
- ✅ Full CRUD

### Game Features Toggle
- ✅ ESP, Item, SilentAim, AIM, BulletTrack, Memory, Floating, Setting
- ✅ Toggle individually or all at once

### System Control
- ✅ Online/Offline maintenance mode
- ✅ Custom maintenance message
- ✅ Mod name control
- ✅ Purge expired keys
- ✅ Clear visitor logs / history

### Tools
- ✅ Key Generator (quick single key)
- ✅ Referral code system
- ✅ Visitor/IP log
- ✅ Key history log

---

## 🔌 Public API Endpoints

Use these in your mod/APK (no auth needed):

### Verify Key
```
GET /api/verify?key=YOUR_KEY&game=MLBB&hwid=DEVICE_ID
```
Response:
```json
{"status":"success","game":"MLBB","expires":"2025-01-01","modname":"Icy Panel"}
```
or
```json
{"status":"error","message":"Invalid key"}
```

### System Status
```
GET /api/status
```
```json
{"status":"on","message":""}
```

### Features
```
GET /api/features
```
```json
{"ESP":"true","AIM":"false","Memory":"true",...}
```

### Mod Name
```
GET /api/modname
```
```json
{"modname":"Icy Panel"}
```

---

## 🛡️ Security Notes

- Sessions stored in D1, expire after 24 hours
- Passwords hashed with SHA-256 + salt
- Owner-only pages (Users, Features, Maintenance) restricted by level check
- HWID locking prevents key sharing
- All API mutations require authenticated session

---

## 💡 Custom Domain (Optional)

In `wrangler.toml`, add:
```toml
[routes]
pattern = "yourpanel.yourdomain.com/*"
zone_name = "yourdomain.com"
```

Then set the CNAME in Cloudflare DNS.

---

Made for Cloudflare Workers Free Plan ✅  
D1 Free Tier: 5 million reads/day, 100k writes/day — more than enough.
