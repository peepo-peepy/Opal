const API = (window.OPAL_API_URL || "").replace(/\/$/, "");
const $ = id => document.getElementById(id);
let servers = [];
let selectedServer = null;
// Keep the dashboard signed in across refreshes, tabs, and browser restarts.
let authToken = localStorage.getItem("opal.auth") || sessionStorage.getItem("opal.auth") || "";
if (authToken) localStorage.setItem("opal.auth", authToken);
sessionStorage.removeItem("opal.auth");
const request = async (path, options = {}) => {
  const response = await fetch(API + path, { ...options,
    headers: { "Content-Type": "application/json", ...(authToken ? { Authorization: "Bearer " + authToken } : {}), ...(options.headers || {}) } });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || (response.status === 401 ? "Please sign in again." : "Request failed."));
  }
  return response.json();
};
function toast(message) { $("toast").textContent = message; $("toast").classList.add("show"); setTimeout(() => $("toast").classList.remove("show"), 2600); }
function avatarUrl(server) { return server.icon ? `https://cdn.discordapp.com/icons/${server.id}/${server.icon}.png?size=96` : ""; }
function serverCard(server) {
  const button = document.createElement("button");
  button.className = "server-card";
  const icon = document.createElement("div"); icon.className = "server-icon";
  const url = avatarUrl(server);
  if (url) { const img = document.createElement("img"); img.src = url; img.alt = ""; icon.append(img); }
  else icon.textContent = server.name.slice(0, 1).toUpperCase();
  const copy = document.createElement("div");
  const name = document.createElement("strong"); name.textContent = server.name;
  const sub = document.createElement("small"); sub.textContent = "Manage server settings →";
  copy.append(name, sub); button.append(icon, copy);
  button.addEventListener("click", () => openServer(server));
  return button;
}
function renderServers() {
  for (const id of ["serverGrid", "allServers"]) {
    const container = $(id); container.replaceChildren();
    if (!servers.length) { const empty = document.createElement("div"); empty.className = "empty"; empty.textContent = "No manageable servers with Opal installed were found."; container.append(empty); }
    else servers.forEach(server => container.append(serverCard(server)));
  }
}
function showView(view) {
  $("overviewView").classList.toggle("hidden", view !== "overview");
  $("serversView").classList.toggle("hidden", view !== "servers");
  $("settingsView").classList.toggle("hidden", view !== "settings");
  $("pageTitle").textContent = view === "overview" ? "Overview" : view === "servers" ? "My servers" : "Server settings";
  document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.view === view));
}
async function openServer(server) {
  selectedServer = server; showView("settings");
  $("selectedName").textContent = server.name; $("selectedId").textContent = server.id;
  const icon = $("selectedIcon"); icon.replaceChildren(); const url = avatarUrl(server);
  if (url) { const img = document.createElement("img"); img.src = url; img.alt = ""; icon.append(img); } else icon.textContent = server.name.slice(0,1);
  $("roleList").textContent = "Loading roles…"; $("prefixMessage").textContent = "";
  try {
    const [settings, roles] = await Promise.all([
      request(`/api/servers/${server.id}/settings`),
      request(`/api/servers/${server.id}/roles`)
    ]);
    $("prefixInput").value = settings.prefix;
    const list = $("roleList"); list.replaceChildren();
    roles.forEach(role => {
      const item = document.createElement("div"); item.className = "role-item";
      const dot = document.createElement("i"); dot.className = "role-dot"; dot.style.setProperty("--role-color", role.color);
      const name = document.createElement("span"); name.textContent = role.name;
      const id = document.createElement("small"); id.textContent = role.position;
      item.append(dot, name, id); list.append(item);
    });
  } catch (error) { $("roleList").textContent = error.message; }
}
async function init() {
  if (!API || API.includes("YOUR-ALTARE")) { $("connectionText").textContent = "API URL not configured"; return; }
  const params = new URLSearchParams(location.search);
  const ticket = params.get("ticket");
  if (ticket) {
    history.replaceState({}, document.title, location.pathname);
    try {
      const exchanged = await request("/api/auth/exchange", { method: "POST", body: JSON.stringify({ ticket }) });
      authToken = exchanged.token;
      localStorage.setItem("opal.auth", authToken);
    } catch (error) { toast(error.message); }
  }
  $("loginButton").href = API + "/api/auth/login";
  try {
    const health = await request("/api/health");
    $("connectionText").textContent = health.online ? "API connected" : "Bot offline";
    $("connectionText").parentElement.classList.toggle("online", health.online);
    $("botStatus").textContent = health.online ? "Online" : "Offline";
    $("commandCount").textContent = health.commands;
  } catch { $("connectionText").textContent = "API unavailable"; }
  try {
    const data = await request("/api/auth/me");
    servers = data.servers; renderServers();
    $("loginPanel").classList.add("hidden"); $("dashboardPanel").classList.remove("hidden");
    $("logoutButton").classList.remove("hidden"); $("profile").classList.remove("hidden");
    $("welcomeName").textContent = data.user.globalName ? ", " + data.user.globalName : "";
    $("serverCount").textContent = servers.length;
    $("profile").textContent = data.user.username;
    if (data.user.avatar) {
      const img = document.createElement("img");
      img.src = `https://cdn.discordapp.com/avatars/${data.user.id}/${data.user.avatar}.png?size=64`;
      $("profile").prepend(img);
    }
   } catch {
    // An expired or revoked session should return the user to Discord sign-in.
    authToken = "";
    localStorage.removeItem("opal.auth");
    sessionStorage.removeItem("opal.auth");
    $("loginPanel").classList.remove("hidden");
  }
}
document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => showView(button.dataset.view)));
$("backServers").addEventListener("click", () => showView("servers"));
$("savePrefix").addEventListener("click", async () => {
  if (!selectedServer) return;
  try {
    const data = await request(`/api/servers/${selectedServer.id}/settings`, {
      method: "PATCH", body: JSON.stringify({ prefix: $("prefixInput").value })
    });
    $("prefixInput").value = data.prefix; $("prefixMessage").textContent = "Prefix saved."; toast("Server prefix updated.");
  } catch (error) { $("prefixMessage").textContent = error.message; }
});
$("logoutButton").addEventListener("click", async () => {
  await request("/api/auth/logout", { method: "POST" }).catch(() => {});
  authToken = "";
  localStorage.removeItem("opal.auth");
  sessionStorage.removeItem("opal.auth");
  location.reload();
});
init();