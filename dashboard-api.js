const express = require("express");
const session = require("express-session");
const fs = require("node:fs");
const path = require("node:path");

const router = express.Router();
const API_PORT = Number(process.env.PORT || 3000);
const CLIENT_ID = process.env.CLIENT_ID;
const CLIENT_SECRET = process.env.CLIENT_SECRET;
const REDIRECT_URI = process.env.DASHBOARD_REDIRECT_URI;
const DASHBOARD_ORIGIN = process.env.DASHBOARD_ORIGIN;
const SESSION_SECRET = process.env.DASHBOARD_SESSION_SECRET;

const settingsPath = path.join(__dirname, "database", "server-settings.json");
function readSettings() {
  try { return JSON.parse(fs.readFileSync(settingsPath, "utf8")); }
  catch { return {}; }
}
function writeSettings(value) {
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(value, null, 2));
}
function requireLogin(req, res, next) {
  if (!req.session?.discordUser || !req.session?.guilds) {
    return res.status(401).json({ error: "Sign in with Discord first." });
  }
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
  if (!CLIENT_ID || !CLIENT_SECRET || !REDIRECT_URI || !DASHBOARD_ORIGIN || !SESSION_SECRET) {
    console.warn("[Dashboard] Missing one or more dashboard environment variables; dashboard API disabled.");
    return;
  }

  const app = express();
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", DASHBOARD_ORIGIN);
    res.header("Access-Control-Allow-Credentials", "true");
    res.header("Access-Control-Allow-Headers", "Content-Type");
    res.header("Access-Control-Allow-Methods", "GET, PATCH, POST, OPTIONS");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: "32kb" }));
  app.use(session({
    name: "opal.sid",
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, secure: true, sameSite: "none", maxAge: 7 * 24 * 60 * 60 * 1000 }
  }));

  app.get("/api/health", (req, res) => res.json({
    online: client.isReady(),
    servers: client.guilds.cache.size,
    commands: client.commands?.size || 0
  }));

  app.get("/api/auth/login", (req, res) => {
    const state = require("node:crypto").randomBytes(24).toString("hex");
    req.session.oauthState = state;
    const params = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: REDIRECT_URI,
      response_type: "code",
      scope: "identify guilds",
      state
    });
    res.redirect("https://discord.com/oauth2/authorize?" + params.toString());
  });

  app.get("/api/auth/callback", async (req, res) => {
    try {
      if (!req.query.code || !req.query.state || req.query.state !== req.session.oauthState) {
        return res.status(400).send("Invalid Discord OAuth state. Return to the Opal dashboard and try again.");
      }
      const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          grant_type: "authorization_code",
          code: String(req.query.code),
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
      req.session.discordUser = await userResponse.json();
      req.session.guilds = await guildResponse.json();
      req.session.oauthState = null;
      req.session.save(() => res.redirect(DASHBOARD_ORIGIN));
    } catch (error) {
      console.error("[Dashboard OAuth]", error);
      res.status(500).send("Discord sign-in failed. Check the Opal dashboard configuration.");
    }
  });

  app.get("/api/auth/me", requireLogin, (req, res) => {
    const manageable = req.session.guilds.filter(canManage);
    const servers = manageable
      .filter(guild => client.guilds.cache.has(guild.id))
      .map(safeGuild);
    res.json({ user: {
      id: req.session.discordUser.id,
      username: req.session.discordUser.username,
      globalName: req.session.discordUser.global_name,
      avatar: req.session.discordUser.avatar
    }, servers });
  });

  app.post("/api/auth/logout", (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
  });

  app.get("/api/servers/:guildId/roles", requireLogin, async (req, res) => {
    const memberGuild = req.session.guilds.find(g => g.id === req.params.guildId);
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
    const memberGuild = req.session.guilds.find(g => g.id === req.params.guildId);
    if (!memberGuild || !canManage(memberGuild)) return res.sendStatus(403);
    if (!client.guilds.cache.has(req.params.guildId)) return res.sendStatus(404);
    const settings = readSettings();
    res.json({ prefix: settings[req.params.guildId]?.prefix || "!" });
  });

  app.patch("/api/servers/:guildId/settings", requireLogin, (req, res) => {
    const memberGuild = req.session.guilds.find(g => g.id === req.params.guildId);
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

  app.listen(API_PORT, () => console.log(`[Dashboard] API listening on port ${API_PORT}`));
}

module.exports = attachDashboard;
