const express = require("express");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const CLIENT_ID = process.env.CLIENT_ID;
const CLIENT_SECRET = process.env.CLIENT_SECRET;
const REDIRECT_URI = process.env.DASHBOARD_REDIRECT_URI;
const DASHBOARD_ORIGIN = process.env.DASHBOARD_ORIGIN;
const DASHBOARD_URL = process.env.DASHBOARD_URL;
const SESSION_SECRET = process.env.DASHBOARD_SESSION_SECRET;
const settingsPath = path.join(__dirname, "database", "server-settings.json");
const oauthStates = new Map();
const loginTickets = new Map();
const authSessions = new Map();

function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath, "utf8")); }
  catch { return {}; }
}
function writeSettings(value) {
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(value, null, 2));
}
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest("base64url");
  return body + "." + signature;
}
function verify(token) {
  if (!token || typeof token !== "string") return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(body).digest();
  let actual;
  try { actual = Buffer.from(signature, "base64url"); } catch { return null; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return payload.exp > Date.now() ? payload : null;
  } catch { return null; }
}
function requireLogin(req, res, next) {
  const token = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7) : "";
  const payload = verify(token);
  const auth = payload && authSessions.get(payload.sid);
  if (!auth || auth.expires < Date.now()) {
    if (payload?.sid) authSessions.delete(payload.sid);
    return res.status(401).json({ error: "Sign in with Discord first." });
  }
  req.auth = auth;
  next();
}
function canManage(guild) {
  const permissions = BigInt(guild.permissions || "0");
  const ADMINISTRATOR = 1n << 3n;
  const MANAGE_GUILD = 1n << 5n;
  return Boolean(guild.owner || (permissions & ADMINISTRATOR) || (permissions & MANAGE_GUILD));
}
function safeGuild(guild) {
  return { id: guild.id, name: guild.name, icon: guild.icon, owner: guild.owner };
}

function attachDashboard(client) {
  if (!CLIENT_ID || !CLIENT_SECRET || !REDIRECT_URI || !DASHBOARD_ORIGIN || !DASHBOARD_URL || !SESSION_SECRET) {
    console.warn("[Dashboard] Missing one or more dashboard environment variables; dashboard API disabled.");
    return;
  }

  const app = express();
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", DASHBOARD_ORIGIN);
    res.header("Vary", "Origin");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.header("Access-Control-Allow-Methods", "GET, PATCH, POST, OPTIONS");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: "32kb" }));

  app.get("/api/health", (req, res) => res.json({
    online: client.isReady(),
    servers: client.guilds.cache.size,
    commands: client.commands?.size || 0
  }));

  app.get("/api/auth/login", (req, res) => {
    const state = crypto.randomBytes(24).toString("hex");
    oauthStates.set(state, Date.now() + 10 * 60 * 1000);
    const params = new URLSearchParams({
      client_id: CLIENT_ID, redirect_uri: REDIRECT_URI,
      response_type: "code", scope: "identify guilds", state
    });
    res.redirect("https://discord.com/oauth2/authorize?" + params.toString());
  });

  app.get("/api/auth/callback", async (req, res) => {
    try {
      const state = String(req.query.state || "");
      const expires = oauthStates.get(state);
      oauthStates.delete(state);
      if (!expires || expires < Date.now() || !req.query.code) {
        return res.status(400).send("Invalid or expired Discord sign-in. Return to the Opal dashboard and try again.");
      }
      const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
          grant_type: "authorization_code", code: String(req.query.code),
          redirect_uri: REDIRECT_URI
        })
      });
      const token = await tokenResponse.json();
      if (!tokenResponse.ok) throw new Error(token.error_description || "Discord token exchange failed.");
      const headers = { Authorization: `Bearer ${token.access_token}` };
      const [userResponse, guildResponse] = await Promise.all([
        fetch("https://discord.com/api/v10/users/@me", { headers }),
        fetch("https://discord.com/api/v10/users/@me/guilds", { headers })
      ]);
      if (!userResponse.ok || !guildResponse.ok) throw new Error("Could not read your Discord account.");
      const ticket = crypto.randomBytes(32).toString("hex");
      loginTickets.set(ticket, {
        user: await userResponse.json(),
        guilds: await guildResponse.json(),
        expires: Date.now() + 60 * 1000
      });
      res.redirect(DASHBOARD_URL + "?ticket=" + ticket);
    } catch (error) {
      console.error("[Dashboard OAuth]", error);
      res.status(500).send("Discord sign-in failed. Check the Opal dashboard configuration.");
    }
  });

  app.post("/api/auth/exchange", (req, res) => {
    const ticket = String(req.body.ticket || "");
    const login = loginTickets.get(ticket);
    loginTickets.delete(ticket);
    if (!login || login.expires < Date.now()) return res.status(401).json({ error: "Sign-in ticket expired. Try again." });
    const sid = crypto.randomBytes(32).toString("hex");
    authSessions.set(sid, {
      user: login.user,
      guilds: login.guilds,
      expires: Date.now() + 7 * 24 * 60 * 60 * 1000
    });
    const token = sign({ sid, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 });
    res.json({ token });
  });

  app.get("/api/auth/me", requireLogin, (req, res) => {
    const servers = req.auth.guilds.filter(canManage)
      .filter(guild => client.guilds.cache.has(guild.id)).map(safeGuild);
    const user = req.auth.user;
    res.json({ user: {
      id: user.id, username: user.username,
      globalName: user.global_name, avatar: user.avatar
    }, servers });
  });

  app.post("/api/auth/logout", (req, res) => res.json({ ok: true }));

  app.get("/api/servers/:guildId/roles", requireLogin, async (req, res) => {
    const memberGuild = req.auth.guilds.find(g => g.id === req.params.guildId);
    if (!memberGuild || !canManage(memberGuild)) return res.sendStatus(403);
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: "Opal is not in this server." });
    try {
      const roles = await guild.roles.fetch();
      res.json(roles.sort((a, b) => b.position - a.position).map(role => ({
        id: role.id, name: role.name, color: role.hexColor,
        position: role.position, managed: role.managed, mentionable: role.mentionable
      })));
    } catch (error) {
      console.error("[Dashboard roles]", error);
      res.status(500).json({ error: "Could not read server roles. Check Opal's server access." });
    }
  });

  app.get("/api/servers/:guildId/settings", requireLogin, (req, res) => {
    const memberGuild = req.auth.guilds.find(g => g.id === req.params.guildId);
    if (!memberGuild || !canManage(memberGuild)) return res.sendStatus(403);
    if (!client.guilds.cache.has(req.params.guildId)) return res.sendStatus(404);
    const settings = readSettings();
    res.json({ prefix: settings[req.params.guildId]?.prefix || "!" });
  });

  app.patch("/api/servers/:guildId/settings", requireLogin, (req, res) => {
    const memberGuild = req.auth.guilds.find(g => g.id === req.params.guildId);
    if (!memberGuild || !canManage(memberGuild)) return res.sendStatus(403);
    if (!client.guilds.cache.has(req.params.guildId)) return res.sendStatus(404);
    const prefix = typeof req.body.prefix === "string" ? req.body.prefix.trim() : "";
    if (!prefix || prefix.length > 5 || /\s/.test(prefix)) {
      return res.status(400).json({ error: "Prefix must be 1–5 characters with no spaces." });
    }
    const settings = readSettings();
    settings[req.params.guildId] = { ...(settings[req.params.guildId] || {}), prefix };
    writeSettings(settings);
    res.json({ ok: true, prefix });
  });

  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => console.log(`[Dashboard] API listening on port ${port}`));
}

module.exports = attachDashboard;
